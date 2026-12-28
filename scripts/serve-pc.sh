#!/usr/bin/env bash
# pc's phone server, rebuilt from main after each merge: the Linux side of
# scripts/dev-app.sh, for the `observatory serve` that runs headless on pc as
# the systemd user unit observatory-serve.service (docs/SERVE.md).
#
#   scripts/serve-pc.sh            rebuild after each merge, from a timer (install)
#   scripts/serve-pc.sh now        build main now, put it in and restart the server
#   scripts/serve-pc.sh status     what's installed, what failed, the end of the log
#   scripts/serve-pc.sh rollback   put the previous build back, and skip this commit
#   scripts/serve-pc.sh stop       stop rebuilding (the server keeps running)
#
# Run it in the clone the server is built from (/data/services/observatory),
# on branch main. A timer, observatory-serve-update.timer, looks at origin/main
# every 10 minutes and, when it moved: fast-forwards the clone, builds at low
# priority, copies the binary and the web app into ~/.local/share/observatory-
# serve (the last ones stay as observatory.prev and web.prev), restarts the
# server and checks it comes back. A build that fails leaves the running one
# alone; a server that doesn't come back gets the previous build again. Either
# way that commit isn't tried again; the next merge is. The log is the
# journal: journalctl --user -u observatory-serve-update.
#
# A build waits in line for the machine's build turn (observatory heavy). One
# that doesn't get it in time is deferred: `status` says so, and the next tick
# tries again, even a commit it would skip when `now` asked for it. `now` exits
# 75 then.
#
# A plain release build, as by hand: never the dev-channel feature, which
# would move the server's prefs (and the phone's pairings) to a dev/ folder.
#
# OBSERVATORY_SERVE_DIR, OBSERVATORY_SERVE_PORT and OBSERVATORY_SERVE_UNIT move
# the install folder, the port it checks and the unit it restarts.
# OBSERVATORY_SERVE_QUEUE_WAIT is the minutes it waits for a turn, and
# OBSERVATORY_SERVE_WAIT the seconds a restarted server has to answer.
set -euo pipefail

main() {
  command -v systemctl >/dev/null || fail "this is for pc's systemd; on the Mac, scripts/dev-app.sh"
  CLONE="${OBSERVATORY_SERVE_CLONE:-$(cd "$(dirname "$0")/.." && pwd)}"
  DIR="${OBSERVATORY_SERVE_DIR:-$HOME/.local/share/observatory-serve}"
  PORT="${OBSERVATORY_SERVE_PORT:-7420}"
  UNIT="${OBSERVATORY_SERVE_UNIT:-observatory-serve}"
  # The unit restarts itself every 15 s: room for a few tries before a good
  # build is taken for a bad one.
  WAIT="${OBSERVATORY_SERVE_WAIT:-90}"
  QUEUE_WAIT="${OBSERVATORY_SERVE_QUEUE_WAIT:-20}"
  [[ "$QUEUE_WAIT" =~ ^[0-9]+$ ]] || fail "OBSERVATORY_SERVE_QUEUE_WAIT isn't a number of minutes: $QUEUE_WAIT"
  STATE="${XDG_STATE_HOME:-$HOME/.local/state}/observatory-serve-update"
  UPDATER=observatory-serve-update
  UNITS="$HOME/.config/systemd/user"
  BUILD_LOG="$STATE/build.log"
  # Over ssh or from systemd, rustup's cargo isn't on PATH.
  [[ -d "$HOME/.cargo/bin" ]] && PATH="$HOME/.cargo/bin:$PATH"
  mkdir -p "$STATE"

  case "${1:-install}" in
    install) install ;;
    now) update force ;;
    tick)
      # Unattended, it always waits in line, whatever systemd's environment has.
      unset OBSERVATORY_HEAVY
      update
      ;;
    compile)
      # queued_compile's own step, run once it has the turn: by hand it would
      # skip the line.
      [[ -n "${OBSERVATORY_SERVE_STEP:-}" && "$OBSERVATORY_SERVE_STEP" == "$(cat "$STATE/lock/pid" 2>/dev/null)" ]] ||
        fail "compile is a step of an update, which waits for a build turn first: run scripts/serve-pc.sh now"
      compile "${2:-origin/main}"
      ;;
    status) status ;;
    rollback) rollback ;;
    stop)
      systemctl --user disable --now "$UPDATER.timer" 2>/dev/null || true
      rm -f "$UNITS/$UPDATER.timer" "$UNITS/$UPDATER.service"
      settled
      systemctl --user daemon-reload
      echo "Stopped rebuilding. $UNIT keeps running the build it has."
      ;;
    -h | --help) sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//' ;;
    *) fail "unknown command: $1 (try -h)" ;;
  esac
}

