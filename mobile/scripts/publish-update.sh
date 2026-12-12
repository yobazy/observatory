#!/usr/bin/env bash
# Publish the phone app's JavaScript and assets as an update (S72), for
# `observatory serve --updates DIR` to hand to the iPhone app over the tailnet.
# Runs on pc (Linux is fine: no Xcode, no Expo account). See README.md.
#
#   scripts/publish-update.sh DIR          DIR, or OBSERVATORY_UPDATES_DIR
#   scripts/publish-update.sh --keep N DIR keep the newest N per runtime version (default 5)
#
# It exports the iOS bundle, works out the runtime version as the Mac's Xcode
# build did (a fingerprint of the native side, fingerprint.config.js), and moves
# it into DIR/<runtime version>/<time>-<id>/ with an update.json. A phone whose
# build has another runtime version (built before a native change) gets
# nothing until it's installed from Xcode again.
set -euo pipefail
cd "$(dirname "$0")/.."

dir="${OBSERVATORY_UPDATES_DIR:-}" keep=5
while (($#)); do
  case "$1" in
    --keep) keep="${2:-}"; shift 2 || { echo "--keep needs a number" >&2; exit 2; } ;;
    -h|--help) sed -n '2,13p' "$0"; exit 0 ;;
    -*) echo "Unknown option $1" >&2; exit 2 ;;
    *) dir="$1"; shift ;;
  esac
done
[[ -n "$dir" ]] || { echo "Where to? scripts/publish-update.sh DIR (or OBSERVATORY_UPDATES_DIR): the folder observatory serve --updates reads." >&2; exit 2; }
[[ "$keep" =~ ^[1-9][0-9]*$ ]] || { echo "--keep takes a whole number from 1" >&2; exit 2; }

[[ -d node_modules ]] || npm ci
mkdir -p "$dir"
dir="$(cd "$dir" && pwd)"

runtime="$(npx expo-updates runtimeversion:resolve --platform ios 2>/dev/null | tail -1 \
  | node -e 'let s="";process.stdin.on("data",(d)=>(s+=d)).on("end",()=>{try{process.stdout.write(JSON.parse(s).runtimeVersion||"")}catch{}})')"
[[ "$runtime" =~ ^[A-Za-z0-9._-]+$ ]] || { echo "Couldn't work out the runtime version (npx expo-updates runtimeversion:resolve --platform ios)." >&2; exit 1; }

# Built beside its final place, then moved in whole, so the server never sees half an update.
stage="$(mktemp -d "$dir/.publishing-XXXXXX")"
trap 'rm -rf "$stage"' EXIT
npx expo export -p ios --output-dir "$stage/export"
npx expo config --type public --json >"$stage/config.json"
id="$(node scripts/update-manifest.mjs "$stage/export" "$runtime" "$stage/config.json")"
name="$(date -u +%Y%m%dT%H%M%SZ)-${id:0:8}"
mkdir -p "$dir/$runtime"
mv "$stage/export" "$dir/$runtime/$name"

# The newest few stay; a phone still downloading an older one tries again later.
find "$dir/$runtime" -mindepth 1 -maxdepth 1 -type d -name '[0-9]*T*Z-*' | sort \
  | awk -v keep="$keep" '{ all[NR] = $0 } END { for (i = 1; i <= NR - keep; i++) print all[i] }' \
  | while IFS= read -r old; do rm -rf "$old"; done

echo
echo "Published update $id"
echo "  runtime version $runtime"
echo "  in $dir/$runtime/$name"
