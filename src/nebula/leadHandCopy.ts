// A serve's own copy of the lead rules (src/headless/leads.ts), where it
// differs from an app: its project cards and your prefs are what the apps told
// this machine (leadHandNote.ts), it acts for no lead that isn't here, and it
// says every few seconds that it's there, so the apps leave the leads to it.
import { invoke } from "@tauri-apps/api/core";
import { allBatches } from "./batch";
import { allCards, reloadCards } from "./cards";
import { leadActs, updateLeadActs } from "./leadActions";
import { letGo } from "./leadBook";
import { leadsFrom, prefsFrom, wordsWaiting, type HandNote } from "./leadHand";
import { setHand } from "./leadHandNow";
import { levelOf } from "./leadLevel";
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

async function refresh() {
  got = await invoke<HandNotes>("lead_hand_notes");
  apply();
}

/** The leads here now, as cards the rules read as an app's own. */
function apply() {
  const s = getState();
  if (!got || !s.loaded) return;
  const prefs = { ...own, ...prefsFrom(got.notes) };
  if (JSON.stringify(prefs) !== JSON.stringify(s.prefs)) setState({ prefs });
  const leads = got.on ? leadsFrom(got.notes, s.agents) : {};
  const cards = Object.fromEntries(Object.entries(leads).flatMap(([id, l]) => (s.projects[id] && l.card.lead!.agentId !== prefs.topLead?.agentId ? [[id, l.card]] : [])));
  const json = JSON.stringify({ cards });
  if (localStorage.getItem("observatory.cards") !== json) {
    const before = Object.values(allCards()).flatMap((c) => (c.lead ? [c.lead.agentId] : []));
    localStorage.setItem("observatory.cards", json);
    reloadCards();
    const now = new Set(Object.values(allCards()).map((c) => c.lead?.agentId));
    for (const id of before) if (!now.has(id) && s.agents[id]) void letGo(id);
  }
  const { levelAt } = leadActs();
  const later = got.notes.flatMap((n) => Object.entries(n.levelAt ?? {})).filter(([id, at]) => at > (levelAt[id] ?? 0));
  if (later.length) updateLeadActs((x) => ({ levelAt: later.reduce((m, [id, at]) => ({ ...m, [id]: Math.max(m[id] ?? 0, at) }), x.levelAt) }));
}

/** The projects it acts in: only what's in them is looked up. */
export const handProjects = () => new Set(Object.keys(allCards()));

async function beat() {
  const s = getState();
  // One that can't reach nebula acts for nobody, so it doesn't say it does.
  if (!s.loaded || s.link.state !== "connected" || !got) return;
  const leads = Object.values(allCards()).flatMap((c) => (c.lead ? [{ id: c.lead.agentId, level: levelOf(c.lead) }] : []));
  const starting = allBatches().flatMap((b) => b.tasks).filter((t) => t.state === "pending" || t.state === "launching").length;
  const left = Object.values(s.queue).reduce((n, q) => n + q.length, starting);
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
