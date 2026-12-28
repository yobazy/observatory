// What iOS itself says and gives, that React Native has no word for: whether
// it's light or dark whatever shade the app has put on its own windows, time
// to finish what was sent as the app is put away, and a screen that stays on.
import ExpoModulesCore
import UIKit

public class ObservatoryPhoneModule: Module {
  /// Time asked for and not given back yet. Main thread only.
  private var tasks: [Int: UIBackgroundTaskIdentifier] = [:]
  private var last = 0

  public func definition() -> ModuleDefinition {
    Name("ObservatoryPhone")

    // iOS's own light or dark. The screen's, since a window says the app's.
    // Synchronous: the colours are picked before the first screen is built.
    Function("systemStyle") { () -> String in
      let read = { UIScreen.main.traitCollection.userInterfaceStyle == .light ? "light" : "dark" }
      return Thread.isMainThread ? read() : DispatchQueue.main.sync(execute: read)
    }

    // Time to finish: an id to give back, or 0 when iOS gives none. iOS ends
    // an app that keeps it past its time, so it's given back then by itself.
    AsyncFunction("beginFinishing") { () -> Int in
      self.last += 1
      let id = self.last
      let task = UIApplication.shared.beginBackgroundTask(withName: "observatory.sending") { [weak self] in
        self?.end(id)
      }
      if task == .invalid { return 0 }
      self.tasks[id] = task
      return id
    }.runOnQueue(.main)

    AsyncFunction("endFinishing") { (id: Int) in
      self.end(id)
    }.runOnQueue(.main)

    AsyncFunction("keepAwake") { (on: Bool) in
      UIApplication.shared.isIdleTimerDisabled = on
    }.runOnQueue(.main)

    OnDestroy {
      // The app's JavaScript starts again (a theme picked, an update).
      DispatchQueue.main.async {
        UIApplication.shared.isIdleTimerDisabled = false
        for id in Array(self.tasks.keys) { self.end(id) }
      }
    }
  }

  private func end(_ id: Int) {
    guard let task = tasks.removeValue(forKey: id) else { return }
    UIApplication.shared.endBackgroundTask(task)
  }
}
