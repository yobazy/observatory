// The diff library and what it needs, loaded with the first diff that's
// about to open (diffWarm.ts) so it stays out of the first paint: the
// colour theme (Observatory's own syntax colours, as CSS variables the
// card sets), the grammars each file needs, and two workers for big diffs.
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// src/renderer/src/components/native-chat/tools/diffs/native-chat-diff-worker-pool.ts,
// src/renderer/src/components/native-chat/tools/diffs/native-chat-edit-file-diff.ts
import { useEffect } from "react";
import {
  createCSSVariablesTheme,
  getFiletypeFromFileName,
  preloadHighlighter,
  processFile,
  registerCustomTheme,
  type ChangeTypes,
  type FileDiffMetadata,
  type SupportedLanguages,
} from "@pierre/diffs";
import { WorkerPoolManager } from "@pierre/diffs/worker";
import DiffsWorker from "@pierre/diffs/worker/worker.js?worker";
import { diffPatch, type ChangeKind, type StepDiff } from "../../nebula/readerDiff";
import { bundledLanguages } from "./diffLangs";

/** The grammar `path` is coloured with: plain text for a language the app
 *  doesn't ship (diffLangs.ts), so asking for it can't fail. */
function langOf(path: string): SupportedLanguages {
  const lang = getFiletypeFromFileName(path);
  return lang in bundledLanguages ? lang : "text";
}

const THEME = "observatory";

/** What the card and the pool draw with. */
export const RENDER = {
  theme: THEME,
  // The JavaScript regex engine: no WebAssembly to fetch or allow.
  preferredHighlighter: "shiki-js",
  // Longer changed-line pairs get no word marks: past this, working out
  // which words changed costs more than it tells.
  maxLineDiffLength: 300,
} as const;

// One theme for dark and light: each colour is a CSS variable the card sets
// from the app's tokens (styles.css, .rd-dbody), so it follows the mode.
registerCustomTheme(
  THEME,
  () => Promise.resolve(createCSSVariablesTheme({ name: THEME, variablePrefix: "--code-", fontStyle: true })),
  "diffs",
);

const KINDS: Record<ChangeKind, ChangeTypes> = { added: "new", deleted: "deleted", edited: "change", renamed: "rename-changed" };

export interface Drawn {
  diff: FileDiffMetadata;
  /** The rows sit where they landed in the file, so numbers can show. */
  numbered: boolean;
}

const drawn = new WeakMap<StepDiff, Map<string, Drawn | null>>();
let nextKey = 0;

/** A step's rows as the library's file model, kept per diff and file so a
 *  redraw reuses its colouring; null for one with no rows. */
export function fileDiffOf(d: StepDiff, path: string): Drawn | null {
  let byPath = drawn.get(d);
  if (!byPath) drawn.set(d, (byPath = new Map()));
  if (byPath.has(path)) return byPath.get(path)!;
  const patch = diffPatch(d);
  // Rows in the order the edit gave them, as Copy diff does.
  const parsed = patch && processFile(patch.text, { cacheKey: `rd-diff:${nextKey++}`, disableLineMatching: true });
  const out =
    parsed && patch
      ? { diff: { ...parsed, name: path, prevName: d.from ?? undefined, type: KINDS[d.kind], lang: langOf(path) }, numbered: patch.numbered }
      : null;
  byPath.set(path, out);
  return out;
}

interface Pool {
  pool: WorkerPoolManager;
  users: number;
  idle?: ReturnType<typeof setTimeout>;
}
let shared: Pool | undefined;

/** Closed cards keep the workers 30 s, so opening another soon doesn't
 *  start them again. */
function letGo(p: Pool) {
  p.idle = setTimeout(() => {
    p.pool.terminate();
    if (shared === p) shared = undefined;
  }, 30_000);
}

function sharedPool(): Pool {
  if (!shared) {
    shared = {
      pool: new WorkerPoolManager({ workerFactory: () => new DiffsWorker(), poolSize: 2 }, RENDER),
      users: 0,
    };
    // A card that never mounts mustn't keep it.
    letGo(shared);
  }
  return shared;
}

/** Below ~4,000 characters a worker's round trip costs more than colouring
 *  in place; plain text needs no colouring at all. */
const offThread = (d: FileDiffMetadata) => d.additionCharacterCount + d.deletionCharacterCount > 4_000 && d.lang !== "text";

/** The pool a big diff's card colours in, held while the card is open. */
export function useDiffPool(d: FileDiffMetadata | undefined): WorkerPoolManager | undefined {
  const p = d && offThread(d) ? sharedPool() : undefined;
  useEffect(() => {
    // Ended between render and mount: this card colours in place instead.
    if (!p || shared !== p) return;
    clearTimeout(p.idle);
    p.users++;
    return () => {
      if (--p.users === 0) letGo(p);
    };
  }, [p]);
  return p?.pool;
}

const warmed = new Map<string, Promise<void>>();

/** Load the highlighter, the theme and `path`'s grammar, once a language. */
export function warm(path: string): Promise<void> {
  const lang = langOf(path);
  let p = warmed.get(lang);
  if (!p) {
    p = preloadHighlighter({ themes: [THEME], langs: [lang], preferredHighlighter: RENDER.preferredHighlighter });
    // A failure is tried again on the next open.
    p.catch(() => warmed.delete(lang));
    warmed.set(lang, p);
  }
  return p;
}
