import ExpoModulesCore
import Foundation
import MediaPlayer
import MusicKit
import UIKit

private enum AppleMusicBridgeError: LocalizedError {
  case unauthorized
  case invalidPath
  case missingSong
  case superseded

  var errorDescription: String? {
    switch self {
    case .unauthorized: return "Apple Music access is not authorized."
    case .invalidPath: return "Expected an Apple Music API path beginning with /v1/."
    case .missingSong: return "This song is unavailable in Apple Music."
    case .superseded: return "The playback request was replaced."
    }
  }
}

public final class AppleMusicModule: Module {
  private var loadedID: String?
  private var duration: TimeInterval = 0
  private var lastPosition: TimeInterval = 0
  private var lastPlaying: Bool?
  private var hasPlayed = false
  private var ended = false
  private var generation = 0
  private var hasQueuedMusic = false
  private var usesStorePlayer = false
  private var usesDeviceLibrary = false
  @MainActor private var storePlayer: MPMusicPlayerController { .applicationQueuePlayer }
  private var isLoading = false
  private var wantsPlayback = false
  private var isObserving = false
  private var monitoring: Task<Void, Never>?
  private var favoriteTarget: Any?
  @MainActor private var transitionTask: UIBackgroundTaskIdentifier = .invalid
  private var transitionObserver: NSObjectProtocol?
  private var transportTargets: [(MPRemoteCommand, Any)] = []

