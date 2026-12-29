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
        view.volumeView.tintColor = color
        view.setNeedsLayout()
      }
    }
  }
}

public final class SystemVolumeView: ExpoView {
  // A real, visible MPVolumeView lets iOS use this slider instead of its
  // separate volume HUD and handles hardware buttons and route changes itself.
  let volumeView = MPVolumeView(frame: .zero)
  var label = "" { didSet { updateAccessibility() } }

  public required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    volumeView.showsRouteButton = false
    volumeView.showsVolumeSlider = true
    addSubview(volumeView)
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
      $0.minimumTrackTintColor = volumeView.tintColor
      $0.maximumTrackTintColor = UIColor.white.withAlphaComponent(0.22)
    }
  }
}
