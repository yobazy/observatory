// Give the working agent the workspace convention once with an ordinary
// reply. Never send on a timer or include information from other chats.
import { CHAT_LINE_BEFORE } from "./chatLine.ts";
import type { Entry } from "./transcript";

export const FLUID_PLAN_LINE =
  "In this Fluid workspace, keep the current multi-step plan up to date without reminders. When it changes, include a fenced obs-checklist with the same title and task wording, [x] for verified work, [ ] for pending work and [-] for dropped work. Keep open decisions as numbered questions until answered. Skip this for casual discussion or a requested exact output format.";

export function withFluidPlan(text: string, entries: readonly Pick<Entry, "kind" | "text">[]) {
  if (!text.trim() || /^\s*[!/#]/.test(text) || text.includes(FLUID_PLAN_LINE)) return text;
  if (entries.some((e) => e.kind === "you" && (e.text.includes(FLUID_PLAN_LINE) || e.text.includes(CHAT_LINE_BEFORE)))) return text;
  return text.trimEnd() + "\n\n" + FLUID_PLAN_LINE;
}
