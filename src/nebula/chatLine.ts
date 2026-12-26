/** What a new chat (chats.ts) is told after your words, since your own
 *  CLAUDE.md speaks of work. Left out wherever the message is shown
 *  (addedLines.ts). */
export const CHAT_LINE =
  "This is a chat, not a task: think it through with me in plain conversation. Keep replies short, with no status lines, cards or closing verdict. Ask one question at a time, and only when it helps. Don't build, change or run anything unless I ask. When part of it turns into real work, offer it as an `obs-do` block with a `Task:` line.";

export const withChatLine = (text: string) => `${text.trim()}\n\n${CHAT_LINE}`;
