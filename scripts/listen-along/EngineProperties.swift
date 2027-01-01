import Foundation

// Run with run-properties.mjs on a host with the Swift compiler installed.
// This executes the same reducer and generated transitions as the native engine.
@main
struct EngineProperties {
  static func main() throws {
    try recoveryScenario()
    for seed in 1...128 {
      var random = Generator(seed: UInt64(seed))
      var log = EngineLog(capacity: 9)
      var stale = [EngineTicket]()
      var history = [EngineEvent]()
      var modeRevision = 0
      for _ in 0..<600 {
        let before = log.state
        let phase = before.phase
        let actions = EngineAction.allCases
        let action = actions[random.next(actions.count)]
        let useStale = !stale.isEmpty && random.next(4) == 0
        let ticket = useStale ? stale[random.next(stale.count)] : before.ticket
        let index = action == .retrySource ? before.choice : random.next(4)
        modeRevision += 1
        let revision = action == .mode ? modeRevision : before.sourceRevision + 1
        let event = EngineEvent(sequence: before.sequence + 1, action: action, owner: ticket,
                                revision: revision, enabled: random.next(2) == 0, candidate: index)
        history.append(event)
        func require(_ value: @autoclosure () -> Bool, _ message: String) throws {
          guard value() else {
            let data = try JSONEncoder().encode(history)
            print("Seed \(seed), event \(event.sequence): \(message)")
            print(String(decoding: data, as: UTF8.self))
            throw Failure.invariant
          }
        }
        try require(log.append(event), "consecutive event rejected")
        let after = log.state
        let active = [.starting, .playing, .retrying, .switching].contains(after.phase)
        try require(active == (after.lease != nil), "phase and lease disagree")
        try require(after.lease == nil || after.lease == after.attemptID, "lease must match attempt")
        try require(after.choice == nil || after.tried.contains(after.choice!), "selected copy not recorded")
        try require(Set(after.tried).count == after.tried.count, "copy attempted twice outside retry")
        try require(after.sequence == before.sequence + 1, "sequence must advance")
        if ticket != before.ticket {
          try require(after.ticket == before.ticket && after.phase == phase && after.lease == before.lease &&
                      after.choice == before.choice && after.alerted == before.alerted &&
                      after.enhanced == before.enhanced, "stale event mutated active session")
        }
        if action == .mode {
          try require(after.ticket == before.ticket && after.phase == phase && after.lease == before.lease &&
                      after.choice == before.choice && after.retried == before.retried &&
                      after.alerted == before.alerted, "mode change interrupted playback")
        }
        if before.ticket != after.ticket { stale.append(before.ticket) }
        if ticket == before.ticket && action == .stop && phase != .ended {
          try require(after.phase == .ended && after.lease == nil, "stop did not release logical lease")
        }
        if before.playID == after.playID && before.session == after.session && before.alerted {
          try require(after.alerted, "alert was cleared within the same play")
        }
        try require(log.suffix.count <= log.capacity, "log exceeded budget")
        var replay = log.checkpoint
        for row in log.suffix {
          guard let state = replay.applying(row) else { throw Failure.invariant }
          replay = state
        }
        try require(replay == after, "checkpoint replay differs")
        try require(after.applying(event) == after, "duplicate event mutated state")
        let gap = EngineEvent(sequence: after.sequence + 2, action: .stop, owner: after.ticket)
        try require(after.applying(gap) == nil, "sequence gap accepted")
      }
    }
    print("Passed 128 seeds × 600 events")
  }
  static func recoveryScenario() throws {
    var log = EngineLog(capacity: 3)
    func send(_ action: EngineAction, candidate: Int? = nil, ticket: EngineTicket? = nil,
              revision: Int = 0, enhanced: Bool = false) throws {
      let event = EngineEvent(sequence: log.state.sequence + 1, action: action,
        owner: ticket ?? log.state.ticket, revision: revision, enabled: enhanced, candidate: candidate)
      guard log.append(event) else { throw Failure.invariant }
    }
    try send(.join)
    try send(.observe)
    try send(.select, candidate: 0)
    let old = log.state.ticket
    try send(.retrySource, candidate: 0)
    let retry = log.state.ticket
    try send(.retrySource, candidate: 0)
    guard log.state.ticket == retry else { throw Failure.invariant }
    try send(.alternative, candidate: 1)
    try send(.exhausted)
    guard log.state.phase == .unavailable, log.state.alerted else { throw Failure.invariant }
    try send(.observe)
    try send(.select, candidate: 0)
    try send(.confirmed, ticket: old)
    guard log.state.phase == .starting else { throw Failure.invariant }
    try send(.confirmed)
    let playing = log.state.ticket
    try send(.mode, revision: 1)
    try send(.mode, revision: 2, enhanced: true)
    guard log.state.phase == .playing, log.state.ticket == playing else { throw Failure.invariant }
    try send(.stop)
    try send(.confirmed, ticket: playing)
    guard log.state.phase == .ended, log.state.lease == nil else { throw Failure.invariant }
  }

  enum Failure: Error { case invariant }
}

private struct Generator {
  var state: UInt64
  init(seed: UInt64) { state = seed }
  mutating func next(_ bound: Int) -> Int {
    state ^= state << 13
    state ^= state >> 7
    state ^= state << 17
    return Int(state % UInt64(bound))
  }
}
