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

## What's on the web, and what isn't yet

On the web: the thread list, the Read view and its reply box, the terminal, starting a task and a
follow-up, git and pull request status on a thread, settings and files. Adding a project opens a
list of the hub's folders to tap through, or takes a typed path.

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
header (the PR's Playwright check does this with `extraHTTPHeaders`), and only against the
sandbox daemon (`scripts/sandbox.sh`), never your real one.
