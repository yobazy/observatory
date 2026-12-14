// Files named in the Read view, as links only when they're there: a click
// opens one in the preview at its line, ⌘-click in the Mac's default app for
// it. Whether each is there is asked of the app in one call per render pass
// (termpaths.resolve), and again when the turn ends.
import { memo, useContext, useEffect, useRef, useState } from "react";
import { resolve } from "../../nebula/termpaths";
import { openFileAt } from "../../nebula/preview";
import { Where } from "./Md";

/** Which of `paths` are files, as absolute paths, checked against the
 *  thread's checkout; asked again when its turn ends. Null for each until
 *  it's known. */
export function useExisting(paths: string[]): (string | null)[] {
  const where = useContext(Where);
  const key = paths.join("\0");
  const [got, setGot] = useState<{ key: string; abs: (string | null)[] } | null>(null);
  const ended = useRef(where.turnEndedAt);
  useEffect(() => {
    if (!key) return;
    let live = true;
    const list = key.split("\0");
    // On a turn's end the cache's word on a missing file may be old.
    const fresh = ended.current !== where.turnEndedAt;
    ended.current = where.turnEndedAt;
    void resolve(list, where.root || null, fresh).then((abs) => live && setGot({ key, abs }));
    return () => {
      live = false;
    };
  }, [key, where.root, where.turnEndedAt]);
  return got?.key === key ? got.abs : paths.map(() => null);
}

/** A step's file, in its row: a link to open it once it's known to be
 *  there, else the path as text. */
export const StepFile = memo(function StepFile({ target, shown, abs }: { target: string; shown: string; abs: string | null }) {
  const where = useContext(Where);
  if (!abs) return <code title={target}>{shown}</code>;
  return (
    <code
      className="rd-path"
      role="link"
      tabIndex={0}
      title={`Open ${shown} (⌘-click: in its app)`}
      onClick={(e) => openFileAt(e, abs, undefined, where.from || null)}
      onKeyDown={(e) => {
        if (e.key === "Enter") openFileAt(e, abs, undefined, where.from || null);
      }}
    >
      {shown}
    </code>
  );
});
