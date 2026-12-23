// Your pet, in the window's bottom corner on every page (S157). It shows what
// matters most across your threads, and a click opens its box: say what you
// want, and the line under it says where that goes and which agent and model
// it runs on, before you send. Over the box are the threads that need you,
// then the ready ones, then the ones at work. It's the top lead's animal, and
// it's never a model: those belong to the threads (cornerPet.ts).
import { memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { COATS, coatFor, FRAMES, SIZE, type CritterKind } from "../vendor/pixel-pets/frames.ts";
import { CRITTER_W, gaitFor, react, SCALE, START, step, TICK_MS, type Critter } from "../vendor/pixel-pets/brain.ts";
import { petLine, petMood, petRoute, saidLaunch, type CodexModel, type PetMoodNow, type PetRoute, type PetTarget, type SaidLaunch } from "../nebula/cornerPet";
import { answerThread, codexModels, petSend } from "../nebula/cornerPetSend";
import { onPetMood } from "../nebula/delight";
import { readSettings } from "../nebula/client";
import { defaultKind, enabledKinds, KIND_LABEL } from "../nebula/harnesses";
import { restartAssistant } from "../nebula/assistantSync";
import { retryHub } from "../nebula/hubs";
import { modelWord } from "../nebula/inspectorThread";
import { readLog, useLeadReply } from "../nebula/leadCalls";
import { withoutActions } from "../nebula/leadActions";
import { ASSISTANT_PET, petOf } from "../nebula/leadChat";
import { boardNow, openThread } from "../nebula/miniBoardBridge";
import type { BoardCard, Lane } from "../nebula/miniBoard";
import { answeredBy, openIn, pickedIn, pickedWords, pickIn, picksFor, reopened, talkingWith, wrongPick, type Asked } from "../nebula/petAsks";
import { chatPreview } from "../nebula/projectChat";
import { assistantAgent, quickTargets, TOP_LEAD, topLeadAgent, type QuickApp } from "../nebula/quickEntryBridge";
import { readCard } from "../nebula/replycard";
import { useReducedMotion } from "../nebula/reducedMotion";
import type { Picked } from "../nebula/startModel";
import { openSettings, useAppState } from "../nebula/store";
import type { Agent, AgentKind } from "../nebula/types";
import { usePetAsks } from "../nebula/usePetAsks";
import { AgentIcon } from "./AgentIcon";
import { LeadAvatar } from "./LeadAvatar";
import { paletteOf, PixelSprite } from "./Pet";
import { PetTalk } from "./PetTalk";
import { QuickAnswer } from "./QuickAnswer";
import { StartModel } from "./StartModel";
import { POP_EXIT, useExit } from "./useExit";
import { useTopEscape } from "./useTopEscape";
import "./cornerPet.css";

/** The sprite's size: whole pixels, so its edges stay sharp. */
const PX = 3;
/** The ground it has to walk on, in the sprite's own pixels. */
const YARD = 38;
/** How far a press moves before it's a drag. */
const DRAG = 6;
const SIDE_KEY = "observatory.cornerPet.side";
const DRAFT_KEY = "observatory.cornerPet.draft";
/** Where the draft goes and on what, when picked by hand. */
/** The assistant's question, for when its machine is away, and the one put away. */
const QUESTION_KEY = "observatory.cornerPet.question";
const HIDDEN_KEY = "observatory.cornerPet.hidden";
const PICKED_KEY = "observatory.cornerPet.picked";
interface ByHand {
  target: PetTarget | null;
  launch: (Picked & { kind: AgentKind }) | null;
}
/** Rows that show a thread's own choices to answer there: the first, so the
 *  ready and working threads still show under it. */
const ANSWERED_HERE = 1;

type Side = "left" | "right";
const kept = (key: string) => {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
};
const keep = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Kept while the app runs.
  }
};

/** What was picked for the draft that's kept; nothing without one. */
function keptPick(): ByHand {
  try {
    const p = kept(DRAFT_KEY).trim() ? (JSON.parse(kept(PICKED_KEY) || "null") as ByHand | null) : null;
    return { target: p?.target ?? null, launch: p?.launch ?? null };
  } catch {
    return { target: null, launch: null };
  }
}

