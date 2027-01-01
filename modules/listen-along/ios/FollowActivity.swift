import ActivityKit
import UIKit
import ImageIO
import UniformTypeIdentifiers
import UserNotifications
import Security
import Foundation

@MainActor final class FollowActivity {
  private var activity: Activity<ListenAlongAttributes>?
  private var attributes: ListenAlongAttributes?
  private var state: ListenAlongAttributes.ContentState?
  private var task: Task<Void,Never>?
  private var avatarTask: Task<Void,Never>?
  private var avatar: String?
  private var alertPlay: Int?
  private var currentPlay: Int?
  private var generation = 0
  private var activityDismissed = false
  private var attemptedAt = Date.distantPast

  static func endOrphanedActivities() async {
    for orphan in Activity<ListenAlongAttributes>.activities {
      await orphan.end(nil, dismissalPolicy: .immediate)
    }
  }
  func begin(id: String, epoch: String, did: String, handle: String, avatar: String?) {
    end()
    var bytes = [UInt8](repeating: 0, count: 32)
    let count = bytes.count
    guard SecRandomCopyBytes(kSecRandomDefault, count, &bytes) == errSecSuccess else { return }
    let token = Data(bytes).base64EncodedString()
    attributes = ListenAlongAttributes(did: did, name: handle, sessionID: id, epoch: epoch, nonce: token)
    if !ActivityAuthorizationInfo().areActivitiesEnabled && UIApplication.shared.applicationState == .active {
      Task { [weak self] in
        let center = UNUserNotificationCenter.current()
        let settings = await center.notificationSettings()
        guard self?.attributes?.sessionID == id, settings.authorizationStatus == .notDetermined else { return }
        _ = try? await center.requestAuthorization(options: [.alert, .sound])
      }
    }
    avatarTask = Task { [weak self] in
      guard let self else { return }
      let file = await Self.imageFile(avatar)
      guard !Task.isCancelled, self.attributes?.sessionID == id else { return }
      self.avatar = file
      if let state = self.state { self.present(state.status, alert: false) }
    }
  }
  func validate(_ values: [String:String]) -> String? {
    guard let attributes, values["sessionID"] == attributes.sessionID, values["epoch"] == attributes.epoch,
          values["nonce"] == attributes.nonce, let action = values["action"], ["stop","retry"].contains(action) else { return nil }
    return action
  }
  func update(_ snapshot: EngineSnapshot) {
    guard attributes?.sessionID == snapshot.sessionID else { return }
    currentPlay = snapshot.playID
    let status: ListenAlongAttributes.Status
    switch snapshot.phase {
    case .playing: status = .listening
    case .retrying, .starting, .resolving: status = .retrying
    case .switching: status = .switchingSource
    case .unavailable, .interrupted: status = .unavailable
    default: status = .idle
    }
    let alert = snapshot.alert && alertPlay != snapshot.playID
    if alert { alertPlay = snapshot.playID }
    present(status, alert: alert)
  }
  private func present(_ status: ListenAlongAttributes.Status, alert: Bool) {
    guard let attributes else { return }
    let next = ListenAlongAttributes.ContentState(avatar: avatar, status: status)
    if activity?.activityState == .dismissed {
      activityDismissed = true
      activity = nil
    }
    let canRequest = !activityDismissed && activity == nil && ActivityAuthorizationInfo().areActivitiesEnabled && UIApplication.shared.applicationState == .active && Date().timeIntervalSince(attemptedAt) > 30
    guard state != next || alert || canRequest else { return }
    state = next
    generation += 1
    let revision = generation
    let play = currentPlay
    let previous = task
    task = Task { [weak self] in
      await previous?.value
      guard let self, self.attributes?.sessionID == attributes.sessionID else { return }
      let deliverAlert = alert && self.currentPlay == play && self.state?.status == .unavailable
      guard self.generation == revision || deliverAlert else { return }
      let content = ActivityContent(state: self.state ?? next, staleDate: nil)
      if self.activity?.activityState == .dismissed { self.activityDismissed = true }
      if self.activity?.activityState != .active { self.activity = nil }
      var created = false
      if !self.activityDismissed && self.activity == nil && ActivityAuthorizationInfo().areActivitiesEnabled && UIApplication.shared.applicationState == .active {
        self.attemptedAt = Date()
        self.activity = try? Activity.request(attributes: attributes, content: content, pushType: nil)
        created = self.activity != nil
      }
      if let activity = self.activity {
        if deliverAlert {
          await activity.update(content, alertConfiguration: AlertConfiguration(title: "Listen Along", body: "Song unavailable. Waiting for the next track.", sound: .default))
        } else if !created, activity.content.state != content.state { await activity.update(content) }
      } else if deliverAlert {
        let center = UNUserNotificationCenter.current()
        var settings = await center.notificationSettings()
        if settings.authorizationStatus == .notDetermined, UIApplication.shared.applicationState == .active {
          // Permission UI is separate from the activity lifecycle queue.
          Task { _ = try? await center.requestAuthorization(options: [.alert, .sound]) }
          settings = await center.notificationSettings()
        }
        guard settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional else { return }
        guard self.attributes?.sessionID == attributes.sessionID, self.currentPlay == play, self.state?.status == .unavailable else { return }
        let notification = UNMutableNotificationContent()
        notification.title = NSLocalizedString("Listen Along", comment: "")
        notification.body = NSLocalizedString("Song unavailable. Waiting for the next track.", comment: "")
        try? await center.add(UNNotificationRequest(identifier: "listen-along-" + attributes.sessionID + "-" + String(play ?? 0), content: notification, trigger: nil))
      }
    }
  }
  func end() {
    let endingSession = attributes?.sessionID
    generation += 1
    attributes = nil; state = nil; avatarTask?.cancel(); avatar = nil; alertPlay = nil; currentPlay = nil
    let existing = activity; activity = nil
    activityDismissed = false; attemptedAt = .distantPast
    // Drain queued updates first, then end the exact previous activity and its
    // notifications. The next session's first presentation awaits this teardown.
    let previous = task
    task = Task {
      await previous?.value
      if let existing { await existing.end(nil, dismissalPolicy: .immediate) }
      if let endingSession {
        let prefix = "listen-along-" + endingSession + "-"
        let center = UNUserNotificationCenter.current()
        let pending = await center.pendingNotificationRequests()
        center.removePendingNotificationRequests(withIdentifiers: pending.map(\.identifier).filter { $0.hasPrefix(prefix) })
        let delivered = await center.deliveredNotifications()
        center.removeDeliveredNotifications(withIdentifiers: delivered.map { $0.request.identifier }.filter { $0.hasPrefix(prefix) })
      }
    }
  }
  nonisolated private static func imageFile(_ image: String?) async -> String? {
    guard let image, let url = URL(string: image), ["https", "http"].contains(url.scheme ?? ""),
          let group = Bundle.main.object(forInfoDictionaryKey: "ListenAlongAppGroup") as? String,
          let folder = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group) else { return nil }
    let request = URLRequest(url: url, cachePolicy: .returnCacheDataElseLoad, timeoutInterval: 8)
    guard let (data, response) = try? await URLSession.shared.data(for: request),
          let response = response as? HTTPURLResponse, (200..<300).contains(response.statusCode),
          data.count <= 4_000_000, !Task.isCancelled else { return nil }
    let worker = Task.detached(priority: .utility) { () -> String? in
      guard !Task.isCancelled, let source = CGImageSourceCreateWithData(data as CFData, nil),
            let thumbnail = CGImageSourceCreateThumbnailAtIndex(source, 0, [
              kCGImageSourceCreateThumbnailFromImageAlways: true,
              kCGImageSourceCreateThumbnailWithTransform: true,
              kCGImageSourceThumbnailMaxPixelSize: 120
            ] as CFDictionary) else { return nil }
      let name = "listen-along-\(UUID().uuidString).jpg"
      let destinationURL = folder.appendingPathComponent(name)
      let output = NSMutableData()
      guard let destination = CGImageDestinationCreateWithData(output as CFMutableData, UTType.jpeg.identifier as CFString, 1, nil) else { return nil }
      CGImageDestinationAddImage(destination, thumbnail, [kCGImageDestinationLossyCompressionQuality: 0.8] as CFDictionary)
      guard CGImageDestinationFinalize(destination), !Task.isCancelled else { return nil }
      do {
        try (output as Data).write(to: destinationURL, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        let files = (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: [.contentModificationDateKey])) ?? []
        for file in files where file.lastPathComponent.hasPrefix("listen-along-") && file != destinationURL {
          if let modified = try? file.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate,
             modified < Date().addingTimeInterval(-3600) {
            try? FileManager.default.removeItem(at: file)
          }
        }
        return name
      } catch { return nil }
    }
    return await withTaskCancellationHandler(operation: { await worker.value }, onCancel: { worker.cancel() })
  }
}
