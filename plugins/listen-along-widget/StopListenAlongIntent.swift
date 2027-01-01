import ActivityKit
import AppIntents
import Foundation

@available(iOS 17.0, *)
struct StopListenAlongIntent: LiveActivityIntent {
  static var title: LocalizedStringResource = "Stop Listening Along"
  static var openAppWhenRun = false

  @Parameter(title: "Listening session") var sessionID: String

  init() {}
  init(sessionID: String) { self.sessionID = sessionID }

  @MainActor func perform() async throws -> some IntentResult {
    guard let activity = Activity<ListenAlongAttributes>.activities.first(where: { $0.attributes.sessionID == sessionID }) else {
      return .result()
    }
    UserDefaults.standard.set(sessionID, forKey: ListenAlongAttributes.stoppedSession)
    NotificationCenter.default.post(name: ListenAlongAttributes.stopNotification, object: nil)
    await activity.end(nil, dismissalPolicy: .immediate)
    return .result()
  }
}
