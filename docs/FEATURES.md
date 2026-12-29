# What Observatory does

Everything in the app, by area. The [README](../README.md) has the short version, and each
[release](https://github.com/yobazy/observatory/releases) lists what changed in it.

## Installing and updating

If [nebula](https://github.com/AgentSystemLabs/nebula) is missing, **Install nebula** installs
the version this app uses and starts it. If it's installed but stopped, click **Start nebula**.

The sidebar asks before downloading a new version of Observatory. Read **What's new**, then click
**Update** to follow the download. The app saves your place and restarts. Your agents keep running.
Dismiss the offer and it's still in Settings › Updates, where you can check again.

The window opens where you left it: its size, its place, full size or full screen, after a quit, a
crash or a restart of the Mac. If it was minimised or closed to the menu bar, it still opens in
front; only an update's restart leaves it as it was. If its display is gone, it opens where a first
launch would. Observatory, Observatory Dev and Observatory Live each remember their own place.

**Agent CLI updates**: about 15 seconds after launch, and then daily, it compares the Claude Code,
Codex, Pi and OpenCode you have installed (only those) with their newest release on npm. When one
is behind, a small card above the status bar says so ("Claude Code 2.1.341 is out (you have
2.1.340)") with **Update**, which runs the command that matches how it was installed: `npm install
-g`, pnpm, bun, `brew upgrade`, or the CLI's own (`claude update`, `codex update`, `opencode
upgrade`). The card follows its output while it runs, under a progress bar that fills when the
command prints a percentage and sweeps when it doesn't. Running threads keep the version they
started with; new threads use the new one. If it fails, a red **Update failed** chip opens the
command and what it printed, with **Try again**. Where the app can't run the update itself (Pi
installed some other way, a Codex too old for `codex update`), the card shows the command to copy.
Closing the card hides that release until a newer one. Settings › Agents › Agent CLI updates turns
the check off, or checks right away with **Check now** and lists what it found. This is apart from
the app's own updates.

If you upgrade nebula past the version the app was built for, the start screen says so and offers
to start a nebula that still speaks this app's protocol, or to update nebula to match.

`./scripts/setup.sh` checks for Xcode's command line tools,
Node 20+ and Rust (offering to install what's missing), installs nebula at the pinned version
(asking before it replaces a different one), builds the app into `/Applications`, and opens it.
`--check` shows what it would do without changing anything, and `--help` lists the other options.

## Sessions

![Sessions in the night-blue look: projects on the left with what's waiting on you and what finished while you were away, a project's branches and threads in the middle, and on the right the selected thread's terminal under the Live strip of sand plates, with its permission prompt as buttons](screenshots/sessions.jpg)

- **App rail**: a thin column of icons down the window's left edge holds the app's pages:
  **Home** opens with the app. **Threads** shows the projects sidebar. **Inbox** shows the feed (`⇧⌘S` switches between
  them). Hover a page for its name and shortcut. **Settings** is at the foot.
- **All threads** opens the Threads page across projects and machines. **Active** means every
  unarchived thread here. **Needs you** has open questions, threads at a usage limit and failed
  pipelines. **Working** shows turns in progress and **Done** the finished turns that leave nothing
  open. **Archived** keeps their history. Filter by project
  and sort by last activity, status, name, project, branch, machine or pull request.
- **Mini board** in `⌘K` keeps a small window on top with waiting, working and finished threads.
  **Map** draws projects and their threads and shows traffic between agents.
- **Inbox**: one feed, waiting first and then newest first, of every thread waiting on you,
  finished while you were away, or flagged to follow up, across projects. Each row has the
  thread's agent icon and name (bold while unread), what kind it is, its age, what it's asking or what
  it did, and its project and branch. Click one to open it. On hover, **Answer** replies from the
  feed, ✓ clears a flag and **Archive** archives it (with Undo). Right-click one for its thread's
  menu; one marked active (`⇧`-click, or `A`) has the active edge. Its icon on the rail shows how many
  wait on you. Decisions has no icon of its own: it opens from here, the status bar's count or `⌥⌘J`.
- **Projects sidebar** (the rail's Threads): filter it with `⌥⌘P` and jump with `⌘1`–`⌘9`. Each project shows one bar
  segment per session, a spinner with the number of tasks in progress, and badges for tasks waiting
  on you and finished ones you haven't read. Your last few projects sit above the list under
  **Recent**. The filter searches every project, whatever chip is on or Needs you says: the ones
  whose name matches first (`↵` opens the best), then the ones holding a thread it found, each with
  those threads under it (`↵` opens the first when no project's name matches). Hidden projects are
  found too, marked Hidden. Clearing it brings the list
  back as it was, the chip and the open projects too.
- **Add a project** (`⌘O`, the sidebar's ＋, the palette): **Browse folder** picks a folder, with
  the TUI's checks (already a project opens it; a missing folder or one outside git offers to
  create it or run git init); a folder that holds repos instead lists them (three levels down, up
  to 100, build and package folders skipped) to tick and **Import separately** or **Import as
  folder** in the sidebar. **Clone from URL** takes an https or ssh URL or GitHub's `owner/repo`,
  shows "Clones into ~/Programming/repo" as you type, offers `repo-owner` (then `repo-2`) when that
  folder's taken, and shows git's progress with Cancel. **Create new project** makes a folder with
  `git init` and an empty first commit. Both go in Settings › Projects' **Where new projects go**
  (`~/Programming` when there's one, else home), and with machines paired, **On** picks where. The
  ＋'s menu opens each way directly. Every way has a **Permissions** pick (Ask me, Reviewer
  approves, Run free, each with its line), set to the app's default: each project it adds keeps
  that level as its own, on a paired machine too. The new project opens, with "Added <name>".
- **Asking you**, at the top of the Inbox: every prompt, every question a reply left open (until it's
  answered, put off or put away, read or not) and every lead with something to ask, from the same list as
  Decisions. A row opens its thread or desk; **Answer one by one** opens Decisions. What you put off and
  what you answered in the last day are folded at the Inbox's foot. The number on the Inbox's icon counts
  prompts, leads and failed pipelines, not questions left open.
- **Waiting on you**: every session blocked on a permission prompt or a question, across all
  projects. `⌘J` cycles through them, and you get a macOS notification and a dock badge. A
  permission prompt's choices show as buttons above the terminal, so you can answer without
  reaching for the keyboard. **Decisions** (`⌥⌘J`) lists every open question in one place:
  one question at a time in the middle of the page, with its options. The strip at the top shows how
  many are left and jumps to any; its count opens the whole list. A card with several questions goes
  through them (`←` `→`), then shows all your answers before they go together. What the thread reported
  is folded under the question. Your picks stay as you move between cards, **Pick recommended** (`⇧R`) takes each reply's own recommendation, with an Undo, and
  **Send** (`⇧↵`) answers them all at once, after listing what each thread is about to be told; untick
  one to leave it. `↵` on a card you haven't started picks its defaults (after a
  decision's number, just that one's). A project's lead is there too, as one card of the questions
  open on its desk, with its picks marked. Each answer goes to the lead by its question's name, and
  only a letter answers: other words go as your own message and the questions stay. It counts once in
  every number here, on the phone and on its icon, and leaves them all once it's answered or settled.
- **Another thread's prompt shows over the one you're in**, in the corner above its reply box: what it asks in
  full, its choices, and who's next. Answer it and the next comes up; its name opens the thread. **Not now** puts
  that prompt away there, and it still waits in the Inbox and Decisions. It takes no keys, its choices wait a moment
  after a new question comes up, and the open thread's own prompt goes first. **Answer other threads from here**
  in Settings turns it off.
- **The Inbox stays beside Decisions**, with the row of the card you're on lit; clicking a row opens its
  thread. `⌘B` hides it there, and Decisions remembers that apart from the other pages. Leaving puts the list
  back on the page you had. Keys act on the card only while the list isn't focused. Options that come with pictures show them side by side; click one to
  enlarge it, flip between them and pick from there. **Something else…** (the decision's number, then `n`)
  turns every option down and says what to change, or answers in your own words. **Later** (`l`) puts
  a card off for an hour, till this evening, tomorrow, Monday or a time you pick, also over a restart. It leaves the counts
  till then, whose tooltips say how many are put off.
- **An answer is sent once its thread has it.** Until then it says it's on its way or waiting in the thread's
  queue. If the thread doesn't show it, the card comes back first with your picks and words, says what
  went wrong, and **Send again** looks for the earlier one before it types anything.
- **Resolved** keeps answers sent from Decisions or the thread itself. Step between cards with
  the arrows by the count. Groups fold up and long lists show the first five with a way to see all.
  A key acts only on the card you're looking at: after an answer the next card takes a fresh press once
  it has been up a second, and typing on after a reply is sent never reaches it.
- **Sidebar** can show projects and threads in separate columns or fold threads under each
  project. Filter by Pinned or Recent.
- **Active**: the threads, chats and leads you marked stand over both the Inbox and Threads, in the
  order you marked them. A row's state changes, its place doesn't, and switching lists or scrolling one
  leaves the group where it is. Drag a row to move it (`⌥↑`/`⌥↓`), **Answer** a waiting one there, and click
  the heading to fold the group away. Drag the bar at its foot to make it taller or shorter; a
  double-click puts it back. `⇧`-click clears a mark. The Inbox lists the rest.
- **While you were away**: turns that finished while you weren't looking, with a line on what
  each did (tests passed, files edited). A finished task stays under Follow up until you reply,
  archive it or tick it off.
- **Agent icons** identify the agent in each thread. Codex uses the OpenAI logo.
  Status marks show activity and requests for input. Projects use a chosen icon, repository
  logo or monogram. In Read view, select a pixel worker above the reply box to inspect its work.
- **Top band**: every page starts with one slim row, level with the window's traffic lights and
  draggable like a title bar. A thread's holds its agent icon, name, project and status, its views (**Read**,
  **Terminal**, **Browser** when it has started a dev server, and **Files**, the file tree in the
  inspector, `⇧⌘E`), then **Follow up**, **Restart** and **Archive** (in **…** unless the band is
  wide), and at its right end the split button and the inspector's toggle. **Read**,
  **Terminal** and **Browser** open in the focused card (or light up the card already showing
  them), and drag onto a card to put them there. Click the project to see the thread in the
  sidebar's list, whatever it was filtered to (a narrow band leaves it out). Hover the icon for the project, branch, agent and
  how long it's been as it is.
- **What the thread is on**: beside the views, one button offers the view that matters now: its changes
  while it edits files, the file it's reading, **Preview** while it works on its dev server, or its
  pull request while it waits on one. It only offers: nothing opens, switches or scrolls until you
  click it, the button keeps the same room whatever it says, and it doesn't change while you point at
  it, type or scroll. Unless the band is wide it's an icon; hover it for the words. When Read isn't on
  screen it goes by git, the pull request and the dev server, not the thread's steps.
- **Tabs**: open threads side by side as tabs, the way a browser does. `⌥`-click or middle-click a
  thread in any list, pick **Open in new tab** from its menu, or press `⌥↵` in `⌘K`. The tabs show
  above the thread from the second one on. An ordinary click still opens a thread in the current tab,
  or goes to its tab if it has one. `⇧⌘[` and `⇧⌘]` go between tabs; × or a middle-click closes one,
  and the thread carries on. Tabs come back when the app does; an archived thread's goes.
- **A window of its own**: **Open in new window** in a thread's menu or its tab's, or `⌘↵` in `⌘K`,
  puts a thread in a second window with its conversation, terminal, files and inspector, on another
  display if you like. Prompts you queue there wait in the same queue. A page that isn't the thread's
  (a review, Settings, another thread, a server's terminal) opens in the main window, and links go to
  your browser. The window closes when its thread is archived, or when the main one closes for good.
  It doesn't reopen with the app.
- **Cards side by side**: the pane under the top band holds up to four cards, each showing **Read**,
  **Terminal**, **Browser**, **Preview** or **Files** for the open thread, or another thread's
  terminal or conversation. `⌘D` splits the focused card to the right and `⇧⌘D` downward (also in
  each card's header menu and the band's split button); a new card offers Read, Terminal, Browser
  and Files (`R`, `T`, `B`, `F`). Drag a band tab to a card's edge to put it beside that card, or
  to its middle to show it there instead; a view already on screen moves rather than showing twice.
  Drag the gaps between cards to resize them (or focus a gap and use the arrows). `⌥⌘←`/`→`/`↑`/`↓`
  moves to the next card that way, and its terminal, picker or conversation takes the keyboard.
  The focused card's edge is lit; × in a card's header (or **Close card** in its menu) closes it and
  its neighbour takes the space. Each worktree remembers its cards, their sizes and which one has
  focus, across thread switches and relaunches; one with none starts as a single card. One card
  alone looks as the pane always did, with no header or edge. In a window under 900px wide, and on
  the phone, the pane shows one card at a time and the band's tabs switch it. The inspector stays
  its own panel on the right.
- **Inspector** (`⌥⌘I`, or the toggle at the top band's right end): a panel on the right of the
  conversation with the open thread's work, so you can read its reply and its diff side by side.
  **Changes** lists the files its branch changed since it left the main branch (or only what isn't
  committed yet) with lines added and removed; click one for its diff, colored by language.
  **Review…** opens the full review to comment on lines, and **Commit & push** is there too.
  **Files** is the checkout's file tree. **PR** shows the branch's pull request: its number, title,
  state, checks (naming the failing ones) and review, **Open in browser**, and the band's own
  actions (Mark ready, Merge when ready, Address review). Under them, each unresolved review
  thread with the last lines of the diff it was left on and its comments in order (bots marked),
  with **Reply** and **Resolve**; and each failing check with the last 80 lines of its failed log
  (no timestamps or colour codes), folded until you open it. Tick what the agent should work on
  (everything but bots' threads starts ticked) and **Send N to the agent** hands it just those, as
  one prompt with each comment quoted with its file and line and each check's log tail. Clicking
  "N unresolved" on the PR line opens it. **Servers** has the run command with
  **Start** and **Stop**, and the dev servers the thread started. Drag its left edge to resize it
  (240px up to half the window; the conversation always keeps 360px). Each window remembers
  whether it's open, its width and its tab. Closed, it doesn't pop open when a turn changes files:
  its toggle shows how many changed instead. In a window under 1000px wide it lies over the
  conversation (`Esc` in it closes it), and on the phone it's a sheet from the bottom, opened from
  the same toggle. Lying over the conversation or as the sheet, it closes when you open a file
  from **Files**, so the file isn't hidden behind it.
- The inspector names the machine and checkout. **Plan** shows the latest task list.
  **Details** includes the thread's settings and the MCP servers its log reports.
- **Live strip**: at the top band's right end, an agent icon per working, waiting or unread
  thread across all projects. Click one to open it. When they don't all fit, **+N** shows them
  all.
- **Worktree bands**: sessions grouped by branch, with the ones that need you first. Switching
  projects brings back the session you last had open there.
- **Thread rows**: two lines each, the name and its age, then its status shape, agent and latest
  line (or its branch). Only the thread you have open is shaded. One marked active (`⇧`-click,
  `A`, or `⇧⌘A` for the open one) has a thin cyan edge; pinned, flagged and unread keep their
  marks. `⌘`-click picks several to act on together, and `⇧⌘`-click picks a run of them.
  A chat is marked the same way on the Chats page and Home, and a lead by its face or its row.
  At the foot of the Active group, **More in <project>** (`⌥⌘A`) lists the threads of the project you're in that
  aren't marked: **Mark active** on a row, or `A`, moves it up into the group, and the thread you have
  open stays open. `↑`/`↓` move through them and `Esc` goes back to where you were.
  From a search, the Active group or All threads, **Show in the list** in a thread's right-click
  menu goes to its row under its project; the open thread's **⋯** has it too, with **Mark active**.
  Hover a row for a moment for its branch, worktree, agent, when it started, what its last turn
  did and the end of its screen. The Active group's threads and the phone's list read the same way. In
  the one-column sidebar, a project's **+** (on hover or keyboard focus) starts a task there.
- A coloured word says what the thread is doing: **Needs you** while a question of its waits in
  Decisions (one put off with Later too), **Limit reached** until its usage limit resets or it goes
  on by itself, and **Done** only when neither is so. A thread at work says **Working**, even with an
  old question open. Its header, the stage in its top bar and the phone say the same. Hover an idle, read thread's dot for **Done**
  to archive it with Undo. Settings › Sessions can show its latest pictures under the row.
- **Terminal**: attach to any agent or shell. Shift+Enter inserts a newline in Claude Code.
  `⌘↑`/`⌘↓` page through the scrollback and `⇧⌘↑`/`⇧⌘↓` jump to either end; hold `⌥` while
  scrolling to go five times faster. Scrolled up, a **Jump to latest** button takes you back.
  Web addresses and file paths it prints are links. `⌘G` shows up to four of the project's
  terminals as cards in a square, the most urgent first; click one (or `⌥⌘` and an arrow) to type
  into it and open its thread, and drag the gaps to resize them.
- **New shell** in the branch menu opens a terminal in that checkout. Rename a shell from
  its menu. For a linked Claude cloud session, the thread menu can open it in the browser
  or send it a message.
- **Right-click a thread**, in any list of them, for its menu, in the order you'd use it: send
  it a prompt or review its changes; mark it active (`A`), flag it (`F`) or pin it; rename,
  duplicate or **Move to project…**, which starts a new thread in another project with a brief
  of this one (it's in an open thread's `⋯` too); then four submenus: **Label** (color, tags, priority), **Agent** (restart,
  **Continue in another agent…** (below), how carefully it's checked), **Branch** (run or stop
  the dev server, open the worktree, the branch note, delete the worktree) and **Copy** (name,
  branch, path); then Archive, and Delete last. Its row is ringed while the menu is up. In the
  open menu the arrows move (→ into a submenu, ← back out) and typing goes to the item that
  starts with what you type.
- **Continue with…**: when a thread stops at a usage limit or is flagged stuck, a line under its
  band offers to hand it to an agent from another CLI (another session of the same CLI shares
  its usage limit, so it isn't offered, and a CLI with a thread at its limit right now is greyed
  out). One click starts it in the same worktree with the last turns, the whole transcript's
  path, and a request to check `git status` and say where things stopped before carrying on.
  It's also on the limit card over the reply box, in the model menu under it (**Continue in
  another agent**), in the thread's right-click menu and on stuck rows in the triage queue. The two
  threads then link to each other: "Continued in …" on the old one, "Continued from …" on the new.
- **Hide either column** with `⌘B` (the list; the rail stays, and its Threads or Inbox brings the
  list back) and `⌥⌘B` (tasks), or drag them to resize.
- **New task** (`⌘N`): a box for the task, and one line under it that says where and how it will
  run ("On pc in the main checkout with Claude, Opus · high, care Standard"). Each part of the line
  opens its choices: the machine, the checkout (the main one, a worktree that's there, a new
  worktree, or several to try the same task and compare), the agent or a preset (with **Make
  default**), the model and effort for this launch where supported, and the care level. It opens
  on the agent and the kind of checkout picked for the project's last task, until the default
  for either changes in Settings. A new worktree's branch is
  named from the task's telling words, past any branch already there, or for the time when the
  task is empty; type over it to name it yourself. `⌘↵` starts from anywhere in the box, the foot
  says which step a start is on, and a notice says where it went when that's a new worktree or
  another machine. Leave the task empty to start idle. Attach files with **+**, a drop
  or a paste; a task starting on another machine takes them along. The box keeps an unfinished draft. **More options** lets you name the thread, leave a branch note, skip setup or
  keep the dialog open for another task.
  When the box opens on Claude or Codex and its plan on this Mac is nearly full with room on the
  other's, or full with the other's not, a line under the run line says what each has left and when
  it resets, with **Use Codex for this task** (or Claude). With both full it only says so. Codex is
  spared sooner, since its plan runs by the week. It changes this start only (**Start another** goes
  back to the first agent), and an agent you pick yourself stands.
- **Start from a GitHub issue or PR**: in New task, paste its link, type `#123`, or `#` and a few
  words (`#` alone lists the latest), and the project's matching open issues and pull requests show
  under the box (`↑` `↓` and `↵` pick, `esc` closes the list). Picking one fills the task with its
  title, body and last few comments, quoted as data rather than instructions, suggests a branch
  (`123-short-title`) on a new worktree, and links the thread to it: **Open issue** in its menu, and
  a drafted pull request ends with "Closes #123". Through `gh` in the project's checkout. If a thread already has the issue, open it from here.
- **Start from the right branch**: a new worktree starts from the project's base (its page's
  **Start new work from**: Default, which is Settings' base or else origin's default branch, or a
  branch picked from the list), as do tasks from Dispatch. New task's **From**, beside
  the branch name, picks another: the base, any branch on origin, an agent's branch (the new branch
  is cut from its tip, unpushed commits too, and the thread's row says "on top of" it), or an open
  pull request, which starts the thread on the pull request's own branch rather than a new one (a
  fork's fetched from `pull/N/head`). Typing in From filters it; a pull request linked from the task
  box is picked there too.
- **`⌘K`** opens a palette of every action, task and project, with your recent threads first.
  `⌘[` goes back to the thread you had open before this one. On a thread, `⌘↵` opens it in a window
  of its own and `⌥↵` in a new tab.
- **Made** in `⌘K` finds files threads produced, including pictures and mockups.
- **Typed commands** in `⌘K` offer a **Do** row for words like "open the matrix" or "answer 2 A".
  Pick between matches when a name fits several threads. Archive asks for confirmation.
  A local model can read what the parser can't. It's off until you turn it on in Settings › Shortcuts and enter
  the address of your own Ollama or another OpenAI-compatible server. Your words and your project and thread names
  then go to that address only; nothing is sent while it's off or the address is empty.
- **Home** (`⇧⌘H`, or the top button on the rail) is what the app opens to: one box, whichever
  project it's for. The line in the box says where your words will go before you send them, going by
  each project's name and what its threads have been on; click any part of it to change the project,
  checkout, agent or model. Say the model or effort in the task ("fix the badge with Sonnet on low effort") and
  that's what it starts on, for that thread only. `↵` holds a task for five seconds with **Undo**, then starts it. `⌘↵`
  starts it at once and opens it. When it isn't clear, it offers the likeliest three instead of
  guessing. A question goes to the assistant or your top lead and opens that chat; "ask the
  storefront lead for a status" goes to that lead, and "open the storefront lead" opens its chat; a
  pasted list goes to Dispatch. Under the box, **Needs you** shows the decisions waiting on you.
  **In motion** shows running work, grouped by workspace where it belongs to one.
  **Recently finished** shows results from the last seven days, with the latest reply and pictures
  when available. Expand **Daily briefing** for the project history and the lead's briefing.
  In the sidebar on Home, expand a project's thread count for the full list of branches and threads.
  Searching or opening a conversation brings the list back automatically. Over the box is
  the sky, made of your own work: each thread is a star, each of your liveliest projects a constellation in a place
  of its own. Warm stars need you, blue ones are working, green ones have a turn you haven't read. Point at one for
  its name, click it to open it. The colors follow the hour, the cat is at its telescope while anything works and
  asleep when nothing does, and a task that starts crosses as a shooting star. The far stars drift and twinkle, and
  by day clouds go over; under Reduce motion they keep still. The iPhone app opens
  to the same page: putting the phone away starts what's held, and a list goes to the assistant.
- **Chats** are for talk that belongs to no project: a brain dump, a question, an idea to turn over. There's no
  mode to pick: start with "let's brainstorm…", "brain dump:" or "think through…" in Home's box, or pick **A chat,
  in no project** where the box says where it goes (or New chat, in `⌘K` or at the top of the list). It starts at
  once and opens to read. The bubble on the rail lists every chat by day, with a filter once there are more than
  eight. A chat is an ordinary thread, on any agent, told to talk rather than build; when part of it becomes work it
  offers that as a task, and you pick the project. **Move to project…**, over an open chat or in its right-click
  menu, carries the whole chat on in a project: a new thread starts there with what you both said, the latest
  16,000 characters of it. When it needs a project you don't have yet, the chat offers one, to make or to clone:
  press the button, check the name, and the chat goes on there. Where New task lets you pick the project, its list
  ends in **New project…** and **Clone from URL…** too. Chats live in `~/.local/share/observatory/chats` on your
  assistant's machine, or on this Mac when that's away. The iPhone app has your chats in Recent on its Home, and
  all of them behind **All chats**.
- **The iPhone's Home** has the same one box at its foot: a task, a question or a thought, typed or dictated. The line
  over the words says where they go, and the pill under them which model and effort they start on; tap either to change
  it, or say it. Over the box, the assistant with the last thing it said, what needs you, and what moved last, tasks
  and chats together. New task has the model and effort too.
- **Daily briefing** on desktop Home suggests a thread to return to, starting with unanswered requests. Expand the project count to see open threads by project. **History** reads the available conversation on demand and shows requests, explicit decisions, the last reply and changed files. Mark threads active to keep them ahead of older work. After seven quiet days, inactive threads come back into view. Open Ideas for parked work and captures. The optional top Lead briefing sends a question to your running Lead only when clicked.
- **Quick entry** (`⌃⌥Space` by default) opens over other apps. Type `@project` and a task,
  or press Return on a recognised command. Esc hides the box and keeps your draft. `⌥↵` sends the words as a message instead.
- **Search conversations**: in `⌘K`, type `?` first (or press `Tab`) to search everything your
  Claude Code and Codex conversations on this Mac said, not just thread titles: your prompts and
  the agents' replies, never tool output. `Tab` then moves between **This thread**, **This
  project** and **Everything**. Each match shows the thread, its project, the day and the line
  with the words marked. `↵` on a thread Observatory runs opens its Read view at that turn, with
  Find open on the words. A conversation Observatory didn't start shows its first prompt, with
  **Copy first prompt** and **Copy session id**; opening it as a thread needs nebula to adopt it.
  Until you turn on the index it reads the logs where they are (a 4-second limit, 60 matches), and
  stores nothing.
- **Index my conversations**: the sidebar's filter and Search conversations ask once whether to index
  what your threads said; **Not now** puts the question away, and Settings › Privacy has a switch for
  each machine. With it on, typing in the filter lists the threads where you or the agent said those
  words, under their projects, after the threads with a matching name, on every connected machine that
  keeps an index. Right-click one for its thread's menu. The words as you typed them come first, then messages that have them all. Each
  index is a file on its own machine that only you can read, with your prompts and the agents'
  replies as written, never tool output. It's kept current as you search. Turning it off deletes it.
- **Moved a project's folder?** Its row says the folder is missing, and **Locate…** points the
  project at the new place, carrying its icon, color, settings and Claude Code history with it.
  Right-click a project to **Remove from list**; nothing on disk is touched.

### One row per piece of work

A thread and the threads that review it are one row, titled by the thread that does the work. Under
the name is where the work stands: Building, In review, Fixing, Checks, Merged or Cleared, with a
few words such as "review found 1 problem, fixing" or "waiting for the check runner, 3rd in line".
It's the same in the sidebar, Active and Recent, the Inbox, a lead's desk, Stages, the Threads page,
search, ⌘K and the phone.

- **Nothing is merged underneath.** They're still separate threads. Point at a row and click
  **Review** to open the review, or use Builder and Review under an open thread's header.
- **If either one needs you, the row does.** It says "from its review" when that's who is asking,
  and a click opens the thread that asked.
- **What an agent or a lead started reports to it, not to you.** When such a thread finishes, a
  review included, it's left out of the Inbox, Decisions, unread marks, counts and notifications,
  on the Mac, on the phone and in the pushes pc sends. So is a thread of yours that only answered
  another agent's question or a check-in, if you had read it before. You still see it when:
  - it stops on a prompt, or its reply asks you to decide something (a review's questions go to
    the thread that asked for the review)
  - it failed or stalled, and the app hasn't told the thread that started it within 10 minutes, or
    an hour while that one is still on the turn it was on
  - the thread that started it is gone, archived or has stopped
  - you started it, wrote to it or flagged it

  On the Mac, a review with no record of who started it counts as that of the thread at work on its
  branch; the phone shows it. A thread started on another machine with `observatory spawn` shows as
  before. A push that waited isn't sent more than an hour after its thread finished, or a day after
  it stopped; the lists still have it.
- **A failed review goes to the thread that built the pull request.** When a review thread ends without
  merging and its comment on GitHub says why, the builder gets one message from Observatory with the
  number, the comment's address and how it opens. It's woken if it's asleep; at work, it's told when
  its turn ends. When the builder is archived, has stopped or can't be found, the project's lead
  hears so; with no lead, the review is flagged for follow-up with a notice. A builder on another
  machine is told while the app is open on one that has both; with every app closed, the lead hears.
  The same goes for a review that isn't a thread here, such as a job that reviews pull requests: a
  comment by the repo owner's own account that keeps the newest commit out is passed on, and nobody
  else's is.
- **Counts are of work, not threads.** "2 working" is two pieces of work.
- **Archive, Close and Done take the whole row**, with one Undo. If a
  review in it is still at work or wants you, the row stays and says so, with **Archive anyway**. A
  review you opened by itself is archived by itself.
- **A second thread working on the same branch keeps its own row.**
- The stage comes from the threads, the pull request, its checks and the review's verdict on GitHub.
  When the app can't tell, it leaves the stage out.

## Reading a thread

![The Read view: an agent's reply shown as a card with a headline, status chips, a Needs you list with lettered options as buttons, and a close verdict](screenshots/read.jpg)

- **Read**, the first of a thread's tabs in the top band, shows a Claude Code, Codex or OpenCode thread as a
  conversation, starting right under the band, with a reply box below it. A small line at the top
  says where it runs. It opens at what's new since you last looked, with earlier turns
  folded away; scroll up and they come in above you, a few at a time, without moving what you're reading.
  `⌘F` finds in the thread, starting from where you are: `↵` and `⇧↵` step through the matches, `Esc`
  goes back to where you were and **×** stays at the match. While Find is open, typing goes to it until
  you click the reply box. An outline down the side has one dot per turn. A long thread stays
  quick: a new read redraws only what changed. A thread that can't be read says why, with
  **Retry** (what was already read stays on screen, with a note); one with no conversation or whose
  log has gone says that. When a Codex thread starts a new conversation as it opens again, Read moves
  to that one. What you type in the reply box is kept on this device, so a restart or a
  crash doesn't lose it; once sent, it's gone.
- **Detail** in Settings › Reading & previews, or the thread's **…**, sets what opens.
  **Normal** folds the work. **Thinking** opens recorded thinking too. **Verbose** opens each
  step with its output. Expand earlier steps, inspect failures and interruptions separately
  and follow a pull request the turn opened. Open a subagent to read its work.
- **Catch me up** asks the agent where things stand and what still needs an answer. Type `/` for commands and skills or `@` for files.
- **Next-prompt suggestions** (on unless turned off in Settings) come from the thread's own agent,
  on a small model and the machine the thread runs on. Claude Code uses Haiku. Codex uses the newest
  Luna its login lists. OpenCode uses its `small_model` when that's from the provider the thread is
  on, or else a light model that provider has; a local model needs `small_model` set. The question
  has no working tools and isn't saved as a conversation. No other agent or provider is asked
  instead, so there are no suggestions when the agent isn't installed or signed in, when it's
  Cursor, Pi, Muse or Grok, when Codex is on a provider other than OpenAI, or when the project's own
  Claude Code or OpenCode settings name a provider. Your shell's startup files count as they do for
  a thread. When the CLI's name is a shell function or an alias for something else, or nebula's
  settings start another program for the agent, or your shell isn't bash, zsh or sh, there are no
  suggestions. A **Suggestions command** in Settings is used for every thread.
- **Hover a message** to react, quote it with **Reply** or copy it. Reactions stay on this
  device. The question mark flags the thread for follow-up. **…** has **Save as note**
  (set a notes folder first), **Point at this** and a link to the thread.
- **Remind me** in that menu brings the thread to the top of Follow up on this device in
  an hour, this evening, tomorrow morning or next week. Cancel it from the thread.
- **Under the reply box**, change the project's permission level on the machine running it.
  Run free needs a new start for bypass mode. Pick a model and effort where available.
  The model menu lists the versions Claude Code or Codex has on that machine: type to find one
  ("opus 5.5"), or open **More models** for the older ones. Effort is one row with the levels that
  model takes, on the one the thread's last request ran at (a Codex thread that was never given
  one is on its model's default, and it says so). The menu stays open, so you can set both.
  Claude Code and Codex get the command when idle. Claude Code can remember it for later
  sessions; Codex keeps it to that thread. For CLIs without a live switch, the choice changes
  launch settings for new threads. The model menu also lists the other agents on that machine:
  pick one, choose its model and effort, and a new thread carries on there (**Continue with…**,
  above).
- **It follows the thread's end** as replies come in, and stops only when you scroll up yourself
  (a picture loading or a fold opening never moves you). Past a short way up, **Jump to latest**
  takes you back. After a jump (that button, the outline, sending a reply, or closing Find with **×**),
  **Back to my place** at the top returns you to where you were reading. Switch to another thread and back, and it opens where you were reading, unless
  something new came in since (then it opens there). The thread scrolls on behind the reply box,
  so the scrollbar runs to the bottom edge. What came in or kept growing while you were away gets
  a small **New** line above it, until you type a reply. A turn that finishes while you watch
  folds its work behind "Worked for" with a short fade instead of a jump.
- **Parts to use in a reply.** An agent can set a comparison, a checklist, a chart, captioned
  pictures or a short form in a reply, as fenced text that still reads in a terminal
  ([INTELLIGENT-UI.md](INTELLIGENT-UI.md)). **Pick** on a comparison's column answers the decision it's
  about, open checklist items are yours to tick and send, `←`/`→` read a line chart, and a form's
  answers go as one message with your picks. One written wrong shows as its text. The iPhone draws
  the same parts.
- **Next steps as buttons.** A reply can offer to open a file from its checkout, start a task (New task
  opens filled in, for you to start) or merge its own pull request (it asks first, naming the branch and
  where it merges). The reply only names the step: what it does comes from the app, and a file or pull
  request that isn't the thread's own has no button. On the iPhone they're text for now.
- **Replies written as cards** (a bold headline, status dots, a **Needs you** list, folded
  **Details**) read as cards. Lettered options are buttons that build `1 A, 2 B` in the reply box,
  and when the agent recommends an answer, **Tab** takes it. The option a reply marks as its pick
  ("(my pick)", "(recommended)") is the filled-in button, and `↵` on a focused decision takes it.
  Every decision also has a quiet **Decline**, which answers `2: decline` (in Decisions it's under
  **Something else…**). A decision a later reply
  asks again shows only there, marked **revised**; the older asking folds away greyed. If a
  decision changes (or its reply is replaced) after you pick and before your answer goes, nothing
  is sent: the card flashes with the new version so you can pick again. Decisions you haven't
  answered wait in a tray above the box. **Send & next** (`⌘↵`) sends and opens the next thread waiting on you,
  so a round of answers is Tab, `⌘↵`, Tab, `⌘↵`.
- **Pictures and videos appear in replies**, from this Mac's threads and from another machine's. A
  reply names one by its path in backticks (spaces and all, `~/`, or from the checkout), as a bare
  absolute path, or as a Markdown image. Click a picture to step through the gallery. An option
  that names a picture shows it under itself, with the options side by side, so you can pick by
  looking; Decisions gives an option's picture the room there is. Hover a public link for a preview card.
- **Links** open in your browser, and dev servers in a tab here. Settings › Reading & previews ›
  **Open web links** sends every link to a tab here instead. ⌥-click opens one in the other place,
  and right-click offers both, **Copy link** and **Always open web links here**. In a terminal a
  click follows the setting.
- **Select part of a reply** and choose **Reply about this** to quote it. A file named in a reply
  opens in the preview, a PR number links to the PR, and an edit step shows its diff.
  Expand the quote to review it. Typing and pasted dictation use the same reply box.
  The quote stays with you when switching threads in the same window. Replies quote up to
  600 characters of the selected passage; expand a longer one to see which part isn't sent.
- **Keep** saves selected reply text on this device with its thread, in every window that
  shows it, and it stays there after `/clear` or a new session. Add a reminder
  and find it under **Kept** by text or local date. **Go to reply** returns to the source,
  and **Latest** jumps back to the end. If the source changes, the saved excerpt remains.
  **Copy handoff** copies the excerpt and reminder for pasting elsewhere. It sends nothing.
  **Remove** deletes the saved copy. Kept text persists across restarts until you remove it or
  the thread is deleted: its passages go the next time the full list of threads loads.
  Archiving a thread keeps them.
- **Diffs** are colored by language with the words that changed marked, and numbered only where
  the log says where the change landed. A new, deleted or moved file shows as one (a move as
  ~~old~~ → new). After a turn, its changed files list each file's type (or Deleted), its path in
  the checkout and **Open**, counting what its subagents changed; opening a file shows every
  change to it.
- **Run** beside a shell command in a reply sends it to the thread as `! <command>`, so it runs
  there and its output lands in the thread. A permission prompt shows the command it's asking
  about above its choices.
- **Tables** wrap at whole words, scroll sideways when they're wide, and have columns you can drag
  to resize.
- **Close thread**: when a reply ends with "Safe to close", one click archives the thread and takes
  you back to the one before, with **Undo**. "Keep open" or "Don't close" shows its reason in the
  top band instead.
  Codex threads give no such verdict by themselves, so a new one's first prompt asks for it, in a
  line the reader leaves out. It's added wherever Observatory starts the thread: on the Mac, the
  phone, a schedule, or for another thread. One you start with `nebula spawn` or in a terminal isn't
  asked.
- **Your reply shows at once** as a bubble at the end of the thread, with **Sending…**, or
  **Waking…** while a sleeping thread starts up to take it.
- **Queue or steer**: mid-turn, `↵` queues your reply until the agent's turn ends. `⌥↵` steers
  instead: it's typed in now and Claude Code reads it at its next step, while it keeps working. An
  agent that can't take a message mid-turn (any but Claude Code) is stopped first: **Interrupt &
  send**. `⇧⌥↵` sends the first queued message now, whatever's in the box, and so does `⌥↵` from an
  empty box. Hold `⌥` and Send says what `⌥↵` would do (**Steer**, **Interrupt & send**, **Steer
  queued**); its tooltip spells it out too. A held chord doesn't repeat. `⌘↵` stays Send & next.
- **Queued messages** wait at the end of the thread. Each has **Steer** (mid-turn), **Interrupt &
  send**, or **Send** once the agent is idle; **Edit** opens the reply box in its place, pickers
  and all, and **Save** puts it back (it isn't sent while it's open); **Take back**. Drag one by its
  grip, or focus the grip and press `↑` or `↓`, to change the order; one being sent can't move. Two
  or more get a header that folds them, with **Send all** to send them as one message. A long one
  shows its first lines until **Show full message**.
- **Attach files** with the **+** beside the box: files or photos (`⇧⌘U`), a folder, or a screenshot
  of the part of the screen you drag over. Or drop them, or paste them: a screenshot or a picture on
  the clipboard is saved as a file, and files copied in Finder go in as themselves. Pictures and
  videos show as thumbnails over the box and anything else as a chip with its name. For a thread on
  another machine they're copied there first. The + also opens the `@` and `/` pickers. New task's
  and Home's boxes and the lead chats have it too.
- **Long pastes become a file**: a paste over 2,000 characters or 40 lines (or 256 KB) is saved
  on the machine the thread runs on and shows in the box as a "Pasted text · 500 lines" chip;
  click it to read the text. The reply carries it as `@<path>`, which Claude Code reads in. A paste
  whose file has gone says "This paste wasn't saved. Paste it again or remove it." and the reply
  waits. It works the same from the phone.
- **Hidden characters**: zero-width characters, text direction controls, Unicode tags and stray
  control characters come out of what you paste or quote, with a small note saying how many and
  what kind. What draws as part of an emoji, a flag or right-to-left text stays.
- **`↑` brings back what you sent before**, from an empty box, as a shell does: read off the
  thread's log, so it has what you typed in the terminal too, and it's there after a restart.
  `↓` goes the other way, and past the newest empties the box. They only step from the first or
  last line, and editing what came back ends it. What the CLI put in as if you'd said it is left
  out.
- **Esc** shuts an open picker first, then a pasted text's preview, then drops what you quoted,
  pointed at or tapped, and only then stops the turn, as `⌃C` does. A double-click on Send that
  turns it into Stop doesn't stop.
- **Turn a permission prompt down in your own words**: type in "Or tell Claude what to do
  instead…" under its choices, and only **Deny and send** stays (on a plan, **Send and keep
  planning**). It picks the prompt's "No" (or an MCP server's Decline) and, once the prompt has
  gone, sends your words. Each prompt answered here stays in the thread as one quiet line: "✓ You
  allowed Bash `npm test`", "✕ You denied Edit cart.ts", with your words under it.
