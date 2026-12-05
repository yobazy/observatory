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

### A browser and your files, inside the app

A dev server's address now opens as a browser tab in the preview, with back, reload, Phone and Tablet widths, zoom and find in page. Its console errors and failed requests collect under Console, and one click sends them to the thread. Take a screenshot, mark it up with arrows, boxes and text, and send that too. ⌘P finds a file in the thread's checkout, ⇧⌘F searches every file, and ⇧⌘E docks a file tree coloured by git status. CSV files open as a sortable grid, and Mermaid blocks in Markdown are drawn.

### One sidebar column

Projects and their threads now share one column. The project you're in folds open under its row, the others stay one line, and + on any row starts a task there. ⇧⌘S groups every thread by status instead. ⌘B shrinks the column to a rail of project icons that fly their threads out on hover. Settings › General › One-column sidebar brings back the two columns.

### Needs you means it

A thread is flagged as needing you only when its screen or hooks show a real wait: a permission menu, a question, a sign-in. Thinking, reading files or waiting on subagents no longer counts, so the notifications, the badge and your leads' "needs you" events quiet down. When it does need you, it says why ("Waiting on you: needs permission"), and each item under **Needs you** in a reply says why the agent can't do it itself.

### Decisions you can answer faster

The option a reply recommends is the main button, and Enter takes it. Every decision has a Decline. When an agent asks a decision again, the older one folds away as superseded. If a decision changed after you picked, your answer doesn't go: the card says so and asks you to pick again.

### A status bar, and a new typeface

The app is set in Geist, and a status bar along the bottom shows today's usage and limits, working and waiting threads, the branch, live dev servers, Keep awake and nebula's connection. Right-click it to choose what shows.

### And smaller things

- Give a thread a care level: Quick skips the check before done, Careful always gets it.
- Draft a commit message or PR description from the diff, beside Commit & push and Open PR.
- A mini board (⌘K "Mini board") keeps needs you, working and done lanes on top of other windows.
- Old worktrees can clean themselves up once merged or untouched (Settings › General › Old worktrees, off until you turn it on).
- A lead hears a short report when a thread it started finishes.
- On the map (⇧⌘G), threads circle their lead, slow down near the pointer and stop under it with a summary card.
- A shorter README, with the full feature list in docs/FEATURES.md.
