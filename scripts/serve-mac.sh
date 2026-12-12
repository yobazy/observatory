#!/usr/bin/env bash
# Serve this Mac's Observatory to your phone, as pc does (docs/SERVE.md, "The Mac too"):
# build the server and the web app from this clone, install them where a branch
# switch won't touch them, run them as a LaunchAgent, put them behind
# `tailscale serve`, and print a pairing code for the iPhone app.
#
#   scripts/serve-mac.sh             build, install, start, then print a pairing code
#   scripts/serve-mac.sh --no-build  install what's already built
#   scripts/serve-mac.sh --stop      stop it and take it off the tailnet
#
# OBSERVATORY_UPDATES_DIR=DIR also serves the iPhone app's updates from DIR
# (--updates; mobile/scripts/publish-update.sh writes them). pc usually does that.
#
# Tailnet only: never Funnel. The Mac's threads are there only while it's awake.
#
# The usual way now is the Mac app's Settings › Machines › This Mac › "Let my
# phone connect" (S74), which runs the same LaunchAgent from the app itself and
# shows a QR code to pair with. This script stays for a build from a clone; the
# switch adopts what it installs.
set -euo pipefail
cd "$(dirname "$0")/.."

[[ "$(uname)" == Darwin ]] || { echo "This sets up the Mac; pc uses a systemd service (docs/SERVE.md)." >&2; exit 1; }

PORT="${OBSERVATORY_SERVE_PORT:-7420}"
HTTPS_PORT="${OBSERVATORY_HTTPS_PORT:-7443}"
source "$(dirname "$0")/lib/tailnet.sh"
PC_DNS="$(tailnet_dns pc)"
PC_URL="${OBSERVATORY_PC_URL:-${PC_DNS:+https://$PC_DNS:7443}}"
WHISPER="${OBSERVATORY_WHISPER_URL:-${PC_DNS:+https://$PC_DNS:9000}}"
[[ -n "$PC_URL" ]] || { echo "pc isn't on this tailnet: set OBSERVATORY_PC_URL and OBSERVATORY_WHISPER_URL." >&2; exit 1; }
UPDATES="${OBSERVATORY_UPDATES_DIR:-}"
HOME_DIR="$HOME/Library/Application Support/Observatory/serve"
LABEL=dev.bazil.observatory.serve
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"

if [[ "${1:-}" == --stop ]]; then
  launchctl bootout "gui/$(id -u)" "$PLIST" 2>/dev/null || true
  ts serve --https="$HTTPS_PORT" off 2>/dev/null || true
  echo "Stopped, and off the tailnet."
  exit 0
fi

if [[ "${1:-}" != --no-build ]]; then
  npm ci
  npm run build
  npm run build:web
  (cd src-tauri && cargo build --release --locked)
fi

status="$(ts status --json)"
owner="$(python3 -c 'import json,sys; s=json.load(sys.stdin); print(s["User"][str(s["Self"]["UserID"])]["LoginName"])' <<<"$status")"
dns="$(python3 -c 'import json,sys; print(json.load(sys.stdin)["Self"]["DNSName"].rstrip("."))' <<<"$status")"

mkdir -p "$HOME_DIR" "$(dirname "$PLIST")"
cp src-tauri/target/release/observatory "$HOME_DIR/observatory"
rm -rf "$HOME_DIR/web" && cp -R dist-web "$HOME_DIR/web"

updates_args=""
if [[ -n "$UPDATES" ]]; then
  mkdir -p "$UPDATES"
  UPDATES="$(cd "$UPDATES" && pwd)"
  updates_args="<string>--updates</string><string>$UPDATES</string>"
fi

cat >"$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array>
    <string>$HOME_DIR/observatory</string><string>serve</string>
    <string>--port</string><string>$PORT</string>
    <string>--web</string><string>$HOME_DIR/web</string>
    <string>--owner</string><string>$owner</string>
    <string>--name</string><string>mac</string>
    <string>--peer</string><string>pc=$PC_URL</string>
    <string>--whisper</string><string>$WHISPER</string>
    $updates_args
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardErrorPath</key><string>$HOME/Library/Logs/observatory-serve.log</string>
  <key>StandardOutPath</key><string>$HOME/Library/Logs/observatory-serve.log</string>
</dict></plist>
EOF

launchctl bootout "gui/$(id -u)" "$PLIST" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
ts serve --bg --https="$HTTPS_PORT" "http://127.0.0.1:$PORT"

for _ in 1 2 3 4 5 6 7 8 9 10; do
  curl -s -o /dev/null "http://127.0.0.1:$PORT/hello" && break
  sleep 1
done

echo
echo "Serving https://$dns:$HTTPS_PORT (tailnet only). Log: ~/Library/Logs/observatory-serve.log"
echo
"$HOME_DIR/observatory" pair --host "$dns:$HTTPS_PORT" --port "$PORT"
