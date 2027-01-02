import AVFoundation
import MediaPlayer
import UIKit

@MainActor
final class ListenAlongEngine {
  var refresh: (String) -> Void = { _ in }
  var resolve: (EnginePlay) async throws -> [EngineCandidate] = { _ in [] }
  var changed: (EngineSnapshot) -> Void = { _ in }
  var trace: (EngineTrace) -> Void = { _ in }
  var note: (String) -> Void = { _ in }

  let epoch = UUID().uuidString
  private var sessionID = ""
  private var log = EngineLog()
  private var state: EngineState { log.state }
  private let broker = EngineBroker()
  private var worker, watchdog, drain, backup: Task<Void, Never>?
  private var prepared: (index: Int, asset: AVURLAsset)?
  private var observers = [NSObjectProtocol]()
  private var routeLost = false
  private var interrupted = false
  private var awaitingRefresh = false
  private var play: EnginePlay?
  private var copies = [EngineCandidate]()
  private var candidate: EngineCandidate? {
    guard let index = state.choice, copies.indices.contains(index) else { return nil }
    return copies[index]
  }
  private var position = 0.0
  private var duration = 0.0
  private var heard = 0.0
  private var alertedKeys = [String]()
  private var completed: String?
  private var health = [String: EngineHealth]()
  private var scores = [EngineScore]()
  private var drift = EngineDrift()
  private var output: EngineOutput?
  private var started = ProcessInfo.processInfo.systemUptime
  private var phaseStart = ProcessInfo.processInfo.systemUptime
  private var now: Double { ProcessInfo.processInfo.systemUptime }

  var snapshot: EngineSnapshot { makeSnapshot(alert: false) }

  private func makeSnapshot(alert: Bool) -> EngineSnapshot {
    EngineSnapshot(epoch: epoch, sessionID: sessionID, sequence: state.sequence,
      playID: state.playID, attemptID: state.attemptID, sourceRevision: state.sourceRevision,
      modeRevision: state.modeRevision, enhanced: state.enhanced, alert: alert,
      released: broker.released, phase: state.phase, play: play, candidate: candidate,
      position: position, duration: duration, heard: heard)
  }

  func clearTrace() {
    log.clear()
    started = now
    phaseStart = started
    scores.removeAll()
  }

  private func emit(_ action: EngineAction, revision: Int = 0, enabled: Bool = false,
                    reason: EngineReason? = nil, index: Int? = nil, notify: Bool = true) {
    let before = state
    let event = EngineEvent(sequence: before.sequence + 1, action: action, owner: before.ticket,
                            revision: revision, enabled: enabled, reason: reason, candidate: index)
    guard log.append(event) else { refresh(sessionID); return }
    if before.attemptID != state.attemptID {
      worker?.cancel()
      watchdog?.cancel()
      worker = nil
      watchdog = nil
      broker.revoke()
      output = nil
      drift = EngineDrift()
      position = 0
      if state.lease == nil { cancelBackup() }
    }
    let alert = action == .exhausted && !before.alerted && state.alerted
    if alert, let play {
      if alertedKeys.count == 64 { alertedKeys.removeFirst() }
      alertedKeys.append(play.key)
    }
    if state.enhanced && state.session > 0 && (state.phase != .ended || action == .stop || action == .released) {
      func millis(_ value: Double) -> Int { value.isFinite ? Int(min(1e9, max(0, value * 1000))) : 0 }
      trace(EngineTrace(checkpoint: before, event: event, elapsedMs: millis(now - started),
        phaseMs: millis(now - phaseStart), targetMs: millis(play?.target ?? 0),
        actualMs: millis(position), source: candidate?.media.kind, scores: scores,
        background: UIApplication.shared.applicationState != .active))
    }
    scores.removeAll()
    if state.phase != before.phase || action == .prepared || action == .seeking { phaseStart = now }
    if notify { changed(makeSnapshot(alert: alert)) }
  }

  private func valid(_ ticket: EngineTicket) -> Bool {
    guard state.ticket == ticket, state.phase != .ended else {
      if state.session == ticket.session && state.phase != .ended {
        emit(.rejected, reason: .superseded, notify: false)
      }
      return false
    }
    return !Task.isCancelled
  }

