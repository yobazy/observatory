// One machine on the Activity page: how full it is, one bar of what fills it
// (its threads, what else runs in its projects, its other apps), and the same
// as a list, heaviest first. The bar and the list name each other: resting on
// one lights the other. What takes next to nothing folds into a line.
import { useMemo, useRef, useState } from "react";
import { bytes, useActivity, type Activity, type Proc } from "../nebula/activity";
import { capacity, loadRows, loud, segments, shareText, type Kind, type LoadRow, type Sort } from "../nebula/activityLoad";
import { held, settle, type Margin, type Ordering } from "../nebula/calm";
import { useLoads, type Machine } from "../nebula/machineLoadWatch";
import { offline, unreachableText } from "../nebula/remote";
import { useAppState } from "../nebula/store";
import { ActivityRow } from "./ActivityRow";
import { METER_LABEL, metersOf } from "./MachineMeters";
import { useFlip } from "./useFlip";

/** What it takes to move a row up: CPU in points of one core, memory in bytes. */
const MARGIN: Record<Sort, Margin> = { cpu: { rel: 0.2, abs: 3 }, memory: { rel: 0.1, abs: 50 * 1024 ** 2 } };
const EVERY_MS = 4_000;
const KINDS: [Kind, string, string][] = [
  ["session", "Threads", "Threads and terminals, with everything they started"],
  ["project", "Outside threads", "Running in your projects, but not started by a thread there now"],
  ["app", "Other apps", "Everything else on the machine"],
];

export interface Controls {
  /** Can't be acted on now: an action on it is under way, or the last read failed. */
  busy: (p: Proc) => boolean;
  pause: (p: Proc, paused: boolean, tree: boolean) => void;
  /** Ask first. `tree`: the session's name, when it's a whole session. */
  stop: (p: Proc, force: boolean, tree?: string) => void;
}

/** `rows` in an order that only changes when it means something, and which of
 *  them are worth a line, both held while the pointer is on the list. */
function useCalmRows(rows: LoadRow[], sort: Sort, all: number, at: number, looking: boolean) {
  const kept = useRef<{ read: string; order: Ordering; loud: Set<string> }>({ read: "", order: { order: [], ahead: new Map() }, loud: new Set() });
  const read = `${at}:${looking}:${all}`;
  if (kept.current.read !== read) {
    const { order, loud: was } = kept.current;
    const now = loud(rows, sort, all, was);
    kept.current = {
      read,
      order: looking ? held(order, rows.map((r) => r.key)) : settle(order, new Map(rows.map((r) => [r.key, r[sort]])), MARGIN[sort]),
      loud: looking ? new Set([...was, ...now]) : now,
    };
  }
  const { order } = kept.current.order;
  const sorted = [...rows].sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
  return { loud: sorted.filter((r) => kept.current.loud.has(r.key)), quiet: sorted.filter((r) => !kept.current.loud.has(r.key)) };
}

