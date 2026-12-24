// How a reply is getting on in a thread on the phone (S106), read by the
// desktop's own arrivalPhase (S102): Seen under your message, the pill's
// word, the reply landing. The message it follows is the one you just sent
// (the outbox's newest), kept after the outbox lets it go so the reply can
// be seen landing, or, with none sent from here, your last message while
// its turn runs. A light tap when the reply lands, only with this thread on
// screen and the app in front.
import { useCallback, useEffect, useRef } from "react";
import { AppState } from "react-native";
import { useFocusEffect } from "expo-router";
import { arrivalPhase, type Arrival, type Phase, type Sent } from "@shared/nebula/arrival";
import { heldAtPrompt, type Entry } from "@shared/nebula/transcript";
import type { Agent } from "@shared/nebula/types";
import type { OutItem } from "./outbox";
import { haptic } from "@/lib/haptics";

/** On its way: what came before landing. */
const GOING = new Set<Phase>(["sending", "seen", "getting-ready", "thinking", "working"]);

/** A reply drawn within this long of first showing comes in with its rise;
 *  drawn again later (scrolled back to), it's simply there. */
const FRESH_MS = 1_200;

/** The arrival, and which message it now follows. `kept` is the message
 *  followed last time; `out` the outbox's newest for this thread. A newer
 *  message of yours in the log (sent from the Mac) takes over from a kept
 *  one; with nothing sent from here, a turn under way follows your last
 *  message, and keeps following it once the turn ends, so it lands. */
export function followArrival(entries: readonly Entry[], status: string, kept: Sent | null, out: OutItem | undefined, now = Date.now()): { arrival: Arrival; sent: Sent | null } {
  let sent: Sent | null = out ? { after: out.after, at: out.at, delivered: out.state === "sent" } : kept;
  let arrival = arrivalPhase(entries, status, sent);
  // Edit or Cancel took an undelivered message out before it reached the log.
  if (!out && sent && !sent.delivered && arrival.message === null) {
    sent = null;
    arrival = arrivalPhase(entries, status, null);
  }
  const lastYou = [...entries].reverse().find((e) => e.kind === "you")?.n;
  if (sent && !out && arrival.message !== null && lastYou !== undefined && lastYou > arrival.message) {
    sent = null;
    arrival = arrivalPhase(entries, status, null);
  }
  if (!sent && arrival.message !== null && GOING.has(arrival.phase)) sent = { after: arrival.message - 1, at: arrival.since ?? now, delivered: true };
  return { arrival, sent };
}

/** The waiting bubble shows while it works on your message (S111): past
 *  Getting ready, and not right after something it said (that's the reply
 *  the bubble became). */
export function waitingDots(arrival: Arrival, entries: readonly Pick<Entry, "n" | "kind">[]): boolean {
  if (arrival.phase !== "thinking" && arrival.phase !== "working") return false;
  const last = entries[entries.length - 1];
  return !(last && last.kind === "claude" && arrival.message !== null && last.n > arrival.message);
}

export interface ThreadArrival {
  arrival: Arrival;
  /** Its turn is under way: running, and not at rest on a turn the log says ended. */
  going: boolean;
  /** Whether entry `n` has just come in, to draw it landing. */
  fresh(n: number): boolean;
}

export function useArrival(agent: Pick<Agent, "status" | "status_changed_at">, entries: readonly Entry[] | undefined, turnEndedAt: number | null | undefined, out: readonly OutItem[]): ThreadArrival {
  const list = entries ?? [];
  // A turn whose end the log shows is over, though subagents keep the daemon saying running.
  const status = heldAtPrompt(agent, turnEndedAt) ? "finished" : agent.status;
  const kept = useRef<Sent | null>(null);
  const { arrival, sent } = followArrival(list, status, kept.current, out[out.length - 1]);
  kept.current = sent;

  // On screen: focused, and the app in front.
  const focused = useRef(false);
  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      return () => {
        focused.current = false;
      };
    }, []),
  );

  // Landed, after it was seen on its way here: one tap, once per message.
  const was = useRef<Phase>(arrival.phase);
  const tapped = useRef<number | null>(null);
  const replied = arrival.message !== null && list.some((e) => e.kind === "claude" && e.n > arrival.message!);
  useEffect(() => {
    const before = was.current;
    was.current = arrival.phase;
    if (arrival.phase !== "landed" || !GOING.has(before) || !replied || tapped.current === arrival.message) return;
    tapped.current = arrival.message;
    if (focused.current && AppState.currentState === "active") haptic.press();
  }, [arrival.phase, arrival.message, replied]);

  // What's new since the thread opened, and when each was first drawn.
  const known = useRef<number | null>(null);
  const seenAt = useRef(new Map<number, number>());
  if (entries && known.current === null) known.current = list.length ? list[list.length - 1].n : -1;
  const at = Date.now();
  for (const e of list) if (known.current !== null && e.n > known.current && !seenAt.current.has(e.n)) seenAt.current.set(e.n, at);
  const fresh = (n: number) => {
    const t = seenAt.current.get(n);
    return t !== undefined && Date.now() - t < FRESH_MS;
  };
  return { arrival, going: status === "running", fresh };
}