  func start(sessionID: String, sourceRevision: Int) {
    guard !sessionID.isEmpty, sessionID != self.sessionID else { return }
    if state.phase != .ended { end() }
    drain?.cancel()
    self.sessionID = sessionID
    clearTrace()
    MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
    emit(.join, revision: sourceRevision)
    installObservers(sessionID)
    refresh(sessionID)
  }

  func stop(sessionID: String) async -> Bool {
    guard sessionID == self.sessionID else { return false }
    if state.phase != .ended { end() }
    let limit = now + 3
    while self.sessionID == sessionID && !broker.released && now < limit {
      do { try await Task.sleep(nanoseconds: 50_000_000) } catch { return false }
    }
    return self.sessionID == sessionID && broker.released
  }

  private func end() {
    for observer in observers { NotificationCenter.default.removeObserver(observer) }
    observers.removeAll()
    play = nil
    completed = nil
    duration = 0
    heard = 0
    interrupted = false
    routeLost = false
    awaitingRefresh = false
    health.removeAll()
    alertedKeys.removeAll()
    emit(.stop)
    copies.removeAll()
    if !broker.released {
      let session = state.session
      drain = Task { [weak self] in
        while !Task.isCancelled, let self, self.state.session == session {
          if self.broker.released { self.emit(.released); return }
          try? await Task.sleep(nanoseconds: 250_000_000)
        }
      }
    }
  }

  func setMode(enhanced: Bool, revision: Int) {
    guard revision > state.modeRevision else { return }
    let switched = enhanced != state.enhanced
    if switched { clearTrace() }
    emit(.mode, revision: revision, enabled: enhanced)
    cancelBackup()
    if switched {
      if drift.adjusted { output?.rate(1) }
      drift = EngineDrift()
      health.removeAll()
    }
    if enhanced { prepareBackup() }
  }

  func updateSources(_ revision: Int) {
    guard state.phase != .ended, revision > state.sourceRevision else { return }
    health.removeAll()
    emit(.reconfigure, revision: revision, notify: false)
    if interrupted || routeLost { emit(.interrupt); return }
    guard play != nil else { emit(.idle); return }
    changed(snapshot)
    resolveCurrent()
  }

  func observed(sessionID: String, play incoming: EnginePlay?, refreshed: Bool = false) {
    guard sessionID == self.sessionID, state.phase != .ended else { return }
    let revisit = awaitingRefresh && refreshed
    if refreshed { awaitingRefresh = false }
    guard let incoming, incoming.key != completed,
          incoming.duration.map({ $0 <= 0 || incoming.target < $0 }) ?? true else {
      if incoming == nil { completed = nil }
      if play != nil || (state.phase == .interrupted && !interrupted && !routeLost && refreshed) {
        idle()
      }
      return
    }
    let newPlay = play?.key != incoming.key
    play = incoming
    if newPlay {
      heard = 0
      duration = incoming.duration ?? 0
      completed = nil
      awaitingRefresh = false
      emit(.observe, enabled: alertedKeys.contains(incoming.key), notify: !interrupted && !routeLost)
      if interrupted || routeLost { emit(.interrupt); return }
    } else {
      guard revisit, !interrupted, !routeLost,
            state.phase == .interrupted || state.phase == .unavailable else { return }
      emit(.resume)
    }
    resolveCurrent()
  }

  private func idle(finished: Bool = false) {
    if finished { completed = play?.key }
    play = nil
    heard = 0
    duration = 0
    emit(interrupted || routeLost ? .interrupt : .idle)
    copies.removeAll()
  }

  func retry(sessionID: String) {
    guard sessionID == self.sessionID, !awaitingRefresh, !interrupted,
          state.phase == .unavailable || state.phase == .interrupted else { return }
    routeLost = false // Explicit user consent to use the current route.
    awaitingRefresh = true
    refresh(sessionID)
  }

  func reconnected() {
    guard state.phase != .ended, !awaitingRefresh else { return }
    if state.phase == .unavailable || state.phase == .interrupted && !routeLost && !interrupted {
      awaitingRefresh = true
    }
    refresh(sessionID)
  }

  func refreshFailed(sessionID: String) {
    guard sessionID == self.sessionID else { return }
    awaitingRefresh = false
  }

