#!/usr/bin/env bash
# Observatory Dev: main, installed beside the released app on this Mac and
# rebuilt after each merge, so you use what landed without cutting a release.
#
#   scripts/dev-app.sh           build main now, install it, and rebuild after each merge
#   scripts/dev-app.sh now       build main now; if it's open, restart it into the build
#   scripts/dev-app.sh status    what's installed, what's waiting, the end of the log
#   scripts/dev-app.sh stop      stop rebuilding (the app stays installed)
#   scripts/dev-app.sh import    copy the released app's prefs, phones and window state into Dev's
#   scripts/dev-app.sh live      run Observatory Dev on the newest work: main and the open PRs
#   scripts/dev-app.sh live here run it on this checkout instead, with your edits as you make them
#   scripts/dev-app.sh live stop stop the live one
#   scripts/dev-app.sh live-app  put "Observatory Live" in /Applications, which runs `live`
#
# Live: `npm run tauri dev` in the background, on the `live` branch: main and
# every open PR that's ready (scripts/live-branch.mjs puts it together on pc),
# so nothing waits for its review. It runs in a worktree of its own
# (live-src, under ~/Library/Application Support/Observatory Dev), so your
# checkout stays on main. Run again (or open Observatory Live) while it runs,
# it fetches, and the app reloads. With no live branch, or one that has
# stopped following main, it's main. `live here` runs this checkout instead,
# pulling main into it first when it's on main with no changes of yours. A
# change to the interface shows in a second, a change to the Rust restarts the app, and
# it has devtools (right-click, Inspect). It's a debug build, so it keeps
# Observatory Dev's prefs, moments and phones (app_dirs.rs) and leaves the
# phone's server to the installed apps. Its window state (WebKit's storage
# for http://localhost:1440, under ~/Library/WebKit/observatory) is its own:
# the open thread, layouts and the shelf start empty there.
# Start it from your own Terminal, not over ssh: an app started over ssh
# can't use your login Keychain, where its key to another machine is kept.
# It reaches another machine (pc) only once paired with it, in Settings ›
# Machines, since its page isn't the installed app's tauri://localhost.
# Agents drive it with OBSERVATORY_CONTROL="$HOME/Library/Application
# Support/Observatory Dev/live-control.sock" scripts/drive ….
# What's checked out is what runs: an edit that breaks it shows the error
# screen until it's fixed. Its log: ~/Library/Logs/Observatory Dev live.log.
#
# It's an app of its own: its own name, bundle id and a warm-tinted icon
# (tauri.dev.conf.json), built with the `dev-channel` feature, so it keeps to
# the dev side of app_dirs::DEV: its own prefs, moments, hooks and guard
# folder. It never updates itself from releases. It talks to your real daemon.
#
# The phone's server: Observatory Dev takes it over when it starts, as the
# released app does, and the released app then leaves it to Dev
# (phone_serve/mod.rs). While it runs Dev's binary, each build that goes in
# restarts it, so the phone gets the new build too.
#
# `import` copies what the released app keeps into Observatory Dev's places,
# with both apps quit: app_dirs (prefs, moments, paired phones) from
# ~/Library/Application Support/dev.bazil.observatory into its dev/ folder,
# and ~/Library/Caches' the same way; the guard's files in ~/.config/observatory
# into its dev/ folder; and the webview's storage (most of the window's state),
# ~/Library/WebKit/dev.bazil.observatory, to Dev's bundle id. What Dev had
# there is moved aside to ~/Library/Application Support/Observatory Dev/
# import-backup/<time> first, never deleted; the released app's files are
# only read.
#
# It builds in a worktree of this clone (under ~/Library/Application Support/
# Observatory Dev), never in your checkout. A LaunchAgent looks at origin/main
# every 10 minutes and, on AC power, rebuilds at low priority when it moved.
# A build waits while the app is open, with a notification, and goes in when
# you quit it.
#
# OBSERVATORY_DEV_BRANCH=<branch> follows another branch instead of main,
# say to try a change before it merges; the LaunchAgent keeps to it.
set -euo pipefail

