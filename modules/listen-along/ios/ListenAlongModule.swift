import ActivityKit
import ExpoModulesCore
import Foundation
import UIKit

public final class ListenAlongModule: Module {
  private var activity: Activity<ListenAlongAttributes>?
  private var activityRevision = 0
  private var observer: NSObjectProtocol?
  private var socketTask: Task<Void, Never>?
  private var socket: URLSessionWebSocketTask?
  private var subscriptionID: String?
  private var activityTask: Task<Void, Never>?

  public func definition() -> ModuleDefinition {
    Name("ListenAlong")
    Events("onStop", "onListeningStatus")

    OnCreate {
      Task { @MainActor in
        for existing in Activity<ListenAlongAttributes>.activities {
          await existing.end(nil, dismissalPolicy: .immediate)
        }
      }
      self.observer = NotificationCenter.default.addObserver(
        forName: ListenAlongAttributes.stopNotification, object: nil, queue: .main
      ) { [weak self] _ in
        Task { @MainActor in self?.handleStop() }
      }
    }

    OnAppEntersForeground {
      Task { @MainActor in
        if let activity = self.activity,
           UserDefaults.standard.string(forKey: ListenAlongAttributes.stoppedSession) == activity.attributes.sessionID {
          self.handleStop()
        }
      }
    }

    OnDestroy {
      if let observer = self.observer { NotificationCenter.default.removeObserver(observer) }
      self.socketTask?.cancel()
      self.socket?.cancel(with: .goingAway, reason: nil)
      self.activityTask?.cancel()
    }

    Function("updateActivity") { (payload: [String: Any]?) in
      Task { @MainActor in self.update(payload) }
    }
    Function("subscribe") { (did: String, id: String) in
      Task { @MainActor in self.subscribe(did, id: id) }
    }
    Function("unsubscribe") { (id: String) in
      Task { @MainActor in
        if self.subscriptionID == id { self.unsubscribe() }
      }
    }
  }

  @MainActor private func handleStop() {
    activityRevision += 1
    activityTask?.cancel()
    activity = nil
    unsubscribe()
    sendEvent("onStop", [:])
  }

  @MainActor private func update(_ payload: [String: Any]?) {
    activityRevision += 1
    let revision = activityRevision
    activityTask?.cancel()
    let previous = activity
    guard let payload,
          let did = payload["did"] as? String,
          let name = payload["name"] as? String,
          let track = payload["track"] as? String,
          let artist = payload["artist"] as? String,
          let startedAt = payload["startedAt"] as? Double else {
      activity = nil
      activityTask = Task {
        for existing in Activity<ListenAlongAttributes>.activities {
          await existing.end(nil, dismissalPolicy: .immediate)
        }
      }
      return
    }
    guard ActivityAuthorizationInfo().areActivitiesEnabled else { return }
    let state = ListenAlongAttributes.ContentState(
      track: track, artist: artist, artwork: nil, avatar: nil,
      startedAt: Date(timeIntervalSince1970: startedAt / 1000),
      duration: payload["duration"] as? Double, waiting: payload["waiting"] as? Bool ?? false
    )
    let content = ActivityContent(state: state, staleDate: nil)
    activityTask = Task { @MainActor in
      if let previous, previous.attributes.did != did {
        await previous.end(nil, dismissalPolicy: .immediate)
      }
      guard !Task.isCancelled, revision == self.activityRevision else { return }
      if let previous, previous.attributes.did == did, previous.activityState == .active {
        await previous.update(content)
        self.activity = previous
      } else {
        for existing in Activity<ListenAlongAttributes>.activities {
          await existing.end(nil, dismissalPolicy: .immediate)
        }
        guard !Task.isCancelled, revision == self.activityRevision else { return }
        do {
          self.activity = try Activity.request(
            attributes: ListenAlongAttributes(did: did, name: name, sessionID: UUID().uuidString),
            content: content, pushType: nil
          )
        } catch { NSLog("Unable to start Listen Along Live Activity: %@", error.localizedDescription) }
      }
      guard let active = self.activity else { return }
      var enriched = state
      async let artwork = self.imageFile(payload["artwork"] as? String)
      async let avatar = self.imageFile(payload["avatar"] as? String)
      enriched.artwork = await artwork
      enriched.avatar = await avatar
      guard !Task.isCancelled, revision == self.activityRevision else { return }
      await active.update(ActivityContent(state: enriched, staleDate: nil))
    }
  }

