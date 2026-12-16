#!/usr/bin/env python3
"""Two turns of work for the sandbox's fake agent (fake-agent.sh, "steps"),
written as Claude Code logs them: one Stop cut short, then one with a long
command output, a failed lint, an MCP call and a `gh pr create` that printed
its PR. For seeing the Read view's steps without a real model. With
"working", a third turn follows, still under way: five runs of steps, the
third with a failed lint, the last a command still running, for the
"› N earlier steps" fold; "working-done" ends that turn, appending the
command's result and a reply (fake-agent.sh's "working" does, 90 s later).

usage: fake-steps.py <log.jsonl> <prompt> <checkout> [working | working-done <stamp>]"""
import json
import sys
import time

log, prompt, cwd = sys.argv[1], sys.argv[2], sys.argv[3]
working = sys.argv[4:5] == ["working"]
ending = sys.argv[4:5] == ["working-done"]
lines = []


def at(offset):
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.time() - 120 + offset))


def you(t, text):
    lines.append({"type": "user", "timestamp": at(t), "message": {"content": text}})


def calls(t, *uses):
    blocks = [{"type": "tool_use", "id": i, "name": n, "input": inp} for i, n, inp in uses]
    lines.append({"type": "assistant", "timestamp": at(t), "message": {"content": blocks}})


def results(t, *res):
    blocks = [{"type": "tool_result", "tool_use_id": i, "is_error": bad, "content": out} for i, bad, out in res]
    lines.append({"type": "user", "timestamp": at(t), "message": {"content": blocks}})


def say(t, text):
    lines.append({"type": "assistant", "timestamp": at(t), "message": {"content": [{"type": "text", "text": text}]}})


stamp = str(int(time.time()))

if ending:
    stamp = sys.argv[5]
    results(120, (f"toolu_w{stamp}8", False, "12 passed"))
    say(121, "Lint is clean now and every check passes.\n\n✅ Safe to close")
    lines.append({"type": "system", "subtype": "turn_duration", "timestamp": at(121)})
    with open(log, "a") as f:
        f.writelines(json.dumps(line) + "\n" for line in lines)
    sys.exit(0)
cut = "[Request interrupted by user for tool use]"

# A turn you stopped while a command ran.
you(0, "run the slow check")
calls(2, (f"toolu_r{stamp}", "Read", {"file_path": f"{cwd}/README.md"}), (f"toolu_s{stamp}", "Bash", {"command": "npm run e2e"}))
results(3, (f"toolu_r{stamp}", False, "# sandbox"))
results(9, (f"toolu_s{stamp}", True, cut))
lines.append({"type": "user", "timestamp": at(9), "message": {"content": [{"type": "text", "text": cut}]}})

# A turn that ran the tests, failed the lint, and opened a PR.
you(20, prompt)
say(22, "Running the checks first.")
tests = "\n".join(f"ok {i} - cart {['adds', 'removes', 'totals', 'applies a code'][i % 4]} ({i % 7 + 1}ms)" for i in range(1, 241))
calls(
    23,
    (f"toolu_t{stamp}", "Bash", {"command": "npm test"}),
    (f"toolu_l{stamp}", "Bash", {"command": "npm run lint"}),
    (f"toolu_m{stamp}", "mcp__github__get_issue", {"owner": "acme", "repo": "storefront", "issue_number": 12}),
)
results(
    41,
    (f"toolu_t{stamp}", False, f"> storefront@1.0.0 test\n> node --test\n\n{tests}\n\n# tests 240\n# pass 240\n# fail 0"),
    (f"toolu_l{stamp}", True, "Exit code 1\n> storefront@1.0.0 lint\n> eslint src\n\nsrc/cart.ts\n  12:5  error  'total' is never reassigned. Use 'const' instead  prefer-const\n\n1 problem (1 error, 0 warnings)"),
    (f"toolu_m{stamp}", False, '{"number": 12, "title": "Cart total ignores codes", "state": "open"}'),
)
calls(45, (f"toolu_p{stamp}", "Bash", {"command": "git push -u origin HEAD && gh pr create --fill"}))
results(52, (f"toolu_p{stamp}", False, "branch 'fix-cart' set up to track 'origin/fix-cart'.\n\nCreating pull request for fix-cart into main in acme/storefront\n\nhttps://github.com/acme/storefront/pull/57\n"))
say(55, "Opened the PR. The tests pass; lint flags `src/cart.ts:12:5`, which isn't in this checkout. Notes are in `README.md:1`.\n\n✅ Safe to close")
lines.append({"type": "system", "subtype": "turn_duration", "timestamp": at(55)})

if working:
    you(60, "make the total a const and run every check again")
    say(62, "Reading the cart code first.")
    k = f"w{stamp}"
    calls(63, (f"toolu_{k}1", "Read", {"file_path": f"{cwd}/README.md"}), (f"toolu_{k}2", "Grep", {"pattern": "total"}), (f"toolu_{k}3", "Glob", {"pattern": "src/**/*.ts"}))
    results(64, (f"toolu_{k}1", False, "# sandbox"), (f"toolu_{k}2", False, "src/cart.ts:12"), (f"toolu_{k}3", False, "src/cart.ts"))
    say(65, "The total is reassigned in one place; making it a const.")
    calls(66, (f"toolu_{k}4", "Edit", {"file_path": f"{cwd}/README.md", "old_string": "# sandbox", "new_string": "# sandbox\n\nThe total is a const."}))
    results(67, (f"toolu_{k}4", False, "The file has been updated."))
    say(68, "Now the checks.")
    calls(69, (f"toolu_{k}5", "Bash", {"command": "npm test"}), (f"toolu_{k}6", "Bash", {"command": "npm run lint"}))
    results(80, (f"toolu_{k}5", False, "# tests 240\n# pass 240\n# fail 0"), (f"toolu_{k}6", True, "Exit code 1\n> eslint src\n\nsrc/cart.ts\n  14:3  error  'total' is constant  no-const-assign\n\n1 problem (1 error, 0 warnings)"))
    say(82, "Lint fails on the reassignment; fixing it.")
    calls(84, (f"toolu_{k}7", "Bash", {"command": "npm run lint -- --fix"}))
    results(88, (f"toolu_{k}7", False, "1 problem fixed"))
    say(89, "Lint is clean. Running the end-to-end tests.")
    calls(90, (f"toolu_{k}8", "Bash", {"command": "npm run e2e"}))
    print(stamp)

with open(log, "a") as f:
    for line in lines:
        f.write(json.dumps(line) + "\n")
