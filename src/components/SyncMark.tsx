// A project's main-branch sync (S87) on its sidebar row: nothing when it
// works but a line in the row's hover ("main synced 4 min ago"), and a small
// ↓N, with why on hover, when the last sync skipped it.
import { useEffect, useState } from "react";
import { syncLine, syncMark } from "../nebula/mainSync";
import { useSyncOf } from "../nebula/mainSyncRunner";
import "../sync.css";

/** The row's hover line, kept current as the minutes pass. */
export function useSyncLine(repo: string): string | null {
  const s = useSyncOf(repo);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  return syncLine(s, now);
}

export function SyncMark({ repo }: { repo: string }) {
  const mark = syncMark(useSyncOf(repo));
  if (!mark) return null;
  return (
    <span className="sync-mark" title={mark.title} aria-label={mark.title}>
      {mark.text}
    </span>
  );
}
