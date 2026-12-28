#!/bin/bash
# A throwaway nebula daemon for developing this app without touching your
# real sessions: its own socket, database and settings, two demo repos, and a
# fake agent CLI that fires nebula's status hooks instead of calling a model.
#
#   scripts/sandbox.sh start   # boot it (idempotent)
#   scripts/sandbox.sh app     # run the app in dev mode against it
#   scripts/sandbox.sh up      # the same in the background, ready for scripts/drive
#   scripts/sandbox.sh down    # stop what `up` started
#   scripts/sandbox.sh e2e     # protocol test: worktree, agent, attach, statuses
#   scripts/sandbox.sh stop    # stop the sandbox daemon (never the real one)
#   scripts/sandbox.sh shop    # add a small shop project with a dev server (port 5199)
#   scripts/sandbox.sh automations        # install a throwaway launchd job
#   scripts/sandbox.sh automations-clean  # remove it
#
# Every checkout's sandbox shares one socket, so there's one at a time. Set
# NEBULA_SANDBOX to a folder for one of your own, with its own daemon, data
# and sockets, and for scripts/drive too, which then finds that one.
set -euo pipefail

# A thread started from the live dev app can have that app's own environment
# (daemon_env.rs; a daemon already running keeps it): its control socket, the
# config and npm folders it was started with, the target folder it builds in.
# None of it is the sandbox's, nor is a config.json of nebula's you keep
# elsewhere. `run-app` keeps the port `up` gives it, and npm its downloads.
for v in $(compgen -e); do
  case "$v" in
    OBSERVATORY_DEV_PORT) [ "${1:-}" = run-app ] || unset "$v" ;;
    npm_config_cache) ;;
    OBSERVATORY_CONTROL | NEBULA_CONFIG_FILE | TAURI_* | npm_* | CARGO | CARGO_MANIFEST_* | CARGO_PKG_* | OUT_DIR | RUSTUP_TOOLCHAIN*) unset "$v" ;;
  esac
done
# On the always-on PC the daemon can be started by the phone's server, whose
# unit names itself and its port: that port is the real one.
if [ -n "${OBSERVATORY_SERVE_UNIT:-}" ]; then unset OBSERVATORY_SERVE_PORT OBSERVATORY_HTTPS_PORT; fi

# Unix socket paths are capped near 104 bytes on macOS, so the sockets live
# in a short directory of their own. It's never taken from the environment,
# where NEBULA_RUNTIME_DIR could be your real daemon's.
RUNTIME=/tmp/observatory-sandbox
SERVE_PORT=7489
HTTPS_PORT=7989
if [ -n "${NEBULA_SANDBOX:-}" ]; then
  mkdir -p "$NEBULA_SANDBOX"
  NEBULA_SANDBOX=$(cd "$NEBULA_SANDBOX" && pwd -P)
  export NEBULA_SANDBOX
  own=$(printf %s "$NEBULA_SANDBOX" | cksum | cut -d' ' -f1)
  RUNTIME="$RUNTIME-$own"
  SERVE_PORT=$((11000 + own % 5000))
  HTTPS_PORT=$((16000 + own % 5000))
  # Where scripts/drive looks for it.
  echo "$RUNTIME" >"$NEBULA_SANDBOX/runtime-dir"
fi
cd "$(dirname "$0")/.."
# Another checkout's own target is inherited; a folder you chose is kept.
case "${CARGO_TARGET_DIR:-}" in
  "$PWD"/*) ;;
  */src-tauri/target | */src-tauri/target/) unset CARGO_TARGET_DIR ;;
esac

