#!/bin/bash
# A stranger's first launch, on a Mac that has never had Observatory. Never
# stops at a failure: what goes wrong is the result.
out="$PWD/shots"; mkdir -p "$out"; n=0
ax() { "$PWD/ax" Observatory "$@"; }
shot() { n=$((n+1)); screencapture -x "$out/$(printf %02d $n)-$1.png"; echo "--- shot $1"; ax dump >"$out/$(printf %02d $n)-$1.txt" 2>&1; }
swiftc -O -o ax scripts/first-launch/ax.swift
sw_vers; spctl --status
for c in nebula claude codex node git gh; do echo "$c: $(zsh -lc "command -v $c" || echo none)"; done
if [ -n "$APP" ]; then
  ditto "$APP" /Applications/Observatory.app
else
  curl -fsSLo Observatory.dmg https://github.com/yobazy/observatory/releases/latest/download/Observatory.dmg
  xattr -w com.apple.quarantine "0083;$(printf %x "$(date +%s)");Safari;$(uuidgen)" Observatory.dmg
  spctl -a -vv -t open --context context:primary-signature Observatory.dmg; xcrun stapler validate Observatory.dmg
  hdiutil attach -nobrowse Observatory.dmg; ls -la /Volumes/Observatory*
  cp -R /Volumes/Observatory*/Observatory.app /Applications/
  xattr -w com.apple.quarantine "0083;$(printf %x "$(date +%s)");Safari;$(uuidgen)" /Applications/Observatory.app
  spctl -a -vv /Applications/Observatory.app; codesign --verify --deep --strict /Applications/Observatory.app && echo "signature ok"
fi
/usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' -c 'Print LSMinimumSystemVersion' /Applications/Observatory.app/Contents/Info.plist
lipo -archs /Applications/Observatory.app/Contents/MacOS/*
open /Applications/Observatory.app; sleep 4; shot opened
osascript -e 'tell application "System Events" to tell process "CoreServicesUIAgent" to get {name, value of static texts, name of buttons} of windows' 2>&1
osascript -e 'tell application "System Events" to tell process "CoreServicesUIAgent" to click button "Open" of window 1' 2>&1
sleep 9; shot gate
ax wait "Install nebula" 20; ax press "Install nebula"; date +%s
sleep 2; shot installing
ax wait "Set up nebula" 1; sleep 20; shot after-install
ls -la ~/.local/bin; ~/.local/bin/nebula --version; ps ax | grep -i '[n]ebula'
sleep 5; ax press "Skip" ; ax press "Not now"; shot first-screen
git init -q ~/hello; (cd ~/hello; echo '# hello' >README.md; git add .; git -c user.name=a -c user.email=a@example.com commit -qm first)
osascript -e 'tell application "Observatory" to activate' -e 'tell application "System Events" to keystroke "o" using command down' 2>&1; sleep 3; shot add-project
osascript -e 'tell application "System Events" to key code 53' ; sleep 1
osascript -e 'tell application "System Events" to keystroke "n" using command down' 2>&1; sleep 3; shot new-task-no-project
log show --last 5m --predicate 'process CONTAINS[c] "observatory"' --style compact 2>/dev/null | grep -iE 'error|fault|denied' | tail -20 >"$out/log.txt"
ls ~/Library/Logs/DiagnosticReports 2>/dev/null
exit 0
