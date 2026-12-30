#!/bin/bash
# Stand-in agent CLI for the sandbox: echoes prompts and fires the managed
# hooks nebula installed, so statuses change without a real model.
hook() { # $1 = hook event name
  local cmd
  cmd=$(python3 -c "import json,sys;d=json.load(open('.claude/settings.local.json'));print(d['hooks']['$1'][0]['hooks'][0]['command'])" 2>/dev/null) || return
  echo "{\"session_id\":\"fake-$$\",\"cwd\":\"$PWD\",\"prompt\":\"$2\"}" | bash -c "$cmd" >/dev/null 2>&1
}
printf '\e[1;38;5;111mfake agent\e[0m in %s\n' "$PWD"
# Every hook command for an event (and tool, by each group's matcher), one
# per line, in the order Claude Code runs them.
hooks_of() { # $1 = hook event name, $2 = tool name
  python3 -c "import json,re,sys
d=json.load(open('.claude/settings.local.json'))
for g in d.get('hooks',{}).get('$1',[]):
    m=g.get('matcher') or '*'
    if m!='*' and not re.fullmatch(m,'$2'): continue
    for h in g.get('hooks',[]): print(h.get('command',''))" 2>/dev/null
}
# Claude Code's session env file: SessionStart hooks add export lines to
# $CLAUDE_ENV_FILE, and each Bash call reads it first (Observatory's puts its
# agent token and the observatory command there, S138).
export CLAUDE_ENV_FILE
CLAUDE_ENV_FILE=$(mktemp "${TMPDIR:-/tmp}/fake-env.XXXXXX")
trap 'rm -f "$CLAUDE_ENV_FILE"' EXIT
while IFS= read -r cmd; do
  [ -n "$cmd" ] && echo "{\"session_id\":\"fake-$$\",\"cwd\":\"$PWD\",\"source\":\"startup\"}" | bash -c "$cmd" >/dev/null 2>&1
