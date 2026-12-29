// Replies can describe a design, never supply executable code, CSS or links.
export interface Look {
  work: number;
  text: number;
  side: "left" | "right";
  shelf: "compact" | "roomy";
  header: "full" | "quiet";
  motion: "standard" | "flow";
  art: number;
  focus: "all" | "one";
}

export const standard: Look = {
  work: 56, text: 16, side: "left", shelf: "roomy",
  header: "full", motion: "standard", art: 92, focus: "all",
};
const inRange = (v: number, min: number, max: number) => Number.isInteger(v) && v >= min && v <= max;

export function readLook(raw: string): Look | null {
  try {
    const a = JSON.parse(raw);
    if (!a || typeof a !== "object" || Array.isArray(a) || Object.keys(a).some((k) => !Object.hasOwn(standard, k))) return null;
    const { work, text, side, shelf } = a;
    // Migrate a saved four-setting layout without resetting the user's desk.
    const next: Look = { ...standard, ...a };
    if (!inRange(work, 36, 68) || !inRange(text, 13, 24) || !["left", "right"].includes(side) ||
        !["compact", "roomy"].includes(shelf) || !["full", "quiet"].includes(next.header) ||
        !["standard", "flow"].includes(next.motion) || !inRange(next.art, 55, 100) ||
        !["one", "all"].includes(next.focus)) return null;
    return next;
  } catch {
    return null;
  }
}

export function proposedLook(reply: string, id: string) {
  if (!/^[a-z0-9-]{8,64}$/.test(id)) return null;
  const lines = reply.split(/\r?\n/);
  const i = lines.indexOf("Fluid trial " + id);
  return i < 0 ? null : readLook(lines[i + 1]);
}

export function trialPrompt(dir: string, note: string, boxed: boolean, screenshot: boolean, id: string, look: Look) {
  return [
    dir ? "Feedback from Observatory Fluid. Inspect moment.json" +
      (screenshot ? " and the " + (boxed ? "marked " : "") + "screenshot" : "") + " in " + dir + "."
      : "Refine the current live Observatory Fluid preview in this conversation.",
    "My feedback: " + note,
    "Propose a reversible preview by returning these two lines with the values adjusted. Plain text, no Markdown. Keep unaffected settings.",
    "Home header full/quiet (actions under More), motion standard/flow (open from the item), art 55–100 percent, focus all/one thread per page. Thread work width 36–68 percent, work text 13–24 px, side left/right, shelf compact/roomy. All numbers integers.",
    "Fluid trial " + id,
    JSON.stringify(look),
    "If these settings cannot address it, instead return a line saying 'Fluid change " + id + "' then explain what requires code. Do not change code or publish based on a preview request alone.",
  ].join("\n");
}
