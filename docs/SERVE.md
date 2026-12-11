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
  was built in.
- `--owner` (or `OBSERVATORY_OWNER`): the tailnet login let in, such as `you@example.com`.
  Default: this machine's owner, from `tailscale status --json`.

It talks to the nebula daemon at the usual socket (`NEBULA_RUNTIME_DIR` and `NEBULA_DATA_DIR` move
it, as they do for the app and `scripts/sandbox.sh`), and keeps its own `desktop.json` in this
machine's config folder.

### As a systemd user service

`~/.config/systemd/user/observatory-serve.service`:

```ini
[Unit]
Description=Observatory, headless, for the tailnet
After=network-online.target

[Service]
WorkingDirectory=%h/Programming/nebula-desktop
ExecStart=%h/Programming/nebula-desktop/src-tauri/target/release/observatory serve --port 7420
Restart=on-failure
Nice=5

[Install]
WantedBy=default.target
```

```sh
systemctl --user daemon-reload
systemctl --user enable --now observatory-serve
loginctl enable-linger "$USER"   # keep user services running without a login
```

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
machine chips under the thread list: this one lit, the others a tap away. A tap loads the other
machine's page, so you see its threads; a machine that doesn't answer shows "asleep", one whose
server is off shows "server off", and either has a Retry instead. Story S46 in [SPEC.md](../SPEC.md).

```sh
# on pc
observatory serve --name pc  --peer mac=https://<mac>.<tailnet>.ts.net:7443
# on the Mac
observatory serve --name mac --peer pc=https://pc.<tailnet>.ts.net:7443
```

`--name` (or `OBSERVATORY_NAME`) is what the chip says. Without it, the server uses the name set
in Settings › General › Machines (`machineName` in this machine's `desktop.json`, read each time, so
a rename shows without a restart), else the short host name.
`--peer NAME=URL` repeats, or `OBSERVATORY_PEERS=mac=https://…,pc=https://…`. The address is just
`https://host[:port]`, written exactly as the page's address bar shows it, since the switch also
uses it to check the other machine is up: each server answers `GET /alive` with
`{"app":"observatory","name":…,"version":…}`, and lets only its listed peers' pages read the
answer. A machine that doesn't answer in 5 s shows as asleep; one that answers with something else
(tailscale serve's 502 with nothing behind it, a refused connection, the owner check's 403) shows as
server off. Both get a Retry.

The Mac app keeps its own list in Settings › General › Machines (Add machine, with a Test that
reads `/alive`) and asks each machine from Rust, so its peers don't need to list it with `--peer`.

### One list in the Mac app

The Mac app also opens each listed machine's `/ws` itself, beside its own daemon, and lists that
machine's projects and threads in its own sidebar, tagged with the machine's name (story S44 in
[SPEC.md](../SPEC.md)). It speaks the same commands a web page does, so nothing changes in nebula's
protocol: the server connects to its own daemon for it, and every action on one of its threads
(a reply, archive, the terminal, the transcript, git status) goes back over that socket
(`src/nebula/hubs.ts`, `routedCore.ts`, `remoteRoute.ts`).

The socket check above lets in one other page besides the server's own: the Observatory app's
webview, whose origin is exactly `tauri://localhost` (or `http://tauri.localhost` and
`https://tauri.localhost` on Windows). No web page can send that origin, so another site open in
a browser still can't open the socket, and the owner check comes first as for any request. So the
machine you list needs a server from a build that has this; an older one refuses the socket, and
the Mac app shows that machine as unreachable (its own window still works). A development build of
the app (`npm run tauri dev`) loads its page from Vite's `http://localhost:1420`, which the server
refuses, so try the one list with a release build.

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
Mac app.

Not on the web: anything that needs the Mac app's window (the tray, the Dock, opening in an
editor or Finder, the in-app browser, moments, Automations, keep awake). Those buttons are hidden,
and the commands answer "… is not available on the web."

Not yet (later stories):

- The app's brain (check-ins, auto close, leads, the triage and tagging passes, reviews, push after
  a turn, dispatch's queue) doesn't run in the web app; the Mac app keeps running it against its
  own daemon. S43 moves it onto the hub.
- Queues, tags, active marks, decisions and lead cards are kept per device. S42 moves them onto the
  hub.
- Notifications on the phone: S45.

## Trying it without tailscale serve

The server needs the `Tailscale-User-Login` header, so a plain browser on the machine gets
"answers only through tailscale serve". For a local check, put a proxy in front that adds the
header to every request, WebSockets included (`extraHTTPHeaders` doesn't reach the socket, and a header sent by the page turns the machine switch's check into a preflight), and only against the
sandbox daemon (`scripts/sandbox.sh`), never your real one.
