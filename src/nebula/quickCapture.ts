// The system-wide quick-capture hotkey's choices (desktop.ts registers it),
// kept free of the app so Settings' defaults (settingsChanged.ts) can be
// tested under plain Node.

export const QUICK_CAPTURE_DEFAULT = "Control+Alt+N";

/** The hotkeys offered in Settings, in the plugin's syntax and as macOS writes them. */
export const QUICK_CAPTURE_CHOICES: { value: string; label: string }[] = [
  { value: "Control+Alt+N", label: "⌃⌥N" },
  { value: "Control+Alt+Space", label: "⌃⌥Space" },
  { value: "Alt+Command+N", label: "⌥⌘N" },
  { value: "Control+Shift+Space", label: "⌃⇧Space" },
  { value: "off", label: "Off" },
];
