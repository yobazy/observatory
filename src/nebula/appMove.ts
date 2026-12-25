// The desktop's end of the assistant moving the app (S175, appDrive.ts): it
// tells the assistant's serve that it's here and what you send, answers what
// the serve asks, and goes to the place, tinted, with Back. The main window
// only: Quick entry and a thread's own window have no pages to go to.
import { useEffect, useRef, useSyncExternalStore } from "react";
import { listen } from "@tauri-apps/api/event";
import { IS_WEB } from "../web/platform";
import { answerAsks, hearAsk } from "./appAsks.ts";
import { APP_EVENT, appState, mayMove, openAnswer, plainGo, readAct, readAsk, TOO_LATE, type AppAct, type Place, type StateIn } from "./appDrive.ts";
import { HERE, lastWrote, screenOf, tellServe, undoAct } from "./appSaid";
import { assistantNow } from "./assistantHere";
import { isPreview } from "./client";
import type { Action } from "./intent.ts";
import { runAction, type DoDeps, type DoResult } from "./intentRun.ts";
import { intentWorld } from "./intentWorld";
import { useWaitingNow } from "./laterStore";
import { dur } from "./reducedMotion.ts";
import { flash, getState, setState, useAppState, type State } from "./store";

/** How long Back is offered. */
const BACK_MS = 8_000;

let touchedAt = 0;

// ---- the button for a place it didn't go to ----

let button: Place | null = null;
const listeners = new Set<() => void>();
const setButton = (p: Place | null) => {
  button = p;
  listeners.forEach((l) => l());
};
export const usePlaceButton = () => useSyncExternalStore((l) => (listeners.add(l), () => void listeners.delete(l)), () => button);

// ---- going there ----

let run: ((a: Action) => Promise<DoResult>) | null = null;

/** Tint what holds the place once it's drawn. A settings row tints itself. */
function tint(p: Place) {
  if (p.to.kind === "settings" && p.to.row) return;
  requestAnimationFrame(() => {
    const el = document.querySelector<HTMLElement>(getState().view === "sessions" ? ".column-terminal" : ".view-stage:not([data-ghost]) > *");
    if (!el) return;
    delete el.dataset.arrived;
    void el.offsetWidth;
    el.dataset.arrived = "";
    setTimeout(() => delete el.dataset.arrived, 3_000 + dur("exit"));
  });
}

/** Go to `p`, and offer the way back. */
export function goPlace(p: Place): boolean {
  if (!run) return false;
  const { view, selectedSession, selectedProject, settingsTab, settingsProject } = getState();
  void run({ kind: "navigate", to: p.to }).then((r) => {
    if (!r.ok) return flash(r.note ?? `Couldn't open ${p.name}`);
    tint(p);
    flash(`Opened ${p.name}`, BACK_MS, { label: "Back", run: () => setState({ view, selectedSession, selectedProject, settingsTab, settingsProject, settingsRow: null }) });
  });
  setButton(null);
  return true;
}

/** Go where `text` plainly says, without asking the assistant. */
export function goPlainly(text: string): boolean {
  const p = plainGo(text, intentWorld(getState()));
  return !!p && goPlace(p);
}

const PAGE: Partial<Record<State["view"], string>> = { inbox: "Decisions", sessions: "the open thread" };

/** What it's writing to a thread for you, with Undo while that's there. */
function acting(it: AppAct, machine: string | null) {
  if ("acted" in it) return flash(it.acted.line, it.acted.ok ? 4_000 : BACK_MS);
  const { id, line, ms } = it.act;
  flash(line, ms, { label: "Undo", run: () => void undoAct(machine, id).then((ok) => ok || flash(TOO_LATE)) });
}

function answer(raw: unknown, machine: string | null, waiting: StateIn["waiting"]) {
  const act = readAct(raw);
  if (act) return acting(act, machine);
  const got = readAsk(raw);
  if (!got) return;
  const { id, ask } = got;
  const s = getState();
  const world = intentWorld(s);
  const did = (a: unknown) => void tellServe(machine, { did: { id, device: HERE.device, answer: a } });
  if (ask.ask === "state") {
    const prs = Object.entries(s.prs).flatMap(([wt, p]) =>
      p.kind === "found" && (p.pr.state === "open" || p.pr.state === "draft")
        ? [{ project: s.projects[s.worktrees[wt]?.project_id]?.name ?? "", number: p.pr.number, title: p.pr.title, state: p.pr.state, checks: p.pr.checks, branch: s.worktrees[wt]?.branch }]
        : [],
    );
    return did(appState({ screen: s.view === "settings" ? `Settings › ${s.settingsTab}` : (PAGE[s.view] ?? s.view), world, waiting, prs }));
  }
  const wrote = lastWrote();
  // The send itself can have opened its chat (Quick entry's ⌘↵).
  const inChat = s.view === "sessions" && !!s.selectedSession && "Agent" in s.selectedSession && s.selectedSession.Agent === assistantNow(s)?.agent.id;
  const out = openAnswer(ask, world, mayMove(wrote, { at: Date.now(), touchedAt, screen: inChat && wrote ? wrote.screen : screenOf(s) }));
  did(out.answer);
  if (out.go) goPlace(out.go);
  else if (out.button) {
    const p = out.button;
    // No chat on screen to hold the button (you wrote from the pet's box).
    if (!listeners.size) flash(`${p.name} is ready to open`, BACK_MS, { label: "Open", run: () => goPlace(p) });
    setButton(p);
  }
}

/** Says this app is here, and does what the assistant asks of it. Mounted
 *  once, with the app. */
export function useAppMove<C>(make: () => DoDeps<C>) {
  const s = useAppState();
  const to = assistantNow(s);
  const machine = to?.machine ?? null;
  const up = !!to && !isPreview() && (IS_WEB && !machine ? s.link.state === "connected" : !!machine && s.hubs[machine]?.state === "connected");
  const { now } = useWaitingNow();
  const waits = useRef<StateIn["waiting"]>(null);
  waits.current =
    now?.map((w) => {
      const wt = s.worktrees[w.agent.worktree_id];
      return { w, project: s.projects[wt?.project_id ?? ""]?.name ?? "", machine: s.machineOf[w.agent.id] ?? null };
    }) ?? null;
  useEffect(() => {
    run = (a) => runAction(a, make());
  });
  useEffect(() => {
    if (up) void tellServe(machine, { here: HERE });
  }, [up, machine, s.epoch]);
  useEffect(() => {
    answerAsks((from, raw) => answer(raw, from, waits.current));
    // The web app's own server; another machine's comes through hubs.ts.
    const off = IS_WEB && !isPreview() ? listen<unknown>(APP_EVENT, (e) => hearAsk(null, e.payload)) : null;
    const touched = () => void (touchedAt = Date.now());
    const kinds = ["pointerdown", "keydown", "wheel"] as const;
    for (const k of kinds) window.addEventListener(k, touched, { capture: true, passive: true });
    return () => {
      answerAsks(null);
      void off?.then((f) => f());
      for (const k of kinds) window.removeEventListener(k, touched, { capture: true });
    };
  }, []);
}
