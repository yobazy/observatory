# Testing

Tests here run on Node's own runner (`npm test`, files in `tests/`) and `cargo test` in
`src-tauri`. They are for the parts of the app where a mistake is quiet and costly. Prove
everything else by running it: the sandbox (`scripts/sandbox.sh app`) and `scripts/drive` exist for
that.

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

## File size

`npm test` also runs the max-lines ratchet (`scripts/max-lines.mjs`, `npm run check:lines`): no
source file past 600 lines (tests 1000) unless it's listed in `scripts/max-lines-baseline.txt`,
and a listed file may not grow. When one shrinks, lower the list with
`node scripts/max-lines.mjs --update`. Never add a file to it: split the file.
