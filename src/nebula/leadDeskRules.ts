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
Observatory holds routine events (a turn ending, a PR opening, what it did with your action lines) and sends them along with the next line that needs you, so several may arrive at once and some will be old: check before you act on one, and before you say where things stand. They come as one line per thread with where it is now ("PR merged #12: … : and safe to close" says both), and one line for the same thing done to several ("archived a1, a2"). When events need nothing from me, do what they need, update your notes, and reply with the single word Noted. Only a message from me gets a written answer.`;

/** The last line of what a lead already running is sent, so the chat can
 *  tell where it stops. */
export const DESK_RULES_END = "Ask again, by name, only what still needs me from before this.";
export const DESK_ON = "[observatory] your desk is on.";

/** The rules for a lead started before it had a desk. */
export const deskRulesLine = () => `${DESK_ON} ${DESK_RULES}\n${DESK_RULES_END}`;
