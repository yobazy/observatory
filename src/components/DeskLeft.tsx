// What's stalled and what's left over on a lead's desk (deskLeft.ts): each
// with what's in it and the one thing to do about it beside it. Nothing here
// removes anything without asking, and git has the last word.
import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { defaultKind } from "../nebula/actions";
import { readSettings } from "../nebula/client";
import { isDetached, worktreeName } from "../nebula/branches";
import { askAbout, CARRY_ON, pickUpTask, type Does, type LeftRow } from "../nebula/deskLeft";
import { removeLeft } from "../nebula/deskRemove";
import { allCards } from "../nebula/cards";
import { levelOf } from "../nebula/leadLevel";
import { sayToLead } from "../nebula/leadDeskActions";
import { enqueue } from "../nebula/queue";
import { relativeTime } from "../nebula/status";
import { flash, setState, useAppState } from "../nebula/store";
import type { Agent } from "../nebula/types";
import { ConfirmDialog, type ConfirmDialogSpec } from "./Dialogs";
import { Group } from "./Group";
import { newTaskIn } from "./Marks";
import { AgentIcon } from "./AgentIcon";
import { selectAgent } from "./selectAgent";
import { AgentDot } from "./StatusDot";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

const DO: Record<Does, { label: string; hint: string }> = {
  "carry on": { label: "Pick it up", hint: "Tells the thread it was cut off, so it carries on" },
  start: { label: "Start a thread", hint: "Opens New task on this worktree, with the task begun" },
  ask: { label: "Ask the lead", hint: "The lead finds out whether its work landed, and says what it would do" },
  remove: { label: "Remove…", hint: "Asks first. Nothing in it would be lost." },
};

function Row({ row, lead, confirm }: { row: LeftRow; lead: Agent; confirm: (d: ConfirmDialogSpec) => void }) {
  const { agents, machineOf, worktrees } = useAppState();
  // Done here, and not yet showing in the app's state.
  const [did, setDid] = useState<string | null>(null);
  const agent = row.agent ? agents[row.agent] : undefined;
  const machine = machineOf[row.worktree] ?? null;
  const act = async (does: Does) => {
    if (does === "remove") {
      confirm({
        kind: "confirm",
        title: `Remove ${row.title}?`,
        message: `${row.why}. This deletes the worktree at ${worktrees[row.worktree]?.path ?? "its folder"} and its sessions. It stays if git finds anything there that would be lost.`,
        confirm: "Remove",
        onConfirm: () => removeLeft(row.worktree),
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
      if (does === "ask") {
        // By the one-word name a lead's REMOVE takes.
        const wt = worktrees[row.worktree];
        // Its REMOVE reaches its own project's worktrees, from level 3 up.
        const project = worktrees[row.worktree]?.project_id;
        const own = project === worktrees[lead.worktree_id]?.project_id;
        const card = project ? allCards()[project]?.lead : undefined;
        await sayToLead(lead, askAbout(wt && isDetached(wt) ? worktreeName(wt) : row.title, row.why, { path: worktrees[row.worktree]?.path ?? "", machine, mayRemove: own && card?.agentId === lead.id && levelOf(card) >= 3 }));
      }
      else if (agent) await enqueue(agent, CARRY_ON, { stay: true });
    } catch (e) {
      setDid(null);
      flash(`Couldn't send it: ${errText(e)}`);
    }
  };
  const open = () => (agent ? selectAgent(agent) : setState({ view: "sessions", selectedProject: worktrees[row.worktree]?.project_id ?? null }));
  const what = row.does && DO[row.does];
  return (
    <div className="desk-left">
      <button type="button" className="desk-row" onClick={open} title={`Open ${row.title}`}>
        {agent ? <AgentDot agent={agent} plate={<AgentIcon agent={agent} size={20} />} /> : <span className="desk-row-gap" aria-hidden />}
        <span className="desk-row-name">{row.title}</span>
        <span className="desk-row-age">{row.at ? relativeTime(row.at) : ""}</span>
        <span className="desk-row-sub">
          {row.why}
          {row.stays && `. Stays: ${row.stays}`}
          {machine && ` · ${machine}`}
        </span>
      </button>
      {what && (
        // Still there once done, so the keyboard keeps its place.
        <button type="button" className={`link-btn desk-left-do${did ? " is-done" : ""}`} aria-disabled={!!did} onClick={() => !did && void act(row.does!)} title={did ? undefined : what.hint} aria-label={`${did ?? what.label.replace("…", "")}: ${row.title}`}>
          {did ?? what.label}
        </button>
      )}
    </div>
  );
}

export function DeskLeft({ projectId, lead, rows, lane }: { projectId: string; lead: Agent; rows: LeftRow[]; lane: LeftRow["lane"] }) {
  const [dialog, setDialog] = useState<ConfirmDialogSpec | null>(null);
  // What asked, to go back to.
  const from = useRef<HTMLElement | null>(null);
  const confirm = (d: ConfirmDialogSpec) => {
    from.current = document.activeElement as HTMLElement | null;
    setDialog(d);
  };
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
        {(shown) => shown.map((r) => <Row key={`${r.key}.${r.at}`} row={r} lead={lead} confirm={confirm} />)}
      </Group>
      {dialog && createPortal(<ConfirmDialog d={dialog} onClose={() => (setDialog(null), from.current?.focus())} />, document.body)}
    </>
  );
}
