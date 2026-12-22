#!/usr/bin/env bash
# Clippy for the Mac, from Linux: the code behind macOS `cfg`s has to compile
# with what the rest of the change did to it, and no Mac is needed to say so.
#
#   scripts/ci-mac-lint.sh   # in CI, or on pc
#
# Clippy never links, so the few C libraries in the build (SQLite, ring) only
# have to look built: a stand-in compiler makes the files they ask for, empty.
# It says nothing of how the code runs there; the macOS job does.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../src-tauri"

stub="$(mktemp -d)"
trap 'rm -rf "$stub"' EXIT
cat >"$stub/cc" <<'SH'
#!/bin/sh
while [ $# -gt 0 ]; do
  [ "$1" = -o ] && { : >"$2"; exit 0; }
  shift
done
SH
cat >"$stub/ar" <<'SH'
#!/bin/sh
for a; do case "$a" in *.a) : >"$a"; exit 0 ;; esac; done
SH
chmod +x "$stub/cc" "$stub/ar"

target=aarch64-apple-darwin
export CC_aarch64_apple_darwin="$stub/cc" AR_aarch64_apple_darwin="$stub/ar" SDKROOT=/
cargo clippy --all-targets --locked --target "$target" -- -D warnings