main() {
  [[ "$(uname)" == Darwin ]] || fail "Observatory Dev is a Mac app; run this on the Mac."
  STATE="$HOME/Library/Application Support/Observatory Dev"
  SRC="$STATE/src"
  STAGED="$STATE/staged/Observatory Dev.app"
  APP="/Applications/Observatory Dev.app"
  LOG="$HOME/Library/Logs/Observatory Dev.log"
  BRANCH="${OBSERVATORY_DEV_BRANCH:-main}"
  ID=dev.bazil.observatory
  LABEL=$ID.devbuild
  SERVE_LABEL=$ID.serve
  PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
  mkdir -p "$STATE" "$(dirname "$LOG")"

  case "${1:-install}" in
    install) install ;;
    now)
      build_main force || fail "no build: see $LOG"
      swap_in restart
      ;;
    tick) tick ;;
    status) status ;;
    import) import_state ;;
    stop)
      stop_rebuilding
      echo "Stopped rebuilding. $APP stays; delete it to remove it."
      ;;
    live)
      case "${2:-start}" in
        start) live_start ;;
        here) live_start here ;;
        stop) live_stop ;;
        *) fail "unknown: live $2 (live, live here, or live stop)" ;;
      esac
      ;;
    live-app) live_app ;;
    -h | --help) sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//' ;;
    *) fail "unknown command: $1 (try -h)" ;;
  esac
}

fail() { echo "dev-app: $*" >&2; exit 1; }
stop_rebuilding() {
  launchctl bootout "gui/$(id -u)" "$PLIST" 2>/dev/null || true
  rm -f "$PLIST"
}
log() {
  echo "$(date '+%F %T') $*" >>"$LOG"
  if [[ -t 2 ]]; then echo "$*" >&2; fi
}
# An app's own processes: its binary with no arguments (or Finder's -psn_),
# not `observatory serve` or a hook run from the same binary.
app_pids() {
  ps -axo pid=,command= | awk -v p="/$1.app/Contents/MacOS/" '{
    i = index($0, p); if (!i) next
    n = split(substr($0, i + length(p)), w, " ")
    if (n == 1 || (n == 2 && w[2] ~ /^-psn_/)) print $1
  }'
}
running() { [[ -n "$(app_pids "Observatory Dev")" ]]; }
# The phone's server, when its LaunchAgent runs Observatory Dev's binary:
# restarted, so it runs the build just put in, or reads the prefs just imported.
restart_serve() {
  local plist="$HOME/Library/LaunchAgents/$SERVE_LABEL.plist"
  [[ -f "$plist" ]] && grep -qF "$APP/Contents/MacOS/" "$plist" || return 0
  if launchctl kickstart -k "gui/$(id -u)/$SERVE_LABEL" >/dev/null 2>&1; then
    log "restarted the phone's server on Observatory Dev"
  else
    log "couldn't restart the phone's server ($SERVE_LABEL)"
  fi
}
notify() { osascript -e "display notification \"$1\" with title \"Observatory Dev\"" >/dev/null 2>&1 || true; }
on_ac() { pmset -g batt | grep -q "AC Power"; }

