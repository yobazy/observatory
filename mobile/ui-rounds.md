# iPhone UI review

Expo web in Chromium at 390 × 844, fake Studio socket and HTTP replies only. Night watch in dark and light. Each lossless sheet reads left to right.

1. Chat (older hub), Tasks, Decisions, Projects, Settings, Every thread, Notifications
2. Usage, Projects settings, Garden settings, Garden channel, Pair, Add, New
3. Legacy redirect, Thread, Terminal, Changes, Files, File, Preview

The mock omits settings, usage, diffs and terminal output to exercise unavailable, pending and blank views. Frame strips sample a held + and sheet opening in Tasks, with motion enabled and reduced. Capture intervals vary. These cannot measure native FPS, swipe physics, VoiceOver or haptics. Scores cover observed surfaces and source review.

## Round 1

[Before dark](ui-rounds/base-dark.webp) · [Light](ui-rounds/base-light.webp) · [Frames](ui-rounds/base-sheet.webp) · [Reduced](ui-rounds/base-still.webp)

Start with AA failures across the shared palette. Preserve hues and existing passing pairs.

| Area | Before | After | Evidence |
|---|---|---|---|
|Hierarchy and spacing|7|7|Decisions floats near the title.|
|Typography|7|7|Usage errors read as footnotes.|
|Colour and contrast|5|8|Light Night watch accent on raised rose from 4.04 to ≥4.5. All 18 palettes pass the tested pairs. Overlays remain unaudited.|
|Consistency|7|7|Usage and Changes present failures differently.|
|Touch and gestures|7|7|56 pt add button, narrow sheet grab area.|
|Empty/loading/error|6|6|Usage gives no cue to pull down.|
|Screen transitions|7|7|Tab spring ignores motion preference.|
|Micro-interactions|7|7|Press yields, badge always animates.|
|Animation quality|7|7|Sheet springs but press can stay shrunk on preference change.|
|Native polish|7|7|Grouped settings work well, empty Decisions feels unfinished.|

[After dark](ui-rounds/1-dark.webp) · [Light](ui-rounds/1-light.webp) · [Frames](ui-rounds/1-sheet.webp) · [Reduced](ui-rounds/1-still.webp)

Typecheck and 389 tests passed after including Vite's types for shared desktop imports.

## Round 2

