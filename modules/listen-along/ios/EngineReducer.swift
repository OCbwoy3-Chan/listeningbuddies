enum EngineReason: String, Codable {
  case noMatch, timeout, access, load, seek, stalled, release, interruption, route, system, superseded
}

struct EngineTicket: Codable, Equatable {
  let session, play, attempt, sources: Int
}

struct EngineEvent: Codable, Equatable {
  let sequence: Int
  let action: EngineAction
  let owner: EngineTicket
  var revision: Int = 0
  var enabled: Bool = false
  var reason: EngineReason?
  var candidate: Int?
}

struct EngineState: Codable, Equatable {
  private(set) var schema = engineSchema
  private(set) var sequence = 0
  private(set) var phase: EnginePhase = .ended
  private(set) var session = 0
  private(set) var playID = 0
  private(set) var attemptID = 0
  private(set) var sourceRevision = 0
  private(set) var modeRevision = -1
  private(set) var enhanced = true
  private(set) var alerted = false
  private(set) var retried = false
  private(set) var lease: Int?
  private(set) var choice: Int?
  private(set) var tried = [Int]()

  var ticket: EngineTicket {
    EngineTicket(session: session, play: playID, attempt: attemptID, sources: sourceRevision)
  }

  // nil means the caller needs a fresh checkpoint. Never infer effects across gaps.
  func applying(_ event: EngineEvent) -> Self? {
    guard schema == engineSchema else { return nil }
    if event.sequence <= sequence { return self }
    guard event.sequence == sequence + 1 else { return nil }

    var next = self
    next.sequence = event.sequence
    guard event.owner == ticket,
          let (destination, change) = event.action.transition(from: phase) else { return next }
    switch event.action {
    case .mode:
      guard event.revision > modeRevision else { return next }
      next.modeRevision = event.revision
      next.enhanced = event.enabled
    case .join:
      next.session += 1
      next.sourceRevision = event.revision
      next.alerted = false
    case .observe:
      next.playID += 1
      next.alerted = event.enabled // already alerted before a temporary status gap
    case .reconfigure:
      guard event.revision > sourceRevision else { return next }
      next.sourceRevision = event.revision
    case .exhausted:
      next.alerted = true
    case .retrySource:
      guard !retried, choice != nil, event.candidate == choice else { return next }
      next.retried = true
    case .alternative, .select:
      guard let index = event.candidate, (0..<64).contains(index), !tried.contains(index) else { return next }
      next.retried = false
      next.tried.append(index)
      next.choice = index
    default: break
    }

    next.phase = destination
    if change != .keep {
      next.attemptID += 1
      next.lease = change == .acquire ? next.attemptID : nil
      if change == .invalidate {
        next.choice = nil
        next.tried = []
        next.retried = false
      }
    }
    return next
  }
}

struct EngineLog {
  private(set) var state = EngineState()
  private(set) var checkpoint = EngineState()
  private(set) var suffix = [EngineEvent]()
  let capacity: Int

  init(capacity: Int = 128) { self.capacity = max(1, capacity) }

  mutating func clear() {
    checkpoint = state
    suffix.removeAll(keepingCapacity: false)
  }

  @discardableResult
  mutating func append(_ event: EngineEvent) -> Bool {
    guard let next = state.applying(event) else { return false }
    if next.sequence == state.sequence { return true }
    state = next
    if !next.enhanced {
      clear()
    } else {
      if suffix.count == capacity {
        guard let advanced = checkpoint.applying(suffix.removeFirst()) else {
          clear()
          return false
        }
        checkpoint = advanced
      }
      suffix.append(event)
    }
    return true
  }
}
