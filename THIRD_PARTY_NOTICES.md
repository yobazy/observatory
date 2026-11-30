# Third-party notices

Parts of Observatory are adapted from other projects. Each adapted file says so in a comment naming
the source path.

## Orca

https://github.com/stablyai/orca, used under the MIT License:

- `src/nebula/launch.ts` and `src-tauri/src/trust.rs`: the per-agent launch table and the
  folder-trust preflight (`src/shared/agent-launch/`, `src/main/agent-launch/trust/`).
- `src/nebula/programStatus.ts`: the OSC 7501 scanner, its reply, and the precedence, freshness
  and interrupt rules (`src/shared/program-status/`, `src/shared/agent-status/`,
  `src/main/agent-hooks/server/program-status/hook-precedence.ts`).
- `src/nebula/workerReport.ts`: the shape of a worker's done report, stop-reason escalation and
  ask/reply through turn-end delivery (`src/main/runtime/orchestration/`).
- `src/nebula/cleanupPolicy.ts` and `src-tauri/src/cleanup.rs`: the worktree cleanup policy and
  its removal guards (`src/shared/workspace-cleanup/workspace-cleanup-policy.ts`,
  `src/main/workspaces/removal/`).
- `src/nebula/drafting.ts` and `src-tauri/src/drafting.rs`: commit and PR message drafting, its
  diff budget and reply parsing (`src/main/text-generation/`).
- `src-tauri/src/pick.js` and `src/nebula/pickPayload.ts`: the element pick's selector, styles,
  accessibility, React chain, redaction and caps (`src/main/browser/element-grab/`,
  `src/shared/browser/element-grab/browser-grab-types.ts`).
- `src/nebula/miniBoard.ts` and `src/nebula/resets.ts`: the board's lanes and the reset
  countdown's format and limit-line parsing (`src/renderer/src/components/dashboard/board/`,
  `src/main/rate-limits/`, `src/shared/agent-usage/rate-limits/`).
- `src-tauri/src/workspace_hooks.rs`: per-project worktree setup and archive scripts
  (`src/main/workspace-hooks/`), and `scripts/max-lines.mjs`, the idea of a max-lines ratchet
  (`config/scripts/static-analysis/ratchets/`).
- `src-tauri/src/status_hooks.rs`: the set of extra Claude Code hook events
  (`src/main/claude/hooks/claude-managed-hook-events.ts`).

```
MIT License

Copyright (c) 2026 Lovecast Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
