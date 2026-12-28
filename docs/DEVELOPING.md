# Developing Observatory

How to build the app, work on it without touching your own sessions, and cut a release.
Read [CONTRIBUTING.md](../CONTRIBUTING.md) before you open a PR.

## Building from source

```sh
npm install
npm run tauri dev      # against your real nebula daemon
npm run tauri build    # .app in src-tauri/target/release/bundle/macos
```

The app connects to the daemon the TUI uses (`nebula` starts it; the app offers to as well). To
work on it without touching your sessions, use the sandbox below instead.

## Using main before it's released: Observatory Dev

`scripts/dev-app.sh` installs **Observatory Dev**, main built for this Mac, beside the released
app, and rebuilds it after each merge, so you use what landed without cutting a release.

```sh
scripts/dev-app.sh          # build main, install it in /Applications, rebuild after each merge
scripts/dev-app.sh now      # build main now and restart the app into it
scripts/dev-app.sh status   # what's installed, what's waiting, the end of the log
scripts/dev-app.sh stop     # stop rebuilding
scripts/dev-app.sh import   # copy the released app's state into Observatory Dev's (both quit)
```

It's an app of its own (`src-tauri/tauri.dev.conf.json`): its own name, bundle id and a
warm-tinted icon, so macOS keeps its window state, storage and notifications apart from the
released app's. It's built with the `dev-channel` feature, which puts it on the dev side of
`app_dirs::DEV` with `npm run tauri dev`: its own prefs, moments, hooks and guard folder. It never
updates itself from releases. It talks to your real daemon. Where its window was left is in the
`window.json` beside those prefs (`window_place.rs`); Live's is `window-live.json`, and a sandbox's is
in its own folder.

To make it your main app, quit both and run `scripts/dev-app.sh import`. It copies the released
app's `app_dirs` (prefs, moments, paired phones) from `~/Library/Application Support/
dev.bazil.observatory` and the files in `~/Library/Caches/dev.bazil.observatory` into their `dev/`
folders, the guard's files in `~/.config/observatory` into its `dev/`, and the webview's storage
(localStorage, most of the window's state) from `~/Library/WebKit/dev.bazil.observatory` to
`~/Library/WebKit/dev.bazil.observatory.devbuild`. Both apps' pages are `tauri://localhost`, so
that storage reads the same in Dev. What Dev had is moved to `~/Library/Application Support/
Observatory Dev/import-backup/<time>` first; the released app's files are only read. Machine
tokens are in the Keychain, which both apps share.

Unlike a debug build, it runs the phone's server: when it starts it hands the server to its own
binary as the released app does, and the released app leaves a server that runs Dev's binary be
(docs/SERVE.md). Each build that goes in restarts that server, so the phone gets it too.

A LaunchAgent checks origin/main every 10 minutes and, on AC power, builds at low priority in a
worktree under `~/Library/Application Support/Observatory Dev`, never in your checkout. Without
LTO a build is much faster than a release. A new build waits while the app is open, says so once,
and goes in when you quit it. The log is `~/Library/Logs/Observatory Dev.log`. Settings › Updates
shows the commit it was built from.

`observatory://` links go to whichever of the two apps macOS picked for them.