  private func resolveCurrent() {
    guard let play else { return }
    copies.removeAll()
    let ticket = state.ticket
    timeout(ticket, seconds: 25)
    worker = Task {
      do {
        let options = try await resolve(play)
        guard valid(ticket) else { return }
        copies = Array(options.prefix(64))
        guard let index = choose() else { emit(.exhausted, reason: .noMatch); return }
        attempt(index, action: .select)
      } catch {
        if valid(ticket) { emit(.exhausted, reason: .load) }
      }
    }
  }

  private func timeout(_ ticket: EngineTicket, seconds: UInt64) {
    watchdog?.cancel()
    watchdog = Task {
      do { try await Task.sleep(nanoseconds: seconds * 1_000_000_000) } catch { return }
      guard valid(ticket) else { return }
      fail(.timeout)
    }
  }

  private func attempt(_ index: Int, action: EngineAction, reason: EngineReason? = nil) {
    guard copies.indices.contains(index) else { emit(.exhausted, reason: .noMatch); return }
    let copy = copies[index]
    let asset = index == prepared?.index ? prepared?.asset : nil
    if asset != nil { prepared = nil }
    if action != .retrySource { cancelBackup() }
    duration = copy.duration ?? play?.duration ?? 0
    let previousAttempt = state.attemptID
    emit(action, reason: reason, index: index)
    guard state.attemptID != previousAttempt, state.choice == index else { return }
    let ticket = state.ticket
    let session = sessionID
    timeout(ticket, seconds: 20)
    prepareBackup()
    worker = Task {
      do {
        if action == .retrySource { try await Task.sleep(nanoseconds: 700_000_000) }
        let limit = now + 3
        while valid(ticket) && !broker.released && now < limit {
          try await Task.sleep(nanoseconds: 50_000_000)
        }
        guard valid(ticket) else { return }
        guard let adapter = broker.acquire(copy.media) else { emit(.exhausted, reason: .release); return }
        output = adapter
        try await adapter.prepare(asset: asset) { [weak self] in
          guard let self, self.sessionID == session, self.state.ticket == ticket,
                self.state.phase != .ended else { return }
          self.end()
        }
        guard valid(ticket), let play else { return }
        emit(.prepared, notify: false)
        let actualDuration = adapter.sample.duration
        if actualDuration > 0 { duration = actualDuration }
        let target = play.target
        guard duration <= 0 || target < duration else { idle(finished: true); return }
        emit(.seeking, notify: false)
        try await seek(adapter, to: target)
        guard valid(ticket) else { return }
        try await adapter.start(track: copy.track, duration: duration, position: target)
        guard valid(ticket) else { return }
        try await monitor(ticket, adapter)
      } catch {
        guard valid(ticket) else { return }
        switch error as? EngineOutputError {
        case .access?: fail(.access)
        case .seek?: fail(.seek)
        default: fail(.load)
        }
      }
    }
  }

  private func seek(_ adapter: EngineOutput, to target: Double) async throws {
    do {
      try await adapter.seek(target)
    } catch is CancellationError {
      throw CancellationError()
    } catch {
      throw EngineOutputError.seek
    }
  }

  private func fail(_ reason: EngineReason) {
    if duration > 0, let play, play.target >= duration { idle(finished: true); return }
    guard let index = state.choice, copies.indices.contains(index) else { emit(.exhausted, reason: reason); return }
    if reason != .access {
      if state.enhanced { health[copies[index].source, default: EngineHealth()].failed(at: now) }
      if !state.retried { attempt(index, action: .retrySource, reason: reason); return }
    }
    if let next = choose() { attempt(next, action: .alternative, reason: reason) }
    else { emit(.exhausted, reason: reason) }
  }

