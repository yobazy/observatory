// A lead as its pet (S27): each lead (lead.ts, and S26's top lead) is a
// pixel-pets animal, and since S29 the face of its project's chat
// (projectChat.ts). This file is the pure part: which pet a lead is and the
// colour its chat is tinted with, the lead's latest reply, whether a lead is
// calling you, and what you've seen. Kept free of the app so its tests run
// under plain Node.
import { COATS, coatFor, FRAMES, type CritterKind } from "../vendor/pixel-pets/frames.ts";
import { ASK_USER } from "./leadAsk.ts";
import { askedByThread, deskLines } from "./leadDesk.ts";
import { isVerdict } from "./leadChecks.ts";
import { askLines } from "./leadActions.ts";
import { splitHeld } from "./leadWake.ts";
import { levelOf, type LeadLevel } from "./leadLevel.ts";
import { isLeadThread, TOP_LEAD_NAME } from "./lead.ts";
import type { Entry } from "./transcript";

// ---- pets ----

/** The animals a lead can be: the ones with a face drawn for its avatar
 *  (FACE) and a personality. pixel-pets has more. */
export const LEAD_KINDS = ["cat", "dog", "turtle", "frog", "leopard", "bobcat", "jaguar"] as const satisfies readonly CritterKind[];
export type LeadKind = (typeof LEAD_KINDS)[number];

export interface LeadPet {
  kind: LeadKind;
  coat: string;
}

/** The top lead is a big cat: the jaguar, in gold. */
export const TOP_PET: LeadPet = { kind: "jaguar", coat: "jaguar" };
/** The assistant's face, so it isn't taken for the top lead. */
export const ASSISTANT_PET: LeadPet = { kind: "leopard", coat: "snow_leopard" };

/** The animals a project's lead is picked from by default: the everyday
 *  ones, so the big cat stands for the top lead. Any kind can be picked. */
const EVERYDAY: LeadKind[] = ["cat", "dog", "turtle", "frog"];

/** Every animal and coat, in pixel-pets' order. */
export const PET_CHOICES: (LeadPet & { label: string })[] = LEAD_KINDS.flatMap((kind) =>
  COATS[kind].map((c) => ({ kind, coat: c.id, label: `${kindLabel(kind)} · ${c.label}` })),
);

/** Personalities that suit each animal, offered beside free text: the
 *  pet is the lead, so it talks like one. */
export const PERSONALITY_PRESETS: Record<LeadKind, string[]> = {
  cat: ["dry and brief", "aloof, a little smug, usually right", "curious, notices the small things"],
  dog: ["warm, cheers me on", "eager and loyal, keen to help", "upbeat, celebrates every merge"],
  turtle: ["calm and unhurried", "patient and steady, never rushes me", "plain-spoken, thinks before it talks"],
  frog: ["chirpy and playful", "laid back, takes things easy", "jumps straight to the point"],
  leopard: ["sharp and quick, no wasted words", "confident, backs its calls"],
  bobcat: ["scrappy and blunt", "independent, says what it would do"],
  jaguar: ["quiet authority, few words", "sees the whole picture, sums it up"],
};

/** The presets for a pet; any kind without its own gets the cat's. */
export const personalityPresets = (kind: string): string[] => PERSONALITY_PRESETS[kind as LeadKind] ?? PERSONALITY_PRESETS.cat;

function kindLabel(kind: LeadKind): string {
  return kind[0].toUpperCase() + kind.slice(1);
}

/** FNV-1a over the name's UTF-16 units: the same name, the same number,
 *  on every launch and machine. */
export function nameHash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

const DEFAULTS: LeadPet[] = EVERYDAY.flatMap((kind) => COATS[kind].map((c) => ({ kind, coat: c.id })));

/** The pet a project's lead is when none was picked, from its name. */
export function defaultPet(project: string): LeadPet {
  return DEFAULTS[nameHash(project.trim().toLowerCase()) % DEFAULTS.length];
}

/** A saved pet, if it's one pixel-pets draws. */
export function validPet(x: unknown): LeadPet | null {
  if (!x || typeof x !== "object") return null;
  const p = x as Partial<LeadPet>;
  if (typeof p.kind !== "string" || !LEAD_KINDS.includes(p.kind)) return null;
  const kind = p.kind;
  return { kind, coat: coatFor(kind, typeof p.coat === "string" ? p.coat : null).id };
}