/** What a thread asks you, as an answer here, until it's answered. */
function useQuestion(agentId: string | undefined, asks: readonly Asked[]): Asked | null {
  const reply = useLeadReply(agentId ?? "");
  return useMemo(() => {
    if (!agentId) return null;
    // The newest that isn't up here already, or answered from here since.
    for (const asked of [...(reply?.questions ?? [])].reverse()) {
      const answer = withoutActions(asked.text).trim();
      if (asks.some((a) => a.agentId === agentId && (a.answer === answer || a.to === answer))) continue;
      const at = asked.at * 1000;
      const given = Object.fromEntries(readCard(answer).asks.flatMap((a) => (asked.open.includes(a.n) ? [] : [[a.n, "-"]])));
      const q: Asked = { agentId, text: "Asks you", at, after: -1, answer, answeredAt: at, seen: true, given };
      if (openIn(q).length) return q;
    }
    return null;
  }, [agentId, reply, asks]);
}

const nameOf = (a: Asked) => `${a.agentId}:${a.at}`;

/** The assistant's question as last seen, while `machine` can't be reached. */
function keptQuestion(machine: string, asks: readonly Asked[]): Asked | null {
  try {
    const q = JSON.parse(kept(QUESTION_KEY) || "null") as Asked | null;
    return q?.answer && q.machine === machine && !asks.some((a) => a.answer === q.answer || a.to === q.answer) ? q : null;
  } catch {
    return null;
  }
}

/** Its lanes, in the line they fold to. */
const FOLDED: Record<Lane, string> = { needs: "need you", done: "ready", working: "working" };
const LANES: { id: Lane; label: string }[] = [
  { id: "needs", label: "Needs you" },
  { id: "done", label: "Ready" },
  { id: "working", label: "Working" },
];

/** The animal itself, on its own ticks, so the store's churn doesn't redraw it. */
const Animal = memo(function Animal({ kind, coat, mood, still }: { kind: CritterKind; coat: string; mood: PetMoodNow; still: boolean }) {
  const reduced = useReducedMotion();
  const gait = useMemo(() => ({ ...gaitFor(kind), toy: null }), [kind]);
  const colors = useMemo(() => paletteOf(coatFor(kind, coat) ?? COATS.cat[0]), [kind, coat]);
  // pixel-pets walks in points; here a frame pixel is PX.
  const unit = SCALE * SIZE[kind];
  const yard = (YARD - 27) * unit + CRITTER_W;
  const [pet, setPet] = useState<Critter>({ ...START, mode: "sit", left: 40, x: 0 });
  const now = useRef({ mood, still });
  now.current = { mood, still };

  useEffect(() => {
    if (reduced) return;
    const t = setInterval(() => {
      if (document.hidden) return;
      setPet((c) => {
        const { mood: m, still: s } = now.current;
        const party = c.mode === "party";
        // Something waiting on you keeps it looking up; while its box is
        // open, or a thread has news, it sits by you.
        const mode = party ? null : m === "needs" ? "alert" : s || m === "ready" ? "sit" : null;
        return step(mode && c.mode !== mode ? { ...c, mode, left: 40 } : mode ? { ...c, left: 40 } : c, yard, gait);
      });
    }, TICK_MS);
    return () => clearInterval(t);
  }, [reduced, gait, yard]);

  useEffect(() => onPetMood((m) => m !== "sad" && setPet((c) => react(c, m))), []);

  const name = reduced ? (mood === "needs" ? "lookUp" : "sit") : kind === "jaguar" ? (pet.detail ?? pet.frame) : pet.frame;
  const rows = (FRAMES[kind] as Record<string, string[]>)[name];
  const x = reduced ? 0 : Math.round(pet.x / unit) * PX;
  return (
    <span className="cpet-animal" style={{ transform: `translate(${x}px, ${-(pet.lift ?? 0)}px)${pet.dir === -1 && !reduced ? " scaleX(-1)" : ""}` }}>
      <PixelSprite rows={rows} colors={colors} width={27 * PX} />
    </span>
  );
});

