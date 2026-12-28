// A paired machine on an older Observatory: its `observatory serve` predates
// the socket protocol (its /hello doesn't say `socketProtocol`, as the
// desktop's remote.ts tells), or it answered a command the phone uses with
// "… is not available on the web yet." (a command it doesn't have). The
// phone degrades around what's missing; Settings › Machines says once, on
// the machine's row, to update it. Free of React Native: the tests read it.
import { useSyncExternalStore } from "react";
import type { Hello } from "@/api/api";

/** How a serve answers a command it doesn't know (serve/commands.rs, not_here). */
const UNKNOWN = /\bis not available on the web yet\.$/;

const refused = new Set<string>();
const subs = new Set<() => void>();

/** A request to `hostId` failed with `message`: note an unknown command. */
export function noteRefusal(hostId: string, message: string) {
  if (!UNKNOWN.test(message) || refused.has(hostId)) return;
  refused.add(hostId);
  subs.forEach((f) => f());
}

/** Whether `hostId` (that answered `hello`) runs an older Observatory. */
export const olderServer = (hostId: string, hello: Pick<Hello, "socketProtocol"> | null | undefined) => (!!hello && !hello.socketProtocol) || refused.has(hostId);

/** A read that failed since the machine is on an older Observatory. */
export const tooOld = (error: string | null | undefined) => !!error && (UNKNOWN.test(error) || /\bhas an older Observatory\.$/.test(error));

/** The notice's two lines. */
export const olderWords = (name: string) => ({
  title: `${name} runs an older Observatory · update it`,
  how: `On ${name}: git pull && scripts/serve-mac.sh. Or, once its Mac app is updated, turn on Settings › Machines › This Mac › Let my phone connect there.`,
});

const listen = (f: () => void) => (subs.add(f), () => void subs.delete(f));
let version = 0;
subs.add(() => version++);

/** Re-renders when a machine is newly found older. */
export const useRefusals = () => useSyncExternalStore(listen, () => version, () => version);

/** Forget (the tests). */
export function resetRefusals() {
  refused.clear();
}
