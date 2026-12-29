// The browser: its own light or dark, and nothing to ask iOS for.
export const followsSystem = true;
export const systemStyle = (): "light" | "dark" | null => (globalThis.matchMedia?.("(prefers-color-scheme: light)")?.matches ? "light" : "dark");
export const finishing = () => () => {};
export const givesTime = false;
export const keepAwake = (_on: boolean) => {};
