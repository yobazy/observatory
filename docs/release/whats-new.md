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

### What to work on next: the Matrix

⇧⌘R opens the Matrix: your ideas on a chart of value against your own time, and a ranked **Do next** list with Start beside each. Score them with Reach, Impact, Confidence and Effort. Reach is set once per project, and a deadline coming up or already passed lifts an idea's score. **Suggest scores** fills in anything unscored for you to accept or change. The Projects tab ranks which project to give time to first.

### Main stays up to date by itself

Each project's main branch is fetched and fast-forwarded every 15 minutes, when the app comes to the front, after a PR merges and before New task, so new work starts from the latest. It only ever fast-forwards: a checkout with uncommitted changes or commits of your own is left alone, and its row shows ↓N with **Sync now** in its menu. pc keeps its own projects up to date even with the Mac closed.

### Add a project the way you meant to

Add project now offers **Browse folder**, **Clone from URL** with progress and Cancel, and **Create new project**. New projects go in your Projects folder, set in Settings and `~/Programming` until you change it. Pointing it at a folder of repos imports them all as one sidebar folder.

### Every branch by stage, and more from Orca

- ⇧⌘L opens **Stages**: every agent branch across your projects, under Working, Needs you, In review, Ready, Merged and Quiet.
- Each project has its own base branch, and New task can start from any branch, an agent's branch or a PR's own branch.
- **Shared files** like `.env` and `node_modules` are copied or linked into each new worktree before its thread starts.
- A PR's review comments show with their code, and failing checks with their log. Tick which ones go to the agent.
- **Scheduled tasks** on the Automations page run a prompt as a thread on a schedule.
- Give a branch a note, and hide the projects you're not working on.

### More from the phone

The iPhone app changes a project's, a thread's and every thread's settings on each machine. It has a **Tasks** tab showing every thread by where it stands, and opens on **Chat**: one assistant to text, with each project as a channel.

### A new layout: rail, Inbox, side panel and split cards

The app's pages move to a thin icon rail on the left, and Waiting on you, While you were away and Follow up become one Inbox feed, most urgent first, with Answer right in the row. A thread's tabs and actions sit in one slim top bar. ⌥⌘I opens a panel on the right with the thread's changes, files, PR checks and servers beside its conversation. ⌘D and ⇧⌘D split the main pane into up to four cards, so the Read view can sit next to the terminal, the browser or the preview, and each worktree keeps its arrangement.

### The Mac and pc in one list

pc's projects and threads now show in the Mac app's own sidebar, tagged with where they run, instead of in a second window. New task asks This Mac or pc first, defaulting to where the project last ran, and can set a project up on pc from there. A dev server a pc thread starts shows as running and opens from the Mac. Settings › Machines shows whether pc is connecting, asleep or off, with a Retry, and adds a machine with a form that tests it.

### Your iPhone, from Settings

Settings › Machines › This Mac › **Let my phone connect** runs Observatory's server for the iPhone app from the app itself, on your tailnet only, and shows a QR code to pair a phone. A server the old `serve-mac.sh` started is swapped for the app's own the next time the app opens, so your phone keeps its pairing and gets this version. Pair the Mac with another machine's Observatory from the same page.

### Threads that look after themselves

Every thread shows how full its context is. A long idle Claude thread compacts itself before its cache expires, and a thread that hit a usage limit carries on when the limit resets. Both are switches in Settings › Sessions.

### Search everything your threads said

In ⌘K, type `?` (or press Tab) to search your prompts and the agents' replies across This thread, This project or Everything. A match opens the thread's Read view at the turn that said it.

### GitHub from the task box and the PR line

- Paste an issue or PR link, or type `#123`, in New task: the task fills with its title, body and recent comments, on a branch named after it, and the PR it ends in closes the issue.
- Send a PR's open review comments to its agent in one click.
- Merge when ready now waits for the checks to pass instead of merging on the spot.

### When an agent runs out

A thread that hits a usage limit or gets stuck offers **Continue with…**: pick another agent and it picks up in the same worktree with the recent turns and changed files. A card also tells you when Claude Code, Codex or another agent CLI has an update, and updates it in one click.

### Quick commands and a tidier Settings

- Save prompts and shell commands as quick commands, for every project or one, and send them from ⌘K.
- Settings is grouped into clear sections, marks what you've changed and resets any of it in one click. Search and links open it at the exact row.
- Each project gets one settings page, showing where each value comes from.
- Threads count as stale after a week and park after two, both still set in Settings › Dispatch.