# One build at a time, whether the LaunchAgent or you started it.
lock() {
  if ! mkdir "$STATE/lock" 2>/dev/null; then
    # A lock left by a build that died (a restart mid-build) doesn't count.
    local pid; pid="$(cat "$STATE/lock/pid" 2>/dev/null || true)"
    if [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null; then return 1; fi
    rm -rf "$STATE/lock"; mkdir "$STATE/lock"
  fi
  echo $$ >"$STATE/lock/pid"
  trap 'rm -rf "$STATE/lock"' EXIT
}

install() {
  local clone; clone="$(cd "$(dirname "$0")/.." && pwd)"
  if [[ ! -e "$SRC/.git" ]]; then
    git -C "$clone" fetch -q origin "$BRANCH"
    git -C "$clone" worktree add -q --detach "$SRC" "origin/$BRANCH"
    log "build worktree at $SRC, from $clone"
  fi
  build_main force || fail "the first build didn't work: see $LOG"
  swap_in
  # The LaunchAgent runs the worktree's copy of this script, so a change to
  # it on main applies from the next build on.
  cat >"$PLIST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array><string>/bin/bash</string><string>$SRC/scripts/dev-app.sh</string><string>tick</string></array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>$PATH</string>
    <key>OBSERVATORY_DEV_BRANCH</key><string>$BRANCH</string>
  </dict>
  <key>StartInterval</key><integer>600</integer>
  <key>ProcessType</key><string>Background</string>
  <key>LowPriorityIO</key><true/>
  <key>Nice</key><integer>10</integer>
  <key>StandardOutPath</key><string>$LOG</string>
  <key>StandardErrorPath</key><string>$LOG</string>
</dict>
</plist>
PLIST
  launchctl bootout "gui/$(id -u)" "$PLIST" 2>/dev/null || true
  launchctl bootstrap "gui/$(id -u)" "$PLIST"
  echo "Observatory Dev is in /Applications, and rebuilds from main after each merge."
  echo "  scripts/dev-app.sh status   what's installed"
  echo "  scripts/dev-app.sh stop     stop rebuilding"
}

# The LaunchAgent's turn: put a waiting build in once the app is closed, then
# build main if it moved.
tick() {
  if [[ -d "$STAGED" ]] && ! running; then swap_in; fi
  on_ac || return 0
  build_main || return 0
  swap_in
}

# Build origin/main into $STAGED, unless it's built already, or failed to
# (`force` builds anyway). Status 1 when there's nothing new or it failed.
build_main() {
  [[ -e "$SRC/.git" ]] || fail "not set up yet: run scripts/dev-app.sh"
  lock || { log "a build is already running"; return 1; }
  git -C "$SRC" fetch -q origin "$BRANCH"
  local sha; sha="$(git -C "$SRC" rev-parse --short "origin/$BRANCH")"
  if [[ "${1:-}" != force ]]; then
    [[ "$sha" == "$(cat "$STATE/built" 2>/dev/null)" ]] && return 1
    [[ "$sha" == "$(cat "$STATE/failed" 2>/dev/null)" ]] && return 1
  fi
  log "building $BRANCH at $sha"
  if ! compile "$sha" >>"$LOG" 2>&1; then
    echo "$sha" >"$STATE/failed"
    log "couldn't build $sha; the output is above in $LOG"
    notify "Couldn't build main at $sha. The log is in ~/Library/Logs."
    return 1
  fi
  rm -rf "$STATE/staged" && mkdir -p "$STATE/staged"
  ditto "$SRC/src-tauri/target/release/bundle/macos/Observatory Dev.app" "$STAGED"
  echo "$sha" >"$STATE/built"
  rm -f "$STATE/failed"
  log "built $sha"
}

# The tinted icon, in the checkout here: the app's own, at sunset. Drawn once
# at 1024 and scaled down from that, as the app's own is: the paper grain drawn
# again at 16 px is grey specks. The tinted source goes in last, so it's there
# only once the icons are.
dev_icon() {
  local dir=src-tauri/icons/dev
  mkdir -p "$dir"
  sed -e 's/#78b0ec/#ff9857/g; s/#1c1c20/#301e19/g' \
    src-tauri/icons/app-icon.svg >"$dir/drawing.svg" || return 1
  npx tauri icon "$dir/drawing.svg" -p 1024 -o "$dir" >/dev/null 2>&1 || return 1
  npx tauri icon "$dir/1024x1024.png" -o "$dir" >/dev/null 2>&1 || return 1
  mv "$dir/drawing.svg" "$dir/app-icon.svg"
}

# The same, only when there's none, or the artwork or the tint here is newer
# than the one drawn: a pull brought it.
fresh_dev_icon() {
  local f
  for f in src-tauri/icons/app-icon.svg scripts/dev-app.sh; do
    [[ ! "$f" -nt src-tauri/icons/dev/app-icon.svg ]] || { dev_icon; return; }
  done
}

# Every step says if it failed: `set -e` is off inside `if`.
compile() {
  local sha="$1"
  cd "$SRC" || return 1
  git checkout -q --detach "origin/$BRANCH" || return 1
  # npm ci only when the lockfile changed: otherwise it's the slow part.
  local deps; deps="$(shasum package-lock.json | cut -d' ' -f1)"
  if [[ ! -d node_modules || "$deps" != "$(cat "$STATE/deps" 2>/dev/null)" ]]; then
    npm ci --no-audit --no-fund || return 1
    echo "$deps" >"$STATE/deps"
  fi
  dev_icon || return 1
  # Full optimization (LTO, one codegen unit) is for releases; without it
  # this builds in a fraction of the time. Never notarized: it only runs here.
  local vars=(-u APPLE_ID -u APPLE_PASSWORD -u APPLE_TEAM_ID -u APPLE_API_KEY -u APPLE_API_ISSUER
    VITE_OBSERVATORY_CHANNEL=dev "VITE_OBSERVATORY_COMMIT=$sha"
    CARGO_PROFILE_RELEASE_LTO=false CARGO_PROFILE_RELEASE_CODEGEN_UNITS=16)
  # Signed with your Developer ID when there is one, so macOS keeps the
  # permissions you gave it from one build to the next; ad hoc otherwise.
  local identity; identity="$(security find-identity -v -p codesigning \
    | sed -n 's/.*"\(Developer ID Application: .*\)"/\1/p' | head -1)"
  [[ -n "$identity" ]] && vars+=("APPLE_SIGNING_IDENTITY=$identity")
  # The web page goes in as a release's does (Resources/dist-web), for the
  # phone's server when Dev runs it.
  env "${vars[@]}" nice -n 10 npx tauri build --ci --bundles app --features dev-channel \
    --config src-tauri/tauri.dev.conf.json \
    --config '{"build":{"beforeBuildCommand":"npm run build && npm run build:web"},"bundle":{"resources":{"../dist-web/":"dist-web/"}}}'
}

# Put the staged build in /Applications. While the app is open it waits, and
# says so, unless asked to restart it.
swap_in() {
  [[ -d "$STAGED" ]] || return 0
  local sha; sha="$(cat "$STATE/built")"
  if running; then
    if [[ "${1:-}" != restart ]]; then
      # Once per build, not every 10 minutes.
      if [[ "$sha" != "$(cat "$STATE/notified" 2>/dev/null)" ]]; then
        notify "main at $sha is ready. Quit Observatory Dev to switch to it."
        echo "$sha" >"$STATE/notified"
      fi
      return 0
    fi
    osascript -e 'tell application id "dev.bazil.observatory.devbuild" to quit' >/dev/null 2>&1 || true
    for _ in 1 2 3 4 5 6 7 8 9 10; do running || break; sleep 0.5; done
    if running; then app_pids "Observatory Dev" | xargs kill 2>/dev/null || true; fi
    sleep 0.5
  fi
  rm -rf "$APP"
  mv "$STAGED" "$APP"
  echo "$sha" >"$STATE/installed"
  log "installed $sha"
  restart_serve
  [[ "${1:-}" == restart ]] && open "$APP"
  return 0
}

# What the released app keeps, copied to where Observatory Dev keeps it.
import_state() {
  [[ -z "$(app_pids Observatory)" ]] || fail "Observatory is open. Quit it first, so its files hold still."
  running && fail "Observatory Dev is open. Quit it first, or it writes over what's copied."
  local backup; backup="$STATE/import-backup/$(date +%Y%m%d-%H%M%S)"
  local support="$HOME/Library/Application Support/$ID" caches="$HOME/Library/Caches/$ID"
  echo "Copying the released app's state into Observatory Dev's:"
  # app_dirs: on a Mac its config and data folders are both Application
  # Support. Its cache holds only files; the webview's cache folders there
  # stay behind.
  copy_in all "$support" "$support/dev" "$backup/Application Support"
  copy_in files "$caches" "$caches/dev" "$backup/Caches"
  # The guard's files. bin/ and the socket are made anew; leads/ is shared.
  copy_in files "$HOME/.config/observatory" "$HOME/.config/observatory/dev" "$backup/guard"
  # The webview's storage: both apps' pages are tauri://localhost, so the
  # same origin's localStorage (salt and all) is Dev's as it is.
  copy_in all "$HOME/Library/WebKit/$ID" "$HOME/Library/WebKit/$LABEL" "$backup/WebKit"
  # Run free's launcher and its settings name the released app's binary and
  # folder: made Dev's here, as Dev rewrites them at its first sync anyway.
  local f
  for f in "$support/dev/run-free-claude" "$support/dev/run-free-settings.json"; do
    [[ -f "$f" ]] || continue
    FROM="$support/" TO="$support/dev/" BIN="$APP/Contents/MacOS/" perl -pi -e '
      s{\Q$ENV{FROM}\E(?!dev/)}{$ENV{TO}}g;
      s{[^\x27"\s]*/Observatory\.app/Contents/MacOS/}{$ENV{BIN}}g' "$f"
  done
  if [[ -d "$backup" ]]; then echo "What Observatory Dev had there is in $backup."; fi
  restart_serve
  echo "Open Observatory Dev: it starts where the released app left off."
}

# copy_in all|files <from> <to> <backup>: what's in <from> (only its files,
# or folders too), less <to> when it's inside it, into <to>, once whatever
# <to> held is moved to <backup>.
copy_in() {
  local what="$1" from="$2" to="$3" backup="$4"
  if [[ ! -d "$from" ]]; then
    echo "  nothing at $from"
    return 0
  fi
  if [[ -e "$to" ]]; then
    mkdir -p "$(dirname "$backup")"
    mv "$to" "$backup"
  fi
  mkdir -p "$to"
  local item names=()
  for item in "$from"/* "$from"/.[!.]*; do
    [[ -e "$item" && "$item" != "$to" ]] || continue
    if [[ -f "$item" && ! -L "$item" ]] || [[ "$what" == all && -d "$item" ]]; then
      if cp -pR "$item" "$to/"; then names+=("$(basename "$item")"); else echo "  couldn't copy $item" >&2; fi
    fi
  done
  echo "  $from -> $to: ${#names[@]} copied"
  if ((${#names[@]})); then printf "    %s\n" "${names[@]}"; fi
}

# ---- live ----

LIVE_PORT=1440
live_pid() {
  local pid; pid="$(cat "$STATE/live.pid" 2>/dev/null || true)"
  if [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null; then echo "$pid"; fi
}

# Main into this checkout, when it's on main with no changes of yours: how
# live gets what merged. Says what it did in one line.
live_pull() {
  local branch; branch="$(git symbolic-ref --short -q HEAD || true)"
  if [[ "$branch" != main ]]; then
    echo "Didn't pull main: the checkout is on ${branch:-a detached commit}."
    return
  fi
  if [[ -n "$(git status --porcelain --untracked-files=no)" ]]; then
    echo "Didn't pull main: the checkout has changes of yours."
    return
  fi
  local was now; was="$(git rev-parse --short HEAD)"
  if ! git pull -q --ff-only >/dev/null 2>&1; then
    echo "Didn't pull main: git pull failed (offline, or main went another way)."
    return
  fi
  now="$(git rev-parse --short HEAD)"
  if [[ "$was" == "$now" ]]; then echo "Main is up to date ($now)."; else echo "Pulled main: $was to $now."; fi
}

# What's installed, brought level with the lockfile when the lockfile is the
# newer of the two: whoever moved the checkout (this pull, a pull by hand, a
# branch switch), new dependencies need installing, under an app that isn't
# using them. npm writes node_modules/.package-lock.json at each install.
# The live worktree, brought to origin/live, and left the current folder. The
# lines it says go in Observatory Live's notification.
live_src() {
  local clone="$1" dir="$STATE/live-src" to=origin/live was now
  git -C "$clone" fetch -q --prune origin >/dev/null 2>&1 || echo "Didn't pull: offline, or GitHub can't be reached."
  # main moved half an hour ago and live hasn't: nothing is putting it together.
  if ! git -C "$clone" rev-parse -q --verify origin/live >/dev/null ||
    { ! git -C "$clone" merge-base --is-ancestor origin/main origin/live &&
      (($(date +%s) - $(git -C "$clone" log -1 --format=%ct origin/main) > 1800)); }; then
    to=origin/main
  fi
  if [[ ! -e "$dir/.git" ]]; then
    git -C "$clone" worktree prune
    git -C "$clone" worktree add -q --detach "$dir" "$to" || fail "couldn't make the live worktree at $dir"
  fi
  cd "$dir"
  if [[ -n "$(git status --porcelain --untracked-files=no)" ]]; then
    echo "Didn't pull: $dir has changes."
    return
  fi
  was="$(git rev-parse HEAD)"
  git checkout -q --detach "$to" || fail "couldn't check out $to in $dir"
  now="$(git rev-parse HEAD)"
  if [[ "$to" == origin/main ]]; then
    echo "Pulled main only ($(git rev-parse --short HEAD)): the live branch isn't being kept up."
  else
    local left; left="$(git log -1 --format=%b | grep -m1 '^Left out: ' || true)"
    echo "Pulled $(git log -1 --format=%s)$([[ "$was" != "$now" ]] || echo " (no change)").${left:+ $left.}"
  fi
}

live_deps() {
  [[ ! -d node_modules || package-lock.json -nt node_modules/.package-lock.json ]] || return 0
  [[ -z "$(live_pid)" ]] || live_stop >/dev/null
  npm ci --no-audit --no-fund >/dev/null || fail "npm ci failed"
}

live_start() {
  local clone from; clone="$(cd "$(dirname "$0")/.." && pwd)"
  [[ "$clone" != "$SRC" ]] || fail "run live from your own checkout, not the build worktree"
  # Opening it is how you update it: running, it reloads what the pull brought.
  if [[ "${1:-}" == here ]]; then
    cd "$clone"
    live_pull
  else
    live_src "$clone"
    # The build your checkout has already, not another ten gigabytes.
    export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$clone/src-tauri/target}"
  fi
  from="$PWD"
  # Running from the other place (unsaid: from before there were two): over to this one.
  if [[ -n "$(live_pid)" && "$(cat "$STATE/live.from" 2>/dev/null || echo "$clone")" != "$from" ]]; then live_stop; fi
  live_deps
  if [[ -n "$(live_pid)" ]]; then
    echo "Live already: pid $(live_pid). scripts/dev-app.sh live stop to stop it."
    return
  fi
  if launchctl print "gui/$(id -u)/$LABEL" >/dev/null 2>&1; then
    stop_rebuilding
    echo "Stopped the rebuilds after each merge: live takes their place."
  fi
  local live_log="$HOME/Library/Logs/Observatory Dev live.log"
  fresh_dev_icon || fail "couldn't make the Dev icon"
  local config="{\"build\":{\"devUrl\":\"http://localhost:$LIVE_PORT\"}}"
  # Its control socket (control.rs), so an agent can drive it: scripts/drive
  # with OBSERVATORY_CONTROL set to this.
  export OBSERVATORY_CONTROL="${OBSERVATORY_CONTROL:-$STATE/live-control.sock}"
  OBSERVATORY_DEV_PORT=$LIVE_PORT nohup npm run tauri dev -- \
    --config src-tauri/tauri.dev.conf.json --config "$config" </dev/null >"$live_log" 2>&1 &
  echo $! >"$STATE/live.pid"
  echo "$from" >"$STATE/live.from"
  echo "Observatory Dev is starting live from $from (the first build takes a few minutes)."
  echo "  log: $live_log"
  echo "  scripts/dev-app.sh live stop   to stop it"
  echo "  control socket: $OBSERVATORY_CONTROL"
}

# "Observatory Live" in /Applications: opening it runs `live` from this
# checkout, as Terminal would, and says in a notification what the pull did.
# The first time, macOS asks to let it into Documents, where the checkout is.
live_app() {
  local clone; clone="$(cd "$(dirname "$0")/.." && pwd)"
  [[ "$clone" != "$SRC" ]] || fail "make it from your own checkout, not the build worktree"
  local app="/Applications/Observatory Live.app" tmp
  tmp="$(mktemp -d)"
  local q="${clone//\"/\\\"}"
  cat >"$tmp/live.applescript" <<APPLESCRIPT
set out to do shell script "cd \"$q\" && /bin/zsh -lc 'scripts/dev-app.sh live' 2>&1"
set said to ""
repeat with l in paragraphs of out
  if l starts with "Pulled" or l starts with "Didn't pull" or l starts with "Main is" then set said to l as text
end repeat
if out contains "Live already" then set said to said & " It was running: it reloads by itself."
if said is not "" then display notification said with title "Observatory Live"
APPLESCRIPT
  osacompile -o "$tmp/Observatory Live.app" "$tmp/live.applescript" || fail "couldn't make the app"
  rm -rf "$app"
  mv "$tmp/Observatory Live.app" "$app"
  (cd "$clone" && fresh_dev_icon) &&
    cp "$clone/src-tauri/icons/dev/icon.icns" "$app/Contents/Resources/applet.icns"
  # The applet's own icon (Assets.car) would win over that one.
  rm -f "$app/Contents/Resources/Assets.car"
  plutil -remove CFBundleIconName "$app/Contents/Info.plist" 2>/dev/null || true
  codesign --force -s - "$app" 2>/dev/null || true
  touch "$app"
  rm -rf "$tmp"
  echo "Observatory Live is in /Applications: it runs scripts/dev-app.sh live from $clone."
}

# npm starts tauri, which starts vite and the app: all of them, deepest first.
killtree() {
  local child
  for child in $(pgrep -P "$1"); do killtree "$child"; done
  kill "$1" 2>/dev/null || true
}

live_stop() {
  local pid; pid="$(live_pid)"
  if [[ -n "$pid" ]]; then
    killtree "$pid"
    echo "Stopped live Observatory Dev."
  else
    echo "Live Observatory Dev isn't running."
  fi
  rm -f "$STATE/live.pid"
}

status() {
  if [[ -d "$APP" ]]; then
    echo "Installed: main at $(cat "$STATE/installed" 2>/dev/null || echo "?")"
  else
    echo "Not installed."
  fi
  if [[ -d "$STAGED" ]]; then echo "Waiting to go in: main at $(cat "$STATE/built") (quit Observatory Dev)"; fi
  if [[ -f "$STATE/failed" ]]; then echo "Last failed build: main at $(cat "$STATE/failed")"; fi
  if launchctl print "gui/$(id -u)/$LABEL" >/dev/null 2>&1; then
    echo "Rebuilding after each merge: on"
  else
    echo "Rebuilding after each merge: off"
  fi
  if [[ -n "$(live_pid)" ]]; then echo "Live: running (pid $(live_pid))"; else echo "Live: off"; fi
  echo "Log: $LOG"
  tail -n 5 "$LOG" 2>/dev/null || true
}

# The LaunchAgent runs this file from the build worktree, which a build checks
# out anew: reading it all before running keeps bash from reading the new one
# half way through.
main "$@"
exit
