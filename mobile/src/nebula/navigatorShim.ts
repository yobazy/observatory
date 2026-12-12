// @xterm/headless reads navigator.userAgent and navigator.platform as it loads,
// to sniff the browser. A browser has both; React Native's navigator has
// neither, and the app died on start with "Cannot read property 'includes' of
// undefined". Imported before xterm (screen.ts) so it finds strings.
const nav = (globalThis as unknown as { navigator?: Record<string, unknown> }).navigator;
if (nav) {
  if (typeof nav.userAgent !== "string") nav.userAgent = "ReactNative";
  if (typeof nav.platform !== "string") nav.platform = "";
} else {
  (globalThis as unknown as { navigator?: unknown }).navigator = { userAgent: "ReactNative", platform: "" };
}
export {};
