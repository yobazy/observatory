# Observatory on the always-on machine

`observatory serve` is Observatory without a window. It runs on the machine that's always on (for
us, `pc`), connects to that machine's nebula daemon the way the Mac app does, and serves the same
React app to a browser or a phone: the page at `/`, and the app's commands and events over one
WebSocket at `/ws`. Stories S40 and S41 in [SPEC.md](../SPEC.md).

It listens on `127.0.0.1` only. The way in from another device is `tailscale serve`, which gives
it a tailnet-only HTTPS address and says which tailnet user each request comes from. The server
answers only its owner and refuses everything else, including any request that didn't come
through `tailscale serve`. **Never put it behind Tailscale Funnel**: Funnel makes it public, and
its requests carry no tailnet login, so every one would be refused anyway.

## Build

On the machine that will serve it, in a clone of this repo:

```sh
npm ci
npm run build          # the Mac app's frontend, which the Rust build embeds
npm run build:web      # the web app, into dist-web/
cd src-tauri && cargo build --release
```

The binary is `src-tauri/target/release/observatory`. On Linux the build needs the WebKitGTK
packages Tauri lists, even though `serve` never opens a window.

## Run

```sh
src-tauri/target/release/observatory serve [--port 7420] [--web DIR] [--owner LOGIN]
```

- `--port` (or `OBSERVATORY_SERVE_PORT`): the port on 127.0.0.1. Default 7420.
- `--web` (or `OBSERVATORY_WEB_DIR`): the web build. Default: `dist-web/` in the repo the binary
  was built in. `--no-web` serves no page, only the iPhone app (a page load gets a note).
- `--owner` (or `OBSERVATORY_OWNER`): the tailnet login let in, such as `you@example.com`.
  Default: this machine's owner, from `tailscale status --json`.

It talks to the nebula daemon at the usual socket (`NEBULA_RUNTIME_DIR` and `NEBULA_DATA_DIR` move
it, as they do for the app and `scripts/sandbox.sh`), and keeps its own `desktop.json` in this
machine's config folder.

- `--whisper` (or `OBSERVATORY_WHISPER_URL`): an OpenAI-compatible Whisper server, such as
  `https://pc.<tailnet>.ts.net:9000`, for dictating replies (S50). Without it the reply box has no
  mic, and the phone keyboard's own dictation still works.
- `--whisper-model` (or `OBSERVATORY_WHISPER_MODEL`): the model it's asked for. Default
  `deepdml/faster-whisper-large-v3-turbo-ct2`.
- `--apns-key`, `--apns-key-id`, `--apns-team-id`, `--apns-topic`, `--apns-sandbox` (or
  `OBSERVATORY_APNS_KEY`, `…_KEY_ID`, `…_TEAM_ID`, `…_TOPIC`, `…_SANDBOX=1`): Apple notifications
  for the native phone app; see "Apple notifications" below. Without a key they're off.
- `--updates` (or `OBSERVATORY_UPDATES_DIR`): the folder of the iPhone app's updates, as
  `mobile/scripts/publish-update.sh` writes them; see "The iPhone app's updates" below. Without it
  the app gets none from this machine.

### As a systemd user service

`~/.config/systemd/user/observatory-serve.service`:

```ini
[Unit]
Description=Observatory, headless, for the tailnet
After=network-online.target

[Service]
WorkingDirectory=%h/Programming/nebula-desktop
ExecStart=%h/Programming/nebula-desktop/src-tauri/target/release/observatory serve --port 7420 --updates /data/observatory/updates
Restart=on-failure
RestartSec=15s
Nice=5

[Install]
WantedBy=default.target
```

```sh
systemctl --user daemon-reload
systemctl --user enable --now observatory-serve
loginctl enable-linger "$USER"   # keep user services running without a login
```

### Rebuilt from main after each merge

On pc the unit runs installed copies, not the clone's build, so a build in progress never touches
the running server: `ExecStart=%h/.local/share/observatory-serve/observatory serve --web
%h/.local/share/observatory-serve/web …`, built from the clone at `/data/services/observatory`
(on main). `scripts/serve-pc.sh` keeps them on main, the way `scripts/dev-app.sh` keeps
Observatory Dev on the Mac:

```sh
cd /data/services/observatory
scripts/serve-pc.sh            # rebuild after each merge, from a timer
scripts/serve-pc.sh now        # build main now, put it in and restart the server
scripts/serve-pc.sh status     # what's installed, what failed, the end of the log
scripts/serve-pc.sh rollback   # put the previous build back, and skip this commit
scripts/serve-pc.sh stop       # stop rebuilding (the server keeps running)
```

It writes two units of its own, `observatory-serve-update.service` and `.timer`, and touches no
other. Every 10 minutes the timer fetches origin/main in the clone and, when it moved past what's
installed:

1. Fast-forwards the clone, only if it's on main with no changes; otherwise it leaves it alone
   and says why.
2. Builds at low priority (`nice`, idle I/O): `npm ci` when the lockfile changed, `npm run build`
   (the Rust build embeds it), `npm run build:web`, `cargo build --release --locked`. A plain
   release build, never the `dev-channel` feature, which would move the server's prefs, and the
   phone's pairings with them, to a `dev/` folder.
3. Copies the binary and `dist-web/` in beside the running ones as `.new`, keeps the current ones
   as `observatory.prev` and `web.prev`, and renames the new ones in (the running binary is
   busy, so it's never written to).
4. Restarts `observatory-serve` and waits up to 90 s for it to be active and answering on
   127.0.0.1:7420 (any HTTP answer counts: without `tailscale serve`'s headers it's a 403).

The updater queues before npm, waiting up to 20 minutes for a turn. A first build takes the
same lock with `flock`. If deferred, `status` shows why. The next tick retries even a forced
`now` that was deferred (exit 75). `OBSERVATORY_SERVE_QUEUE_WAIT` sets the minutes to wait and
`OBSERVATORY_SERVE_WAIT` the seconds to allow on restart. The 90-second window accommodates
15-second retries while Tailscale comes online. The updater unit limits its build to 8 GiB
of RAM and 1 GiB of swap, throttling from 6 GiB, with two Cargo jobs.
A build that fails leaves the running server alone. A server that doesn't come back gets the
previous build again and is restarted on it. Either way that commit is noted and not tried again;
the next merge is. `rollback` does the same by hand when a build runs but misbehaves. One update
runs at a time (a lock in `~/.local/state/observatory-serve-update`, which also holds what's
installed and what failed). The log is the journal, `journalctl --user -u
observatory-serve-update`, and the last build's full output is `build.log` in that folder.

The timer runs the clone's copy of the script, so a change to it on main applies from the next
tick. Under systemd and over a plain `ssh pc`, cargo isn't on PATH: the script adds
`~/.cargo/bin`, and the unit's PATH has it too (node and npm are pc's system ones, in
`/usr/bin`). `OBSERVATORY_SERVE_DIR`, `OBSERVATORY_SERVE_PORT` and `OBSERVATORY_SERVE_UNIT` move
the install folder, the port it checks and the unit it restarts; `install` writes them into the
unit.

