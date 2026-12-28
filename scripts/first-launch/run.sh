#!/bin/bash
# A stranger's first launch, on a Mac that has never had Observatory. Never
# stops at a failure: what goes wrong is the result.
out="$PWD/shots"; mkdir -p "$out"; n=0
lim() { perl -e 'alarm shift; exec @ARGV' "$@"; }
ax() { lim 45 "$ROOT/ax" Observatory "$@"; }
osa() { lim 15 osascript "$@" 2>&1; }
ROOT="$PWD"
shot() { n=$((n+1)); lim 15 screencapture -x "$out/$(printf %02d $n)-$1.png"; echo "--- shot $1"; ax dump >"$out/$(printf %02d $n)-$1.txt" 2>&1; }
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
# GitHub's Macs come with ~/.local/bin on the PATH; a new Mac doesn't.
grep -n "local/bin" ~/.zprofile ~/.zshrc ~/.bash_profile ~/.bashrc ~/.profile /etc/paths /etc/paths.d/* 2>/dev/null
if [ "$SETUP" = none ]; then
  for f in ~/.zprofile ~/.zshrc ~/.bash_profile ~/.bashrc ~/.profile; do [ -f "$f" ] && sed -i '' '/local\/bin/{/\.local\/bin/d;}' "$f"; done
  env -i HOME="$HOME" USER="$USER" "$SHELL" -l -i -c 'echo "login PATH: $PATH"' 2>/dev/null
fi
if [ "$SETUP" = claude ]; then
  curl -fsSL https://claude.ai/install.sh | bash 2>&1 | tail -4
  curl -fsSL https://raw.githubusercontent.com/AgentSystemLabs/nebula/main/install.sh | sh 2>&1 | tail -3
  echo 'export PATH="$HOME/.local/bin:$PATH"' >>~/.zprofile
  ~/.local/bin/nebula --version; ~/.local/bin/claude --version; (~/.local/bin/nebula daemon >/dev/null 2>&1 &)
  sleep 3
fi
if [ "$SETUP" = codex ]; then
  curl -fsSL https://chatgpt.com/codex/install.sh | sh 2>&1 | tail -6
  for sh in "zsh -lic"; do echo "codex on the login PATH: $($sh 'command -v codex' || echo none)"; done; ls -la ~/.local/bin
fi
PATH=/usr/bin:/bin:/usr/sbin:/sbin open /Applications/Observatory.app & sleep 6; shot opened
osa -e 'tell application "System Events" to tell process "CoreServicesUIAgent" to get {name, value of static texts, name of buttons} of windows' 2>&1
osa -e 'tell application "System Events" to tell process "CoreServicesUIAgent" to click button "Open" of window 1' 2>&1
sleep 9; shot gate
ax wait "Install nebula" 20; ax press "Install nebula"; date +%s
sleep 2; shot installing
ax wait "Set up nebula" 1; sleep 20; shot after-install
ls -la ~/.local/bin; ~/.local/bin/nebula --version; ps ax | grep -i '[n]ebula'

key() { osa -e "tell application \"System Events\" to $1"; }
typed() { osa -e "tell application \"System Events\" to keystroke \"$1\""; sleep 1; }
front() { osa -e 'tell application "Observatory" to activate'; sleep 1; }
sleep 3; shot first-screen
front; echo "== what Home says"; grep -iE "install|isn.t|Codex|Check again" "$out"/*first-screen.txt
echo "== a task with no project"
ax focus "What needs doing"; typed "Add a line to the readme saying hi"; shot typed-no-project
key 'key code 36'; sleep 6; shot started-no-project
key 'key code 53'; sleep 1; key 'key code 53'; sleep 1
echo "== add a project"
git init -q ~/hello; (cd ~/hello; echo '# hello' >README.md; git add .; git -c user.name=a -c user.email=a@example.com commit -qm first)
front; key 'keystroke "o" using command down'; sleep 3; ax press "Browse folder"; sleep 4
key 'keystroke "g" using {command down, shift down}'; sleep 2; typed "$HOME/hello"; key 'key code 36'; sleep 2; shot picker; key 'key code 36'; sleep 6; shot project-added; git -C ~/hello status --short --untracked-files=all; git -C ~/hello diff
echo "== a task in it"
front; key 'keystroke "n" using command down'; sleep 4; shot new-task
typed "Add a line to the readme saying hi"; shot new-task-typed
key 'key code 36 using command down'; sleep 15; shot task-started; sleep 30; shot task-later
ps ax | grep -iE '[n]ebula|[c]laude' | cut -c1-160
git -C ~/hello status --short --untracked-files=all
echo "== the notice, put right"
key 'key code 53'; sleep 1; key 'key code 53'; sleep 1; key 'keystroke "h" using {command down, shift down}'; sleep 3; shot home-again
if [ "$SETUP" = codex ]; then ax press "Use Codex"; sleep 3; shot use-codex; cat ~/.config/nebula/config.json; fi
if [ "$SETUP" = none ]; then
  line="$(grep -ohE "curl -fsSL https://claude.ai.*" "$out"/*home-again.txt | head -1 | sed 's/ | curl -fsSL.*//')"; echo "line: $line"
  zsh -c "$line" 2>&1 | tail -3; ax press "Check again"; sleep 4; shot checked-again
  grep -c "Install a coding agent" "$out"/*checked-again.txt
  key 'keystroke "n" using command down'; sleep 4; typed "Add a line to the readme"; key 'key code 36 using command down'; sleep 20; shot started-after
  git -C ~/hello status --short --untracked-files=all; tail -3 ~/hello/.git/info/exclude; tail -2 ~/.zprofile ~/.bash_profile
fi
log show --last 5m --predicate 'process CONTAINS[c] "observatory"' --style compact 2>/dev/null | grep -iE 'error|fault|denied' | tail -20 >"$out/log.txt"
ls ~/Library/Logs/DiagnosticReports 2>/dev/null
exit 0
