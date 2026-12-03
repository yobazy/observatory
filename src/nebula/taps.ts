// Listeners on every PTY chunk, every input sent and every session that
// exits, whichever session it is. client.ts fires them; programStatusWatch.ts
// reads them for OSC 7501 and interrupts, workerReportRunner.ts for exits.
import type { PtyChunk, SessionRef } from "./types";

type PtyTap = (chunk: PtyChunk, bytes: Uint8Array) => void;
type InputTap = (session: SessionRef, data: string) => void;
type ExitTap = (session: SessionRef, code: number | null) => void;

export const ptyTaps = new Set<PtyTap>();
export const inputTaps = new Set<InputTap>();
export const exitTaps = new Set<ExitTap>();

const add = <T>(set: Set<T>, tap: T) => {
  set.add(tap);
  return () => void set.delete(tap);
};

export const onAnyPty = (tap: PtyTap) => add(ptyTaps, tap);
export const onAnyInput = (tap: InputTap) => add(inputTaps, tap);
export const onAnySessionExit = (tap: ExitTap) => add(exitTaps, tap);
