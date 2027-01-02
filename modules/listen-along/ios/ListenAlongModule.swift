import ExpoModulesCore
import Foundation
import UIKit
import os

public final class ListenAlongModule: Module {
  @MainActor private lazy var host = ListenAlongHost { [weak self] value in
    self?.sendEvent("onSnapshot", value)
  }

  public func definition() -> ModuleDefinition {
    Name("ListenAlong")
    Events("onSnapshot")

    AsyncFunction("start") { (id: String, owner: String, friend: [String: Any], sources: [String: Any],
                            enhanced: Bool, scrobble: Bool, promise: Promise) in
      Task { @MainActor in
        do {
          try await self.host.join(id: id, owner: owner, friend: friend, sources: sources,
                                   enhanced: enhanced, scrobble: scrobble)
          promise.resolve()
        } catch { promise.reject(error) }
      }
    }
    AsyncFunction("stop") { (id: String, promise: Promise) in
      Task { @MainActor in promise.resolve(await self.host.stop(id)) }
    }
    AsyncFunction("snapshot") { (promise: Promise) in
      Task { @MainActor in promise.resolve(self.host.last) }
    }
    AsyncFunction("configure") { (id: String, config: [String: Any], promise: Promise) in
      Task { @MainActor in self.host.configure(id, config); promise.resolve() }
    }
    AsyncFunction("retry") { (id: String, promise: Promise) in
      Task { @MainActor in self.host.engine.retry(sessionID: id); promise.resolve() }
    }
    AsyncFunction("setMode") { (enhanced: Bool, promise: Promise) in
      Task { @MainActor in self.host.setMode(enhanced); promise.resolve() }
    }
    AsyncFunction("setScrobbling") { (id: String, enabled: Bool, promise: Promise) in
      Task { @MainActor in self.host.setScrobbling(id, enabled); promise.resolve() }
    }
    AsyncFunction("acknowledge") { (owner: String, token: String, promise: Promise) in
      Task { @MainActor in
        self.host.acknowledge(owner, token)
        promise.resolve()
      }
    }
    AsyncFunction("pendingScrobbles") { (owner: String, promise: Promise) in
      Task { @MainActor in promise.resolve(self.host.pendingScrobbles(owner)) }
    }
    AsyncFunction("traceUsage") { (promise: Promise) in
      Task { promise.resolve(await ListenAlongTrace.shared.usage()) }
    }
    AsyncFunction("deleteTraces") { (promise: Promise) in
      Task { @MainActor in
        self.host.engine.clearTrace()
        do { try await ListenAlongTrace.shared.delete(); promise.resolve() }
        catch { promise.reject(error) }
      }
    }
    AsyncFunction("exportTrace") { (owner: String, promise: Promise) in
      Task {
        do { promise.resolve(try await ListenAlongTrace.shared.export(owner: owner)) }
        catch { promise.reject(error) }
      }
    }
    OnCreate {
      _ = ListenAlongTrace.shared
      Task { @MainActor in await self.host.prepare() }
    }
    OnAppEntersForeground {
      Task { @MainActor in self.host.foreground() }
    }
    OnDestroy {
      Task { @MainActor in await self.host.shutdown() }
    }
  }
}

private enum ListenAlongJoinError: LocalizedError {
  case outputBusy
  var errorDescription: String? { "The previous listening session is still releasing its audio output." }
}

@MainActor
private final class ListenAlongHost {
  let engine = ListenAlongEngine()
  private let activity = FollowActivity()
  private let orphanCleanup = Task { @MainActor in await FollowActivity.endOrphanedActivities() }
  private let emit: ([String: Any]) -> Void
  private var feed: FriendStatusFeed?
  private var resolver: FollowResolver?
  private var observer: NSObjectProtocol?
  private var session = ""
  private var owner = ""
  private var sourceRevision = 0
  private var modeRevision = 0
  private var sequence = 0
  private var scrobble = false
  private var reportingPlay = -1
  private var heardBeforeOptIn = 0.0
  private var started: String?
  private var reported = false
  private var joinRevision = 0
  private let scrobbleKey = "listenAlong.pendingScrobbles.v1"
  private var pending = [[String: Any]]()
  private(set) var last: [String: Any]?
  private let intervals = FollowIntervals()

