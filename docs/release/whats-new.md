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

- **Run free now allows every call**, with no limits of its own. Before, it still stopped for some commands, such as deletes outside the project. If you want those checks, pick another permission level for the project.
- **Merged worktrees clean themselves up**, half an hour after every thread in them has finished.
- **Next-prompt suggestions are on.** Your likely next prompt waits in the reply box as faint text, and **Tab** or **→** takes it. Each suggestion is a small extra request to a model. Turn it off in Settings.
- **Updates ask first.** From this version on, the app offers an update, shows the download, then restarts.

### One project, wherever it's cloned

- A repo cloned on two machines shows as **one project**, even when the folders have different names, as long as both copies point at the same GitHub repo.
- Every machine's lead for a project shows, and says where it runs.
- **Clone on This Mac** (or on another machine) runs the clone for you, from the project's own remote, and adds it.
- Permissions are set on the machine a project runs on, so the level you see is the one it uses.

### A project's lead has a desk

Open a lead and answer its questions there, without reading its thread. The desk also shows what's stalled and what's left over, with what to do about each. You can let a lead decide its threads' deletes, so you're asked only when it isn't sure.

### Say what you want

- Type it in ⌘K or Quick entry and the app does it: open, start, tell, mark done or archive. Archiving waits for a second Enter.
- Click the pet in the corner to give it an idea, a task or a question, and it starts in the right place.

### Find a thread by what was said in it

The sidebar's filter finds threads by what you or the agent said, on every connected machine, once you let it index your conversations. File search results open at their line.

### New task, reworked

- The task box comes first, and one line says where the task will run.
- You can name it, add a note, skip the setup script or start another straight away.
- Tasks start by what their machine has free, instead of at a fixed count.

### Models and other agents

- The model menu lists every version, finds one as you type, and has an effort slider.
- When a thread hits its limit, continue it in another agent, such as Codex.
- Threads can start a teammate on any agent and trade messages with it, using `observatory team`.
- Codex threads wake in their own conversation, read as done once their turn is over, and show their pictures. The bottom bar shows Codex's live usage limits.

### A calmer Read view

- One quiet working line, with the work between messages grouped together.
- Pictures enlarge where they are, to flip through and comment on.
- Long pastes, pictures and videos you sent show as attachments instead of file paths.
- A builder and its reviewers show as one row, with the stage the work is at.

### On the iPhone

- Attach photos and videos to a reply.
- The chat stays still unless a message really moves, and small text is easier to read.
- An unsent reply is never typed into a permission prompt, and drafts survive a restart.

### And smaller things

- The app no longer freezes seconds after it opens when you have hundreds of threads.
- Settings takes the whole window and says what each row does.
- Ideas is a wall of cards in their projects' colors.
- Shift-click a thread to mark it active, and ⇧⌘-click to pick a run of them.
- A thread's right-click menu is grouped, and finds an item as you type.
- See your n8n pipelines and their failures, on the Mac and the phone.
