// The app side of S27 and S29 (leadChat.ts and projectChat.ts are the pure
// side): each running lead's latest reply, read from its thread's log when
// its status moves, so its pet can call you and its chat row has a line;
// which lead's chat is open; and marking a lead seen when you open it. The
// reply comes from the same `thread_transcript` read the Read view uses,
// never a parse of its own.
import type { NamedLead } from "./leadNamed";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { allCards, useCards } from "./cards";
import { isPreview } from "./client";
import { markSeen } from "./markSeen";
import { ASSISTANT_PET, callState, foundLeadsCached, lastReply, leadsOf, turnReplies, markSeenInChat, QUIET, seenCovers, seenInChat, type Call, type LeadEntry, type LeadPlaces, type LeadReply } from "./leadChat";
import { leadActs, useLeadActs } from "./leadActions";
import { deskRecord, noteDesk, useDeskRecords, waitingOnYou } from "./leadDeskStore";
import { dropTurn, noteTurn, turnOf } from "./leadTurns";
import { splitHeld } from "./leadWake";
import { isVerdict } from "./leadChecks";
import { askedByThread } from "./leadDesk";
import { isAssistant } from "./assistant";
import { ASSISTANT_NAME, assistantWhere } from "./assistantHere";
import { putAwayIn } from "./putAway";
import { sendsNow } from "./talkSends";
import { notLanded, openCount, questionsIn, replyIn, withSends } from "./topTalk";
import { openAsks } from "./leadOpenAsks";
import { leadTerminalKept } from "./projectChat";
import { getState, listedProject, setState, subscribe, useAppState, type State } from "./store";
import { isGeminiAgent, transcriptKind } from "./gemini";
import type { Transcript } from "./transcript";
import type { Agent } from "./types";

const listeners = new Set<() => void>();
/** Bumped on every change here, for the hooks below. */
let version = 0;
const notify = () => {
  version++;
  listeners.forEach((l) => l());
};
const watch = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** Each lead's latest reply, by its thread's id. */
let replies: Record<string, LeadReply | null> = {};
/** The lead whose raw terminal you asked for ("Open terminal" in its
 *  chat), in place of its chat, until its chat is opened again. */
let terminal: string | null = null;

/** A lead's latest reply as last read (the chat, or a status change). */
export function noteReply(agentId: string, reply: LeadReply | null) {
  // An answer to a permission check (S156) is Observatory's, not yours: what
  // it last said to you stays its latest.
  if (reply && isVerdict(reply.text)) return;
  const was = replies[agentId];
  if (was === reply || (was && reply && was.n === reply.n && was.text === reply.text && (reply.toYou === undefined || was.toYou === reply.toYou) && was.open === reply.open && JSON.stringify(was.questions) === JSON.stringify(reply.questions))) return;
  replies = { ...replies, [agentId]: reply };
  notify();
}

/** A lead's latest reply as last read, or undefined before it's read
 *  (S28: the runner acts on it once its turn has ended). */
export const latestReply = (agentId: string): LeadReply | null | undefined => replies[agentId];

/** A lead's latest reply as last read, kept current, for its chat row. */
export function useLeadReply(agentId: string): LeadReply | null {
  return useSyncExternalStore(watch, () => replies[agentId] ?? null);
}

/** Moves on every change here, for what reads several replies. */
export const useReplyChanges = () => useSyncExternalStore(watch, () => version);

/** Called on every change here: a reply read, a chat or terminal opened. */
export const watchLeadCalls = watch;

/** Open a lead's chat (S29): its thread selected, shown as the chat. A
 *  project's lead brings its project up (as the list shows it: another
 *  machine's lead brings up this Mac's twin); the top lead leaves the
 *  project list where it is. */
export function openLeadChat(agentId: string) {
  terminal = null;
  notify();
  const s = getState();
  const own = s.worktrees[s.agents[agentId]?.worktree_id ?? ""]?.project_id;
  const projectId = own && listedProject(s, own);
  const top = s.prefs.topLead?.agentId === agentId || isAssistant(s.projects[own ?? ""]);
  setState({ view: "sessions", selectedSession: { Agent: agentId }, ...(!top && projectId ? { selectedProject: projectId } : {}) });
}

/** Ends the terminal view once another thread is open (leadTerminalKept). */
let unwatchTerminal: (() => void) | null = null;

/** "Open terminal" in a lead's chat: its raw session, until the chat is
 *  opened again or another thread is. */
export function openLeadTerminal(agentId: string) {
  terminal = agentId;
  notify();
  unwatchTerminal ??= subscribe(() => {
    const kept = leadTerminalKept(terminal, getState().selectedSession);
    if (kept && kept === terminal) return;
    unwatchTerminal?.();
    unwatchTerminal = null;
    if (kept === terminal) return;
    terminal = kept;
    notify();
  });
}

