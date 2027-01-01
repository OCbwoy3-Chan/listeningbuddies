import ExpoModulesCore
import UIKit

public final class TabScrollModule: Module {
  public func definition() -> ModuleDefinition {
    Name("TabScroll")
    Constant("supportsScrollView") { true }

    View(TabScrollView.self) {
      Prop("focused") { (view: TabScrollView, focused: Bool) in
        view.tabFocused = focused
      }
    }
  }
}

final class TabScrollView: ExpoView {
  private weak var registeredScroll: UIScrollView?
  var tabFocused = false {
    didSet {
      guard tabFocused != oldValue else { return }
      registeredScroll = nil
      if tabFocused { setNeedsLayout() }
    }
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    registeredScroll = nil
    if window != nil { setNeedsLayout() }
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    registerIfNeeded()
  }

  override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    let target = super.hitTest(point, with: event)
    // A preloaded tab can finish layout before UIKit selects its controller.
    if target != nil && registeredScroll == nil { registerIfNeeded() }
    return target
  }

  private func registerIfNeeded() {
    guard #available(iOS 26.0, *), tabFocused, window != nil,
          let scroll = findScrollView(in: self), scroll !== registeredScroll,
          let owner = owningController(), let tabs = owner.tabBarController,
          let selected = tabs.selectedViewController,
          isDescendant(of: selected.view) else { return }

    registeredScroll = scroll
    register(scroll, from: owner, in: tabs)

    // UIKit can restore the outgoing page's scroll view during a push or pop.
    owner.transitionCoordinator?.animate(alongsideTransition: nil) { [weak self, weak owner, weak tabs, weak scroll] _ in
      guard let self, let owner, let tabs, let scroll, self.tabFocused,
            self.window != nil, self.registeredScroll === scroll,
            let selected = tabs.selectedViewController, self.isDescendant(of: selected.view) else { return }
      self.register(scroll, from: owner, in: tabs)
    }
  }

  private func register(_ scroll: UIScrollView, from owner: UIViewController, in tabs: UITabBarController) {
    // Include the intermediate navigation controller on nested stack routes.
    var current: UIViewController? = owner
    while let controller = current {
      controller.setContentScrollView(scroll, for: .all)
      if controller === tabs { break }
      current = controller.parent
    }
  }

  private func owningController() -> UIViewController? {
    var responder = next
    while let current = responder {
      if let controller = current as? UIViewController { return controller }
      responder = current.next
    }
    return nil
  }

  private func findScrollView(in view: UIView) -> UIScrollView? {
    if let scroll = view as? UIScrollView { return scroll }
    for child in view.subviews {
      if let scroll = findScrollView(in: child) { return scroll }
    }
    return nil
  }
}
