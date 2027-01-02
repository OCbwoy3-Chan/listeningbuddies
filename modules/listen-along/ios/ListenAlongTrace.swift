import Foundation
import SQLite3

final class ListenAlongTrace: @unchecked Sendable {
  static let shared = ListenAlongTrace()

  private enum TraceError: Error { case unavailable, full, database, busy, superseded }
  private let queue = DispatchQueue(label: "ListeningBuddies.ListenAlongTrace", qos: .utility)
  private let lock = NSLock()
  private var generation = 0
  private var writeGeneration = 0
  private var queued = 0
  private var dropped = [String: Int]()
  private var database: OpaquePointer?
  private let manager = FileManager.default
  private let totalLimit = 5_000_000
  private let databaseLimit = 1_048_576
  private let exportLimit = 2_000_000
  private let entryLimit = 24_000
  private let rowLimit = 512
  private let sqliteTransient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)
  private let started = ProcessInfo.processInfo.systemUptime
  private let noteNames = Set([
    "jetstream", "poll", "notModified", "delete", "stale", "reconnect", "failure", "intentStop",
    "intentRetry", "candidate", "refresh", "resolve", "seek", "confirm", "load", "expired",
    "durationMismatch", "identifierMismatch", "versionMismatch", "titleMismatch", "artistMismatch",
    "albumMismatch", "ambiguousMatch", "interruptionBegan", "interruptionResumable", "interruptionNoResume",
    "interruptionSuspended",
  ])
  private let encoder = JSONEncoder()
  private var directory: URL {
    manager.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
      .appendingPathComponent("ListenAlongDiagnostics", isDirectory: true)
  }
  private var exports: URL { directory.appendingPathComponent("Exports", isDirectory: true) }

  private init() {
    queue.async { [self] in
      try? manager.removeItem(at: exports)
    }
  }

  func record(_ trace: EngineTrace, owner: String) {
    enqueue(owner: owner) { [self] in try encoder.encode(trace) }
  }

  func note(_ event: String, owner: String) {
    guard noteNames.contains(event) else { return }
    let elapsed = Int((ProcessInfo.processInfo.systemUptime - started) * 1000)
    enqueue(owner: owner) {
      try JSONSerialization.data(withJSONObject: ["note": event, "elapsedMs": elapsed])
    }
  }

  // A mode change revokes queued diagnostic writes without deleting existing records.
  // Exports and Delete Traces still have their own serialized execution.
  func discardQueuedWrites() {
    lock.lock()
    writeGeneration += 1
    dropped.removeAll()
    lock.unlock()
  }

  func usage() async -> Int {
    await withCheckedContinuation { continuation in
      queue.async { [self] in continuation.resume(returning: diskUsage()) }
    }
  }

  func delete() async throws {
    try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
      lock.lock()
      generation += 1
      writeGeneration += 1
      dropped.removeAll()
      queue.async { [self] in
        do {
          try close()
          if manager.fileExists(atPath: directory.path) { try manager.removeItem(at: directory) }
          guard !manager.fileExists(atPath: directory.path) else { throw TraceError.unavailable }
          continuation.resume()
        } catch { continuation.resume(throwing: error) }
      }
      lock.unlock()
    }
  }

  func export(owner: String) async throws -> String {
    try await withCheckedThrowingContinuation { continuation in
      lock.lock()
      let version = generation
      queue.async { [self] in
        do {
          guard isCurrent(version) else { throw TraceError.superseded }
          let path = try makeExport(owner: owner, version: version)
          continuation.resume(returning: path)
        } catch { continuation.resume(throwing: error) }
      }
      lock.unlock()
    }
  }

  private func enqueue(owner: String, encode: @escaping () throws -> Data) {
    guard owner.utf8.count == 64, owner.allSatisfy({ $0.isHexDigit }) else { return }
    lock.lock()
    guard queued < 64 else {
      markDroppedLocked(owner)
      lock.unlock()
      return
    }
    queued += 1
    let version = writeGeneration
    queue.async { [self] in
      defer {
        lock.lock()
        queued -= 1
        lock.unlock()
      }
      guard isWriteCurrent(version) else { return }
      do {
        let data = try encode()
        guard data.count <= entryLimit else { throw TraceError.full }
        try appendWithRetry(data, owner: owner, version: version)
      } catch {
        lock.lock()
        if version == writeGeneration { markDroppedLocked(owner) }
        lock.unlock()
      }
    }
    lock.unlock()
  }

  // Bounded even if the native caller produces many accounts or events.
  private func markDroppedLocked(_ owner: String) {
    guard dropped.count < 64 || dropped[owner] != nil else { return }
    dropped[owner, default: 0] += 1
  }

  private func isCurrent(_ version: Int) -> Bool {
    lock.lock()
    defer { lock.unlock() }
    return version == generation
  }

  private func isWriteCurrent(_ version: Int) -> Bool {
    lock.lock()
    defer { lock.unlock() }
    return version == writeGeneration
  }

  private func pendingOmissions(owner: String) -> Int {
    lock.lock()
    defer { lock.unlock() }
    return dropped[owner, default: 0]
  }

  private func diskUsage() -> Int {
    guard let files = manager.enumerator(at: directory, includingPropertiesForKeys: [.fileSizeKey, .isRegularFileKey]) else { return 0 }
    var bytes = 0
    for case let file as URL in files {
      if let values = try? file.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey]), values.isRegularFile == true {
        bytes += values.fileSize ?? 0
      }
    }
    return bytes
  }

  private func protect(_ url: URL, folder: Bool = false) throws {
    try manager.setAttributes([.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication], ofItemAtPath: url.path)
    if folder {
      var url = url
      var values = URLResourceValues()
      values.isExcludedFromBackup = true
      try url.setResourceValues(values)
    }
  }

  private func open() throws {
    if database != nil { return }
    try manager.createDirectory(at: directory, withIntermediateDirectories: true)
    try protect(directory, folder: true)
    let path = directory.appendingPathComponent("trace.sqlite")
    var handle: OpaquePointer?
    guard sqlite3_open_v2(path.path, &handle, SQLITE_OPEN_CREATE | SQLITE_OPEN_READWRITE | SQLITE_OPEN_NOMUTEX, nil) == SQLITE_OK else {
      if let handle { sqlite3_close(handle) }
      throw TraceError.database
    }
    database = handle
    do {
      try protect(path)
      try execute("PRAGMA page_size=4096")
      try execute("PRAGMA journal_mode=WAL")
      try execute("PRAGMA synchronous=FULL")
      try execute("PRAGMA cache_size=512")
      try execute("PRAGMA cache_spill=OFF")
      sqlite3_busy_timeout(database, 150)
      try execute("PRAGMA wal_autocheckpoint=64")
      try execute("PRAGMA journal_size_limit=0")
      try execute("PRAGMA max_page_count=256")
      try execute("CREATE TABLE IF NOT EXISTS entries(id INTEGER PRIMARY KEY, owner TEXT NOT NULL, payload BLOB NOT NULL)")
      try execute("CREATE TABLE IF NOT EXISTS omissions(owner TEXT PRIMARY KEY, count INTEGER NOT NULL)")
      try reclaimWAL()
    } catch {
      try? close()
      throw error
    }
  }

  private func close() throws {
    guard let database else { return }
    guard sqlite3_close(database) == SQLITE_OK else { throw TraceError.database }
    self.database = nil
  }

  private func execute(_ sql: String) throws {
    try check(sqlite3_exec(database, sql, nil, nil, nil))
  }

  private func check(_ result: Int32, expected: Int32 = SQLITE_OK) throws {
    guard result != expected else { return }
    let primary = result & 0xFF
    if primary == SQLITE_BUSY || primary == SQLITE_LOCKED { throw TraceError.busy }
    if primary == SQLITE_FULL { throw TraceError.full }
    throw TraceError.database
  }

  private func statement<T>(_ sql: String, _ body: (OpaquePointer) throws -> T) throws -> T {
    var prepared: OpaquePointer?
    try check(sqlite3_prepare_v2(database, sql, -1, &prepared, nil))
    guard let prepared else { throw TraceError.database }
    defer { sqlite3_finalize(prepared) }
    return try body(prepared)
  }

  private func bind(_ text: String, _ statement: OpaquePointer, at index: Int32) throws {
    guard sqlite3_bind_text(statement, index, text, -1, sqliteTransient) == SQLITE_OK else { throw TraceError.database }
  }

  private func scalar(_ sql: String) throws -> Int {
    try statement(sql) { query in
      try check(sqlite3_step(query), expected: SQLITE_ROW)
      return Int(sqlite3_column_int64(query, 0))
    }
  }

  @discardableResult
  private func reclaimWAL() throws -> Bool {
    let result = sqlite3_wal_checkpoint_v2(database, nil, SQLITE_CHECKPOINT_TRUNCATE, nil, nil)
    // Readers can temporarily prevent truncation. Keep the existing WAL and
    // rely on the measured storage budget before allowing the next write.
    let primary = result & 0xFF
    let checkpointBlocked = primary == SQLITE_BUSY || primary == SQLITE_LOCKED
    if !checkpointBlocked { try check(result) }
    // The folder is protected and excluded from backup; explicitly protect support files too.
    for name in ["trace.sqlite-wal", "trace.sqlite-shm"] {
      let file = directory.appendingPathComponent(name)
      if manager.fileExists(atPath: file.path) { try protect(file) }
    }
    return !checkpointBlocked
  }

  private func evictOldest() throws {
    try execute("INSERT INTO omissions(owner, count) SELECT owner, count(*) FROM (SELECT owner FROM entries ORDER BY id LIMIT 16) GROUP BY owner ON CONFLICT(owner) DO UPDATE SET count = count + excluded.count")
    try execute("DELETE FROM entries WHERE id IN (SELECT id FROM entries ORDER BY id LIMIT 16)")
    // Metadata also shares the disk budget, including accounts no longer in use.
    try execute("DELETE FROM omissions WHERE owner NOT IN (SELECT owner FROM entries) AND owner NOT IN (SELECT owner FROM omissions ORDER BY rowid DESC LIMIT 64)")
  }

  private func scalarDatabaseBytes() -> Int {
    let path = directory.appendingPathComponent("trace.sqlite")
    return (try? path.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
  }

  private func appendWithRetry(_ payload: Data, owner: String, version: Int) throws {
    for attempt in 0..<3 {
      guard isWriteCurrent(version) else { throw TraceError.superseded }
      do {
        try append(payload, owner: owner, version: version)
        return
      } catch TraceError.busy {
        if attempt == 2 { throw TraceError.busy }
        // The utility queue is bounded. Never sleep on the audio actor.
        Thread.sleep(forTimeInterval: 0.05 * Double(attempt + 1))
      }
    }
  }

  private func append(_ payload: Data, owner: String, version: Int) throws {
    try open()
    // Reserve room for the entire worst-case transaction in the WAL before mutating.
    let reclaimed = try reclaimWAL()
    let databaseBytes = scalarDatabaseBytes()
    let possibleGrowth = max(0, databaseLimit - databaseBytes)
    // Reserve room for maximum dirty pages in the WAL plus growth of the main file.
    // When WAL cannot truncate, the existing sidecars are included in diskUsage.
    guard diskUsage() + databaseLimit + possibleGrowth + 128_000 <= totalLimit else {
      throw reclaimed ? TraceError.full : TraceError.busy
    }
    try execute("BEGIN IMMEDIATE")
    do {
      // Keep space for page headers, account keys, counters and the next incoming row.
      while try scalar("SELECT coalesce(sum(length(payload)), 0) FROM entries") + payload.count > 650_000
        || scalar("SELECT count(*) FROM entries") >= rowLimit {
        try evictOldest()
      }
      try statement("INSERT INTO entries(owner, payload) VALUES(?, ?)") { query in
        try bind(owner, query, at: 1)
        let result = payload.withUnsafeBytes { bytes in
          sqlite3_bind_blob(query, 2, bytes.baseAddress, Int32(bytes.count), sqliteTransient)
        }
        try check(result)
        try check(sqlite3_step(query), expected: SQLITE_DONE)
      }
      let omissions = pendingOmissions(owner: owner)
      if omissions > 0 {
        try statement("INSERT INTO omissions(owner, count) VALUES(?, ?) ON CONFLICT(owner) DO UPDATE SET count = count + excluded.count") { query in
          try bind(owner, query, at: 1)
          guard sqlite3_bind_int64(query, 2, Int64(omissions)) == SQLITE_OK, sqlite3_step(query) == SQLITE_DONE else {
            throw TraceError.database
          }
        }
      }
      guard isWriteCurrent(version) else { throw TraceError.superseded }
      try execute("COMMIT")
      lock.lock()
      if version == writeGeneration, omissions > 0 {
        let remaining = dropped[owner, default: 0] - omissions
        dropped[owner] = remaining > 0 ? remaining : nil
      }
      lock.unlock()
    } catch {
      try? execute("ROLLBACK")
      throw error
    }
    // A committed row must never be retried just because its checkpoint failed.
    _ = try? reclaimWAL()
  }

  private func makeExport(owner: String, version: Int) throws -> String {
    guard owner.utf8.count == 64, owner.allSatisfy({ $0.isHexDigit }) else { throw TraceError.unavailable }
    try open()
    try reclaimWAL()
    // A previous share completed or the app relaunched. Only one staging export is retained.
    if manager.fileExists(atPath: exports.path) { try manager.removeItem(at: exports) }
    try manager.createDirectory(at: exports, withIntermediateDirectories: true)
    try protect(exports, folder: true)
    var events = [Any]()
    var omitted = pendingOmissions(owner: owner)
    omitted += try statement("SELECT count FROM omissions WHERE owner = ?") { query in
      try bind(owner, query, at: 1)
      let result = sqlite3_step(query)
      if result == SQLITE_ROW { return Int(sqlite3_column_int64(query, 0)) }
      guard result == SQLITE_DONE else { throw TraceError.database }
      return 0
    }
    try statement("SELECT payload FROM entries WHERE owner = ? ORDER BY id") { query in
      try bind(owner, query, at: 1)
      var result = sqlite3_step(query)
      while result == SQLITE_ROW {
        if let blob = sqlite3_column_blob(query, 0) {
          let data = Data(bytes: blob, count: Int(sqlite3_column_bytes(query, 0)))
          if let row = try? JSONSerialization.jsonObject(with: data) {
            events.append(row)
          } else { omitted += 1 }
        } else { omitted += 1 }
        result = sqlite3_step(query)
      }
      guard result == SQLITE_DONE else { throw TraceError.database }
    }
    let bundle = Bundle.main
    let available = min(exportLimit, max(0, totalLimit - diskUsage()))
    let file = exports.appendingPathComponent("Listen-Along-Trace-\(UUID().uuidString).json")
    var data = Data()
    repeat {
      data = try JSONSerialization.data(withJSONObject: [
        "schema": engineSchema,
        "build": bundle.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "",
        "version": bundle.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "",
        "omittedEvents": omitted,
        "events": events,
      ], options: [.sortedKeys])
      if data.count <= available { break }
      guard !events.isEmpty else { throw TraceError.full }
      events.removeFirst()
      omitted += 1
    } while true
    guard isCurrent(version) else { throw TraceError.superseded }
    do {
      try data.write(to: file)
      try protect(file)
      guard diskUsage() <= totalLimit, isCurrent(version) else { throw TraceError.superseded }
      return file.absoluteString
    } catch {
      try? manager.removeItem(at: file)
      throw error
    }
  }
}
