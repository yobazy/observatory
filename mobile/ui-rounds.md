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
