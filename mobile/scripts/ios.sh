#!/usr/bin/env bash
# Build Observatory for iPhone on this Mac and install it on a phone over
# USB or Wi-Fi: Xcode does the signing, no cloud build. See README.md.
#
#   scripts/ios.sh            pick the phone from the list and install a debug build
#   scripts/ios.sh --release  a release build (no Metro needed once installed)
#   scripts/ios.sh --clean    regenerate ios/ from app.json first
#   scripts/ios.sh --open     regenerate if needed, then open the workspace in Xcode
#                             (Product › Archive from there for TestFlight)
set -euo pipefail
cd "$(dirname "$0")/.."

[[ "$(uname)" == Darwin ]] || { echo "This builds with Xcode, so it runs on a Mac." >&2; exit 1; }
command -v xcodebuild >/dev/null || { echo "Install Xcode (and open it once to finish setup)." >&2; exit 1; }

release=0 clean=0 open=0
for a in "$@"; do
  case "$a" in
    --release) release=1 ;;
    --clean) clean=1 ;;
    --open) open=1 ;;
    -h|--help) sed -n '2,10p' "$0"; exit 0 ;;
    *) echo "Unknown option $a" >&2; exit 2 ;;
  esac
done

[[ -d node_modules ]] || npm ci

# ios/ is generated from app.json (Continuous Native Generation) and not
# committed: make it when it's missing, or afresh with --clean.
if [[ $clean == 1 ]]; then
  npx expo prebuild -p ios --clean
elif [[ ! -d ios ]]; then
  npx expo prebuild -p ios
fi

if [[ $open == 1 ]]; then
  open ios/*.xcworkspace
  exit 0
fi

args=(--device)
[[ $release == 1 ]] && args+=(--configuration Release)
npx expo run:ios "${args[@]}"