### Behind tailscale serve

Pick an HTTPS port that `tailscale serve status` doesn't already list:

```sh
tailscale serve --bg --https=7443 http://127.0.0.1:7420
```

Then open `https://<machine>.<tailnet>.ts.net:7443` on the phone. In Safari, Share → Add to Home
Screen opens it full screen from then on. `tailscale serve --https=7443 off` takes it down.

## The Mac too: switching machines

Each machine runs its own `observatory serve` against its own nebula daemon, behind its own
`tailscale serve` address. Tell each about the other with `--peer`, and the page shows a row of
machine chips at the top of the sidebar (under the list on a phone): this one lit, the others a tap away. A tap loads the other
machine's page, so you see its threads; a machine that doesn't answer shows "asleep", one whose
server is off shows "server off", and either has a Retry instead. Story S46 in [SPEC.md](../SPEC.md).

```sh
# on pc
observatory serve --name pc  --peer mac=https://<mac>.<tailnet>.ts.net:7443
# on the Mac
observatory serve --name mac --peer pc=https://pc.<tailnet>.ts.net:7443
```

`--name` (or `OBSERVATORY_NAME`) is what the chip says. Without it, the server uses the name set
in Settings › Machines (`machineName` in this machine's `desktop.json`, read each time, so
a rename shows without a restart), else the short host name.
`--peer NAME=URL` repeats, or `OBSERVATORY_PEERS=mac=https://…,pc=https://…`. The address is just
`https://host[:port]`, written exactly as the page's address bar shows it, since the switch also
uses it to check the other machine is up: each server answers `GET /alive` with
`{"app":"observatory","name":…,"version":…}`, and lets only its listed peers' pages read the
answer. A machine that doesn't answer in 5 s shows as asleep; one that answers with something else
(tailscale serve's 502 with nothing behind it, a refused connection, the owner check's 403) shows as
server off. Both get a Retry.

The Mac app keeps its own list in Settings › Machines (Add machine, with a Test that
reads `/alive`) and asks each machine from Rust, so its peers don't need to list it with `--peer`.

### One list in the Mac app

The Mac app also opens each listed machine's `/ws` itself, beside its own daemon, and lists that
machine's projects and threads in its own sidebar, tagged with the machine's name (story S44 in
[SPEC.md](../SPEC.md)). It speaks the same commands a web page does, so nothing changes in nebula's
protocol: the server connects to its own daemon for it, and every action on one of its threads
(a reply, archive, the terminal, the transcript, git status) goes back over that socket
(`src/nebula/hubs.ts`, `routedCore.ts`, `remoteRoute.ts`).

The socket check above lets in one other page besides the server's own: the Observatory app's
webview, whose origin is exactly `tauri://localhost`. No web page can send that origin (Tauri's
Windows origin, `http://tauri.localhost`, is left out because a browser can), so another site open in
a browser still can't open the socket, and the owner check comes first as for any request. So the
machine you list needs a server from a build that has this; an older one refuses the socket, and
the Mac app shows that machine as unreachable (its own window still works). A development build of
the app (`npm run tauri dev`) loads its page from Vite's `http://localhost:1420`, which the server
refuses, so try the one list with a release build, or pair the machine.

A listed machine can also be paired (story S76): Settings › Machines › **Pair with a machine** takes
the code `observatory pair` shows there, or the link it prints, and trades it for a token of this
Mac's own, kept in the macOS Keychain (a 0600 file elsewhere), never in the prefs. A machine not in
the list yet joins it under the name it gives itself. Its socket then offers the token as the
subprotocol `observatory, bearer.<token>` (a webview can't set a header on a WebSocket), and the
server answers `observatory`. A paired socket passes the page check whatever its origin, so a
development build reaches a paired machine; the owner check still comes first. Revoking this Mac on
that machine closes its socket (code 4401); the app then forgets the token, says so, and goes on by
its origin alone. Remove in Settings asks the machine to forget this Mac too.

### On the Mac: Settings › Machines › This Mac

The usual way now (S74): in the Mac app, Settings › Machines › This Mac › **Let my phone connect**.
Turning it on runs the app's own binary as `observatory serve` with the flags below (`--owner` from
`tailscale status`, `--name` the name set in Settings › Machines, else `mac`, `--peer pc=…` and `--whisper` for pc found on the tailnet as
`scripts/lib/tailnet.sh` finds it, `--web` from a web build beside the app, the clone's
`dist-web/` for a build from a clone, or the one `serve-mac.sh` installed, else `--no-web` and only
the iPhone app connects), handed to the LaunchAgent below, so launchd restarts it if it stops and
starts it at login: it keeps running after the app quits. Then it runs `tailscale serve --bg
--https=7443 http://127.0.0.1:7420` (tailnet only; it never turns on Funnel, and says so if Funnel
is on for that address). The line under the switch says `Running · reachable at <mac>.<tailnet>:7443`,
or what's wrong: Tailscale missing or logged out, the port taken by another program, :7443 already
going elsewhere. A server already there is used, not started twice. When it's the LaunchAgent's
and runs another binary or version than the app (the one `serve-mac.sh` installed, or the app's own
before an update replaced it), a release build hands it to the app's own binary when it starts:
the same label and port, so the phone, pc's `--peer` link and paired devices carry on. Observatory
Dev (`scripts/dev-app.sh`) does the same, and the released app leaves a server that runs Dev's
binary be, so the two never take it back and forth: once you open Dev the phone stays on it (turn
the switch off and on in the released app to take it back; the pane says so). The server reads the
prefs and paired devices of the app whose binary it is, so run `scripts/dev-app.sh import` before
moving to Dev, or pair the phone again. A debug build never takes it over. A
bundles the web page (`Resources/dist-web`), so that server serves it too. A server run by hand, or
pc's hand-written unit, is never touched. Turning it off boots the LaunchAgent out, removes its plist and takes
:7443 off `tailscale serve` (only when that address serves this and nothing else).

