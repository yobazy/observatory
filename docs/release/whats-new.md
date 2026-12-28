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

- **Run free now allows every call** a project's Claude Code threads make, anywhere on the machine. Before, it still stopped for some, such as deletes outside the project. For those checks, pick **Reviewer approves** for the project.
- **Merged worktrees clean themselves up**, on each machine. Half an hour after the work has merged and its threads have finished, the worktree, its local branch and its threads are removed from Observatory, archived threads included. The conversations stay on disk. Worktrees that already qualify start going within minutes of updating. On another machine, that's once its server is on 0.28.0 and the updated Mac app has connected to it, or a day after its server's update.
  - A thread's worktree goes once each thread in it is archived, or ends on a reply that says it's done, such as "✅ Safe to close". New Codex threads are asked for that line. For Claude Code, ask for it in your `CLAUDE.md`. Other agents' replies can't be read, so theirs stay until you archive the threads.
  - Merged worktrees made in the project's `.claude/worktrees`, or in a temporary folder such as `/tmp`, go too, even with no thread in them. Nothing may have changed there for half an hour, and no process or unfinished thread may be using them.
  - A worktree stays with uncommitted or unmerged work, a file git ignores that isn't the same in the main checkout (build output and installed packages aside), an open question, an unsent draft, or a pinned or flagged thread.
  - When a merged worktree's threads are done but it has to stay, for a `.env` say, the servers its threads left running are stopped and its git-ignored build output, such as `target`, `dist` and `.next`, is deleted.
  - To stop all of this, turn off **Merged**, under **Clean up worktrees on their own** in Settings › Sessions, for each machine, then **Apply**.
- **Codex threads are now asked to say when they're safe to close**, and a finished Claude Code or Codex thread that says so is archived a day later. Pinned and flagged ones stay. To stop that, turn off **Close safe threads after a day** in Settings › Sessions.
- **Next-prompt suggestions are on**, even if you'd turned them off before. Your likely next prompt waits in the reply box as faint text, and **Tab** or **→** takes it. Each is a small extra request to the thread's own agent, on a small model: Claude Code, Codex or OpenCode. If you've set a suggestions command of your own, that's used instead. A thread on another machine needs its server on 0.28.0. The switch is **Next-prompt suggestions** in Settings › Dispatch & automations.
- **New Claude leads start on Opus**, not Sonnet, which uses more of your plan. A lead you already have keeps its model, and Lead settings changes it.
- **Budgets count the agents on every connected machine**, not only this one, so queued tasks may wait sooner. When a machine can't be reached, Usage says what isn't counted.
- **The Inbox, Decisions and notifications leave out what isn't yours.** When a thread that an agent or a lead started finishes, it reports to the one that started it. You still see it if it stops on a prompt, asks you to decide something (a review's questions go to the thread that asked for it), or fails and nobody picks that up. Threads you started, wrote to or flagged still show. For threads on another machine, its server needs 0.28.0.
- **The old clean-up of idle worktrees is off**, even if you'd turned it on. **Inactive** and **Unchanged**, beside **Merged** in Settings › Sessions, replace it. Both are off until you turn them on, and **Apply** first names what would go.
- **A lead on another machine that stays on now works while your Mac sleeps**, merges included, once that machine's server is on 0.28.0. It's on to begin with. The switch for each machine is in Settings › Machines, and what it needs is under **Leads and the assistant have a desk**, below.

Smaller changes: the Mac app opens on a new page, **Home** (**Esc** takes you to your threads). **⌘K**'s local model is off until you turn it on in Settings › Shortcuts and enter its address. Updates ask first, from this version on.

### Starting for the first time

- If no coding agent is installed, Home and New task say so before you write anything, with the line that installs Claude Code or Codex and a **Check again** button. If you have another agent Observatory runs, such as Codex, it offers to use that one.
- A project you've just added no longer shows a change you didn't make. nebula keeps its hooks in the project's `.claude/settings.local.json`, and Observatory now leaves that file out of the repo's changes, through the repo's own `.git/info/exclude`. If your repo tracks the file, its changes still show.

### Home: say what needs doing

![Home on the Mac: a starry sky over a small observatory and a cat at a telescope, then a box with a task typed in. A row inside the box says it will start in storefront, in the main checkout, with Claude.](docs/release/home.jpg)