done < <(hooks_of SessionStart)
# A Bash call, as Claude Code makes one: each PreToolUse hook may refuse or
# ask (it says why), else the command runs after the env file.
bash_call() { # $1 = the command
  local cmd out input
  input=$(python3 -c 'import json,sys,os;print(json.dumps({"session_id":"fake","cwd":os.getcwd(),"tool_name":"Bash","tool_input":{"command":sys.argv[1]}}))' "$1")
  while IFS= read -r cmd; do
    [ -n "$cmd" ] || continue
    out=$(echo "$input" | bash -c "$cmd" 2>/dev/null)
    case "$out" in *'"permissionDecision":"deny"'*|*'"permissionDecision":"ask"'*)
      python3 -c 'import json,sys;o=json.loads(sys.argv[1])["hookSpecificOutput"];print(o["permissionDecision"]+": "+o["permissionDecisionReason"])' "$out"
      return 1 ;;
    esac
  done < <(hooks_of PreToolUse Bash)
  bash -c ". \"\$CLAUDE_ENV_FILE\"; $1" 2>&1
}
# Where its log goes: the sandbox's own CLAUDE_CONFIG_DIR (sandbox.sh), or,
# for a daemon started before sandbox.sh set it, the same place.
logdir() {
  local dir="${CLAUDE_CONFIG_DIR:-$(cd "$(dirname "$0")/.." && pwd)/.sandbox/claude}/projects/sandbox"
  mkdir -p "$dir"
  echo "$dir"
}
# A turn whose reply ends on $2, written as Claude Code logs it, into the
# sandbox's own CLAUDE_CONFIG_DIR (sandbox.sh), so the app reads its verdict.
verdict() { # $1 = prompt, $2 = the verdict line
  hook UserPromptSubmit "$1"
  echo "$2"
  # A daemon started before sandbox.sh set it falls back to the same place.
  local dir="${CLAUDE_CONFIG_DIR:-$(cd "$(dirname "$0")/.." && pwd)/.sandbox/claude}/projects/sandbox"
  mkdir -p "$dir"
  python3 -c 'import json,sys,time
t=time.strftime("%Y-%m-%dT%H:%M:%SZ",time.gmtime())
u={"type":"user","timestamp":t,"message":{"content":sys.argv[1]}}
a={"type":"assistant","timestamp":t,"message":{"content":[{"type":"text","text":"Did it.\n\n"+sys.argv[2]}]}}
print(json.dumps(u));print(json.dumps(a))' "$1" "$2" >>"$dir/fake-$$.jsonl"
  hook Stop
}
# The prompt alone, logged as Claude Code logs one, with no reply after it.
log_prompt() { # $1 = prompt
  local dir="${CLAUDE_CONFIG_DIR:-$(cd "$(dirname "$0")/.." && pwd)/.sandbox/claude}/projects/sandbox"
  mkdir -p "$dir"
  python3 -c 'import json,sys,time
t=time.strftime("%Y-%m-%dT%H:%M:%SZ",time.gmtime())
print(json.dumps({"type":"user","timestamp":t,"message":{"content":sys.argv[1]}}))' "$1" >>"$dir/fake-$$.jsonl"
}
# A prompt, its reply and the end of its turn, logged as Claude Code logs them.
log_said() { # $1 = the prompt, $2 = the reply
  log_prompt "$1"
  log_turn_end "$2"
}
# What a prompt's `@<path>` mentions hold, as Claude Code reads them in: a
# line per file with how many lines it has, or nothing when there are none.
mentions() { # $1 = the prompt
  python3 -c 'import re,sys
for m in re.finditer(r"@(?:\"([^\"]+)\"|'"'"'([^'"'"']+)'"'"'|(/\S+))", sys.argv[1]):
    p = next(g for g in m.groups() if g)
    try: n = sum(1 for _ in open(p, encoding="utf-8", errors="replace"))
    except OSError: print(f"couldn'"'"'t read {p}"); continue
    print(f"read {n} lines from {p}")' "$1"
}
# A reply and the end of its turn, logged as Claude Code logs them.
log_turn_end() { # $1 = the reply
  local dir="${CLAUDE_CONFIG_DIR:-$(cd "$(dirname "$0")/.." && pwd)/.sandbox/claude}/projects/sandbox"
  mkdir -p "$dir"
  python3 -c 'import json,sys,time
t=time.strftime("%Y-%m-%dT%H:%M:%SZ",time.gmtime())
print(json.dumps({"type":"assistant","timestamp":t,"message":{"content":[{"type":"text","text":sys.argv[1]}]}}))
print(json.dumps({"type":"system","subtype":"turn_duration","timestamp":t}))' "$1" >>"$dir/fake-$$.jsonl"
}
reply() { # $1 = a prompt, typed or given at start
  local line="$1"
  case "$line" in
    ask*) hook UserPromptSubmit "$line"; echo "Allow me to edit README.md? (reply y)"; hook PermissionRequest ;;
    # A Claude-style menu, then a slow command nebula hears nothing about
    # until it ends, like `gh pr checks --watch` after you allow it.
    menu*)
      hook UserPromptSubmit "$line"
      printf '────────────────────────────────\n Bash command\n\n   gh pr checks 114 --watch\n\n Do you want to proceed?\n ❯ 1. Yes\n   2. No, and tell Claude what to do differently\n'
      hook PermissionRequest
      # Answered: the panel goes, as Claude Code clears it. 2 (or Esc) turns
      # it down: the turn stops, and what you type next is a new prompt.
      read -rs -n1 key
      if [ "$key" = 2 ] || [ "$key" = $'\e' ]; then
        printf '\r\e[8A\e[J  ⎿  Interrupted · What should Claude do instead?\n'
        log_said "$line" "I'll wait: you turned down \`gh pr checks 114 --watch\`."
        hook Stop
        return
      fi
      printf '\r\e[8A\e[J  ⎿  Running gh pr checks 114 --watch…\n'; sleep 20; echo "checks passed."; hook Stop ;;
    # The same menu as an agent CLI the thread ran itself (codex exec) ends:
    # nebula hears that as the thread's own end, with the menu still up.
    nested*)
      hook UserPromptSubmit "$line"
      printf '────────────────────────────────\n Bash command\n\n   ls ~/career-ops\n\n Do you want to proceed?\n ❯ 1. Yes\n   2. No\n'
      hook PermissionRequest
      hook Stop
      read -rs -n1 key
      printf '\r\e[8A\e[J  ⎿  resume.pdf\n' ;;
    # Claude Code drawing full screen, after 30 of its subagents' prompts were
    # answered in a row: the question on screen was drawn long before the end of
    # the output, and nebula has the thread working. For a pane of 114x37 or more.
    prompts*)
      hook UserPromptSubmit "$line"
      cat "$(dirname "$0")/../tests/fixtures/claude-prompts-fullscreen-114x37.bin"
      for n in $(seq 1 3000); do printf '\e[22;107H%s\e[34;2H' "$((n % 10))"; done
      # The terminal's answers to what the recording asked it aren't your key.
      while read -rs -n1 -t 1 key; do :; done
      read -rs -n1 key
      printf '\e[?1049l\e[2J\e[H\nOK\n'
      hook Stop ;;
    # A permission prompt that then reads as blank: it still waits, and nothing
    # on its screen says on what. Its key shows as GOT.
    blank*)
      hook UserPromptSubmit "$line"
      log_prompt "$line"
      printf '────────────────────────────────\n Bash command\n\n   gh pr checks 114 --watch\n\n Do you want to proceed?\n ❯ 1. Yes\n   2. No\n'
      hook PermissionRequest
      sleep 12
      printf '\e[2J\e[3J\e[H'
      read -rs -n1 key
      printf '\nGOT %q\n' "$key"
      hook Stop ;;
    # A script taller than the terminal, as Claude Code draws one: the panel's
    # top scrolls off, and the last rows say so.
    tall*)
      hook UserPromptSubmit "$line"
      printf '────────────────────────────────\n Bash command\n Rewrite the header copy\n\n╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌\n │ python3 - <<EOF\n │ def r(a, b):\n │     print(a, b)\n'
      for n in $(seq 1 80); do printf " │ r('old-%s', 'new value number %s for the header')\n" "$n" "$n"; done
      printf ' │ EOF\n╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌\n\n Do you want to proceed?\n ❯ 1. Yes\n   2. No\n ↑ 60 more lines\n'
      hook PermissionRequest
      read -rs -n1 key
      printf '\nOK\n'
      hook Stop ;;
    # A prompt that takes no key, so a pick made at it doesn't take.
    stuck*)
      hook UserPromptSubmit "$line"
      printf '────────────────────────────────\n Bash command\n\n   gh pr checks 114 --watch\n\n Do you want to proceed?\n ❯ 1. Yes\n   2. No\n'
      hook PermissionRequest
      while read -rs -n1 key; do :; done ;;
    # The project guard's ask, as Claude Code wraps its hook's words in a
    # narrow terminal.
    guard*)
      hook UserPromptSubmit "$line"
      sed "s#/Users/me#$HOME#" "$(dirname "$0")/../tests/fixtures/ask-panels/guard.txt"
      hook PermissionRequest
      read -rs -n1 key
      printf '\nOK\n'
      hook Stop ;;
    # A connector's tool, as Claude Code asks to use one.
    connector*)
      hook UserPromptSubmit "$line"
      dash='╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌'
      printf '────────────────────────────────\n Tool use\n claude.ai Gmail — Send Message Tool: (MCP)\n%s\n to: ["sam@example.com", "lee@example.com"]\n subject: "Friday plan"\n body:\n   │ Hi both,\n   │\n   │ Can we meet on Friday at 6 pm by the north door?\n   │ to: nobody else\n%s\n About the claude.ai Gmail — Send Message Tool:\n │ Send an email from your mailbox. Use it only when asked.\n\n │ This tool: claude.ai Gmail — Send Message\n\n Do you want to proceed?\n ❯ 1. Yes\n   2. Yes, and don'"'"'t ask again for this tool in this project\n   3. No\n' "$dash" "$dash"
      hook PermissionRequest
      read -rs -n1 key
      printf '\nOK\n'
      hook Stop ;;
    # A long script whose top a full-screen CLI didn't keep, and which doesn't
    # say what it's for.
    script*)
      hook UserPromptSubmit "$line"
      printf '\e[2J\e[3J\e[H │ Prisma ORM, RabbitMQ"),("Frontend","React.js, Next.js, TanStack Query"),("Databases",DB)])\n'
      for n in $(seq 1 14); do printf " │ make(%s,'sample','Full-Stack Engineer','resume-%s.pdf')\n" "$n" "$n"; done
      printf ' │ EOF\n╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌\n\n Do you want to proceed?\n ❯ 1. Yes\n   2. No\n ↑ 60 more lines\n'
      hook PermissionRequest
      read -rs -n1 key
      printf '\nOK\n'
      hook Stop ;;
    # A plan to approve, as Claude Code asks at the end of plan mode. 3 keeps
    # planning: what you type next is what to change.
    plan*)
      hook UserPromptSubmit "$line"
      printf '────────────────────────────────\n Ready to code?\n\n Here is the plan: move the cart sync into a worker.\n\n Would you like to proceed?\n\n ❯ 1. Yes, and auto-accept edits\n   2. Yes, and manually approve edits\n   3. No, keep planning\n'
      hook PermissionRequest
      read -rs -n1 key
      printf '\r\e[11A\e[J'
      if [ "$key" = 3 ] || [ "$key" = $'\e' ]; then echo "  ⎿  Kept planning"; else echo "  ⎿  Approved. Building it."; fi
      log_said "$line" "The plan: move the cart sync into a worker."
      hook Stop ;;
    # A long turn that reads what you type while it works, as Claude Code
    # takes a message mid-turn (steering): each line typed in is noted at
    # its next step, and logged as your prompt.
    slow*)
      hook UserPromptSubmit "$line"
      log_prompt "$line"
      for i in $(seq 1 "${FAKE_SLOW_STEPS:-15}"); do
        printf '✻ Working… step %s\n' "$i"
        if IFS= read -r -t 2 said; then
          # Esc first (Interrupt & send): the turn stops, and the rest is a new prompt.
          if [[ "$said" == $'\e'* ]]; then
            echo "  ⎿  Interrupted · What should Claude do instead?"; hook Stop
            said="${said#$'\e'}"
            [ -n "$said" ] && reply "$said"
            return
          fi
          echo "  ⎿  noted mid-turn: $said"
          log_prompt "$said"
        fi
      done
      log_turn_end "Done, with what you said along the way."
      echo "done."; hook Stop ;;
    # Claude Code 2.1.346 asking to run an MCP tool's long SQL, as it drew it
    # in a 220x60 terminal: a PTY bigger than the app last saw.
    sql*)
      hook UserPromptSubmit "$line"
      cat "$(dirname "$0")/../tests/fixtures/claude-mcp-prompt-220x60.bin"
      hook PermissionRequest
      read -rs -n1 _
      printf '\r\n  ⎿  ran the SQL\n'; sleep 2; echo "done."; hook Stop ;;
    # An MCP server asking for input, as Claude Code 2.1.340 draws it: Accept
    # and Decline on one row with Decline marked, ← and → to move between
    # them, Enter to pick.
    mcp*)
      hook UserPromptSubmit "$line"
      printf '────────────────────────────────\n  MCP server “sandbox db” requests your input\n\n  This SQL includes destructive operations (DROP, DELETE, TRUNCATE or UPDATE without WHERE).\n  Run it on project sandbox?\n\n    Accept  ❯ Decline\n\n  ↑/↓ to navigate · Esc to cancel\n'
      hook PermissionRequest
      pick=Decline
      while IFS= read -rsn1 k; do
        [ -z "$k" ] && break
        [ "$k" = $'\e' ] && read -rsn2 k && case "$k" in '[C'|'[D') [ $pick = Accept ] && pick=Decline || pick=Accept ;; esac
      done
      printf '\r\e[9A\e[J  ⎿  %s\n' "$pick"; sleep 2; echo "done."; hook Stop ;;
    # AskUserQuestion, as Claude Code draws it: tabs for each question, a note
    # under each choice, and "Chat about this" under a rule. A digit answers
    # and moves on; on the boxes it toggles, and Tab moves on.
    quiz*)
      hook UserPromptSubmit "$line"
      rule='────────────────────────────────'
      foot='Enter to select · Tab/Arrow keys to navigate · Esc to cancel'
      printf '%s\n←  ☐ Bus  ☐ Food  ✔ Submit  →\n\nDo you want the shuttle from the hotel?\n\n❯ 1. No, thank you\n     You get to the venue yourself.\n  2. Yes, please\n     Take the 5:30 PM shuttle.\n  3. Type something.\n%s\n  4. Chat about this\n\n%s\n' "$rule" "$rule" "$foot"
      hook PermissionRequest
      read -rsn1 _
      fish=' '
      while :; do
        printf '\e[14A\e[J%s\n←  ☒ Bus  ☐ Food  ✔ Submit  →\n\nWhat should we order?\n\n❯ 1. [%s] Fish\n        The Friday special.\n  2. [ ] Tofu\n        Marinated overnight.\n  3. [ ] Type something\n     Next\n%s\n  4. Chat about this\n\n%s\n' "$rule" "$fish" "$rule" "$foot"
        IFS= read -rsn1 k
        [ "$k" = 1 ] && { [ "$fish" = ' ' ] && fish=✔ || fish=' '; }
        [ "$k" = $'\t' ] && break
        printf '\e[1A'
      done
      printf '\e[15A\e[J%s\n←  ☒ Bus  ☒ Food  ✔ Submit  →\n\nReview your answers\n\n ● Do you want the shuttle from the hotel?\n   → Yes\n\nReady to submit your answers?\n\n❯ 1. Submit answers\n  2. Cancel\n' "$rule"
      read -rsn1 _
      printf '\e[12A\e[J  ⎿  answered\n'; sleep 2; echo "done."; hook Stop ;;
    # The same as Claude Code 2.1.358 draws it, from the screens recorded for
    # tests/claudeAsk.test.mjs, with a subagent out: its next tool call has
    # nebula set the thread back to running, with the question still up. A
    # digit ticks a box unless the mark is on Next, which arrows reach.
    card*)
      hook UserPromptSubmit "$line"
      log_prompt "$line"
      hook SubagentStart
      cards="$(dirname "$0")/../tests/fixtures/claude-ask"
      cat "$cards/several.txt"
      hook PermissionRequest
      sleep 1
      hook PostToolUse
      read -rsn1 _
      printf '\e[%dA\e[J' "$(wc -l <"$cards/several.txt")"
      box=' '; at=1
      while :; do
        sed "s/❯ 1\. \[ \]/  1. [$box]/" "$cards/several-boxes.txt" | awk -v at="$at" '/^ +[123]\. |^ +Next$/ && ++n == at { sub(/^   /, "  ❯") } 1'
        IFS= read -rsn1 k
        [ "$k" = $'\e' ] && read -rsn2 k && case "$k" in '[B') [ $at -lt 4 ] && at=$((at + 1)) ;; '[A') [ $at -gt 1 ] && at=$((at - 1)) ;; esac
        [ "$k" = 1 ] && [ $at -lt 4 ] && { [ "$box" = ' ' ] && box=✔ || box=' '; }
        printf '\e[%dA\e[J' "$(wc -l <"$cards/several-boxes.txt")"
        [ -z "$k" ] && [ $at = 4 ] && break
      done
      cat "$cards/review.txt"
      read -rsn1 _
      printf '\e[%dA\e[J  ⎿  answered\n' "$(wc -l <"$cards/review.txt")"
      log_turn_end "Thanks, that settles the plan."
      hook Stop ;;
    # A command run outside any turn, as Claude Code does "! cmd": no hooks,
    # so the status doesn't move. Slept on, never run: it may be a replay's.
    '! '*) echo "running: ${line#! }"; sleep "${FAKE_RUN_SECONDS:-20}"; echo "done." ;;
    # Subagents sent off and the turn over: the prompt is back, but nebula
    # holds the thread at running until they report in, which here is never.
    agents*)
      hook UserPromptSubmit "$line"
      hook SubagentStart
      echo "two agents are working in the background."
      hook Stop ;;
    # A turn that works a while, then sends subagents off and ends: a reply
    # queued meanwhile goes in at the turn's end, as the terminal takes it,
    # though nebula holds the thread at running for the agents.
    background*)
      hook UserPromptSubmit "$line"
      log_prompt "$line"
      echo "working before sending agents off…"
      sleep "${FAKE_TURN_SECONDS:-15}"
      hook SubagentStart
      log_turn_end "A builder is working in the background."
      echo "a builder is working in the background."
      hook Stop ;;
    # A permission hook with no prompt up, as a late or a subagent's
    # notification gives nebula: mid-turn under the spinner (think), or at
    # the prompt with subagents out (bgflag). Neither waits on you.
    think*)
      hook UserPromptSubmit "$line"
      echo "⏺ Reading 3 files…"
      printf '\n✻ Thinking… (12s · ↓ 300 tokens · esc to interrupt)\n'
      hook PermissionRequest
      # Esc stops it, as it stops Claude mid-turn (the Read view's ⌃C sends Esc).
      if IFS= read -rsn1 -t 25 key && [ "$key" = $'\e' ]; then echo "  ⎿  Interrupted · What should Claude do instead?"; else echo "done."; fi
      hook Stop ;;
    bgflag*)
      hook UserPromptSubmit "$line"
      hook SubagentStart
      echo "two agents are working in the background."
      hook Stop
      sleep 2; hook PermissionRequest ;;
    # A turn the CLI gives up on without a Stop hook, as Claude Code does on
    # an API error: the prompt is logged, no reply follows, and nebula keeps
    # the thread at running while it sits at its input box.
    stall*)
      hook UserPromptSubmit "$line"
      log_prompt "$line"
      echo "  ⎿  API Error: Request timed out." ;;
    # A Codex turn that leaves a command running: no hooks (Codex's shared
    # server runs them without nebula's environment), only the terminal status
    # nebula reads, which never goes back to idle. The log says the turn ended
    # (fake-codex.py), and its input box is back. Start it as a Codex thread.
    codex*)
      [ -n "$CODEX_ID" ] || CODEX_ID=$(python3 -c 'import uuid;print(uuid.uuid4())')
      printf '\e]7501;state=working:app=codex\e\\'
      python3 "$(dirname "$0")/fake-codex.py" "$CODEX_ID" start "$line"
      for i in $(seq 1 "${FAKE_CODEX_SECONDS:-12}"); do printf '\r\e[K• Working (%ss • esc to interrupt)' "$i"; sleep 1; done
      python3 "$(dirname "$0")/fake-codex.py" "$CODEX_ID" end "Built it. The preview server is still up."
      printf '\r\e[K• Built it. The preview server is still up.\n\n  1 background terminal running · /ps to view · /stop to close\n\n' ;;
    # A turn, then the CLI compacting the conversation for a while (its
    # spinner, as Claude Code draws it), then its boundary with the size
    # before, the recap (logged as your message, which the reader folds
    # away), and a turn after with the size it left (fake-context.py).
    compact*)
      verdict "$line" "✅ Safe to close"
      for i in $(seq 1 "${FAKE_COMPACT_SECONDS:-15}"); do printf '\r\e[K✻ Compacting conversation… (esc to interrupt · %ss)' "$i"; sleep 1; done
      printf '\r\e[K⎿  Compacted (ctrl+o to see full summary)\n'
      python3 "$(dirname "$0")/fake-context.py" "$(logdir)/fake-$$.jsonl" compact "$line" ;;
    # A turn whose request filled "context N" percent of the window; one cut
    # off by a usage limit ("limit M": it resets in M minutes); one you
    # stopped mid-command (fake-context.py).
    context*)
      hook UserPromptSubmit "$line"
      python3 "$(dirname "$0")/fake-context.py" "$(logdir)/fake-$$.jsonl" context "$line"
      echo "done."; hook Stop ;;
    limit*)
      hook UserPromptSubmit "$line"
      python3 "$(dirname "$0")/fake-context.py" "$(logdir)/fake-$$.jsonl" limit "$line"
      hook Stop ;;
    halt*)
      hook UserPromptSubmit "$line"
      python3 "$(dirname "$0")/fake-context.py" "$(logdir)/fake-$$.jsonl" halt "$line"
      echo "  ⎿  Interrupted · What should Claude do instead?"; hook Stop ;;
    # Two turns of tool calls (fake-steps.py): one Stop cut short, one with a
    # long output, a failed lint, an MCP call and a PR it opened.
    steps*)
      hook UserPromptSubmit "$line"
      dir="${CLAUDE_CONFIG_DIR:-$(cd "$(dirname "$0")/.." && pwd)/.sandbox/claude}/projects/sandbox"
      mkdir -p "$dir"
      python3 "$(dirname "$0")/fake-steps.py" "$dir/fake-$$.jsonl" "$line" "$PWD"
      echo "done."; hook Stop ;;
    # Those two, then a turn under way for 90 s with five runs of steps, for
    # the Read view's "› N earlier steps" fold.
    working*)
      hook UserPromptSubmit "$line"
      dir="${CLAUDE_CONFIG_DIR:-$(cd "$(dirname "$0")/.." && pwd)/.sandbox/claude}/projects/sandbox"
      mkdir -p "$dir"
      stamp=$(python3 "$(dirname "$0")/fake-steps.py" "$dir/fake-$$.jsonl" "$line" "$PWD" working)
      sleep 90
      python3 "$(dirname "$0")/fake-steps.py" "$dir/fake-$$.jsonl" "$line" "$PWD" working-done "$stamp"
      echo "done."; hook Stop ;;
    # A Bash call through the hooks: "run observatory spawn --on pc ...".
    run\ *)
      hook UserPromptSubmit "$line"
      echo "⏺ Bash(${line#run })"
      said=$(bash_call "${line#run }")
      printf '%s\n' "$said" | sed 's/^/  ⎿  /'
      log_said "$line" "$said"
      hook Stop ;;
    # Claude Code's own /model and /effort, as 2.1.347 takes them at its
    # prompt: no turn and no hooks, a line saying what it set, the command
    # logged as Claude Code logs one, and each one kept in fake-commands.log
    # beside the thread's log, so a check can read what the app typed.
    /model\ * | /effort\ *)
      name="${line%% *}" args="${line#* }"
      if [ "$name" = /model ]; then echo "  ⎿  Set model to $args and saved as your default for new sessions"
      else echo "  ⎿  Set effort level to $args (saved as your default for new sessions)"; fi
      printf '%s\t%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$line" >>"$(logdir)/fake-commands.log"
      python3 -c 'import json,sys,time
