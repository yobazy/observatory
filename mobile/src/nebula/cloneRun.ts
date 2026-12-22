// Clone from URL on a machine, followed as it goes: `clone_start`, then
// `clone_poll` for git's phase and percent until it's done, and
// `clone_cancel` to stop it (project_add/, the same job the desktop's dialog
// polls). A dropped connection doesn't stop the clone, so a poll that fails
// is tried again. A machine on an older Observatory has only `git_clone`,
// which says nothing until it's over. Free of React Native: the tests read it.
import { cloneSource, progressLine } from "@shared/nebula/addSource";
import { joinPath } from "./addProject";

type Invoke = <T>(cmd: string, args: Record<string, unknown>) => Promise<T>;

interface CloneState {
  phase: string | null;
  percent: number | null;
  done: boolean;
  path: string | null;
  error: string | null;
}

export interface Progress {
  line: string;
  percent: number | null;
}

export interface CloneRun {
  /** The checkout's path; null when it was cancelled. */
  path: Promise<string | null>;
  /** Stop it; the machine takes the half-made folder away. */
  cancel(): void;
}

const POLL_MS = 500;
/** Polls that may fail in a row, a couple of minutes' worth, before it gives up on the machine. */
const MISSES = 60;
const MISS_MS = 2_000;

const words = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** How a serve answers a command it doesn't have (olderServer.ts). */
const unknown = (e: unknown) => /\bis not available on the web yet\.$/.test(words(e));

/** Clone `input` into `parent` on the machine `invoke` reaches. `onProgress`
 *  hears where it is, once there's something that Cancel can stop. */
export function runClone(invoke: Invoke, input: string, parent: string, onProgress: (p: Progress) => void, wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))): CloneRun {
  let id: string | null = null;
  let stopped = false;
  const stop = () => void invoke("clone_cancel", { id }).catch(() => {});

  const run = async (): Promise<string | null> => {
    const src = cloneSource(input);
    if ("error" in src) throw new Error(src.error);
    try {
      id = await invoke<string>("clone_start", { url: src.url, parent, name: src.name });
    } catch (e) {
      if (!unknown(e)) throw e;
      return invoke<string>("git_clone", { url: input.trim(), parent });
    }
    if (stopped) stop();
    onProgress({ line: progressLine(null, null), percent: null });
    for (let misses = 0; ; ) {
      await wait(misses ? MISS_MS : POLL_MS);
      let s: CloneState;
      try {
        s = await invoke<CloneState>("clone_poll", { id });
      } catch (e) {
        // The job is forgotten once its end is told: that answer was lost, or the server restarted.
        if (/^No clone /.test(words(e))) throw new Error(`Lost track of the clone. If ${joinPath(parent, src.name)} is there, add it with Open folder.`);
        if (++misses < MISSES) continue;
        throw new Error(`Lost touch while it cloned: ${words(e)} It may still finish there.`);
      }
      // A Cancel sent while the connection was down went nowhere.
      if (misses && stopped) stop();
      misses = 0;
      if (!s.done) onProgress({ line: stopped ? "Stopping…" : progressLine(s.phase, s.percent), percent: s.percent });
      else if (s.path) return s.path;
      else if (stopped) return null;
      else throw new Error(s.error ?? "The clone didn't say where it went.");
    }
  };

  return {
    path: run(),
    cancel: () => {
      if (stopped) return;
      stopped = true;
      if (id) stop();
    },
  };
}
