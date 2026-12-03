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

### A Read view that shows the work

The Read view now shows how long each command took and why one failed, with its exit code. Diffs have real line numbers, and each finished turn lists the files it changed. Thinking folds into "Thought for 12s", and a quiet turn folds into "Worked for 2m". The agent's todo list docks above the reply box. Subagents get their own rows, and you can open each one to read its transcript. Type `/` in the reply box for commands and skills, or `@` for the project's files.

### Every agent on one map

Press ⇧⌘G to see every agent as a star: the top lead, each project's lead, and the threads under them, with lines for who started whom and who's talking to whom right now. Click a star to read and reply. Drag a thread onto another lead to hand it off, or onto the stop dock to stop its turn.

### Threads that stay in their project

Each thread stays in its own project. It asks before it reads, edits or starts threads anywhere else, and the Read view shows that as "Leaving <project>". A project's card can also let its threads run without permission prompts, and keys, sign-ins and `~/Library` stay off-limits either way.

### And smaller things

- Mark a thread active (⇧⌘A) to highlight the ones you're still working on.
- Pictures you drop on the Read view land in the reply box, and show under your message once it's sent.
- Select and copy text in a markdown or text file open in the preview.
- A lead whose session died mid-turn gets your message instead of queueing it forever, and waking a lead no longer pulls the screen to it.
- A removed worktree's threads go with it.
- The Reader says when a thread deleted or published an artifact.
