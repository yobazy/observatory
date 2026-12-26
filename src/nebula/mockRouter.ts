// Dispatch's router in the browser preview, which has no CLI to run.
import type { IndexEntry } from "./threadIndex.ts";
import type { OpenSession, RouterCard, RouterItem } from "./router.ts";

/** A made-up reply for the preview (`npm run dev`), which has no CLI to
 *  run: the items spread over targets, the first two merged, one left
 *  unsure, wrapped in prose and a fence the way models often answer. An item
 *  saying "router error" makes the reply unreadable, to try Retry with. */
export function previewReply(items: RouterItem[], cards: RouterCard[], sessions: OpenSession[], past: IndexEntry[] = []): string {
  if (items.some((i) => /router error/i.test(i.text))) return "Sorry, I can't help with that.";
  const projects = cards.filter((c) => !c.projectId.startsWith("folder:"));
  const tasks = [];
  // A list that says where most of it goes: each item to the project it names,
  // and the rest to you.
  const plain = (s: string) => s.toLowerCase().replace(/[-_]/g, " ");
  const named = items.map((i) => projects.find((c) => plain(i.text).includes(plain(c.name))));
  if (named.filter(Boolean).length > items.length / 2) {
    const sorted = items.map((i, n) => {
      const to = named[n];
      const where = to ? { target: "project", projectId: to.projectId, mode: "new_worktree" } : { target: "you" };
      return { sourceItemIds: [i.id], text: i.text, ...where, confidence: 0.9 };
    });
    return `\`\`\`json\n${JSON.stringify({ tasks: sorted }, null, 2)}\n\`\`\`\n`;
  }
  let rest = items;
  if (items.length >= 2 && projects[0]) {
    const p = projects[0];
    tasks.push({
      sourceItemIds: [items[0].id, items[1].id],
      text: `${items[0].text}, then ${items[1].text}`,
      target: "project",
      projectId: p.projectId,
      mode: p.policy === "shared" ? "existing_worktree" : "new_worktree",
      ...(p.policy === "shared" && p.mainWorktreeId ? { worktreeId: p.mainWorktreeId } : {}),
      ...(p.skills[0] ? { skill: p.skills[0] } : {}),
      confidence: 0.85,
    });
    rest = items.slice(2);
  }
  rest.forEach((i, n) => {
    const s = sessions[n % Math.max(sessions.length, 1)];
    const pick = n % 4;
    const p = past[n];
    if (pick === 0 && p) {
      tasks.push({ sourceItemIds: [i.id], text: i.text, target: "project", projectId: p.projectId, mode: "existing_chat", sessionId: p.id, confidence: 0.8 });
    } else if (pick === 0 && s) {
      tasks.push({ sourceItemIds: [i.id], text: i.text, target: "project", projectId: s.projectId, mode: "existing_chat", sessionId: s.id, confidence: 0.7, question: `Follow up in “${s.name}”, or start fresh?` });
    } else if (pick === 1) {
      tasks.push({ sourceItemIds: [i.id], text: i.text, target: "project", projectId: projects[1]?.projectId, mode: "new_worktree", confidence: 0.3 });
    } else if (pick === 2) {
      tasks.push({ sourceItemIds: [i.id], text: i.text, target: "home", confidence: 0.9 });
    } else {
      tasks.push({ sourceItemIds: [i.id], text: i.text, target: "you", confidence: 0.8 });
    }
  });
  return `Here's the plan:\n\n\`\`\`json\n${JSON.stringify({ tasks }, null, 2)}\n\`\`\`\n`;
}