fail() { echo "serve-pc: $*" >&2; exit 1; }
# Under the timer this goes to the journal, which adds the time.
log() { echo "$*"; }

# Whether an update is under way. A lock left by one that died (a reboot
# mid-build) doesn't count.
updating() {
  local pid; pid="$(cat "$STATE/lock/pid" 2>/dev/null || true)"
  [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null
}

# One update at a time, whether the timer or you started it.
lock() {
  if ! mkdir "$STATE/lock" 2>/dev/null; then
    if updating; then return 1; fi
    rm -rf "$STATE/lock"; mkdir "$STATE/lock"
  fi
  echo $$ >"$STATE/lock/pid"
  trap 'rm -rf "$STATE/lock"' EXIT
}

install() {
  on_main || exit 1
  # The build already installed by hand counts as built, so the first tick
  # doesn't restart the server for nothing.
  if [[ ! -f "$STATE/installed" ]] && cmp -s "$CLONE/src-tauri/target/release/observatory" "$DIR/observatory"; then
    git -C "$CLONE" rev-parse --short HEAD >"$STATE/installed"
  fi
  mkdir -p "$UNITS"
  # The timer runs the clone's copy of this script, so a change to it on main
  # applies from the next tick on.
  cat >"$UNITS/$UPDATER.service" <<UNIT
[Unit]
Description=Rebuild Observatory's phone server from main (scripts/serve-pc.sh)

[Service]
Type=oneshot
Environment=PATH=%h/.cargo/bin:%h/.local/bin:/usr/local/bin:/usr/bin:/bin
Environment=OBSERVATORY_SERVE_DIR=$DIR
Environment=OBSERVATORY_SERVE_PORT=$PORT
Environment=OBSERVATORY_SERVE_UNIT=$UNIT
ExecStart=/bin/bash "$CLONE/scripts/serve-pc.sh" tick
Nice=10
MemoryHigh=6G
MemoryMax=8G
MemorySwapMax=1G
Environment=CARGO_BUILD_JOBS=2
IOSchedulingClass=idle
TimeoutStartSec=120min
UNIT
  cat >"$UNITS/$UPDATER.timer" <<UNIT
[Unit]
Description=Look for a merge to main every 10 minutes (scripts/serve-pc.sh)

[Timer]
OnActiveSec=1min
OnUnitInactiveSec=10min

[Install]
WantedBy=timers.target
UNIT
  systemctl --user daemon-reload
  systemctl --user enable --now "$UPDATER.timer"
  echo "pc's phone server now rebuilds from main after each merge."
  echo "  scripts/serve-pc.sh status   what's installed"
  echo "  scripts/serve-pc.sh stop     stop rebuilding"
}

# The clone is pc's own, but someone may be trying something in it: leave it
# be unless it's on main with nothing changed.
on_main() {
  local branch; branch="$(git -C "$CLONE" symbolic-ref --short -q HEAD || echo "a detached HEAD")"
  if [[ "$branch" != main ]]; then
    log "the clone at $CLONE is on $branch, not main; leaving it alone"
    return 1
  fi
  if [[ -n "$(git -C "$CLONE" status --porcelain --untracked-files=no)" ]]; then
    log "the clone at $CLONE has changes; leaving it alone"
    return 1
  fi
}

# Fetch main and, when it moved past what's installed (or `force`), build it,
# put it in and restart the server. A commit that failed isn't tried again.
update() {
  if ! lock; then
    log "an update is already running"
    if [[ "${1:-}" == force ]]; then log "run now again once it finishes"; return 75; fi
    return 0
  fi
  git -C "$CLONE" fetch -q origin main || { log "couldn't fetch origin"; return 1; }
  local sha; sha="$(git -C "$CLONE" rev-parse --short origin/main)"
  # A `now` that was deferred is still owed its build.
  local force=""
  if [[ "${1:-}" == force || -f "$STATE/forced" ]]; then force=1; fi
  if [[ -z "$force" ]]; then
    [[ "$sha" == "$(cat "$STATE/installed" 2>/dev/null)" ]] && return 0
    [[ "$sha" == "$(cat "$STATE/failed" 2>/dev/null)" ]] && return 0
  fi
  on_main || return 1
  log "building main at $sha (waits up to $QUEUE_WAIT min for a build turn)"
  local result=0
  queued_compile "$sha" >"$BUILD_LOG" 2>&1 || result=$?
  if [[ $result == 75 ]]; then
    defer "$sha"
    if [[ -n "$force" ]]; then echo "$sha" >"$STATE/forced"; fi
    [[ "${1:-}" == force ]] || return 0
    systemctl --user is-active -q "$UPDATER.timer" 2>/dev/null || log "the timer is off, so nothing retries it: run this again later"
    return 75
  fi
  settled
  if [[ $result != 0 ]]; then
    echo "$sha" >"$STATE/failed"
    tail -n 30 "$BUILD_LOG"
    log "couldn't build $sha; the server keeps running $(cat "$STATE/installed" 2>/dev/null || echo "what it had"). Full output: $BUILD_LOG"
    return 1
  fi
  if ! put_in; then
    echo "$sha" >"$STATE/failed"
    log "couldn't copy $sha into $DIR; the server keeps running what it had"
    return 1
  fi
  if ! restart; then
    echo "$sha" >"$STATE/failed"
    log "$UNIT didn't come back on $sha; putting the previous build back"
    if put_back && restart; then
      log "back on $(cat "$STATE/installed" 2>/dev/null || echo "the previous build")"
    else
      log "the previous build didn't come back either: see journalctl --user -u $UNIT"
    fi
    return 1
  fi
  [[ -f "$STATE/installed" ]] && cp "$STATE/installed" "$STATE/installed.prev"
  echo "$sha" >"$STATE/installed"
  rm -f "$STATE/failed"
  log "installed $sha, and $UNIT is up"
}

# Note for `status` that a build didn't get to run: since when (from the first
# of them), then the commit and why.
defer() {
  local since reason after='. `'
  since="$(sed -n 1p "$STATE/deferred" 2>/dev/null || true)"
  # heavy's last line says why, then how to skip the line: leave that out.
  reason="$(tail -n 1 "$BUILD_LOG")"
  reason="${reason#observatory: }"
  reason="${reason%%"$after"*}"
  printf '%s\n' "${since:-$(date '+%Y-%m-%d %H:%M')}" "main at $1: ${reason:-the build queue is busy}" >"$STATE/deferred"
  log "deferred $(sed -n 2p "$STATE/deferred"). The next tick will retry"
}

# Nothing is owed a build any more: it ran, or was called off.
settled() { rm -f "$STATE/deferred" "$STATE/forced"; }

# Build `$1` in the same turn as thread builds, npm included; 75 when it didn't
# get one. Never hold a turn for restart.
queued_compile() {
  # An older `observatory` doesn't know `heavy` and would open the app instead.
  if [[ ! -x "$DIR/observatory" ]] || ! grep -q "observatory heavy" "$DIR/observatory"; then
    first_compile "$1"
    return
  fi
  local script="$0"
  [[ $script == /* ]] || script="$PWD/$script"
  (cd "$CLONE" && OBSERVATORY_SERVE_STEP=$$ "$DIR/observatory" heavy --wait "$QUEUE_WAIT" -- bash "$script" compile "$1")
}

# A first install has no Observatory to ask for a turn, so take the file heavy
# locks for one (load/turns.rs; Linux has one build turn). Whatever the build
# starts holds it too, so it's never free while any of that still runs.
first_compile() {
  local turns="${OBSERVATORY_TURNS_DIR:-$HOME/.config/observatory/turns}"
  local turn="$turns/build.0.turn"
  command -v flock >/dev/null || { echo "a first build needs flock (util-linux) to take its turn"; return 75; }
  mkdir -p "$turns" && : >>"$turn" || { echo "couldn't take a build turn in $turns"; return 75; }
  (
    flock -w "$((10#$QUEUE_WAIT * 60))" 9 || { echo "gave up after $QUEUE_WAIT min, still waiting: another build is running"; exit 75; }
    printf '{"pid":%d,"what":"serve-pc.sh compile","place":"observatory","since":%d000}' $$ "$(date +%s)" >"$turn"
    # Before the first install there is no CLI to check memory for us.
    if [[ "$OSTYPE" == linux* ]]; then
      awk '
        /^MemTotal:/ { total=$2 }
        /^MemAvailable:/ { available=$2 }
        /^SwapTotal:/ { swap=$2 }
        /^SwapFree:/ { free=$2 }
        END {
          floor=total/10
          if (floor < 1572864) floor=1572864
          if (floor > 4194304) floor=4194304
          if (floor > total/4) floor=total/4
          if (swap && free < swap/10) floor*=2
          reserve=total/4 < 6291456 ? total/4 : 6291456
          exit !(total && available >= reserve && available >= floor)
        }' /proc/meminfo || { echo "memory is low or unreadable"; exit 75; }
    fi
    export CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-2}"
    # A thread's `cargo` would wait for the turn this has.
    export OBSERVATORY_HEAVY=build
    compile "$1"
  ) 9<>"$turn"
}

# Every step says if it failed: `set -e` is off inside `if`.
compile() {
  cd "$CLONE" || return 1
  # Someone may have started on something in the clone during the wait.
  on_main || return 75
  git merge -q --ff-only "$1" || return 1
  local low=(nice -n 10)
  command -v ionice >/dev/null && low+=(ionice -c 3)
  # npm ci only when the lockfile changed: otherwise it's the slow part.
  local deps; deps="$(git hash-object package-lock.json)"
  if [[ ! -d node_modules || "$deps" != "$(cat "$STATE/deps" 2>/dev/null)" ]]; then
    "${low[@]}" npm ci --no-audit --no-fund || return 1
    echo "$deps" >"$STATE/deps"
  fi
  # The Rust build embeds the app's frontend (dist/); the server serves dist-web/.
  "${low[@]}" npm run build || return 1
  "${low[@]}" npm run build:web || return 1
  (cd src-tauri && "${low[@]}" cargo build --release --locked) || return 1
}

# Copy the new build in beside the running one, then swap it in by renaming.
# The running binary is busy, so it's never written to, only renamed over.
put_in() {
  mkdir -p "$DIR" &&
    cp "$CLONE/src-tauri/target/release/observatory" "$DIR/observatory.new" &&
    rm -rf "$DIR/web.new" && cp -R "$CLONE/dist-web" "$DIR/web.new" || return 1
  if [[ -e "$DIR/observatory" ]]; then ln -f "$DIR/observatory" "$DIR/observatory.prev" || return 1; fi
  mv -f "$DIR/observatory.new" "$DIR/observatory" || return 1
  if [[ -d "$DIR/web" ]]; then rm -rf "$DIR/web.prev" && mv "$DIR/web" "$DIR/web.prev" || return 1; fi
  mv "$DIR/web.new" "$DIR/web"
}

# The previous build back in place; it stays as .prev too.
put_back() {
  [[ -e "$DIR/observatory.prev" && -d "$DIR/web.prev" ]] || { log "there's no previous build to put back"; return 1; }
  cp -p "$DIR/observatory.prev" "$DIR/observatory.new" &&
    mv -f "$DIR/observatory.new" "$DIR/observatory" &&
    rm -rf "$DIR/web" && cp -R "$DIR/web.prev" "$DIR/web"
}

# Restart the server and wait for it to be up and answering on its port. Any
# HTTP answer counts: without tailscale serve's headers it says 403. A first
# start that fails isn't the end: systemd tries again within the wait.
restart() {
  systemctl --user restart "$UNIT" || log "$UNIT didn't start at once; giving it up to $WAIT s"
  local i code
  for ((i = 0; i < WAIT; i++)); do
    sleep 1
    systemctl --user is-active -q "$UNIT" || continue
    code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 2 "http://127.0.0.1:$PORT/alive" || true)"
    [[ "$code" =~ ^[1-5][0-9][0-9]$ ]] && return 0
  done
  return 1
}

rollback() {
  lock || fail "an update is running; try again when it's done, or stop it first: systemctl --user stop $UPDATER"
  put_back || exit 1
  settled
  restart || fail "$UNIT didn't come back: see journalctl --user -u $UNIT"
  # Skip main as it is now, so the timer doesn't put it straight back.
  git -C "$CLONE" rev-parse --short origin/main >"$STATE/failed"
  if [[ -f "$STATE/installed.prev" ]]; then mv "$STATE/installed.prev" "$STATE/installed"; else rm -f "$STATE/installed"; fi
  log "back on the previous build; main at $(cat "$STATE/failed") is skipped until the next merge"
}

status() {
  echo "Installed: main at $(cat "$STATE/installed" 2>/dev/null || echo "? (put in by hand)")"
  if [[ -f "$STATE/failed" ]]; then echo "Skipped (failed or rolled back): main at $(cat "$STATE/failed")"; fi
  if [[ -f "$STATE/deferred" ]]; then
    echo "Deferred since $(sed -n 1p "$STATE/deferred"), retried on each tick: $(sed -n 2p "$STATE/deferred")"
  fi
  if updating; then echo "Updating now: $(tail -n 1 "$BUILD_LOG" 2>/dev/null || true)"; fi
  echo "Server ($UNIT): $(systemctl --user is-active "$UNIT" 2>/dev/null || true)"
  if systemctl --user is-active -q "$UPDATER.timer" 2>/dev/null; then
    echo "Rebuilding after each merge: on"
  else
    echo "Rebuilding after each merge: off"
  fi
  echo "Log: journalctl --user -u $UPDATER (last build's output: $BUILD_LOG)"
  journalctl --user -u "$UPDATER" -n 5 --no-pager -o cat 2>/dev/null || true
}

# The timer runs this file from the clone, which an update fast-forwards:
# reading it all before running keeps bash from reading the new one half way
# through.
main "$@"
exit
