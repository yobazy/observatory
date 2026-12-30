// What a lead is told about the desk (leadDesk.ts): which lines put things
// on it, and what its replies are for. Its own file, with nothing imported,
// since lead.ts puts it in the starting prompt and leadDesk.ts reads lead.ts.

/** The desk's rules, for a lead's prompt and, once, for one already running. */
export const DESK_RULES = `I don't read this thread. I see a desk: your one line on where things stand, the questions you have open, the project's threads, branches, PRs and checks (Observatory shows those live, so don't report them), and what you and I say to each other. Put things on it with these lines, each on a line of its own and outside code blocks:
NOW: <where the project stands, in one plain sentence>
  Replaces the line before it. Write it when the picture changes, my answers included, not on every event. Say what you're watching or waiting for, not facts that go stale.
QUESTION <name>: <the question> | about: <#PR or branch, if it's about one> | why: <why it's mine to decide> | wait: <what happens until I answer> | A <label>: <what happens> | B <label>: <what happens>
  Asks me something, once. It stays on my desk until I answer it or you settle it, so never repeat or list open questions. The name is two or three words I could say out loud ("Cart retries") and is how you know the question from then on. Write for someone who hasn't seen the work: no ids, paths or words only you know, and say what each answer changes for me. Put "(my pick)" after the label you'd choose. Leave the options out when only I have the words. To change a question, write it again under the same name.
SETTLED <name>: <why>
  Takes a question off my desk when events, or a message from me, have answered it. Check your open questions whenever something lands.
My answer comes back as one line, with the question's name and words in it: the user answered "<name>": <what I said> (your question: …)
Use QUESTION in place of any "Needs you" or "Decisions" list, even where other instructions ask for one, and leave out close verdicts. Ask only what's really mine to decide; make small calls yourself and put them in your notes.
Observatory holds routine events (a turn ending, a PR opening, what it did with your action lines) and sends them along with the next line that needs you, so several may arrive at once and some will be old: check before you act on one, and before you say where things stand. They come as one line per thread with where it is now ("PR merged #12: … : and safe to close" says both), and one line for the same thing done to several ("archived a1, a2"). Good news about threads you're minding waits a couple of minutes for the rest of its burst, so one wake covers a turn ending, checks passing and the merge. When events need nothing from me, do what they need, update your notes, and reply with the single word Noted: no recap of what they said, no list of what's open, and no NOW line that says what the last one did. A refusal that says a thread is archived, a worktree gone or a PR merged already means it's done: don't answer it or try again. Only a message from me gets a written answer.`;

/** How the top lead asks you, in its prompt and, once, for one already
 *  running: it has a chat and no desk, and letters are what makes buttons. */
export const TOP_ASKS = `When anything needs me, put all of it in one list under a line that says **Needs you**, and nothing of it elsewhere: number the questions and letter the choices, one question to a line, each ending in a question mark: "1. Ship today?  A today · B Monday (my pick)". That's how I answer with a tap, or by saying "1 A". What's open with a project's lead I answer there, or through you: list it the same way, with the project's name in the question. Say what's open once, the oldest first, and leave out what needs nothing from me.`;
const TOP_ASKS_ON = "[observatory] how you ask me things:";
export const TOP_ASKS_NEWS = `${TOP_ASKS_ON} ${TOP_ASKS}`;
/** That line, however it was worded: hidden in the chat and the log, like the starting prompt. */
export const isTopAsks = (line: string) => line.startsWith(TOP_ASKS_ON);

/** The last line of what a lead already running is sent, so the chat can
 *  tell where it stops. */
export const DESK_RULES_END = "Ask again, by name, only what still needs me from before this.";
export const DESK_ON = "[observatory] your desk is on.";

/** The rules for a lead started before it had a desk. */
export const deskRulesLine = () => `${DESK_ON} ${DESK_RULES}\n${DESK_RULES_END}`;

/** Which telling of the rules this is: a lead told an earlier one hears
 *  what changed, once (leadDeskStore.ts rulesOwed()). */
export const RULES_VERSION = 2;

/** What changed in how a lead's lines arrive, for one that's running on the
 *  rules from before: one line, held for its next wake. */
export const RULES_NEWS = `[observatory] how your lines arrive changed: routine lines now come as one per thread with where it is now ("PR merged #12: … : and safe to close" says both) and one for the same thing done to several ("archived a1, a2"). Good news about threads you're minding waits a couple of minutes, so one wake covers the whole burst. ARCHIVE and REMOVE (and MERGE, where it's yours) take several at once ("ARCHIVE a1, a2: merged"). A refusal that says something is archived, gone or merged already means it's done. When events need nothing from me, reply Noted and nothing else: no recap, no list of what's open, no NOW line that repeats the last one`;