- Home is one box for a task, a question, a list or a thought. It guesses the project from your projects' names and what their threads have been on, without asking a model.
- On the Mac, a row in the box lets you change the project, checkout, agent or model before you send. **Start** or **Return** begins the task after five seconds, with **Undo**. **⌘↵** starts it at once and opens it.
- Say the model or effort in the task, such as "fix the badge with Sonnet on low effort", and it starts on that. The box shows it before you send, and it's for that thread only.
- "Let's brainstorm…" or "brain dump:" starts a **chat**, which belongs to no project. When it isn't clear where your words should go, **Just chat** is offered beside the likeliest projects.
- A question goes to your assistant, or to your top lead when there's no assistant, if one is running. A pasted list goes to Dispatch.
- Each star over the box is one of your threads: click it to open it. Under the box are a short briefing and what needs you: leads first, then threads, each with what it asks. **All** opens Decisions, where you answer their questions. What a lead asks to merge or archive, you answer on its desk.
- **⇧⌘H** opens and closes Home.

On the iPhone, Home is the first tab. It has the box, with the same guess and Undo, and there questions and pasted lists go to the assistant.

### Chats, for thinking out loud

- A chat is told to talk with you, not to build. The **Chats** page lists them by day.
- When part of a chat turns into work, it can offer that as a task, or offer to make or clone the project it needs. Nothing is made until you say so.
- **Move to project…**, in an open chat, starts a thread there with the latest of what you both said.

### Threads in tabs and windows, on the Mac

- **⌥-click** or middle-click a thread to open it in a new tab. **⇧⌘[** and **⇧⌘]** move between tabs, and they're back when you reopen the app.
- **Open in new window**, in a thread's menu, puts it in a window of its own, on another display if you like.
- The app's window opens where you left it, at the same size.

### One project, wherever it's cloned

- A repo cloned on two machines shows as **one project**, even when the folders have different names, as long as both copies point at the same GitHub repo. Each machine's lead shows, and says where it runs.
- **Clone on This Mac** (or on another machine) runs the clone for you, from the project's own remote, and adds it.

### Leads and the assistant have a desk

Open a project's lead and answer its questions there, or in Decisions, without reading its thread. The desk also shows what's stalled or left over. In a project set to **Reviewer approves**, you can switch on **Let the lead decide deletes** for the project's own files and data. You're still asked about anything else, and when the lead isn't sure or can't answer.

On the Mac, **All projects** and the assistant open on a desk too, beside the chat: what each lead asks you, the threads waiting on you and what's running.

**A lead can run on Codex** as well as Claude, on any model and effort its machine has. A Codex lead's own commands go by Codex's permissions, not the check that keeps a Claude lead to its limits.

**A lead's work carries on while your Mac sleeps**, when the lead lives on another machine that stays on. That machine does what the lead asks, merges included, within the level and limits you've set. It needs Observatory's server running at 0.28.0 and Node.js 20 or later, and you need to open the updated Mac app once so it hears about your leads. Releases and the All projects lead still wait for the app. The switch for each machine, on to begin with, is in Settings › Machines.

A lead is woken less often, and hears when a thread didn't take its message.

### Say what you want

- Type it in ⌘K or Quick entry and the app does it: open, start, tell, mark done or archive. Archiving waits for a second Enter.
- Click the pet in the corner to give it an idea, a task or a question, and it starts in the right place. With an assistant turned on in Settings › Assistant, most of what you say goes to it, unless you name a project.
- Ask a project's lead by name, such as "ask the storefront lead for a status", from Home, the pet, Quick entry or the iPhone. It goes to that lead, if it's running, and it answers in its chat, which Home and the iPhone open for you.
- Ask the assistant what's waiting on you, and it answers for every connected machine, leads' questions included. Ask what happened overnight, and it says what the threads on its own machine reported, such as failing checks. That needs its machine's server on 0.28.0, and an assistant that was already running needs a restart, in Settings › Assistant. The morning brief, if you've turned it on, lists the same questions.
- If the assistant's machine is away, a question you ask it from Home or the pet on the Mac waits, up to five in all, and goes when it's back. After 12 hours it asks you before it's sent. Quitting the app drops it.
- Ask the assistant to open a thread, a project, a page or a setting, and the app you wrote from goes there, with **Back**. If you've touched the app since, it offers a button instead.
- Tell it to write to a thread or answer its question, and it does after five seconds, with **Undo**. It only reaches threads on its own machine. Both need its machine's server on 0.28.0 and the restart.
- Tell the assistant to note or remember something and it keeps it. It brings a reminder up the next time you talk, not at a set time. This needs 0.28.0 and the restart too.
- Answer the All projects chat or the assistant in words, such as "1 A, 2 B", and change an answer later.

