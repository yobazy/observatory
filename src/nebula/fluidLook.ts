// Live design trials are data only. A reply cannot inject CSS, navigate
// or run code. Even a valid suggestion must be for a mark sent from here.
export interface Look {
  work: number;
  text: number;
  side: "left" | "right";
  shelf: "compact" | "roomy";
}
export const standard: Look = { work: 56, text: 16, side: "left", shelf: "roomy" };

export function readLook(raw: string): Look | null {
  try {
    const a = JSON.parse(raw);
    const { work, text, side, shelf } = a;
    if (
      Object.keys(a).length !== 4 ||
      !Number.isInteger(work) ||
      work < 36 ||
      work > 68 ||
      !Number.isInteger(text) ||
      text < 13 ||
      text > 24 ||
      !["left", "right"].includes(side) ||
      !["compact", "roomy"].includes(shelf)
    )
      return null;
    return { work, text, side, shelf };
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
    "Feedback from Observatory Fluid. Inspect moment.json" +
      (screenshot ? " and the " + (boxed ? "marked " : "") + "screenshot" : "") +
      " in " +
      dir +
      ".",
    "My feedback: " + note,
    "If this is about the Fluid layout, propose a reversible instant preview by returning these two lines with the values adjusted. Plain text, no Markdown. Work width is 36–68 percent, text 13–24 px (integers), side left/right, shelf compact/roomy.",
    "Fluid trial " + id,
    JSON.stringify(look),
    "If these settings cannot address it, say so and suggest a concrete change. Do not change code or publish based on a preview request alone.",
  ].join("\n");
}
