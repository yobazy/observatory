<!--
  The top of the next GitHub release page, under the download button:
  what's worth trying in this version, in a reader's words. Rewrite it for
  every release; scripts/release.sh won't build one while it's unchanged
  since the last tag. docs/release/cover.jpg leads the page, so retake it
  when the app looks different; a highlight gets its own picture when one
  helps, and can go without. Images are paths in this repo
  (docs/release/…), loaded from the release's own tag, so each release
  keeps the pictures of what it shipped. The full list of commits goes
  underneath on its own.
-->

### Worth knowing before you update

- **Run free now allows every call**, with no limits of its own. Before, it still stopped for some commands, such as deletes outside the project. If you want those checks, pick **Reviewer approves** for the project.
- **Merged worktrees clean themselves up.** Half an hour after a change has merged and its threads have finished, the threads are archived, and the worktree and its branch are removed. Uncommitted work or an open question keeps it. Each machine has its own switch, under **Clean up merged worktrees on their own** in Settings › Sessions.
- **Next-prompt suggestions are on**, even if you'd turned them off before. Your likely next prompt waits in the reply box as faint text, and **Tab** or **→** takes it. Each suggestion is a small extra request to a model. The switch is **Next-prompt suggestions** in Settings.
- **⌘K's local model is off until you set it up.** ⌘K does what you type without one. For words it can't read, it can ask a model you run yourself: turn on **Read commands with a local model** in Settings › Shortcuts and enter its address. Nothing is sent until you do.
- **Updates ask first.** From this version on, the app offers an update, shows the download, then restarts.

### One project, wherever it's cloned

- A repo cloned on two machines shows as **one project**, even when the folders have different names, as long as both copies point at the same GitHub repo.
- Every machine's lead for a project shows, and says where it runs.
- **Clone on This Mac** (or on another machine) runs the clone for you, from the project's own remote, and adds it.
- Permissions are set on the machine a project runs on, so the level you see is the one it uses.

### A project's lead has a desk

Open a lead and answer its questions there, without reading its thread. The desk also shows what's stalled and what's left over, with what to do about each. In a project set to **Reviewer approves**, you can switch on **Let the lead decide deletes**, so you're asked only when the lead isn't sure or can't answer.

### Say what you want

- Type it in ⌘K or Quick entry and the app does it: open, start, tell, mark done or archive. Archiving waits for a second Enter.
- Click the pet in the corner to give it an idea, a task or a question, and it starts in the right place.
- Ask the assistant what's waiting on you, and it answers for every machine you've connected.

### Find a thread by what was said in it

The sidebar's filter finds threads by what you or the agent said, on every connected machine, once you let it index your conversations. File search results open at their line.

### New task, reworked

- The task box comes first, and one line says where the task will run.
- You can name it, add a note, skip the setup script or start another straight away.
- It offers the agents that are on where the task will run, including one you've turned on only on another machine.
- Tasks start by what their machine has free, instead of at a fixed count. A number you've already set is kept.
- Claude Code threads' `cargo` builds take turns, so they don't overload the machine.

### Models and other agents

- The model menu lists every version, finds one as you type, and has an effort slider.
- When a thread hits its limit, continue it in another agent, such as Codex.
- Threads can start a teammate on any agent and trade messages with it. It's off until you turn on **Let threads work with other agents** in Settings.
- OpenCode threads read as a conversation, on the Mac and the phone. Their permission prompts are buttons, and Stop stops them.
- Codex threads wake in their own conversation, read as done once their turn is over, and show their pictures. The bottom bar shows Codex's live usage limits.

### A calmer Read view

- One quiet working line, with the work between messages grouped together.
- Your own long messages fold to a few lines, with **Show full message** under them.
- Wide tables keep their columns readable, and the outline down the side covers the whole of a long thread.
- Type, paste or dictate anywhere in a thread and it goes to the reply box.
- Pictures enlarge where they are, to flip through and comment on.
- Long pastes, pictures and videos you sent show as attachments instead of file paths.

### On the iPhone

- Attach photos and videos to a reply, a new task or a chat with a lead or the assistant. Tap Send and lock the phone: the thread's machine sends the message once they arrive. That machine needs 0.28.0 too.
- Replies with a table, code or a list fit their bubble, and a working thread says each thing once.
- Cloning a repo shows its progress, and you can cancel it.
- The chat stays still unless a message really moves, and small text is easier to read.
- An unsent reply is never typed into a permission prompt, and drafts survive a restart.

### And smaller things

- The app no longer freezes seconds after it opens when you have hundreds of threads.
- On the Mac, when a thread asks to run a long script, the card shows all of it, or says when its top is cut off.
- A builder and its reviewers show as one row, with the stage the work is at.
- Pictures from threads on any machine show in the conversation, and web links can open in tabs in the app.
- Settings takes the whole window and says what each row does.
- Ideas is a wall of cards in their projects' colors.
- Shift-click a thread to mark it active, and ⇧⌘-click to pick a run of them.
- A thread's right-click menu is grouped, and finds an item as you type.
- Review comments in the pull request panel read as formatted text, tables included.
- The Matrix's dots work from the keyboard.
- Connect n8n in Settings to see your pipelines and their failures, on the Mac and the phone.