ROOT="${NEBULA_SANDBOX:-$PWD/.sandbox}"
export NEBULA_RUNTIME_DIR="$RUNTIME"
export NEBULA_DATA_DIR="$ROOT/data"
export NEBULA_AGENT_CMD="$PWD/scripts/fake-agent.sh"
# Where the fake agent logs its turns and the app reads them (turns.rs,
# usage.rs), instead of your own Claude Code logs.
export CLAUDE_CONFIG_DIR="$ROOT/claude"
# And Codex's: Search conversations and Usage read it.
export CODEX_HOME="$ROOT/codex"
# The mail between threads that work together (team/).
export OBSERVATORY_TEAM_DIR="$ROOT/team"
# And the phone's messages waiting for their files (serve/held.rs).
export OBSERVATORY_HELD_DIR="$ROOT/held"
# And where its window was left (window_place.rs).
export OBSERVATORY_WINDOW_FILE="$ROOT/window.json"
# The dev build listens here for scripts/drive (control.rs).
export OBSERVATORY_CONTROL="$NEBULA_RUNTIME_DIR/control.sock"
# Settings › Machines › This Mac (S74): the sandbox app's phone server keeps
# off the real one's ports, and so off its LaunchAgent or systemd unit too.
export OBSERVATORY_SERVE_PORT="${OBSERVATORY_SERVE_PORT:-$SERVE_PORT}"
export OBSERVATORY_HTTPS_PORT="${OBSERVATORY_HTTPS_PORT:-$HTTPS_PORT}"

# Builds and the sandbox app take turns on a machine (S153), where this has
# Observatory's `heavy` on its PATH, as its threads do. The text is looked for
# first: an older `observatory` would open the app instead.
with_heavy() {
  local o installed="${OBSERVATORY_SERVE_DIR:-$HOME/.local/share/observatory-serve}/observatory"
  # scripts/pc starts a login shell without a thread's PATH.
  if [ "$(uname)" = Linux ] && [ -x "$installed" ] && grep -q "observatory heavy" "$installed"; then
    echo "$installed"
  else
    o=$(command -v observatory) && grep -q "observatory heavy" "$o" && echo "$o"
  fi
}

# Whether to do without turns where there are none to take: always on a Mac,
# on Linux, where a second build can take the machine down, only when told to.
no_turns() {
  [ "$(uname)" = Linux ] || return 0
  case ",${OBSERVATORY_HEAVY:-}," in *,off,* | *,0,*) return 0 ;; esac
  echo "sandbox: no Observatory with turns at builds here (looked in ~/.local/share/observatory-serve and on PATH), so nothing was built. Install or update it, or set OBSERVATORY_HEAVY=off to build without a turn." >&2
  return 75
}

heavy() {
  local app
  if app=$(with_heavy); then
    "$app" heavy "$@"
  else
    no_turns || return
    while [ "$1" != -- ]; do shift; done
    shift
    "$@"
  fi
}

# `tauri dev` compiles this crate itself, and again at each change, with no
# more than the app's turn. On Linux it finds that cargo first, whatever PATH
# this was started with: it takes a build's turn to compile, and starts the app
# outside it.
queue_cargo() {
  [ "$(uname)" = Linux ] || return 0
  local app bin="$ROOT/bin"
  app=$(with_heavy) || { no_turns; return; }
  mkdir -p "$bin" && ln -sfn "$app" "$bin/observatory" &&
    sed 's|@APP@|"$here/observatory"|' src-tauri/src/load/cargo-shim.sh >"$bin/cargo.tmp" && chmod +x "$bin/cargo.tmp" && mv -f "$bin/cargo.tmp" "$bin/cargo" || return
  if ! grep -q '^exec cargo' "$bin/cargo"; then
    echo "sandbox: couldn't read the cargo that takes turns from src-tauri/src/load/cargo-shim.sh" >&2
    return 1
  fi
  export PATH="$bin:$PATH"
}

start() {
  mkdir -p "$NEBULA_DATA_DIR" "$NEBULA_RUNTIME_DIR"
  chmod 700 "$NEBULA_RUNTIME_DIR"
  if [ -S "$NEBULA_RUNTIME_DIR/daemon.sock" ] && kill -0 "$(cat "$NEBULA_RUNTIME_DIR/daemon.pid" 2>/dev/null)" 2>/dev/null; then
    echo "sandbox daemon already running"
  else
    nohup nebula daemon >/dev/null 2>&1 &
    for _ in $(seq 1 50); do [ -S "$NEBULA_RUNTIME_DIR/daemon.sock" ] && break; sleep 0.1; done
    echo "sandbox daemon up (socket $NEBULA_RUNTIME_DIR/daemon.sock)"
  fi
  for r in demo-api demo-web; do
    local dir="$ROOT/repos/$r"
    if [ ! -d "$dir/.git" ]; then
      mkdir -p "$dir" && git -C "$dir" init -q -b main
      echo "# $r" > "$dir/README.md"
      git -C "$dir" add -A && git -C "$dir" -c user.email=sandbox@local -c user.name=sandbox commit -qm init
      nebula add "$dir" >/dev/null
    fi
  done
}