pc's phone server follows main the same way, from a systemd timer: `scripts/serve-pc.sh`, in
[SERVE.md](SERVE.md#rebuilt-from-main-after-each-merge).

### Before it's reviewed: Observatory Live

`scripts/dev-app.sh live-app` puts **Observatory Live** in /Applications. Opening it runs
`scripts/dev-app.sh live`: Observatory Dev from source (`tauri dev`) on the `live` branch, which is
main and every open PR that's ready, so nothing waits for its review to be used. Opening it again
fetches the newest and says what's in it. It runs in a worktree of its own, `live-src` under
`~/Library/Application Support/Observatory Dev`, with your checkout's build folder; your checkout
stays as it is. `scripts/dev-app.sh live here` runs your checkout instead, with your edits as you
make them.

`scripts/live-branch.mjs` puts `live` together on pc, from a timer, within a couple of minutes of a
change. Nothing merges from `live`: each PR still merges into main by itself once it's reviewed, and
releases are cut from main. Left out, with the reason in the branch's commit message:

- Drafts, PRs from forks or other people, and ones not based on main.
- One that failed its checks, or its review, until something new is pushed.
- One that touches what threads may do, deleting or stopping things, or who is let in (`RISKY`), until
  it's merged. The label `live-ok` lets it in.
- One with changes under `src-tauri/`, until `check` passes: pc can't build the Mac's Rust.
- One that clashes with another, or breaks the build or the tests.
- One labelled `not-live`.

A PR on `hold` is in: using it is how it gets tried.

## Version pinning

The daemon only accepts clients built with its exact `PROTOCOL_VERSION`. `nebula-core` is pinned
by tag in `src-tauri/Cargo.toml`:

```toml
nebula-core = { git = "https://github.com/AgentSystemLabs/nebula", tag = "v0.45.0" }
```

After `nebula upgrade`, bump the tag and rebuild (`./scripts/setup.sh` picks up the new tag and
checks your nebula matches it). If the protocol changed, `src/nebula/types.ts`
may need the same change; the e2e check below catches drift. On a mismatch the app shows a
"doesn't match" screen rather than misbehaving.

## Developing without touching your sessions

`scripts/sandbox.sh` runs a throwaway daemon with its own socket, database and settings, two demo
repos, and a fake agent CLI (`scripts/fake-agent.sh`) that fires nebula's status hooks instead of
calling a model. In a fake agent, type `ask …` to make it wait on you.

```sh
scripts/sandbox.sh app    # the app against the sandbox
scripts/sandbox.sh up     # the same in the background, for scripts/drive
scripts/sandbox.sh down   # stop what `up` started
scripts/sandbox.sh e2e    # protocol check: worktree, agent, attach, input, statuses
scripts/sandbox.sh stop
scripts/sandbox.sh automations        # a throwaway launchd job for the Automations view
scripts/sandbox.sh automations-clean  # remove it
```

Every checkout's sandbox shares one daemon and one control socket. To have your own while another is
in use, set `NEBULA_SANDBOX` to a folder for each command, `scripts/drive` included:
`NEBULA_SANDBOX=/data2/build/mine scripts/sandbox.sh start`. The apps still take turns, since they
keep their prefs in one folder.

`scripts/drive` works the sandbox app from a shell, so an agent can check a change without you
clicking for it: `state`, `view`, `select`, `click`, `type`, `key`, `shot` and more (run it with
`-h`). `scripts/drive replay <moment dir>` puts a marked moment's view and thread back on screen.
`scripts/drive run <steps>` does a whole list of those in one go, one per line, and stops at the
first that fails; its `shot before` and `shot after` land numbered in one folder. It reaches only a
sandbox: `scripts/drive --live` is for the live Observatory Dev, the one you work in, and nothing in
the environment stands in for the flag.

The sandbox app on a Mac still shares the dev build's prefs folder with Observatory Dev, so it
connects to the machines paired there and shows their threads. Give it a throwaway `HOME`
(with `CARGO_HOME` and `RUSTUP_HOME` still naming the real ones, for the build).

To try threads working together (`observatory team`) there, start the sandbox with `FAKE_TEAM` set
to the dev build's command, `FAKE_TEAM=~/.config/observatory/dev/bin/observatory scripts/sandbox.sh
up`, and turn it on in Settings › Agents. nebula hands the stand-in CLI no first prompt, so a fake
thread then asks for its brief (`team brief`) as it starts: a task of `ask <question>` asks its
starter, `stall` ends its turn without saying it's done, `quit` leaves, and anything else is done at
once. A fake thread told it has mail reads it, and answers a question with `$FAKE_TEAM_ANSWER`. In
one, `run <command>` makes a Bash call through the hooks, which is how its starter runs
`team start`.

`npm run dev` on its own serves a browser preview with demo data and a canned terminal. It's
handy for styling, and needs no daemon.

## The README's film and pictures

Both come from the browser preview and its made-up data, so no real session is ever in shot. They
need ffmpeg, and Playwright's Chromium (`npx playwright install chromium`), on a Mac or Linux.

```sh
node scripts/screenshots.mjs             # docs/screenshots and docs/release/cover.jpg
node scripts/demo/film.mjs try review    # play one scene quickly: a sheet of stills to look over
node scripts/demo/film.mjs all           # the whole film in 4K, then docs/film (about 80 minutes)
DRAFT=1 node scripts/demo/film.mjs all   # the same at 1080p, in a third of the time; docs/film is left alone
```

- `scripts/demo/scenes.mjs` is the script: what each scene clicks, says and looks at, and the order
  they go in. `src/nebula/mockStory.ts` and `mockFilm.ts` are what the threads in them do, and
  `pictures.mjs` draws the mockups they show.
- `film.mjs shoot` plays a scene on a stopped clock and takes every frame at full size, four browsers
  at a time, so it's smooth however slowly the page draws. `film.mjs cut` draws the window, the camera,
  the pointer and the caption over those frames (`film.html`). `film.mjs join` puts the scenes together
  over the music.
- `music.mjs` makes the music and the clicks from nothing, so there's no licence to keep track of.
- Frames go in `$FILM_DIR` (`scripts/demo/take` unless you set it). A 4K scene needs about 5 GB while
  it's being made.

## Building in several worktrees

`scripts/sandbox.sh` and the threads' own `cargo` take turns at full builds (`observatory heavy`),
as does the Linux server updater. Linux gives one build turn per user. Builds default to two
Cargo jobs. The Linux Cargo shim queues the build part of `cargo run` (including Tauri rebuilds).
Cargo then starts its program through a runner that releases the turn. This needs util-linux
`flock`. The Mac keeps its usual one or two turns.

For Linux shells outside a thread, put the generated `~/.config/observatory/bin` first on PATH
or use `observatory heavy -- <command>`. A direct call to a toolchain binary or another user's
CI runs outside this queue. A Linux sandbox without an installed Observatory or a thread's
command exits 75. Update the installed server first when upgrading the shim.

On Linux a thread also finds `node`, `npm`, `npx`, `pnpm`, `yarn`, `bun`, Chrome and Firefox in that
folder, each only where the machine has the real one. They're links to one script
(`load/js-shim.sh`), which asks `observatory heavy --as-needed`; `load/sort.rs` reads the command, and
the script in `package.json` behind it, and says what it is:

- A **test run** takes a `test` turn: two at a time with 24 GB or more, else one. It's apart from the
  build's turn because a run is short and small beside a build, and would wait minutes behind one.
- A **dev server or a browser** (`start`) waits in line for memory, then `heavy` becomes it by `exec`:
  the same PID, and no turn held.
- **Anything else** is run as it was typed. `node` starts most programs here, so its link asks only
  about `--test`, the known tools and code that names Playwright or Puppeteer.

Inside a test run, servers, browsers and more test runs go at once, and `cargo` takes the build's turn.
Nothing holding that turn, or the sandbox app's, waits for a test run's, so they can't wait for each
other. If no installed Observatory knows `--as-needed`, these run without waiting, where `cargo`
refuses. A tool that isn't in `TOOLS` in `sort.rs` isn't held: add it there. To try it with little
memory, give one shell a `/proc/meminfo` of its own instead of filling the machine:

```sh
sed 's/^MemAvailable:.*/MemAvailable: 2000000 kB/' /proc/meminfo >/tmp/low
sudo unshare -m sh -c 'mount --bind /tmp/low /proc/meminfo; exec sudo -u '"$USER"' -i'
```

On pc, `~/.config/observatory/turns/systemd-limits` is an empty opt-in file. With a user systemd
manager (tested with 255), it puts each guarded build in a scope with 6 GiB MemoryHigh, 8 GiB
MemoryMax and 1 GiB MemorySwapMax. This also bounds programs started by `cargo run`. If a scope
cannot start the build fails. Remove the file to disable scopes while keeping the queue.
The systemd updater has its own limits. These limits leave the daemon and other threads alone.

Each worktree's `src-tauri/target` is a full build of its own unless you share cargo's build folder:

```sh
export CARGO_BUILD_BUILD_DIR=/data/obs-build   # any folder with room; needs cargo 1.91 or later
```

Measured on pc on 2026-12-19, clippy for every target and then the tests' build, nothing run:

| | Time | Disk |
|---|---|---|
| First worktree, or each one on its own | 148 s | 9.0 GB |
| The next worktree, sharing the build folder | 52 s | 1.9 GB |

So sharing saves about 7 GB and 96 s for each worktree after the first. Only what cargo
works with is shared: each worktree's `target` still holds its own app, which a shared
`CARGO_TARGET_DIR` doesn't keep apart. It isn't set for you, for three reasons: tauri's build script
puts the app's resources beside the build folder, so releases and `scripts/serve-pc.sh` should go
without it; two builds sharing it wait for each other; and nothing removes a finished worktree's
share, so delete the folder now and then. sccache wasn't measured: it isn't installed, and it would
keep a full `target` per worktree, which is where the disk goes.

## What a finished worktree leaves

A merged worktree is removed by itself only when nothing in it could be the only copy, so a file git
ignores keeps it. Folders that common tools make (`node_modules`, `dist`, `target`, `.expo` and so
on) don't. A project names any others in `.rebuildable` at its root, one exact path a line, a
folder's with `/` at its end:

```
.sandbox/
mobile/src/terminal/xterm.generated.ts
```

The list is read from the default branch on GitHub as last fetched, so it counts once it's merged.
A named folder keeps the worktree all the same while it has a `.env` in it. Anything else in it goes
too, so keep no notes there.

In the project's own worktree folder, a sandbox still running is stopped just before the worktree
goes, if one of the worktree's own threads started it, its data is in the named folder, all of it
works inside the worktree, and nobody is connected to it. Otherwise it's left running, and the
worktree stays and says its PID. Elsewhere (`/data2/build`, `.claude/worktrees`) any process keeps
the worktree. Only Linux tells who is
connected, so on a Mac this stops nothing (`scripts/sandbox.sh stop` in that worktree does).

A worktree made elsewhere also stays while a thread may come back to it (`autoclean/named.rs`). A
thread is tied to a folder by its path in the thread's log, however it's written or put together in a
shell. The folder's bare name isn't enough, since `usage` is a word in nearly every log, unless a
program made the name up (`agent-a5dab5da4fc370713`). A log that can't be found or read counts only
while its thread is at work, waiting on you, or changed in the last 30 minutes.
Two things keep only the worktree the thread is listed in, and any folder that worktree is inside, not
the other folders its log has: a message you haven't sent in its box, and a last reply that says it
isn't finished ("🟠 Keep open: a review is running") without asking you anything. Everything else that
holds a thread (a pin, a queued message, a question, a "Needs you", a list for you to tick) holds those
too. So does a status that isn't plainly the agents' own business: one with any word
`autoclean/status.rs` doesn't know counts as waiting on you.

A message a thread hasn't taken up also holds it. Claude Code keeps that queue in memory and logs what
goes in and out, so when the process ends, what waited is gone and no line says so
(`autoclean/waiting.rs`). Once another process takes the conversation up (its `SessionStart:resume` hook
is in the log), the last one's notices that a thread is idle and news of background jobs stop
counting. A message, or anything that can't be told from one, goes on counting.

A commit that was never pushed keeps a worktree, but for a merge that adds nothing
(`test_merge.rs`): when `git show --remerge-diff` has nothing to show, both sides of it have to have
landed instead.

## Layout

- `src-tauri/src/daemon.rs`: the socket connection. It forwards daemon events to the webview,
  with terminal output sent separately as base64.
- `src-tauri/src/git.rs`: a checkout's git state (the daemon doesn't report it).
- `src-tauri/src/usage.rs` and `usage_sources.rs`: collect local agent usage into hourly buckets.
- `src/nebula/usageData.ts`: pricing and attribution; `npm run test:usage` runs its tests (Node 22+).
- `src-tauri/src/scope_guard.rs` and `traffic.rs`: each thread's project guard, and the log of agents
  talking to each other (`src/nebula/traffic.ts` reads it).
- `src-tauri/src/spawn_on/` and `serve/spawn.rs`: `observatory spawn`, a thread starting a thread
  on another machine (docs/SERVE.md).
- `src-tauri/src/team/`: `observatory team`, threads on one machine starting teammates and trading
  mail (docs/SERVE.md); `src/nebula/team.ts` and `reader/TeamRoster.tsx` show a thread's team.
- `src-tauri/src/load/`: a machine's CPU, memory and disk, `observatory heavy` (turns at full builds and
  test runs, and servers and browsers waiting for memory) and
  the sweep of what finished threads leave behind. `src/nebula/machineLoad.ts` and `launchOrder.ts`
  decide from the first what starts.
- `src-tauri/src/settings.rs`: writes nebula's settings the way the TUI does.
- `src-tauri/src/control.rs` and `src/nebula/control.ts`: the socket `scripts/drive` talks to, in
  dev builds.
- `src/nebula/`: typed protocol mirror, store, client (request/Ack routing), notifications, and
  the git, usage, runs, settings and theme logic.
- `src/components/`: sidebar, sessions column, terminal pane, reader, dialogs, usage and settings
  views, and the cat (`petBrain.ts` is its behavior, separate from the drawing).
- `tests/`: Node tests for the logic in `src/nebula/`; `npm test` runs them.
- `src/vendor/pixel-pets/`: the cat, shared with the owner's other apps through pixel-pets (a
  private repo). It's a copy written by that repo's `sync.sh`, so don't edit it here. The telescope,
  laptop and book are this app's own, in `src/components/petFrames.ts`.
- `src-tauri/icons/app-icon.svg`: the desktop icon's source. Regenerate the set by drawing it once at
  1024 and scaling that down (the paper grain drawn again at 16 px is grey specks), then copy over
  only the files `src-tauri/icons` already has, not the `ios/` and `android/` folders:

  ```sh
  tmp=$(mktemp -d)
  npx tauri icon src-tauri/icons/app-icon.svg -p 1024 -o "$tmp"
  npx tauri icon "$tmp/1024x1024.png" -o "$tmp/out"
  for f in "$tmp"/out/*.*; do [ ! -f "src-tauri/icons/$(basename "$f")" ] || cp "$f" src-tauri/icons/; done
  ```

  The phone icons use `mobile/scripts/dome.svg`. Regenerate them with `python3 mobile/scripts/icons.py`.
- `scripts/dmg-background.py`: draws the DMG window's background; the layout is under
  `bundle.macOS.dmg` in `src-tauri/tauri.conf.json`.

## Releasing

Releases are signed with a Developer ID Application certificate and notarized by Apple, so they
open without the "Open Anyway" step. You need the certificate in your keychain (Xcode → Settings →
Accounts → Manage Certificates → + → Developer ID Application) and an app-specific password from
appleid.apple.com.

```sh
./scripts/release.sh --setup     # once: saves your Apple ID and app-specific password to the keychain
./scripts/release.sh             # universal build, signed, notarized, stapled and verified
./scripts/release.sh --publish   # the same, then gh release create v<version>
```

It writes `Observatory.dmg` at the repo root, the asset name the README's download link points at.
Bump the version first, in `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, `package.json` and both
lockfiles: `node scripts/lib/versions.mjs` prints all five and fails while they disagree. `--publish`
also wants the commit on main with its CI run passed: main's runs always include the full macOS
one, which a PR may have gone without ([testing.md](testing.md#what-ci-runs)).

Each release page leads with a download button, `docs/release/cover.jpg`, and
`docs/release/whats-new.md`, which is rewritten for every release (the script won't build while
it's unchanged since the last tag). The commit subjects since the previous tag (version bumps left
out) go underneath, and into `latest.json`, where **What's new** reads them.

### The film and README, every release

The README's film and pictures should show the app as it ships, and get a little better each time.
Before each release:

1. Read [docs/release/film-notes.md](release/film-notes.md): what earlier rounds taught, and what was
   left for this one.
2. Merge main. Run `node scripts/screenshots.mjs`, then `film.mjs try` on each scene but `end`, a
   still card, and look at the sheets. A scene that can't find what it clicks, or doesn't end as it
   should, stops and says so: fix it. If this release has something better to show than the weakest
   scene, swap it in. The film stays at about a minute.
3. Run `DRAFT=1 node scripts/demo/film.mjs all`. Give the draft and the README to a fresh, read-only
   subagent that hasn't seen the notes or an earlier verdict, with the brief in film-notes.md.
4. Fix what it found, or write down why not. While there's something it would hold the release for,
   fix that and ask a different fresh subagent. Stop after three rounds and leave the rest for next
   time.
5. Run `node scripts/demo/film.mjs all` for the 4K film and the README's clips. GitHub plays a video
   in a README only once it's attached: open the PR with `gh pr edit <number> --attach
   docs/film/film.mp4` (`gh` 2.108 has `--attach`, 2.45 doesn't; 10 MB at most on a free plan) and
   put the link it makes on a line of its own in the README.
6. Add this release to film-notes.md: the scores, what changed, what's left, and one change to these
   steps or the brief that would have caught something sooner.
7. Merge it once the release is out: the README's download is the last published one.

Each release also carries `Observatory.app.tar.gz`, signed with the updater key, and `latest.json`,
which installed copies check (`plugins.updater` in `tauri.conf.json`). The key is
`~/.tauri/observatory.key`, with its password in the login keychain under
`dev.bazil.observatory.updater`. Back up both: without them, installed copies can't be updated, and
a new key means everyone downloads the DMG again.
