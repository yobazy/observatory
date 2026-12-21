// Files a reply or a step names, as links: which text is a path, and the
// line it points at. Whether the file is there is asked of the app
// (termpaths.resolve); only one that is becomes a link. Kept free of the app
// so its tests run under plain Node.
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// src/renderer/src/components/native-chat/links/actions/native-chat-file-link.ts,
// src/renderer/src/components/native-chat/markdown/native-chat-markdown-file-destinations.ts
import { pathInCode } from "./pathtext.ts";

export interface FileTarget {
  path: string;
  line?: number;
  col?: number;
}

/** "#L10", "#L10C5", "#L10-L20": GitHub's way of saying a line. */
const HASH_LINE = /^#L(\d+)(?:C(\d+))?(?:-L?\d+(?:C\d+)?)?$/i;
/** ":12" or ":12:5" after a path. */
const COLON_LINE = /:(\d+)(?::(\d+))?$/;

const num = (s: string | undefined) => (s && Number(s) > 0 ? Number(s) : undefined);

function withLine(path: string, hash: string): FileTarget {
  const out: FileTarget = { path };
  let m = HASH_LINE.exec(hash);
  if (!m) {
    m = COLON_LINE.exec(path);
    if (m) out.path = path.slice(0, m.index);
  }
  const line = num(m?.[1]);
  const col = line ? num(m?.[2]) : undefined;
  if (line) out.line = line;
  if (col) out.col = col;
  return out;
}

// Codex uses sandbox:/absolute/path for files on the thread's host.
// Never turn an authority (//host) into a browser navigation.
const SANDBOX = /^sandbox:(?=\/(?![\/\\]))/i;

/** The file `text` names, as written in a code span or a step's target:
 *  `a/b.ts`, `a/b.ts:12`, `a/b.ts:12:5`, `a/b.ts#L10C5`, `~/x.md`, `/abs/x`.
 *  Null for anything else: prose, a URL, a bare name that isn't worth it
 *  ("v1.2"). */
export function fileTarget(text: string): FileTarget | null {
  const t = text.trim();
  if (SANDBOX.test(t)) return fileHref(t);
  if (/^file:\/\//i.test(t)) return fileUrl(t);
  const hashAt = t.indexOf("#");
  const bare = hashAt > 0 ? t.slice(0, hashAt) : t;
  const hash = hashAt > 0 ? t.slice(hashAt) : "";
  if (hash && !HASH_LINE.test(hash)) return null;
  const got = withLine(bare, hash);
  return pathInCode(got.path) === got.path ? got : null;
}

/** The file a Markdown link's address names: `src/a.ts#L12`, `./a.ts:3`,
 *  `/abs/a.ts`, `file:///abs/a.ts`. A web, mail or in-page link isn't one. A
 *  written link says it's a link, so any relative path with a folder or an
 *  extension counts. */
export function fileHref(href: string): FileTarget | null {
  const t = href.trim().replace(SANDBOX, "");
  if (/^file:\/\//i.test(t)) return fileUrl(t);
  // A scheme, unless what follows the colon is only a line: "a.ts:12".
  if (!t || t.startsWith("#") || (/^[a-z][a-z0-9+.-]*:/i.test(t) && !BARE_LINE.test(t))) return null;
  const hashAt = t.indexOf("#");
  let bare = hashAt > 0 ? t.slice(0, hashAt) : t;
  try {
    bare = decodeURIComponent(bare);
  } catch {
    return null;
  }
  const got = withLine(bare, hashAt > 0 ? t.slice(hashAt) : "");
  return /\/|\.[A-Za-z][A-Za-z0-9]{0,7}$/.test(got.path) ? got : null;
}

/** A bare name with a line after it, "Reader.tsx:40:2": no folder, so its
 *  colon reads as a scheme's. */
const BARE_LINE = /^[^/:#]+:\d+(?::\d+)?(?:#.*)?$/;

/** A file link's address in a form the reply's sanitizer keeps. It drops an
 *  address whose scheme it doesn't know, which `file:` is and `a.ts:12`
 *  looks like: a `file:` URL becomes its path (with `#L12` for its line), a
 *  bare name with a line gets `./` before it, and a sandbox link keeps its
 *  absolute path. */
export function keptFileHref(href: string): string {
  const t = href.trim().replace(SANDBOX, "");
  if (/^file:\/\//i.test(t)) {
    const f = fileUrl(t);
    if (!f) return href;
    const line = f.line ? `#L${f.line}${f.col ? `C${f.col}` : ""}` : "";
    return f.path.split("/").map(encodeURIComponent).join("/") + line;
  }
  return BARE_LINE.test(t) && fileHref(t) ? `./${t}` : t;
}

function fileUrl(t: string): FileTarget | null {
  try {
    const url = new globalThis.URL(t);
    const path = decodeURIComponent(url.pathname);
    if (!path.startsWith("/")) return null;
    return withLine(path, url.hash);
  } catch {
    return null;
  }
}

/** `ask` run once for every call made in the same tick: each call says what
 *  it wants (keys, once each across the tick), and gets back the answers to
 *  its own. The Read view checks every path on screen in one call to the
 *  app per render pass this way, however many replies and steps ask. */
export function batched<K, V>(
  ask: (keys: K[]) => Promise<V[]>,
  later: (run: () => void) => void = (run) => void setTimeout(run, 0),
): (keys: K[]) => Promise<V[]> {
  let waiting: { keys: K[]; done: (got: Map<K, V>) => void; fail: (e: unknown) => void }[] = [];
  const flush = async () => {
    const calls = waiting;
    waiting = [];
    const keys = [...new Set(calls.flatMap((c) => c.keys))];
    try {
      const answers = await ask(keys);
      const got = new Map(keys.map((k, i) => [k, answers[i]]));
      calls.forEach((c) => c.done(got));
    } catch (e) {
      calls.forEach((c) => c.fail(e));
    }
  };
  return (keys) =>
    new Promise<V[]>((resolve, reject) => {
      if (!waiting.length) later(() => void flush());
      waiting.push({ keys, done: (got) => resolve(keys.map((k) => got.get(k)!)), fail: reject });
    });
}
