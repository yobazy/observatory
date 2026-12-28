#!/bin/sh
# Observatory's cargo for its threads: full builds and test runs take turns on
# this machine (observatory heavy). OBSERVATORY_HEAVY=off skips that.

# Cargo execs its runner after compilation. Release only this build's turn,
# keeping Cargo's working directory, arguments, environment and PID intact.
if [ "${1-}" = --observatory-ran ]; then
  shift
  if [ -z "${OBSERVATORY_BUILD_FD-}" ] || ! flock -u "$OBSERVATORY_BUILD_FD"; then
    echo "cargo: could not release the build turn. Update Observatory on this machine." >&2
    exit 75
  fi
  if [ -n "${OBSERVATORY_BEFORE_RUN-}" ]; then
    export OBSERVATORY_HEAVY=$OBSERVATORY_BEFORE_RUN
  else
    unset OBSERVATORY_HEAVY
  fi
  if [ -z "${OBSERVATORY_HAD_JOBS-}" ]; then unset CARGO_BUILD_JOBS; fi
  unset OBSERVATORY_BUILD_FD OBSERVATORY_BEFORE_RUN OBSERVATORY_HAD_JOBS
  exec "$@"
fi

here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
rest=
IFS=:
for d in $PATH; do [ "$d" -ef "$here" ] || rest="${rest:+$rest:}$d"; done
unset IFS
PATH=$rest
export PATH
app=@APP@

# A sandbox checkout may have moved. Prefer the installed Linux guard,
# which survives worktree cleanup, when using a generated thread shim.
queue() {
  case ",${OBSERVATORY_HEAVY-}," in *,off,*|*,0,*|*,build,*) return 1 ;; esac
  if [ "$(uname)" = Linux ]; then
    installed="${OBSERVATORY_SERVE_DIR:-$HOME/.local/share/observatory-serve}/observatory"
    if [ -x "$installed" ]; then app=$installed; fi
    if [ ! -x "$app" ] || ! grep -aq "observatory heavy" "$app"; then
      echo "cargo: Observatory build queue unavailable. No build started." >&2
      exit 75
    fi
  else
    [ -x "$app" ] && grep -q "observatory heavy" "$here/observatory" 2>/dev/null
  fi
}

run() {
  tool=
  case $1 in +*) tool=$1; shift ;; esac
  # TOML literal strings don't escape apostrophes.
  case $here in *"'"*) echo "cargo: unsupported quote in shim path" >&2; exit 75 ;; esac
  runner="target.'cfg(all())'.runner=['$here/cargo','--observatory-ran']"
  export OBSERVATORY_BEFORE_RUN=${OBSERVATORY_HEAVY-} OBSERVATORY_HAD_JOBS=${CARGO_BUILD_JOBS-}
  exec "$app" heavy -- cargo ${tool:+"$tool"} --config="$runner" "$@"
}

# The command is the first word that isn't an option or an option's value.
sub=
value=
for a in "$@"; do
  if [ -n "$value" ]; then value=; continue; fi
  case $a in
    --color|--config|--explain|-C|-Z) value=1 ;;
    +*|-*) ;;
    *) sub=$a; break ;;
  esac
done
case $sub in
  build|b|test|t|clippy|check|c|bench|doc|d|install|nextest) queue && exec "$app" heavy -- cargo "$@" ;;
  run|r)
    case ",${OBSERVATORY_HEAVY-}," in
      *,build,*|*,off,*|*,0,*) ;;
      *) [ "$(uname)" = Linux ] && queue && run "$@" ;;
    esac ;;
esac
exec cargo "$@"
