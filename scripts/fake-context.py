#!/usr/bin/env python3
"""Context states for the sandbox's fake agent (fake-agent.sh), written as
Claude Code logs them, for seeing the Read view's gauge, compaction row,
usage-limit card and Continue chip without a real model.

usage: fake-context.py <log.jsonl> <what> <prompt>
  context N   a turn whose reply's request used N% of a 200k window
  compact     the CLI compacting: its boundary with the size before, the
              recap, and a reply after with the size it left
  limit M     a turn cut off by a usage limit that resets in M minutes;
              `limit open` one whose message doesn't say when, `limit codex`
              the same in Codex's words
  halt        a turn you stopped mid-command"""
import json
import sys
import time

log, what, prompt = sys.argv[1], sys.argv[2], sys.argv[3]
words = prompt.split()
arg = int(words[1]) if len(words) > 1 and words[1].isdigit() else None
now = time.time()
stamp = str(int(now))
lines = []


def at(offset=0):
    return time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(now + offset))


def usage(tokens):
    return {"input_tokens": 3, "cache_creation_input_tokens": 1200, "cache_read_input_tokens": max(0, tokens - 1203), "output_tokens": 240}


def you(text, offset=0):
    lines.append({"type": "user", "timestamp": at(offset), "message": {"content": text}})


def say(text, tokens=None, offset=0):
    msg = {"model": "claude-opus-5-5", "content": [{"type": "text", "text": text}]}
    if tokens:
        msg["usage"] = usage(tokens)
    lines.append({"type": "assistant", "timestamp": at(offset), "message": msg})


def ended(offset=0):
    lines.append({"type": "system", "subtype": "turn_duration", "timestamp": at(offset)})


if what == "context":
    you(prompt)
    say("Did it.\n\n✅ Safe to close", 200_000 * (arg or 40) // 100, 1)
    ended(1)
elif what == "compact":
    lines.append({"type": "system", "subtype": "compact_boundary", "content": "Conversation compacted", "timestamp": at(), "compactMetadata": {"trigger": "manual", "preTokens": 152_345}})
    lines.append({"type": "user", "isCompactSummary": True, "isVisibleInTranscriptOnly": True, "timestamp": at(), "message": {"role": "user", "content": "This session is being continued from a previous conversation that ran out of context. The summary below covers the earlier portion of the conversation.\n\nSummary:\n1. Primary Request and Intent:\n   The user asked to fix the build.\n\n2. Key Technical Concepts:\n   - Tauri, React, Rust"}})
    you("carry on", 1)
    say("Picking up where it left off: the build passes now.\n\n✅ Safe to close", 9_800, 2)
    ended(2)
elif what == "limit":
    resets = time.localtime(now + 60 * (arg if arg is not None else 120))
    clock = time.strftime("%I:%M%p", resets).lstrip("0").lower().replace(":00", "")
    untimed = {"open": "Claude usage limit reached.", "codex": "■ You've hit your usage limit. Upgrade to Pro."}
    said = untimed.get(" ".join(words[1:]), f"You've hit your session limit · resets {clock}")
    you(prompt)
    say("Starting on the migration.", 120_000, 1)
    lines.append({"type": "assistant", "timestamp": at(2), "isApiErrorMessage": True, "error": "rate_limit", "message": {"model": "<synthetic>", "content": [{"type": "text", "text": said}]}})
    print(said)
elif what == "halt":
    you(prompt)
    lines.append({"type": "assistant", "timestamp": at(1), "message": {"model": "claude-opus-5-5", "usage": usage(64_000), "content": [{"type": "tool_use", "id": f"toolu_h{stamp}", "name": "Bash", "input": {"command": "npm run e2e"}}]}})
    cut = "[Request interrupted by user for tool use]"
    lines.append({"type": "user", "timestamp": at(4), "message": {"content": [{"type": "tool_result", "tool_use_id": f"toolu_h{stamp}", "is_error": True, "content": cut}]}})
    lines.append({"type": "user", "timestamp": at(4), "message": {"content": [{"type": "text", "text": cut}]}})

with open(log, "a") as f:
    for line in lines:
        f.write(json.dumps(line) + "\n")
