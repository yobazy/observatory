// A serve's own copy of the lead rules (src/headless/leads.ts), where it
// differs from an app: its project cards and your prefs are what the apps told
// this machine (leadHandNote.ts), it acts for no lead that isn't here, and it
// says every few seconds that it's there, so the apps leave the leads to it.
import { invoke } from "@tauri-apps/api/core";
import { allBatches } from "./batch";
import { allCards, reloadCards, type ProjectCard } from "./cards";
import { leadActs, updateLeadActs } from "./leadActions";
import { isMine, letGo } from "./leadBook";
import { leadsFrom, limitsFrom, prefsFrom, spentFrom, wordsWaiting, type HandNote } from "./leadHand";
import { setHand } from "./leadHandNow";
import { laterUnderWay } from "./leadLater";
import { levelOf } from "./leadLevel";
import { reviewsUnderWay } from "./reviewBook";
import { passingOn } from "./reviewFailedRunner";
import { underWay } from "./leadRunner";
import { tellingNow } from "./leadTell";
import { getState, setState, subscribe } from "./store";
import type { DesktopPrefs } from "./theme";

/** What the serve hands over (lead_hand/). */
export interface HandNotes {
  on: boolean;
  name: string;
  notes: HandNote[];
  /** What the apps hold threads for (autoclean/). */
  holds: { agent: string | null; why: string }[];
}

const REFRESH_MS = 2_000;
const BEAT_MS = 5_000;
let got: HandNotes | null = null;
let own: DesktopPrefs = {};
/** The apps' words on what was spent elsewhere, as last taken in. */
let spentAs = "";
/** Leads it acts for no more: let go of once what's under way for them is done. */
const leaving = new Set<string>();
function leave() {
  for (const id of leaving) void letGo(id).then(() => !isMine(id) && leaving.delete(id));
}

async function refresh() {
  got = await invoke<HandNotes>("lead_hand_notes");
  apply();
}

/** The level as last picked, where an app that has it wrote it beside the lead
 *  and the one that told of this card hadn't heard. */
function atLevel(card: ProjectCard, at: number): ProjectCard {
  const l = leadActs().levels[card.lead!.agentId];
  return l && l.at > at ? { ...card, lead: { ...card.lead!, level: l.level } } : card;
}

const waiting = () => allBatches().flatMap((b) => b.tasks).filter((t) => t.state === "pending" || t.state === "launching");

/** The leads here now, as cards the rules read as an app's own. */
function apply() {
  const s = getState();
  if (!got || !s.loaded) return;
  const told = prefsFrom(got.notes);
  // A thread marked on this machine keeps its level beside those the apps marked.
  // Check before done is on once an app of yours says so: this machine's own file, or an app from before it said, doesn't turn it on.
  const prefs = { ...own, ...told, reviewOn: told.reviewOn === true, ...(told.careLevels ? { careLevels: { ...own.careLevels, ...told.careLevels } } : {}) };
  if (JSON.stringify(prefs) !== JSON.stringify(s.prefs)) setState({ prefs });
  const said = got.notes.map((n) => `${n.client} ${n.spent ? n.at : ""}`).join();
  if (said !== spentAs) {
    spentAs = said;
    setState({ usageElsewhere: spentFrom(got.notes) });
  }
  const leads = got.on ? leadsFrom(got.notes, s.agents) : {};
  const cards = Object.fromEntries(Object.entries(leads).flatMap(([id, l]) => (s.projects[id] && l.card.lead!.agentId !== prefs.topLead?.agentId ? [[id, atLevel(l.card, l.levelAt)]] : [])));
  // A lead that's gone, or left to the apps: its project's limits still hold for what waits to start.
  for (const { projectId: id } of waiting()) if (id && !cards[id]) cards[id] = { ...(limitsFrom(got.notes, id) ?? allCards()[id]), lead: undefined };
  const json = JSON.stringify({ cards });
  if (localStorage.getItem("observatory.cards") !== json) {
    const before = Object.values(allCards()).flatMap((c) => (c.lead ? [c.lead.agentId] : []));
    localStorage.setItem("observatory.cards", json);
    reloadCards();
    const now = new Set(Object.values(allCards()).map((c) => c.lead?.agentId));
    for (const id of before) if (!now.has(id) && s.agents[id]) leaving.add(id);
    for (const id of now) if (id) leaving.delete(id);
    leave();
  }
  const { levelAt } = leadActs();
  const later = got.notes.flatMap((n) => Object.entries(n.levelAt ?? {})).filter(([id, at]) => at > (levelAt[id] ?? 0));
  if (later.length) updateLeadActs((x) => ({ levelAt: later.reduce((m, [id, at]) => ({ ...m, [id]: Math.max(m[id] ?? 0, at) }), x.levelAt) }));
}

async function beat() {
  const s = getState();
  leave();
  // One that can't reach nebula acts for nobody, so it doesn't say it does.
  if (!s.loaded || s.link.state !== "connected" || !got) return;
  const leads = Object.values(allCards()).flatMap((c) => (c.lead ? [{ id: c.lead.agentId, level: levelOf(c.lead) }] : []));
  // Off, it starts no more of them.
  const starting = waiting().filter((t) => got!.on || t.state === "launching").length;
  // Switched off, it's only stopped once none of this is left (lead_hand/host.rs).
  const left = Object.values(s.queue).reduce((n, q) => n + q.length, starting + underWay() + laterUnderWay() + tellingNow() + reviewsUnderWay() + passingOn());
  await invoke("lead_hand_beat", { beat: { leads, left } });
}

/** Begin, once connected to nebula. Resolves when the apps' word is in. */
export async function startHand(): Promise<void> {
  const quietly = (f: () => Promise<unknown>) => () => void f().catch((e) => console.warn(String(e)));
  setHand({
    get name() {
      return got?.name ?? "this machine";
    },
    refresh,
    projects: () => new Set(Object.keys(allCards())),
    on: () => !!got?.on,
    words: (leadId) => !got || wordsWaiting(got.notes, leadId, Date.now()),
    holds: (agentId) => new Set(got?.holds.filter((h) => h.agent === agentId).map((h) => h.why)),
  });
  own = await invoke<DesktopPrefs>("read_desktop_prefs").catch(() => ({}));
  await refresh();
  setInterval(quietly(refresh), REFRESH_MS);
  setInterval(quietly(beat), BEAT_MS);
  // As soon as its threads are in.
  let { loaded } = getState();
  subscribe(() => {
    if (getState().loaded === loaded) return;
    loaded = getState().loaded;
    apply();
    quietly(beat)();
  });
  await beat();
}
