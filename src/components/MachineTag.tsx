// Where a thread runs, in the one list across machines (S44): a small tag on
// every row that isn't on this Mac ("pc"), and a line for each machine whose
// connection is lost, with when it went and a Retry. The machine filter is
// the machine switch under the list (web/machines.tsx). After Orca's host labels (MIT, Copyright (c)
// 2026 Lovecast Inc.): a project on both machines is one project with its
// threads tagged, rather than a tag of its own
// (src/renderer/src/components/sidebar/worktree-list/rows/project-header-host-context.ts),
// and a lost machine's rows stay, from what was last seen
// (docs/site/content/docs/model/worktrees.mdx), in this app's own look. The
// tag's tooltip says when its machine was last checked (S135).
import { useAppState } from "../nebula/store";
import { useRecentPressure } from "../nebula/machineLoadWatch";
import { offline, unreachableText } from "../nebula/remote";
import { retryHub } from "../nebula/hubs";
import { machineList, type Peer } from "../nebula/machines";
import { useHealth, useWatch } from "../web/machineWatch";
import { checkedLine } from "./MachineChecked";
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
  const checked = useChecked(machine);
  if (!machine) return null;
  const said = lost ? `${since}. Its rows stay as they were last seen.` : (title ?? `Runs on ${machine}: replies, the terminal and its files go there.`);
  const tip = checked ? `${said} ${checked}.` : said;
  return (
    <>
      <span className={`machine-tag${lost ? " is-offline" : ""}`} title={tip} aria-label={`On ${machine}`}>
        {machine}
      </span>
      {retry && lost && <Unreachable machine={machine} text={since} />}
    </>
  );
}

/** When `machine` was last looked at, for the tag's tooltip (S135): its
 *  address from Settings › Machines, watched while the tag shows. */
function useChecked(machine: string | null): string {
  const { prefs } = useAppState();
  const peer = machine ? machineList(prefs).find((p) => p.name === machine) : undefined;
  useWatch(peer ? [peer] : NONE);
  const health = useHealth();
  return peer ? checkedLine(health[peer.url]) : "";
}

const NONE: Peer[] = [];

function Unreachable({ machine, text }: { machine: string; text: string }) {
  const pressure = useRecentPressure(machine);
  const busy = useAppState().hubs[machine]?.state === "connecting";
  return (
    <span className="hub-lost">
      <span className="hub-lost-text" title={text}>{pressure && navigator.onLine ? `${machine} was low on memory` : text}</span>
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
