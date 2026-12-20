// What's stalled and what's left over on a lead's desk (deskLeft.ts): each
// with what's in it and the one thing to do about it beside it. Nothing here
// removes anything without asking, and git has the last word.
import { useState } from "react";
import { createPortal } from "react-dom";
import { defaultKind } from "../nebula/actions";
import { gitKeeps } from "../nebula/cleanupRunner";
import { readSettings } from "../nebula/client";
import { askAbout, CARRY_ON, pickUpTask, type Does, type LeftRow } from "../nebula/deskLeft";
import { sayToLead } from "../nebula/leadDeskActions";
import { cleanUp } from "../nebula/prs";
import { enqueue } from "../nebula/queue";
import { relativeTime } from "../nebula/status";
import { flash, getState, setState, useAppState } from "../nebula/store";
import type { Agent } from "../nebula/types";
import { ConfirmDialog, type ConfirmDialogSpec } from "./Dialogs";
import { Group } from "./Group";
import { newTaskIn } from "./Marks";
import { ThreadPlate } from "./Plate";
import { selectAgent } from "./selectAgent";
import { AgentDot } from "./StatusDot";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

const DO: Record<Does, { label: string; hint: string }> = {
  "carry on": { label: "Pick it up", hint: "Tells the thread it was cut off, so it carries on" },
  start: { label: "Start a thread", hint: "Opens New task on this worktree, with the task begun" },
  ask: { label: "Ask the lead", hint: "The lead finds out whether its work landed, and says what it would do" },
  remove: { label: "Remove…", hint: "Asks first. Nothing in it would be lost." },
};

/** Remove a worktree main or its PR has everything from, after git's word. */
async function remove(id: string) {
  const s = getState();
  const wt = s.worktrees[id];
  const g = s.git[id];
  const pr = s.prs[id];
  if (!wt || !g || "error" in g) throw new Error("its git state isn't known right now");
  const keeps = async () => {
    const keep = await gitKeeps(wt, { head: g.head, merged: true, anyLocalFiles: (s.prefs.cleanup?.keepWhen ?? "any-local-files") === "any-local-files" });
    const busy = Object.values(getState().agents).some((a) => a.worktree_id === id && !a.archived && ["fresh", "running", "needs_feedback"].includes(a.status));
    return keep ?? (busy ? "a thread is working in it now" : null);
  };
  const keep = await keeps();
  if (keep) throw new Error(`It stays: ${keep}`);
  // Asked again once the project's archive script has run.
  await cleanUp(wt, false, pr?.kind === "found" && pr.pr.state === "merged" && g.baseAhead !== 0, `Removed ${wt.branch}`, { at: g.head ?? undefined, last: keeps });
}

function Row({ row, lead, confirm }: { row: LeftRow; lead: Agent; confirm: (d: ConfirmDialogSpec) => void }) {
  const { agents, machineOf, worktrees } = useAppState();
  // Done here, and not yet showing in the app's state.
  const [did, setDid] = useState<string | null>(null);
  const agent = row.agent ? agents[row.agent] : undefined;
  const act = async (does: Does) => {
    if (does === "remove") {
      confirm({
        kind: "confirm",
        title: `Remove ${row.title}?`,
        message: `${row.why}. This deletes the worktree at ${worktrees[row.worktree]?.path ?? "its folder"} and its sessions. It stays if git finds anything there that would be lost.`,
        confirm: "Remove",
        onConfirm: () => remove(row.worktree),
      });
      return;
    }
    if (does === "start") {
      const kind = defaultKind(await readSettings().catch(() => ({})));
      newTaskIn(row.worktree, { task: pickUpTask(row.why), kind });
      return;
    }
    setDid(does === "ask" ? "Asked" : "Sent");
    try {
      if (does === "ask") await sayToLead(lead, askAbout(row.title, row.why));
      else if (agent) await enqueue(agent, CARRY_ON, { stay: true });
    } catch (e) {
      setDid(null);
      flash(`Couldn't send it: ${errText(e)}`);
    }
  };
  const machine = machineOf[row.worktree];
  const open = () => (agent ? selectAgent(agent) : setState({ view: "sessions", selectedProject: worktrees[row.worktree]?.project_id ?? null }));
  const what = row.does && DO[row.does];
  return (
    <div className="desk-left">
      <button type="button" className="desk-row" onClick={open} title={`Open ${row.title}`}>
        {agent ? <AgentDot agent={agent} plate={<ThreadPlate agent={agent} size={20} />} /> : <span className="desk-row-gap" aria-hidden />}
        <span className="desk-row-name">{row.title}</span>
        <span className="desk-row-age">{row.at ? relativeTime(row.at) : ""}</span>
        <span className="desk-row-sub">
          {row.why}
          {machine && ` · ${machine}`}
        </span>
      </button>
      {did ? (
        <span className="desk-left-did" role="status">
          {did}
        </span>
      ) : (
        what && (
          <button type="button" className="link-btn desk-left-do" onClick={() => void act(row.does!)} title={what.hint} aria-label={`${what.label.replace("…", "")}: ${row.title}`}>
            {what.label}
          </button>
        )
      )}
    </div>
  );
}

export function DeskLeft({ projectId, lead, rows, lane }: { projectId: string; lead: Agent; rows: LeftRow[]; lane: LeftRow["lane"] }) {
  const [dialog, setDialog] = useState<ConfirmDialogSpec | null>(null);
  const mine = rows.filter((r) => r.lane === lane);
  if (!mine.length && !dialog) return null;
  const stalled = lane === "stalled";
  return (
    <>
      <Group
        id={`desk.${projectId}.${lane}`}
        title={stalled ? "Stalled" : "Left over"}
        hint={stalled ? "Cut off mid-work. They won't go on by themselves." : "Worktrees nobody is working in"}
        items={mine}
        limit={stalled ? 6 : 4}
        className={`desk-lane is-${lane}`}
      >
        {(shown) => shown.map((r) => <Row key={`${r.key}.${r.at}`} row={r} lead={lead} confirm={setDialog} />)}
      </Group>
      {dialog && createPortal(<ConfirmDialog d={dialog} onClose={() => setDialog(null)} />, document.body)}
    </>
  );
}
