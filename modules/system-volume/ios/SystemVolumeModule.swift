import ExpoModulesCore
import AVFoundation
import MediaPlayer
import UIKit

public final class SystemVolumeModule: Module {
  public func definition() -> ModuleDefinition {
    Name("SystemVolume")

    View(SystemVolumeView.self) {
      Events("onVolumeActivity")
      Prop("label") { (view: SystemVolumeView, label: String) in
        view.label = label
      }
      Prop("accentColor") { (view: SystemVolumeView, color: UIColor) in
        view.setTrackColor(color)
      }
    }
  }
}

private final class CenteredVolumeView: MPVolumeView {
  override func layoutSubviews() {
    super.layoutSubviews()
    // Keep the system's slider in a stable, centered native layout.
    for slider in subviews.compactMap({ $0 as? UISlider }) {
      slider.center = CGPoint(x: bounds.midX, y: bounds.midY)
    }
  }
}

// Keep MediaPlayer's real slider for system volume and accessibility while
// tracking finger movement relative to the volume at touch-down.
private final class RelativeVolumeControl: UIControl {
  var onValue: ((Float) -> Void)?
  var onTracking: ((Bool) -> Void)?
  weak var slider: UISlider?
  private var startPoint: CGPoint = .zero
  private var startValue: Float = 0
  private var moved = false

  override func beginTracking(_ touch: UITouch, with event: UIEvent?) -> Bool {
    guard let slider, slider.isEnabled else { return false }
    startPoint = touch.location(in: self)
    startValue = AVAudioSession.sharedInstance().outputVolume
    moved = false
    return true
  }

  override func continueTracking(_ touch: UITouch, with event: UIEvent?) -> Bool {
    guard let slider else { return false }
    let point = touch.location(in: self)
    let displacement = point.x - startPoint.x
    if !moved {
      guard abs(displacement) >= 5, abs(displacement) > abs(point.y - startPoint.y) else { return true }
      moved = true
      onTracking?(true)
      slider.isHighlighted = true
    }
    let delta = Float(displacement / max(1, bounds.width))
    let value = min(slider.maximumValue, max(slider.minimumValue,
      startValue + delta * (slider.maximumValue - slider.minimumValue)))
    if slider.value != value {
      onValue?(value)
      slider.setValue(value, animated: false)
      slider.sendActions(for: .valueChanged)
    }
    return true
  }

  override func endTracking(_ touch: UITouch?, with event: UIEvent?) {
    if moved, let touch { _ = continueTracking(touch, with: event) }
    if moved { onTracking?(false) }
    moved = false
    slider?.isHighlighted = false
    super.endTracking(touch, with: event)
  }

  override func cancelTracking(with event: UIEvent?) {
    if moved { onTracking?(false) }
    moved = false
    slider?.isHighlighted = false
    super.cancelTracking(with: event)
  }
}

public final class SystemVolumeView: ExpoView {
  // A real, visible MPVolumeView lets iOS use this slider instead of its
  // separate volume HUD and handles hardware buttons and route changes itself.
  private let volumeView = CenteredVolumeView(frame: .zero)
  private let relativeControl = RelativeVolumeControl(frame: .zero)
  private let track = UIView()
  private let fill = UIView()
  private var fraction: CGFloat = 0
  private var trackColor = UIColor.white.withAlphaComponent(0.8)
  let onVolumeActivity = EventDispatcher()
  private var volumeObservation: NSKeyValueObservation?
  private var dragging = false

  public override func didMoveToWindow() {
    super.didMoveToWindow()
    volumeObservation = nil
    guard window != nil else { return }
    updateFill(AVAudioSession.sharedInstance().outputVolume, animated: false)
    volumeObservation = AVAudioSession.sharedInstance().observe(\.outputVolume, options: [.old, .new]) { [weak self] _, change in
      guard change.oldValue != change.newValue else { return }
      DispatchQueue.main.async { [weak self] in
        guard let self, self.window != nil, !self.dragging else { return }
        self.updateFill(AVAudioSession.sharedInstance().outputVolume, animated: true)
        self.onVolumeActivity(["phase": "change"])
      }
    }
  }

  var label = "" { didSet { updateAccessibility() } }

  public required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    volumeView.showsRouteButton = false
    volumeView.showsVolumeSlider = true
    let thumb = UIGraphicsImageRenderer(size: CGSize(width: 2, height: 6)).image { _ in }
    volumeView.setVolumeThumbImage(thumb, for: .normal)
    volumeView.setVolumeThumbImage(thumb, for: .highlighted)
    // MediaPlayer owns volume and accessibility. Draw the track separately so
    // hardware steps can ease visually without writing intermediate volumes.
    for state: UIControl.State in [.normal, .highlighted, .disabled] {
      volumeView.setMaximumVolumeSliderImage(thumb, for: state)
      volumeView.setMinimumVolumeSliderImage(thumb, for: state)
    }
    addSubview(volumeView)
    track.isUserInteractionEnabled = false
    track.clipsToBounds = true
    track.backgroundColor = .white.withAlphaComponent(0.22)
    fill.backgroundColor = trackColor
    track.addSubview(fill)
    addSubview(track)
    relativeControl.onValue = { [weak self] value in
      self?.updateFill(value, animated: false)
    }
    relativeControl.onTracking = { [weak self] active in
      guard let self else { return }
      self.dragging = active
      self.fill.backgroundColor = active ? .white : self.trackColor
      if active {
        self.updateFill(AVAudioSession.sharedInstance().outputVolume, animated: false)
      }
      self.onVolumeActivity(["phase": active ? "begin" : "end"])
    }
    relativeControl.isAccessibilityElement = false
    addSubview(relativeControl)
  }

  func setTrackColor(_ color: UIColor) {
    trackColor = color
    if !dragging { fill.backgroundColor = color }
  }

  private func updateFill(_ value: Float, animated: Bool) {
    let next = CGFloat(min(1, max(0, value)))
    if animated && next == fraction { return }
    fraction = next
    let target = CGRect(x: 0, y: 0, width: track.bounds.width * fraction, height: track.bounds.height)
    guard animated, !UIAccessibility.isReduceMotionEnabled, track.bounds.width > 0 else {
      fill.layer.removeAllAnimations()
      fill.frame = target
      return
    }
    UIView.animate(withDuration: 0.18, delay: 0,
                   options: [.beginFromCurrentState, .curveEaseOut, .allowUserInteraction]) {
      self.fill.frame = target
    }
  }

  public override func layoutSubviews() {
    super.layoutSubviews()
    // The full 44-point host remains the touch target. Avoid resizing or
    // transforming MediaPlayer during volume and audio route updates.
    volumeView.bounds = CGRect(origin: .zero, size: CGSize(width: bounds.width, height: 24))
    volumeView.center = CGPoint(x: bounds.midX, y: bounds.midY)
    let trackHeight: CGFloat = 6
    let resized = track.bounds.width != bounds.width
    track.frame = CGRect(x: 0, y: bounds.midY - trackHeight / 2, width: bounds.width, height: trackHeight)
    track.layer.cornerRadius = trackHeight / 2
    if resized { updateFill(Float(fraction), animated: false) }
    relativeControl.frame = bounds
    relativeControl.slider = volumeView.subviews.compactMap { $0 as? UISlider }.first
    updateAccessibility()
  }

  private func updateAccessibility() {
    // Keep the native slider's adjustable accessibility behavior.
    volumeView.subviews.compactMap { $0 as? UISlider }.forEach {
      $0.accessibilityLabel = label
    }
  }
}

