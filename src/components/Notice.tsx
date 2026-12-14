// The notices along the window's foot: each rises from the edge, the ones
// it replaced step back behind it (smaller and higher, up to three), the
// pointer resting on them holds them, and they sink away when they go.
// The store has the one notice that counts; toasts.ts keeps the stack.
// Screen readers hear it from one hidden status line that's always there,
// not from the toasts, which come and go.
import { useEffect, useLayoutEffect, useState, type CSSProperties } from "react";
import { clearNotice, holdNotice, useAppState } from "../nebula/store";
import { stackNotice, type Toast } from "../nebula/toasts";
import { T } from "../nebula/motion";

export function Notice() {
  const { notice, noticeAction } = useAppState();
  const [stack, setStack] = useState<Toast[]>([]);
  // Before paint, so a new notice never misses its first frame.
  useLayoutEffect(() => setStack((s) => stackNotice(s, notice, noticeAction)), [notice, noticeAction]);
  // A leaving one is dropped once its exit has played.
  useEffect(() => {
    const going = stack.filter((t) => t.leaving).map((t) => t.id);
    if (!going.length) return;
    const t = window.setTimeout(() => setStack((s) => s.filter((x) => !going.includes(x.id))), T.exit + 40);
    return () => window.clearTimeout(t);
  }, [stack]);
  const standing = stack.filter((t) => !t.leaving);
  return (
    <>
      <div className="sr-only" role="status">
        {notice ?? ""}
      </div>
      <div className="notices" onPointerEnter={() => holdNotice(true)} onPointerLeave={() => holdNotice(false)}>
        {stack.map((t) => {
          const depth = t.leaving ? 0 : standing.length - 1 - standing.indexOf(t);
          const front = !t.leaving && depth === 0;
          return (
            <div
              key={t.id}
              className="notice"
              data-state={t.leaving ? "closing" : "open"}
              style={{ "--depth": depth } as CSSProperties}
              inert={!front || undefined}
            >
              <span aria-hidden>{t.text}</span>
              {t.action && (
                <button
                  className="link-btn notice-action"
                  onClick={() => {
                    t.action!.run();
                    clearNotice();
                  }}
                >
                  {t.action.label}
                </button>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}
