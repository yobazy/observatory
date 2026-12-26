// The assistant moving the app you wrote from (S175). Its serve hands an app
// what the assistant asked for (src-tauri/src/assistant/drive/): what's on
// screen and waits on you, or a thread, project, page or setting to open. The
// app finds it among what it has, and says what happened; and "open the login
// thread", with one thing it could mean, goes there without asking the
// assistant at all. Pure and shared by the desktop (appMove.ts) and the phone
// (mobile/src/nebula/appMove.ts).
import { rankScored } from "./goTo.ts";
import { cleanSaid, GO, nameOf, plain, resolveNamed, type Target, type World } from "./intent.ts";
import type { Waiting } from "./waiting.ts";

/** What its serve sends an ask as, and the command an app answers with. */
export const APP_EVENT = "observatory://assistant-app";
export const APP_NOTE = "assistant_app";

export type What = "thread" | "project" | "page" | "setting";
export type AppAsk = { ask: "state" } | { ask: "open"; what: What; name: string };
export type AppAnswer = { ok: string } | { err: string };

/** An app as its serve knows it; `device` is its own for this run. */
export interface AppHere {
  device: string;
  name: string;
}

export const newDevice = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/** An ask off the wire, or null when this app is too old for it. */
export function readAsk(v: unknown): { id: number; ask: AppAsk } | null {
  const { id, ask } = (v ?? {}) as { id?: unknown; ask?: { ask?: unknown; what?: unknown; name?: unknown } };
  if (typeof id !== "number") return null;
  if (ask?.ask === "state") return { id, ask: { ask: "state" } };
  if (ask?.ask !== "open" || typeof ask.name !== "string" || !["thread", "project", "page", "setting"].includes(ask.what as string)) return null;
  return { id, ask: { ask: "open", what: ask.what as What, name: ask.name } };
}

/** What its serve is sending a thread for you (S176, drive/act.rs): held for
 *  `ms` with Undo, then how it went. */
export type AppAct = { act: { id: number; line: string; ms: number } } | { acted: { id: number; line: string; ok: boolean } };

export function readAct(v: unknown): AppAct | null {
  const { act, acted } = (v ?? {}) as { act?: Record<string, unknown>; acted?: Record<string, unknown> };
  const it = act ?? acted;
  if (typeof it?.id !== "number" || typeof it.line !== "string") return null;
  if (act) return typeof act.ms === "number" ? { act: { id: it.id, line: it.line, ms: act.ms } } : null;
  return { acted: { id: it.id, line: it.line, ok: it.ok === true } };
}

/** Said when Undo comes after the words went. */
export const TOO_LATE = "Too late to undo: it's already going";

// ---- finding the place ----

export interface Place {
  to: Target;
  /** "Login fix". */
  name: string;
  /** Where it is, to tell it from another: "storefront · pc". */
  at: string;
  /** Its id, for the assistant to say which. */
  id: string;
}

/** `near`: with nothing that fits, the closest names. */
export type Found = { fits: Place[]; near: string[] };

