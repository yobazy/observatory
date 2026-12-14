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
| `--ease-bouncy` | bouncy 0.3 | with `--t-ui` or `--t-view` | the once-off "it happened" |

The older role names (`--dur-quick`, `--dur-enter`, `--dur-panel`, `--dur-fold`, `--fold-ms`
and their `--ease-*`) are aliases of these. Prefer the `--t-*` names in new code. In script,
use `T` from `motion.ts` and `ease()` from `reducedMotion.ts`, and `reducedMotion()` or
`useReducedMotion()` rather than `matchMedia`.

## Patterns

| What | How | Where |
| --- | --- | --- |
| Press | scale 0.97 (icons 0.91) or a row darkens, at once; springs back on micro | `.btn`, `.icon-btn`, `.rail-btn`, rows |
| Dialog | backdrop fades; panel 0.96→1 + opacity on view; out on exit | `Scrim.tsx`, `@keyframes grow` |
| Menu, popover | 0.95→1 from the click (`transform-origin`), ui; picked item blinks 80ms; fades out | `Menu.tsx`, `@keyframes pop` |
| Palette | opacity only, `--t-key` both ways | `.palette` |
| Page switch | crossfade + 12px slide on view; back slides out | `ViewStage.tsx` |
| Toasts | rise from the edge; older step back (0.95, −8px a step, 3 max); hover holds | `Notice.tsx`, `toasts.ts` |
| Overlay panel | transitions + `@starting-style`, `data-state="closing"` | `usePresence.ts` |
| Unmounted outright | an inert copy plays the exit; a reopen comes back from it | `useExit.ts` |
| List reorder | FLIP on WAAPI, `composite: "add"`, ui | `useFlip.ts`, `useGlide.ts` |
| Status | color moves on micro; done drops and bounces once; waiting wiggles once; working loops | `StatusDot.tsx` |
| Counts | digits roll, up or down by sign; tabular figures | `RollingNumber.tsx` |
| Window behind | the rail and title bands dim to 0.6 | `windowFocus.ts` |

## Don't

- Bounce on clicks, menus or dialogs, or ease-in on anything coming.
- Animate layout properties per frame, `backdrop-filter`, or blur.
- Leave `will-change` on; add it only while something moves.
- Use View Transitions for anything frequent: they swallow clicks while they run.
- Loop for decoration where a status isn't ongoing. Loops (working, the pet, the welcome) keep their
  own slower timings.