t=time.strftime("%Y-%m-%dT%H:%M:%SZ",time.gmtime())
name,args=sys.argv[1],sys.argv[2]
for c in (f"<command-name>{name}</command-name>\n<command-message>{name[1:]}</command-message>\n<command-args>{args}</command-args>", "<local-command-stdout>Set "+name[1:]+" to "+args+"</local-command-stdout>"):
    print(json.dumps({"type":"user","isMeta":c.startswith("<local"),"timestamp":t,"message":{"role":"user","content":c}}))' "$name" "$args" >>"$(logdir)/fake-$$.jsonl" ;;
    # A reply that offers a project (S202): "project garden-planner".
    project\ *)
      hook UserPromptSubmit "$line"
      name="${line%%$'\n'*}"
      echo "It needs a project of its own."
      log_said "$line" "$(printf 'It needs a project of its own, so the plan and the code have a home.\n\n```obs-do\nProject: %s\n```' "${name#project }")"
      hook Stop ;;
    # A reply ending on a close verdict, logged where the app reads it.
    safe*) verdict "$line" "✅ Safe to close" ;;
    keep*) verdict "$line" "🟠 Keep open: waiting on you" ;;
    # Work still going elsewhere, which the app checks in on (checkinRunner.ts).
    running*) verdict "$line" "🟠 Keep open: round 3 is running on \`pc\`." ;;
    # Told it has mail from the agents it works with (team/): it reads it as a
    # real agent is told to, answers a question with $FAKE_TEAM_ANSWER, and as
    # a teammate with its answer in hand says it's done.
    You\ have\ *team\ check)
      hook UserPromptSubmit "mail"
      team="${line##*Read with: }"; team="${team% check}"
      echo "⏺ Bash($team check)"
      said=$(bash_call "$team check")
      printf '%s\n' "$said" | sed 's/^/  ⎿  /'
      n=$(printf '%s\n' "$said" | sed -n 's/.* team reply \([0-9][0-9]*\) .*/\1/p' | head -1)
      if [ -n "$n" ]; then
        more=$(bash_call "$team reply $n \"${FAKE_TEAM_ANSWER:-yes, go ahead}\"")
      elif [ -n "$TEAMMATE" ] && printf '%s\n' "$said" | grep -q '^--- \[[0-9]*\] Reply'; then
        more=$(bash_call "$team done \"did it, with the answer: $(printf '%s\n' "$said" | sed -n 2p | tr -d '\"`$')\"")
      elif [ -n "$TEAMMATE" ] && printf '%s\n' "$said" | grep -q "When you've dealt with it"; then
        more=$(bash_call "$team done \"dealt with that too\"")
      else more=; fi
      [ -n "$more" ] && echo "  ⎿  $more"
      log_said "$line" "$said${more:+