/** The pet a lead is: the one picked for it, else its default. */
export function petOf(lead: { pet?: unknown } | undefined, project: string | null): LeadPet {
  return validPet(lead?.pet) ?? (project === null ? TOP_PET : defaultPet(project));
}

/** Relative luminance of a `#rrggbb` colour, 0 (black) to 1 (white). */
export function luminance(hex: string): number {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim());
  if (!m) return 0.5;
  const [r, g, b] = m.slice(1).map((h) => {
    const c = parseInt(h, 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The colour a lead's chat is tinted with (S29): its coat's base colour,
 *  from pixel-pets' coats. A coat too dark or too pale to tint with on
 *  either theme (a black cat, a white one) gives way to its stripes, then
 *  its shade, then its muzzle. */
export function petTint(p: LeadPet): string {
  const c = coatFor(p.kind, p.coat);
  return [c.O, c.D, c.S, c.W].find((x) => {
    const l = luminance(x);
    return l >= 0.08 && l <= 0.7;
  }) ?? c.O;
}

/** The ink for words on a tint (a button, a badge): the app's dark ink or
 *  white, whichever has the higher contrast against it (WCAG's ratio), so a
 *  pale coat's button gets dark words. */
export const DARK_INK = "#121726";
export const LIGHT_INK = "#ffffff";
export function inkOn(tint: string): string {
  const l = luminance(tint);
  const ratio = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  return ratio(l, luminance(DARK_INK)) >= ratio(l, 1) ? DARK_INK : LIGHT_INK;
}

/** WCAG's contrast ratio between two colours. */
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** A tint to fill a button or badge with: the tint itself when its ink
 *  reads at 4.5:1 or better, else the tint lightened toward white until
 *  dark ink does (a mid grey-blue coat, say). */
export function solidTint(tint: string): string {
  if (contrast(tint, inkOn(tint)) >= 4.5) return tint;
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(tint.trim());
  if (!m) return tint;
  const rgb = m.slice(1).map((h) => parseInt(h, 16));
  for (let k = 0.05; k <= 1; k += 0.05) {
    const hex = `#${rgb.map((c) => Math.round(c + (255 - c) * k).toString(16).padStart(2, "0")).join("")}`;
    if (contrast(hex, DARK_INK) >= 4.5) return hex;
  }
  return "#ffffff";
}

// ---- the avatar ----

/** The square of a pet's `sit` frame its round avatar shows, in the
 *  frame's pixels: its face, close up, with a little chest under it. The
 *  circle is the square's inscribed circle, so each box is sized to keep
 *  the eyes, ears and cheeks inside it. Big cats are drawn from the cat's
 *  frames, so they share its box. The box may run past the frame's edge;
 *  that part is the tint. */
export interface FaceBox {
  x: number;
  y: number;
  size: number;
}

const CAT_FACE: FaceBox = { x: 6, y: -1.5, size: 15 };
export const FACE: Record<LeadKind, FaceBox> = {
  cat: CAT_FACE,
  leopard: CAT_FACE,
  bobcat: CAT_FACE,
  jaguar: CAT_FACE,
  dog: { x: 5, y: -1.5, size: 15 },
  // Seen from the side: its head, with the front of its shell.
  turtle: { x: 16.5, y: 6.5, size: 11 },
  // All face: its eyes sit on top, so the box is wide.
  frog: { x: 3.5, y: -4.5, size: 20 },
};

/** The frames an avatar can show: the face is where `sit` has it in both. */
export type FaceFrame = "sit" | "blink";

/** The rows of `kind`'s `frame`, for its avatar. */
export const faceRows = (kind: LeadKind, frame: FaceFrame = "sit") => FRAMES[kind][frame];

export const petKey = (p: LeadPet) => `${p.kind}:${p.coat}`;

export function petFromKey(key: string): LeadPet | null {
  const [kind, coat] = key.split(":");
  return validPet({ kind, coat });
}

export function petLabel(p: LeadPet): string {
  return PET_CHOICES.find((c) => c.kind === p.kind && c.coat === p.coat)?.label ?? kindLabel(p.kind);
}

// ---- the reply, in a line ----

/** Markdown's marks taken off a line, keeping its words. */
export function plainLine(s: string): string {
  return s
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(^|[\s(])[*_]([^*_\s][^*_]*?)[*_](?=[\s).,;:!?]|$)/g, "$1$2")
    .replace(/^\s{0,3}#{1,6}\s+/, "")
    .replace(/^\s*>\s?/, "")
    .replace(/\s+/g, " ")
    .trim();
}

// ---- calling you ----

export interface LeadReply {
  n: number;
  text: string;
  /** Unix seconds. */
  at: number;
  /** It answers something you said, not an event (leadCalls.ts). */
  toYou?: boolean;
  /** Decisions waiting on you in a chat (topTalk.ts). */
  open?: number;
  /** The replies they're on, newest last, whatever was said since. */
  questions?: { text: string; at: number; open: number[] }[];
}

export interface TurnReply {
  n: number;
  text: string;
  at: number;
  /** What came since: lines of Observatory's or another thread's question, an interrupt, or words of yours. */
  since?: "app" | "stopped" | "words";
}

/** What a lead said, oldest first, each marked with what came after it. Its
 *  answers to Observatory's permission checks aren't its own words. */
export function turnReplies(entries: readonly Pick<Entry, "n" | "kind" | "text" | "at">[] | null | undefined): TurnReply[] {
  const out: TurnReply[] = [];
  for (const e of entries ?? []) {
    if (e.kind === "you") {
      const by = splitHeld(e.text).words.trim() && !askedByThread(e.text) ? "words" : "app";
      for (const r of out) if (by === "words" || !r.since) r.since = by;
    } else if (e.kind === "stopped") {
      for (const r of out) if (r.since !== "words") r.since = "stopped";
    } else if (e.kind === "claude" && e.text.trim() && !isVerdict(e.text)) out.push({ n: e.n, text: e.text, at: e.at });
  }
  return out;
}

/** A thread's latest reply, as the Read view finds it: its last assistant
 *  entry with something said. */
export function lastReply(entries: readonly Pick<Entry, "n" | "kind" | "text" | "at">[] | null | undefined): LeadReply | null {
  for (let i = (entries?.length ?? 0) - 1; i >= 0; i--) {
    const e = entries![i];
    if (e.kind === "claude" && e.text.trim()) return { n: e.n, text: e.text, at: e.at };
  }
  return null;
}

/** How many questions a reply passes to you: its `ASK_USER:` lines, and
 *  (S28, when the lead's actions are on) its `ASK merge` and `ASK archive`
 *  lines. */
export function askCount(text: string, actions = false): number {
  return text.split("\n").filter((l) => l.includes(ASK_USER)).length + deskLines(text).filter((s) => s.kind === "question").length + (actions ? askLines(text) : 0);
}

export interface Call {
  calling: boolean;
  /** What the badge counts: the reply's ASK_USER lines, else 1 unread reply. */
  count: number;
  why: "ask" | "unread" | null;
  /** You've opened its chat since: still counted, no longer hopping. */
  seen?: boolean;
}

export const QUIET: Call = { calling: false, count: 0, why: null };

/** The last reply of a lead you saw in its chat: its entry and when it was
 *  said. A restarted session numbers its entries from 0 again, so a reply
 *  is seen by its time when that's known, not by its number alone. */
export interface Seen {
  n: number;
  /** Unix seconds; missing on a mark saved before S29. */
  at?: number;
}

/** Whether `seen` covers `reply`: said no later than the reply you saw.
 *  An old mark without a time goes by entry number. */
export function seenCovers(seen: Seen | null, reply: LeadReply): boolean {
  if (!seen) return false;
  return seen.at !== undefined ? reply.at <= seen.at : reply.n <= seen.n;
}

/** Whether a lead has something for you: its latest reply asks you
 *  (`ASK_USER:`, or an ASK line), or it's unread, since you last opened its
 *  chat (`seen`). `asks`, when given, is how many of the reply's ASK lines
 *  are still open (the app took them, and they aren't answered), in place
 *  of counting the lines in its text. */
export function callState(o: { reply: LeadReply | null; unseen: boolean; seen: Seen | null; actions?: boolean; asks?: number }): Call {
  const { reply } = o;
  if (!reply) return QUIET;
  // A decision counts until it's answered, seen or not.
  if (reply.open) return { calling: true, count: reply.open, why: "ask", seen: seenCovers(o.seen, reply) };
  if (seenCovers(o.seen, reply)) return QUIET;
  const asks = o.asks !== undefined ? askCount(reply.text) + o.asks : askCount(reply.text, o.actions);
  if (asks > 0) return { calling: true, count: asks, why: "ask" };
  if (o.unseen) return { calling: true, count: 1, why: "unread" };
  return QUIET;
}

// ---- which leads ----

/** The top lead's chat. */
export const ALL_PROJECTS = "All projects";

export interface LeadEntry {
  /** The lead's thread. */
  agentId: string;
  /** Its project's id, or null for the top lead. */
  projectId: string | null;
  /** "<project> lead", or "Top lead"; "<project> lead on pc" when it says
   *  where it runs (`where`). */
  title: string;
  /** What its chat is called (S29): the project's name, or "All projects". */
  name: string;
  model: string;
  pet: LeadPet;
  /** Its action lines are carried out (S28): a project lead above Watch. */
  acts: boolean;
  /** A project lead's level (leadLevel.ts); null for the top lead. */
  level: LeadLevel | null;
  /** The machine its thread runs on; null for this Mac. */
  machine: string | null;
  /** The project it's listed under: its own, or this Mac's twin of it
   *  (remote.ts `twins`); null for the top lead. */
  listedAs: string | null;
  /** Where it runs, as it's labelled: the machine's name, or "This Mac"
   *  when its project has a lead on another machine too; null when there's
   *  nothing to tell apart. */
  where: string | null;
  /** A lead this app didn't start (it isn't on a card here): another
   *  machine's own, found by its name and prompts. No level or settings. */
  found?: boolean;
  /** The assistant (S97), whose chat is a lead's: it starts tasks itself. */
  assistant?: boolean;
}

/** Where leads run, for leadsOf(): which machine each thread is on
 *  (nothing there is this Mac), the project each project is listed under,
 *  and the leads on other machines that no card here names (foundLeads()). */
export interface LeadPlaces {
  machineOf: Record<string, string>;
  listed: (projectId: string) => string;
  found?: { agentId: string; projectId: string }[];
}

export const THIS_MAC = "This Mac";

/** Every running lead, the top lead first, then projects by name; a
 *  project with leads on more than one machine lists them together, this
 *  Mac's first, and each says where it runs. */
export function leadsOf(
  cards: Record<string, { lead?: { agentId: string; model: string; pet?: unknown; acts?: boolean; level?: unknown } }>,
  top: { agentId: string; model: string; pet?: unknown } | undefined | null,
  agents: Record<string, { archived: boolean }>,
  projects: Record<string, { name: string } | undefined>,
  places?: LeadPlaces,
): LeadEntry[] {
  const live = (id: string) => !!agents[id] && !agents[id].archived;
  const out: LeadEntry[] = [];
  if (top && live(top.agentId))
    out.push({ agentId: top.agentId, projectId: null, title: "Top lead", name: ALL_PROJECTS, model: top.model, pet: petOf(top, null), acts: false, level: null, machine: null, listedAs: null, where: null });
  const machineOf = (id: string) => places?.machineOf[id] ?? null;
  const listedAs = (key: string) => places?.listed(key) ?? key;
  // A twin is named as the project it's listed under.
  const nameOf = (key: string) => projects[listedAs(key)]?.name ?? projects[key]?.name;
  type Row = { key: string; lead: { agentId: string; model: string; pet?: unknown; level?: unknown; acts?: boolean } | null; agentId: string; name: string };
  const rows: Row[] = Object.entries(cards).flatMap(([key, c]) => {
    const name = nameOf(key);
    return c.lead && projects[key] && name && live(c.lead.agentId) ? [{ key, lead: c.lead, agentId: c.lead.agentId, name }] : [];
  });
  const carded = new Set(rows.map((r) => r.agentId));
  for (const f of places?.found ?? []) {
    const name = nameOf(f.projectId);
    if (name && !carded.has(f.agentId) && live(f.agentId)) rows.push({ key: f.projectId, lead: null, agentId: f.agentId, name });
  }
  // Which machines each listed project has a lead on.
  const machinesOf = new Map<string, Set<string>>();
  for (const r of rows) machinesOf.set(listedAs(r.key), (machinesOf.get(listedAs(r.key)) ?? new Set()).add(machineOf(r.agentId) ?? ""));
  rows.sort((a, b) => a.name.localeCompare(b.name) || (machineOf(a.agentId) ?? "").localeCompare(machineOf(b.agentId) ?? ""));
  for (const r of rows) {
    const machine = machineOf(r.agentId);
    const where = machine ?? ((machinesOf.get(listedAs(r.key))?.size ?? 0) > 1 ? THIS_MAC : null);
    const level = r.lead ? levelOf(r.lead) : null;
    out.push({
      agentId: r.agentId,
      projectId: r.key,
      title: `${r.name} lead${where ? ` on ${where}` : ""}`,
      name: r.name,
      model: r.lead?.model ?? "",
      pet: petOf(r.lead ?? undefined, r.name),
      acts: level !== null && level >= 2,
      level,
      machine,
      listedAs: listedAs(r.key),
      where,
      ...(r.lead ? {} : { found: true }),
    });
  }
  return out;
}

/** A project's leads, on every machine, by the project the list shows. */
export const leadsUnder = (leads: LeadEntry[], projectId: string) => leads.filter((l) => l.listedAs === projectId);

/** The project leads on other machines that `known` (the cards' and the top
 *  lead's ids) doesn't name: a lead another machine's app started. Known by
 *  the signs isLeadThread() goes by: named `Lead <project>` in the project's
 *  main checkout, or prompted with a lead's opening or an [observatory]
 *  line. A thread named plain `Lead` is a top lead, not a project's. */
export function foundLeads(
  s: {
    agents: Record<string, { id: string; name: string; archived: boolean; worktree_id: string; recent_prompts?: { text: string }[] | null }>;
    worktrees: Record<string, { is_main: boolean; project_id: string }>;
    projects: Record<string, { name: string }>;
    machineOf: Record<string, string>;
  },
  known: ReadonlySet<string>,
): { agentId: string; projectId: string }[] {
  const out: { agentId: string; projectId: string }[] = [];
  for (const a of Object.values(s.agents)) {
    if (!s.machineOf[a.id] || a.archived || known.has(a.id)) continue;
    const wt = s.worktrees[a.worktree_id];
    const project = wt && s.projects[wt.project_id];
    if (!project || a.name.trim().toLowerCase() === TOP_LEAD_NAME.toLowerCase()) continue;
    if (isLeadThread(a, wt, project)) out.push({ agentId: a.id, projectId: wt.project_id });
  }
  return out;
}

type FoundState = Parameters<typeof foundLeads>[0];
let foundMemo: { s: FoundState; found: { agentId: string; projectId: string }[] } | null = null;

/** foundLeads() with nothing known, kept while the tables it reads stay
 *  the same: it's asked on every render of the thread list. */
export function foundLeadsCached(s: Partial<FoundState>): { agentId: string; projectId: string }[] {
  if (!s.agents || !s.worktrees || !s.projects || !s.machineOf || !Object.keys(s.machineOf).length) return [];
  const m = foundMemo?.s;
  if (!m || m.agents !== s.agents || m.worktrees !== s.worktrees || m.projects !== s.projects || m.machineOf !== s.machineOf) {
    const full = s as FoundState;
    foundMemo = { s: full, found: foundLeads(full, new Set()) };
  }
  return foundMemo!.found;
}

/** `ids` with the leads other machines' apps started (foundLeadsCached()):
 *  they're chats too, never threads in the list. */
export function withFoundLeads(ids: Set<string>, s: Partial<FoundState>): Set<string> {
  for (const f of foundLeadsCached(s)) ids.add(f.agentId);
  return ids;
}

// ---- what you've seen ----

const SEEN_KEY = "observatory.leadChat.seen";

function loadSeen(): Record<string, unknown> {
  try {
    const raw = JSON.parse(localStorage.getItem(SEEN_KEY) ?? "{}");
    return raw && typeof raw === "object" ? raw : {};
  } catch {
    return {};
  }
}

/** The last reply of `agentId`'s thread you saw in its chat, or null. A
 *  mark saved before S29 is a bare entry number. */
export function seenInChat(agentId: string): Seen | null {
  const v = loadSeen()[agentId];
  if (typeof v === "number") return { n: v };
  if (v && typeof v === "object" && typeof (v as Seen).n === "number")
    return typeof (v as Seen).at === "number" ? { n: (v as Seen).n, at: (v as Seen).at } : { n: (v as Seen).n };
  return null;
}

/** You saw reply `n`, said at `at`: kept unless a later reply was seen, so
 *  it never goes backwards, and a restarted session's new replies (its
 *  numbers from 0 again, its times later) still call. */
export function markSeenInChat(agentId: string, n: number, at: number) {
  try {
    const all = loadSeen();
    const was = seenInChat(agentId);
    if (was?.at !== undefined && was.at >= at) return;
    all[agentId] = { n, at };
    localStorage.setItem(SEEN_KEY, JSON.stringify(all));
  } catch {
    // Without storage a lead calls again next launch.
  }
}