const tokens = (s: string) => plain(s).split(/[^\p{L}\p{N}#]+/u).filter(Boolean);
const said = (name: string, hay: string, whole = false) => {
  const its = tokens(hay);
  const words = tokens(name);
  return words.length > 0 && words.every((w) => its.some((t) => (whole ? t === w : t.startsWith(w))));
};

type Item = Place & { hay: string; recentAt: number };

const threadsOf = (w: World): Item[] =>
  w.threads.map((t) => ({
    to: { kind: "thread", id: t.id, name: t.name },
    name: t.name,
    at: [t.projectName, t.machine].filter(Boolean).join(" · "),
    id: t.id,
    hay: `${t.name} ${t.projectName} ${t.branch} ${t.machine ?? ""}`,
    recentAt: t.recentAt,
  }));

const projectsOf = (w: World): Item[] =>
  w.projects.map((p) => ({ to: { kind: "project", id: p.id, name: p.name }, name: p.name, at: p.machine ?? "", id: p.id, hay: `${p.name} ${p.machine ?? ""}`, recentAt: 0 }));

/** What `name` fits: the one it's the id or whole name of, else every one
 *  whose name has all its words; `wide`, else every one whose project,
 *  branch and machine have them too. A loose match opens nothing. Not
 *  `wide`, a word is a whole one: "PR" isn't Preview. */
function fitting(name: string, items: Item[], wide: boolean): Item[] {
  const by = [
    (i: Item) => i.id === name.trim(),
    (i: Item) => plain(i.name) === plain(name),
    (i: Item) => said(name, i.name, !wide),
    ...(wide ? [(i: Item) => said(name, i.hay)] : []),
  ];
  for (const fits of by) {
    const got = items.filter(fits);
    if (got.length) return got.sort((a, b) => b.recentAt - a.recentAt);
  }
  return [];
}

const near = (name: string, items: Item[]) =>
  rankScored(name, items.map((i) => ({ name: i.name, kind: "thread" as const, needsYou: false, isNew: false, machine: null, recentAt: i.recentAt })))
    .slice(0, 3)
    .map((s) => s.item.name);

export function placeOf(to: Target, w: World): Place {
  if (to.kind === "page") return { to, name: to.page.label, at: "", id: to.page.id };
  if (to.kind === "settings") {
    const row = to.row ? w.settings.find((e) => e.id === to.row) : undefined;
    return { to, name: ["Settings", to.tab, row?.label].filter(Boolean).join(" › "), at: "", id: to.row ?? "" };
  }
  return { to, name: to.name, at: "", id: to.id };
}

export function findPlace(what: What, name: string, w: World): Found {
  // "the login thread" names Login; a thread can be called "Go to page" too.
  const n = nameOf(name);
  if (what === "thread" || what === "project") {
    const items = what === "thread" ? threadsOf(w) : projectsOf(w);
    const whole = fitting(n.whole, items, true);
    const fits = whole.length ? whole : fitting(n.name, items, true);
    return { fits, near: fits.length ? [] : near(n.name, items) };
  }
  if (what === "page") {
    const words = [plain(name), plain(n.name)];
    const page = w.pages.find((p) => p.id === words[0] || words.includes(plain(p.label)) || p.words.some((x) => words.includes(plain(x))));
    return { fits: page ? [placeOf({ kind: "page", page }, w)] : [], near: w.pages.map((p) => p.label) };
  }
  const row = w.settings.find((e) => e.id === name.trim());
  if (row) return { fits: [placeOf({ kind: "settings", tab: row.tab, row: row.id }, w)], near: [] };
  const got = resolveNamed.navigate(`settings ${plain(name.replace(/\bsettings?\b/gi, " "))}`, w);
  return { fits: got.kind === "do" && got.action.kind === "navigate" ? [placeOf(got.action.to, w)] : [], near: [...w.settingsTabs] };
}

/** Where `text` plainly asks to go, or null for the assistant to read: "open"
 *  and the like, then what only one thing here is called. */
export function plainGo(text: string, w: World): Place | null {
  if (/\n/.test(text.trim())) return null;
  const m = GO.exec(cleanSaid(text));
  const rest = m?.[1].trim();
  if (!rest || rest.split(/\s+/).length > 8) return null;
  // "Open a PR", "show me a summary": something to make, not a place.
  if (/^(?:an?|some|any|another|new)\b/i.test(rest)) return null;
  const n = nameOf(rest);
  const one = (found: Place[]) => (found.length === 1 ? found[0] : null);
  if (/\bsettings?\b/i.test(rest)) {
    const got = one(findPlace("setting", rest, w).fits);
    if (!got || got.to.kind !== "settings") return null;
    // Only by the name of a page or row of it, not by what it's about.
    const about = rest.replace(/\bsettings?\b/gi, " ").replace(/^\s*(?:for|on|about|in|of)\s+/i, "");
    const row = got.to.row ? w.settings.find((e) => e.id === (got.to as { row?: string }).row)?.label : got.to.tab;
    return !about.trim() || (row && said(about, row, true)) ? got : null;
  }
  if (n.kind === null || n.kind === "page") {
    const page = one(findPlace("page", rest, w).fits);
    if (page || n.kind === "page") return page;
  }
  const items = [...(n.kind === "thread" ? [] : projectsOf(w)), ...(n.kind === "project" ? [] : threadsOf(w))];
  const whole = fitting(n.whole, items, false);
  return one(whole.length ? whole : fitting(n.name, items, false));
}

// ---- whether the screen may move ----

/** A message this old when it's answered was written for another moment. */
export const LATE_MS = 2 * 60_000;

export interface Wrote {
  /** When you sent it. */
  at: number;
  /** What was on screen as it was typed to the assistant. */
  screen: string;
}

/** Whether the screen may move for `wrote`: it's recent, and you haven't
 *  touched the app or gone elsewhere since. */
export const mayMove = (wrote: Wrote | null, now: { at: number; touchedAt: number; screen: string }) =>
  !!wrote && now.at - wrote.at <= LATE_MS && now.touchedAt <= wrote.at && now.screen === wrote.screen;

const listed = (p: Place) => `${p.name}${p.at ? `, in ${p.at}` : ""} (id ${p.id})`;
const KIND: Record<What, string> = { thread: "thread", project: "project", page: "page", setting: "setting" };

/** What an `open` comes to: a place to go to or to leave a button for, and
 *  what the assistant is told. */
export function openAnswer(ask: Extract<AppAsk, { ask: "open" }>, w: World, may: boolean): { go?: Place; button?: Place; answer: AppAnswer } {
  const { fits, near } = findPlace(ask.what, ask.name, w);
  if (!fits.length) {
    const like = near.length ? `. The closest: ${near.join(", ")}` : "";
    return { answer: { err: `no ${KIND[ask.what]} here is called “${ask.name}”${like}` } };
  }
  if (fits.length > 1) {
    const some = fits.slice(0, 6);
    const more = fits.length - some.length;
    return { answer: { err: `${fits.length} fit, so ask which, lettered: ${some.map(listed).join("; ")}${more ? `; and ${more} more` : ""}` } };
  }
  const [it] = fits;
  if (may) return { go: it, answer: { ok: `Opened ${it.name}${it.at ? `, in ${it.at}` : ""}.` } };
  return { button: it, answer: { ok: `The screen stayed where it was: they've used the app since they wrote. A button under the chat opens ${it.name}.` } };
}

// ---- what's on screen and waiting ----

const MOST_THREADS = 200;
const TEXT_MAX = 400;
const clip = (s: string) => {
  const t = s.replace(/\*\*|__|`/g, "").replace(/\s+/g, " ").trim();
  return t.length > TEXT_MAX ? `${t.slice(0, TEXT_MAX - 1)}…` : t;
};

export interface StateIn {
  screen: string;
  world: World;
  /** Decisions' list, or null while it's being read. */
  waiting: readonly { w: Pick<Waiting, "agent" | "prompt" | "card">; project: string; machine: string | null }[] | null;
  prs: readonly { project: string; number: number; title: string; state: string; checks: string; branch?: string }[];
}

/** `app state`, as the assistant reads it. */
export function appState(s: StateIn) {
  const open = s.world.threads.find((t) => t.id === s.world.openThread);
  const threads = [...s.world.threads].sort((a, b) => Number(b.needsYou) - Number(a.needsYou) || b.recentAt - a.recentAt);
  return {
    screen: { showing: s.screen, openThread: open ? { id: open.id, name: open.name, project: open.projectName } : null },
    waiting:
      s.waiting?.map(({ w, project, machine }) => {
        const asks = w.prompt || !w.card ? [] : w.card.asks.filter((a) => !a.superseded);
        return {
          id: w.agent.id,
          thread: w.agent.name,
          project,
          ...(machine ? { machine } : {}),
          ...(asks.length
            ? { asks: asks.map((a) => ({ n: a.n, question: clip(a.text), options: a.options.map((o) => ({ letter: o.letter, label: clip(o.label) })) })) }
            : { asks: w.prompt ? "a prompt in its terminal" : clip(w.card?.asksNote ?? "") || "an answer" }),
        };
      }) ?? "still being read",
    pullRequests: s.prs,
    threads: threads.slice(0, MOST_THREADS).map((t) => ({
      id: t.id,
      name: t.name,
      project: t.projectName,
      ...(t.machine ? { machine: t.machine } : {}),
      state: t.needsYou ? "needs you" : t.busy ? "working" : "not working",
    })),
    ...(threads.length > MOST_THREADS ? { more: `${threads.length - MOST_THREADS} older threads aren't listed` } : {}),
  };
}