  // WidgetKit runs in a separate process and can only read local shared files.
  @MainActor private func imageFile(_ image: String?) async -> String? {
    guard let image, let url = URL(string: image), ["https", "http"].contains(url.scheme ?? ""),
          let group = Bundle.main.object(forInfoDictionaryKey: "ListenAlongAppGroup") as? String,
          let folder = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group) else { return nil }
    let request = URLRequest(url: url, cachePolicy: .returnCacheDataElseLoad, timeoutInterval: 8)
    guard let (data, response) = try? await URLSession.shared.data(for: request),
          let response = response as? HTTPURLResponse, (200..<300).contains(response.statusCode),
          let bitmap = UIImage(data: data), bitmap.size.width > 0, bitmap.size.height > 0 else { return nil }
    let ratio = min(1, 120 / max(bitmap.size.width, bitmap.size.height))
    let size = CGSize(width: bitmap.size.width * ratio, height: bitmap.size.height * ratio)
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    let small = UIGraphicsImageRenderer(size: size, format: format).jpegData(withCompressionQuality: 0.8) { _ in
      bitmap.draw(in: CGRect(origin: .zero, size: size))
    }
    guard !Task.isCancelled else { return nil }
    let name = "listen-along-\(UUID().uuidString).jpg"
    do {
      try small.write(to: folder.appendingPathComponent(name), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
      // Remove old thumbnails while allowing WidgetKit time to render the previous state.
      let files = (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: [.contentModificationDateKey])) ?? []
      for file in files where file.lastPathComponent.hasPrefix("listen-along-") {
        if let modified = try? file.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate,
           modified < Date().addingTimeInterval(-3600) {
          try? FileManager.default.removeItem(at: file)
        }
      }
      return name
    } catch { return nil }
  }

  @MainActor private func unsubscribe() {
    subscriptionID = nil
    socketTask?.cancel()
    socketTask = nil
    socket?.cancel(with: .goingAway, reason: nil)
    socket = nil
  }

  @MainActor private func subscribe(_ did: String, id: String) {
    unsubscribe()
    guard did.hasPrefix("did:") else { return }
    subscriptionID = id
    socketTask = Task { @MainActor in
      let hosts = ["jetstream2.us-east.bsky.network", "jetstream1.us-east.bsky.network",
                   "jetstream2.us-west.bsky.network", "jetstream1.us-west.bsky.network"]
      var attempt = 0
      var cursor: Int64?
      while !Task.isCancelled, self.subscriptionID == id {
        var components = URLComponents()
        components.scheme = "wss"
        components.host = hosts[attempt % hosts.count]
        components.path = "/subscribe"
        components.queryItems = [
          URLQueryItem(name: "wantedDids", value: did),
          URLQueryItem(name: "wantedCollections", value: "fm.teal.actor.status"),
          URLQueryItem(name: "wantedCollections", value: "fm.teal.alpha.actor.status")
        ]
        if let cursor { components.queryItems?.append(URLQueryItem(name: "cursor", value: String(cursor))) }
        guard let url = components.url else { return }
        let socket = URLSession.shared.webSocketTask(with: url)
        self.socket = socket
        socket.resume()
        if attempt > 0 { self.sendEvent("onListeningStatus", ["id": id, "event": ["kind": "reconnect", "did": did]]) }
        do {
          while !Task.isCancelled, self.subscriptionID == id {
            let message = try await socket.receive()
            let data: Data
            switch message {
            case .data(let bytes): data = bytes
            case .string(let value): data = Data(value.utf8)
            @unknown default: continue
            }
            guard let event = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { continue }
            if let time = event["time_us"] as? Int64 { cursor = time }
            guard self.subscriptionID == id, event["did"] as? String == did,
                  event["kind"] as? String == "commit", let commit = event["commit"] as? [String: Any],
                  commit["rkey"] as? String == "self" else { continue }
            attempt = 0
            self.sendEvent("onListeningStatus", ["id": id, "event": event])
          }
        } catch { /* Reconnect and resume from the last received cursor. */ }
        socket.cancel(with: .goingAway, reason: nil)
        guard !Task.isCancelled, self.subscriptionID == id else { return }
        attempt += 1
        try? await Task.sleep(nanoseconds: UInt64(min(30, 1 << min(attempt, 5))) * 1_000_000_000)
      }
    }
  }
}
