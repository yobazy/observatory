// Reads and presses what's on an app's screen through Accessibility:
//   ax <app name> dump | press <words> | wait <words> <seconds>
import AppKit
import ApplicationServices
let a = CommandLine.arguments
func say(_ s: String) { print(s) }
guard AXIsProcessTrusted() else { say("ax: not trusted for Accessibility"); exit(3) }
guard let app = NSWorkspace.shared.runningApplications.first(where: { $0.localizedName == a[1] }) else { say("ax: \(a[1]) isn't running"); exit(2) }
let root = AXUIElementCreateApplication(app.processIdentifier)
AXUIElementSetAttributeValue(root, "AXEnhancedUserInterface" as CFString, kCFBooleanTrue)
func get(_ e: AXUIElement, _ k: String) -> AnyObject? { var v: AnyObject?; return AXUIElementCopyAttributeValue(e, k as CFString, &v) == .success ? v : nil }
func text(_ e: AXUIElement) -> String {
    [kAXTitleAttribute, kAXDescriptionAttribute, kAXValueAttribute, "AXPlaceholderValue"].compactMap { get(e, $0) as? String }.filter { !$0.isEmpty }.joined(separator: " | ")
}
func walk(_ e: AXUIElement, _ d: Int, _ f: (AXUIElement, String, String, Int) -> Bool) -> Bool {
    if d > 60 { return false }
    let role = get(e, kAXRoleAttribute) as? String ?? "?"
    if f(e, role, text(e), d) { return true }
    for c in (get(e, kAXChildrenAttribute) as? [AXUIElement]) ?? [] where walk(c, d + 1, f) { return true }
    return false
}
func inner(_ e: AXUIElement) -> String { var s = ""; _ = walk(e, 0) { _, _, t, _ in s += " " + t; return false }; return s }
func windows() -> [AXUIElement] { (get(root, kAXWindowsAttribute) as? [AXUIElement]) ?? [] }
switch a[2] {
case "dump":
    for w in windows() { _ = walk(w, 0) { _, r, t, d in if !t.isEmpty { say(String(repeating: " ", count: min(d, 20)) + r + ": " + t.prefix(300)) }; return false } }
case "press":
    for w in windows() {
        if walk(w, 0, { e, r, t, _ in
            guard ["AXButton", "AXLink", "AXMenuItem", "AXRadioButton", "AXCheckBox", "AXPopUpButton"].contains(r), (t + inner(e)).localizedCaseInsensitiveContains(a[3]) else { return false }
            say("pressed \(r): \(t) -> \(AXUIElementPerformAction(e, kAXPressAction as CFString).rawValue)"); return true
        }) { exit(0) }
    }
    say("ax: nothing to press says \(a[3])"); exit(1)
case "focus":
    for w in windows() {
        if walk(w, 0, { e, r, t, _ in
            guard ["AXTextArea", "AXTextField"].contains(r), t.localizedCaseInsensitiveContains(a[3]) else { return false }
            say("focused \(t) -> \(AXUIElementSetAttributeValue(e, kAXFocusedAttribute as CFString, kCFBooleanTrue).rawValue)"); return true
        }) { exit(0) }
    }
    say("ax: no field says \(a[3])"); exit(1)
case "wait":
    let end = Date().addingTimeInterval(Double(a[4])!)
    let began = Date()
    while Date() < end {
        for w in windows() where walk(w, 0, { _, _, t, _ in t.localizedCaseInsensitiveContains(a[3]) }) { say("saw \"\(a[3])\" after \(Int(Date().timeIntervalSince(began)))s"); exit(0) }
        usleep(400_000)
    }
    say("never saw \"\(a[3])\" in \(a[4])s"); exit(1)
default: exit(64)
}