Below it, **Pair a phone** shows a QR code of the `observatory://pair?host=…&code=…` link (from
`POST /pair/offer`) with the code in big letters and its 10 minutes counting down: the iPhone's
Camera opens it in the app's Pair screen. **Paired devices** lists the phones (`GET /pair/devices`)
with when each paired and was last seen, and Revoke (asked twice). **App updates** says where the
iPhone app takes its updates from: pc, fixed when it was built (`OBSERVATORY_UPDATES_URL`); the Mac
doesn't serve them.

On Linux the switch does the same with a systemd user unit, `observatory-serve.service`, written into
the app's data folder and linked with `systemctl --user enable`. A unit by that name that the app
didn't write (pc's, set up by hand as above) is used as it is and never changed or removed.
`OBSERVATORY_SERVE_PORT` and `OBSERVATORY_HTTPS_PORT` in the app's environment move both ports (and
the LaunchAgent or unit gets its own name, `…serve-<port>`, so a sandbox never meets the real one).

### By hand

`scripts/serve-mac.sh` still does it from a clone in one go: it builds, installs to
`~/Library/Application Support/Observatory/serve`, starts the same LaunchAgent, runs `tailscale
serve`, and prints a pairing code for the iPhone app (`--stop` undoes it). The switch then shows it
as on and looks after it.

On the Mac the server is the same binary as the app (`Observatory.app/Contents/MacOS/observatory
serve`, once a release has it, or a release build from a clone), with `--web` pointing at a
`dist-web/` built by `npm run build:web`. Run it as a LaunchAgent so it starts at login, in
`~/Library/LaunchAgents/dev.bazil.observatory.serve.plist`:

```xml
<plist version="1.0"><dict>
  <key>Label</key><string>dev.bazil.observatory.serve</string>
  <key>ProgramArguments</key><array>
    <string>/path/to/observatory</string><string>serve</string>
    <string>--web</string><string>/path/to/dist-web</string>
    <string>--owner</string><string>you@example.com</string>
    <string>--name</string><string>mac</string>
    <string>--peer</string><string>pc=https://pc.example.ts.net:7443</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
</dict></plist>
```

`launchctl bootstrap gui/$(id -u) <that plist>` starts it, and `launchctl bootout` with the same
arguments stops it. Pass `--owner`: a LaunchAgent's PATH may not find the `tailscale` command.
Then `tailscale serve --bg --https=7443 http://127.0.0.1:7420` on the Mac, as on pc. The Mac's
threads are only there while it's awake; the pc chip is always there.

The Mac app and its server share the Mac's daemon and `desktop.json`, so a reply sent from the phone
shows in the app at once.

## What's on the web, and what isn't yet

On the web: the thread list, the Read view and its reply box, the terminal, starting a task and a
follow-up, git and pull request status on a thread, settings and files. Adding a project opens a
list of the hub's folders to tap through, or takes a typed path.

The reply box has a + for photos and videos from the device. Each one goes up to `POST /upload`
(same-origin only, up to 1 GB), is saved under `/tmp/observatory-uploads/`, and its path goes in the
reply, as a file dropped on the Mac app's Read view does. Pictures and videos in replies load from
`/preview/<path>`, which serves only what the page opened for preview, as `preview://` does in the
Mac app. A file has its name only once it's whole: until then it's a `.part`, removed when the
upload is cut off or sends nothing for ten minutes. The server's log says how fast each file over 1 MB came, by its kind.

The iPhone app may send a message before its files are up. It hands the message over (`hold_message`,
naming them by the `id` each goes up under), and this server types it into the thread once they're
all here (`serve/held.rs`, `serve/held_watch.rs`): a thread at rest only at an empty input box, one
that's working at once (its CLI queues it), a lead at the end of its turn, and never one that's
asking you something. A thread asleep is woken for it. It's never typed twice: a message is
written down as going in before a key goes, and a restart that catches one there says it failed. One
whose files haven't come in a day, or whose thread has had something typed in its box for ten minutes,
goes back to the phone as Not sent. They're kept 8 days in `~/.config/observatory/held/`
(`OBSERVATORY_HELD_DIR` moves it), readable only by you.

On a phone-width page the app opens on a home with a tab bar (S51): Threads (the list, with New
task floating over it), Waiting (only the threads waiting on you, across projects, newest first,
each with the question on its screen or in its reply; the tab's badge counts them), Usage and Settings. The bar
hides while a thread is open and while the keyboard is up. Pull down on Threads or Waiting to
connect to the daemon afresh. The status bar and the sidebar's foot icons don't show at this width.

Menus open as bottom sheets at that width (S52): a long press on a thread or a project, or a "…",
raises a sheet with a grabber, rows big enough for a thumb, anything destructive in red at the
bottom, and Cancel. A tap above it or a swipe down closes it.

An open thread has ⋯ at the right of its name there (S53): its quick commands (sent to it), its
changes (Review, the file list over the diff), its files (the tree full screen), its pull request,
the Read view or the terminal, Copy link (`/?thread=<id>`), Restart, Archive, and Stop while it
works.

The page keeps its app shell in a service worker (`sw.js`), so a reopen paints at once, even with
the hub out of reach; a new build shows on the open after the one that fetched it. While the hub
can't be reached, a bar at the top says so and retries (a tap retries at once).

Notifications: Settings › Notifications › This phone turns them on for the device (on iPhone, add
the app to the Home Screen and open it from there first; iOS lets only home-screen apps notify).
The server keeps its own connection to the daemon and sends a Web Push when a thread is waiting
on you, finishes after running, or stops with an error, page open or not; never for an archived
thread. When, and how it reads, follows this machine's prefs (S98, set on the phone's Settings ›
Notifications; `serve/schedule.rs`): nothing in the quiet hours (22:00 to 08:00 unless changed;
what waits on you is pushed when they end, if it still does); waiting on you and stopped with an
error at once; finished threads gathered into check-ins (12:00 and 17:00) and an optional morning
brief, which only the assistant's home sends, under the `brief-<daemon>` lease, covering what a
phone told it of the other machines. A machine whose prefs name another as the assistant's home
(`assistantHome`) leaves its finished threads to it; one that knows of none pushes them at once.
Each push's title is the project and thread, its body the first sentence of the reply or the
question asked. What's gathered and the last brief are kept in `push-schedule.json`. Tapping one
opens the thread (a check-in opens Tasks, the brief Chat). Its
VAPID key (`push-vapid.json`) and the devices (`push-subscriptions.json`) are kept beside its
`desktop.json`, readable only by you; the pushes go out through `curl`, so it needs to be on the
PATH. Delete both files to start over (every device then turns notifications on again).

