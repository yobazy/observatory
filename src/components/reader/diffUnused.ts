// What the diff library can load but the Read view never asks it for, so it
// isn't shipped (vite.config.ts points these imports here): its theme
// catalogs, since diffs draw with Observatory's own theme (diffLib.ts), and
// Shiki's WebAssembly engine, since they use the JavaScript one.

/** No catalog theme, asked either way the library asks. */
export const themes = { getTheme: (_name: string) => undefined };

/** The WebAssembly engine's binary. */
export default () => Promise.reject(new Error("not shipped"));
