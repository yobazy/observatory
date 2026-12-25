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

- **The Mac app opens on a new page, Home**: a question that's waiting on you, or what you last looked at, or a box for a new task. **Esc** or **Threads** on the rail takes you to your threads.
- **The Inbox leaves out what isn't yours.** When a thread that an agent or a lead started finishes, a review included, it reports to the one that started it. You still see it if it stops on a prompt, asks you to decide something, or fails and nobody picks that up. Threads you started, wrote to or flagged still show. For threads on another machine, its server needs 0.28.0.
- **Budgets count the agents on every connected machine**, not only this one, so queued tasks may wait sooner. If you have a budget, the app tells you once. When a machine can't be reached, Usage says what isn't counted.
- **Run free now allows every call**, with no limits of its own. Before, it still stopped for some, such as deletes outside the project. For those checks, pick **Reviewer approves** for the project.
- **Merged worktrees clean themselves up.** Half an hour after a change has merged and its threads have finished, the threads are archived, and the worktree and its branch are removed. Each thread's last reply also has to say it's done, such as a last line of "✅ Safe to close". Observatory asks new Codex threads for that line. For Claude Code, ask for it in your `CLAUDE.md`. Anything that may be the only copy keeps it, such as uncommitted work, and so do an open question, an unsent draft or a pinned thread. To stop it, turn off **Merged**, under **Clean up worktrees on their own** in Settings › Sessions. Each machine has its own.
- **The old clean-up of idle worktrees is off**, even if you'd turned it on. **Inactive** (30 days, or as many as you set) and **Unchanged** replace it, in the same place. Both are off until you turn them on, and **Apply** first names what would go.
- **Next-prompt suggestions are on**, even if you'd turned them off before. Your likely next prompt waits in the reply box as faint text, and **Tab** or **→** takes it. Each suggestion is a small extra request to the thread's own agent, on a small model: Claude Code, Codex or OpenCode. Other agents' threads get none, and a thread on another machine needs that machine's server on 0.28.0. A suggestions command of your own is used for every thread instead. The switch is **Next-prompt suggestions** in Settings › Dispatch & automations.
- **⌘K's local model is off until you set it up.** ⌘K does what you type without one. For words it can't read, it can ask a model you run yourself: turn on **Read commands with a local model** in Settings › Shortcuts and enter its address. Nothing is sent until you do.
- **New Claude leads start on Opus**, not Sonnet, which uses more of your plan. A lead you already have keeps its model, and Lead settings changes it.
- **New Codex threads are asked to say when they can be closed**, as the last line of each reply. A finished one that says it's safe to close is then archived a day later. To stop that, turn off **Close safe threads after a day** in Settings › Sessions.
- **Updates ask first.** From this version on, the app offers an update, shows the download, then restarts.

### Home: decide, resume or start something