  public func definition() -> ModuleDefinition {
    Name("ListeningBuddiesAppleMusic")
    Events("onMusicEvent")

    OnCreate {
      self.transitionObserver = NotificationCenter.default.addObserver(
        forName: Notification.Name("ListeningBuddies.PlaybackTransition"),
        object: nil, queue: .main
      ) { [weak self] _ in
        MainActor.assumeIsolated { self?.beginPlaybackTransition() }
      }
    }

    AsyncFunction("endPlaybackTransition") { (promise: Promise) in
      Task { @MainActor in
        self.endPlaybackTransition()
        promise.resolve()
      }
    }

    OnStartObserving { [weak self] in
      Task { @MainActor in
        self?.isObserving = true
        self?.startMonitoring()
      }
    }
    OnStopObserving { [weak self] in
      Task { @MainActor in
        self?.isObserving = false
        self?.stopMonitoring()
      }
    }
    OnDestroy {
      if let observer = self.transitionObserver { NotificationCenter.default.removeObserver(observer) }
      Task { @MainActor in
        self.isObserving = false
        self.endPlaybackTransition()
        self.stopMonitoring()
        self.stopPlayback()
        self.configureFavorite(enabled: false, active: false)
      }
    }

    AsyncFunction("status") { (promise: Promise) -> Void in
      Task { @MainActor in
        promise.resolve(await self.authorizationStatus())
      }
    }
    AsyncFunction("authorize") { (promise: Promise) -> Void in
      Task { @MainActor in
        _ = await MusicAuthorization.request()
        promise.resolve(await self.authorizationStatus())
      }
    }
    AsyncFunction("storefront") { (promise: Promise) -> Void in
      Task {
        do {
          try self.requireAuthorization()
          promise.resolve(try await MusicDataRequest.currentCountryCode)
        } catch { promise.reject(error) }
      }
    }
    AsyncFunction("get") { (path: String, promise: Promise) -> Void in
      Task {
        do {
          try self.requireAuthorization()
          guard path.hasPrefix("/v1/"),
                let url = URL(string: "https://api.music.apple.com" + path),
                url.host == "api.music.apple.com", url.path.hasPrefix("/v1/"),
                url.fragment == nil else {
            throw AppleMusicBridgeError.invalidPath
          }
          var request = URLRequest(url: url)
          request.httpMethod = "GET"
          let response = try await MusicDataRequest(urlRequest: request).response()
          promise.resolve(String(decoding: response.data, as: UTF8.self))
        } catch { promise.reject(error) }
      }
    }
    AsyncFunction("localLibrary") { (kind: String, id: String?, relation: String?, term: String?, offset: Int, limit: Int, promise: Promise) -> Void in
      Task { @MainActor in
        do {
          try self.requireAuthorization()
          let items: [LocalMusicLibrary.Resource]
          if id?.hasPrefix("media:") == true || (id == nil && self.usesDeviceLibrary) {
            items = DeviceMusicLibrary.query(kind: kind, id: id, relation: relation, term: term, offset: offset, limit: limit)
          } else {
            items = try await LocalMusicLibrary.query(kind: kind, id: id, relation: relation, term: term, offset: offset, limit: limit)
          }
          let data = try JSONSerialization.data(withJSONObject: items)
          promise.resolve(String(decoding: data, as: UTF8.self))
        } catch { promise.reject(error) }
      }
    }
    AsyncFunction("artwork") { (id: String, size: Int, promise: Promise) -> Void in
      Task { @MainActor in
        do {
          try self.requireAuthorization()
          promise.resolve(try DeviceMusicLibrary.artwork(id: id, size: size))
        } catch { promise.reject(error) }
      }
    }
    AsyncFunction("addToLibrary") { (id: String, promise: Promise) -> Void in
      Task {
        do {
          try self.requireAuthorization()
          let song = try await self.findSong(id: id, library: false)
          try await MusicLibrary.shared.add(song)
          promise.resolve()
        } catch { promise.reject(error) }
      }
    }
    AsyncFunction("load") { (id: String, library: Bool, position: Double, autoplay: Bool, promise: Promise) -> Void in
      Task { @MainActor in
        do {
          try await self.loadSong(id: id, library: library, position: position, autoplay: autoplay)
          promise.resolve()
        } catch {
          promise.reject(error)
        }
      }
    }
    AsyncFunction("loadStore") { (id: String, position: Double, autoplay: Bool, duration: Double, promise: Promise) -> Void in
      Task { @MainActor in
        do {
          try await self.loadSong(id: id, library: false, position: position, autoplay: autoplay, storeDuration: duration)
          promise.resolve()
        } catch { promise.reject(error) }
      }
    }
    AsyncFunction("play") { (promise: Promise) -> Void in
      Task { @MainActor in
        if self.isLoading {
          self.wantsPlayback = true
          promise.resolve()
          return
        }
        guard let id = self.loadedID else {
          promise.reject(AppleMusicBridgeError.missingSong)
          return
        }
        let generation = self.generation
        self.wantsPlayback = true
        do {
          if self.ended {
            self.seek(to: 0)
          }
          let player = ApplicationMusicPlayer.shared
          if self.usesStorePlayer { self.storePlayer.play() }
          else { try await player.play() }
          guard generation == self.generation else {
            if !self.hasQueuedMusic { player.stop() }
            throw AppleMusicBridgeError.superseded
          }
          if !self.wantsPlayback {
            if self.usesStorePlayer { self.storePlayer.pause() } else { player.pause() }
          }
          self.emitPlaybackStatus()
          self.configureTransport(enabled: true)
          self.startMonitoring()
          promise.resolve()
        } catch {
          if self.generation == generation {
            self.sendEvent("onMusicEvent", ["type": "error", "id": id, "message": error.localizedDescription])
          }
          promise.reject(error)
        }
      }
    }
    AsyncFunction("pause") { (promise: Promise) -> Void in
      Task { @MainActor in
        self.wantsPlayback = false
        if self.loadedID != nil {
          if self.usesStorePlayer { self.storePlayer.pause() } else { ApplicationMusicPlayer.shared.pause() }
          self.emitPlaybackStatus()
        }
        promise.resolve()
      }
    }
    AsyncFunction("stop") { (promise: Promise) -> Void in
      Task { @MainActor in
        self.stopPlayback()
        promise.resolve()
      }
    }
    AsyncFunction("seek") { (seconds: Double, promise: Promise) -> Void in
      Task { @MainActor in
        self.seek(to: seconds)
        promise.resolve()
      }
    }
    AsyncFunction("setFavorite") { (enabled: Bool, active: Bool, promise: Promise) -> Void in
      Task { @MainActor in
        self.configureFavorite(enabled: enabled, active: active)
        promise.resolve()
      }
    }
    AsyncFunction("setTransport") { (enabled: Bool, promise: Promise) -> Void in
      Task { @MainActor in
        self.configureTransport(enabled: enabled)
        promise.resolve()
      }
    }
  }

  private func requireAuthorization() throws {
    guard MusicAuthorization.currentStatus == .authorized else {
      throw AppleMusicBridgeError.unauthorized
    }
  }

