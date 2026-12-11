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

### Observatory on your phone

`observatory serve` runs the app without a window on an always-on machine, and a browser or your phone's home screen opens the same app from it, over your tailnet only. On a phone the thread list comes first, a tap opens a thread's Read view with the reply box, and "Add to Home Screen" opens it full screen. It refuses anyone but you. Setup is in docs/SERVE.md.

### A reviewer for permission prompts

A project's card now offers three ways to handle permission prompts: Ask me, Reviewer approves, and Run free. With Reviewer approves, a judge model looks at each prompt next to the thread's task. It allows reading, edits in the project, builds and tests, and hands you anything destructive, outside the project, touching secrets or going over the network. The card lists its recent decisions, with the reason and the cost of each.

### Find the projects that matter now

Pinned, Recent and Active chips sit under the project filter. Recent is the last seven projects you were in, and Active lists the threads you marked active (⇧⌘A). By status gets an Active lane too. Projects and folders now fold open and shut smoothly, and the sidebar's toggle, row buttons and cards move instead of snapping.

### The Read view keeps up with you

- ⌃C stops a running turn, as in the terminal, and keeps what you've typed so you can send the correction straight after.
- A reply you queue goes in as soon as the turn ends, even while background agents are still working.
- Opening earlier turns keeps your place: they open above you and you scroll up into them.
- After Claude compacts a conversation, its recap folds into one line.
- Long file paths show in full, wrapping between folders.

### Fewer questions

- Threads write to your Obsidian vaults and Claude's memory folders without asking. They still ask before deleting a note.
- A path check no longer asks about slashes in patterns, scripts or text, only about real paths outside the project.
- A worktree cleans itself up once its PR merges and its threads have stopped, for every branch, not only moment tasks.
- Threads can read the app's marked moments, so a moment task can see what it's about.