A link to a thread, `/?thread=<id>`, opens it (the Read view on a phone); a thread's menu has Copy
link for one.

With `--whisper`, the reply box also has a mic beside the +: tap to record, tap again to stop, and
the words go in where the cursor was, unsent. The recording goes to `POST /transcribe` (same-origin
only, up to 25 MB), which passes it to the Whisper server through curl, with 60 s to answer; it's
never saved. The Whisper server is reached from this machine, so the phone needs no other address.

On a phone, a row of keys sits under the terminal: Esc, Tab, ⇧Tab, the arrows, ^C, ^D, a sticky
Ctrl (the next letter typed goes as its control code) and ⏎, with A− / A+ for the terminal's text
size on that device (S49).

Not on the web: anything that needs the Mac app's window (the tray, the Dock, opening in an
editor or Finder, the in-app browser, moments, Automations, keep awake). Those buttons are hidden,
and the commands answer "… is not available on the web."

Not yet (later stories):

- The app's brain (check-ins, auto close, leads, the triage and tagging passes, push after
  a turn, dispatch's queue) doesn't run in the web app; the Mac app keeps running it against its
  own daemon. S43 moves it onto the hub.
- Queues, tags, active marks, decisions and lead cards are kept per device. S42 moves them onto the
  hub.

## A native phone app: pairing (S55)

The web page proves where it's from with its `Origin`; a native app sends none, so it pairs once
for a device token instead. The token only stands in for the same-origin check: every request
still has to come through `tailscale serve` from the owner, so the tailnet stays the outer wall.

On the machine the server runs on:

```sh
observatory pair            # a code, good once, for 10 minutes, and its link, as a QR code too
observatory pair --list     # the paired devices: id, name, paired, last seen, notifications
observatory pair --revoke <id>
```

