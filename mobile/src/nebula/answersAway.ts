// The answers that went as the phone was put away (decisions.ts): their
// cards have gone by the time you're back, so it says then what went.
import { outboxOf } from "./outbox";
import { sentOf } from "./cardPicks";
import { getApp, liveOf } from "./store";
import type { Keep } from "./laterSend";
import { toast, type ToastAction } from "./toast";

let went: { k: Keep; label: string }[] = [];
export const wentAway = (k: Keep, label: string) => void went.push({ k, label });

/** Back: what went, or is on its way. One that didn't says so on its card. */
export function sayWent(open: (hostId: string, agentId: string) => ToastAction["run"]) {
  const list = went.filter(({ k }) => sentOf(k.key)?.n === k.n);
  went = [];
  if (!list.length) return;
  const [{ k, label }] = list;
  const at = k.key.indexOf("/");
  const [hostId, id] = [k.key.slice(0, at), k.key.slice(at + 1)];
  const going = list.some((w) => {
    const i = w.k.key.indexOf("/");
    return outboxOf(w.k.key.slice(0, i), w.k.key.slice(i + 1)).some((o) => o.card === w.k.n && o.state !== "sent");
  });
  const verb = going ? "Sending" : "Sent";
  const name = liveOf(getApp(), hostId).world.agents[id]?.name ?? "its thread";
  if (list.length > 1) toast(`${verb} your ${list.length} answers`, undefined, !going);
  else toast(`${verb} ${label} to ${name}`, undefined, !going, { label: "Open", run: open(hostId, id) });
}