/** What a thread runs on, in a word or two: "Codex · gpt-6.3-astra". */
function runsOn(a: Agent | undefined): string {
  if (!a) return "";
  return a.model && a.model !== "default" ? `${KIND_LABEL[a.kind]} · ${modelWord(a.model)}` : KIND_LABEL[a.kind];
}

function ThreadRow({ card, lane, agent, answerHere, onOpen }: { card: BoardCard; lane: Lane; agent: Agent | undefined; answerHere: boolean; onOpen: () => void }) {
  return (
    <li className={`cpet-row is-${lane}`}>
      <button type="button" className="cpet-open" onClick={onOpen} title={`Open ${card.thread}`}>
        <span className="cpet-dot" aria-hidden />
        <span className="cpet-name">{card.thread}</span>
        <span className="cpet-model">{runsOn(agent)}</span>
        <span className="cpet-sub">
          {[card.project, card.reason ?? card.line].filter(Boolean).join(" · ")}
        </span>
      </button>
      {answerHere && agent && <QuickAnswer agent={agent} onOpen={onOpen} compact />}
    </li>
  );
}

/** The box and the threads over it. Mounted while it's open. */
function PetBox<C>({ app, asks, onAsk, onDrop, onClose, onSaid }: { app: QuickApp<C>; asks: Asked[]; onAsk: (a: Asked, on?: { asked: Asked; picks: string }) => void; onDrop: (at: number) => void; onClose: () => void; onSaid: (note: string, ok: boolean, agentId?: string | null) => void }) {
  const state = useAppState();
  const board = useMemo(() => boardNow(), [state.agents, state.worktrees, state.projects]);
  const targets = useMemo(() => quickTargets(), [state.agents, state.worktrees, state.projects, state.prefs, state.hubs, state.selectedProject]);
  // Just after an answer, what you say next is to who gave it.
  const [text, setText] = useState(() => kept(DRAFT_KEY));
  // "1 A, 2 B" answers what's up here, however long ago that came.
  const answers = assistantAgent();
  const lead = topLeadAgent();
  const [hidden, setHidden] = useState(() => kept(HIDDEN_KEY));
  const live = useQuestion(answers && answers.agent.id !== lead?.id ? answers.agent.id : undefined, asks);
  const askedNow = live && { ...live, machine: state.machineOf[live.agentId] ?? null };
  const question = askedNow ?? (targets.away ? keptQuestion(targets.away, asks) : null);
  const nowKey = askedNow ? JSON.stringify(askedNow) : answers ? "" : null;
  useEffect(() => {
    if (nowKey !== null) keep(QUESTION_KEY, nowKey);
  }, [nowKey]);
  const leads = useQuestion(lead?.id, asks);
  // An answer given here being changed: its decision is open again.
  const [again, setAgain] = useState<{ at: number; n: number } | null>(null);
  const own = reopened(question && nameOf(question) !== hidden ? [question, ...asks] : asks, text, again);
  // The top lead's shows as you answer it, so it's never answered unseen; not while something here is open.
  const leadShown = !!leads && !own.some((a) => openIn(a).length) && !!answeredBy([leads], text);
  const shownAsks = leadShown ? [leads, ...own] : own;
  const answering = answeredBy(shownAsks, text);
  const picked = useMemo(() => (answering ? pickedIn(answering, text) : {}), [answering?.at, answering?.given, text]);
  const wrong = wrongPick(shownAsks, text);
  const asking = question && own.some((a) => a.at === question.at && a.agentId === question.agentId) ? "assistant" : leadShown ? "lead" : null;
  const from = answering?.agentId ?? talkingWith(asks);
  const talking = !from ? null : from === state.prefs.topLead?.agentId ? "lead" : "assistant";
  const [target, setTarget] = useState<PetTarget | null>(() => keptPick().target);
  const [byHand, setByHand] = useState<(Picked & { kind: AgentKind }) | null>(() => keptPick().launch);
  const [settings, setSettings] = useState<Record<string, unknown>>({});
  const [codex, setCodex] = useState<CodexModel[]>([]);
  const [busy, setBusy] = useState(false);
  const pop = useRef<HTMLElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const talks = useRef<HTMLDivElement>(null);
  useEffect(() => keep(PICKED_KEY, target || byHand ? JSON.stringify({ target, launch: byHand } satisfies ByHand) : ""), [target, byHand]);
  // The newest one asked is the one in view, or the one you're answering.
  useEffect(() => {
    const el = talks.current;
    const to = el?.querySelector<HTMLElement>(".is-answering") ?? (el?.lastElementChild as HTMLElement | null | undefined);
    if (!el || !to) return;
    const top = to.offsetTop - el.offsetTop;
    // Its choices are at its end: those are what must show.
    el.scrollTop = Math.max(top, to.classList.contains("is-answering") || to.querySelector(".cpet-choices") ? top + to.offsetHeight - el.clientHeight : top);
  }, [shownAsks.length, shownAsks[shownAsks.length - 1]?.answer, answering?.at]);
  useExit(pop, "corner-pet", POP_EXIT);
  useTopEscape(onClose);

  useEffect(() => {
    const el = box.current;
    el?.focus();
    el?.setSelectionRange(el.value.length, el.value.length);
    let live = true;
    void readSettings().then((s) => live && setSettings(s), () => {});
    void codexModels().then((m) => live && setCodex(m));
    return () => {
      live = false;
    };
  }, []);

  // A click anywhere else puts it away; its own menus are drawn elsewhere.
  useEffect(() => {
    const away = (e: globalThis.PointerEvent) => {
      const at = e.target as Element | null;
      if (!at?.closest(".cpet, .menu, .scrim")) onClose();
    };
    window.addEventListener("pointerdown", away, true);
    return () => window.removeEventListener("pointerdown", away, true);
  }, [onClose]);

  const route: PetRoute = useMemo(() => petRoute(text, targets, target, codex, talking, asking, !!answering), [text, targets, target, codex, talking, asking, !!answering]);
  const said = useMemo(() => saidLaunch(text, codex)?.launch, [text, codex]);
  const launch: SaidLaunch | (Picked & { kind: AgentKind }) | undefined = byHand ?? said;
  const kind = launch?.kind ?? defaultKind(settings);
  const starts = route.to === "idea" || route.to === "project";
  const kinds = [...new Set([...enabledKinds(settings), kind])];
  const here = targets.projects.find((p) => p.id === state.selectedProject);

  const type = (next: string) => {
    setText(next);
    keep(DRAFT_KEY, next);
  };

  // `on`: picks on an answer here, for the thread that gave it.
  const send = async (chosen?: { asked: Asked; picks: string; about: string }) => {
    const on = chosen ?? (answering && (route.to === "assistant" || route.to === "lead") ? { asked: answering, picks: pickIn(answering, text) ?? text.trim(), about: pickedWords(answering, picked) || text.trim() } : undefined);
    const to = route;
    if (busy || (!chosen && wrong) || (!on && (to.to === "nothing" || to.to === "away" || to.to === "nobody"))) return;
    setBusy(true);
    // Its place in the log is read before it's sent: a quick answer can be
    // there before the send comes back.
    const who = on ? (state.agents[on.asked.agentId] ?? null) : to.to === "assistant" ? answers?.agent : to.to === "lead" ? topLeadAgent() : null;
    const log = who ? await readLog(who).catch(() => null) : null;
    const words = on ? picksFor(log?.entries ?? [], on.asked, on.picks) : text.trim();
    const asked = who ? { agentId: who.id, machine: state.machineOf[who.id] ?? null, text: words, at: Date.now(), after: log?.entries[log.entries.length - 1]?.n ?? -1, ...(on ? { about: on.about } : {}) } : null;
    const r = on ? await answerThread(on.asked.agentId, words) : await petSend(to, words, launch as SaidLaunch | undefined, app);
    setBusy(false);
    if (r.ok) {
      if (asked) onAsk(asked, on);
      setAgain(null);
      if (!chosen) type("");
      setTarget(null);
      setByHand(null);
    }
    if (!on && (to.to === "palette" || (to.to === "open" && r.ok) || (to.to === "do" && r.ok))) onClose();
    // What it asked shows over the box, with how that's going.
    if (r.note && !(r.ok && asked)) onSaid(r.note, r.ok, r.agentId);
    box.current?.focus();
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    void send();
  };

  const chips: { label: string; to: PetTarget; on: boolean }[] = [
    { label: "New idea", to: { to: "idea" }, on: route.to === "idea" },
    ...(route.to === "project" && route.id !== here?.id ? [{ label: route.name, to: { to: "project" as const, id: route.id }, on: true }] : []),
    ...(here ? [{ label: here.name, to: { to: "project" as const, id: here.id }, on: route.to === "project" && route.id === here.id }] : []),
    ...(targets.assistant || targets.away ? [{ label: targets.assistant === TOP_LEAD ? "Top lead" : "Assistant", to: { to: "assistant" as const }, on: route.to === "assistant" || route.to === "away" }] : []),
    // By name only: a question never goes to it instead without a word.
    ...(targets.lead && targets.assistant !== TOP_LEAD ? [{ label: "Top lead", to: { to: "lead" as const }, on: route.to === "lead" }] : []),
  ];
  const empty = LANES.every((l) => !board[l.id].length);
  // As the pet's badge counts: a question here is one that needs you.
  const count = (id: Lane) => board[id].length + (id === "needs" && own.some((a) => openIn(a).length > 0) ? 1 : 0);
  const [unfolded, setUnfolded] = useState(false);
  const folded = shownAsks.length > 0 && !empty && !unfolded;
  const stopped = route.to === "assistant" && answers?.agent.status === "terminated" ? answers.agent : null;
  const open = (id: string) => {
    onClose();
    openThread(id);
  };

  return (
    <section className="cpet-pop" ref={pop} role="dialog" aria-label="Your pet">
      {/* An answer has the room: the threads fold to a line. */}
      {folded ? (
        <button type="button" className="cpet-folded" onClick={() => setUnfolded(true)}>
          <span>{LANES.flatMap((l) => (count(l.id) ? [`${count(l.id)} ${FOLDED[l.id]}`] : [])).join(" · ")}</span>
          Show
        </button>
      ) : (
      <div className="cpet-list">
        {shownAsks.length > 0 && !empty && (
          <button type="button" className="link-btn cpet-hide" onClick={() => setUnfolded(false)}>
            Hide
          </button>
        )}
        {empty && <p className="cpet-none">Nothing needs you, and nothing is running.</p>}
        {LANES.map((l) =>
          board[l.id].length ? (
            <div key={l.id} className="cpet-lane">
              <h3>
                {l.label} <span>{count(l.id)}</span>
              </h3>
              <ul>
                {board[l.id].map((c, i) => (
                  <ThreadRow key={c.id} card={c} lane={l.id} agent={state.agents[c.id]} answerHere={l.id === "needs" && i < ANSWERED_HERE} onOpen={() => open(c.id)} />
                ))}
              </ul>
            </div>
          ) : null,
        )}
      </div>
      )}
      {shownAsks.length > 0 && (
        <div className="cpet-talks" ref={talks}>
          {shownAsks.map((a, i) => (
            <PetTalk key={a.at} typed={a === answering ? picked : null} older={i < shownAsks.length - 1 && a !== answering} asked={a} lead={a.agentId === state.prefs.topLead?.agentId} busy={busy} onAnswer={(picks, about) => void send({ asked: a, picks, about })} onChange={(n) => (setAgain({ at: a.at, n }), box.current?.focus())} onOpen={onClose} onDrop={() => (question && nameOf(a) === nameOf(question) ? (setHidden(nameOf(a)), keep(HIDDEN_KEY, nameOf(a))) : a === leads ? type("") : onDrop(a.at))} />
          ))}
        </div>
      )}
      <form
        className="cpet-form"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <textarea
          ref={box}
          rows={2}
          value={text}
          readOnly={busy}
          placeholder={asking || own.some((a) => openIn(a).length) ? "Answer, or ask about it" : talking ? "Say something back, or pick where it goes" : "An idea, a task, or a question"}
          aria-label="Tell your pet"
          aria-describedby="cpet-line"
          onChange={(e) => type(e.target.value)}
          onKeyDown={onKey}
        />
        <div className="cpet-chips" role="group" aria-label="Where it goes">
          {chips.map((c) => (
            <button key={c.label} type="button" className="cpet-chip" aria-pressed={c.on && route.to !== "nothing"} onClick={() => setTarget(c.to)}>
              {c.label}
            </button>
          ))}
        </div>
        <div className="cpet-foot">
          <span className="cpet-line" id="cpet-line" role="status">
            {(route.to === "assistant" || route.to === "lead") && <LeadAvatar pet={route.to === "lead" || targets.assistant === TOP_LEAD ? petOf(state.prefs.topLead, null) : ASSISTANT_PET} size={16} />}
            {busy ? (route.to === "assistant" || route.to === "lead" ? "Sending…" : "Starting…") : stopped ? "Stopped. Your question waits until it restarts" : wrong ? wrong : answering && (route.to === "assistant" || route.to === "lead") ? `Answers: ${pickedWords(answering, picked)}` : petLine(route, targets)}
            {route.to === "assistant" && answers && !stopped && !answering && !wrong ? ` · ${runsOn(answers.agent)}` : ""}
          </span>
          {starts && (
            <span className="cpet-runs">
              <span className="cpet-agent">
                <AgentIcon agent={{ kind, custom_harness: null }} size={14} />
                <select aria-label="Agent" value={kind} onChange={(e) => setByHand({ kind: e.target.value as AgentKind })} disabled={busy}>
                  {kinds.map((k) => (
                    <option key={k} value={k}>
                      {KIND_LABEL[k]}
                    </option>
                  ))}
                </select>
                <span className="start-model-caret" aria-hidden>
                  ▾
                </span>
              </span>
              <StartModel kind={kind} settings={settings} picked={launch ?? {}} onPick={(p) => setByHand({ ...p, kind })} disabled={busy} />
            </span>
          )}
          {stopped && (
            <button type="button" className="btn" onClick={() => void restartAssistant(stopped.id)}>
              Restart
            </button>
          )}
          {((route.to === "nobody" && !route.quiet) || route.to === "away") && (
            <button type="button" className="btn" onClick={() => (route.to === "away" ? retryHub(route.machine) : (onClose(), openSettings({ tab: "Assistant", row: "assistant-home" })))}>
              {route.to === "away" ? "Check again" : targets.starting || (route.to === "nobody" && route.settings) ? "Its settings" : "Turn it on"}
            </button>
          )}
          <button type="submit" className="btn btn-primary" disabled={busy || !!wrong || route.to === "nothing" || route.to === "away" || route.to === "nobody"}>
            Send
          </button>
        </div>
      </form>
    </section>
  );
}