`observatory pair` prints the code (`ABCD-EFGH`), and an `observatory://pair?host=…&code=…` link
with the `tailscale serve` address that proxies to `--port` (pass `--host pc.<tailnet>.ts.net:7443`
when it can't find one). On a Mac, Settings › Machines › This Mac shows the same as a QR code. The page (or a paired app) can ask for one with
`POST /pair/offer`, which answers `{code, host, link, expires}`.

The app then sends `POST /pair` with `{"code": "ABCD-EFGH", "name": "Bazil's iPhone"}` and gets
`{id, name, token}`; from then on it sends `Authorization: Bearer <token>` with every request,
the `/ws` upgrade included. `GET /hello` tells it the server's name, version, protocol, features
(Web Push, Apple notifications and their topic, dictation), the other machines and which device is
asking. A token that isn't paired (any more) gets 401; anything else refused gets 403.

The hub keeps only a hash of each token, in `paired-devices.json` beside `desktop.json` (open codes
hashed too, in `pair-offers.json`), readable only by you. Five wrong codes call off every open
one. `--revoke` (or `DELETE /pair/devices/<id>` from the page or a paired app) stops the token at
once and closes that device's open sockets within a couple of seconds, with close code 4401.
`GET /pair/devices` lists them. For a lost phone: revoke it here, on every machine it paired with.
Revoking doesn't erase anything already on the phone.

## Apple notifications (S56)

A paired app registers its APNs device token with `POST /push/apns` and
`{"deviceToken": "<hex>", "sandbox": true}` (`sandbox` for a development build; left out,
`--apns-sandbox` decides). `DELETE /push/apns` forgets it; `POST /push/apns/test` buzzes it. Each
note the Web Push rules send (waiting on you, finished, stopped with an error) goes to those
devices too: title and body, the icon's number as the badge (below), grouped by project (`thread-id`), the
category `THREAD_NEEDS_YOU` on "waiting on you" for the app's buttons, and `thread`, `link`
(`/?thread=<id>`) and `machine` beside `aps`. A token Apple says is gone (410, or 400
BadDeviceToken) is dropped; the device stays paired.

It needs an APNs key from the Apple developer site:

1. developer.apple.com › Account › Certificates, Identifiers & Profiles › Keys › +.
2. Name it, tick Apple Push Notifications service (APNs), Continue, Register.
3. Download the `AuthKey_<KEYID>.p8` (Apple lets you download it once). The key id is in its name
   and on the key's page; the team id is under Membership details.
4. The app's identifier (`dev.bazil.observatory.mobile`) needs the Push Notifications capability,
   under Identifiers.

Keep the key with the server's other files, readable only by you, then:

```sh
chmod 600 ~/.config/observatory/AuthKey_ABC123DEFG.p8
observatory serve --apns-key ~/.config/observatory/AuthKey_ABC123DEFG.p8 \
  --apns-key-id ABC123DEFG --apns-team-id TEAM123456 [--apns-topic dev.bazil.observatory.mobile]
```

It says "Apple notifications on, for <topic>" when it starts. The server signs an ES256 token
with the key and reuses it for 50 minutes. The pushes go out over HTTP/2 through `curl` (macOS's
and Ubuntu's both have it), with the token handed over on curl's stdin, not its command line.

### The number on the icon

It's what the app's Decisions tab counts, and the serve keeps it right with the app closed
(`src-tauri/src/serve/icon/`). The rule is the phone's own (`src/nebula/iconCount.ts`), bundled by
`npm run build` into `dist-leads/icon.mjs`, carried in the binary, written to `icon-rule.mjs` beside
`desktop.json` and run with `node` from your login PATH (Node.js 20 or later) for each count, which
takes about a tenth of a second. It runs only when a thread, a reply it goes by or what's put away has
changed, or a card is due to go under Older.

- **Sent** with each note, and on its own when it changes without one: a push with only `aps.badge`,
  at priority 5, which iOS shows with no banner and no sound, in the quiet hours too. With the app
  open the icon is the app's, and nothing is sent on its own.
- **Put away**: `decisions_put_away {keys, back}` and `decisions_away`, kept for each thread's machine
  in `decisions-away-<daemon>.json` in the installed app's config folder, whichever app did it. Sockets
  hear a change as `observatory://decisions-away`.
- **Several machines**: a serve knows its own threads. The app tells each, as it changes, what its icon
  shows and what the others have (`POST /push/apns/badge {shown, elsewhere}`, kept in
  `icon-phones.json`), which is added until the app next opens. What's answered on another machine
  meanwhile isn't known here.
- **Without Node.js or a build with the rule** it counts prompts only, says so in the log, and changes
  only with a note.

Web Push's `waiting` is still the threads on a prompt, as the web app's own badge.

## The iPhone app's updates (S72)

The iPhone app is installed once from Xcode on the Mac (mobile/README.md); after that its
JavaScript and pictures come over the air from this server, with no Expo account and nothing in
Expo's cloud. On pc:

```sh
cd mobile && scripts/publish-update.sh /data/observatory/updates
```

exports the iOS bundle, works out its runtime version (a fingerprint of the app's native side, the
same one the Xcode build baked in), and moves it into `DIR/<runtime version>/<time>-<id>/` with an
`update.json` listing each file, its SHA-256 and content type. It keeps the newest 5 per runtime
version (`--keep N`). `observatory serve --updates DIR` then answers the app's expo-updates with
the Expo Updates protocol v1:

- `GET /updates/manifest`, with `expo-platform`, `expo-runtime-version` and
  `expo-protocol-version`: the newest update for that platform and runtime version, as
  multipart/mixed (or plain JSON when that's all the client accepts). None (a build older or newer
  than anything published, or nothing published yet): 204 for protocol 1, 404 for protocol 0. A
  missing or odd platform or runtime version gets 400.
- `GET /updates/assets/<runtime>/<update>/<path>`: only the files that update's `update.json`
  lists, with their content types, cached for good (a published update never changes).

A build whose native side differs (another native module, an app.json native field) has another
runtime version, so it never gets an update made for a different build; it needs Xcode again.

Who gets in is the same as for the web app's files: the owner, through `tailscale serve`; a token
that's sent must be a paired device's, but none is needed. The app sends none on purpose: the
bundle is this repo's code, no secret, and expo-updates would keep a request header in the app's
plain storage (UserDefaults), outside the keychain that holds the device token. **The updates aren't
code-signed.** What the phone runs is what this folder holds, so what protects it is who can write
the folder and reach the server: HTTPS to `pc.<tailnet>.ts.net` from `tailscale serve` (the phone
checks it's pc), the tailnet, and the owner check. Keep the folder writable only by you, and never
put the server behind Funnel.

## Workflow metrics (S79)

The desktop app, the web build and the phone app note how they're used: screens and the time on
them, actions (a task started, a reply sent, a prompt answered from the reader or the terminal…),
friction (a fall back to the raw terminal, errors, reconnects) and timings. No content: every
string in an event is a short lowercase token, and anything else is dropped, by the apps and again
here. They stay on your machines and are never sent anywhere else.

`observatory serve` keeps what it's sent in the app's config folder, `metrics/YYYY-MM-DD.jsonl`
(one file per UTC day, append-only; days older than 90 are deleted on the next write):

- the phone and the web build send batches over the socket (`metrics_append`);
- the Mac app writes its own events to the same folder on the Mac and, when Settings names
  another machine, posts them there from an outbox: `POST /metrics` with `{batch, events}`, by curl
  through `tailscale serve` (the owner, no Origin; a page must be this server's, a token must be
  paired). A batch id seen lately is taken once.

`GET /metrics/summary?days=7[&app=phone][&machine=pc]` (and the socket's `metrics_summary`) answers
what they add up to, as the Metrics view shows it. On pc, for an agent starting an improvement round:

```sh
observatory metrics            # the last 7 days, as markdown
observatory metrics --days 30
```

It also notes what became of each task on its machine (S179, `src-tauri/src/outcomes/`), one row a task in
`metrics/tasks.jsonl`, kept 90 days. It watches nebula's threads and asks GitHub for each project's pull
requests every ten minutes with `gh`; one process per nebula daemon does it (the `outcomes` lease), and what
is under way is in `outcomes-<daemon>.json` beside the prefs. A Mac sends its rows here with
`POST /metrics/tasks {tasks}`, under the same rules as `POST /metrics`. A row sent again replaces the one with
its id, as when a merge is undone later.

Every five minutes the server looks whether an app's errors jumped (S180, `src-tauri/src/metrics/alerts.rs`):
the last 24 hours against the median of the days it was used on in the two weeks before. What was told is in
`metrics/alerts.json`. A new one is pushed once, outside the quiet hours. A machine that
sends its metrics to another leaves its desktop app's alerts to that one. `GET /metrics/alerts` lists those
not put away and `POST /metrics/alerts/away {id}` puts one away (the socket's `metrics_alerts` and
`metrics_alert_away`).

Once a week, from Monday at 7, and only when it's turned on in Settings › Privacy, the server reviews the week
(S181, `src-tauri/src/week/`). It hands `claude -p`, with no tools and the login's own model, the numbers, the
errors by kind and the notes of marked moments; with the second switch on, also what you wrote in the ticked
projects' threads on this machine and those projects' CLAUDE.md with yours. A quiet week or one with too little in
it asks nobody. The answer is JSON: a suggestion with evidence that isn't in the week, or a number there are too
few cases of, is dropped, and the numbers shown are counted here. It's kept in `week.json` beside the prefs, for
this user only. `GET /metrics/week` is the page; `POST /metrics/week {do, …}` sets it, runs it, notes a choice or
makes an approved change to your own CLAUDE.md (the socket's `metrics_week`). A Mac that sends its metrics here also
sends the week's marked moments' notes, once an hour and only while the review is on here.

A merged pull request with a line `Weekly review: <id>` in its description says that suggestion is in use
(S182, `week/check.rs`; the watcher of outcomes sees it, on whichever machine has the project). From nine days
later the server compares its number for a week before and after, and keeps the result in `week.json`. Whoever may use this server may do
those.

## Session health (S85)

`observatory serve` also looks after its machine's threads, with no page open (`src-tauri/src/health/`):

- **The context meter.** Every Claude and Codex thread's log is read as it grows: Claude Code's newest
  main-thread request (input + cache read + cache write) against its model's window, Codex's
  `token_count` events. The apps ask `threads_health` (or `thread_context {agent}`) and hear
  `observatory://health` when one changes.
- **Idle compaction** (Claude only, on unless Settings turns it off): a thread over 200k tokens whose
  last request wrote a one-hour prompt cache gets `/compact` typed into its terminal 54 minutes after
  that request (90% of the cache's life), unless under 2 minutes are left, and only at its prompt with
  nothing typed in it, not waiting on you, nothing sent or logged for 5 minutes, and Claude Code's own
  auto-compact on. A thread nebula put to sleep is left alone. Once per cache; the Read view marks it.
- **Auto-continue** (on unless Settings turns it off; per thread, the card's Don't): a thread whose
  last word was a usage limit (both CLIs' logs say so) is sent
  "Continue where you left off. Retry with the same models you were using, including for subagents."
  a minute after the reset, once, waking it if nebula put it to sleep; not if you wrote to it since
  or it moved on. The reset is the one its message says. With none there, it's the plan's
  (`limits/full.rs`): the latest reset of the windows that are full for that provider, on this
  machine's login, if one of them had begun when the thread stopped, with Fable's week only for a
  thread on Fable. It comes from the cache `plan_limits` fills, behind its 5-minute gap and backoff,
  read only while a thread waits on it. Until it's known the thread's record says `unknown`, nothing
  is sent, and it's read again, unless it was read after the stop with nothing full and 15 minutes
  have gone: a window that fills later isn't what stopped the thread. The same goes for a first reading made after
  the session the thread stopped in has reset. And after a week, when whatever stopped it has reset, the record goes.
- **A usage limit's menu** (Claude, S178). Claude Code leaves "What do you want to do?" over its
  input box when a turn hits the limit, and two of its rows cost money, so what's typed then could
  buy something. Whoever sends to a thread (either app, a lead, a message held for its files,
  auto-continue) asks its machine first (`open_limit_menu {agent}`, `health/limit_open.rs`). With room
  in the plan, one Esc closes the menu, only when the screen shows its known rows in their known order
  with "Stop and wait for limit to reset" marked, and the message goes once the input box is seen
  empty. With the plan full it's left alone and the message is held. Anything else on it says the
  thread needs you, and nothing is pressed or typed: a menu in new words, a line already in the
  input box, or a screen that can't be read. A lead's message also waits for room when the menu was
  closed by hand; yours goes then, so `/model` still works. One process at a time has a thread's menu
  (`limit-menu-<daemon>.json`). The plan is read again every 10 minutes while a thread is stopped, and
  when a held message is tried, behind the same 5-minute gap, so an early reset is taken up then
  rather than at the time the message named.

Only one process acts on a machine's threads: the holder of a lock in the config folder
(`session-health-<daemon>.lock`, one per nebula socket). A serve always takes it when it can; the Mac
app holds it only while no serve for the same daemon says it's there (`session-health-<daemon>.serve`,
renewed every 15 s), so with the Mac's serve on, the serve does it, and with it off, the open app does.
The OS lets go of the lock when its process ends, so the other takes over on its next tick. The
switches, each thread's opt-outs and what was done are in `session-health-<daemon>.json` beside
`desktop.json`. In the sandbox, `OBSERVATORY_HEALTH_SKEW_S` runs idle compaction's clock ahead (a reply
just logged reads as an hour old); never set it otherwise.

## Acting for project leads (S165)

A project lead's action lines (START, NUDGE, REPLY, ARCHIVE, REMOVE, MERGE) are carried out by the
serve on the lead's own machine, and its events typed to it, with no app open
(`src-tauri/src/lead_hand/`). The rules are the desktop app's: `npm run build` bundles them
(`src/headless/`, `scripts/build-leads.mjs`) into `dist-leads/leads.mjs`, which the Rust build puts in
the binary. The serve writes them to `leads-<daemon>/rules.mjs` in the installed app's config folder,
runs them with `node` from your login PATH (Node.js 20 or later), and answers what they ask over
standard input and output. They end with the serve, and are started again if they end or stop
answering, waiting longer each time up to a limit.

- **Who acts** is the holder in the lead's record (`leads-<daemon>/<lead>.json`): one copy at a time,
  let go within 45 s of its last sign of life. Apps ask `lead_hand_state` and leave the lead alone
  while the serve says it acts for it. `<lead>-acts.json` beside it has what the limits count.
- **What it goes by**: the desktop apps tell it their leads' project cards and the prefs a lead's work
  goes by (`lead_hand_note`), kept in `leadhand-<daemon>.json` with the switch. It acts for no lead
  it hasn't been told of, so open the desktop app once after the first update.
- **Two serves on one daemon**: the holder of `leadhand-<daemon>.lock` runs the rules.
- **When it can't** (`leadhand-<daemon>.going` says why: no Node.js, a build without the rules, no
  nebula) an open app acts instead, and the desk says when nothing does.
- **It counts what's on its machine.** A daily budget or a limit on threads across machines is held to
  by this machine's own spending and threads. The top lead, a RELEASE, and a REPORT to a lead on
  another machine wait for an app.

A build without `npm run build` first has no rules in it, and says so.

### The check before done, where the thread runs

Check before done (docs/FEATURES.md) runs a thread's checks and its read-only reviewer on the machine
the thread runs on, in its checkout there: an app asks that machine's serve (`review_state`,
`run_checks`, `review_task`), and with every app closed the serve's own rules do it for the threads in
its leads' projects.

- **Once per finished turn.** Each thread has a record on its machine (`reviews-<daemon>/<thread>.json`).
  A copy claims the thread there before it checks, and says every 15 s that it's still at it; while a
  check or the reviewer runs, the serve running it says so too, so an app that asked and then slept
  isn't taken for gone. A copy quiet for a minute has stopped, and another that saw the turn end takes
  the thread. A turn that ended before a settled claim was taken is never checked again. The serve
  refuses `run_checks` and `review_task` for a copy that doesn't hold the claim, so an app from before
  this runs nothing there. A check whose record can't be read or written isn't run, and the app's
  row says so ("Couldn't check: its record on the thread's machine …").
- **By your settings.** An app says whether Check before done is on and which Review command you set
  (of several apps, the one that changed it last; before any did, on if one has it on);
  the project's checks, its switch and its care level come from its card. The serve by itself goes by
  what the apps last told it. Check before done is on for it only once an app has said so: its own
  machine's settings file, or an app from before this that says nothing of it, doesn't turn it on.
  It checks only in projects it has a card for: its leads', and one
  whose lead is gone while tasks still wait to start. It starts nothing while its switch in
  Settings › Machines is off (a check under way is finished first).
- **An open app goes first.** The serve's own rules wait 20 s longer after a turn ends (80 s where
  the app triages first), since an app knows more: it drafts checks for a card that has none, and its
  triage pass tells a turn that ended on a question. A turn an app found waiting on you is settled
  for every copy. An app busy with another thread's check for longer than that
  wait is overtaken, and with no app open a turn that ended on a question is checked.
- **What the serve runs by itself** are the checks on the card as an app saved them. An app may have
  drafted those from the repo's `CLAUDE.md` or `package.json` when the project was added, so read a
  card's checks before leaving its project to a lead. The serve drafts none itself: nothing it reads
  in a thread's checkout becomes a command, and a card without checks is left to an app. It still
  checks a thread that a draft or a queued message of yours waits for in an app, but types no
  follow-up into it: the row says the failures couldn't be sent.
- **One at a time in a checkout.** A machine runs one check or reviewer in a checkout at a time, for
  whichever threads and copies ask.
- **What it found** is in the record, and every copy that can reach the machine shows it.

## The assistant (S97)

The phone's Chat tab texts one Claude thread, the assistant, which the serve on its home machine
starts and keeps alive (`src-tauri/src/assistant/`); the Mac asks the same one. It lives in
`$XDG_DATA_HOME/observatory/assistant` (else `~/.local/share/observatory/assistant`), which the serve
adds to nebula as a project called Assistant. The serve writes that folder's `CLAUDE.md` and
`.claude/settings.json`, and brings them up to date only while they're still exactly as it wrote
them, so edit them freely (a change reaches the thread when its session next starts). The thread is
nebula's orchestrator row, so it starts tasks with `nebula orchestrator spawn`; the serve keeps it
attached so nebula's idle reaper leaves it, and restarts it (resumed) if it ends, at most three times
in ten minutes. A new one starts on Sonnet unless nebula's settings name a Claude model.

`context.md` beside them is the serve's, checked every 10 s and kept under 20 KB: what's waiting on
you on every machine, oldest first, what's ready for you, what finished or stopped in the last day
(with what this machine's threads reported, and anything they marked 🔴 or 🟠), each machine's top idea, then each
machine's projects. This machine's finished threads count as waiting when their last reply asks you
something, and a lead while it's on a prompt, or while a project's lead has a question open on its desk
or the top lead's last reply asks you something. The Mac app and the phone tell of their machines' top lead by
all its chat still counts (the phone also by what you put away on the Mac), and only the Mac app of what a lead asks to merge or archive. The other machines are as the phone or the Mac last told it (on a change, after a
reconnect and every ten minutes), kept in `assistant-machines.json` in the app's data folder so a
restart doesn't lose them; one not heard from in two weeks is dropped.

Whether a machine keeps it is `assistantOn` in its `desktop.json`, which the phone's Settings ›
Assistant writes (on at the machine picked, off at the rest). Unset, a Linux machine keeps it and a
Mac doesn't. An `assistant-<daemon>.lock` lease in the config folder keeps it to one serve per daemon.

### It opens things in the app (S175)

`observatory app state` and `observatory app open thread|project|page|setting <name or id>` are for the
assistant's thread alone, over `assistant.sock` beside the agent socket (0600). The serve passes the ask
to the app you wrote from, over that app's own connection, and prints what it answered:

- Every app says it's there, and tells the serve each message you send the assistant just before typing
  it (`assistant_app`). `open` acts only while that message is the newest one in the assistant's log, so
  a turn another thread or a finished task began opens nothing. `state` only reads.
- The app finds the place by name and moves only if you haven't touched it since you pressed Send, within
  two minutes, and are on the same screen. Otherwise it shows a button for the place.
- "Open the login thread", with one thread it can mean, goes there without asking the assistant.

`observatory app tell <thread> "<words>"` and `app answer <thread> "2 A"` (S176) write to a thread on the
assistant's machine, by the same rule:

- The serve finds the thread by id or name, holds the words five seconds while the app you wrote from
  shows them with Undo (`{act}`, then `{acted}`; `{undo}` comes back in an `assistant_app` note), then has
  `serve/held_watch.rs` type them, so no app needs to be open.
- An answer's letters must be in your own message and among what the thread's last reply offers. That
  reply is read again until it's typed: another question, or a turn begun meanwhile, and nothing goes.
- The command waits for all of it. Stop, a newer message to the assistant, or a restart of the serve
  ends it, and nothing goes later. A thread at a prompt, or whose input box has words in it for 40 s,
  gets nothing.
- One message of yours sends five at most, and never the same words to a thread twice.
- `assistant-acts.jsonl` in the config folder keeps the newest 500: your words, what, to which thread,
  and whether it went, was undone or was refused.
- The assistant's settings turn off Claude Code's own `SendMessage`, which has none of this.

An app or serve from before S175 just doesn't move, and the assistant says why. `drive/` has the serve's
side, `src/nebula/appDrive.ts` the rules both apps share.

## A thread starting a thread on another machine (S138)

An agent in one of the Mac's threads can hand work to pc without you pasting a prompt:

```sh
observatory spawn --on pc --project shop [--worktree <branch> [--base <ref>]] [--kind claude|codex] "<task>"
observatory machines              # the names --on takes
observatory projects --on pc      # the projects there
```

It prints `Started agent-2 on pc in shop (main): <id>`, and the thread shows under pc in the Mac
app's list at once, with the task as its first prompt.

- `observatory` is the app's own binary. Each Claude Code thread finds it on its PATH (a two-line
  script in `~/.config/observatory/bin`) and gets a token in `OBSERVATORY_AGENT_TOKEN`, both from a
  SessionStart hook the app puts in every worktree beside the scope guard's, through Claude Code's
  `$CLAUDE_ENV_FILE`. The token is in no prompt, task or log; `~/.config/observatory/agent-token`
  (0600) is the only file it's in, besides Claude Code's own session env file.
- The command talks to this machine's Observatory over `~/.config/observatory/agent.sock`, a Unix
  socket only you can open; the app holds it, or `observatory serve` where no app runs. A line
  without the token is refused. Nothing listens on the network for it.
- That Observatory forwards it to the other machine's serve with the token it was paired with
  (Settings › Machines), to `GET /agent/projects` and `POST /agent/spawn`. Those answer any
  paired device (a phone too, which already has `/ws`), past the owner check, and start the
  thread the way the app's + does: on the project's main checkout, or on the worktree for
  `--worktree` (made from `--base` when there's none), with the model and effort from that
  machine's Settings › Agents.
- The scope guard reads `observatory spawn` as `nebula spawn`: a task thread may start one only in
  its own project (by name, on whichever machine), a lead may not, the top lead may anywhere, and
  each one let through gets its `spawns.log` and traffic lines. The socket asks the guard again for
  the thread in `NEBULA_AGENT_ID`, and refuses a spawn that names none.
- The serve on pc offers the same socket to pc's threads, but they don't get the token yet: pc's
  worktrees get no hooks without the app there, and pc has no way to pair with the Mac's serve
  except from the app.

## Threads working together (`observatory team`)

A thread on any agent can start a teammate on this machine and talk to it. It's off until
Settings › Agents › **Let threads work with other agents** is on (`agentTeams` in `desktop.json`,
each machine its own; the Mac's switch sets every connected machine's). Off, every command
below says so and nothing is typed anywhere.

```sh
observatory team start --kind claude|codex|cursor|pi|opencode [--worktree <branch> [--base <ref>]] [--model <id>] [--effort <level>] "<task>"
observatory team ask <thread> "<question>" [--wait <seconds>]   # at most 120
observatory team send <thread> "<message>"
observatory team reply <message number> "<answer>"
observatory team check [--wait <seconds>]   # read your mail
observatory team done "<what you did>"      # a teammate, once, to the thread that started it
observatory team brief                      # a teammate's task again, with how to report
observatory team list
```

`<thread>` is an id, a name, or `starter`. `-` in place of the text reads it from stdin.

- **Who's asking** is nebula's `NEBULA_AGENT_ID`, which every CLI's shell has, so the command is
  the same for every agent. Threads are told to run it by path
  (`~/.config/observatory/bin/observatory`), since only Claude Code's have it on their PATH. It
  talks to the daemon and the mail itself, so it works with the app closed.
- **A teammate** is an ordinary thread in the starter's project: beside it in its checkout, or on
  `--worktree`. Its first prompt is a brief (who started it, the four commands it reports with,
  then the task). The start is written to `spawns.log` and the traffic log like `nebula spawn`.
- **Mail** is a SQLite file, `~/.config/observatory/team/mail.db`, in a folder only you can open
  (`OBSERVATORY_TEAM_DIR` moves it; the sandbox sets it). Messages are kept 30 days. A message is
  never typed into a thread. The watcher (in the app, or in `observatory serve` where it runs; a
  `team-<daemon>.lock` lease keeps it to one) types one line, "You have a message from the agents
  you work with. Read with: … team check", and only when the thread's turn has been over for two
  seconds and, for Claude Code and Codex, its input box is empty. Cursor, Pi and OpenCode have no
  box the app can read, so there it goes by the status alone. A thread asleep is woken for it. One
  told three times that still hasn't read is told on to the sender, and so is one that sat idle
  for ten minutes with something typed in its box, so it couldn't be told. In the Read view the
  typed line shows as Observatory's note, not as a message of yours.
- **Nobody waits on a thread that went quiet.** A teammate whose turn ends, or whose CLI quits,
  without `done`, and with no question out or teammate of its own at work, is told on to its
  starter after ten seconds, once, with how to read where it got to. So is one held at its CLI's
  trust or sign-in screen for a minute, mail to a thread that's gone, and a question read and
  left.
- **Restarts.** Everything is in the mail file and nebula's own list of threads, so the app, the
  serve or the daemon can restart at any point: unread mail is pointed to when the watcher is
  back. A `--wait` in flight ends with its command.
- **Limits.** Four teammates at work per thread, eight in a team (everyone under the thread that
  started it first), a teammate's teammate starts none, 30 messages an hour between two threads,
  16 KB a message. Each refusal says what to do instead.
- **The scope guard** reads `team start` as `nebula spawn` and `team ask`/`send` as nebula's own:
  only within the thread's project; a lead asks, answers and reads but doesn't start or send (the
  top lead may start). Claude Code's hook judges the command before it runs, and the command asks
  the guard again itself for the agents that run no hook. A thread the guard hasn't been told of
  yet keeps to its own project. Running the command by its path isn't a read outside the project;
  anything else done to that file still asks.
- **How agents know.** With it on, an `observatory-team` skill is written to `~/.claude/skills`
  and `~/.codex/skills` (a file there that Observatory didn't write is left alone); off takes it
  away. A teammate needs no skill: its brief says it all. Mail is from an agent, never from you:
  the brief and the skill both say it can't approve what you'd have to approve.
- **In the app**, `team_read` gives a thread's team to the roster over its reply box, from the
  machine the thread runs on.
- **Tried with** Claude Code 2.1.353 on both ends, in a sandbox: the skill is picked up, the brief
  arrives as the teammate's first prompt, and questions, answers and results go round. Codex,
  Cursor, Pi and OpenCode as teammates are untried.

## n8n pipelines (S148)

The serve reads this machine's own n8n instance, as the Mac app reads the Mac's (S145): every 60 s,
every 15 s while a Pipelines page is open, and backing off while it can't be reached. The phone
connects it in the web view's Settings › n8n: the address and key go once, inside `n8n_connect` over
the page's or the paired app's socket, are tested with one call, and are kept here (`n8n.json`
beside `desktop.json`, the key apart in `n8n-keys.json`, mode 0600). No answer or log line carries
the key; the other commands take the instance's id.

- Commands: `n8n_connect`, `n8n_remove`, `n8n_instances`, `n8n_snapshot`, `n8n_watch`,
  `n8n_refresh`, `n8n_retry`, `n8n_run`, `n8n_set_on`, `n8n_dismiss`, `n8n_dismissed`. Each read
  also goes to every socket as `observatory://n8n`.
- Dismissed failures are kept here (`n8n-dismissed.json`), so the web view and the iPhone app
  agree. The Mac app keeps its own.
- A newly failed run pushes once per workflow per read (Web Push and Apple notifications), never
  for what was failing when it was connected or the serve started. In the quiet hours it's held
  for the morning brief instead ("1 pipeline failed"). A tap opens the iPhone app on Tasks, where
  failing pipelines list above Ready for you; the web view lists them on Waiting.

## Trying it without tailscale serve

The server needs the `Tailscale-User-Login` header, so a plain browser on the machine gets
"answers only through tailscale serve". For a local check, put a proxy in front that adds the
header to every request, WebSockets included (`extraHTTPHeaders` doesn't reach the socket, and a header sent by the page turns the machine switch's check into a preflight), and only against the
sandbox daemon (`scripts/sandbox.sh`), never your real one.
