// leadShared.ts wired to the app: a lead's tasks, nudges and log as this copy
// has them, made one with what every other copy has, on the lead's machine.
// It goes there through the same commands as the lead's record, under a name
// of its own, so a serve from before it keeps it too. What limits a lead is
// noted there before it's done; if it can't be, it isn't done.
import { invoke } from "@tauri-apps/api/core";
import { isPreview } from "./client";
import { leadActs, updateLeadActs, type LeadTask } from "./leadActions";
import { adoptDid, deskRecord, rulesTold } from "./leadDeskStore";
import { EMPTY_SHARED, merge, parseShared, sameShared, type Later, type Shared } from "./leadShared";
import { getState } from "./store";

/** This copy of the app, over its restarts: whose Dispatch a task waits in. */
export const HOST = hostId();
function hostId(): string {
  const KEY = "observatory.leadHost";
  const fresh = crypto.randomUUID();
  try {
    const id = localStorage.getItem(KEY) ?? fresh;
    localStorage.setItem(KEY, id);
    return id;
  } catch {
    return fresh;
  }
}

// Tasks from before copies shared them that are still to start: this one's.
if (leadActs().tasks.some((t) => !t.told && t.host === undefined)) updateLeadActs((x) => ({ tasks: x.tasks.map((t) => (t.told || t.host !== undefined ? t : { ...t, host: HOST })) }));

/** Lines for later are kept only there. */
const last = new Map<string, Shared>();
export const laterOf = (leadId: string): Later[] => last.get(leadId)?.later ?? [];

const projectOf = (leadId: string) => getState().worktrees[getState().agents[leadId]?.worktree_id ?? ""]?.project_id;

/** What this copy has of a lead's. Its tasks are the project's, so one
 *  restarted keeps its cap. */
function here(leadId: string): Shared {
  const { tasks, nudges, history } = leadActs();
  const project = projectOf(leadId);
  const desk = deskRecord(leadId);
  return {
    ...EMPTY_SHARED,
    tasks: tasks.filter((t) => t.leadId === leadId || t.projectId === project),
    nudges: nudges.filter((n) => n.leadId === leadId),
    did: desk.did,
    history: history.filter((o) => o.leadId === leadId),
    later: laterOf(leadId),
    rules: desk.told ? [leadId] : [],
  };
}

function adopt(leadId: string, got: Shared) {
  // Something may have been done here while it was written.
  const s = merge(here(leadId), got, Date.now());
  last.set(leadId, s);
  const mine = here(leadId);
  if (sameShared(mine, s)) return;
  const tasks = new Set(s.tasks.map((t) => t.taskId));
  updateLeadActs(
    (x) => ({
      tasks: [...x.tasks.filter((t) => !tasks.has(t.taskId)), ...s.tasks],
      nudges: [...x.nudges.filter((n) => n.leadId !== leadId), ...s.nudges],
      history: [...x.history.filter((o) => o.leadId !== leadId), ...s.history],
    }),
    { asIs: true },
  );
  adoptDid(leadId, s.did);
  if (s.rules.includes(leadId) && !deskRecord(leadId).told) rulesTold(leadId);
}

/** The preview has no disk. */
const made = new Map<string, { rev: number; record: unknown }>();
async function read(leadId: string): Promise<{ rev: number; now: number; record: unknown }> {
  if (isPreview()) return { rev: 0, record: null, now: Date.now(), ...made.get(leadId) };
  if (!getState().agents[leadId]) throw new Error("that lead isn't listed");
  return invoke("lead_record_read", { lead: `${leadId}-acts` });
}
async function write(leadId: string, rev: number, record: Shared): Promise<boolean> {
  if (isPreview()) return !!made.set(leadId, { rev: rev + 1, record });
  return invoke("lead_record_write", { lead: `${leadId}-acts`, rev, record });
}

/** Make this copy's word on a lead and the others' one, there and here. `f`
 *  changes what they come to, and again if another copy wrote meanwhile; null
 *  from it leaves things be, and resolves false. Throws when it can't be told
 *  whether it's there. */
export async function syncActs(leadId: string, f: (s: Shared) => Shared | null = (s) => s): Promise<boolean> {
  for (let tries = 0; tries < 10; tries++) {
    const { rev, now, record } = await read(leadId);
    const was = parseShared(record);
    const all = merge(was, here(leadId), now);
    const next = f(all);
    if (!next) {
      adopt(leadId, all);
      return false;
    }
    if (sameShared(was, next) || (await write(leadId, rev, next))) {
      adopt(leadId, next);
      return true;
    }
  }
  throw new Error("what the lead did keeps changing");
}

/** Change a task as this copy knows it, and tell the others soon. */
export function patchTask(taskId: string, p: Partial<LeadTask>) {
  updateLeadActs((x) => ({ tasks: x.tasks.map((t) => (t.taskId === taskId ? { ...t, ...p } : t)) }));
}

export const addLater = (leadId: string, l: Later) => syncActs(leadId, (s) => (s.later.some((x) => x.id === l.id) ? s : { ...s, later: [...s.later, l] }));
