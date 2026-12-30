# Motion

How things move in Observatory. Working in it should feel smooth and quick to answer; motion
supports that and never gets in its way. The rules follow Apple's fluid-interface guidance.

## Rules

1. **Answer at once.** A press shows on pointer-down. No motion waits before it starts.
2. **Never block input.** Everything can be interrupted and turns back from where it is. Anything
   leaving takes no clicks (`useExit` copies are inert).
3. **Leave the way you came.** Menus grow from where you clicked and fade back; a page slides 12px
   in and slides back out; a toast rises from the edge and sinks.
4. **Bounce is earned.** Springs are fully damped by default. Overshoot only for a once-off "it
   happened": a finished turn's dot, a new badge. Never on clicks, menus or dialogs.
5. **Brief.** Routine UI reads in under 300ms. Leaving is quicker than coming.
6. **Transform and opacity only.** Don't animate width, height, top, left, margin or box-shadow.
   Lengths become `scaleX` from an edge; a breathing halo is a pseudo-element's opacity.
7. **Reduce motion is a crossfade, not nothing.** Under it every token is a short fade and every
   distance (`--rise-panel`, `--shift-view`, `--scale-*`) is zero, so a change still reads.

## Tokens

Springs are SwiftUI's (duration `d`, bounce `b`): stiffness (2π/d)², damping 4π(1−b)/d.
`src/nebula/motion.ts` has them as data (`spring()`, `SPRINGS`, `T`, `EASE`), and the phone uses
them too. `styles.css` has the same curves as `linear()` easings; `tests/springs.test.mjs` keeps
the two in step. Durations are each spring's settle time. The curve front-loads, so 385ms reads
as about 180ms.

| Token | Spring | CSS | Use |
| --- | --- | --- | --- |
| `--t-micro` | smooth 0.2 | 270ms `--ease-smooth` | hover, highlight, chevron, color, press release |
| `--t-ui` | snappy 0.3 | 385ms `--ease-snappy` | popover, menu, fold, list reflow, toast |
| `--t-view` | smooth 0.35 | 470ms `--ease-smooth` | page switch, dialog |
| `--t-gesture` | snappy 0.4 | 510ms `--ease-snappy` | drag let go |
| `--t-exit` | ~0.6 of coming | 170ms `--ease-smooth` | anything leaving |
| `--t-key` | — | 100ms | the palette: opacity only |
| `--t-layout` | — | 240ms | what still lays out per frame: a fold's height |
| `--t-chat` | smooth, ω 16 | 530ms | the chat's glide and a reply landing (Duet's spring) |
| `--ease-bouncy` | bouncy 0.3 | with `--t-ui` or `--t-view` | the once-off "it happened" |