/** The lead whose chat is open: the selected thread when it's a running
 *  lead and its terminal wasn't asked for. */
export function useChatLead(): LeadEntry | null {
  const leads = useLeads();
  const assistant = useAssistantLead();
  const sel = useAppState().selectedSession;
  const raw = useSyncExternalStore(watch, () => terminal);
  const id = sel && "Agent" in sel ? sel.Agent : null;
  if (!id || id === raw) return null;
  return assistant?.agentId === id ? assistant : (leads.find((l) => l.agentId === id) ?? null);
}

/** Whether `agentId` is a running lead, so its terminal offers its chat. */
export function useIsLead(agentId: string | undefined): boolean {
  const assistant = useAssistantLead();
  return [...useLeads(), assistant].some((l) => !!l && l.agentId === agentId);
}

/** You've seen `agentId`'s reply: its call stops, and nebula hears it's
 *  read, as it does when you look at the thread. */
export function markLeadSeen(agent: Agent, reply: LeadReply | null) {
  if (reply) markSeenInChat(agent.id, reply.n, reply.at);
  if (agent.unseen) markSeen(agent.id);
  notify();
}

const readable = (a: Agent | undefined): a is Agent => !!a?.session_id && (a.kind === "claude" || a.kind === "codex" || isGeminiAgent(a));

/** `a`'s log now, or null when there's none to read. */
export async function readLog(a: Agent | undefined): Promise<Transcript | null> {
  if (!readable(a)) return null;
  return isPreview()
    ? (await import("./mock")).mockTranscript(getState(), a.id)
    : await invoke<Transcript | null>("thread_transcript", { session: a.session_id, from: null, kind: transcriptKind(a) });
}

async function readReply(a: Agent, current: () => boolean): Promise<LeadReply | null> {
  const t = await readLog(a);
  // Its action lines go by a read of the thread as it was then (leadTurns.ts).
  if (t && current()) noteTurn(a.id, { said: turnReplies(t.entries), of: a.status_changed_at, status: a.status, session: a.session_id });
  // A project's lead has a desk (S149); the top lead's is a chat.
  const s = getState();
  const assistant = isAssistant(s.projects[s.worktrees[a.worktree_id]?.project_id ?? ""]);
  const chat = assistant || s.prefs.topLead?.agentId === a.id;
  if (!chat) noteDesk(a.id, t?.entries);
  // A chat's is what it last said to you, not to another thread that asked.
  const said = chat && t ? replyIn(t.entries) : null;
  const answered = chat && t ? withSends(t.entries, [...notLanded(sendsNow(chatThread(a)), t.entries), ...(s.queue[a.id] ?? [])].map((q) => q.text)) : [];
  const away = putAwayIn(chatThread(a));
  const reply = chat ? said && { n: said.n, text: said.text, at: said.at, open: openCount(answered, away), questions: questionsIn(answered, away) } : lastReply(t?.entries);
  const before = reply && [...(t?.entries ?? [])].reverse().find((e) => e.kind === "you" && e.n < reply.n);
  return reply && { ...reply, toYou: !!before && before.n > 0 && !!splitHeld(before.text).words.trim() && !askedByThread(before.text) };
}

/** A thread and its session, whose replies are numbered on their own. */
export const chatThread = (a: Pick<Agent, "id" | "session_id">) => `${a.id}:${a.session_id}`;

/** Where each lead runs and the project it's listed under (S44). */
const placesOf = (s: Pick<State, "agents" | "worktrees" | "projects" | "machineOf" | "repoOf">): LeadPlaces => ({
  machineOf: s.machineOf,
  listed: (id) => listedProject(s, id),
  found: foundLeadsCached(s),
});

const leadsIn = (s: Pick<State, "agents" | "worktrees" | "projects" | "prefs" | "machineOf" | "repoOf">, cards = allCards()) =>
  leadsOf(cards, s.prefs.topLead, s.agents, s.projects, placesOf(s));

/** The projects' running leads, this Mac's and the other machines': not the
 *  top lead or the assistant, whose questions are answered in their chats. */
export const projectLeads = (s: State = getState()): Agent[] => leadsIn(s).flatMap((l) => (l.projectId !== null && s.agents[l.agentId] ? [s.agents[l.agentId]] : []));

/** Each project's running lead, for asking it by name: one a project, this
 *  Mac's first. */
export function namedLeads(s: State = getState()): NamedLead[] {
  const out = new Map<string, NamedLead>();
  for (const l of leadsIn(s)) if (l.listedAs && !out.has(l.listedAs)) out.set(l.listedAs, { id: l.listedAs, name: l.name, agentId: l.agentId });
  return [...out.values()];
}

/** What waits on you on a lead's desk: its questions and its asks. */
export function deskCount(l: Pick<LeadEntry, "agentId" | "projectId" | "acts">, s: State = getState()): number {
  const open = waitingOnYou(deskRecord(l.agentId), !!s.queue[l.agentId]?.length).open.length;
  return open + (l.acts ? openAsks(l.agentId, l.projectId, s, leadActs()).length : 0);
}