  @MainActor
  private func authorizationStatus() async -> [String: Any] {
    let authorization = MusicAuthorization.currentStatus
    var status: [String: Any] = [
      "authorized": authorization == .authorized,
      "canPlay": false,
      "apiAvailable": false,
      "libraryAvailable": false,
      "bundleId": Bundle.main.bundleIdentifier ?? "unknown"
    ]
    switch authorization {
    case .notDetermined: status["state"] = "notDetermined"
    case .denied: status["state"] = "permissionDenied"
    case .restricted: status["state"] = "permissionRestricted"
    case .authorized: break
    @unknown default: status["state"] = "unavailable"
    }
    guard authorization == .authorized else { return status }

    status["storeAvailable"] = MPMediaLibrary.authorizationStatus() == .authorized
    do {
      var request = MusicLibraryRequest<Song>()
      request.limit = 1
      _ = try await request.response()
      usesDeviceLibrary = false
      status["libraryAvailable"] = true
    } catch {
      usesDeviceLibrary = MPMediaLibrary.authorizationStatus() == .authorized
      status["libraryAvailable"] = usesDeviceLibrary
      status["libraryDiagnostic"] = (error as NSError).localizedDescription
    }
    do {
      let subscription = try await MusicSubscription.current
      status["subscriptionAvailable"] = subscription.canPlayCatalogContent
    } catch {
      recordStatusError(error, stage: "subscription", status: &status)
    }

    guard status["authorized"] as? Bool == true else { return status }

    do {
      // A local country code does not establish that MusicKit can obtain both tokens.
      let url = URL(string: "https://api.music.apple.com/v1/me/storefront")!
      var request = URLRequest(url: url, timeoutInterval: 10)
      request.httpMethod = "GET"
      let response = try await MusicDataRequest(urlRequest: request).response()
      if response.urlResponse.statusCode == 200 {
        status["apiAvailable"] = true
        if let canPlay = status["subscriptionAvailable"] as? Bool {
          status["canPlay"] = canPlay
          status["state"] = canPlay ? "ready" : "subscriptionUnavailable"
        }
      } else {
        status["state"] = "apiError"
        status["stage"] = "storefront"
        status["diagnostic"] = "HTTP \(response.urlResponse.statusCode)"
      }
    } catch {
      recordStatusError(error, stage: "storefront", status: &status)
    }
    if status["authorized"] as? Bool == true,
       (status["libraryAvailable"] as? Bool == true || status["storeAvailable"] as? Bool == true),
       status["apiAvailable"] as? Bool != true {
      status["state"] = "libraryOnly"
      // Saved library items can include purchased, synced, and subscription tracks.
      // Whether a specific item can play is determined by the native player.
      status["canPlay"] = true
    }
    return status
  }

  private func recordStatusError(_ error: Error, stage: String, status: inout [String: Any]) {
    let underlying = error as NSError
    status["state"] = isConnectivityError(underlying) ? "networkError" : "apiError"
    status["stage"] = stage
    if let tokenError = error as? MusicTokenRequestError {
      if tokenError == .permissionDenied || tokenError == .userTokenRevoked {
        status["authorized"] = false
        status["apiAvailable"] = false
        status["state"] = "permissionDenied"
      }
      status["diagnostic"] = String(describing: tokenError)
    } else if let apiError = error as? MusicDataRequest.Error {
      status["diagnostic"] = "HTTP \(apiError.status), code \(apiError.code)"
    } else {
      status["diagnostic"] = "\(underlying.domain) (\(underlying.code))"
    }
  }

  private func isConnectivityError(_ error: NSError) -> Bool {
    if error.domain == NSURLErrorDomain {
      switch error.code {
      case NSURLErrorTimedOut, NSURLErrorCannotFindHost, NSURLErrorCannotConnectToHost,
           NSURLErrorNetworkConnectionLost, NSURLErrorDNSLookupFailed, NSURLErrorNotConnectedToInternet,
           NSURLErrorInternationalRoamingOff, NSURLErrorDataNotAllowed, NSURLErrorSecureConnectionFailed:
        return true
      default: break
      }
    }
    if let underlying = error.userInfo[NSUnderlyingErrorKey] as? NSError {
      return isConnectivityError(underlying)
    }
    return false
  }

  private func findSong(id: String, library: Bool) async throws -> Song {
    if library {
      var request = MusicLibraryRequest<Song>()
      request.filter(matching: \.id, equalTo: MusicItemID(id))
      guard let song = try await request.response().items.first else {
        throw AppleMusicBridgeError.missingSong
      }
      return song
    }
    let request = MusicCatalogResourceRequest<Song>(matching: \.id, equalTo: MusicItemID(id))
    guard let song = try await request.response().items.first else {
      throw AppleMusicBridgeError.missingSong
    }
    return song
  }