### Replies you can use

- An agent's reply can carry a comparison, a checklist, a chart, pictures or a short form. Pick, tick or fill it in, on the Mac or the iPhone, and your answers go as one message.
- On the Mac it can also offer next steps as buttons: open a file, start a task or merge its pull request. A task opens in New task for you to start, and a merge asks you first. For Merge, the thread's machine needs 0.28.0.
- Agents don't know about these until you tell them how. [Parts in a reply](https://github.com/yobazy/observatory/blob/v0.28.0/docs/INTELLIGENT-UI.md) shows how each is written, to put in your `CLAUDE.md`.

### Edit a page in the app's browser, on the Mac

- **Design**, in a browser tab with a page open, lets you click an element to restyle it, double-click text to rewrite it, and switch between the original and three drafts. **Generate** asks one of the project's threads for variations, and you review them before they're applied.
- Drafts change only what you see. **Save drafts** before you reload the page, or they're lost. **Review** shows the changes before you send them to a task.

### Decisions, Ideas and the other pages

- **Decisions** is the one place to answer, a card at a time. A card with several questions asks them one by one, then shows your answers before they go. **Something else…** answers in your own words, and **Later** puts a card off until a time you pick.
- **Decisions** has your leads' questions too, on the Mac and the iPhone. A project's lead is one card and counts once, however much it asks, and each answer goes to the question it's for. What a lead asks to merge or archive stays on its desk, and the All projects lead's questions stay in its chat.
- **Decisions** also lists every answer before it sends several at once, and **Pick recommended** has an Undo. When a card comes up by itself, answer keys do nothing for the first second, so a press meant for the card before can't answer it.
- **Ideas** is a wall of cards in their projects' colors, and can show only what's overdue or due soon.
- **Stages has a task board** on the Mac, for work that's partly an agent's and partly yours. A card moves as Claude Code and Codex threads report their steps done, and a failed step waits under **Needs you**. The phone doesn't show it.
- **Usage counts every connected machine**, together or one at a time, and sets today beside yesterday at the same hour. Budgets can be set there or in Settings › Dispatch & automations.
- **Metrics** says when an error last happened, in which version and, from now on, on which screens. It also shows how tasks went, such as how long they took to merge. When Observatory's own errors jump, it tells you once: a card, a Mac notification and a phone push. **Note how I use Observatory**, in Settings › Privacy, turns all of this off. If the counts are kept on another machine, its server needs 0.28.0 for these.
- **Your week**, in Metrics and on the iPhone, suggests at most three things worth fixing, and later says whether a fix you picked helped. It's off until you turn on **Suggest what to fix, once a week** in Settings › Privacy, which needs **Note how I use Observatory** on. On Monday mornings your own Claude then gets the counts and your notes on marked moments, which go to whoever runs your Claude. It starts nothing. A second switch, also off, adds what you wrote in projects you tick.
- **Activity** has a card for each machine: how busy it is, and what it comes from, heaviest first. It can pause, resume or stop a thread with the builds and other processes running under it. For another machine, its server needs 0.28.0.

### Find a thread by what was said in it

The sidebar's filter finds threads by what you or the agent said, on every connected machine, once you let it index your conversations. It also finds every project by name, hidden ones too, and lists the threads it found under theirs.

### New task, reworked

- The task box comes first, and one line says where the task will run. You can name it, add a note or skip the setup script.
- It offers the agents that are on where the task will run, including one you've turned on only on another machine.
- The project list can make a **New project…** or clone one from its address.
- When a task in Dispatch can't start, it says why in plain words, with **Retry**.
- Tasks start by what their machine has free, instead of at a fixed count. A number you've already set is kept.
- In Claude Code threads, `cargo` builds, tests and checks take turns: one at a time on a machine, or two with 24 GB of memory. They don't start with under 5 GB of disk free, and give up after waiting 20 minutes. `OBSERVATORY_HEAVY=off` skips this.

### Models and other agents