function callsFor(leads: LeadEntry[], agents: State["agents"]): Record<string, Call> {
  const out: Record<string, Call> = {};
  for (const l of leads) {
    const reply = replies[l.agentId] ?? null;
    if (l.projectId !== null) {
      // Its desk: what's open stays counted until it's answered or settled,
      // and only a reply to your own words is unread (S150).
      const count = deskCount(l);
      const seen = !!reply && seenCovers(seenInChat(l.agentId), reply);
      out[l.agentId] = count
        ? { calling: true, count, why: "ask", seen }
        : reply?.toYou
          ? callState({ reply, unseen: !!agents[l.agentId]?.unseen, seen: seenInChat(l.agentId), asks: 0 })
          : QUIET;
      continue;
    }
    // Seen in its chat only: a lead's Read view mark counts entries, which a
    // restarted session numbers from 0 again.
    out[l.agentId] = callState({ reply, unseen: !!agents[l.agentId]?.unseen, seen: seenInChat(l.agentId) });
  }
  return out;
}

/** The running leads, the top lead first. */
export function useLeads(): LeadEntry[] {
  const cards = useCards();
  const { agents, projects, prefs, worktrees, machineOf, repoOf } = useAppState();
  return useMemo(
    () => leadsOf(cards, prefs.topLead, agents, projects, placesOf({ agents, worktrees, projects, machineOf, repoOf })),
    [cards, agents, projects, prefs.topLead, worktrees, machineOf, repoOf],
  );
}

/** The assistant as its chat and its row draw it; null when there's none, or
 *  it's the top lead's own thread. */
export function assistantLead(s: State = getState()): LeadEntry | null {
  const at = assistantWhere(s);
  if (!at.agent) return null;
  return { agentId: at.agent.id, projectId: null, title: ASSISTANT_NAME, name: ASSISTANT_NAME, model: at.agent.model ?? "", pet: ASSISTANT_PET, acts: false, level: null, machine: at.machine, listedAs: null, where: at.machine, assistant: true };
}
export function useAssistantLead(): LeadEntry | null {
  const s = useAppState();
  const { agents, worktrees, projects, machineOf, hubs, prefs } = s;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => assistantLead(s), [agents, worktrees, projects, machineOf, hubs, prefs]);
}

/** Whether each running lead is calling you, by its thread's id. */
export function useLeadCalls(leads: LeadEntry[]): Record<string, Call> {
  const v = useSyncExternalStore(watch, () => version);
  const { agents, queue, prs } = useAppState();
  // An ask answered stops counting, and so does a question.
  const acts = useLeadActs();
  const desks = useDeskRecords();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => callsFor(leads, agents), [leads, agents, v, acts, desks, queue, prs]);
}

/** How long after a lead's status moves its log is read again: a turn's last
 *  reply can reach it after the thread shows finished. The later ones are
 *  for a log that couldn't be read yet (its machine out of reach). */
const AGAIN_MS = [4_000, 20_000, 90_000];

/** Mount once: reads a lead's latest reply when its thread's status moves,
 *  and again after. */
export function useLeadCallRunner() {
  useEffect(() => {
    const stamps = new Map<string, string>();
    const timers = new Set<number>();
    const read = (a: Agent, stamp: string) =>
      readReply(a, () => stamps.get(a.id) === stamp).then(
        (r) => {
          noteReply(a.id, r);
          // The runner looks now, though what its chat shows hasn't changed.
          notify();
        },
        () => {},
      );
    const later = (id: string, stamp: string, i: number) => {
      const t = window.setTimeout(() => {
        timers.delete(t);
        const now = getState().agents[id];
        if (!readable(now) || stamps.get(id) !== stamp) return;
        if (i === 0 || !turnOf(id)) void read(now, stamp);
        if (i + 1 < AGAIN_MS.length) later(id, stamp, i + 1);
      }, AGAIN_MS[i] - (AGAIN_MS[i - 1] ?? 0));
      timers.add(t);
    };
    const tick = () => {
      const s = getState();
      if (!s.loaded) return;
      const assistant = assistantLead(s);
      for (const l of [...leadsIn(s), ...(assistant ? [assistant] : [])]) {
        const a = s.agents[l.agentId];
        if (!readable(a)) continue;
        const stamp = `${a.status}|${a.status_changed_at}`;
        if (stamps.get(a.id) === stamp) continue;
        stamps.set(a.id, stamp);
        dropTurn(a.id);
        void read(a, stamp);
        later(a.id, stamp, 0);
      }
    };
    tick();
    const off = subscribe(tick);
    return () => {
      off();
      for (const t of timers) clearTimeout(t);
    };
  }, []);
}
