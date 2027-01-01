import Foundation
import MediaPlayer
import MusicKit

// These objects are session-private and deliberately not Codable.
struct EnginePlay {
  let key: String
  let startedAt: Date
  let duration: Double?
  let metadata: [String: Any]
  var offset: Double = 0
  var uncertainty: Double = .infinity

  var target: Double {
    let seconds = Date().timeIntervalSince(startedAt) + offset
    return seconds.isFinite ? max(0, seconds) : 0
  }
}

enum EngineMedia {
  case file(URL)
  case stream(URL)
  case music(Song)
  case store(String)
  case device(MPMediaItem)

  var kind: EngineKind {
    switch self {
    case .file: return .file
    case .stream: return .stream
    case .music: return .music
    case .store: return .store
    case .device: return .device
    }
  }
}

struct EngineCandidate {
  let source: String
  let priority: Int
  let media: EngineMedia
  let track: [String: Any]
  var confidence: Int = 100
  var duration: Double?
}

struct EngineSnapshot {
  let epoch: String
  let sessionID: String
  let sequence, playID, attemptID, sourceRevision, modeRevision: Int
  let enhanced, alert, released: Bool
  let phase: EnginePhase
  let play: EnginePlay?
  let candidate: EngineCandidate?
  let position, duration, heard: Double
}

enum EngineKind: String, Codable { case file, stream, music, store, device }

struct EngineScore: Codable {
  let kind: EngineKind
  let priority, confidence, failures, cost: Int
  let cooling: Bool
  var rank: Int { confidence - failures * 12 - cost }
}

// Each row can start a replay even after deletion, opt-out or disk eviction.
struct EngineTrace: Codable {
  let checkpoint: EngineState
  let event: EngineEvent
  let elapsedMs, phaseMs, targetMs, actualMs: Int
  let source: EngineKind?
  let scores: [EngineScore]
  let background: Bool
}
