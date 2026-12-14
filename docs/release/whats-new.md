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

### Updates finish by themselves

An update that has downloaded now installs at a quiet moment: when you're away from the Mac, with nothing typed, no dialog open and no terminal in use. The app saves where you were first (the view, the open thread and its cards, scroll, unsent drafts, the window's place) and reopens there, without taking focus if it was in the background. Afterwards a note says "Updated to 0.x.y · What's new". Settings › Updates › Install updates switches back to Ask me first. This is the first release that has it, so you'll see it working on the next update.

### Run free never asks

A Run free project's Claude threads now start in Claude Code's bypass mode, so nothing stops to ask, not even writes to `.claude/` or git hooks. The hard limits still hold: the Library folder, keys and sign-ins, `sudo`, deleting outside the checkout, force-pushing main, and changes to your shell, git and Claude settings are refused. Run free also works anywhere in your home folder, and a new project picks its level when it's added.

### Everything moves on springs

Dialogs, menus, popovers, pages, toasts and hover cards now leave as smoothly as they arrive. Rows glide when they join, leave or reorder, one selection fill slides between rows, status dots change color smoothly ("done" bounces once, "waiting" wiggles), and presses give at once. With Reduce motion on, it all becomes short fades.

### A calmer sidebar and Inbox

- Inbox rows are two lines: who and when, then the project, a branch chip when it isn't main, and the last turn as marks (tests, build, pushed, PR, merged, files edited). They're grouped under Waiting on you, Today, Yesterday, This week and Earlier.
- Thread rows in Projects are one line, with their status as a mark on the plate.
- A branch's stats are chips: files changed, +N and −N, ↑ to push, ↓ behind.

### Pick folders on another machine

Adding a project on pc from the Mac or the phone opens a folder browser instead of a path box: crumbs, Home and Programming shortcuts, and `git` and `project` marks on folders. The button names what it'll do ("Add observatory"), and Go to… still takes a typed path.

### The Matrix sees work in motion

Threads already moving (working, waiting on you, unread, or with an open PR) show in a new In motion list and as rings on the chart, scored by the effort you have left. A started idea whose thread merges moves to Landed, and Do next warns when a project already has several threads moving.
