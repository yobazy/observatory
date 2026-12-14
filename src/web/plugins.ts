// The Tauri plugins as the web build sees them (vite.config.ts aliases each
// `@tauri-apps/plugin-*` here). A link opens in a new tab; what needs the Mac
// (a file in Finder, a system-wide hotkey, updates) says it
// isn't on the web. The page puts up no notifications of its own: the hub
// pushes them, page open or not (S45, push.ts and sw.js).

import { pickFolderOnHub } from "./folderPicker";

const NOT_HERE = "That needs the Mac app; it isn't available on the web.";

// opener
export function openUrl(url: string | URL): Promise<void> {
  window.open(String(url), "_blank", "noopener");
  return Promise.resolve();
}
export function openPath(): Promise<void> {
  return Promise.reject(new Error(NOT_HERE));
}
export function revealItemInDir(): Promise<void> {
  return Promise.reject(new Error(NOT_HERE));
}

// dialog: the folder picker, over the hub's folders (folderPicker.ts).
export function open(options: { directory?: boolean; defaultPath?: string; title?: string } = {}): Promise<string | null> {
  if (!options.directory) return Promise.reject(new Error(NOT_HERE));
  return pickFolderOnHub(options.defaultPath, { title: options.title });
}

// notification
export function isPermissionGranted(): Promise<boolean> {
  return Promise.resolve(false);
}
export function requestPermission(): Promise<"denied"> {
  return Promise.resolve("denied");
}
export function sendNotification(): void {}

// global-shortcut
export function register(): Promise<void> {
  return Promise.resolve();
}
export function unregister(): Promise<void> {
  return Promise.resolve();
}
export function isRegistered(): Promise<boolean> {
  return Promise.resolve(false);
}

// process
export function relaunch(): Promise<void> {
  location.reload();
  return Promise.resolve();
}
export function exit(): Promise<void> {
  return Promise.resolve();
}

// updater: the hub updates by rebuilding, not from the page.
export function check(): Promise<null> {
  return Promise.resolve(null);
}

// deep-link
export function getCurrent(): Promise<null> {
  return Promise.resolve(null);
}
export function onOpenUrl(): Promise<() => void> {
  return Promise.resolve(() => {});
}