const MOOD_WORDS: Record<PetMoodNow, (n: number) => string> = {
  needs: (n) => `${n} ${n === 1 ? "needs" : "need"} you`,
  ready: (n) => `${n} ${n === 1 ? "thread is" : "threads are"} ready to read`,
  working: (n) => `${n} ${n === 1 ? "thread is" : "threads are"} working`,
  idle: () => "Nothing needs you",
};

export function CornerPet<C>({ app }: { app: QuickApp<C> }) {
  const state = useAppState();
  const { kind, coat } = petOf(state.prefs.topLead, null);
  const [open, setOpen] = useState(false);
  const [side, setSide] = useState<Side>(() => (kept(SIDE_KEY) === "right" ? "right" : "left"));
  const [drag, setDrag] = useState<number | null>(null);
  const press = useRef<{ x: number; moved: boolean } | null>(null);
  const [say, setSay] = useState<{ note: string; ok: boolean; open?: () => void } | null>(null);

  // The answers to what you asked here are kept over the box; one that lands
  // while it's shut is said too, and marks the pet until you've looked.
  const shown = useRef(open);
  shown.current = open;
  const talk = usePetAsks((a) => !shown.current && setSay({ note: chatPreview(a.answer, 240), ok: true, open: () => setOpen(true) }));
  // What it says goes by itself, unless it went wrong or there's more to open.
  useEffect(() => {
    if (!say?.ok) return;
    const t = setTimeout(() => setSay(null), say.open ? 20_000 : 6_000);
    return () => clearTimeout(t);
  }, [say]);

  const { asks, seeAll } = talk;
  // The assistant's question counts as one that needs you, unless you put it away.
  const helper = assistantAgent();
  const question = useQuestion(helper && helper.agent.id !== state.prefs.topLead?.agentId ? helper.agent.id : undefined, asks);
  const waits = (!!question && nameOf(question) !== kept(HIDDEN_KEY)) || asks.some((a) => openIn(a).length > 0);
  const { mood, count } = useMemo(() => {
    const board = boardNow();
    return petMood(waits ? { ...board, needs: [...board.needs, question] } : board);
  }, [state.agents, state.worktrees, state.projects, waits]);
  useEffect(() => {
    if (open) seeAll();
  }, [open, asks, seeAll]);
  const unread = asks.filter((a) => a.answer && !a.seen).length;
  const animal = useRef<HTMLButtonElement>(null);
  const from = useRef<HTMLElement | null>(null);
  const cameFrom = () => {
    const at = document.activeElement;
    if (at instanceof HTMLElement && at !== document.body && !at.closest(".cpet")) from.current = at;
    else if (at === document.body) from.current = null;
  };
  const close = useCallback(() => {
    // Back where you were typing, if the box had it; else on the pet.
    if (document.activeElement?.closest(".cpet-pop")) (from.current?.isConnected ? from.current : animal.current)?.focus({ preventScroll: true });
    setOpen(false);
  }, []);
  const onSaid = useCallback((note: string, ok: boolean, agentId?: string | null) => {
    setSay({ note, ok, ...(agentId ? { open: () => (setOpen(false), openThread(agentId)) } : {}) });
  }, []);

  // ⇧⌘P, from anywhere.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (!e.metaKey || !e.shiftKey || e.altKey || e.code !== "KeyP") return;
      e.preventDefault();
      if (shown.current) close();
      else {
        cameFrom();
        setOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);

  const down = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    if (!open) cameFrom();
    press.current = { x: e.clientX, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e: PointerEvent) => {
    const p = press.current;
    if (!p) return;
    const by = e.clientX - p.x;
    if (!p.moved && Math.abs(by) < DRAG) return;
    p.moved = true;
    setOpen(false);
    setDrag(by);
  };
  const up = (e: PointerEvent) => {
    if (press.current?.moved) {
      const next: Side = e.clientX > window.innerWidth / 2 ? "right" : "left";
      setSide(next);
      keep(SIDE_KEY, next);
      setDrag(null);
    }
  };

  const label = unread ? (unread === 1 ? "An answer for you" : `${unread} answers for you`) : MOOD_WORDS[mood](count);
  return (
    <div className={`cpet is-${side}${drag !== null ? " is-dragged" : ""}`} style={drag !== null ? { transform: `translateX(${drag}px)` } : undefined}>
      {open && <PetBox app={app} asks={asks} onAsk={talk.ask} onDrop={talk.drop} onClose={close} onSaid={onSaid} />}
      {say && drag === null && (
        <div className={`cpet-say${say.ok ? "" : " is-error"}`} role={say.ok ? "status" : "alert"}>
          <span>{say.note}</span>
          {say.open && (
            <button
              type="button"
              className="link-btn"
              onClick={() => {
                say.open?.();
                setSay(null);
              }}
            >
              Open
            </button>
          )}
          {!say.ok && (
            <button type="button" className="link-btn" onClick={() => setSay(null)}>
              Dismiss
            </button>
          )}
        </div>
      )}
      <button
        ref={animal}
        type="button"
        className="cpet-pet"
        style={{ width: YARD * PX, height: 18 * PX }}
        aria-label={`Your pet. ${label}.`}
        aria-expanded={open}
        title={`${label}. Click, or ⇧⌘P, to tell your pet something.`}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={() => {
          press.current = null;
          setDrag(null);
        }}
        onClick={() => {
          const dragged = press.current?.moved;
          press.current = null;
          if (!dragged) setOpen((o) => !o);
        }}
      >
        <Animal kind={kind} coat={coat} mood={mood} still={open} />
        {unread > 0 && (
          <span className="cpet-unread" aria-hidden>
            …
          </span>
        )}
        {(mood === "needs" || mood === "ready") && <span className={`cpet-badge is-${mood}`}>{count}</span>}
      </button>
    </div>
  );
}
