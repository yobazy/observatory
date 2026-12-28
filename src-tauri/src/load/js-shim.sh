#!/bin/sh
# Observatory's node, npm, npx and the like for its threads on Linux: a big
# test run takes a turn, a dev server or a browser waits until there's memory
# to start it, and all else runs as it would (load/sort.rs says which is which).
# OBSERVATORY_HEAVY=off skips that.

name=${0##*/}
here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)

# The real one. PATH stays as it is, so what this starts finds the thread's
# cargo; another folder of these (a second Observatory's) is no real one.
real=
set -f
IFS=:
for d in $PATH; do
  if [ -f "$d/$name" ] && [ -x "$d/$name" ] && [ ! "$d" -ef "$here" ] && [ ! -e "$d/observatory-js" ]; then
    real=$d/$name
    break
  fi
done
unset IFS
set +f
if [ -z "$real" ]; then
  echo "$name: command not found" >&2
  exit 127
fi

# Inside a step that has its turn, nothing here waits.
case ",${OBSERVATORY_HEAVY-}," in
  *,off,*|*,0,*|*,build,*|*,app,*|*,test,*) exec "$real" "$@" ;;
esac

# Most programs here are started by node, so it's asked about only when it
# tests, runs one of the tools that count, or runs code that names a browser.
if [ "$name" = node ]; then
  ask=
  value=
  for a in "$@"; do
    if [ -n "$value" ]; then value=; continue; fi
    case $a in
      --test|*playwright*|*puppeteer*) ask=1; break ;;
      -r|--require|--import|--loader|--experimental-loader|-C|--conditions) value=1 ;;
      -*) ;;
      *)
        case $a in
          *node_modules/*)
            tool=${a##*node_modules/}
            tool=${tool#.bin/}
            case " @TOOLS@ " in *" ${tool%%/*} "*) ask=1 ;; esac ;;
          *) [ -f "$a" ] && grep -qs -e playwright -e puppeteer -- "$a" && ask=1 ;;
        esac
        break ;;
    esac
  done
  [ -n "$ask" ] || exec "$real" "$@"
fi

# As in cargo-shim.sh, the installed one first: it outlives a worktree. With
# none that knows how to ask, the command runs: an npm that won't is worse.
for app in "${OBSERVATORY_SERVE_DIR:-$HOME/.local/share/observatory-serve}/observatory" @APP@; do
  if [ -x "$app" ] && LC_ALL=C grep -aq "observatory heavy --as-needed" "$app"; then
    exec "$app" heavy --as-needed -- "$real" "$@"
  fi
done
exec "$real" "$@"
