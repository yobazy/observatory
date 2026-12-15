// Done (markDone.ts, S127) against the app as it is at the click: shared by
// a row's dot (SessionRow.tsx) and ⌘K's "mark this done" (PaletteDo.tsx).
import { flash, getState, setState } from "../nebula/store";
import { request } from "../nebula/client";
import { asksNow } from "../nebula/decisions";
import { afterClosing } from "../nebula/recentThreads";
import type { DoneDeps } from "../nebula/markDone";
import { selectAgent } from "./selectAgent";

export const doneDeps: DoneDeps = {
  now: (id: string) => {
    const s = getState();
    const a = s.agents[id];
    return a ? { agent: a, extras: { asks: asksNow(a), queued: !!s.queue[id]?.length } } : null;
  },
  request: (variant: string, body: { id: string }) => request(variant, body),
  flash,
  openId: () => {
    const sel = getState().selectedSession;
    return sel && "Agent" in sel ? sel.Agent : null;
  },
  moveOn: () => setState(afterClosing),
  open: (id: string) => {
    const a = getState().agents[id];
    if (a) selectAgent(a);
  },
};