- **How full the context is**: the ring under the reply box fills with the latest request’s token
  count relative to the context window. The text beside it says how much is left. It turns amber past 80% and red past 92%; hover it for the numbers. When the window isn't
  known it shows the count alone. A compaction's folded recap says how big the context was before
  and after ("152k → 9.8k tokens"), and "Compacting the conversation…" shows while it runs.
- **Usage limits**: a thread stopped at its plan's limit gets a card over the reply box saying when
  the limit resets. **Continue** turns on once it has, and **Continue when it resets** queues a
  "continue" for a minute after, which you can cancel from the card. **Continue with…** carries on
  now in an agent from another CLI. When the machine's own
  auto-continue is on, the card says when it goes, with **Don't**, and **Auto-continue** to turn it
  back on for the thread. When the limit's message has no time, the machine the thread runs on takes
  the reset of the plan's full window (the latest, if several are full; Fable's own week only for a
  thread on Fable). While that can't be read, or nothing is full, the card says the reset time isn't
  known, nothing is sent, and the machine looks again while that could still tell. The card fades once the thread is working
  again.
- **A message to a thread at its limit waits for it.** A Claude thread stopped at a limit is listed
  as Needs you, not working. What you send from its reply box, a queue or your phone, or a lead sends, is held, saying till when, and goes by itself
  once the plan has room, even if that's sooner than the thread said. A lead whose nudge is held is
  told so. Observatory never picks usage credits or an upgrade: those are only in the thread's terminal.
