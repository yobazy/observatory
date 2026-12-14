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

### The chat moves, instead of jumping

Sending and replies now flow the way a messaging app does, on the desktop Read view, the phone web view and the iPhone app:

- **The chat glides.** When something appears, everything above it slides up on a soft spring instead of jumping into place.
- **Your message becomes its bubble.** It leaves the reply box at the box's width and settles into its bubble. **Seen** follows a moment later.
- **The pill builds itself.** First a dot, then its words, one at a time, with the pill widening to fit.
- **The reply grows out of a waiting bubble.** A small "• • •" bubble waits where the reply will go. When the answer comes, that bubble widens into the reply and the text sweeps in from the left.

With Reduce motion on, it's all plain fades. Chat bubbles off keeps the old Read view.

### A quieter thread view

The summary line over each thread ("Working · 18m · Ran 2 commands") is gone; it stacked up and took room for little. Review changes is still in the band, the sidebar and the row menus.
