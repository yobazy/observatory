// The browser preview's Decisions with designs to choose from
// (localStorage["mock.decisions"] = "1"), and answers that don't get there:
// localStorage["mock.send"] = "lost" types one that its thread never shows,
// "fail" can't type it. Never loaded in the app.
import type { Entry } from "./transcript";

const on = (key: string) => (typeof localStorage === "undefined" ? null : localStorage.getItem(key));
export const mockSend = () => on("mock.send");

const SHOTS = "/Users/dev/shots";
const SAYS: Record<string, string> = {
  a3: `**Three directions for the product page are ready to compare.**\n\n✅ Built in the sandbox · ⚪ Nothing committed\n\nEach one uses the same content and the store's own colours. They differ in what you see first.\n\n- A: \`${SHOTS}/photo-first.png\`\n- B: \`${SHOTS}/price-first.png\`\n- C: \`${SHOTS}/reviews-first.png\`\n\n**Needs you**\n1. Which direction should I finish?  A Photo first — one large picture, with the price under it · B Price first — the price and Buy sit beside a smaller picture · C Reviews first — opens on what customers say\n\nI'd pick **1A**.\n\n**🟠 Keep open:** waiting on your pick.`,
  i1: `**The winter sale needs a banner, on phones and on wide screens.**\n\n✅ Both drawn · ⚪ Nothing committed\n\n**Needs you**\n1. Where should the sale show?  A On the product page, for phones — it sits over the picture \`${SHOTS}/phone-sheet.png\` · B Across the shop front — a wide band above everything \`${SHOTS}/wide-banner.png\`\n2. Start it on Friday?  A Yes (recommended) — the discount codes are ready · B Wait for Monday — the team is in if something breaks\n\n**🟠 Keep open:** waiting on your pick.`,
};

/** `entries`, with its last reply's words changed for the scene. */
export function decisionScene(id: string, entries: Entry[]): Entry[] {
  const text = on("mock.decisions") ? SAYS[id] : undefined;
  const at = text ? entries.map((e) => e.kind).lastIndexOf("claude") : -1;
  return at < 0 ? entries : entries.map((e, i) => (i === at ? { ...e, text: text! } : e));
}
