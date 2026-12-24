// What the lead rules get for every `@tauri-apps/…` module when a serve runs
// them (scripts/build-leads.mjs): commands and events over the line to it
// (env.ts), and windows, banners and the rest that aren't there.
import { call, on } from "./env";

type Event<T> = { event: string; id: number; payload: T };
const nothing = () => Promise.resolve(undefined);

export const invoke = call;
export class Channel {}
export const convertFileSrc = (x: string) => x;
export const isTauri = () => true;

export const listen = <T>(event: string, f: (e: Event<T>) => void) => Promise.resolve(on(event, f as (e: Event<unknown>) => void));
export const once = <T>(event: string, f: (e: Event<T>) => void) => {
  const off = on(event, (e) => (off(), f(e as Event<T>)));
  return Promise.resolve(off);
};
export const emit = nothing;
export const emitTo = nothing;

const absent = new Proxy({}, { get: (_, k) => (k === "then" ? undefined : k === "label" ? "main" : typeof k === "string" && k.startsWith("on") ? () => Promise.resolve(() => {}) : nothing) });
export const getCurrentWindow = () => absent;
export const getCurrentWebview = () => absent;
export const Window = { getByLabel: () => Promise.resolve(null) };
export const getVersion = () => call<string>("app_version");
export const homeDir = () => call<string>("home_dir");

// The serve's own watcher tells your phone of a thread that waits (push.rs).
export const isPermissionGranted = () => Promise.resolve(false);
export const requestPermission = () => Promise.resolve("denied" as const);
export const sendNotification = () => {};
const notHere = () => Promise.reject(new Error("that needs Observatory open"));
export const openUrl = notHere;
export const revealItemInDir = notHere;
export const open = notHere;
export const relaunch = notHere;
export const exit = nothing;
export const check = () => Promise.resolve(null);
export const register = nothing;
export const unregister = nothing;
export const isRegistered = () => Promise.resolve(false);
export const getCurrent = () => Promise.resolve(null);
export const onOpenUrl = () => Promise.resolve(() => {});
