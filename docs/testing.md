# Testing

Tests here run on Node's own runner (`npm test`, files in `tests/`) and `cargo test` in
`src-tauri`. They are for the parts of the app where a mistake is quiet and costly. Prove
everything else by running it: the sandbox (`scripts/sandbox.sh app`) and `scripts/drive` exist for
that.

## Replaying Fluid progress

Run `npm run test:fluid` when changing how Fluid reads progress across chats.
It uses [Blood 0.0.26](https://github.com/anomalyco/blood/releases/tag/v0.0.26)
on your PATH and the same Chromium setup as the other browser tests. Blood
is a development tool here. The app, its builds and `npm test` work without it.

In `scripts/fluid-replay`, Blood enumerates all 15 ways three ordered reads
can start and finish for one chat. The browser replays each order in the
real Plan component with 50 fictional chats. After each event it checks
that only the latest read can change the list, and that a draft in another
chat keeps its text and focus. Failures name the schedule and event.
No daemon, API keys or model calls are involved.

Each replay checks Blood's output against an in-process JavaScript generator.
The report compares wall time for generation, including the Blood CLI and
JSON transfer, with the equivalent JS operation. It shows Blood's own
tests and the shared browser work separately. The median uses successful
runs among the last 20 attempts with the same platform, Node and Blood
versions and slowdown setting. This measures the developer's wait for
this test. It cannot measure overall development speed or bugs prevented.

Local results append to `$XDG_STATE_HOME/observatory/fluid-replay-v1.jsonl`
(default `~/.local/state/observatory/fluid-replay-v1.jsonl`). They include
time, Git revision, tool versions, outcome and timings. No conversation
content is recorded. There is no background job or upload.

## What gets a test

- **Parsers.** Anything that reads text it didn't write: transcripts, hook payloads, terminal
  output, CLI replies, action lines, config files. Feed it the real shapes, the broken ones and the
  ones split across reads.
- **Persistence.** What's saved and read back: localStorage records, desktop prefs, files written
  to a user's config. Check a write keeps what it didn't mean to touch.
- **Security.** Guards and redaction: what a hook allows or refuses, which paths may be removed,
  what's stripped before text leaves the app. Test every refusal, not just one.
- **Concurrency and timing.** Races, grace periods, retries, things that happen once. Use fixed
  times passed in, never the clock or a real sleep.

A screen or a style rarely needs a test. Look at it instead.

Where the mistake is in the keys, the focus or a size on screen, a test can type into the real component in a browser:
`tests/leadForm.test.mjs` bundles one with a made-up thread and opens it in Playwright's Chromium, or
in Chrome when there's no other.

## How a good test reads

- **It fails when its fix is reverted.** Before you keep a test, undo the change it covers and
  watch it fail. A test that passes either way checks nothing.
- **Expected values are written out.** `assert.equal(line, "[observatory] DONE done: …")`, not the
  production function called again to build the expectation.
- **It goes through the real entry point** a caller uses, not a hand-assembled copy of the
  internals.
- **It asserts what matters.** No `assert.ok(x)` where the value is known; no checking only that
  a stub was called with what the test gave it.
- **One behaviour, said in its name**, the way the existing tests read: "a hook report holds at
  once over an older nebula status".
- **Temp files and folders only**, cleaned up after, and no network.

## What not to write

- A test that pins a constant or a list just to repeat it. Change the code, change the test:
  that's noise, not safety. (A list that guards a contract, like every agent kind having a launch
  row, is fine.)
- The same case once per agent, platform or level when the code path is the same.
- Exports or code paths added only so a test can reach them. Make the logic a pure module the app
  and the test both import, as `src/nebula/*.ts` files without app imports already are.

## What CI runs

`.github/workflows/ci.yml`. Macs are few on GitHub and PRs used to queue for one, so a PR into main
runs on Linux and asks for a Mac only when it has to:

| Job | Runs on | For a PR into main |
| --- | --- | --- |
| `frontend`: build, web build, `npm test` | Linux | always |
| `rust`: format, clippy, `cargo test` | Linux | when something cargo reads changed |
| `mac-lint`: clippy for the Mac's target (`scripts/ci-mac-lint.sh`) | Linux | with `rust` |
| `macos`: all of it, on a Mac | macOS | when what changed can behave differently there |
| `check` | Linux | always, last |

A commit on main, and a PR into any other branch, runs everything.

`scripts/ci-scope.mjs` decides, from everything the PR changes and not just its last push, by the
rules main has. It asks for a Mac for Rust files that name macOS, a `cfg` on the system or Apple's
frameworks (or that only a Mac compiles), the build, bundle, capability and Cargo files, workflows,
scripts, `package.json`, tests that start programs, and any file it has no rule for. Its log says
which file asked. Put a new kind of file in its `RULES` only when a Mac can't treat it differently.

What a PR can still miss without its Mac run: a Rust file that says nothing of macOS and compiles
there, but behaves differently. Main's own run finds it, and no release is cut from a commit whose
run didn't pass.

**`check` is the name to go by**: main's rules require it, so GitHub blocks a merge by the reviewer
on pc or by a lead until it passes, and the live branch looks for it by name. It passes only when every job that was needed passed. One that
failed, timed out, was cancelled, or was skipped without `scope` saying so fails it. A new job goes
in its `needs` and its script; `tests/ci.test.mjs` fails until it does.

A test that only a Mac can run says so with
`#[cfg_attr(not(target_os = "macos"), ignore = "…")]`. The Linux and Mac jobs both run tests side by
side, and a child being started holds a copy of every open file for a moment, so nothing may count
on a lock or a port being let go by closing it.

## File size

`npm test` also runs the max-lines ratchet (`scripts/max-lines.mjs`, `npm run check:lines`): no
source file past 600 lines (tests 1000) unless it's listed in `scripts/max-lines-baseline.txt`,
and a listed file may not grow. When one shrinks, lower the list with
`node scripts/max-lines.mjs --update`. Never add a file to it: split the file.