Under Reduce motion they become 100–180ms (`T_REDUCED`); timers waiting on CSS read them with
`dur()`. The older role names (`--dur-quick`, `--dur-enter`, `--dur-panel`, `--dur-fold` for
chevrons, `--fold-ms` for a fold's body, and their `--ease-*`) are aliases of these. Prefer the `--t-*` names in new code. In script,
use `T` from `motion.ts` and `ease()` from `reducedMotion.ts`, and `reducedMotion()` or
`useReducedMotion()` rather than `matchMedia`.

## Patterns

| What | How | Where |
| --- | --- | --- |
| Press | scale 0.97 (icons 0.91) or a row darkens, at once; springs back on micro | `.btn`, `.icon-btn`, `.rail-btn`, rows |
| App rail | the icon under the pointer grows to 1.25 (`--scale-near`), the two either side less, on micro; only the glyph, so badges and layout hold still | `.rail-btn` |
| Dialog | backdrop fades; panel 0.96→1 + opacity on view; out on exit | `Scrim.tsx`, `@keyframes grow` |
| Menu, popover | 0.95→1 from the click (`transform-origin`), ui; picked item blinks 80ms; fades out | `Menu.tsx`, `@keyframes pop` |
| Palette | opacity only, `--t-key` both ways | `.palette` |
| Page switch | the page is there at once; its content fades in with a 6px slide on ui; back to the threads, a copy slides out | `ViewStage.tsx` |
| Fluid, into a thread | what you clicked grows into the workspace and fades by 60%, its name goes to the thread's, and the workspace grows from the same place, on view; going back, by any way to Home, the conversation shrinks onto its picture and fades by 60% as Home comes in under it, and its name goes back under the picture (out of view on the board, or under Reduce motion, it only fades); another thread of the workspace changes the conversation at once | `fluidMotion.ts` |
| Fluid's open board | a drag or a pan follows the pointer with no easing; Fit, Tidy up, zoom buttons and an edge marker glide the view on view; new things fade in where they lie, and nothing else moves for them; what you open grows from 0.9 out of the thing you pressed on view and shrinks on exit (a live page doesn't scale: on the Mac it's a view of its own) | `fluidSpace.css` |
| Toasts | rise from the edge; older step back (0.95, −8px a step, 3 max); hover holds | `Notice.tsx`, `toasts.ts` |
| Overlay panel | transitions + `@starting-style`, `data-state="closing"` | `usePresence.ts` |
| Unmounted outright | an inert copy plays the exit; a reopen comes back from it | `useExit.ts` |
| List rows | FLIP on WAAPI, `composite: "add"`, ui, only when the keys change (join, leave, reorder); joining fades in from −4px (20ms apart, the 7th on with the 6th); leaving fades to 0.98 on exit; more than 8 at once, or another list (`scope`), cuts | `useFlip.ts`, `ListMotion.tsx` |
| Selection | one fill under the rows slides on micro, starting on the press; it rides its row's glide; picks under 100ms apart move it at once | `ListMotion.tsx` |
| Decisions' deck | the next card comes up 28px from its edge behind, on ui, and the edges behind step up with it; an answered one is thrown off the page whole on ui, over the next, which is there at once; going back returns one from the left; all fade alone under Reduce motion | `decisionDeck.css` |
| Decisions' trail | an answer's mark lands in its project's color, once, bouncy on view; the option picked fills from its key on micro | `decisionDeck.css` |
| A card's own questions | the next slides in 24px from the way you went, on view | `decisionsPage.css` |
| Fold | body on `--t-layout`, first rows 15ms apart, chevron on micro | `Fold.tsx` |
| A fold over the reply box (earlier decisions, todos, teammates) | height on `--t-layout` up to its tallest, the box under it still; its content fades with it, out on exit; pressed mid-way it turns back from where it is; Reduce motion only fades | `DockFold.tsx` |
| Column hide/show | grid changes once; columns slide on transforms (reopened mid-slide, from where they are); the terminal keeps its width until the end, so no strip opens; refits once | `startSlide` in `Resizer.tsx` |
| Hover card | grows from its row (0.96), fades out | `HoverPreview.tsx` |
| Loading | nothing for 120ms, then a skeleton at size; spinner after 300ms, kept 300ms; content fades in once | `Loaded.tsx`, `loading.ts` |
| Cards | a new one grows from its outer edge, a closed one shrinks toward it; neighbours slide over; only when the set of cards changes (not while dragging a divider or resizing) | `useCardMotion` in `Canvas.tsx` |
| Matrix | a dot whose score changed glides to its place | `useDotGlide` in `MatrixChart.tsx` |
| A lead's talk | your message flies from the box to its place, on `--t-chat`; the rest glides to make room, near the view only; the reply lands from 8px where the dots were; an answered question keeps your pick a beat, then lifts 10px and goes, and only then does the rest move and the next come in; the page changing shape (a question opening, the last one answered) glides the talk and the pane across; your scroll wheel stops all of it; Reduce motion crossfades | `talkMotion.ts` (what moves), `useTalkMotion.ts`, `TalkBody` in `TalkParts.tsx` |
| Status | color moves on micro; done drops and bounces once; waiting wiggles once; working loops; never in the first second or for more than 3 at once | `StatusDot.tsx` |
| A working thread's step on Fluid's desk | the words fade in whole on micro as they change; its dots pulse in turn, on the first three working only; still under Reduce motion | `fluid.css` |
| Counts | the rail badge rolls its digits, up or down by sign; the status bar crossfades (one event, one motion) | `RollingNumber.tsx` |
| Window behind | the rail's and title bands' text colors step 20% toward the night (`--text-dim` and kin): words and glyphs dim; pills, plates and badges keep their colors | `windowFocus.ts` |

## The phone (mobile/)

The same springs: `lib/joy.ts`'s `SPRING` is `motion.ts`'s presets as Animated.spring takes them
(stiffness and damping, mass 1): release on micro, a sheet on view, rows on ui, a drag let go on
gesture (flung: bouncy 0.4). Releases hand over the finger's speed (`releaseVelocity`, vx × 1000).
A press lands at once (scale 0.97) and springs back on micro; rows darken (`C.press`).
LayoutAnimation is for a discrete change only (a row joining or leaving, a tap folding a
section): rows move on the ui spring, and nothing under Reduce Motion. Tabs, headers and their menus move as iOS moves them. Haptics,
once per event as it happens: a pick is selection, a swipe's detent is light, a thread starting to
wait on you is a warning, a turn finishing is a success (`useStatusHaptics`, one for a batch).

- What's dragged follows the finger on the phone's UI thread (react-native-gesture-handler and
  -reanimated: `lib/swipe.ts`, `lib/sheetDrag.ts`), so it keeps up while the app is busy. It's caught where
  it is on screen, on its way or not, and what's behind it
  (a sheet's dim) follows its place, not a timer. Letting go does what the last buzz said, and a
  finger wavering at the line doesn't buzz again (`swipeSide`).
- The agents' news never moves a list under your finger: it waits for the list to stop, then springs
  in at the top and, further down, changes around the row you're looking at (`lib/steady.ts`,
  `lib/readBack.tsx` for a chat). What you did yourself is never held.
- A row held is lifted by iOS, which draws its menu (`components/HoldMenu.tsx`): the menu is made as the
  finger lands, so a list draws none of them. A segmented control's plate goes with the finger too.
- What a screen has read is drawn once it has slid in (`lib/settled.ts`), coming up through its
  placeholders (`Veil`). A conversation read a moment ago slides in with its screen
  (`nebula/useTranscript.ts` keeps the last ten), and one new to you is read as your finger lands on its row (`readAhead`).
- What sits on the keyboard moves on the keyboard's own curve (`useKeyboardHeight(true)`).

## Known exceptions

Still animating layout, each kept short on `--t-layout`: a fold's `grid-template-rows`, the height
of one over the reply box, and a project's margin as it opens, the add-project progress width, and a finished turn's work closing
behind "Worked for" (`.rd-leave`: it fades on exit first, then its rows and the gap above close;
under Reduce motion it goes at once). Card sizes in a split change at
once (only their places slide). Under Reduce motion a column, a split card and a fold crossfade
rather than move.

## Don't

- Bounce on clicks, menus or dialogs, or ease-in on anything coming.
- Animate layout properties per frame, `backdrop-filter`, or blur.
- Leave `will-change` on; add it only while something moves.
- Use View Transitions for anything frequent: they swallow clicks while they run.
- Loop for decoration where a status isn't ongoing. Home's sky is the one place that does (`homeSky.css`: far
  stars and clouds, three layers, transform and opacity). Loops (working, the pet, the welcome) keep their
  own slower timings.
