// Where a thread runs, in the one list across machines (S44): a small tag on
// every row that isn't on this Mac ("pc"), the machine filter beside the
// list's chips, and a line for each machine whose connection is lost, with
// when it went and a Retry. After Orca's host labels (MIT, Copyright (c)
// 2026 Lovecast Inc.): a project on both machines is one project with its
// threads tagged, rather than a tag of its own
// (src/renderer/src/components/sidebar/worktree-list/rows/project-header-host-context.ts),
// and a lost machine's rows stay, from what was last seen
// (docs/site/content/docs/model/worktrees.mdx), in this app's own look.
import { setState, useAppState } from "../nebula/store";
import { HERE, offline, unreachableText } from "../nebula/remote";
import { retryHub } from "../nebula/hubs";
import "./machineTag.css";

/** The machine a thing is on (null: this Mac), and whether it's out of reach. */
export function useMachine(id: string | null | undefined): { machine: string | null; offline: boolean; since: string } {
  const { machineOf, hubs } = useAppState();
  const machine = (id && machineOf[id]) || null;
  return { machine, offline: offline(hubs, machine), since: machine ? unreachableText(machine, hubs[machine]) : "" };
}

/** "pc" on a row whose thread, checkout or project is on another machine;
 *  nothing on this Mac's. `retry` adds the lost connection's line and a
 *  Retry beside it (the Read view's header). */
export function MachineTag({ id, retry, title }: { id: string | null | undefined; retry?: boolean; title?: string }) {
  const { machine, offline: lost, since } = useMachine(id);
  if (!machine) return null;
  const tip = lost ? `${since}. Its rows stay as they were last seen.` : (title ?? `Runs on ${machine}: replies, the terminal and its files go there.`);
  return (
    <>
      <span className={`machine-tag${lost ? " is-offline" : ""}`} title={tip} aria-label={`On ${machine}`}>
        {machine}
      </span>
      {retry && lost && <Unreachable machine={machine} text={since} />}
    </>
  );
}

function Unreachable({ machine, text }: { machine: string; text: string }) {
  const busy = useAppState().hubs[machine]?.state === "connecting";
  return (
    <span className="hub-lost">
      <span className="hub-lost-text">{text}</span>
      <button
        type="button"
        className="hub-retry"
        disabled={busy}
        onClick={(e) => {
          e.stopPropagation();
          retryHub(machine);
        }}
        aria-label={`Retry ${machine}`}
      >
        {busy ? "Trying…" : "Retry"}
      </button>
    </span>
  );
}

/** One line per machine whose connection is lost, over the project list. */
export function HubNotices() {
  const { hubs } = useAppState();
  const lost = Object.entries(hubs).filter(([, h]) => h.state !== "connected" && h.since);
  if (!lost.length) return null;
  return (
    <div className="hub-notices" role="status">
      {lost.map(([name, h]) => (
        <p key={name} className="hub-notice" title={h.reason ?? undefined}>
          <i className="machine-dot is-asleep" aria-hidden />
          <Unreachable machine={name} text={unreachableText(name, h)} />
        </p>
      ))}
    </div>
  );
}

/** All / This Mac / pc, with the list's chips: only there when another
 *  machine is set up. */
export function MachineChips() {
  const { hubs, machineFilter, prefs } = useAppState();
  const names = Object.keys(hubs);
  if (!names.length) return null;
  const here = prefs.machineName?.trim() || "This Mac";
  const on = machineFilter && (machineFilter === HERE || machineFilter in hubs) ? machineFilter : null;
  const chip = (value: string | null, label: string, title: string, lost = false) => (
    <button
      key={value ?? "all"}
      className={`tag-chip list-chip machine-chip${on === value ? " is-on" : ""}${lost ? " is-offline" : ""}`}
      aria-pressed={on === value}
      onClick={() => setMachineFilter(value)}
      title={title}
    >
      {label}
    </button>
  );
  return (
    <div className="list-chips machine-chips" role="group" aria-label="Machine">
      {chip(null, "All", "Every machine's projects and threads")}
      {chip(HERE, here, `Only ${here}'s own projects and threads`)}
      {names.map((n) => chip(n, n, offline(hubs, n) ? unreachableText(n, hubs[n]) : `Only what runs on ${n}`, offline(hubs, n)))}
    </div>
  );
}

/** Filter the list to one machine (HERE: this Mac), or null for all. */
export function setMachineFilter(value: string | null) {
  setState({ machineFilter: value });
}