Start from [round 1](#round-1) after captures. Bring the blank Decisions view in line with Chat and make loading and recovery legible in Usage and Changes.

| Area | Before | After | Evidence |
|---|---|---|---|
|Hierarchy and spacing|7|8|The Decisions check has a 64 pt disc and more top space.|
|Typography|7|8|Failure titles, reasons and recovery cues now step from 16 to 15 to 14 pt.|
|Colour and contrast|8|8|Notice uses tested text colours. Disabled settings are still dim.|
|Consistency|7|8|Changes and Usage share a card, Every thread still uses inline warnings.|
|Touch and gestures|7|7|Sheet grip remains 15 pt tall without a title.|
|Empty/loading/error|6|8|Both failures explain pull to retry. Notifications still shows pending controls.|
|Screen transitions|7|6|New reduced tab strip catches a blank frame between Tasks and Projects.|
|Micro-interactions|7|7|Add responds on hold, no live send or arrival in this fixture.|
|Animation quality|7|7|Sheet settles immediately under Reduce Motion, tabs still fade.|
|Native polish|7|7|Clearer recovery, but the first tab switch visibly blinks.|

Typecheck and 389 tests passed. [Tab switch](ui-rounds/2-tab.webp) · [Reduced](ui-rounds/2-quiet.webp)

[After dark](ui-rounds/2-dark.webp) · [Light](ui-rounds/2-light.webp) · [Frames](ui-rounds/2-sheet.webp) · [Reduced](ui-rounds/2-still.webp)

## Round 3

Start from [round 2](#round-2) after captures. Disable the tab transition under Reduce Motion, interrupt control springs when the preference changes and enlarge the drag target.

| Area | Before | After | Evidence |
|---|---|---|---|
|Hierarchy and spacing|8|8|Sheet grip gains breathing room above its first row.|
|Typography|8|8|Sheet title uses the note token. Large text wrapping remains untested.|
|Colour and contrast|8|8|Grip uses faint ink instead of raised fill. No full AA audit of composited controls.|
|Consistency|8|8|Badge and add button share visibility handling. Settings warnings still differ.|
|Touch and gestures|7|8|Sheet drag area now spans at least 44 pt vertically. Native dismissal needs a device.|
|Empty/loading/error|8|8|Recovery cues remain clear. First tab load has no placeholder.|
|Screen transitions|6|7|Loaded tabs switch directly under Reduce Motion. First visit still shows blank frames.|
|Micro-interactions|7|7|Press, pop and breathing reset on preference changes. Static transcript cannot verify sends, arrivals or live status feedback.|
|Animation quality|7|8|Sheet settles, add button uses a clamped spring, reduced tabs skip the fade. No 60 fps measurement.|
|Native polish|7|7|First visit blink and unverified keyboard, haptics and swipe feel limit confidence.|

Typecheck and 389 tests passed. Expo exported the iOS bundle.

[First tab switch](ui-rounds/3-tab.webp) · [Reduced](ui-rounds/3-quiet.webp) · [Repeat](ui-rounds/warm-tab.webp) · [Repeat reduced](ui-rounds/warm-quiet.webp)

[After dark](ui-rounds/3-dark.webp) · [Light](ui-rounds/3-light.webp) · [Frames](ui-rounds/3-sheet.webp) · [Reduced](ui-rounds/3-still.webp)

Stopped after three rounds at 7 for native polish and micro-interactions. A release build on an iPhone against a scripted mock conversation is needed to judge live feedback, frame pacing and gestures. The first-visit gap is visible in the web export. Lazy loading and data flow remain unchanged.

# Stutter first (December 2026)

Mock machines only: two scripted ones with threads that talk back, so sends, replies and a busy machine can be seen. Pictures and frame strips come from the web export at 390 × 844. Dropped frames come from the iOS simulator with a production bundle, counted on the JS thread (a gap over one 60 Hz frame), main and this branch in turn. A simulator on a shared Mac isn't an iPhone: compare the columns, don't read them as device numbers. Haptics, VoiceOver and swipes weren't tried by hand. Scores are an independent read-only reviewer's.

[Before, dark](ui-rounds/smooth-0-dark.webp)

## Round 1

A machine's every event redrew every list and open tab, on every machine. Data that didn't change now keeps its identity, rows are memoised, and a tab out of sight sleeps. Send, reply and glide motion moved to the native driver.

|Area|Score|
|---|---|
|Smoothness|8|
|Visual hierarchy|7.5|
|Typography|8|
|Colour and contrast|7.5|
|Consistency|7|
|Touch and gestures|7|
|States|6.5|
|Transitions|6.5|
|Micro-interactions|8|
|Native polish|7|

[Dark](ui-rounds/smooth-1-dark.webp) · [Light](ui-rounds/smooth-1-light.webp)

Declined: a partly answered decision still clears its card (behaviour), and six tabs stay (decided in #561).

## Round 2

A sent message no longer crosses the rows above it on the web (the simulator still showed it, fixed in round 3), and a reply grows out of its bubble. Sheets fit the screen and scroll. A thread's mark says why it waits, the same one everywhere. A conversation that can't be read says so, with a way on. Switches slide, small targets are 44 pt, a tap on the tab you're on goes to the top.

Dropped frames and the worst frame, two runs each:

|Flow|Main|Now|
|---|---|---|
|Projects, another machine busy|91, 93 (292 ms)|26, 25 (53 ms)|
|Projects, its own threads busy|88, 96 (203 ms)|37, 34 (48 ms)|
|Thread open, another machine busy|252, 256 (4,289 ms)|0, 10 (31 ms)|
|Scrolling a thread|19, 15 (111 ms)|1, 1 (29 ms)|
|Sending, and its reply|84, 85 (560 ms)|37, 36 (240 ms)|
|Opening a running thread|43, 43 (337 ms)|21, 21 (234 ms)|
|To Tasks|31, 32 (260 ms)|14, 16 (148 ms)|
|To Decisions|15, 15 (152 ms)|15, 12 (140 ms)|
|To Settings|12, 10 (202 ms)|9, 10 (141 ms)|
|Going back|7, 7 (128 ms)|8, 8 (142 ms)|

Not better: Decisions, Settings and going back. The first seconds after launch varied too much to call.

[Dark](ui-rounds/smooth-2-dark.webp) · [Light](ui-rounds/smooth-2-light.webp) · [Sending, frame by frame](ui-rounds/smooth-2-send.webp)

|Area|Round 1|Round 2|
|---|---|---|
|Smoothness|8|7.5|
|Visual hierarchy|7.5|8|
|Typography|8|8.5|
|Colour and contrast|7.5|7.5|
|Consistency|7|8|
|Touch and gestures|7|8|
|States|6.5|7.5|
|Transitions|6.5|6|
|Micro-interactions|8|8|
|Native polish|7|7.5|

## Round 3

On iOS, rows still crossed while a message went out: a moving row was measured where it had been drawn, not where it stood. Each row is now measured on a wrapper that never moves, and the dots stay until the reply comes out of them.

A conversation, Tasks, Decisions and Settings draw their list again only when a row changes, not on every word of the status line, step of a send or tab switch. A machine whose nebula never answers says so after eight seconds. Every pressable shows it's pressed, light bubbles stand off the page, and Reduce Motion fades sheets instead of cutting.

|Flow|Main|Round 2|Round 3|
|---|---|---|---|
|Sending, and its reply|84, 85 (560 ms)|37, 36 (240 ms)|22, 21 (119 ms)|
|Opening a running thread|43, 43 (337 ms)|21, 21 (234 ms)|13, 14 (224 ms)|
|To Tasks|31, 32 (260 ms)|14, 16 (148 ms)|8, 8 (121 ms)|
|To Decisions|15, 15 (152 ms)|15, 12 (140 ms)|7, 7 (114 ms)|
|To Settings|12, 10 (202 ms)|9, 10 (141 ms)|6, 6 (98 ms)|
|Projects, another machine busy|91, 93 (292 ms)|26, 25 (53 ms)|31, 30 (49 ms)|
|Projects, its own threads busy|88, 96 (203 ms)|37, 34 (48 ms)|35, 25 (48 ms)|
|Thread open, another machine busy|252, 256 (4,289 ms)|0, 10 (31 ms)|1, 3 (26 ms)|
|Going back|7, 7 (128 ms)|8, 8 (142 ms)|8, 8 (150 ms)|

Not better: going back, and Projects while a machine is busy since round 2.

[Dark](ui-rounds/smooth-3-dark.webp) · [Light](ui-rounds/smooth-3-light.webp) · [Sending on iOS, frame by frame](ui-rounds/smooth-3-send.webp)

|Area|Round 1|Round 2|Round 3|
|---|---|---|---|
|Smoothness|8|7.5|7|
|Visual hierarchy|7.5|8|7|
|Typography|8|8.5|7.5|
|Colour and contrast|7.5|7.5|8|
|Consistency|7|8|7|
|Touch and gestures|7|8|7|
|States|6.5|7.5|7|
|Transitions|6.5|6|6.5|
|Micro-interactions|8|8|7|
|Native polish|7|7.5|7|

## Where it stopped

No area reached 9. Transitions, consistency, touch and native polish ended round 3 where round 1 had them, so the rounds stopped there. Each was scored by a fresh reviewer who saw no earlier scores, and they differ by about a point: smoothness went down while the dropped frames more than halved.

Round 3's bugs are fixed, but nobody has scored the result: a row or the status words could sit one frame out of place as they began to move, the reply box shrank twice after a send, a sheet dragged shut under Reduce Motion jumped back, and Usage, the assistant's setting and a slow conversation waited without a word. Then main came in, with #570 and #571.

|Flow|Main, before|Round 3|Now, with main|
|---|---|---|---|
|Sending, and its reply|84, 85 (560 ms)|22, 21 (119 ms)|17, 18 (90 ms)|
|Opening a running thread|43, 43 (337 ms)|13, 14 (224 ms)|15, 15 (250 ms)|
|Opening a finished thread|27, 28 (276 ms)|–|9, 10 (174 ms)|
|To Tasks|31, 32 (260 ms)|8, 8 (121 ms)|9, 8 (124 ms)|
|To Decisions|15, 15 (152 ms)|7, 7 (114 ms)|7, 7 (134 ms)|
|To Settings|12, 10 (202 ms)|6, 6 (98 ms)|5, 5 (77 ms)|
|Projects, another machine busy|91, 93 (292 ms)|31, 30 (49 ms)|23, 24 (50 ms)|
|Projects, its own threads busy|88, 96 (203 ms)|35, 25 (48 ms)|22, 33 (44 ms)|
|Thread open, another machine busy|252, 256 (4,289 ms)|1, 3 (26 ms)|6, 4 (30 ms)|
|Going back|7, 7 (128 ms)|8, 8 (150 ms)|9, 9 (170 ms)|

What stands between this and a 9:

- Opening a thread, and going back, still has one long frame (130 to 250 ms). What's left is the navigator's own work, which needs a native change.
- It has only run on a simulator. Frame rate, haptics, swipes, VoiceOver and large text need an iPhone.
- The same work is counted three ways (decisions, needs you, ready), each meaning something different.

One reviewer saw a thread go blank for a moment before Back, once in two tries. It didn't happen again in 11 recordings, so it's unexplained.

[Dark](ui-rounds/smooth-4-dark.webp) · [Light](ui-rounds/smooth-4-light.webp) · [Sending on iOS, frame by frame](ui-rounds/smooth-4-send.webp)

## A review's 13 findings, 2026-12-27

Same simulator and made-up data as above, main before against this.

|What|Before|Now|
|---|---|---|
|Opening a thread: longest frame while it slides|151 to 289 ms|45 to 73 ms|
|Opening a thread: its newest reply is there after|506 to 681 ms|724 to 807 ms|
|Reading back as an 8-line reply comes in: what you read moves|464 points|0|
|A 1,000-line diff: opening the file|394 ms|267 ms|
|Its "Show more", first to fifth tap|410 to 496 ms|29 to 37 ms|
|Its lines drawn after five taps|all 960|those near the screen|
|Going back|90 to 138 ms|92 to 123 ms|

The long frame in opening was the conversation being drawn as the screen slid, not the navigator. It's still 150 to 200 ms, but comes once the screen is there, and the reply shows about 0.2 s later for it. Going back is the navigator: it costs the same from an almost empty page. No blank frame before Back in 7 more recordings.

Before, Home as it was; then with where a task goes on its own row, the same with a long name at a large text size, and Newest over a chat you're reading back in. [Dark](ui-rounds/review-dark.webp)

Still for an iPhone: how a drag and the buzzes feel, frame rate, VoiceOver.

## Drags on the UI thread, 2026-12-27

Same simulator, with real touches this time (an XCUITest that taps and drags). With the app's JavaScript blocked for 5 seconds, a sheet dragged slowly by its rows still follows the finger and springs back when it's let go; before, it stood still until the app was free. Filmed as well: a sheet flung shut, a tall sheet that scrolls to its top and then comes along, a decision swiped both ways, a row archived and marked read, and a toast pulled away.

## Calmer screens, 2026-12-27

A fresh reviewer, given only the pictures and the code, put the app at 7.0: calm 6.8, consistency 6.8, states 6.6, native polish 6.2 the lowest. What it named, and what this round changed:

|Seen|Now|
|:--|:--|
|A long command cut at 5 lines on Decisions, with no sign of the rest|"Show all of it", and it opens in place|
|A table in a reply drawn with box characters|A real table, scrolling sideways when it's wide; code in colour|
|Six tabs|Five: the assistant opens from Home (#690)|
|Tasks said its counts three times|Once in the pills, once over each section|
|A thread waiting on you lighter than a finished one|Both semibold; the rest regular|
|"Running the tests… · 2163s —" in a row|"Running the tests… · Reading src/search/index.ts"|
|Two places to tap Start on New task|One, at the foot or on the keyboard|
|"Cannot read property 'state' of null" under a message|"Something went wrong. Try again"|
|22:00 beside 10 PM|Times as the phone writes them|

[Dark](ui-rounds/calm-dark.webp) · [Light](ui-rounds/calm-light.webp)

## iOS's own shell, 2026-12-27

The builds out there already had iOS's tab bar, header and menus in them, unused. Now:

|Before|Now|
|:--|:--|
|A tab bar, titles and round buttons drawn by us|iOS's: glass, large titles that shrink into the bar, SF Symbols, a tap on the tab back up to the large title|
|⋯, ＋ and the filter each opened a sheet|Pull-down menus where you tapped, still open while the agents' news comes in|
|Tasks' ＋ floating over its rows|In the header|
|A thread opened again: grey bars, then its words all at once|It slides in with its words|
|A thread opened for the first time: grey bars, then its words all at once|Its words come up through the bars|
|No way to take code out of a reply but by selecting it|A copy button on it|
|A dead link: Expo's "Unmatched Route"|"Nothing here", and a way Home|

The same reviewer put that at 7.6. What it named next, and what changed:

|Seen|Now|
|:--|:--|
|Yes, with `rm -rf` in the part of the command cut off|A command that can't be undone is whole from the start; any other says how many lines are out, and shows its last ones|
|Holding a row opened a sheet of words|iOS lifts the row and opens its own menu, on Home, Tasks, Projects and a project's page|
|A message ("Copied the link") hidden by the keyboard, and behind New task|Over both|
|Times typed as 22:00, and a mistyped one lost|Wheels to turn; each check-in a row of its own|
|Projects' search box drawn by us|iOS's own|
|Coral on links, code, scores and what waits on you|Coral for the one thing to do and what waits on you; the rest is ink|
|Cards a shade off the page on dark|A step lighter|
|Restart stopped a working thread at a tap|It asks first|
|A thread read once its screen had opened|Read as your finger lands on its row|

[Held, search, times](ui-rounds/held-dark.webp) · [Dark](ui-rounds/shell-dark.webp) · [Light](ui-rounds/shell-light.webp) · [Menus](ui-rounds/shell-menus.webp)

## Nothing lost, nothing silent, 2026-12-27

A fresh reviewer put the last round at 7.8, and marked it down for lost words and screens that say nothing. What it named, and what changed:

|Seen|Now|
|:--|:--|
|Words typed while a recording was being read were wiped|What was said goes after what's typed by then|
|Home's words, changed in New task, came back as they were|They're the same words in both|
|The line for your own answer behind the keyboard, under a tall prompt|The prompt gives way and scrolls|
|Add project's button behind the keyboard|On top of it|
|A terminal blank for good once iOS had ended its page, or when it couldn't attach|It attaches again; or it says why, with Try again|
|Notes "Reading…" for ever, a file search that failed without a word, a white page for one that won't load|Each says so, and reads again|
|An outline round Yes for an `rm -rf`|No answer is lit when it can't be undone|
|Restart from a thread's settings, unasked|Asked, like everywhere; so are removals, in iOS's own alert|
|A held project, machine or decision: nothing, or a sheet|iOS's menu, as for threads|
|Two sheets gone at once, others that moved only by the grabber|All slide out, and come along when their list is pulled down|
|Home's box a slab over the list|Glass, with the list going on under it|

[Home, Decisions, Notifications](ui-rounds/glass-light.webp)

## What you began is still yours, 2026-12-27

A fresh reviewer put the last round at 8.0. What it named, and what changed:

|Seen|Now|
|:--|:--|
|A line typed for one question went to the next one that came up|It isn't typed: it says so and keeps your words|
|A recording that couldn't be read was thrown away|It's kept, with Try again|
|Start, and Home's arrow, went without the words still being read|They wait for them|
|A lead's question took the box from under your thumbs|It waits over the box, as in a thread|
|Photos in a box, or in a message not sent, gone with the app|They're there again, and go up again|
|A machine paired again was a second one|The same one, with its drafts|
|Put away, with no way back|Undo|
|"Reading" for ever on Your week and a file while its machine is away; "Nothing needs you" before anything was read|They say it can't be reached|
|Messages over Home's box, and over a question|Above what's at the foot; over a tall question, at the top|
|Every branch of a repo in New task, one under the other|The first few, and a box to find one|
|A picker's list behind the keyboard|The keyboard goes|
|"2 ›"|"Next · 2", and a title that stops short of it|
|What a command is, in the command's own type|Its name over it; the command alone in its box|
|The keys squashed under a tall question|The question gives way|

[A question that changed, New task, Home](ui-rounds/yours-dark.webp)

## A Yes goes to what you read, 2026-12-27

Another fresh reviewer put that at 7.7: it found a Yes that could land on a command you hadn't seen. What it named, and what changed:

|Seen|Now|
|:--|:--|
|Yes, y and a typed line checked the words of a question, not the command under them|They check both, and press nothing when it's another|
|A machine that didn't answer read as "isn't asking that any more", and took the question away|The question stays, and it says the machine didn't answer|
|A line half typed, gone when its panel went|It's there when the panel is back|
|The keyboard's Send on an empty line pressed Enter|It does nothing; ⏎ beside it does|
|An `rm -rf` marked only by what wasn't lit|"You may not be able to undo this."|
|A reply on its way, cut off by the phone put away|It has the few seconds iOS gives to finish|
|New task forgot its agent, model and branch|Kept with its words|
|Home's box, a third of the screen with nothing in it|One line, until you write|
|Long errors gone in 2.4 s|They stay as long as they take to read|
|Words at 16 pt, terminal keys at 36|iOS's 17, and 44|

[Home at rest, and writing](ui-rounds/rest-dark.webp)

## Put it away and it still happens, 2026-12-27

A fresh reviewer put the round before at 7.6, and looked hardest at what happens when the phone is pocketed or a machine is asleep:

|Seen|Now|
|:--|:--|
|Go ahead and Yes went to the thread whatever it had said since|They read it again first, as picks do, and stay Not sent if it moved on|
|An answer in its Undo time waited for you to come back|It goes as the phone is put away, and it says so when you're back|
|A task couldn't be sent to a machine that's away|It starts once the machine is back; Cancel gives the words back|
|The app closed while tasks waited: their words came back as one draft|Each comes back as its own row, going where it was|
|Pocketed while a worktree was being made, a task failed|It goes on in that worktree once the machine is back|
|Trying a failed task again made a second worktree|Retry, or the next task there, starts in the first|
|A machine that removed this phone was waited for|It says to pair again|
|A command and the note under it read as one|A blank line between them|
|Notifications offered in a card a quarter of the screen high|One row|
|Your week said Try again to an older Observatory|It says how to update it|

[Pocketed mid-answer, and back](ui-rounds/pocket-dark.webp) · [A task for a machine that's away](ui-rounds/away-dark.webp)
