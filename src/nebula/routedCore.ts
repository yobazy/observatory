// The Mac app's `@tauri-apps/api/core` (vite.config.ts points every import of
// it here): Tauri's own, except that `invoke` first asks whether the command
// is for another machine (S44). hubs.ts answers that, from what remoteRoute.ts
// reads in the arguments: a reply to pc's thread goes over pc's connection,
// its transcript is read there, and Finder is refused for its files. With no
// other machine set up, every command goes to this Mac as before.
//
// It imports nothing of the app, so the store and the client can import
// `invoke` as they always have.
import { invoke as tauriInvoke, type InvokeArgs, type InvokeOptions } from "@tauri-apps/api/core";

export * from "@tauri-apps/api/core";

/** Another machine's answer to the command, or null to run it here. */
export type Router = (cmd: string, args: InvokeArgs | undefined) => Promise<unknown> | null;

let router: Router | null = null;

export function routeInvokes(r: Router | null) {
  router = r;
}

export function invoke<T>(cmd: string, args?: InvokeArgs, options?: InvokeOptions): Promise<T> {
  const elsewhere = router?.(cmd, args);
  return elsewhere ? (elsewhere as Promise<T>) : tauriInvoke<T>(cmd, args, options);
}
