import ExpoModulesCore
import MediaPlayer
import AVFoundation
import UIKit

public final class SystemVolumeModule: Module {
  public func definition() -> ModuleDefinition {
    Name("SystemVolume")

    View(SystemVolumeView.self) {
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
    // MediaPlayer lays out its slider at the top of a tall touch target.
    for slider in subviews.compactMap({ $0 as? UISlider }) {
      slider.frame = bounds
    }
  }
}

// Keep MediaPlayer's real slider for system volume and accessibility while
// tracking finger movement relative to the volume at touch-down.
private final class RelativeVolumeControl: UIControl {
  weak var slider: UISlider?
  var onTracking: ((Bool, CGFloat) -> Void)?
  private var startX: CGFloat = 0
  private var startValue: Float = 0

  override func beginTracking(_ touch: UITouch, with event: UIEvent?) -> Bool {
    guard let slider, slider.isEnabled else { return false }
    startX = touch.location(in: self).x
    startValue = slider.value
    slider.isHighlighted = true
    onTracking?(true, 0)
    return true
  }

  override func continueTracking(_ touch: UITouch, with event: UIEvent?) -> Bool {
    guard let slider else { return false }
    let delta = Float((touch.location(in: self).x - startX) / max(1, bounds.width))
    let value = min(slider.maximumValue, max(slider.minimumValue,
      startValue + delta * (slider.maximumValue - slider.minimumValue)))
    let excess = CGFloat(startValue + delta - value)
    onTracking?(true, excess)
    if slider.value != value {
      slider.setValue(value, animated: false)
      slider.sendActions(for: .valueChanged)
    }
    return true
  }

  override func endTracking(_ touch: UITouch?, with event: UIEvent?) {
    if let touch { _ = continueTracking(touch, with: event) }
    slider?.isHighlighted = false
    onTracking?(false, 0)
    super.endTracking(touch, with: event)
  }

  override func cancelTracking(with event: UIEvent?) {
    slider?.isHighlighted = false
    onTracking?(false, 0)
    super.cancelTracking(with: event)
  }
}

public final class SystemVolumeView: ExpoView {
  // A real, visible MPVolumeView lets iOS use this slider instead of its
  // separate volume HUD and handles hardware buttons and route changes itself.
  private let volumeView = CenteredVolumeView(frame: .zero)
  private let relativeControl = RelativeVolumeControl(frame: .zero)
  private var volumeObservation: NSKeyValueObservation?
  private var tracking = false
  private func animateTrack(active: Bool, excess: CGFloat = 0) {
    let stretch = min(0.13, abs(excess) * 0.25)
    let target = CGAffineTransform(scaleX: (active ? 1.045 : 1) + stretch, y: active ? 2.15 : 1)
      .translatedBy(x: excess == 0 ? 0 : (excess > 0 ? 1 : -1) * stretch * bounds.width / 2, y: 0)
    if UIAccessibility.isReduceMotionEnabled {
      volumeView.transform = .identity
      return
    }
    UIView.animate(withDuration: 0.34, delay: 0, usingSpringWithDamping: 0.78,
      initialSpringVelocity: 0, options: [.beginFromCurrentState, .allowUserInteraction]) {
      self.volumeView.transform = target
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
    volumeView.setMaximumVolumeSliderImage(Self.track(.white.withAlphaComponent(0.22)), for: .normal)
    volumeView.setMaximumVolumeSliderImage(Self.track(.white.withAlphaComponent(0.22)), for: .highlighted)
    volumeView.setMinimumVolumeSliderImage(Self.track(UIColor(red: 0.765, green: 0.651, blue: 1, alpha: 1)), for: .highlighted)
    addSubview(volumeView)
    relativeControl.isAccessibilityElement = false
    addSubview(relativeControl)
    relativeControl.onTracking = { [weak self] active, excess in
      guard let self else { return }
      self.tracking = active
      self.animateTrack(active: active, excess: excess)
    }
    volumeObservation = AVAudioSession.sharedInstance().observe(\.outputVolume, options: [.old, .new]) { [weak self] _, change in
      guard let old = change.oldValue, let new = change.newValue, old != new,
        new == 0 || new == 1 else { return }
      DispatchQueue.main.async {
        guard let self, !self.tracking, self.window != nil else { return }
        self.animateTrack(active: false, excess: new == 0 ? -0.3 : 0.3)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.18) { [weak self] in
          guard let self, !self.tracking else { return }
          self.animateTrack(active: false)
        }
      }
    }
  }

  func setTrackColor(_ color: UIColor) {
    volumeView.setMinimumVolumeSliderImage(Self.track(color), for: .normal)
  }

  private static func track(_ color: UIColor) -> UIImage {
    let size = CGSize(width: 7, height: 6)
    let image = UIGraphicsImageRenderer(size: size).image { _ in
      color.setFill()
      UIBezierPath(roundedRect: CGRect(origin: .zero, size: size), cornerRadius: 3).fill()
    }
    return image.resizableImage(withCapInsets: UIEdgeInsets(top: 0, left: 3, bottom: 0, right: 3))
  }

  public override func layoutSubviews() {
    super.layoutSubviews()
    volumeView.bounds = bounds
    volumeView.center = CGPoint(x: bounds.midX, y: bounds.midY)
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