- **Continue after a stop**: when you stopped a turn and haven't sent anything since, a quiet
  **Continue** chip over the reply box picks it up, asking the agent to check whether its last step
  finished first.
- **Settings › Agents › Sessions** can compact eligible idle Claude threads before their prompt
  cache expires and continue threads after a usage limit resets. A thread reporting work
  still running can get automatic status requests every half hour.
- **Tools** beside the message box in the main desktop window works in Home’s Chat mode,
  project and assistant chats, and Read. Try the example or paste a list. For clear lists the
  same button offers **Plan 3 tasks** (or the matching count). Send and Enter still send a message.
  Tools opens an editable copy of the text. Files, quotes and saved pastes stay in the chat.
  Check Claude and Codex headroom and machine load here. **Review** asks the router about this
  list alone. **Back** returns to your copy. Only **Dispatch** adds items and queues work.
  Its status appears beside the draft. **View board** opens the detailed queue.
- **Quick commands**: prompts and terminal text you send often, saved once and sent to the thread
  you're on in one click. **Tools → Quick** in Read and **Quick** in the terminal’s top corner list
  them, the project's own first, then the ones for every project (`1`–`9` or `↵` sends one), and
  `⌘K` has each as "Quick: <name>". A prompt sent mid-turn is queued until the turn ends; one
  starting with `!` runs as a shell command in a Claude Code thread. Terminal text is typed in,
  with Enter pressed or not; left unsent, it waits in the reply box when the Read view is up
  (unless the terminal's line holds a folded paste or picture, "[Pasted text #1 +40 lines]" or
  "[Image #1]", which the box can't hold: then it stays in the terminal, with a note). A
  plain shell is offered only terminal text. Add, edit, reorder and delete them in Settings ›
  Quick commands, for every project or one. It starts with two examples you can delete.

## Previews

- **Paths in a terminal light up.** Rest the pointer on one an agent printed (an HTML mockup, a
  Markdown doc, an image, a PDF, a video) for a preview card, and click to open it. Paths are
  absolute, `~/`, or relative to the task's checkout, and a long path the agent's CLI broke across
  lines still counts, spaces and all.
- **The preview opens over the terminal, or beside it** (Settings › Reading & previews). HTML
  mockups render with their own CSS, images and scripts, at a phone's or tablet's screen size or filling the pane; Markdown
  renders Mermaid diagrams. When the agent edits the file, the preview updates on its own. **Open in its app**
  accepts files in projects, temporary folders or Observatory's own folder. Programs and
  installers are refused.
- **Find files** with `⌘P` by name or `⇧⌘F` by content. Open a match in the preview or use
  `⌘↵` in the search results for your editor. Browse the checkout with `⇧⌘E`.
- **`nebula open <file>`** from an agent opens the file there too.
- **Comment on a mockup.** Click **Comment** (or press `C`) in an HTML or Markdown preview, click
  what should change, and say how. Each comment gets a numbered pin. **Send** hands them all to the
  agent that made the file as one prompt (queued if it's mid-turn), or to another task in the
  project. Once sent, the pins and their list clear, so you see the whole file again.
- The thread's file list keeps what it showed. Pin a file, open several as tabs or send a
  path back to the agent. CSV files open as tables.
- **A thread on another machine** previews the same way: its pictures, videos, documents and mockups
  come over that machine's connection, and the bar names the machine. A mockup's styles and pictures
  load from beside it there. PDFs and **Open in…** work only for files on this Mac.
- Previews only reach files you open, and pages run sandboxed, away from the app.

## Git and shipping

- Each band shows where its branch stands: files changed with lines added and removed, commits to
  push, a branch that was never pushed, commits behind, merge conflicts, and a remote branch that's
  been deleted.
- **Commit & push**, **Push** or **Resolve** hands the job to an idle agent on that branch, or
  starts one. It waits while an agent there is still mid-turn, so nothing gets committed half-done.
- **Draft** runs the configured command on the diff for a commit message or PR text.
  A project can push its branch after each turn. It only pushes a fast-forward.
- **Worktree scripts** run setup in the background on creation and archive before removal.
  Set commands on the project or use its `orca.yaml`. Failures show without blocking the task.
- You can delete a checkout without a branch from its header.
- **Pull requests** (through `gh`): each branch shows its PR's state, checks and review. **Open PR**,
  **Fix CI** (hands the failing checks to an agent), **Merge** once it's green, then **Clean up**
  removes the checkout. It counts the review threads still unresolved ("3 unresolved"), and
  **Address review** sends them (file, line and the comments, quoted as data) to the agent on that
  branch. Once that agent has pushed, **Mark resolved…** lets you tick the threads it addressed;
  nothing is resolved on its own. While checks are running, **Merge when ready** has GitHub merge
  it once they pass ("will merge when checks pass", with **Cancel**). It never merges early: where
  the base branch doesn't require those checks, GitHub has nothing to wait for and the app says so.
  A repo with auto-merge turned off says so instead, and a base branch with a merge queue gets
  **Add to merge queue**.
- **Merged worktrees clean themselves up, on every machine.** Once GitHub says the commit checked
  out is in a merged PR or in main, and every thread there has been finished for 30 minutes, the
  threads are archived, the worktree is removed and its branch goes. Each machine does its own on a
  timer: pc's `observatory serve` needs no Mac, no open window and no lead, and only one copy of
  Observatory cleans a machine at a time. Worktrees made elsewhere for the project count too, in its
  `.claude/worktrees` and in folders for temporary files (`/tmp`, `/data/tmp`, `/data2/build`), once
  nothing has changed there for 30 minutes, no process is in them and every thread whose conversation
  has the folder's path is done too. A message you haven't sent keeps only the worktree its
  thread is in, and so does a last reply that says it isn't finished but asks you nothing. A thread at
  work whose conversation can't be read holds them all; one
  at rest doesn't. A reviewer's copy that only merged main into a pull request to try it goes once
  that pull request has merged, though its merge was never pushed.
  Anywhere else, and any folder whose name starts with `overnight`, is left alone. A worktree stays
  when anything is uncommitted, unpushed or newer than what merged; when git ignores a file there
  that the main checkout doesn't have and that isn't build output (a project names its own in
  `.rebuildable`, [DEVELOPING.md](DEVELOPING.md#what-a-finished-worktree-leaves)); when a sandbox
  someone may be using still runs in it; when a thread is pinned, flagged, at work, open in front of you, stopped by an error or a usage limit, or waiting on you; when you have an unsent draft, a
  queued message, a reminder or a note there; when a thread left a job running in the background; and
  when a last reply asks something, or doesn't say it's done ("Safe to close", a clean `DONE` report,
  a reviewer's `VERDICT: PASS`, or only waiting for its own PR to merge). A PR merged into another
  branch than main hasn't landed yet. In doubt, it stays. It never uses force, and never touches the main
  checkout or a branch with commits that didn't merge.
  A lead's desk, a merged card and **Settings › Sessions** say why one stays; Settings also lists
  what went, and has its rules for each machine. Merged is on to begin with. A machine new to this waits up to a
  day, once, to hear from the desktop app which threads you've pinned. The conversations stay on disk.
- **Unchanged and inactive worktrees can go too**, each off until you turn it on in **Settings ›
  Sessions**, per machine. Unchanged: nothing was ever committed or left in it, and a day went by.
  Inactive: nothing happened there for 30 days, or as many as you set. Each rule says how many it
  matches now and which. A change waits for **Apply**, which names what goes; if another worktree
  matches by then, nothing changes and you see the list again. One that couldn't be checked then,
  with GitHub out of reach, waits until you've seen it too. They keep everything the merged rule
  does, and also one with an open pull request, commits no remote has, or a process at work in it. An
  inactive one whose work didn't land leaves its local branch behind, so its commits stay.
- **Each project's main branch keeps up with origin on its own.** 30 s after the app or `observatory
  serve` starts, then every 15 minutes, on window focus (at most every 5 minutes a project), right
  after a PR the app watches merges, and before New task makes a worktree (waited on for 10 s at
  most), it fetches origin's default branch and fast-forwards the local one: with `update-ref` when
  no checkout has it, else `merge --ff-only` in its checkout with hooks off. Only when that's safe:
  never with uncommitted changes to tracked files, commits origin lacks, the branch checked out in
  two places, a rebase, merge, cherry-pick or bisect under way, or a shallow clone; untracked files
  don't stop it. A project it skipped shows a small ↓N on its sidebar row with why on hover, and
  its menu offers **Sync now**, **Stop syncing this project**, and, for a main with commits of its
  own, **Move my commits to a branch and match origin** (kept on `observatory/backup-main-…`, with
  **Undo**). Otherwise the only sign is the row's hover: "main synced 4 min ago". pc's serve does
  the same for pc's projects with the lid closed. Settings › Projects › Defaults › **Keep main up to
  date** (on), and Default · On · Off on each project's page.
- **Review** on a band's "N files changed" line opens the inspector on **Changes** for a thread on
  that branch. **Review changes** opens a branch's diff, or the uncommitted work a turn left, as a
  full page (from a thread's menu, ⌘K or the inspector's **Review…**). Comment on lines
  and send the comments back to the thread that made them. **Uncommitted** on the rail lists
  uncommitted work across every project.

## Running the project

- **Start** runs the project's run command (the Project setting, or `run` in `.nebula.json`) in the
  worktree's run terminal. Once the dev server prints its address, the band shows it as a link.
  The inspector's **Servers** tab has the same Start and Stop for the open thread's checkout.
- No run command yet? Type one, or ask an agent to work it out and write `.nebula.json`.
- **An agent started the server itself?** Its thread gets a **Browser** tab in the top band that
  opens the address it printed, and the port shows on its row, so it's one click away. Running
  more than one? **+N** beside the tab lists them all. Only addresses that answer show, and the tab
  turns grey once its server stops.
- **Browser tabs** sit beside the open files, up to 12. **+** opens an empty one listing the dev
  servers that are running; × or a middle click closes one. A dev server keeps to its own tab, a link
  that asks for a new window gets a tab beside its page, and open tabs come back after an update.
- **Browser** has find and a console. Send errors or a screenshot with your marks to the
  agent working on the page.
- **Design** in the Mac browser lets you click an element to style it, double-click plain text
  to rewrite it and switch between the original and three drafts. **Try 3 styles** uses local
  presets. **Generate** sends the selected element’s selector and your goal to a project task.
  Review its suggestions before applying them. **Save drafts** keeps one local checkpoint for
  the page. **Restore** brings it back after a reload if the same elements are present.
- In **Preview**, **Set baseline** captures a screenshot for comparison and **Pin view** saves
  one to a local canvas. Arrange screenshots and notes together. **Review** shows the exact
  changes before you send them to a task. Leave the browser tab open on Original to compare
  visible pixels once the task finishes. **Comment** also supports dragging over a region
  and holding Option while moving between elements to measure the gap.
- **Activity** (`⌥⌘U`) ranks local threads and terminals by CPU or memory. Each row includes
  child processes such as builds and browsers. Use the latest prompt and branch to identify a
  thread, then click its name to open it. Pause suspends the session and its current children
  while keeping memory allocated. Resume continues them. Stop asks them to quit.
  Expand a project to see individual processes, ports and tools that may have been left running.
  You can pause, resume, stop or force quit a single process there. A process that has detached
  from its parent may only appear under its project.
- **Automations** (on the rail) lists your launchd jobs with their last run, schedule,
  and whether they're stale or failing. Run one now or open its log. **Fix with an agent** starts a task with the job details
  and log in the project you pick. A job that starts failing
  puts up a banner; in quiet hours it waits until they end, and skips it if the job has recovered.
- **Scheduled tasks** in Automations: **New automation** saves a prompt that runs in a
  project every day, on weekdays, every few hours or weekly, as an ordinary thread named
  "Nightly triage · Dec 13", tagged `automation`, that lands in your Inbox when it's done. Pick
  the agent, where it works (the main checkout, a new worktree each run, or one worktree it comes
  back to) and an optional **Only if** command that runs first; a non-zero exit skips the run.
  Each shows its next run, its last run and its thread, with Run now, Edit and Pause. The machine
  runs them, so on pc they go on with the Mac closed; a run missed while nothing was running
  starts once if it's under 12 hours late.
- Automations groups jobs under **Running**, **Scheduled** and **Not running**.
- **Pipelines** needs an n8n address and API key in Settings › n8n. Open a workflow for
  recent runs and links to n8n. Turn it on or off, use **Run now** (it asks before a workflow's first run) where supported or
  **Retry** a failure with the current workflow. Failures appear in Inbox and Needs you.
  Dismiss one there. A newly failed run can push to the phone.

## Organizing

### Workspaces

A **workspace** is a named group of one project's threads with a plan of your own beside them.
On **Home**, choose **Just chat** to pick an agent and start a conversation without choosing a project.
You can type or dictate first. Choosing **Just chat** keeps your words in the box. **Start chat** opens the conversation in Chats.

- **Make one** from Home (**New workspace**), a project's right-click menu, ⌘K, or the thread you're in: **Add to
  a workspace…** in its ⋯ or right-click menu, and in the inspector's Plan tab. Give it a name and tick the threads
  that go in. It holds threads of one project on one machine, so a copy of the project on pc has its own. A thread is
  in one workspace at most, and stays where it was in the list and in search.
- **From a quick chat**, choose **Add to a workspace…** to link the conversation to a project on the
  same machine. The chat stays in Chats. Linking it doesn't send its contents to other agents.
- **Open a plan** by clicking the workspace under its project in the sidebar or **Open plan** on Home.
  Add steps, check them off, edit their wording, reorder them and link them to threads. The plan tops the
  inspector's **Plan** tab, over the thread's own task list, and stays put as you go from thread to thread. **Plan**
  on the workspace's bar toggles it beside the chat. **Expand** gives it a page. No agent reads
  it or acts on it. **Keep in workspace plan** copies a thread’s task list and its current checkmarks.
  Later replies don’t overwrite your edits.
- **The bar** under a thread's band shows while it's in a workspace: the others to switch to, **+** for a new thread
  in it, and how far along the plan is.
- **Preview** opens a browser beside the conversation on desktop. If the thread has a running server, **Website**
  opens it. You can also open a file from a reply. **Enlarge** and **Shrink** change how much room it gets.
  Switch to **Plan** or **Chat** and back to **Preview** to keep the current page open. Closing the preview
  ends the page. Existing split layouts keep their own preview card.
- **+ Keep** saves the address or the path to the workspace. Saved items appear beside the conversation and under
  **Kept here** on the workspace page. Choose one to reopen it. **×** removes the reference, leaving the file
  and its open tab alone. Only keep shareable URLs, as the whole address is stored with your preferences.
  A file opens on its original machine. Saved items can be opened by hand and are never sent to the agent.
- **Home** shows running workspaces first. Each plan has a progress ring and its next step.
  **Steps & threads** lets you tick steps and switch conversations from Home. Click the workspace
  name to return to its last conversation. **Projects** opens each project to its workspaces and loose threads.
- **Preview site** on Home loads one saved site or local development server when you ask.
  **Enlarge** and **Shrink** resize it. Use **Open beside chat** to interact with the site or if
  the site blocks embedded previews. **Close** unloads the preview on Home.
- **Ungroup…** on its page takes the group and its plan away and leaves the threads. **Undo** puts it back.

They're kept with the app's other settings on that machine (`desktop.json`), and nebula's terminal app doesn't show them.

- Pin projects and set their icons and colours from the project menu. Collapse or expand
  all projects there too.
- **Folders, names and tags for projects**, from a project's right-click menu. Folders fold away
  and still show what inside needs you. Tags filter the list, and so does typing `#tag`.
- **Hide a project** you're not working on, from its right-click menu: it leaves the list and
  `⌘1`–`⌘9` without being removed, and waits under **Hidden (N)** at the list's foot, where
  **Unhide** brings it back. Its threads still reach the Inbox, Decisions and notifications, and
  while one waits on you the project shows under Hidden (N), folded or not, with its badge.
- **A note on a branch** ("blocked on the API key; next: migrations"), from a thread's or a
  branch's right-click menu or the thread's top band `…`: one muted line under the branch, which
  you click to edit, and a line on its threads' hover cards. It goes when the worktree does.
- **Priority** (urgent, high, low) on threads and projects moves them up or down their list. On a
  selected thread, `P` steps through them. Within a priority, a branch's threads go newest prompt
  first; a thread finishing, waiting on you or being read doesn't move it.
- **Care** (Quick, Default, Careful) per thread, set in New task or from the thread's menu.
  Careful always gets the reviewer's check before it counts as done, even with the check off, and
  is asked to keep its PRs draft until the check passes. Quick skips the check. Default takes the
  project's care, else the default for every project (both in Settings › Projects); Standard there
  checks when Check before done is on. New task's run line says the care a thread will get, and
  the thread's menu says what Default gives ("Default (Careful)"). Quick or Careful shows on the thread's row and in its top band, dashed when
  it comes from a default.
- **Thread tags**: chips above a project's list show one tag's threads. **Tag untagged** asks an
  agent CLI (`claude -p --model haiku` by default) to tag the rest from the project's own tags.
- **Ideas**: `⌘I` writes an idea down without leaving what you're doing, filed under a project or
  Unsorted, with a priority and a deadline if you want. `⇧⌘I` shows them all as a wall of cards in
  their projects' colors, under a big box to write in. Stuck? Questions under the box, about your
  projects and open ideas, give you somewhere to start; pick one and your answer goes under its
  project. Press **overdue** or **due soon** by the title to see only those.
- **Matrix** (`⇧⌘R`): what to do next, across projects. Score an idea by Reach (who it helps, set
  once per project), Impact, Confidence and Effort (your own time, not the agent's), and it lands
  on a value-against-effort chart split into Quick wins, Big bets, Fill-ins and Time sinks, beside
  **Do next**, ranked by score, sooner when a deadline is near (a ring round its dot: amber
  when due soon, coral when overdue). Pick a row (or ↑/↓) to change its
  scores in place (R, I, C or E, then a chip's number), see its score worked out under the chart, and
  start it or send several to Dispatch. Hover a field for what it measures (Confidence: how sure
  you are it pays off as hoped). **Suggest scores** asks your agent CLI to score the rest,
  dashed until you accept them. The Projects tab ranks the projects by their best three ideas,
  beside what's live in each. Ideas gains a Score sort, and `⌘I` an optional score row.
  The Matrix also ranks work in progress by the effort you still have to put in.
- **Stages** (`⇧⌘L`): every agent branch across projects on one board, in a column for where
  it is: **Working** (a thread on it), **Needs you** (waiting on you, or finished and not read),
  **In review** (its PR's checks running or failing, changes asked, or not reviewed yet),
  **Ready** (approved, or green with no changes asked), **Merged** (merged or closed) and
  **Quiet** (nothing for the stale days set in Settings). A branch with several threads goes where
  its most urgent one puts it. Each card shows the project's icon, the branch, the thread and its
  plate, the PR's number and checks, and how long ago something happened; click it to open the
  thread. Merged cards offer **Clean up** when nothing keeps them, or
  say why they stay. Narrow the board to one project or one tag.
- **Task board** (in Stages, or ⌘K) is for a task that's partly an agent's and partly yours: a line
  of steps, each with an owner, on a card in the column of its next one (Backlog, Agent working,
  Agent verifying, Needs you, Done). Write the steps, use **Just me**, or have the Dispatch router
  draft them. A new plan ends with your own check unless you say otherwise, per project.
  **My Tasks** has only the steps waiting on you, and Stages' button counts them.
  Open a card to start an agent on its next steps, on any machine that has the project, or to send
  them to an idle thread or link one that's under way. A turn gets the earlier results and stops at
  your next step. The agent's step reports move the card (Claude and Codex); a thread that asks
  something, never starts, stops without a report, is cut off or is gone puts it under Needs you.
  **Request changes** adds a revision and a recheck before your sign-off, and **Later** puts a task back in Backlog. Reading a thread
  never signs a task off. The board is kept in this app, on this Mac.
- **Quick capture**: a hotkey that works from any app (`⌃⌥N` by default) starts a task, saves an
  idea, or pastes a list into Dispatch. Observatory can keep running in the menu bar when you
  close its window, with a count of what's waiting on you.
- **Dispatch** (`⇧⌘N`): paste a to-do list, and one headless call to your agent CLI routes each
  item to a project. Edit the plan, then dispatch it a few tasks at a time, and follow them on one
  board. Save an item for later in Ideas or tick **Stop for my OK on its plan**.
  Tasks that couldn't start are listed under the box with why, to **Retry** or dismiss.
  On the board, approve the plan, redirect the task or cancel it.
- **Dispatch board** tracks the queue and work in progress. Set a session limit and choose
  isolated worktrees or a shared checkout per project. Route personal items to yourself or
  use a Home project with your own scheduling instructions.
- **Triage queue** uses a headless CLI to summarise changed threads. Stuck and over-budget
  work gets flagged. Set when idle threads count as stale and optionally park them in Ideas
  with a brief and **Resume**. Safe-to-close threads can archive after a day.
- **Check before done** runs project checks and asks a reviewer CLI to compare changes with
  the task. Configure the command with read-only access.
- Optional project leads can start tasks and receive their reports, within the level you set.
  A top lead can coordinate across projects.
  **A lead's page, All projects and Assistant share one layout.** An open question holds the page, the
  first one large and any others small under it; with nothing open, the talk has the page. Beside it a
  pane says what needs you, then what's working, with the rest a line each to open: what landed and
  what's left over for a project's lead, what it handed over for the top lead, the tasks it started for
  the assistant. **Something else…** under the options is the one in Decisions: say what to change, or answer
  in your own words. **More context** beside it isn't an answer: that one question is asked again with
  its background, and the others stay as they are. In a narrow window the pane is a line over the talk. **⋯** at the top right has the
  terminal, the lead's level, its settings and its project's lead on another machine.
- **Threads can work with other agents.** Off until you turn on **Let threads work with other
  agents** in Settings › Agents. Then ask any thread to bring in another agent ("get Codex to review
  this"): it starts a teammate on Claude Code, Codex, Cursor, Pi or OpenCode as a thread of its own,
  in its checkout or a worktree, and the two pass questions, answers and results as mail
  (`observatory team`, in [the server guide](SERVE.md#threads-working-together-observatory-team)).
  A teammate reports to the thread that started it, not to you: its questions for you come through
  that thread, or through its lead's desk where the starter is a lead. A thread is told it has
  mail by one typed line, only while it's idle at an empty prompt, and a teammate that stops
  before saying it's done is told on to its starter. Over the starter's reply box, **Working with
  2 agents · 1 working · 1 done** opens to a row each: its agent, how it stands, the last thing
  said, **Open**, and **Stop** while its turn runs. A thread has at most four teammates at work
  and a team eight, a teammate's teammate starts none, two threads trade 30 messages an hour, and
  every one keeps to its project like any task. Teammates aren't folded under their starter in
  the sidebar yet.
- **A lead's MERGE goes by GitHub, not the app's copy.** At Merge and release, a lead can merge any
  open PR of the project's own repo, with or without a worktree on its branch. GitHub is asked at that moment: the PR must come from a branch in the
  repo (not a fork), merge cleanly and have every check passed on its latest commit, and only
  that commit is merged. A PR labelled `hold` still merges, and the lead is told it was held. Drafts, and branches that merge through a queue, are left to you.
- **Every action line gets an answer.** One the app can't read, one inside a code block that never
  closes, or one that a message from you or a change of level overtook is refused with the reason.
- **Each action line runs once, whichever copy of the app is open.** What was carried out for a lead
  is kept beside it on its own machine (`leads-…/` in the installed app's config folder), shared by
  the installed app, Observatory Dev and Live. One copy acts for a lead at a time; when it goes,
  another takes over within a minute. A turn is noted before anything in it runs, so when a copy dies
  partway the lead hears which lines were in doubt, and none is run again. Held updates and your Yes
  on an ASK go once too. A lead on another machine needs that machine's Observatory up to date: until
  then its action lines wait.
- **A lead's own machine acts for it, with every app closed.** `observatory serve` on the machine a
  lead lives on starts its tasks, sends its nudges and replies, archives, removes and merges, and
  tells it what happened, while your Mac sleeps. An open app then shows what's done and doesn't act;
  it takes over when the serve is off, gone or too old, and hands back. The rules and limits are the
  app's own, and what they count is kept beside the lead, so a handover starts nothing over. A
  release waits for the Mac. The desk's **⋯** menu says which machine acts, and the page itself, in amber, when nothing can, since
  when and why; its log says which machine did each thing. **Settings › Machines › Project leads**
  has a switch for each machine, on to begin with. The machine needs Node.js 20 or later, and to
  have heard of the lead from the desktop app once.
- **A thread stays awake while its subagents work.** nebula stops waiting for a Claude thread's
  background subagents once they've been quiet for 30 minutes (one waiting on a permission prompt,
  say), then puts the thread to sleep and the subagents with it. Observatory keeps such a thread
  running, for up to 12 hours after its turn, while the app or the machine's server is on. If its
  session closes on them all the same, its lead is told (besides that it finished or stalled), and
  once it's started again the Read view shows them as stopped.
- **A lead reads your notes without asking.** Your Obsidian vault and Claude's memory notes are open to
  it, as they are to threads. It never changes them, and anything else outside its project still asks.
- **A lead hears when a thread didn't take its message.** A NUDGE or REPLY to a thread that's asleep
  with messages already waiting starts the thread, and says it's waiting rather than sent. A thread
  that doesn't start in 20 seconds, or starts no turn within a minute, is said once, with why; one
  that has messages queued is tried again after 1, 5 and 15 minutes, then hourly.
- **A message isn't lost when its thread closes under it.** nebula puts a thread nobody has open to
  sleep moments after its turn ends, and a server restarts when it's updated. What was being typed
  in then goes back to the head of the queue, and is sent once the thread is up. After three times
  it's given up on, and said. A command (`/clear`, `! npm test`) is never sent twice.
- **REMOVE** takes a worktree's name or its full path. When the app doesn't know that the work
  there merged, it asks GitHub: the commit checked out must be in main or in a merged PR's final
  head, with nothing uncommitted and no thread at work there.
- **A lead's desk shows what's stalled and what's left over.** **Stalled** is a thread cut off
  mid-work, with what it left behind and **Pick it up**; its lead is woken once for each. **Left
  over** is every worktree nobody is in, with why: files not committed, commits main doesn't have,
  on no branch, or its PR merged. Beside each is what to do: **Start a thread** on it, **Ask the
  lead**, or **Remove…**, which asks first and is offered only when nothing would be lost. A merged
  one that its machine keeps says why. A
  machine out of reach isn't a stall.
- **A lead hears "lost" only for a thread that vanished**, not one that was archived or cleaned up
  after its PR merged, and "finished" for a Codex thread only once its log says the turn ended.
- **Hand a task to another project**: an agent can open
  `observatory://new-task?project=…&prompt=…` to fill in New task there. Nothing starts until you
  click Start. Settings → Agents has the line to paste into your `CLAUDE.md` or `AGENTS.md`.

## Agent usage

Open it with `⌘U`.

![Agent usage: recent activity, today and the last 7 days, cost and tokens by agent, budgets, and spend by project and per day](screenshots/usage.jpg)

Usage across Claude Code, Codex, Pi, and OpenCode, on this machine and every other one that's
connected: today, 7 or 30 days, by machine, agent, project, task, and day, with today beside
yesterday by the same hour and 7 days beside the 7 before. A project cloned on two machines is one
row. Budgets count the agents on every machine together, a log that's on two of them once. While a
machine can't be reached they say it isn't counted, or since when. Click an agent to filter or a task to open it. Hovering Usage on the rail shows
today's known cost across agents, and a dot there means a budget is near or over. Recent activity covers the current hour and the previous four hours;
it is not a provider's quota window. Set a daily or weekly budget here or in Settings › Dispatch to see how close you are.

Over a daily or weekly budget, pending Dispatch tasks wait, also those a lead's own machine starts with the app closed: the app tells it what the others spent. A project's daily budget holds
that project's launches. Running threads continue. The status bar separately shows Claude and
Codex plan limits and reset times when available. Its coffee cup can keep the Mac awake while
threads work.

The collectors read local histories without modifying them:

- Claude Code: `~/.claude/projects` (or `CLAUDE_CONFIG_DIR/projects`).
- Codex: `~/.codex/sessions` and `archived_sessions` (or under `CODEX_HOME`).
- Pi: `~/.pi/agent/sessions` (or `PI_CODING_AGENT_DIR/sessions`).
- OpenCode: `~/.local/share/opencode/opencode.db` (or under `XDG_DATA_HOME`), read-only.
  Both `message` and `session_message` database schemas are supported; legacy JSON storage is not.

Pi and OpenCode supply recorded costs; other costs use known standard model rates. Unknown
models still count toward token totals and show as unpriced, rather than receiving a guessed
rate. Budgets use known costs only. These estimates are not subscription charges or plan caps.
Service tiers, long-context premiums, and other provider charges can differ.

Cursor, Muse, Grok, and custom-agent usage is not collected yet. Their status is explicitly
shown in the window, alongside missing histories and read errors, so missing usage isn't
presented as measured zero usage.

## Other machines

When another machine (such as an always-on PC) runs `observatory serve` ([SERVE.md](SERVE.md)), the
Mac app lists its projects and threads in its own sidebar, beside the Mac's, over a connection to
that machine (S44):

- Each project or thread that isn't on this Mac carries a small machine tag ("pc"), on its row, in
  the Waiting and While you were away cards, and in the Read view's header. A branch on pc shows
  its tag where Open in editor would be.
- A project cloned on both machines (matching folder names or the same GitHub owner and repo) is one project: pc's branches sit
  under the Mac's, each thread tagged.
- **All · This Mac · pc** chips under Pinned and Recent filter the list to one machine.
  Opening a thread the filter hides (from Waiting, ⌘K) shows every machine again.
- Everything you do to a pc thread goes to pc: replies and answers, follow-ups, restart, archive,
  the terminal, the Read view's transcript, its git and pull request state. What only works on this
  Mac (Show in Finder, Open worktree, Open in editor) is hidden for pc's things, and refused with the
  reason if reached another way.
- If pc's connection drops, its rows stay, greyed, and a line over the list says "pc unreachable
  since 14:02" with **Retry**; the reply box waits for the machine. It reconnects on its own too.
- What you ask the assistant from Home or the pet's box while its machine is away waits there, up to five
  in all, and goes when it's back. It waits only while Observatory stays open: quitting or restarting the app
  drops it. **Take back** puts the words in the box again. After 12 hours, or if it couldn't be sent,
  it asks before sending. A message that waited never picks a lettered answer. A question asked only
  in words leaves the lists when it lands, as after any message.
- New task (`⌘N`) says the machine first in its run line ("On pc"): it picks **This Mac** or
  **pc** before the checkout, and the worktrees listed are that machine's. A task, a new worktree, several attempts to compare, or one waiting in
  Dispatch's queue are all made on the machine picked. The default is where the project's last
  task ran, else **Settings › Machines › New tasks run on**, which starts as pc whenever pc is
  connected and has the project. Opened from a row's **+**, it starts on that checkout's machine,
  in that row's project. A machine that can't be reached can't be picked: a line under the run
  line gives its state (unreachable, asleep, server off) and a **Retry**, and when that's where
  the project usually runs, the line says so. The agents offered are this machine's, and any that
  are on only on the machine picked (Settings › Agents there), with the model set there.
- **pc's dev servers.** A pc thread's dev server, or pc's run command, shows as running when pc
  says its port is listening, and opens at pc's address on the tailnet (the host in Settings ›
  Machines, with the server's port), in the in-app browser or with ⌥ in your own. Links a pc
  thread prints for `localhost` open there too, and a page's own new-window links stay in the
  app. A server that listens on 127.0.0.1 alone on pc gets an amber dot and a line saying so,
  with the fix: start it with `--host`, or bind it to 0.0.0.0.
- If pc lacks the project, **Clone on pc** in New task gives you a command to copy into
  a terminal on pc. **Add existing folder…** opens pc's folders to browse or filter.
  To have the app clone directly, use **Add a project** with **Clone from URL** and select pc.
- For a project on both machines, New task offers once to turn on **push after turn** for both
  copies, so each machine's commits reach the other.

A row of chips at the top of the sidebar shows this machine and the others. Click one to filter the
list to it (click again for every machine); right-click it for **Open pc's own window**, pc's own
page in a window of its own. Each chip shows the machine's state: checking, connected,
reconnecting (it was connected and just missed a check), asleep (nothing answered: asleep or off
the tailnet), or server off (something answered, but not a working Observatory). Asleep and
server off turn amber and get a **Retry** that checks at once. Hover a chip to see the state in
plain words and what the last check saw. Machines are checked every 30 seconds and when the
window comes back into view.

The status bar's **Machines** item shows the same states. Its popover has a row per machine with
Retry, or Show (filter the list to it) and Window (its own window), and **Manage machines…** opens
Settings. Right-click the bar to choose its items. Hide the whole bar in Settings.

**Settings › Machines**: this machine's name (the chips use it, and so does this
machine's own `observatory serve` when it's started without `--name`), and the list of other
machines with Edit and Remove. **Add machine** takes a name and an address
(`https://pc.example.ts.net:7443`; `https://` is added if you leave it off). **Test** asks that
machine's `/alive` and shows the answer inline: its version and the name it uses, or why it
didn't answer. A new machine with no name yet takes the name it gives. You can't add the same
name or address twice. The old one-line setting (`pc=https://…`) moves into the list the first
time the app opens. **New tasks run on** says where a project's first task starts: the first
other machine when it's connected (the default), This Mac, or another machine by name.

**Pair with a machine** in Settings › Machines takes the address and one-time code from
`observatory pair` on that machine, or the link it prints. The machine can revoke this Mac.

**Start work from another thread.** Pair the destination in Settings › Machines. In a Mac
Claude Code thread with the session hook, `observatory machines` and `observatory projects --on pc`
list targets. A task can start work in its own project on that machine, for example
`observatory spawn --on pc --project shop --worktree fix "Check the failing test"`.
See [the server guide](SERVE.md) for scope rules and setup.

## Phone and browser

- **Web** runs from [observatory serve](SERVE.md) on your tailnet. On a narrow screen,
  **Threads**, **Waiting**, **Usage** and **Settings** sit along the bottom. Search with
  **Go to**, jump to the next wait or open a thread link. The thread menu has changes,
  files and quick commands. The terminal adds keys the phone keyboard lacks. Attach media,
  dictate with a configured transcription service or enable Web Push from the Home Screen.
- **iPhone** needs a [separate build](../mobile/README.md) and Tailscale. In Settings ›
  Machines › This Mac turn on **Let my phone connect**, then **Pair a phone**. Scan the QR
  code with Camera and tap **Pair**. The code works once for ten minutes. Revoke a phone
  under **Paired devices**. On a headless machine use `observatory pair`.
- The app connects to several machines together. **Chat** opens the assistant and project
  channels. **Tasks** shows progress and failed pipelines. Hold a failure to retry or dismiss it. **Decisions** answers questions
  and terminal prompts. Search across machines or jump to the next thread waiting.
  **Projects** groups checkouts by remote. Add projects, start tasks and open shells with extra terminal keys.
- Ask the assistant, on the phone or the Mac, to open a thread, project, page or setting:
  "open the login thread", "open settings for leads". The app you wrote on goes there, with
  **Back**. If you've touched it since, it leaves you a button instead.
- Or to write to a thread for you: "tell the docs thread to use the new name", "reply 2 A to
  the login thread". It waits five seconds with **Undo**, then goes, with the phone locked too.
  An answer goes only while the thread still asks that. Threads on the assistant's machine only.
- Read and stop turns, use saved quick commands and retry failed sends. Attach photos or
  videos to a reply, a chat or a new task, press Send and lock the phone: the thread's machine
  sends the message once they've arrived. Dictation needs Whisper configured on the machine running the thread.
  Drafts survive a restart. Inspect changes, compare pictures with git and pin comments on
  previews. Change thread and project settings or set defaults across connected machines.
  Settings has plan limits and a switch for celebrations.
- The number on the app's icon is the one on its **Decisions** tab: prompts, and questions replies
  and leads asked in the last few hours, on every machine, less what you put away. It follows with the app
  closed, down as well as up, and never buzzes for it. Something put away on the Mac leaves the
  phone's list too. With several machines the closed app's number has what the others had when you
  last opened it.
- Apple push notifications, the icon's number with the app closed and compatible over-the-air updates
  each need server setup.

## Notifications

Set sounds and volume in Settings › Notifications. Drag the ends of **Quiet hours** on the
day strip or type the times and choose nights. Badges still count while sounds and banners are off. Phone alerts for waits and
errors come through afterwards if they still apply. On the phone choose immediate alerts or **Check-ins** that group finished
threads. The **Morning brief** covers overnight work and what needs you, with the Matrix's
top idea when available. The assistant’s home server sends check-ins and the brief.

## What a machine has room for

Many threads can be open at once; what runs out is memory and disk. Observatory watches those on
each machine, and says so when something waits.

- **Tasks start while their machine has room.** A task in Dispatch's queue (from a list, a lead, a
  marked moment or New task) starts unless its machine is low on memory or disk, or at its thread
  limit. Memory is low under a tenth of the machine's (1.5 to 4 GB), or twice that when a Linux
  machine's swap is full, and never holds the only thread there; each thread started in the last minute counts as 1 GB more. Disk is low under 4% free (5 to
  20 GB) where the project's worktrees go. Each machine is judged on its own, so a task held on pc
  holds nothing on this Mac, and the next task in line goes ahead of one that can't.
- **The wait says what's short**: "Waiting: memory is low on pc (2 GB of 31 GB free)" on the board,
  with **Start anyway**. New task says it before you start, a note says it when a task is queued,
  and a lead hears it.
- **Settings › Dispatch & automations › Sessions at once** is the most that work at once on each
  machine. **Automatic**, the default, goes by its cores and memory, between 4 and 12.
- **When a machine disconnects,** the list and the thread remember if it was low on memory
  in the two minutes before the drop. That note lasts through retries until the connection
  returns. A known server shutdown or this Mac going offline takes precedence.
- **Full builds take turns.** In a Claude Code thread, `cargo build`, `test`, `clippy`, `check`,
  `bench`, `doc`, `install` and `nextest` wait for a turn: one at a time on Linux, also shared by the PC sandbox prebuild and
  server updater. Linux also queues the compilation part of `cargo run`. A Linux build waits for at least 6 GiB available (a quarter of RAM on smaller
  hosts), or more if swap is nearly full. Other systems allow two builds with 24 GB of memory
  or more. The thread sees why it waits ("waiting: 2 heavy steps are running on pc (cargo
  test in fix-login, …)"). On Linux a build keeps its turn if its supervisor is killed while the command still runs. A wait gives
  up after 20 minutes with exit code 75, having run nothing, and so does a build at once when its
  disk has under 5 GB free. Any other heavy command can join with
  `observatory heavy -- <command>`; `observatory heavy` alone lists the turns; and
  `OBSERVATORY_HEAVY=off` skips them. Other agents' threads can use the command if it's on their PATH.
- **On Linux, test runs, dev servers and browsers wait for room too.** In a Claude Code thread, a
  JavaScript test run (`npm test`, `vitest`, `jest`, `playwright test`, `node --test`, and the same
  through npx, pnpm, yarn or bun) takes one of two turns of its own, one on a machine with under
  24 GB, so it never waits behind a build. A dev server (`vite`, `next dev`, `npm run dev`) or a
  browser (Chrome, or a Node script that opens Playwright or Puppeteer) waits only for memory and
  holds no turn once it's up. Each needs what counts as low above to stay free, plus 2 GB while a
  build or test run is under way and 1 GB for each server or browser started in the last minute. The
  thread sees "waiting: memory is low on pc (2 GB of 31 GB free)", and the 20 minutes, the exit code
  75 and `OBSERVATORY_HEAVY=off` are the same. Installs, linting, builds, `--version` and a single
  `node --test` file aren't held. What a test run starts doesn't wait, except a full Rust build, which
  takes its own turn.
- **Not covered:** Codex and other agents' threads, whose PATH Observatory doesn't set; browsers an
  MCP server opens; Python's Playwright; and code piped into `node`. Put
  `observatory heavy --kind start --` before a server or a browser, or `--kind test --` before a test
  run, to have it wait.
- **Finished threads clean up after themselves.** When a worktree is removed, the servers its
  threads started are stopped. When its PR merged but it stays (it has a `.env`, say), its servers
  are stopped and its build output (`target`, `dist`, `.next` and the like, where git ignores them)
  is deleted. Only what those threads started in that worktree is stopped, told by the
  thread's id in its environment and never by name, so a helper other projects share stays. A merged
  worktree with uncommitted or newer work is left alone, and so is build output holding a git
  repository. A note says what went.
- **Each machine's memory and disk** show in the status bar's **Machines** item and in **Settings ›
  Machines**, amber when low, with the builds under way and how many wait.


### Scheduling a list

Open **Dispatch board** in the command palette. **Capacity** shows the tightest fresh plan window
for each local provider, available RAM, CPU, the least free space among measured project disks,
builds and thread limits. Connected Linux machines with NVIDIA's system tools can also report
free GPU memory on the single card with the most room. Missing data stays unknown.

1. In **To-do list**, add the work and choose **Route**. **Balance unscheduled tasks** proposes
   placements before you dispatch. It compares available slots, processor load, build waits and RAM.
   Only new worktrees with matching known GitHub repositories can switch machines automatically in
   this proposal. Named skills, shared checkouts and existing chats stay put. You can also choose a
   copy by hand. Check the path, since two projects can share a folder name. Balanced tasks can
   still start while you're away. **Undo** puts the plan back until you edit it.
2. Open **Schedule** on a task. For a new local project thread, use the usual agent, wait for one
   plan, or allow either enabled agent. Either compares remaining percentages at launch, counting
   each task it recently started as 5 points, so a batch is shared between two close plans. Balance
   proposes a 10% threshold. A plan must be above it to start. This is a start condition, not a
   spending guarantee. The limits can change while the task runs. With no fresh qualifying reading,
   it waits. A separate Fable allowance is excluded. Remote tasks use their normal settings.
   You can explicitly choose an enabled Pi or OpenCode agent instead. This uses its configured
   model without checking Claude or Codex plan limits. The agent name alone does not imply local inference.
3. Choose **First**, **Normal** or **Background**. Within a priority, work with more direct
   dependents goes first, then original order. **Wait for check-off** requires an explicit check on
   an earlier task. A stopped agent or a finished turn alone cannot release it. If the earlier task
   fails, retry it or change the dependency. If it was cancelled, the row says so and offers
   **Clear dependency**. **Earliest start** uses local time.
4. A heavy task waits for builds and CPU below 90%. A GPU requirement waits for the chosen amount
   of free memory. Only one such scheduled task occupies a machine at once, and the next one's row
   names it and opens it. A task waiting on you gives up its turn, so two can overlap once you
   answer. **Start anyway** can override a machine wait. Budget and shared-project limits still apply.
5. **Dispatch** confirms the reviewed plan. A queued row lets you edit its schedule. The original
   schedule remains active until **Apply schedule**, which says so if the task has already
   started. Keep the app running to start queued tasks.
   Closing the window does not transfer the scheduler to another computer.

Set **Available now** to an away interval to hold scheduled tasks unless you marked **Can start
while away**. Existing work and tasks without a schedule continue. Plan checkpoints and permissions
still apply. **I’m back** ends the interval early. **Open Decisions** goes to the existing answer queue.

**Last 30 days** uses retained Dispatch batches with known providers. The delay includes deliberate
holds. Check-off time is available for new checks. Output totals are machine-wide, including other
work. Project suggestions compare manual check-off rates only after five recorded outcomes for
each agent and a gap of at least 15 percentage points. Different task mixes can explain a gap.

## Settings

Open it with `⌘,`.

![Settings in light mode: the six themes, then the accents](screenshots/settings.jpg)

Night-blue surfaces with ivory text by default, and the same design by day in Light (ivory pages,
ink-blue text). Every one of the TUI's settings, written to the same files the same way, so a change in either
app shows up in the other. The ones only the TUI uses are on a page of their own, **Terminal app**. Six themes set the
window's surfaces, text and accent: Night watch (the default), Graphite (plain greys), Dusk (plum
and rose), Moss (deep green), Ember (warm charcoal and amber) and Tide (deep teal). Each comes in
System, Dark, Black and Light, and the terminal follows. The iPhone app has the same six in its own
Settings. The accent is the theme's own unless you pick another, and those accents are shared with
the TUI's theme. Each terminal font says its own name, and the one you pick sets a sample under them; `⌘+`/`⌘−`
size it from anywhere.

Settings takes the whole window beside the rail, so its sections are the only list on screen: App
(Appearance, Notifications, Shortcuts, Privacy, Updates), Work (Sessions, Reading & previews, Agents,
Dispatch & automations, Leads, Quick commands), Connections (Machines, n8n), Advanced (Terminal app)
and Projects. Every row says what it does in a line, with **More** where there's more to know. A row
changed from its default has a dot, and a ↺ when you're on it; **Changed settings** shows only those.
Search finds rows, what's behind More, and projects by name. In a narrow window, or on the phone, the
list becomes a menu above the settings.

**Projects** lists **Defaults** and then six projects, with the one you're in among them; **Show all**
opens the rest, with a box to find one (Home is there too, when it's a plain folder). A project's page holds all of its settings: what lives there (for Dispatch), its Run and Open
commands, where tasks run and the branch new work starts from, push after every turn, shared files, worktree scripts, Permissions (ask me, reviewer
approves, run free), Care, keeping threads to the project, its checks, a daily budget and Home. Each saves as you change it; a project without settings yet shows the ones drafted
from its CLAUDE.md or README, saved with your first change. **Defaults** sets Permissions and Care for
every project that doesn't pick its own, and lists the ones that do. On a project's page those
pickers start with **Default (Ask me)**, with **Edit default** beside it. **Project settings…** in a project's right-click menu opens its page, and so does the **…**
in the project's header, whose items go straight to its Permissions, Care, Checks and Lead. A thread
whose project runs free or has a reviewer approving shows it in its top band; click it for that row.

**Ask me** leaves Claude Code's permission prompts to you. **Reviewer approves** asks a
judge through `claude -p` about the request and proposed call. It can allow routine work or
refuse a call that clearly conflicts with the task. Sensitive calls come to you, as do uncertain
answers and timeouts. The permission log shows what it decided.

**Run free** lets a project’s Claude threads work without asking for permission. They start in Claude Code's bypass mode: while some project runs free, nebula starts Claude
through a small launcher (`run-free-claude`, beside Observatory's config, named as Claude's program
in nebula's `config.local.json`). It asks Observatory, for a few seconds at most, whether the
thread's folder is a Run free project's; on a yes it starts `claude --permission-mode
bypassPermissions --settings run-free-settings.json`, and otherwise Claude as before. That covers
every way a thread starts: New task, restart and resume, Dispatch and automations, the phone and pc.
The settings file hands the thread Run free's hook again with hooks forced on, so a checkout's own
settings can't switch it off, and turns bypass mode's one-time warning off for these launches only.
The project's checkouts and worktrees are trusted for Claude, so its folder-trust prompt doesn't
show. An Ask me project inside a Run free folder stays Ask me: the innermost project decides.

Run free has no limits of its own: its hook allows every call, with any tool, anywhere on the
machine (`sudo`, deletes, force pushes, keys and Claude's own settings among them), so nothing in a
Run free thread waits on you. The hook is still there for two things: a thread whose project is
switched off Run free while it runs is asked again, and if Observatory can't run or can't read its
list, a bypass-mode thread's calls are refused until it can (`onFailure: "block"`), since bypass mode
would otherwise allow them unchecked. Reviewer approves keeps the old limits: what they'd have
refused goes to you rather than to the judge.

The old limits refuse `~/Library`, and so does keeping a thread to its project, but a thread may read a
few of Observatory's own files there, so it can debug the app. In
`Application Support/dev.bazil.observatory` and its `dev/` folder: `desktop.json`, `permissions.json`,
`permission-log.jsonl`, `usage-log.jsonl` (and `usage-log.1.jsonl`), and everything in `moments/` and
`pastes/`. Also `Logs/Observatory Dev.log`, `Logs/Observatory Dev live.log`,
`Logs/observatory-serve.log`, and `daemon-start.log` in `Caches/dev.bazil.observatory` and its `dev/`.
Everything else there is refused, a file added later too, because the app's push key, its paired
phones and its pairing codes are in the same folders. So are the folders themselves, and links to
what's refused. The file tools read what's named, and so do commands that only read (`cat`, `grep`,
`tail`, `ls`, `sed -n`, `jq`, `cp` out of them) and `scripts/drive replay`. A line that names them has
to be plain: one with a variable, a `$(…)`, a brace list, a loop, a heredoc, `xargs` or a pipe into a
program that could open files is refused, and the refusal says why. None of it may be changed, and leads are still refused all of `~/Library`. A `sed` script's own files (`r`, `w`)
are checked like any other, and the old limits refuse one that runs commands (`e`). These rules catch
mistakes; code a thread writes and runs can still get past them, and Run free has no limits at all.

**Let the lead decide deletes** is a switch under Reviewer approves on a project's page, off until you
turn it on (it needs a running lead). The reviewer still clears routine calls. When a thread wants to
delete the project's own files, reset or clean its git state, or drop its local data, the project's
lead is asked: it gets the thread's latest request, the exact command and the folder, may look around
with read-only commands, and allows it, refuses it with a reason the thread reads, or leaves it to
you. You're still asked about keys and `.env` files, sign-ins, sudo and system settings, every push,
other machines' databases and anything outside the project, and about any command Observatory can't
fully read (a variable, a script piped in). You're asked as usual, too, when the lead is gone, asleep,
busy, in another project, unreadable or takes over 45 seconds; nothing is ever allowed by default. An
answer counts only from that lead's own thread, for the one command it was asked about, and what the
thread wrote reaches the lead marked as data, so a thread can't approve itself. The list under the
switch shows each decision, who made it and why. A project on another machine uses that machine's lead,
switch and list. Restarting the lead keeps the switch on; a different lead needs it turned on again.

Codex starts through a small launcher too (`codex-launch`, put in the same way wherever Codex has been
used, Run free or not). It gives each thread its own Codex server (`--no-daemon`), so nebula hears
which conversation the thread is in and wakes it there after it's been asleep. A thread nebula never
heard that from wakes in the conversation the Read view shows.

Codex and Cursor threads never ask in any project: nebula starts them with their own bypass flags. A
Claude program you set in nebula yourself is wrapped, not replaced: the launcher runs it instead of
`claude`, and puts it back when Run free goes. Choosing Run
free in **Defaults** asks first; when some projects set Ask me or Reviewer approves on their own, the
dialog names them, with **Switch these to Run free too** to have them follow the default. On a machine
running `observatory serve` without the desktop app open (pc), the serve applies the levels too,
from each project's level as the phone sets it, else that machine's default, so its threads run free
as well. A project on another machine keeps its own level there, apart from this Mac's copy of it:
picking one under a thread or on the project's page saves it on that machine (and says so if it
couldn't), and what the app shows is read back from there.

**Shared files** on a project's page lists what git doesn't carry that each new worktree needs from
the main checkout, such as `.env` or `node_modules`, each **Copy** (the worktree's own, a copy-on-write
clone where the disk allows) or **Link** (pointing at the main checkout's, so one install serves every
worktree). They're put in before the task's agent starts and before the setup script runs. A missing
one is skipped and a file the worktree already has is kept, and the top of `.observatory/setup.log`
says which. A path must stay inside the repo: one with `..`, an absolute one, or one through a link is
refused when added and again when used. **Suggest** offers the main checkout's ignored `.env` files
and its `node_modules` as one-click adds.

**Agents** shows which launch options reach each CLI. The standard picker offers enabled
CLIs from Claude Code, Codex, Cursor, Pi, Muse and OpenCode. Set defaults, trust new worktrees,
let threads work with other agents (off by default; the switch is set on connected machines too),
or install Claude Code status hooks for more precise wait detection. Session settings include
idle timeouts and prewarming. **Remember the last
agent**, under Terminal app, carries a session's agent and model to the next one there.

Each Settings page starts with a summary. **App size**, under Appearance, makes the whole app
smaller or larger in every window but Quick entry's: text, icons and spacing. Reading settings
include text size, width, chat bubbles and whether to preselect a recommended answer; a short
sample under Text size shows what you pick.

**Changed settings** show it: a setting you've changed from its default has a dot by its name, and
**↺** beside it (on hover, or when you're on it) puts it back. A section with one has the
same dot, and **Changed settings**, under the search box, shows just those, in every section.

Settings opens on the section you had open last. **Search** (`⌘F` in Settings) lists the matching
settings under the box, best first: a match on the section's name, then the setting's name, its group,
its description, then other words it goes by. A project's name finds its page. `↑`/`↓` and `↵`, or a click, open one: its section,
scrolled to it and tinted for a moment. The sections count their matches; clicking one while
searching shows only its matches, and clicking it again shows every section's. `Esc` closes an open
menu or dialog first, then the list, then clears the search, then closes Settings. **`⌘K`** finds
settings too ("Setting: Sounds · Notifications") and opens the same way, and links and notices
elsewhere in the app that point at a setting (the triage queue's "Turn on in Settings", a missing
code editor or notes folder) open its row.

## Usage log and marked moments

**Metrics** in Settings › Privacy can record workflow counts, time to answer and terminal
fallbacks without message text. Check **Kept on** for where the records go, including a configured pc.
The Metrics page (from Usage, Settings or `⌘K`) shows them, and says when each error last happened, on
which screens and in which version. Read the report in a terminal with `observatory metrics`. This is
separate from the local usage log.

**How tasks went**, on the same page: of the tasks that merged, how long they took from start to merge, how
long they sat finished before that, how many failed a review or a check, how many waited on you or had you
write again once they were up for review, and the same by agent and model. Each machine works it out for its
own threads from what nebula and GitHub say, app open or closed on a machine that serves the phone. A task is
a worktree's threads up to their pull request merging or closing. Only counts, times, the agent, its model,
the pull request's number and a code in place of the project are kept, never a name, a title or a message.
Tasks under way when it starts are left out of the counts that need a whole view of them. It goes off with
"Note how I use Observatory".

**One alert when errors jump.** When the desktop app, the web page or the phone app fails far more in a day
than it usually does (ten times or more, and three times its usual), or an error not seen in two weeks
happens five times, Observatory says so once: a notification (after the quiet hours), and a card on Home, at
the top of Metrics and at the top of the phone's Tasks. It says how many, what's usual, on which screens and
in which version. **Start a fix** opens New task with that filled in, when you have Observatory's own project;
nothing starts by itself. Once a thread is on it, on any device, the card says a fix is under way, names that thread and where it
stands, and has **Open fix**. When it's merged or put away the card leaves Home and the phone's Tasks, and stays
on Metrics as finished. **Start a new fix** is there when the thread stops with an error, or when the error is still
happening a day after the fix was merged or put away, which the card then says. × puts the card away on every device. The same error isn't told again unless it stopped
for a week, or a later version has it three times as much. It needs three days of use to know what's usual.

**Your week**, the other page of Metrics and a page on the phone (from its Home or Settings), is a week in
two minutes: what got worse or better, and at most three things worth fixing. It's off until you turn on
**Suggest what to fix, once a week** in Settings › Privacy. On Monday mornings, or when you press **Review
now**, your own Claude on the machine that keeps your metrics is handed the numbers, the errors and the notes
of the moments you marked, on that machine and on a Mac that sends its metrics there. It has no tools and starts nothing. Each suggestion says what it rests on, what
you'd gain, and one number it should move, counted by Observatory. **Start this fix** opens New task filled
in; **Not this one** keeps it from being suggested again. When nothing stands out, or too little happened,
nobody is asked and it says so. Home tells you of a review you haven't seen.

**Over time**, the third page of Metrics, says whether you're getting more done: your merged pull requests each
week for up to 16 weeks, in every project or one, and the last four full weeks against the four before. This week is
drawn dashed and never compared, since it isn't over. Under it, each week has how long its tasks took from start
to merge, how many waited on you and how many failed a review, for the weeks Observatory was watching. The count
comes from GitHub, asked by `gh` as you on the machine that keeps your metrics (or this one when that doesn't
answer), and isn't written into the metrics. It counts pull requests, not their size, and nothing pushed without one.

**Read what I wrote, in projects I pick**, a second switch, also hands it your messages in the threads of the
projects you tick, after each conversation's first, and those projects' CLAUDE.md with your own. No other
project's threads are read. It can then suggest a change to your CLAUDE.md, shown as what goes and what comes
in: the file changes only when you press **Approve this change**, and not if it changed meanwhile. A
project's own is changed by a task there. What it's handed goes to whoever runs your Claude, and none of it
into the metrics.

**Fixes you picked** says whether they helped. A fix is in from the day its pull request merges (its task is
told to put a `Weekly review:` line in the description), from when you approve a change to your CLAUDE.md, or
from when you press **It's in**. A week later, with two days more for what a Mac that was away sends (two weeks for merges
undone), its number for the week before is held against the week after:
it helped, it didn't, or too little happened to tell, and then it looks again with a week more on each side,
up to four. It's before and after, not proof: something else may have moved the number too. For one that
didn't help, **Undo or rethink it** opens a task about it, and **Undo the change** puts your CLAUDE.md back.
**Earlier weeks** keeps every suggestion, what you chose and what came of it. One you turned down isn't
suggested again unless its number has got clearly worse since.

The error screen lets you copy details of where the app failed.

**Usage log** (Settings › Privacy, off unless you turn it on): notes what you click, the views
and dialogs you open and how long they stay up, the ⌘ shortcuts you press and the errors you hit,
one JSON line each in `~/Library/Application Support/dev.bazil.observatory/usage-log.jsonl`. Never what you
type, and nothing is sent anywhere. It's there to show where the app gets in your way. A dev build
(`npm run tauri dev`, the sandbox) keeps its prefs, log and moments in a `dev` folder inside that
one, apart from the installed app's.

**Mark this moment** (`⇧⌘M`): noticed something off? This saves the last minute of those events,
what's on screen (the view, project, session and its status, the window's text and what the pointer
was on) and a picture of the window to a folder under `moments/` beside the log, and copies the
folder's path. A card in the corner takes what you saw (`↵` saves it, `⇧↵` is a new line), and the app stays yours to use
meanwhile. Click its picture to fill the window with it and drag to box what you mean (⌘Z takes a
box back, and the card moves to the top to box what's under it). The boxes go in `marked.png` beside the
screenshot, and their positions in `moment.json`. Paste the path wherever you're reporting it, or start a task from it (`⌘↵`): the line under the note picks its project, machine, agent, model and effort, as New task's does. The task asks an agent to fix it in its
own worktree and open a PR for a second agent to review and merge. Those tasks wait in
Dispatch's queue with the rest and run two at a time, so you can mark as many as you like. The
minute is kept in memory whether or not the log is on, and only written when you press it. The
picture needs no permission; with Screen Recording allowed it also has the page open in the browser
tab.

## The cat

<p align="center">
  <img src="cat.gif" width="432" alt="The pixel cat at its telescope under a night sky: a shooting star goes by, and it sits up to watch">
</p>

**And** a pixel cat that plays at the bottom of the sidebar. It chases a
yarn ball, naps, watches the sky through its telescope, and sits up when an agent starts waiting
on you. While a thread works, a second cat keeps it company on the Read view's working line: it
types at a laptop while the agent edits, reads a book while it reads, paces while a command runs,
looks through its telescope during a web search, and sweats when a command fails. Click either cat to say hi, or turn them off in Settings.
