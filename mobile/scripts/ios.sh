#!/usr/bin/env bash
# Build Observatory for iPhone on this Mac and install it on a phone over
# USB or Wi-Fi: Xcode does the signing, no cloud build. See README.md.
#
#   scripts/ios.sh            pick the phone and install a release build: it carries its
#                             JavaScript, so it runs without the Mac
#   scripts/ios.sh --debug    a debug build that loads its JavaScript from Metro on this Mac
#   scripts/ios.sh --clean    regenerate ios/ from app.json first
#   scripts/ios.sh --open     regenerate if needed, then open the workspace in Xcode
#                             (Product › Archive from there for TestFlight)
#   scripts/ios.sh --no-push  leave Apple notifications out (a free Personal Team
#                             can't have them)
#
# A release build updates itself from `observatory serve --updates` at
# OBSERVATORY_UPDATES_URL; unset, that's pc's address found on the tailnet
# (OBSERVATORY_UPDATES_HOST names another machine), and set to "" it never
# looks (README.md, "Updates over the air").
#
# It signs with APPLE_TEAM_ID, or else the team of the Developer ID certificate
# in your keychain (the one scripts/release.sh uses). Xcode needs your Apple ID
# under Xcode › Settings › Accounts.
set -euo pipefail
cd "$(dirname "$0")/.."

[[ "$(uname)" == Darwin ]] || { echo "This builds with Xcode, so it runs on a Mac." >&2; exit 1; }
command -v xcodebuild >/dev/null || { echo "Install Xcode (and open it once to finish setup)." >&2; exit 1; }

release=1 clean=0 open=0 nopush=0
for a in "$@"; do
  case "$a" in
    --release) release=1 ;;
    --debug) release=0 ;;
    --clean) clean=1 ;;
    --open) open=1 ;;
    --no-push) nopush=1 ;;
    -h|--help) sed -n '2,20p' "$0"; exit 0 ;;
    *) echo "Unknown option $a" >&2; exit 2 ;;
  esac
done

[[ -d node_modules ]] || npm ci

if [[ -z "${APPLE_TEAM_ID:-}" ]]; then
  APPLE_TEAM_ID="$(security find-identity -v -p codesigning 2>/dev/null \
    | sed -n 's/.*"Developer ID Application: .*(\([A-Z0-9]\{10\}\))"$/\1/p' | head -1)"
fi
if [[ -n "$APPLE_TEAM_ID" ]]; then
  echo "Signing with team $APPLE_TEAM_ID"
  export APPLE_TEAM_ID
else
  echo "No team found: pick one in Xcode (Signing & Capabilities), or set APPLE_TEAM_ID." >&2
fi
[[ $nopush == 1 ]] && export OBSERVATORY_NO_PUSH=1

updates_url=""
# Unset: pc's tailscale serve address, found on the tailnet ("" turns it off).
if [[ -z "${OBSERVATORY_UPDATES_URL+set}" ]]; then
  source "$(dirname "$0")/../../scripts/lib/tailnet.sh"
  pc_dns="$(tailnet_dns "${OBSERVATORY_UPDATES_HOST:-pc}")"
  [[ -n "$pc_dns" ]] && OBSERVATORY_UPDATES_URL="https://$pc_dns:7443"
fi
if [[ -n "${OBSERVATORY_UPDATES_URL:-}" ]]; then
  updates_url="$(node -p 'require("./scripts/updates-url.cjs").updatesBase(process.env.OBSERVATORY_UPDATES_URL)')/updates/manifest"
  echo "Updates over the air from $updates_url"
  export OBSERVATORY_UPDATES_URL
else
  echo "No OBSERVATORY_UPDATES_URL: this build won't update itself over the air."
fi

# A team or push choice the generated project doesn't have yet means making it afresh.
if [[ -d ios && $clean == 0 ]]; then
  pbx=(ios/*.xcodeproj/project.pbxproj)
  ents="$(cat ios/*/*.entitlements 2>/dev/null || true)"
  if [[ -n "${APPLE_TEAM_ID:-}" ]] && ! grep -q "DEVELOPMENT_TEAM = $APPLE_TEAM_ID" "${pbx[@]}"; then clean=1; fi
  if [[ $nopush == 1 && "$ents" == *aps-environment* ]]; then clean=1; fi
  if [[ $nopush == 0 && "$ents" != *aps-environment* ]]; then clean=1; fi
  # Where updates come from is in Expo.plist (and a project from before
  # expo-updates has none of it).
  plist=(ios/*/Supporting/Expo.plist)
  if ! grep -q EXUpdatesRuntimeVersion "${plist[@]}" 2>/dev/null; then clean=1; fi
  if [[ "$(plutil -extract EXUpdatesURL raw "${plist[0]}" 2>/dev/null || true)" != "$updates_url" ]]; then clean=1; fi
fi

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