stop() {
  local pid
  pid=$(cat "$NEBULA_RUNTIME_DIR/daemon.pid" 2>/dev/null || true)
  if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
    kill "$pid" && echo "stopped sandbox daemon $pid"
  else
    echo "sandbox daemon not running"
  fi
}

# A throwaway launchd agent for the Automations view: it echoes a line to a
# log every 10 minutes. The log sits in the runtime folder, not under
# ~/Documents, where macOS can block a launchd job from writing.
JOB=com.observatory.sandbox-job
JOB_PLIST="$HOME/Library/LaunchAgents/$JOB.plist"
JOB_DIR="$NEBULA_RUNTIME_DIR/automations"

automations() {
  mkdir -p "$JOB_DIR" "$(dirname "$JOB_PLIST")"
  cat > "$JOB_PLIST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key>
	<string>$JOB</string>
	<key>ProgramArguments</key>
	<array>
		<string>/bin/sh</string>
		<string>-c</string>
		<string>echo "sandbox job ran at \$(date '+%Y-%m-%d %H:%M:%S')"</string>
	</array>
	<key>StartInterval</key>
	<integer>600</integer>
	<key>StandardOutPath</key>
	<string>$JOB_DIR/sandbox-job.log</string>
	<key>StandardErrorPath</key>
	<string>$JOB_DIR/sandbox-job.log</string>
</dict>
</plist>
PLIST
  launchctl bootout "gui/$(id -u)/$JOB" 2>/dev/null || true
  launchctl bootstrap "gui/$(id -u)" "$JOB_PLIST"
  echo "installed $JOB (log $JOB_DIR/sandbox-job.log)"
}

automations_clean() {
  launchctl bootout "gui/$(id -u)/$JOB" 2>/dev/null || true
  rm -f "$JOB_PLIST"
  rm -rf "$JOB_DIR"
  echo "removed $JOB"
}

# Compile what the app needs in a build's turn, which ends with it: `tauri dev`
# then builds only this crate, and the app can stay up for hours.
prebuild() { (cd src-tauri && heavy -- cargo build -q --no-default-features); }

# Run in the app's turn, with the command to start it: every sandbox app keeps
# its prefs in one folder, so there's one app at a time on a machine,
# whichever checkout or sandbox it's from.
run_app() {
  if scripts/drive state >/dev/null 2>&1; then
    echo "another checkout's sandbox app is up; scripts/sandbox.sh down there stops it" >&2
    exit 1
  fi
  # What `down` stops, and what tells `up` the app that answers is this one's.
  echo $$ >"$ROOT/app.pid"
  touch "$ROOT/app.started"
  exec "$@"
}

# Vite listens on `localhost`, which can be IPv6 only.
port_taken() { (echo >"/dev/tcp/127.0.0.1/$1") 2>/dev/null || (echo >"/dev/tcp/::1/$1") 2>/dev/null; }

