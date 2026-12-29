import ExpoModulesCore
import MediaPlayer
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

public final class SystemVolumeView: ExpoView {
  // A real, visible MPVolumeView lets iOS use this slider instead of its
  // separate volume HUD and handles hardware buttons and route changes itself.
  private let volumeView = CenteredVolumeView(frame: .zero)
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
    volumeView.frame = bounds
    updateAccessibility()
  }

  private func updateAccessibility() {
    // Keep the native slider's adjustable accessibility behavior.
    volumeView.subviews.compactMap { $0 as? UISlider }.forEach {
      $0.accessibilityLabel = label
    }
  }
}
