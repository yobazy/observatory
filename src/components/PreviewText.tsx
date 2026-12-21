// A previewed file's text: read once per revision, and shown at the line a
// link pointed at (a reply's `src/a.ts:12`).
import { useEffect, useMemo, useRef, useState } from "react";
import { readText } from "../nebula/preview";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function useText(path: string, rev: number, machine?: string): { text: string | null; error: string | null } {
  const [got, setGot] = useState<{ text: string | null; error: string | null }>({ text: null, error: null });
  useEffect(() => {
    let live = true;
    readText(path, machine)
      .then((text) => live && setGot({ text, error: null }))
      .catch((e) => live && setGot({ text: null, error: errText(e) }));
    return () => {
      live = false;
    };
  }, [path, rev, machine]);
  return got;
}

/** `text` around its line `n` (from 1): what's before it, the line, and
 *  what's after. Null past the end. */
function aroundLine(text: string, n: number): [string, string, string] | null {
  let start = 0;
  for (let i = 1; i < n; i++) {
    const next = text.indexOf("\n", start);
    if (next < 0) return null;
    start = next + 1;
  }
  const end = text.indexOf("\n", start);
  const stop = end < 0 ? text.length : end;
  return [text.slice(0, start), text.slice(start, stop), text.slice(stop)];
}

/** A text file, plain; a line asked for is lit and scrolled to the middle. */
export function TextView({ path, machine, rev, goto }: { path: string; machine?: string; rev: number; goto?: { line: number; key: number } }) {
  const { text, error } = useText(path, rev, machine);
  const lit = useRef<HTMLElement>(null);
  const parts = useMemo(() => (text !== null && goto ? aroundLine(text, goto.line) : null), [text, goto?.line]);
  useEffect(() => {
    lit.current?.scrollIntoView({ block: "center" });
  }, [parts, goto?.key]);
  if (error) return <p className="fpv-empty">{error}</p>;
  if (!parts) return <pre className="fpv-text">{text ?? "Reading…"}</pre>;
  return (
    <pre className="fpv-text">
      {parts[0]}
      <mark ref={lit} className="fpv-line" aria-label={`Line ${goto!.line}`}>
        {parts[1] || " "}
      </mark>
      {parts[2]}
    </pre>
  );
}
