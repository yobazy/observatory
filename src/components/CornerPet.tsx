// Your pet, in the window's bottom corner on every page (S157). It shows what
// matters most across your threads, and a click opens its box: say what you
// want, and the line under it says where that goes and which agent and model
// it runs on, before you send. Over the box are the threads that need you,
// then the ready ones, then the ones at work. It's the top lead's animal, and
// it's never a model: those belong to the threads (cornerPet.ts).
import { memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { COATS, coatFor, FRAMES, SIZE, type CritterKind } from "../vendor/pixel-pets/frames.ts";
import { CRITTER_W, gaitFor, react, SCALE, START, step, TICK_MS, type Critter } from "../vendor/pixel-pets/brain.ts";
import { answerTo, petLine, petMood, petRoute, saidLaunch, type Asked, type CodexModel, type PetMoodNow, type PetRoute, type PetTarget, type SaidLaunch } from "../nebula/cornerPet";
import { codexModels, petSend } from "../nebula/cornerPetSend";
import { onPetMood } from "../nebula/delight";
import { readSettings } from "../nebula/client";
import { defaultKind, enabledKinds, KIND_LABEL } from "../nebula/harnesses";
import { modelWord } from "../nebula/inspectorThread";
import { withoutActions } from "../nebula/leadActions";
import { readLog } from "../nebula/leadCalls";
import { petOf } from "../nebula/leadChat";
import { boardNow, openThread } from "../nebula/miniBoardBridge";
import type { BoardCard, Lane } from "../nebula/miniBoard";
import { assistantAgent, openAssistant, quickTargets, type QuickApp } from "../nebula/quickEntryBridge";
import { useReducedMotion } from "../nebula/reducedMotion";
import type { Picked } from "../nebula/startModel";
import { useAppState } from "../nebula/store";
import type { Agent, AgentKind } from "../nebula/types";
import { AgentIcon } from "./AgentIcon";
import { paletteOf, PixelSprite } from "./Pet";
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
function PetBox<C>({ app, onClose, onSaid }: { app: QuickApp<C>; onClose: () => void; onSaid: (note: string, ok: boolean, asked: Asked | null, agentId?: string | null) => void }) {
  const state = useAppState();
  const board = useMemo(() => boardNow(), [state.agents, state.worktrees, state.projects]);
  const targets = useMemo(() => quickTargets(), [state.agents, state.worktrees, state.projects, state.prefs, state.selectedProject]);
  const [text, setText] = useState(() => kept(DRAFT_KEY));
  const [target, setTarget] = useState<PetTarget | null>(null);
  const [byHand, setByHand] = useState<(Picked & { kind: AgentKind }) | null>(null);
  const [settings, setSettings] = useState<Record<string, unknown>>({});
  const [codex, setCodex] = useState<CodexModel[]>([]);
  const [busy, setBusy] = useState(false);
  const pop = useRef<HTMLElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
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

  const route: PetRoute = useMemo(() => petRoute(text, targets, target, codex), [text, targets, target, codex]);
  const said = useMemo(() => saidLaunch(text, codex)?.launch, [text, codex]);
  const launch: SaidLaunch | (Picked & { kind: AgentKind }) | undefined = byHand ?? said;
  const kind = launch?.kind ?? defaultKind(settings);
  const starts = route.to === "idea" || route.to === "project" || route.to === "nothing";
  const kinds = [...new Set([...enabledKinds(settings), kind])];
  const answers = assistantAgent();
  const here = targets.projects.find((p) => p.id === state.selectedProject);

  const type = (next: string) => {
    setText(next);
    keep(DRAFT_KEY, next);
  };

  const send = async () => {
    if (busy || route.to === "nothing") return;
    setBusy(true);
    // Before it's sent, and in whole seconds as log times are: a quick answer
    // can be in the log before the send comes back.
    const asked = route.to === "assistant" && answers ? { agentId: answers.agent.id, text: text.trim(), at: Math.floor(Date.now() / 1000) } : null;
    const r = await petSend(route, text.trim(), launch as SaidLaunch | undefined, app);
    setBusy(false);
    if (r.ok) {
      type("");
      setTarget(null);
      setByHand(null);
    }
    if (route.to === "palette" || (route.to === "do" && r.ok)) onClose();
    if (r.note) onSaid(r.note, r.ok, r.ok ? asked : null, r.agentId);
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
    ...(targets.assistant ? [{ label: `Ask ${targets.assistant}`, to: { to: "assistant" as const }, on: route.to === "assistant" }] : []),
  ];
  const empty = LANES.every((l) => !board[l.id].length);
  const open = (id: string) => {
    onClose();
    openThread(id);
  };

  return (
    <section className="cpet-pop" ref={pop} role="dialog" aria-label="Your pet">
      <div className="cpet-list">
        {empty && <p className="cpet-none">Nothing needs you, and nothing is running.</p>}
        {LANES.map((l) =>
          board[l.id].length ? (
            <div key={l.id} className="cpet-lane">
              <h3>
                {l.label} <span>{board[l.id].length}</span>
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
          placeholder="An idea, a task, or a question"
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
            {busy ? "Starting…" : petLine(route, targets)}
            {route.to === "assistant" && answers ? ` · ${runsOn(answers.agent)}` : ""}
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
          <button type="submit" className="btn btn-primary" disabled={busy || route.to === "nothing"}>
            Send
          </button>
        </div>
      </form>
    </section>
  );
}

const MOOD_WORDS: Record<PetMoodNow, (n: number) => string> = {
  needs: (n) => `${n} ${n === 1 ? "thread needs" : "threads need"} you`,
  ready: (n) => `${n} ${n === 1 ? "thread is" : "threads are"} ready to read`,
  working: (n) => `${n} ${n === 1 ? "thread is" : "threads are"} working`,
  idle: () => "Nothing needs you",
};

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

export function CornerPet<C>({ app }: { app: QuickApp<C> }) {
  const state = useAppState();
  const { kind, coat } = petOf(state.prefs.topLead, null);
  const [open, setOpen] = useState(false);
  const [side, setSide] = useState<Side>(() => (kept(SIDE_KEY) === "right" ? "right" : "left"));
  const [drag, setDrag] = useState<number | null>(null);
  const press = useRef<{ x: number; moved: boolean } | null>(null);
  const [say, setSay] = useState<{ note: string; ok: boolean; open?: () => void } | null>(null);
  const { mood, count } = useMemo(() => petMood(boardNow()), [state.agents, state.worktrees, state.projects]);

  // The assistant's answer to what you asked here, said by the pet once its
  // turn is over. Read each time its thread moves, and once more a little
  // later: a turn's last words can reach the log after it shows finished.
  const [asked, setAsked] = useState<Asked | null>(null);
  const answering = asked ? state.agents[asked.agentId] : undefined;
  useEffect(() => {
    if (!asked || !answering || answering.status === "running") return;
    let live = true;
    const read = () =>
      void readLog(answering)
        .then((log) => {
          const words = log && live ? withoutActions(answerTo(log.entries, asked) ?? "").trim() : "";
          if (!words) return;
          setSay({ note: clip(words, 280), ok: true, open: () => openAssistant(asked.agentId) });
          setAsked(null);
        })
        .catch(() => {});
    read();
    const t = setTimeout(read, 4000);
    return () => {
      live = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked, answering?.status, answering?.status_changed_at]);

  // What it says goes by itself, unless it went wrong or there's more to open.
  useEffect(() => {
    if (!say?.ok) return;
    const t = setTimeout(() => setSay(null), say.open ? 20_000 : 6_000);
    return () => clearTimeout(t);
  }, [say]);

  const close = useCallback(() => setOpen(false), []);
  const onSaid = useCallback((note: string, ok: boolean, to: Asked | null, agentId?: string | null) => {
    setSay({ note, ok, ...(agentId ? { open: () => openThread(agentId) } : {}) });
    if (to) setAsked(to);
  }, []);

  const down = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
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

  const label = MOOD_WORDS[mood](count);
  return (
    <div className={`cpet is-${side}${drag !== null ? " is-dragged" : ""}`} style={drag !== null ? { transform: `translateX(${drag}px)` } : undefined}>
      {open && <PetBox app={app} onClose={close} onSaid={onSaid} />}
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
                setOpen(false);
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
        type="button"
        className="cpet-pet"
        style={{ width: YARD * PX, height: 18 * PX }}
        aria-label={`Your pet. ${label}.`}
        aria-expanded={open}
        title={`${label}. Click to tell your pet something.`}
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
        {(mood === "needs" || mood === "ready") && <span className={`cpet-badge is-${mood}`}>{count}</span>}
      </button>
    </div>
  );
}
