import Foundation

@MainActor final class FriendStatusFeed {
  private struct Register {
    var value: EnginePlay?
    var revision = 0
    var streamTime: Int64 = 0
    var streamRevision: String?
    var cid: String?
    var etag: String?
    var deleted = false
    var retiredCIDs = [String]()
    var pendingCID: String?

    mutating func replaceCID(_ next: String?) {
      if let cid, cid != next {
        retiredCIDs.append(cid)
        if retiredCIDs.count > 16 { retiredCIDs.removeFirst() }
      }
      cid = next
      pendingCID = nil
    }
  }
  private let did: String
  private let collections = ["fm.teal.actor.status", "fm.teal.alpha.actor.status"]
  private var registers = [String: Register]()
  private var seed: EnginePlay?
  private var socket: URLSessionWebSocketTask?
  private var stream, timer, poll: Task<Void, Never>?
  private var closed = false
  private var explicitPending = false
  private var explicitInFlight = false
  private var offset = 0.0
  private var uncertainty = Double.infinity
  private var clockSample: (wall: Date, monotonic: Double)?
  var publish: (EnginePlay?, Bool) -> Void = { _, _ in }
  var failed: () -> Void = {}
  var reconnected: () -> Void = {}
  var note: (String) -> Void = { _ in }
  init(did: String, seed: [String: Any]?) {
    self.did = did
    self.seed = seed.flatMap { Self.parse($0) }
  }
  static func date(_ value: Any?) -> Date? {
    guard let text = value as? String else { return nil }
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return formatter.date(from: text) ?? ISO8601DateFormatter().date(from: text)
  }
  private static func string(_ value: Any?) -> String? {
    guard let text = value as? String, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
    return text
  }
  private static func normalized(_ value: String) -> String {
    value.precomposedStringWithCompatibilityMapping.lowercased().split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
  }
  private static func parse(_ raw: [String: Any]) -> EnginePlay? {
    guard let start = date(raw["time"]), let item = raw["item"] as? [String: Any],
          let title = string(item["trackName"]) else { return nil }
    let expiry = min(date(raw["expiry"]) ?? start.addingTimeInterval(600), start.addingTimeInterval(10800))
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    let time = formatter.string(from: start)
    var artists = (item["artists"] as? [Any] ?? []).compactMap { value -> [String: Any]? in
      let artist = value as? [String: Any]
      guard let name = string(artist?["artistName"]) ?? string(artist?["name"]) ?? string(value) else { return nil }
      var parsed: [String: Any] = ["artistName": name]
      parsed["artistMbId"] = string(artist?["artistMbId"]) ?? string(artist?["mbid"])
      return parsed
    }
    if artists.isEmpty {
      artists = (item["artistNames"] as? [Any] ?? []).compactMap { string($0).map { ["artistName": $0] } }
    }
    var parsed: [String: Any] = ["trackName": title, "artists": artists, "playedTime": time,
                                 "submissionClientAgent": string(item["submissionClientAgent"]) ?? ""]
    for key in ["trackMbId", "recordingMbId", "releaseName", "releaseMbId", "isrc"] { parsed[key] = string(item[key]) }
    let duration = (item["duration"] as? Double).flatMap { $0.isFinite && $0 > 0 ? $0 : nil }
    parsed["duration"] = duration
    let key = [time, normalized(title), artists.compactMap { string($0["artistName"]).map(normalized) }.joined(separator: ",")].joined(separator: "|")
    var metadata: [String: Any] = ["time": time, "expiry": formatter.string(from: expiry), "item": parsed]
    metadata["listeningAlongWith"] = string(raw["listeningAlongWith"])
    return EnginePlay(key: key, startedAt: start, duration: duration, metadata: metadata)
  }