- The model menu lists the versions Claude Code or Codex has on that machine, finds one as you type, and sets the effort in one row.
- In a running Codex thread, the menu shows the effort it's at, and switches that thread's model and effort in place. It needs a Codex that can switch mid-thread, and says so if yours can't. For a thread on another machine, that machine needs 0.28.0 to show the effort.
- When a thread hits its limit, continue it in another agent, such as Codex.
- Or let it wait: a Claude Code or Codex thread continues a minute after the limit resets. If its message doesn't say when, the time now comes from your plan. The machine it runs on needs the app open, or a server on 0.28.0 running. **Continue after a usage limit**, in Settings › Agents, turns this off on that machine.
- A Claude Code thread stopped at a limit now shows as Needs you, and a message you send it waits until there's room. Observatory never picks the menu's paid options. This needs 0.28.0 on the thread's machine.
- A Claude Code thread stays awake while its background subagents work, for up to 12 hours, as long as its machine has the app open or a server on 0.28.0 running.
- New task on the Mac offers Codex when Claude's plan is full or nearly and Codex has room, and the other way round. It needs both turned on, covers only tasks on this Mac, and never switches by itself.
- Threads can start a teammate on any agent and trade messages with it. It's off until you turn on **Let threads work with other agents** in Settings.
- OpenCode threads read as a conversation, on the Mac and the phone. Their permission prompts are buttons, and Stop stops them.
- **Check before done** now covers threads on your other machines, and runs there, once that machine's server is on 0.28.0. Except for threads set to **Careful**, it's off until you turn it on in Settings › Dispatch & automations.
- Codex threads wake in their own conversation and show their pictures. The bottom bar shows Codex's live usage limits.

### A calmer Read view

- One quiet working line, with the work between messages grouped together. Your own long messages fold to a few lines.
- Type, paste or dictate anywhere in a thread and it goes to the reply box.
- A question a Claude Code thread asks shows while its subagents still work.
- On the Mac, one button by **Read** and **Terminal** offers what the thread is on: its changes, file, preview or pull request. Nothing opens until you click it.
- Pictures enlarge where they are, to flip through and comment on. Click outside one to put it back.
- Long pastes, pictures and videos show as attachments instead of file paths, in what you've sent and, for pictures and videos, in the reply box.
- The **+** by every box attaches files (**⇧⌘U**), a folder or a screenshot, and you can paste them too.
- A thread opens where you were reading it, and each list keeps its own place.
- Drop a file from your Mac on another machine's thread and it's copied there first, up to 1 GB, so the agent can open it.

### On the iPhone

Updating the Mac app doesn't update the iPhone app. This version needs [a new build from Xcode](https://github.com/yobazy/observatory/blob/v0.28.0/mobile/README.md); an over-the-air update can't bring it to a 0.27.0 build. The phone features above need it too.

- The number on the app's icon counts what waits on you: prompts, and recent questions from threads and leads. A lead counts once. To keep it right with the app closed, the machine's server needs 0.28.0, Node.js 20 or later and Apple notifications set up.
- New task offers every agent installed on the machine, Codex included, unless you've turned it off there. That machine's server needs 0.28.0.
- Attach photos and videos to a reply, a new task or a chat with a lead or the assistant. Tap Send and lock the phone: the thread's machine sends the message once they arrive. That machine needs 0.28.0 too.
- The phone's web page, which needs no build, lists questions from threads and leads under **Waiting**, not only prompts.
- It uses iOS's own tabs, menus and search. Swipe a thread's row to archive it, with Undo, or to mark it read.
- A command that can't be undone, such as `rm -rf` or a force push, is shown whole before you approve it. "Yes" and "Go ahead" read the thread again first, and aren't sent if it has moved on.
- A task you send from Home while its machine is away waits, and starts once the machine is back. You can cancel it.
- The app stutters far less while your machines are busy, and the chat stays still unless a message really moves.
- Drafts survive a restart.

### And smaller things

- The app no longer freezes seconds after it opens, whether from having hundreds of threads or from opening on a full-screen thread.
- On the Mac, when a thread asks to run a long script, the card shows all of it, or says when its top is cut off.
- A builder and its reviewers show as one row, with the stage the work is at.
- Web links can open in tabs in the app.
- **App size**, in Settings › Appearance, draws the whole Mac app smaller or larger.
- When a review fails a pull request, the thread that built it is told, if that thread is still open.
- Observatory has a new icon on the Mac.
- A project can list folders and files it can make again in a `.rebuildable` file at its root, so they don't keep a merged worktree. The file counts once it's on the default branch.
- Shift-click a thread to mark it active, and ⇧⌘-click to pick a run of them.
- Connect n8n in Settings to see your pipelines and their failures, on the Mac and the phone. On the Mac, **Run now** asks before a workflow's first run.
