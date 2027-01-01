import ActivityKit
import AppIntents
import Foundation

// LiveActivityIntent executes in the app process. Wait briefly for the native
// owner to accept the action before returning control to the system.
@MainActor private func dispatchListenAlongAction(_ values: [String: String]) async {
  await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
    var completed = false
    let acknowledge: () -> Void = {
      guard !completed else { return }
      completed = true
      continuation.resume()
    }
    NotificationCenter.default.post(name: ListenAlongAttributes.actionNotification, object: acknowledge, userInfo: values)
    Task { @MainActor in
      try? await Task.sleep(nanoseconds: 4_000_000_000)
      acknowledge()
    }
  }
}

@available(iOS 17.0, *)
struct StopListenAlongIntent: LiveActivityIntent {
  static var title: LocalizedStringResource = "Stop Listening Along"
  static var openAppWhenRun = false

  @Parameter(title: "Listening session") var sessionID: String
  @Parameter(title: "Engine generation") var epoch: String
  @Parameter(title: "Action authorization") var nonce: String

  init() {}
  init(attributes: ListenAlongAttributes) {
    sessionID = attributes.sessionID
    epoch = attributes.epoch
    nonce = attributes.nonce
  }

  @MainActor func perform() async throws -> some IntentResult {
    await dispatchListenAlongAction([
      "sessionID": sessionID, "epoch": epoch, "nonce": nonce, "action": "stop",
    ])
    return .result()
  }
}

@available(iOS 17.0, *)
struct RetryListenAlongIntent: LiveActivityIntent {
  static var title: LocalizedStringResource = "Retry Listening Along"
  static var openAppWhenRun = false

  @Parameter(title: "Listening session") var sessionID: String
  @Parameter(title: "Engine generation") var epoch: String
  @Parameter(title: "Action authorization") var nonce: String

  init() {}
  init(attributes: ListenAlongAttributes) {
    sessionID = attributes.sessionID
    epoch = attributes.epoch
    nonce = attributes.nonce
  }

  @MainActor func perform() async throws -> some IntentResult {
    await dispatchListenAlongAction([
      "sessionID": sessionID, "epoch": epoch, "nonce": nonce, "action": "retry",
    ])
    return .result()
  }
}
