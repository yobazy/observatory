// The phone's end of the assistant moving the app (S175): it tells the
// assistant's serve that it's here and what you send, answers what the serve
// asks, and goes to the place, ringed, with Back. The desktop's is
// src/nebula/appMove.ts; the rules are shared (@shared/nebula/appDrive).
import { useSyncExternalStore } from "react";
import { router } from "expo-router";
import { answerAsks } from "@shared/nebula/appAsks";
import { appState, mayMove, openAnswer, plainGo, readAct, readAsk, TOO_LATE, type AppAct, type Place } from "@shared/nebula/appDrive";
import { onTheMac, placeHref } from "./appPlaces";
import { HERE, lastTouch, lastWrote, mover, tellServe, undoAct } from "./appSaid";
import { announce, dropToast, toast } from "./toast";

const BACK_MS = 8_000;

// ---- the button for a place it didn't go to, and the ring round one it did ----

let button: Place | null = null;
let arrivals = 0;
const subs = new Set<() => void>();
const listen = (f: () => void) => (subs.add(f), () => void subs.delete(f));
const changed = () => subs.forEach((f) => f());
export const usePlaceButton = () => useSyncExternalStore(listen, () => button, () => button);
/** Goes up each time it went somewhere. */
export const useArrivals = () => useSyncExternalStore(listen, () => arrivals, () => arrivals);

/** Go to `p`, and offer the way back. False when the phone has no screen for it. */
export function goPlace(p: Place): boolean {
  const now = mover();
  const at = now && placeHref(p, now.machines);
  if (!now || !at) return false;
  const from = now.path;
  // From a screen over the tabs too (the assistant's chat): back down to the one there is.
  if (at.tab) router.dismissTo(at.href);
  else router.push(at.href);
  button = null;
  arrivals++;
  changed();
  toast(`Opened ${p.name}`, BACK_MS, undefined, { label: "Back", run: () => (at.tab || !router.canGoBack() ? router.navigate(from as "/") : router.back()) });
  return true;
}

/** Go where `text` plainly says, without asking the assistant. */
export function goPlainly(text: string): boolean {
  const now = mover();
  const p = now && plainGo(text, now.world);
  return !!p && goPlace(p);
}

/** What it says while Undo is there, by act: the toast outlasts it otherwise. */
const lines = new Map<number, string>();

/** What it's writing to a thread for you, with Undo while that's there. */
function acting(it: AppAct, hostId: string) {
  if ("acted" in it) {
    const { id, line, ok } = it.acted;
    const was = lines.get(id);
    lines.delete(id);
    if (was) dropToast(was);
    announce(line);
    return toast(line, ok ? 3_000 : 6_000, ok || undefined);
  }
  const { id, line, ms } = it.act;
  lines.set(id, line);
  toast(line, ms, undefined, { label: "Undo", run: () => void undoAct(hostId, id).then((ok) => ok || toast(TOO_LATE)) });
}

/** Does what the assistant's serve on `hostId` asks (conns.ts hears it). */
function answer(hostId: string | null, raw: unknown) {
  const act = hostId ? readAct(raw) : null;
  if (act) return acting(act, hostId!);
  const got = readAsk(raw);
  const now = mover();
  if (!got || !now || !hostId) return;
  const wrote = lastWrote();
  const did = (answer: unknown) => void tellServe(hostId, { did: { id: got.id, device: HERE.device, answer } });
  if (got.ask.ask === "state") return did(appState({ screen: now.path, world: now.world, waiting: now.waiting, prs: [] }));
  // Sending from Home can open the chat itself.
  const screen = now.path === "/chat" && wrote ? wrote.screen : now.path;
  const out = openAnswer(got.ask, now.world, mayMove(wrote, { at: Date.now(), touchedAt: lastTouch(), screen }));
  const p = out.go ?? out.button;
  if (p && !placeHref(p, now.machines)) return did({ err: onTheMac(p) });
  did(out.answer);
  if (out.go) goPlace(out.go);
  else if (out.button) {
    button = out.button;
    changed();
  }
}

answerAsks(answer);
