// What a lead asked for that can't be done yet (leadShared.ts `later`): an
// ARCHIVE waiting out its thread's rest, which whoever holds the lead sees to,
// and what only the Mac does (a RELEASE, a REPORT to a lead that isn't on this
// machine), which a serve leaves for an app there. Kept with the lead, so
// neither is lost when the one that took the line is closed or restarted.
import { allCards } from "./cards";
import { actionName, reportLine, type LeadAction, type Report } from "./leadActions";
import { isMine } from "./leadBook";
import { archiveNow } from "./leadReportRunner";
import { addLater, HOST, laterOf, syncActs } from "./leadSharedBook";
import { claimLater, laterDone, laterDue, type Later } from "./leadShared";
import { heirOf, projectLead, tellNews } from "./leadTell";
import { LINE_PREFIX } from "./lead";
import { noteDid } from "./leadDeskStore";
import { getState } from "./store";
import { IS_HAND, IS_WEB } from "../web/platform";

/** Leave an action for the Mac app; what the lead hears of it. */
export async function leaveForMac(leadId: string, projectId: string, turn: { n: number; at: number }, action: LeadAction): Promise<string> {
  const id = `${leadId}|${turn.n}@${turn.at}|${actionName(action)}|${action.kind === "report" ? action.text.slice(0, 80) : ""}`;
  await addLater(leadId, { id, kind: "mac", leadId, projectId, action, n: turn.n, at: turn.at, noted: Date.now() });
  const what = action.kind === "release" ? "releases are cut from the Mac" : "that lead isn't on this machine";
  return `${what}, and it goes once Observatory is open there. Don't write it again`;
}

/** Carries out a line left for the Mac, by the rules it'd go by if just
 *  written (leadActRunner.ts). */
interface Run {
  mac: (leadId: string, l: Extract<Later, { kind: "mac" }>, still: () => Promise<boolean>) => Promise<Report[]>;
  /** Why a held ARCHIVE is off, or null. */
  may: (l: Extract<Later, { kind: "archive" }>) => Promise<string | null>;
}

const under = new Set<string>();
export const laterUnderWay = () => under.size;

/** One look: called on each lead runner tick. */
export function followLater(run: Run, now = Date.now()) {
  for (const card of Object.values(allCards())) {
    const leadId = card.lead?.agentId;
    if (!leadId || !getState().agents[leadId] || getState().agents[leadId].archived || !projectLead(leadId)) continue;
    if (isMine(leadId)) for (const from of card.lead?.after ?? []) fromBefore(from, leadId, now);
    const { fresh, cut } = laterDue({ later: laterOf(leadId) }, now);
    for (const l of fresh) {
      // Between the lead's turns: in one, what it's been told since can't be read.
      const mine = getState().agents[leadId].status !== "running" && (l.kind === "archive" ? isMine(leadId) : !IS_HAND && !IS_WEB);
      if (mine) once(l, () => (l.kind === "archive" ? runArchive(l, run) : runMac(l, run.mac)));
    }
    for (const l of cut) if (isMine(leadId)) once(l, () => tellCut(l));
  }
}

function once(l: Later, go: () => Promise<unknown>) {
  if (under.has(l.id)) return;
  under.add(l.id);
  void go()
    .catch(() => {})
    .finally(() => under.delete(l.id));
}

const asked = (l: Later) => (l.kind === "archive" ? `ARCHIVE ${l.agentId}` : actionName(l.action));
/** When each is looked at next, and how often it still is: a line may be left just as it's restarted. */
const looks = new Map<string, { at: number; left: number }>();
/** Claimed only to be told of: never run. */
const UNRUN = "unrun|";
/** What a lead had waiting when it was restarted: the one there now hears of
 *  each, and it's done with. It wasn't its own to ask for, so it isn't run. */
function fromBefore(from: string, leadId: string, now: number) {
  const { at, left } = looks.get(from) ?? { at: 0, left: 10 };
  if (at > now || !left || !getState().agents[from]?.archived) return;
  const again = (n: number) => looks.set(from, { at: Date.now() + 60_000, left: n });
  again(left);
  void (async () => {
    await syncActs(from);
    let open = false;
    for (const l of laterOf(from).filter((x) => !x.by?.done)) {
      const unrun = !!l.by?.copy.startsWith(UNRUN);
      const cut = !unrun && !!l.by && laterDue({ later: [l] }, now).cut.length > 0;
      // Someone is at it: looked at again.
      if (l.by && !cut && !unrun) open = true;
      else if (cut || unrun || (await syncActs(from, (s) => claimLater(s, l.id, UNRUN + HOST, Date.now())))) {
        const said = `${LINE_PREFIX}before you were restarted you asked for ${asked(l)}, which was still waiting. ${cut ? "Observatory quit while carrying it out, and can't tell whether it went through: check" : "It wasn't done"}, and write it again if it still holds`;
        await endFor(from, leadId, l.id, [said]);
        noteDid(leadId, [said]);
      }
    }
    if (!open) again(left - 1);
  })().catch(() => {});
}

async function runArchive(l: Extract<Later, { kind: "archive" }>, run: Run) {
  const stopped = await archiveNow(l, run.may);
  if (!stopped) return;
  const said = `${LINE_PREFIX}didn't ARCHIVE ${l.agentId} once it had rested: ${stopped}`;
  await end(l.leadId, l.id, [said]);
  noteDid(l.leadId, [said]);
}

async function runMac(l: Extract<Later, { kind: "mac" }>, run: Run["mac"]) {
  const { leadId, id } = l;
  if (!(await syncActs(leadId, (s) => claimLater(s, id, HOST, Date.now())))) return;
  // Still this copy's: nobody can have said meanwhile that it's in doubt.
  const still = () => syncActs(leadId, (s) => (s.later.some((x) => x.id === id && x.by?.copy === HOST && !x.by.done) ? s : null)).catch(() => false);
  const reports = await run(leadId, l, still);
  const lines = reports.map(reportLine);
  noteDid(leadId, lines);
  await end(leadId, id, lines);
}

/** Tell the lead, then settle it: stopped in between, it's told in doubt. */
const end = (leadId: string, id: string, lines: string[]) => endFor(leadId, leadId, id, lines);
async function endFor(from: string, leadId: string, id: string, lines: string[]) {
  // Being restarted: left as it is, for the next thread to hear of.
  if (lines.length && getState().agents[leadId]?.archived && !heirOf(leadId)) throw new Error("the lead is stopped");
  if (lines.length && !(await tellNews(leadId, id, lines))) throw new Error("the lead couldn't be told");
  await syncActs(from, (s) => laterDone(s, id, Date.now()));
}

async function tellCut(l: Later) {
  if (l.kind === "archive") return;
  const said = `${LINE_PREFIX}Observatory quit on the Mac while carrying out ${actionName(l.action)}, and can't tell whether it went through, so it won't run it again. Check, and write it again if it still holds`;
  await end(l.leadId, l.id, [said]);
  noteDid(l.leadId, [said]);
}