export function ActivityMachine({ machine, name, sort, controls }: { machine: Machine; name: string; sort: Sort; controls: (a: Activity) => Controls }) {
  const state = useAppState();
  const read = useActivity(machine);
  const reading = useLoads([machine], EVERY_MS).get(machine);
  const { worktrees, projects, agents, terminals, machineOf } = state;
  const rows = useMemo(
    () => loadRows({ worktrees, projects, agents, terminals, machineOf }, machine, read.processes ?? [], read.others),
    [worktrees, projects, agents, terminals, machineOf, machine, read.processes, read.others],
  );
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [quietShown, setQuietShown] = useState(false);
  const [looking, setLooking] = useState(false);
  const [hot, setHot] = useState<string | null>(null);
  const list = useRef<HTMLUListElement>(null);
  useFlip(list);

  const lost = offline(state.hubs, machine);
  const meters = lost ? null : metersOf(reading);
  const meter = meters?.find((m) => m.id === sort);
  // Without the machine's own size, the rows are shares of their sum.
  const all = capacity(sort, meters ? reading?.load : null) ?? Math.max(1, rows.reduce((t, r) => t + r[sort], 0));
  const cores = capacity("cpu", meters ? reading?.load : null);
  const calm = useCalmRows(rows, sort, all, read.at, looking);
  const parts = segments(rows, sort, all, meter?.share ?? 1);
  // In use, and by nothing listed: worth a line of its own when it's a lot.
  const rest = meter ? (parts.find((p) => p.key === "rest")?.share ?? 0) : 0;
  const restName = read.others ? "Everything else" : "Outside your projects";
  const hidden = new Set(calm.quiet.map((r) => r.key));
  const nameOf = new Map(rows.map((r) => [r.key, r.name]));
  const toggle = (key: string) =>
    setOpen((o) => {
      const next = new Set(o);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  const row = (r: LoadRow) => (
    <ActivityRow key={r.key} row={r} machine={machine} sort={sort} all={all} cores={cores} open={open.has(r.key)} hot={hot === r.key} toggle={() => toggle(r.key)} onHot={setHot} controls={controls(read)} />
  );

  return (
    <section className={`lo-machine${lost ? " is-lost" : ""}`} aria-label={name}>
      <header className="lo-head">
        <h2>{name}</h2>
        {meters?.map((m) => (
          <span key={m.id} className={`lo-stat is-${m.level}${m.id === sort ? " is-on" : ""}`} title={m.detail}>
            {METER_LABEL[m.id]} <b>{m.value}</b>
          </span>
        ))}
      </header>
      {lost ? (
        <p className="lo-quiet">{unreachableText(name, machine ? state.hubs[machine] : undefined)}</p>
      ) : (
        <>
          {!!read.processes && (
            <>
              <div className={`lo-bar${hot ? " has-hot" : ""}`} aria-hidden onMouseLeave={() => setHot(null)}>
                {parts.map((p) => (
                  <span
                    key={p.key}
                    className={`lo-part is-${p.kind}${hot === p.key ? " is-hot" : ""}`}
                    style={{ flexBasis: `${p.share * 100}%` }}
                    title={`${nameOf.get(p.key) ?? restName}: ${shareText(p.share)}`}
                    onMouseEnter={() => setHot(hidden.has(p.key) ? null : p.key)}
                  />
                ))}
              </div>
              <div className="lo-legend">
                {KINDS.map(([kind, label, title]) => (
                  <span key={kind} title={title}>
                    <i className={`lo-dot is-${kind}`} aria-hidden />
                    {label} <b>{shareText(parts.reduce((t, p) => t + (p.kind === kind ? p.share : 0), 0))}</b>
                  </span>
                ))}
                {meter && <span className="lo-of">{meter.detail}</span>}
              </div>
            </>
          )}
          {meters?.map((m) => m.note && <p key={m.id} className="lo-note">{m.note}</p>)}
          {read.error && <p className="lo-quiet" role="alert">Couldn't read what's running on {name}: {read.error}</p>}
          {read.missingMetrics && <p className="lo-quiet" role="status">nebula didn't say which process is whose, so threads show under their projects.</p>}
          {!read.processes && !read.error && <p className="lo-quiet">Reading what's running…</p>}
          {rows.length > 0 && (
            <div onMouseEnter={() => setLooking(true)} onMouseLeave={() => (setLooking(false), setHot(null))}>
              <div className="lo-row lo-cols" aria-hidden>
                <span />
                <span />
                <span />
                <span className={sort === "cpu" ? "is-on" : ""}>CPU</span>
                <span className={sort === "memory" ? "is-on" : ""}>Memory</span>
              </div>
              <ul className="lo-list" ref={list}>
                {calm.loud.map(row)}
                {rest >= 0.05 && (
                  <li className={`lo-item${hot === "rest" ? " is-hot" : ""}`} onMouseEnter={() => setHot("rest")}>
                    <div className="lo-row">
                      <span />
                      <div className="lo-what">
                        <i className="lo-dot is-app" aria-hidden />
                        <span className="lo-name" title="In use on the machine, less what's listed: small and short-lived processes, and the system itself">{restName}</span>
                      </div>
                      <div className="lo-mid">
                        <span className="lo-meter" aria-hidden><span className="is-app" style={{ transform: `scaleX(${rest})` }} /></span>
                      </div>
                      {sort === "memory" && <span />}
                      <span className="lo-num is-on">{sort === "cpu" ? shareText(rest) : bytes(rest * all)}</span>
                    </div>
                  </li>
                )}
                {quietShown && calm.quiet.map(row)}
              </ul>
              {calm.quiet.length > 0 && (
                <button className="link-btn lo-more" aria-expanded={quietShown} onClick={() => setQuietShown((q) => !q)}>
                  {quietShown ? "Hide the quiet ones" : `${calm.quiet.length} more using little`}
                </button>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
