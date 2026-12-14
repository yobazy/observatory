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

### Quiet hours, check-ins and a morning brief

Your phone stays quiet overnight: from 22:00 to 08:00 nothing pushes, and anything still waiting on you or stopped with an error arrives when quiet hours end. Finished threads no longer push one by one. They gather into check-ins at 12:00 and 17:00, and a check-in with nothing in it is skipped. Turn on the **morning brief** for one note a day: what finished overnight, what waits on you, and the Matrix's top idea. Every push now says the answer first: the thread's name as the title and the first sentence of its reply underneath. Set all of it per machine in the iPhone app's Settings, or quiet hours in Settings › Notifications on the Mac.

### A calmer desktop

The app shows less text without losing anything: what came off a screen is now on hover, in a menu or one click away.

- A Settings row is its label and its control. Its explanation opens as a small card when you rest on it, and an ⓘ toggles it on the few labels that can't explain themselves. Hints that say something is wrong stay in view.
- The line above the terminal shows a question for you first, then a failure, each with a ✓ ✕ ● mark. The rest is on hover.
- A PR line keeps what needs you: "#128 · 1 check failing · 4 unresolved". Inbox rows lose their pills and get a thin bar by kind.
- Pages show their counts under the title, and an empty page says its next step in one link, like "None scheduled · New automation".

### A calmer iPhone app

- **Tasks** has one status bar split by state. Tap a pill to see only that state, and pick projects and machines behind one **Everywhere** button. Each row is a mark, one line of title and one of preview.
- **Decisions** shows a newer Claude Code's tick lists as buttons. The phone checks the mark landed on the row you tapped before it presses anything, and says so if it didn't.
- **Settings** looks like iOS Settings: coloured tiles, values on the right, and longer explanations behind (i).
- **Every thread** reads each machine again as it connects, instead of saying "Not reached" for good.
