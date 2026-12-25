import { useMemo, useRef, useState } from "react";
import { ActivityMachine, type Controls } from "./ActivityMachine";
import { useLoadMachines } from "./MachineMeters";
import { useOverlayKeys } from "./Overlay";
import { ConfirmDialog, type ConfirmDialogSpec } from "./Dialogs";
import { flash, setState, useAppState } from "../nebula/store";
import { busy, bytes, controlProcess, percent, projectLoad, refreshEverywhere, useActivity, type Activity } from "../nebula/activity";
import type { Sort } from "../nebula/activityLoad";
import type { Machine } from "../nebula/machineLoadWatch";
import "./activityPage.css";

/** What's using each machine, side by side: every machine's own card, with
 *  its threads, projects and apps by what they take of it (ActivityMachine),
 *  and a way to pause or stop what's yours. Read every few seconds, so the
 *  numbers are current and the order only changes when a row is clearly
 *  ahead. */
export function ActivityView() {
  const machines = useLoadMachines();
  const [sort, setSort] = useState<Sort>("cpu");
  const [dialog, setDialog] = useState<ConfirmDialogSpec | null>(null);
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const head = useRef<HTMLDivElement>(null);
  useOverlayKeys(head);

  const wait = (key: string, on: boolean) =>
    setPending((was) => {
      const next = new Set(was);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  const controlsOn = (machine: Machine, name: string) => (read: Activity): Controls => ({
    busy: (p) => !!read.error || pending.has(`${name}:${p.pid}`),
    pause: (p, paused, tree) => {
      wait(`${name}:${p.pid}`, true);
      void controlProcess(p, paused ? "resume" : "pause", tree, machine)
        .catch((e) => flash(`Couldn't ${paused ? "resume" : "pause"} ${p.name} on ${name}: ${e}`))
        .finally(() => wait(`${name}:${p.pid}`, false));
    },
    stop: (p, force, tree) =>
      setDialog({
        kind: "confirm",
        title: `${force ? "Force quit" : "Stop"} ${tree ?? p.name} on ${name}?`,
        message: tree
          ? `It and everything it started are asked to quit (PID ${p.pid}). Unsaved work may be lost.`
          : force
            ? `It ends at once, without a chance to save anything. ${p.command}`
            : `It's asked to quit, the way closing its terminal would. If it doesn't, Force quit ends it. ${p.command}`,
        confirm: force ? "Force quit" : "Stop",
        onConfirm: () => controlProcess(p, force ? "force" : "stop", !!tree, machine),
      }),
  });

  return (
    <section className="usage activity" aria-labelledby="activity-title">
      <header className="usage-head top-band" data-tauri-drag-region>
        <div data-tauri-drag-region>
          <h1 id="activity-title">Activity</h1>
          <p className="usage-sub">What's using {machines.length > 1 ? "each machine" : machines[0].name}</p>
        </div>
        <div className="usage-controls" ref={head}>
          <div className="segmented segmented-sm" role="radiogroup" aria-label="Show">
            {(["cpu", "memory"] as const).map((s) => (
              <button key={s} role="radio" aria-checked={sort === s} className={sort === s ? "is-on" : ""} onClick={() => setSort(s)} title={s === "cpu" ? "By CPU, busiest first" : "By memory, largest first"}>
                {s === "cpu" ? "CPU" : "Memory"}
              </button>
            ))}
          </div>
          <button className="btn btn-sm" onClick={() => void refreshEverywhere()} title="Read what's running now, instead of waiting for the next read">
            Refresh
          </button>
          <button className="btn btn-sm" onClick={() => setState({ view: "sessions" })} title="Back to sessions (Esc)">
            Done
          </button>
        </div>
      </header>
      <div className="usage-body">
        <div className="lo-machines">
          {machines.map(({ machine, name }) => (
            <ActivityMachine key={`${machine ?? ""}:${sort}`} machine={machine} name={name} sort={sort} controls={controlsOn(machine, name)} />
          ))}
        </div>
        <p className="lo-foot">{sort === "cpu" ? "100% is all of a machine's cores." : "Memory shared between processes counts in each of them."}</p>
      </div>
      {dialog && <ConfirmDialog d={dialog} onClose={() => setDialog(null)} />}
    </section>
  );
}

/** A project's processes, as a quiet meter on its sidebar row when it's
 *  using a fair share of the machine. */
export function LoadMeter({ projectId }: { projectId: string }) {
  const state = useAppState();
  const { processes } = useActivity();
  const load = useMemo(() => (processes ? projectLoad(state, processes).get(projectId) : undefined), [processes, state, projectId]);
  if (!load || !busy(load)) return null;
  const level = load.cpu >= 80 || load.memory >= 1.5 * 1024 ** 3 ? 3 : load.cpu >= 30 || load.memory >= 1024 ** 3 ? 2 : 1;
  const text = `${load.count} ${load.count === 1 ? "process" : "processes"} · ${percent(load.cpu)} CPU · ${bytes(load.memory)}`;
  return (
    <span
      className={`load-meter is-${level}`}
      title={`What's running in this project: ${text}. Activity (⌥⌘U) shows each process.`}
      aria-label={text}
    >
      {[1, 2, 3].map((n) => (
        <span key={n} className={n <= level ? "is-on" : undefined} />
      ))}
    </span>
  );
}

export function ActivityGlyph() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden>
      <path d="M1.5 8.5h3l1.8-4.5 3.2 8.5 1.9-4h3.1" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
