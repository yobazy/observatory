// Keys typed in a terminal. One on a machine that's out of reach can't take
// them, so a notice says so, rather than the keys going nowhere in silence.
import { sendInput } from "./client";
import { flash } from "./store";
import type { SessionRef } from "./types";

export function typeInto(session: SessionRef, data: string) {
  sendInput(session, data).catch((e) => flash(e instanceof Error ? e.message : String(e)));
}
