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