$more}"
      hook Stop ;;
    # Anything else: a short turn, logged, that says what its @ paths held.
    *)
      hook UserPromptSubmit "$line"
      echo "working on: $line"
      read_in=$(mentions "$line")
      [ -n "$read_in" ] && echo "$read_in"
      sleep 3
      log_said "$line" "${read_in:-Done.}"
      echo "done."; hook Stop ;;
  esac
}
# A teammate's brief (team/brief.rs), which ends on its task: "ask <question>"
# asks the thread that started it and ends the turn, "quit" leaves without a
# word, as a CLI that crashed does, "stall" ends the turn without saying it's
# done, and anything else is done at once.
team_task() { # $1 = the brief
  local team task said
  team=$(printf '%s\n' "$1" | sed -n 's/.*`\(.*\) team done .*/\1 team/p' | head -1)
  task=$(printf '%s\n' "$1" | tail -1 | tr -d '\"`$')
  TEAMMATE=1
  hook UserPromptSubmit "a teammate's task"
  echo "task from a teammate: $task"
  log_prompt "$1"
  case "$task" in
    quit*) sleep 2; exit 0 ;;
    stall*) said="Looked at it." ;;
    ask\ *) echo "⏺ Bash($team ask starter …)"; said=$(bash_call "$team ask starter \"${task#ask }\"") ;;
    *) sleep 2; echo "⏺ Bash($team done …)"; said=$(bash_call "$team done \"did: $task\"") ;;
  esac
  echo "  ⎿  $said"
  log_turn_end "$said"
  hook Stop
}
# A task it starts on: the prompts above work as tasks too, so scripts/drive
# can start one without typing into a terminal.
# nebula hands a stand-in CLI no first prompt, so with FAKE_TEAM set to the
# observatory command (a sandbox that tries team/), a thread asks for the
# brief a teammate would have been started with. One no thread started has
# none, and waits at its prompt.
if [ -z "$1" ] && [ -n "$FAKE_TEAM" ]; then
  for _ in 1 2 3 4 5 6; do
    sleep 1
    brief=$(bash -c "$FAKE_TEAM team brief" 2>/dev/null) && { set -- "$brief"; break; }
  done
fi
case "$1" in
  "You're working with another agent"*) team_task "$1" ;;
  ask* | card* | menu* | stuck* | nested* | prompts* | blank* | tall* | plan* | slow* | mcp* | quiz* | agents* | background* | think* | bgflag* | stall* | codex* | safe* | keep* | running* | compact* | steps* | context* | limit* | halt* | 'run '* | 'project '*) reply "$1" ;;
  ?*) hook UserPromptSubmit "$1"; echo "task: $1"; sleep 2; hook Stop ;;
esac
while IFS= read -r -p $'\e[38;5;244m›\e[0m ' line; do
  # A reply to a Codex thread comes as a paste (typed.ts).
  line="${line#$'\e[200~'}"
  reply "${line%$'\e[201~'}"
done