  init(emit: @escaping ([String: Any]) -> Void) {
    self.emit = emit
    if let data = UserDefaults.standard.data(forKey: scrobbleKey),
       let saved = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] {
      pending = saved
    }
    _ = ListenAlongTrace.shared
    engine.refresh = { [weak self] id in
      guard let self, self.session == id else { return }
      self.feed?.refresh(explicit: true)
    }
    engine.resolve = { [weak self] play in
      guard let resolver = self?.resolver else { throw CancellationError() }
      resolver.note = { [weak self] label in self?.note(label) }
      return try await resolver.candidates(for: play)
    }
    engine.note = { [weak self] label in self?.note(label) }
    engine.changed = { [weak self] state in self?.publish(state) }
    engine.trace = { [weak self] trace in
      guard let self, !self.owner.isEmpty, self.engine.snapshot.enhanced else { return }
      self.intervals.transition(trace.event.action)
      ListenAlongTrace.shared.record(trace, owner: self.owner)
    }
    observer = NotificationCenter.default.addObserver(
      forName: ListenAlongAttributes.actionNotification, object: nil, queue: .main
    ) { [weak self] notification in
      let completion = notification.object as? () -> Void
      guard let values = notification.userInfo as? [String: String] else { completion?(); return }
      Task { @MainActor in
        defer { completion?() }
        guard let self, let action = self.activity.validate(values) else { return }
        if action == "stop" {
          self.note("intentStop")
          _ = await self.stop(self.session)
        } else if [.unavailable, .interrupted].contains(self.engine.snapshot.phase) {
          self.note("intentRetry")
          self.engine.retry(sessionID: self.session)
        }
      }
    }
  }

  func prepare() async { await orphanCleanup.value }

  func join(id: String, owner: String, friend: [String: Any], sources: [String: Any],
            enhanced: Bool, scrobble: Bool) async throws {
    guard !id.isEmpty, !owner.isEmpty, let did = friend["did"] as? String, did.hasPrefix("did:"),
          let handle = friend["handle"] as? String else { throw URLError(.badURL) }
    joinRevision += 1
    let joining = joinRevision
    await prepare()
    guard joining == joinRevision else { throw CancellationError() }
    if !session.isEmpty {
      let previous = session
      guard await stop(previous) else {
        // Preserve the fenced, terminating session until its broker confirms release.
        // The rejected join cannot publish state or claim output from that session.
        if session == previous && engine.snapshot.phase == .ended && engine.snapshot.released { finish() }
        throw ListenAlongJoinError.outputBusy
      }
    }
    guard joining == joinRevision, session.isEmpty else { throw CancellationError() }
    self.owner = owner
    session = id
    self.scrobble = scrobble
    reportingPlay = -1
    sourceRevision += 1
    resolver = FollowResolver(sources)
    setMode(enhanced)
    let client = FriendStatusFeed(did: did, seed: friend["status"] as? [String: Any])
    client.publish = { [weak self] play, explicit in
      guard let self, self.session == id else { return }
      self.engine.observed(sessionID: id, play: play, refreshed: explicit)
    }
    client.failed = { [weak self] in self?.engine.refreshFailed(sessionID: id) }
    client.reconnected = { [weak self] in
      guard let self, self.session == id else { return }
      self.engine.reconnected()
    }
    client.note = { [weak self] label in self?.note(label) }
    feed = client
    activity.begin(id: id, epoch: engine.snapshot.epoch, did: did, handle: handle,
                   avatar: friend["avatar"] as? String)
    engine.start(sessionID: id, sourceRevision: sourceRevision)
    client.start()
  }

  func configure(_ id: String, _ config: [String: Any]) {
    guard id == session else { return }
    let next = FollowResolver(config)
    guard resolver?.matches(next) != true else { return }
    resolver = next
    sourceRevision += 1
    engine.updateSources(sourceRevision)
  }

  func setMode(_ enhanced: Bool) {
    modeRevision += 1
    let wasEnhanced = engine.snapshot.enhanced
    engine.setMode(enhanced: enhanced, revision: modeRevision)
    if wasEnhanced && !enhanced {
      intervals.end()
      ListenAlongTrace.shared.discardQueuedWrites()
    }
  }

  func setScrobbling(_ id: String, _ enabled: Bool) {
    guard session == id, scrobble != enabled else { return }
    scrobble = enabled
    heardBeforeOptIn = engine.snapshot.heard
    started = nil
  }

  func pendingScrobbles(_ owner: String) -> [[String: Any]] {
    pending.filter { $0["owner"] as? String == owner }.map { entry in
      var value = entry
      value.removeValue(forKey: "owner")
      return value
    }
  }

  func acknowledge(_ owner: String, _ token: String) {
    pending.removeAll { $0["owner"] as? String == owner && $0["id"] as? String == token }
    savePending()
  }

  private func savePending() {
    if let data = try? JSONSerialization.data(withJSONObject: pending) {
      UserDefaults.standard.set(data, forKey: scrobbleKey)
    }
  }

  func foreground() {
    if !session.isEmpty {
      engine.reconnected()
      publish(engine.snapshot)
    }
  }

  func stop(_ id: String) async -> Bool {
    guard session == id, !id.isEmpty else { return session.isEmpty }
    feed?.cancel()
    if engine.snapshot.phase == .ended && engine.snapshot.released { finish(); return true }
    let released = await engine.stop(sessionID: id)
    if session == id && released { finish() }
    return released || session.isEmpty
  }

  private func finish() {
    feed?.cancel()
    feed = nil
    resolver = nil
    activity.end()
    intervals.end()
    owner = ""
    session = ""
  }

  func shutdown() async {
    if let observer { NotificationCenter.default.removeObserver(observer) }
    observer = nil
    _ = await stop(session)
  }

  private func note(_ label: String) {
    if !owner.isEmpty && engine.snapshot.enhanced {
      ListenAlongTrace.shared.note(label, owner: owner)
    }
  }

  private func publish(_ value: EngineSnapshot) {
    guard !session.isEmpty, session == value.sessionID else { return }
    if reportingPlay != value.playID {
      reportingPlay = value.playID
      heardBeforeOptIn = 0
      reported = false
      started = nil
    }
    if scrobble && value.phase == .playing, let track = value.candidate?.track {
      if started == nil { started = ISO8601DateFormatter().string(from: Date()) }
      if !reported, let started, value.duration > 0,
         value.heard - heardBeforeOptIn >= min(value.duration / 2, 240) {
        reported = true
        // Preserve only public song metadata needed by the account scrobble queue.
        let fields = ["id", "title", "artist", "artists", "album", "albumId", "artistId", "duration",
                      "recordingMbId", "releaseMbId", "musicBrainzId", "trackMbId", "isrc", "catalogId", "libraryId", "coverArt"]
        let metadata = track.filter { fields.contains($0.key) }
        pending.append(["id": UUID().uuidString, "owner": owner, "track": metadata, "time": started])
        if pending.count > 256 { pending.removeFirst() }
        savePending()
      }
    }
    sequence += 1
    var payload: [String: Any] = [
      "sessionID": session, "sequence": sequence, "phase": value.phase.rawValue,
      "released": value.released, "enhanced": value.enhanced, "playID": value.playID,
      "position": value.position, "duration": value.duration, "heard": value.heard,
      "scrobbles": pendingScrobbles(owner)
    ]
    payload["status"] = value.play?.metadata
    payload["track"] = value.candidate?.track
    last = payload
    emit(payload)
    if value.phase == .ended {
      feed?.cancel()
      if value.released { finish() }
    } else {
      activity.update(value)
    }
  }
}

@MainActor
private final class FollowIntervals {
  private let log = OSSignposter(subsystem: "stream.kralsei.listeningbuddies", category: "ListenAlong")
  private var current: (StaticString, OSSignpostIntervalState)?
  func end() {
    if let (name, state) = current { log.endInterval(name, state) }
    current = nil
  }
  func transition(_ action: EngineAction) {
    let name: StaticString
    switch action {
    case .observe, .resume, .reconfigure: name = "Resolve"
    case .select, .alternative, .retrySource: name = "Load"
    case .seeking: name = "Seek"
    case .prepared, .seek: name = "Confirm"
    case .confirmed, .stop, .idle, .exhausted, .interrupt: end(); return
    default: return
    }
    end()
    current = (name, log.beginInterval(name))
  }
}
