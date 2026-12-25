// What the lead did, at the foot of its desk (S149), a row per piece of work
// (leadLogGroups.ts): a branch that was started, merged and cleaned up reads
// as one row, and opens to its steps. Over it, what all of it comes to since
// you last wrote, so the fold needn't be opened to know.
import { useMemo, useState } from "react";
import type { LogRow } from "../nebula/leadLog";
import { logGroups, tally } from "../nebula/leadLogGroups";
import { relativeTime } from "../nebula/status";
import { useAppState } from "../nebula/store";
import { openThread } from "./ChatLines";
import { Group } from "./Group";

export function DeskLog({ id, log, lines, main, since }: { id: string; log: LogRow[]; lines: string[]; main?: string; since: number | null }) {
  const { agents } = useAppState();
  const items = useMemo(() => logGroups(log, lines, { main, name: (a) => agents[a]?.name }), [log, lines, main, agents]);
  const sum = useMemo(() => tally(log, since ?? 0), [log, since]);
  const [open, setOpen] = useState<string | null>(null);
  if (!log.length) return null;
  const alive = (thread: string | undefined) => (thread && agents[thread] && !agents[thread].archived ? thread : null);
  const row = (r: LogRow, inside = false) => {
    const thread = alive(r.thread);
    const body = (
      <>
        <span className="desk-log-at">{relativeTime(r.at)}</span>
        <span>
          {r.text}
          {r.by && <span className="desk-log-by"> · {r.by}</span>}
        </span>
      </>
    );
    const cls = `desk-log-row is-${r.kind}${inside ? " is-step" : ""}`;
    return thread ? (
      <button key={r.key} type="button" className={cls} onClick={() => openThread(thread)} title="Open its thread">
        {body}
      </button>
    ) : (
      <div key={r.key} className={cls}>
        {body}
      </div>
    );
  };
  return (
    <>
      {sum && (
        <p className="desk-tally" data-lane="tally">
          {since ? "Since you last wrote" : "So far"}: {sum}
        </p>
      )}
      <Group id={`desk.${id}.log`} title="What the lead did" items={items} limit={8} folded className="desk-lane desk-log">
        {(shown) =>
          shown.map((it) => {
            if ("row" in it) return row(it.row);
            const g = it.group;
            const shows = open === g.key;
            return (
              <div key={it.key} className="desk-log-work">
                <button type="button" className={`desk-log-row is-work${g.bad ? " is-bad" : ""}`} aria-expanded={shows} onClick={() => setOpen(shows ? null : g.key)} title={shows ? "Hide its steps" : `Show its ${g.rows.length} steps`}>
                  <span className="desk-log-at">{relativeTime(g.at)}</span>
                  <span>
                    <b>{g.title}</b> {g.steps}
                    <span className="desk-log-more" aria-hidden>
                      {shows ? " ▾" : " ▸"}
                    </span>
                  </span>
                </button>
                {shows && g.rows.map((r) => row(r, true))}
              </div>
            );
          })
        }
      </Group>
    </>
  );
}
