import AVFoundation
import MediaPlayer
import MusicKit

struct EngineSample {
  let position, duration: Double
  let playing, finished, failed: Bool

  init(_ time: Double, _ length: Double, _ running: Bool, finished: Bool = false, failed: Bool = false) {
    position = time.isFinite ? max(0, time) : 0
    duration = length.isFinite ? max(0, length) : 0
    playing = running
    self.finished = finished
    self.failed = failed
  }
}

enum EngineOutputError: Error { case access, failed, seek }

// One capability owns a player, its commands and its Now Playing entry. A revoked
// capability can only drain. The broker won't hand out another until it has drained.
@MainActor
final class EngineOutput {
  private let media: EngineMedia
  private var filePlayer: AVPlayer?
  private var music: ApplicationMusicPlayer { .shared }
  private var store: MPMusicPlayerController { .applicationQueuePlayer }
  private var commands: [(MPRemoteCommand, Any, Bool)] = []
  private var endObserver: NSObjectProtocol?
  private var finished = false
  private var pendingSharedOperation = false
  private var activated = false
  private var queued = false
  private(set) var revoked = false

  init(media: EngineMedia) { self.media = media }

  func prepare(asset: AVURLAsset?, stop: @escaping @MainActor () -> Void) async throws {
    try validate()
    // MusicKit and MediaPlayer own their audio sessions. Competing activation
    // during their preparation can interrupt the shared player.
    if media.kind == .file || media.kind == .stream {
      let audio = AVAudioSession.sharedInstance()
      try audio.setCategory(.playback, mode: .default)
      try audio.setActive(true)
      activated = true
    }
    MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
    let center = MPRemoteCommandCenter.shared()
    let controls = [center.pauseCommand, center.stopCommand, center.togglePlayPauseCommand]
    for command in controls {
      let previous = command.isEnabled
      let token = command.addTarget { _ in
        Task { @MainActor in stop() }
        return .success
      }
      commands.append((command, token, previous))
      command.isEnabled = true
    }
    switch media {
    case let .file(url), let .stream(url):
      if url.isFileURL && !FileManager.default.isReadableFile(atPath: url.path) {
        throw EngineOutputError.access
      }
      let item = AVPlayerItem(asset: asset ?? AVURLAsset(url: url))
      item.audioTimePitchAlgorithm = .timeDomain
      let player = AVPlayer(playerItem: item)
      filePlayer = player
      endObserver = NotificationCenter.default.addObserver(
        forName: .AVPlayerItemDidPlayToEndTime, object: item, queue: .main
      ) { [weak self] _ in
        Task { @MainActor in self?.finished = true }
      }
      while item.status == .unknown {
        try await Task.sleep(nanoseconds: 100_000_000)
        try validate()
      }
      guard item.status == .readyToPlay else { throw EngineOutputError.failed }
    case .music(let song):
      guard MusicAuthorization.currentStatus == .authorized else { throw EngineOutputError.access }
      queued = true
      music.queue = ApplicationMusicPlayer.Queue(for: [song])
      music.state.repeatMode = MusicPlayer.RepeatMode.none
      music.state.shuffleMode = MusicPlayer.ShuffleMode.off
      pendingSharedOperation = true
      defer { completeOperation() }
      try await music.prepareToPlay()
      try validate()
    case .store, .device:
      guard MPMediaLibrary.authorizationStatus() == .authorized else { throw EngineOutputError.access }
      if case let .store(id) = media {
        guard UInt64(id) != nil else { throw EngineOutputError.access }
        store.setQueue(with: [id])
      } else if case let .device(item) = media {
        store.setQueue(with: MPMediaItemCollection(items: [item]))
      }
      queued = true
      store.repeatMode = .none
      store.shuffleMode = .off
      pendingSharedOperation = true
      defer { completeOperation() }
      try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
        store.prepareToPlay { error in
          if let error { continuation.resume(throwing: error) }
          else { continuation.resume() }
        }
      }
      try validate()
    }
  }

  private func validate() throws {
    try Task.checkCancellation()
    if revoked { throw CancellationError() }
  }

  private func completeOperation() {
    pendingSharedOperation = false
    if revoked { silence() }
  }

  func seek(_ seconds: Double) async throws {
    try validate()
    switch media {
    case .file, .stream:
      let time = CMTime(seconds: seconds, preferredTimescale: 600)
      let tolerance = CMTime(seconds: 0.12, preferredTimescale: 600)
      guard let filePlayer,
            await filePlayer.seek(to: time, toleranceBefore: tolerance, toleranceAfter: tolerance)
      else { throw EngineOutputError.seek }
      try validate()
    case .music: music.playbackTime = seconds
    case .store, .device: store.currentPlaybackTime = seconds
    }
  }

  func start(track: [String: Any], duration: Double, position: Double) async throws {
    try validate()
    switch media {
    case .file, .stream:
      var info: [String: Any] = [
        MPMediaItemPropertyTitle: track["title"] as? String ?? "",
        MPMediaItemPropertyArtist: track["artist"] as? String ?? "",
        MPNowPlayingInfoPropertyElapsedPlaybackTime: position,
        MPNowPlayingInfoPropertyPlaybackRate: 1.0,
      ]
      if duration > 0 { info[MPMediaItemPropertyPlaybackDuration] = duration }
      MPNowPlayingInfoCenter.default().nowPlayingInfo = info
      filePlayer?.play()
    case .music:
      pendingSharedOperation = true
      defer { completeOperation() }
      try await music.play()
      try validate()
    case .store, .device: store.play()
    }
  }

  var supportsRate: Bool { filePlayer != nil }

  func rate(_ value: Float) {
    guard !revoked, let player = filePlayer, player.rate > 0 else { return }
    player.rate = min(1.02, max(0.98, value))
    updateProgress()
  }

  func updateProgress() {
    guard !revoked, let player = filePlayer else { return }
    let center = MPNowPlayingInfoCenter.default()
    if var info = center.nowPlayingInfo {
      info[MPNowPlayingInfoPropertyElapsedPlaybackTime] = sample.position
      info[MPNowPlayingInfoPropertyPlaybackRate] = player.rate
      center.nowPlayingInfo = info
    }
  }

  var sample: EngineSample {
    switch media {
    case .file, .stream:
      guard let player = filePlayer, let item = player.currentItem else {
        return EngineSample(0, 0, false, failed: true)
      }
      return EngineSample(player.currentTime().seconds, item.duration.seconds,
                          player.timeControlStatus == .playing, finished: finished,
                          failed: item.status == .failed || player.status == .failed)
    case .music(let song):
      return EngineSample(music.playbackTime, song.duration ?? 0, music.state.playbackStatus == .playing)
    case .store, .device:
      return EngineSample(store.currentPlaybackTime, store.nowPlayingItem?.playbackDuration ?? 0,
                          store.playbackState == .playing)
    }
  }

  func revoke() {
    guard !revoked else { return }
    revoked = true
    for (command, token, previous) in commands {
      command.removeTarget(token)
      command.isEnabled = previous
    }
    commands.removeAll()
    if let endObserver { NotificationCenter.default.removeObserver(endObserver) }
    endObserver = nil
    if filePlayer != nil {
      filePlayer?.currentItem?.cancelPendingSeeks()
      filePlayer?.currentItem?.asset.cancelLoading()
      filePlayer?.replaceCurrentItem(with: nil)
    }
    silence()
  }

  private func silence() {
    if let filePlayer { filePlayer.pause() }
    guard queued else { return }
    switch media {
    case .music: music.stop()
    case .store, .device: store.stop()
    default: break
    }
  }

  func drained() -> Bool {
    guard revoked, !pendingSharedOperation else { return false }
    if queued {
      switch media {
      case .music:
        guard music.state.playbackStatus == .stopped || music.state.playbackStatus == .paused
        else { silence(); return false }
      case .store, .device:
        guard store.playbackState == .stopped || store.playbackState == .paused
        else { silence(); return false }
      default: break
      }
    }
    if let filePlayer, filePlayer.rate != 0 || filePlayer.currentItem != nil { return false }
    MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
    if activated {
      try? AVAudioSession.sharedInstance().setActive(false)
      activated = false
    }
    return true
  }
}

@MainActor
final class EngineBroker {
  private var owner: EngineOutput?

  var released: Bool {
    if let owner, owner.drained() { self.owner = nil }
    return owner == nil
  }

  func revoke() { owner?.revoke() }

  func acquire(_ media: EngineMedia) -> EngineOutput? {
    guard released else { return nil }
    let output = EngineOutput(media: media)
    owner = output
    return output
  }
}
