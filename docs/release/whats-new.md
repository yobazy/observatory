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

### Threads that read like a conversation

The Read view is now a chat. Your messages are bubbles in the project's colour, so each project feels like its own room, and replies sit in soft grey bubbles. Times show only where time has passed, as a small line like "Yesterday 10:28 PM"; rest on a message for its exact time. The reply box says "Message storefront". Prefer the old look? Turn off **Chat bubbles** in Settings › Reading & previews.

### Watch a reply arrive

When the agent picks up your message, **Seen** appears under it. A small pill sits where the reply will go and changes its word as the work moves: Getting ready, Reading retry.ts, Running npm test, Thinking · 13s. While it works, Send becomes a round **Stop**. Then the reply lands whole, its answer chips follow, and the pill and Seen fade away. With Reduce motion on, it's all plain fades.

### The phone, the same way

- **The phone web view** shows a thread as a chat: the project's icon in its colour, a pill reply box with the mic, answer chips in one row you swipe, and Copy or Point at this behind a long press on a reply.
- **The iPhone app** has the same bubbles and dividers, and replies arrive the same way, with a light tap when one lands on the screen you're watching. A lead's replies keep its pet's colour.

![A reply on its way in the iPhone app: Seen under your message and the pill getting ready](docs/release/phone-arrival.jpg)

### Go to

Search every project and thread from one sheet: the magnifier in the phone's Threads header, or in the iPhone app's Chat and Tasks. With nothing typed it lists what needs you first, then what's new, then recent, with labels like "Needs you · pc". In a thread, **Next needing you** (or "2 ›" in the iPhone app) opens the next one waiting on you.

### Quiet hours on a strip of the day

In the iPhone app's Settings › Notifications, your quiet hours, check-ins and morning brief are drawn across the day: a night band with a moon, a sun for each check-in, a sunrise for the brief. Drag either edge of the night to change quiet hours, in 15-minute steps.

![Quiet hours, check-ins and the morning brief on a strip of the day](docs/release/quiet-strip.jpg)