  private func send(_ explicit: Bool) {
    let wall = Date()
    let monotonic = ProcessInfo.processInfo.systemUptime
    if let sample = clockSample, abs(wall.timeIntervalSince(sample.wall) - (monotonic - sample.monotonic)) > 2 {
      offset = 0
      uncertainty = .infinity
      clockSample = nil
    }
    let currentTime = wall.addingTimeInterval(offset)
    func valid(_ value: EnginePlay?) -> EnginePlay? {
      guard let value, let expiry = Self.date(value.metadata["expiry"]), expiry > currentTime else { return nil }
      return value
    }
    // Iterating the primary collection first also makes equal timestamps stable.
    var selected: EnginePlay?
    for collection in collections {
      if let next = valid(registers[collection]?.value), selected.map({ next.startedAt > $0.startedAt }) ?? true {
        selected = next
      }
    }
    if registers.isEmpty { selected = valid(seed) }
    selected?.offset = offset
    selected?.uncertainty = uncertainty
    publish(selected, explicit)
  }
  func start() {
    guard !closed, stream == nil else { return }
    send(false)
    reconcile()
    timer = Task { [weak self] in
      while let self, !Task.isCancelled, !self.closed {
        try? await Task.sleep(nanoseconds: UInt64.random(in: 13...17) * 1_000_000_000)
        guard !Task.isCancelled else { return }
        self.send(false)
        self.reconcile()
      }
    }
    stream = Task { [weak self] in
      let hosts = ["jetstream2.us-east.bsky.network", "jetstream1.us-east.bsky.network", "jetstream2.us-west.bsky.network", "jetstream1.us-west.bsky.network"]
      var attempt = 0
      var cursor: Int64 = 0
      while let self, !Task.isCancelled, !self.closed {
        var url = URLComponents()
        url.scheme = "wss"
        url.host = hosts[attempt % hosts.count]
        url.path = "/subscribe"
        url.queryItems = [URLQueryItem(name: "wantedDids", value: self.did)] + self.collections.map { URLQueryItem(name: "wantedCollections", value: $0) }
        if cursor > 0 { url.queryItems?.append(URLQueryItem(name: "cursor", value: String(max(0, cursor - 2_000_000)))) }
        guard let endpoint = url.url else { return }
        let socket = URLSession.shared.webSocketTask(with: endpoint)
        self.socket = socket
        socket.resume()
        if attempt > 0 { self.note("reconnect"); self.reconnected() }
        do {
          while !Task.isCancelled, !self.closed {
            let frame = try await socket.receive()
            guard !Task.isCancelled, !self.closed else { return }
            let data: Data
            switch frame {
            case .data(let value): data = value
            case .string(let value): data = Data(value.utf8)
            @unknown default: continue
            }
            guard let event = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  event["kind"] as? String == "commit", let time = event["time_us"] as? Int64,
                  event["did"] as? String == self.did, let commit = event["commit"] as? [String: Any],
                  let collection = commit["collection"] as? String, self.collections.contains(collection),
                  commit["rkey"] as? String == "self", let operation = commit["operation"] as? String,
                  ["create", "update", "delete"].contains(operation) else { continue }
            cursor = max(cursor,time)
            self.note("jetstream")
            var register = self.registers[collection] ?? Register()
            let rev = commit["rev"] as? String
            if let rev, let previous = register.streamRevision {
              guard rev > previous else { continue }
            } else if time <= register.streamTime { continue }
            let cid = commit["cid"] as? String
            register.streamTime = max(time, register.streamTime)
            register.streamRevision = rev ?? register.streamRevision
            register.revision += 1
            register.etag = nil
            register.deleted = operation == "delete"
            register.replaceCID(register.deleted ? nil : cid)
            register.value = register.deleted ? nil : (commit["record"] as? [String: Any]).flatMap { Self.parse($0) }
            self.registers[collection] = register
            self.seed = nil
            self.send(false)
            attempt = 0
          }
        } catch { }
        socket.cancel(with: .goingAway, reason: nil)
        guard !Task.isCancelled else { return }
        attempt += 1
        try? await Task.sleep(nanoseconds: UInt64(min(30, 1 << min(attempt, 5))) * 1_000_000_000)
      }
    }
  }
  func reconcile() { refresh(explicit: false) }
  func refresh(explicit: Bool) {
    guard !closed else { return }
    if poll != nil {
      if explicit && !explicitInFlight { explicitPending = true }
      return
    }
    explicitInFlight = explicit
    poll = Task { [weak self] in
      guard let self else { return }
      var success = false
      for collection in self.collections {
        guard !Task.isCancelled, !self.closed else { return }
        let before = self.registers[collection] ?? Register()
        var url = URLComponents(string: "https://slingshot.microcosm.blue/xrpc/com.atproto.repo.getRecord")!
        url.queryItems = [.init(name: "repo", value: self.did), .init(name: "collection", value: collection), .init(name: "rkey", value: "self")]
        guard let endpoint = url.url else { continue }
        var request = URLRequest(url: endpoint, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 8)
        if !before.deleted, before.value != nil, let etag = before.etag {
          request.setValue(etag, forHTTPHeaderField: "If-None-Match")
        }
        let sent = Date()
        let sentMonotonic = ProcessInfo.processInfo.systemUptime
        do {
          self.note("poll")
          let (data, response) = try await URLSession.shared.data(for: request)
          guard !Task.isCancelled, !self.closed, let http = response as? HTTPURLResponse else { continue }
          guard (self.registers[collection]?.revision ?? 0) == before.revision else {
            // A newer stream mutation already provided fresh status for this collection.
            success = true
            continue
          }
          if let date = http.value(forHTTPHeaderField: "Date") {
            let formatter = DateFormatter()
            formatter.locale = Locale(identifier: "en_US_POSIX")
            formatter.dateFormat = "EEE, dd MMM yyyy HH:mm:ss z"
            let received = Date()
            let receivedMonotonic = ProcessInfo.processInfo.systemUptime
            let rtt = receivedMonotonic - sentMonotonic
            let age = Double(http.value(forHTTPHeaderField: "Age") ?? "0") ?? .infinity
            if let server = formatter.date(from: date), rtt < 2, age == 0,
               abs(received.timeIntervalSince(sent) - rtt) < 0.25 {
              self.offset = server.timeIntervalSince(sent) - rtt / 2
              self.uncertainty = rtt / 2 + 1
              self.clockSample = (received, receivedMonotonic)
            }
          }
          if http.statusCode == 304, before.value != nil, !before.deleted { success = true; continue }
          let body = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
          var next = before
          if http.statusCode == 404 || (http.statusCode == 400 && body?["error"] as? String == "RecordNotFound") {
            next.deleted = true
            next.value = nil
            next.replaceCID(nil)
          } else if http.statusCode == 200, let record = body?["value"] as? [String: Any],
                    let cid = body?["cid"] as? String {
            // A CID is not itself a revision. Keep a tombstone through stale
            // responses until an independent reconciliation confirms new content.
            guard !before.retiredCIDs.contains(cid) else { continue }
            if before.deleted, before.streamTime > 0, before.pendingCID != cid {
              next.pendingCID = cid
              next.revision += 1
              self.registers[collection] = next
              continue
            }
            next.value = Self.parse(record)
            next.deleted = false
            next.replaceCID(cid)
          } else { continue }
          next.etag = http.value(forHTTPHeaderField: "ETag")
          next.revision += 1
          self.registers[collection] = next
          self.seed = nil
          success = true
        } catch { }
      }
      guard !self.closed else { return }
      let pending = self.explicitPending
      self.explicitPending = false
      self.explicitInFlight = false
      self.poll = nil
      if success { self.send(explicit) } else if explicit { self.failed() }
      if pending { self.refresh(explicit: true) }
    }
  }
  func cancel() {
    closed = true
    stream?.cancel(); timer?.cancel(); poll?.cancel()
    socket?.cancel(with: .goingAway, reason: nil)
    stream = nil; timer = nil; poll = nil; socket = nil
  }
}