  @MainActor
  private func loadSong(id: String, library: Bool, position: Double, autoplay: Bool, storeDuration: Double? = nil) async throws {
    try requireAuthorization()
    stopPlayback()
    let requestGeneration = generation
    isLoading = true
    wantsPlayback = autoplay
    do {
      if storeDuration != nil || (library && id.hasPrefix("media:")) {
        guard MPMediaLibrary.authorizationStatus() == .authorized else {
          throw AppleMusicBridgeError.unauthorized
        }
        usesStorePlayer = true
        hasQueuedMusic = true
        let player = storePlayer
        if library {
          guard let item = DeviceMusicLibrary.item(id: id) else { throw AppleMusicBridgeError.missingSong }
          player.setQueue(with: MPMediaItemCollection(items: [item]))
        } else {
          guard UInt64(id) != nil else { throw AppleMusicBridgeError.missingSong }
          player.setQueue(with: [id])
        }
        player.repeatMode = .none
        player.shuffleMode = .off
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
          player.prepareToPlay { error in
            if let error { continuation.resume(throwing: error) }
            else { continuation.resume() }
          }
        }
        guard requestGeneration == generation else { throw AppleMusicBridgeError.superseded }
        duration = player.nowPlayingItem?.playbackDuration ?? max(0, storeDuration ?? 0)
        loadedID = id
        if position.isFinite {
          player.currentPlaybackTime = max(0, duration > 0 ? min(position, duration) : position)
        }
        if wantsPlayback { player.play() }
      } else {
        let song = try await findSong(id: id, library: library)
        guard requestGeneration == generation else { throw AppleMusicBridgeError.superseded }
        let player = ApplicationMusicPlayer.shared
        player.queue = ApplicationMusicPlayer.Queue(for: [song])
        hasQueuedMusic = true
        player.state.repeatMode = MusicPlayer.RepeatMode.none
        player.state.shuffleMode = MusicPlayer.ShuffleMode.off
        try await player.prepareToPlay()
        guard requestGeneration == generation else {
          if !hasQueuedMusic { player.stop() }
          throw AppleMusicBridgeError.superseded
        }
        duration = song.duration ?? 0
        loadedID = id
        if position.isFinite {
          player.playbackTime = max(0, duration > 0 ? min(position, duration) : position)
        }
        if wantsPlayback {
          try await player.play()
          guard requestGeneration == generation else {
            if !hasQueuedMusic { player.stop() }
            throw AppleMusicBridgeError.superseded
          }
          if !wantsPlayback { player.pause() }
        }
      }
      isLoading = false
      configureTransport(enabled: true)
      emitPlaybackStatus()
      startMonitoring()
    } catch {
      if requestGeneration == generation {
        sendEvent("onMusicEvent", ["type": "error", "id": id, "message": error.localizedDescription])
        stopPlayback()
      }
      throw error
    }
  }

  @MainActor
  private func seek(to seconds: Double) {
    guard loadedID != nil, seconds.isFinite else { return }
    let position = max(0, duration > 0 ? min(seconds, duration) : seconds)
    if usesStorePlayer { storePlayer.currentPlaybackTime = position }
    else { ApplicationMusicPlayer.shared.playbackTime = position }
    lastPosition = position
    lastPlaying = nil
    ended = false
    emitPlaybackStatus()
  }

  @MainActor
  private func stopPlayback() {
    generation += 1
    stopMonitoring()
    loadedID = nil
    duration = 0
    lastPosition = 0
    lastPlaying = nil
    hasPlayed = false
    ended = false
    isLoading = false
    wantsPlayback = false
    if hasQueuedMusic {
      if usesStorePlayer { storePlayer.stop() } else { ApplicationMusicPlayer.shared.stop() }
      hasQueuedMusic = false
      usesStorePlayer = false
    }
    configureTransport(enabled: false)
  }

  @MainActor
  private func startMonitoring() {
    guard isObserving, loadedID != nil, !ended, monitoring == nil else { return }
    monitoring = Task { @MainActor [weak self] in
      while !Task.isCancelled {
        guard self != nil else { break }
        self?.emitPlaybackStatus()
        do { try await Task.sleep(nanoseconds: 250_000_000) }
        catch { break }
      }
    }
  }

  @MainActor
  private func stopMonitoring() {
    monitoring?.cancel()
    monitoring = nil
  }

  @MainActor
  private func beginPlaybackTransition() {
    guard UIApplication.shared.applicationState != .active, transitionTask == .invalid else { return }
    transitionTask = UIApplication.shared.beginBackgroundTask(withName: "Listening Buddies track transition") { [weak self] in
      Task { @MainActor in self?.endPlaybackTransition() }
    }
  }

  @MainActor
  private func endPlaybackTransition() {
    guard transitionTask != .invalid else { return }
    UIApplication.shared.endBackgroundTask(transitionTask)
    transitionTask = .invalid
  }

  @MainActor
  private func emitPlaybackStatus() {
    guard let id = loadedID, !ended else { return }
    let player = ApplicationMusicPlayer.shared
    let time = usesStorePlayer ? storePlayer.currentPlaybackTime : player.playbackTime
    let position = time.isFinite ? max(0, time) : lastPosition
    let playing: Bool
    let stopped: Bool
    let paused: Bool
    let queueEmpty: Bool
    if usesStorePlayer {
      let state = storePlayer.playbackState
      playing = state == .playing || state == .seekingForward || state == .seekingBackward
      stopped = state == .stopped
      paused = state == .paused
      queueEmpty = storePlayer.nowPlayingItem == nil
    } else {
      let state = player.state.playbackStatus
      playing = state == .playing || state == .seekingForward || state == .seekingBackward
      stopped = state == .stopped
      paused = state == .paused
      queueEmpty = player.queue.currentEntry == nil
    }
    if playing { hasPlayed = true }
    let nearEnd = duration > 0 && max(position, lastPosition) >= duration - 2
    if playing && nearEnd { beginPlaybackTransition() }
    let resetAfterEnd = paused && position < 1 && lastPosition >= max(1, duration - 2)
    if hasPlayed && ((stopped && (nearEnd || queueEmpty)) ||
                     (paused && nearEnd && (queueEmpty || resetAfterEnd))) {
      beginPlaybackTransition()
      ended = true
      stopMonitoring()
      sendEvent("onMusicEvent", ["type": "ended", "id": id, "playing": false,
                                 "position": duration, "duration": duration])
      return
    }
    let hasChanged = lastPlaying != playing || abs(position - lastPosition) >= 0.02
    lastPosition = position
    lastPlaying = playing
    guard hasChanged else { return }
    sendEvent("onMusicEvent", ["type": "status", "id": id, "playing": playing,
                               "position": position, "duration": duration])
  }

  @MainActor
  private func configureFavorite(enabled: Bool, active: Bool) {
    let command = MPRemoteCommandCenter.shared().likeCommand
    if !enabled {
      if let target = favoriteTarget {
        command.removeTarget(target)
        favoriteTarget = nil
        command.isEnabled = false
        command.isActive = false
      }
      return
    }
    if favoriteTarget == nil {
      favoriteTarget = command.addTarget { [weak self] _ in
        guard let self else { return .commandFailed }
        Task { @MainActor in self.sendEvent("onMusicEvent", ["type": "favorite"]) }
        return .success
      }
    }
    command.localizedTitle = active ? "Remove from Favorites" : "Favorite"
    command.localizedShortTitle = command.localizedTitle
    command.isActive = active
    command.isEnabled = true
  }

  @MainActor
  private func configureTransport(enabled: Bool) {
    if !enabled {
      for (command, target) in transportTargets {
        command.removeTarget(target)
        command.isEnabled = false
      }
      transportTargets.removeAll()
      return
    }
    let center = MPRemoteCommandCenter.shared()
    if transportTargets.isEmpty {
      let commands = [(center.nextTrackCommand, "next"), (center.previousTrackCommand, "previous")]
      for (command, action) in commands {
        let target = command.addTarget { [weak self] _ in
          guard let self else { return .commandFailed }
          Task { @MainActor in
            guard !self.transportTargets.isEmpty else { return }
            self.sendEvent("onMusicEvent", ["type": action, "id": self.loadedID])
          }
          return .success
        }
        transportTargets.append((command, target))
      }
    }
    center.nextTrackCommand.isEnabled = true
    center.previousTrackCommand.isEnabled = true
  }
}