![Home's New task on the Mac: a starry sky over a small observatory and a cat at a telescope, then a box with a task typed in. The line under it says the task will start in storefront.](docs/release/home.jpg)

On the Mac, Home has three views. It opens on **Decide** when a thread has a question for you, else on **Resume**. **⇧⌘H** opens it any time.

- **Decide** shows one question at a time, with its options and their pictures. Click a picture to compare them at the same zoom and spot. A letter picks and **⌘↵** sends. If the question has changed since, nothing is sent and it tells you. **Later** brings it back at a time you choose.
- **Resume** has the last file you looked at in a project, and the next step its thread wrote down.
- **New task** is one box for a task, a question or a list. It works out which project a task is for from your projects' names and what their threads have been on, without asking a model.
- The line under the box says where the words will go, and you can change the project, checkout, agent or model. **Start** or **Return** begins the task after five seconds, with **Undo**. **⌘↵** starts it at once and opens it. When Home isn't sure, it offers up to three projects.
- A question goes to your assistant, or to your top lead when there's no assistant, if one is running. A pasted list goes to Dispatch.
- Over the box is a sky of your threads: warm stars need you, blue ones are working, green ones have a turn you haven't read. Click one to open it.
- Under it are a short briefing and what needs you: leads with a question first, then the threads in Decisions, each with what it asks.

On the iPhone, Home is the first tab. It has the box, with the same guess and Undo, and there a pasted list goes to the assistant.

### Threads in tabs and windows, on the Mac

- **⌥-click** or middle-click a thread to open it in a new tab. **⇧⌘[** and **⇧⌘]** move between tabs, and they're back when you reopen the app.
- **Open in new window**, in a thread's menu, puts it in a window of its own, on another display if you like.
- The app's window opens where you left it, at the same size. If that display is gone, it opens on one you have.

### One project, wherever it's cloned

- A repo cloned on two machines shows as **one project**, even when the folders have different names, as long as both copies point at the same GitHub repo. Each machine's lead shows, and says where it runs.
- **Clone on This Mac** (or on another machine) runs the clone for you, from the project's own remote, and adds it.
- Permissions are set on the machine a project runs on, so the level you see is the one it uses.

### Leads and the assistant have a desk

Open a project's lead and answer its questions there, without reading its thread. The desk also shows what's stalled or left over. In a project set to **Reviewer approves**, you can switch on **Let the lead decide deletes**, so you're asked only when the lead isn't sure or can't answer.

On the Mac, **All projects** and the assistant open on a desk too, beside the chat: what each lead asks you, the threads waiting on you and what's running.

**A lead can run on Codex** as well as Claude, on any model and effort its machine has. A Codex lead's own commands go by Codex's permissions, not the check that keeps a Claude lead to its limits.

**A lead's work carries on while your Mac sleeps**, when the lead lives on another machine that stays on. That machine starts its tasks, sends its follow-ups, archives, cleans up and merges, within the level and limits you've set. It needs Observatory's server running at 0.28.0 and Node.js 20 or later, and you need to open the updated Mac app once so it hears about your leads. Releases and the All projects lead still wait for the app. The switch for each machine, on to begin with, is in Settings › Machines.

A busy lead reads less: routine updates come as a line per thread, and good news waits up to two minutes. It also hears when a thread didn't take its message, and a message is kept if its thread closes before reading it.

### Say what you want

- Type it in ⌘K or Quick entry and the app does it: open, start, tell, mark done or archive. Archiving waits for a second Enter.
- Click the pet in the corner to give it an idea, a task or a question, and it starts in the right place. Once you've turned on an assistant in Settings › Assistant, most of what you say to the pet goes to it, and the answer comes back there. Naming a project still starts a task in it.
- Ask a project's lead by name, such as "ask the storefront lead for a status", from Home, the pet, Quick entry or the iPhone. It goes to that lead, if it's running, and opens its chat.
- Ask the assistant what's waiting on you, and it answers for every connected machine, leads' questions included. Ask what happened overnight, and it says what the threads on its own machine reported, such as failing checks. That needs its machine's server on 0.28.0, and an assistant that was already running needs a restart, in Settings › Assistant. The morning brief, if you've turned it on, lists the same questions.
- If the assistant's machine is away, a question you ask it from Home or the pet on the Mac waits, up to five in all, and goes when it's back. Quitting the app drops it.
- Tell the assistant to note or remember something and it keeps it. It can't alert you at a set time: it brings a reminder up the next time you talk. This needs 0.28.0 and the restart too.
- Answer the All projects chat or the assistant in words, such as "1 A, 2 B", and change an answer later.

### Replies you can use

- An agent's reply can carry a comparison, a checklist, a chart, pictures or a short form. Pick, tick or fill it in, on the Mac or the iPhone, and your answers go as one message.
- On the Mac it can also offer next steps as buttons: open a file, start a task or merge its pull request. A task opens in New task for you to start, and a merge asks you first. For Merge, the thread's machine needs 0.28.0.
- Agents don't know about these until you tell them how. [Parts in a reply](https://github.com/yobazy/observatory/blob/v0.28.0/docs/INTELLIGENT-UI.md) shows how each is written, to put in your `CLAUDE.md`.

### Edit a page in the app's browser, on the Mac

- **Design**, in a browser tab with a page open, lets you click an element to restyle it, double-click text to rewrite it, and switch between the original and three drafts. **Generate** asks one of the project's threads for variations, and you review them before they're applied.
- Drafts change only what you see. **Review** shows the changes before you send them to a task.

### Decisions, Ideas and the other pages

- **Decisions** lists every answer before it sends several at once, and **Pick recommended** has an Undo. A key you press answers only the card you were looking at, never one that has just come up.
- **Ideas** is a wall of cards in their projects' colors, and can show only what's overdue or due soon.
- **Stages has a task board** on the Mac, for work that's partly an agent's and partly yours. A task is a line of steps, and its card moves as Claude Code and Codex threads report theirs done. A failed step stays open, with the reason, under **Needs you**. The board is kept on this Mac, so the phone doesn't show it.
- **Usage counts every connected machine**, together or one at a time, and sets today beside yesterday at the same hour. Budgets can be set there or in Settings › Dispatch & automations.
- **Metrics** says when an error last happened, in which version and, from now on, on which screens. It also shows how tasks went, such as how long they took to merge. When Observatory's own errors jump, it tells you once. **Note how I use Observatory**, in Settings › Privacy, turns all of this off. If the counts are kept on another machine, its server needs 0.28.0 for these.
- **Your week**, in Metrics and on the iPhone, suggests at most three things worth fixing and later says whether a fix you picked helped. Your own Claude reads the counts and your notes on marked moments, and starts nothing. It's off until you turn on **Suggest what to fix, once a week** in Settings › Privacy. Reading what you wrote is a second switch, also off, for the projects you tick.
- **Activity**, for the machine you're on, names the thread behind each process, and can pause, resume or stop a thread with everything it started.

### Find a thread by what was said in it

The sidebar's filter finds threads by what you or the agent said, on every connected machine, once you let it index your conversations.

### New task, reworked

- The task box comes first, and one line says where the task will run. You can name it, add a note or skip the setup script.
- It offers the agents that are on where the task will run, including one you've turned on only on another machine.
- Tasks start by what their machine has free, instead of at a fixed count. A number you've already set is kept.
- Claude Code threads' `cargo` builds take turns, so they don't overload the machine.

### Models and other agents

- The model menu lists every version, finds one as you type, and has an effort slider.
- When a thread hits its limit, continue it in another agent, such as Codex.
- Or let it wait: a Claude Code or Codex thread continues a minute after the limit resets. If its message doesn't say when that is, the time now comes from your plan (on another machine, once its server is on 0.28.0). If that can't be read either, the thread says so and nothing is sent. The machine it runs on needs the app open, or its server running. **Continue after a usage limit**, in Settings › Agents, turns this off on that machine.
- A Claude Code thread stopped at a limit now shows as Needs you, and a message you send it waits until there's room. Observatory never picks the menu's paid options. This needs 0.28.0 on the thread's machine.
- A Claude Code thread stays awake while its background subagents work, for up to 12 hours, as long as its machine has the app open or a server on 0.28.0 running.
- New task on the Mac offers Codex when Claude's plan is full or nearly and Codex has room, and the other way round. It needs both turned on, speaks only for tasks on this Mac, and never switches by itself.
- Threads can start a teammate on any agent and trade messages with it. It's off until you turn on **Let threads work with other agents** in Settings.
- OpenCode threads read as a conversation, on the Mac and the phone. Their permission prompts are buttons, and Stop stops them.
- **Check before done** now covers threads on your other machines, and runs there, once that machine's server is on 0.28.0. Except for threads set to **Careful**, it's off until you turn it on in Settings › Dispatch & automations.
- Codex threads wake in their own conversation, read as done once their turn is over, and show their pictures. The bottom bar shows Codex's live usage limits.

### A calmer Read view

- One quiet working line, with the work between messages grouped together. Your own long messages fold to a few lines.
- Type, paste or dictate anywhere in a thread and it goes to the reply box.
- A question a Claude Code thread asks shows while its subagents still work. Several at once say which you're on: "Question 1 of 3".
- On the Mac, one button by **Read** and **Terminal** offers what the thread is on: its changes, file, preview or pull request. Nothing opens until you click it.
- Pictures enlarge where they are, to flip through and comment on. Click outside one to put it back.
- Long pastes, pictures and videos show as attachments instead of file paths, in what you've sent and, for pictures and videos, in the reply box.
- Drop a file from your Mac on another machine's thread and it's copied there first, up to 1 GB, so the agent can open it.

### On the iPhone

- The number on the app's icon counts every open decision: prompts, and recent questions in replies. To keep it right with the app closed, the machine's server needs 0.28.0, Node.js 20 or later and Apple notifications set up.
- New task offers every agent installed on the machine, Codex included, unless you've turned it off there. That machine's server needs 0.28.0.
- Attach photos and videos to a reply, a new task or a chat with a lead or the assistant. Tap Send and lock the phone: the thread's machine sends the message once they arrive. That machine needs 0.28.0 too.
- The phone's web page lists questions asked in a reply under **Waiting**, not only prompts.
- The app stutters far less while your machines are busy, and the chat stays still unless a message really moves.
- **Start** in New task stays above the keyboard.
- An unsent reply is never typed into a permission prompt, and drafts survive a restart.

### And smaller things

- The app no longer freezes seconds after it opens, whether from having hundreds of threads or from opening on a full-screen thread.
- On the Mac, when a thread asks to run a long script, the card shows all of it, or says when its top is cut off.
- A builder and its reviewers show as one row, with the stage the work is at.
- Pictures from threads on any machine show in the conversation, and web links can open in tabs in the app.
- Settings takes the whole window and says what each row does, and which machine it covers when you have more than one.
- A project can list folders and files it can make again in a `.rebuildable` file at its root, so they don't keep a merged worktree. The file counts once it's on the default branch.
- Shift-click a thread to mark it active, and ⇧⌘-click to pick a run of them. **Show in the list**, in a found thread's menu, goes to its place under its project.
- **⌘-click** a Markdown link in a reply to open it in a background tab.
- Connect n8n in Settings to see your pipelines and their failures, on the Mac and the phone. On the Mac, **Run now** asks before a workflow's first run.