  private func monitor(_ ticket: EngineTicket, _ adapter: EngineOutput) async throws {
    var previous = adapter.sample.position
    var lastAdvance = now
    var lastSample = now
    var correctedStart = false
    while valid(ticket) {
      try await Task.sleep(nanoseconds: state.phase == .playing ? 1_000_000_000 : 250_000_000)
      guard valid(ticket), let play else { return }
      let sample = adapter.sample
      let length = sample.duration > 0 ? sample.duration : duration
      let nearEnd = length > 0 && max(previous, sample.position) >= length - 1.25
      if sample.finished || (length > 0 && play.target >= length)
          || (state.phase == .playing && !sample.playing && nearEnd) {
        idle(finished: true)
        return
      }
      if sample.failed { fail(.load); return }
      let elapsed = now - lastSample
      let advancement = sample.position - previous
      lastSample = now
      previous = sample.position
      guard sample.playing, advancement > 0.01 else {
        if now - lastAdvance > 15 { fail(.stalled); return }
        if drift.adjusted { adapter.rate(1) }
        drift = EngineDrift()
        continue
      }
      lastAdvance = now
      position = sample.position
      duration = length
      if state.phase != .playing {
        // Shared players can report playing before a requested seek has taken effect.
        // Refresh the target once and confirm actual progress at that position.
        let tolerance = max(2.5, play.uncertainty.isFinite ? 2 * play.uncertainty : 2.5)
        if abs(play.target - sample.position) > tolerance {
          guard !correctedStart else { throw EngineOutputError.seek }
          correctedStart = true
          emit(.seeking, notify: false)
          try await seek(adapter, to: play.target)
          try await Task.sleep(nanoseconds: 500_000_000)
          guard valid(ticket) else { return }
          previous = adapter.sample.position
          lastSample = now
          lastAdvance = now
          continue
        }
        heard += min(advancement, elapsed, 2)
        watchdog?.cancel()
        cancelBackup()
        if state.enhanced, let candidate { health.removeValue(forKey: candidate.source) }
        emit(.confirmed)
        adapter.updateProgress()
      } else {
        heard += min(advancement, elapsed, 2)
        emit(.progress)
        adapter.updateProgress()
      }
      let correction = drift.observe(error: play.target - position, uncertainty: play.uncertainty,
        time: now, canAdjust: state.enhanced && adapter.supportsRate)
      switch correction {
      case .none: break
      case .rate(let value):
        adapter.rate(value)
        emit(value == 1 ? .restore : .adjust, notify: false)
      case .seek:
        emit(.seek, notify: false)
        adapter.rate(1)
        timeout(ticket, seconds: 10)
        try await seek(adapter, to: play.target)
        guard valid(ticket) else { return }
        watchdog?.cancel()
        adapter.updateProgress()
        previous = adapter.sample.position
        lastSample = now
        lastAdvance = now
      }
    }
  }

  private var constrained: Bool {
    let process = ProcessInfo.processInfo
    return process.isLowPowerModeEnabled || process.thermalState.rawValue >= ProcessInfo.ThermalState.serious.rawValue
  }

  private func choose(record: Bool = true) -> Int? {
    let available = copies.indices.filter { !state.tried.contains($0) }
    guard state.enhanced else { return available.first }
    let pressure = constrained
    let ranked = available.map { index -> (Int, EngineScore) in
      let copy = copies[index]
      let status = health[copy.source] ?? EngineHealth()
      let cost = copy.media.kind == .file ? 0 : (pressure ? 12 : 3)
      return (index, EngineScore(kind: copy.media.kind, priority: copy.priority,
        confidence: copy.confidence, failures: status.failures, cost: cost, cooling: status.until > now))
    }
    if record { scores = ranked.map { $0.1 } }
    return ranked.min { lhs, rhs in
      if lhs.1.cooling != rhs.1.cooling { return !lhs.1.cooling }
      if lhs.1.priority != rhs.1.priority { return lhs.1.priority < rhs.1.priority }
      if lhs.1.rank != rhs.1.rank { return lhs.1.rank > rhs.1.rank }
      return lhs.0 < rhs.0
    }?.0
  }

  private func cancelBackup() {
    backup?.cancel()
    backup = nil
    prepared?.asset.cancelLoading()
    prepared = nil
  }

  private func prepareBackup() {
    guard state.enhanced, !constrained, state.lease != nil, state.phase != .playing,
          backup == nil, prepared == nil, let index = choose(record: false),
          (health[copies[index].source]?.until ?? 0) <= now else { return }
    switch copies[index].media {
    case let .file(url), let .stream(url):
      let asset = AVURLAsset(url: url)
      let revision = state.modeRevision
      let playID = state.playID
      backup = Task {
        let playable = try? await withTaskCancellationHandler {
          try await asset.load(.isPlayable)
        } onCancel: { asset.cancelLoading() }
        guard !Task.isCancelled, state.enhanced, state.modeRevision == revision,
              state.playID == playID else { return }
        backup = nil
        if playable == true && !constrained { prepared = (index, asset) }
      }
    default: break // MusicKit and MediaPlayer share queues. Never queue a backup.
    }
  }

