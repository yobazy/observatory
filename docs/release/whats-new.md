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

### Six themes

Night watch, Graphite, Dusk, Moss, Ember and Tide, on the desktop and the iPhone. Settings › Appearance.

### See every thread and what it's doing

- A new **Threads** page shows every thread in tabs: Active, Needs you, Working, Done and Archived. You can sort and filter them by project.
- Each row starts with its state as a coloured word: Needs you, Working, Ready for review, Done. Unread has its own dot.
- Hover an idle thread's dot to mark it done, with Undo. The pictures it made show under its row.
- Long lists fold behind a count and show the first five. Decisions you've answered collect under a folded **Resolved**, whether you answered in the Decisions panel or in the thread.

### The reply box knows its thread

- A strip under the reply box shows the thread's permission mode, its model and effort, and how much context is left. Click any of them to change it, with each choice explained.
- When you start a new thread, a **model · effort** button next to Start picks them for that thread only. Your default stays the same.
- Long pastes become a file, ↑ brings back earlier prompts, and you can steer a thread while it's working.
- If the thread's machine is offline, the reply box says so and waits.

### Reading a thread

- Hover any message to react, reply with a quote, copy it, or get a reminder later (in an hour, this evening, tomorrow morning).
- While a thread is working, its earlier steps fold behind "› N earlier steps", and a failed step reads as one warning line.
- **Normal**, **Thinking** or **Verbose** decides how much of the work shows. Set it in Settings › Reading & previews, or for one thread from its ⋯ menu.
- Diffs are in colour, with the changed words marked. The view stays fast on long threads and keeps your place in each one.

### Decisions you can answer at a glance

Each option says what picking it will do, and Confirm waits until you've picked one. "3 of 9 ‹ ›" steps through the open decisions.

### Find what your threads made

⌘K finds the pictures, mockups and files your threads made, and says what each result is. ⌘↩ opens one in its app. The app only opens files inside your projects, the temp folders and its own folder, and it never opens a program.

### A thread can start a thread on another machine

An agent can run `observatory spawn --on pc --project <name> "<task>"` to start a thread on another machine you've paired, using the pairing you already have. `--model` and `--effort` choose how that thread runs.

### And smaller things

- Every Settings page opens with one sentence on how things stand.
- Quiet hours are a day strip with handles, and each machine says when it was last checked.
- Scheduled jobs read as sentences, grouped into Running, Scheduled and Not running.
- The inspector opens on the thread's machine, repo and branch, with Plan and Details tabs.
- Empty places say what will show there, with a button to start.