# The app in the background, its log in the sandbox, back once scripts/drive
# can reach it (the first build takes minutes).
up() {
  start
  local pid
  pid=$(cat "$ROOT/app.pid" 2>/dev/null || true)
  if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null && scripts/drive state >/dev/null 2>&1; then echo "app already up"; return; fi
  queue_cargo
  prebuild
  # Vite's port, past any dev build already running (the usual one is 1420).
  local port=1430
  while port_taken "$port"; do port=$((port + 1)); done
  local config="{\"build\":{\"devUrl\":\"http://localhost:$port\"}}"
  # Linux with no screen (the always-on PC over ssh): a virtual one, the
  # size of a laptop window, for the app and its screenshots.
  local screen=()
  if [ "$(uname)" = Linux ] && [ -z "${DISPLAY:-}" ]; then screen=(xvfb-run -a -s "-screen 0 1440x900x24"); fi
  rm -f "$ROOT/app.started"
  OBSERVATORY_DEV_PORT=$port heavy --kind app -- scripts/sandbox.sh run-app ${screen[@]+"${screen[@]}"} npm run tauri dev -- --config "$config" >"$ROOT/app.log" 2>&1 </dev/null &
  echo $! >"$ROOT/app.pid"
  disown
  # By the clock, not a count of tries: on a busy Mac a first build can take
  # half an hour, and each try takes longer than its second of sleep.
  local deadline=$((SECONDS + 1800))
  while [ "$SECONDS" -lt "$deadline" ]; do
    # Until it's this one's turn, what answers is another checkout's app.
    if [ ! -f "$ROOT/app.started" ]; then
      deadline=$((SECONDS + 1800))
      [ "${said:-}" = "$(tail -1 "$ROOT/app.log" 2>/dev/null)" ] || { said=$(tail -1 "$ROOT/app.log"); echo "$said"; }
    else
      scripts/drive state >/dev/null 2>&1 && { echo "app up (log $ROOT/app.log)"; return; }
    fi
    kill -0 "$(cat "$ROOT/app.pid")" 2>/dev/null || { echo "app exited; see $ROOT/app.log" >&2; tail -20 "$ROOT/app.log" >&2; exit 1; }
    sleep 2
  done
  echo "app not reachable after 30 minutes, still building or stuck; see $ROOT/app.log (scripts/sandbox.sh down stops it)" >&2
  exit 1
}

killtree() {
  local child
  for child in $(pgrep -P "$1"); do killtree "$child"; done
  kill "$1" 2>/dev/null || true
}

# A third project with real code in it, for the in-app browser, search and the
# file tree: a storefront whose dev server (dev.py) has an API that fails and a
# page that throws, plus changes not yet committed so the tree has colours.
shop() {
  start
  local dir="$ROOT/repos/plantwise"
  if [ ! -d "$dir/.git" ]; then
    mkdir -p "$dir" && cp -R scripts/sandbox-shop/. "$dir/"
    git -C "$dir" init -q -b main
    git -C "$dir" add -A && git -C "$dir" -c user.email=sandbox@local -c user.name=sandbox commit -qm "The shop"
    printf '\nexport const FREE_OVER = 10000;\n' >> "$dir/src/lib/shipping.ts"
    mkdir -p "$dir/notes" && printf '# To do\n\n- Free shipping over $100\n- Payment intent before checkout\n' > "$dir/notes/todo.md"
    printf 'export const TAX = 0.13;\n' > "$dir/src/lib/tax.ts" && git -C "$dir" add src/lib/tax.ts
    nebula add "$dir" >/dev/null
  fi
  echo "shop at $dir; serve it with: python3 $dir/dev.py"
}

down() {
  local pid
  pid=$(cat "$ROOT/app.pid" 2>/dev/null || true)
  if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
    # npm starts tauri, which starts vite and the app: stop all of them,
    # deepest first, or the app outlives its parents.
    killtree "$pid"
    echo "stopped the app"
  else
    echo "app not running"
  fi
  rm -f "$ROOT/app.pid"
}

case "${1:-}" in
  start) start ;;
  stop) stop ;;
  app)
    # Gone with the app, or a later `down` might stop whatever has its PID.
    trap 'kill -0 "$(cat "$ROOT/app.pid" 2>/dev/null)" 2>/dev/null || rm -f "$ROOT/app.pid"' EXIT
    start && queue_cargo && prebuild && heavy --kind app -- scripts/sandbox.sh run-app npm run tauri dev
    ;;
  run-app) shift; run_app "$@" ;;
  up) up ;;
  down) down ;;
  e2e) start && queue_cargo && (cd src-tauri && heavy -- cargo build -q --example e2e && cargo run -q --example e2e) ;;
  shop) shop ;;
  automations) automations ;;
  automations-clean) automations_clean ;;
  *) echo "usage: $0 start|app|up|down|e2e|stop|shop|automations|automations-clean" >&2; exit 2 ;;
esac