  private func installObservers(_ session: String) {
    let center = NotificationCenter.default
    let names = [
      AVAudioSession.interruptionNotification, AVAudioSession.routeChangeNotification,
      AVAudioSession.mediaServicesWereResetNotification, ProcessInfo.thermalStateDidChangeNotification,
      Notification.Name.NSProcessInfoPowerStateDidChange, UIApplication.didReceiveMemoryWarningNotification,
      UIApplication.protectedDataDidBecomeAvailableNotification
    ]
    for name in names {
      observers.append(center.addObserver(forName: name, object: nil, queue: .main) { [weak self] note in
        let type = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
        let options = note.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0
        let route = note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt
        let suspended = note.userInfo?[AVAudioSessionInterruptionWasSuspendedKey] as? Bool ?? false
        Task { @MainActor in
          guard let self, self.sessionID == session, self.state.phase != .ended else { return }
          switch name {
          case AVAudioSession.interruptionNotification:
            if type == AVAudioSession.InterruptionType.began.rawValue {
              self.note(suspended ? "interruptionSuspended" : "interruptionBegan")
              self.interrupted = true
              self.awaitingRefresh = false
              self.emit(.interrupt, reason: .interruption)
            } else if type == AVAudioSession.InterruptionType.ended.rawValue {
              self.interrupted = false
              if AVAudioSession.InterruptionOptions(rawValue: options).contains(.shouldResume) {
                self.note("interruptionResumable")
                if !self.routeLost { self.reconnected() }
              } else {
                self.note("interruptionNoResume")
                self.routeLost = true
              }
            }
          case AVAudioSession.routeChangeNotification:
            if route == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue {
              self.awaitingRefresh = false
              self.routeLost = true
              self.emit(.interrupt, reason: .route)
            }
          case AVAudioSession.mediaServicesWereResetNotification:
            self.awaitingRefresh = false
            self.emit(.interrupt, reason: .system)
            self.reconnected()
          case UIApplication.protectedDataDidBecomeAvailableNotification:
            if self.state.phase == .unavailable { self.reconnected() }
          default:
            if self.constrained || name == UIApplication.didReceiveMemoryWarningNotification {
              self.cancelBackup()
            }
          }
        }
      })
    }
  }
}

private struct EngineHealth {
  var failures = 0
  var until = 0.0

  mutating func failed(at time: Double) {
    failures = min(5, failures + 1)
    if failures >= 2 { until = time + Double(15 * (1 << (failures - 2))) }
  }
}

private struct EngineDrift {
  enum Correction { case none, rate(Float), seek }
  private var average = 0.0
  private var count = 0
  private var last = -Double.infinity
  private var direction = 0
  var adjusted: Bool { direction != 0 }

  mutating func observe(error: Double, uncertainty: Double, time: Double, canAdjust: Bool) -> Correction {
    guard error.isFinite, uncertainty.isFinite, uncertainty <= 1.5 else {
      count = 0
      if adjusted { direction = 0; return .rate(1) }
      return .none
    }
    let deadband = max(0.35, uncertainty + 0.15)
    if abs(error) <= deadband || (average * error < 0 && count > 0) {
      count = 0
      if adjusted { direction = 0; return .rate(1) }
      return .none
    }
    average = count == 0 ? error : 0.7 * average + 0.3 * error
    count += 1
    if adjusted && (time - last > 20 || Double(direction) * error < 0) {
      direction = 0
      last = time
      return .rate(1)
    }
    guard count >= 3, time - last >= 12 else { return .none }
    if abs(average) >= max(2.5, 2 * uncertainty) {
      last = time
      count = 0
      direction = 0
      return .seek
    }
    if canAdjust && !adjusted && abs(average) > deadband + 0.15 {
      last = time
      direction = error > 0 ? 1 : -1
      return .rate(direction > 0 ? 1.02 : 0.98)
    }
    return .none
  }
}
