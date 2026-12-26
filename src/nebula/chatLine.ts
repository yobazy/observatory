/** What a new chat (chats.ts) is told after your words, since your own
 *  CLAUDE.md speaks of work. Left out wherever the message is shown
 *  (addedLines.ts). */
const TALK =
  "This is a chat, not a task: think it through with me in plain conversation. Keep replies short, with no status lines, cards or closing verdict. Ask one question at a time, and only when it helps. Don't build, change or run anything unless I ask. When part of it turns into real work, offer it as an `obs-do` block with a `Task:` line.";

/** What it was before a chat could offer a new project (S202): chats started then still have it. */
export const CHAT_LINE_BEFORE = TALK;
export const CHAT_LINE = `${TALK} When that work needs a project I don't have yet, offer that in the block instead, as a \`Project:\` line with just a short folder name, or the git URL when it's a repository to clone: I press it, and this chat goes on there.`;

export const withChatLine = (text: string) => `${text.trim()}\n\n${CHAT_LINE}`;
