import { useState, type ReactNode } from "react";
import { Fold } from "./Fold";

/** One group of jobs on the Automations page (Running, Scheduled, Not
 *  running): a heading with its count that folds the rows under it. A plain
 *  stand-in for S128's shared Group, which takes its place when it lands. */
export function JobGroup({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  const [open, setOpen] = useState(true);
  return (
    <div className={`job-group${title === "Not running" ? " is-stopped" : ""}`}>
      <h3 className="job-group-head">
        <button className="job-group-btn" aria-expanded={open} onClick={() => setOpen((o) => !o)} title={open ? `Fold ${title}` : `Show ${title}`}>
          <span className="act-chev" aria-hidden>{open ? "▾" : "▸"}</span>
          {title}
          <span className="job-group-count">{count}</span>
        </button>
      </h3>
      <Fold open={open}>{children}</Fold>
    </div>
  );
}
