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
