# Third-party notices

Observatory is Apache-2.0 (see `LICENSE`). Some of its code is copied or closely adapted from the
projects below, under their own licenses. Each adapted file or function says where it came from in a
comment.

## Orca

Copyright (c) 2026 Lovecast Inc. Licensed under the MIT License (text below).

Adapted in the Read view:

- `src/nebula/readerTurns.ts`, `Stamp` and `WorkedFor` in `src/components/Reader.tsx`: message times
  and "Worked for" turn folding, from `src/shared/native-chat/transcript/turns/native-chat-quiet-turns.ts`,
  `src/shared/native-chat/transcript/messages/native-chat-message-time.ts`,
  `src/renderer/src/components/native-chat/messages/rows/NativeChatMessageTimestamp.tsx` and
  `src/renderer/src/components/native-chat/conversation/turns/NativeChatWorkingStatus.tsx`.
- `stepsSentence` and `stepTook` in `src/nebula/transcript.ts`, `Steps` in `src/components/Reader.tsx`:
  step sentences and command exit codes and times, from
  `src/renderer/src/components/native-chat/tools/runs/native-chat-tool-run-label.ts`,
  `src/renderer/src/components/native-chat/tools/runs/NativeChatToolRun.tsx` and
  `src/renderer/src/components/native-chat/tools/lines/NativeChatToolAnnotations.tsx`.
- `src/nebula/readerDiff.ts`, `DiffCard` and `TurnFiles` in `src/components/Reader.tsx`, and the diff
  colours in `src/styles.css`: from `src/shared/native-chat/tools/native-chat-edit-model.ts`,
  `src/renderer/src/components/native-chat/tools/diffs/NativeChatDiffCard.tsx`,
  `src/renderer/src/components/native-chat/tools/diffs/NativeChatTurnDiffRollup.tsx` and
  `src/renderer/src/assets/main.css`.
- `diffPatch` in `src/nebula/readerDiff.ts`, `src/components/reader/DiffBody.tsx`,
  `src/components/reader/diffLib.ts`, `src/components/reader/diffWarm.ts`,
  `src/components/reader/diffs.css`, and `DiffCard` and `FileRow` in
  `src/components/reader/Diffs.tsx`: the coloured diff body, line numbers only where the hunks'
  places are known, its worker pool, loading the grammar as a diff is about to open, plain rows
  when it can't, and a changed file's kind, old name and type, from
  `src/renderer/src/components/native-chat/tools/diffs/NativeChatDiffCardBody.tsx`,
  `native-chat-edit-file-diff.ts`, `native-chat-diff-worker-pool.ts`, `NativeChatDiffCard.tsx` and
  `src/renderer/src/components/native-chat/files/NativeChatFileCard.tsx`.
- `src/nebula/readerFiles.ts` and `useTurnFiles` in `src/components/reader/Diffs.tsx`: a turn's
  files with its subagents' edits counted in, one row per file however its path is written, and
  a moved file's row following it (`src/shared/native-chat/tools/native-chat-turn-diffs.ts`,
  `src/renderer/src/components/native-chat/tools/diffs/use-native-chat-turn-diffs.ts`).
- `src/nebula/codeBlocks.ts`, `codeHeader` in `src/components/Reader.tsx` and `highlightWhenSeen` in
  `src/nebula/highlight.ts`: code block headers and the HTML preview, from
  `src/renderer/src/components/native-chat/markdown/code/NativeChatCodeBlock.tsx`,
  `src/renderer/src/components/native-chat/markdown/code/NativeChatHtmlPreview.tsx` and
  `src/renderer/src/lib/inert-html-frame-head.ts`.
- `src-tauri/src/claude_models.rs`, `src/nebula/modelCatalog.ts` and
  `src/components/reader/EffortSteps.tsx`: asking Claude Code for its models, folding the older
  ones, and the effort steps, from
  `src/shared/agent-session/options/model-catalog/claude-model-list-probe.ts`,
  `src/shared/agent-session/options/model-catalog/legacy-agent-models.ts` and
  `src/renderer/src/components/native-chat/session/options/controls/NativeChatEffortSlider.tsx`.
- `TurnRail` in `src/components/Reader.tsx` and its styles: from
  `src/renderer/src/components/native-chat/viewport/rail/NativeChatMessageRail.tsx`.
- `thoughtLine` in `src/nebula/transcript.ts` and `Thought` in `src/components/Reader.tsx`: from
  `src/shared/native-chat/transcript/row-content/native-chat-reasoning-row.ts` and
  `src/renderer/src/components/native-chat/messages/reasoning/NativeChatReasoningRow.tsx`.
- `src/nebula/readerTodos.ts`, `TodoList` and `DockedTodos` in `src/components/Reader.tsx`: from
  `src/renderer/src/components/native-chat/tools/tasks/NativeChatTaskList.tsx` and
  `src/renderer/src/components/native-chat/tools/tasks/NativeChatDockedTaskList.tsx`.
- `src/nebula/pickers.ts`: slash command descriptions (data) and file matching, from
  `src/renderer/src/components/native-chat/composer/pickers/native-chat-slash-command-descriptions.ts`
  and `src/renderer/src/components/native-chat/composer/pickers/use-native-chat-mention-files.ts`.
- `galleryFiles` in `src/components/reader/Enlarged.tsx`: from
  `src/renderer/src/components/native-chat/media/images/gallery/NativeChatImageGallery.tsx`.
- `src/nebula/linkPreview.ts`, `src-tauri/src/link_preview.rs` and `LinkPeek` in
  `src/components/Reader.tsx`: from `src/renderer/src/components/native-chat/links/previews/`.
- `src/nebula/mediaPlace.ts` and `ThreadVideo` in `src/components/Reader.tsx`: from
  `src/renderer/src/components/editor/document-media/MediaViewer.tsx`.
- `src/nebula/subagents.ts`, `SubagentRow`, `SubagentSheet` and `trapTab` in
  `src/components/Reader.tsx`, and their styles: subagent rows and the sheet, from
  `src/renderer/src/components/native-chat/subagents/NativeChatSubagentRun.tsx`,
  `src/renderer/src/components/native-chat/subagents/NativeChatSubagentHead.tsx`,
  `src/renderer/src/components/native-chat/subagents/NativeChatSubagentSheet.tsx`,
  `src/renderer/src/components/native-chat/subagents/NativeChatSubagentSheetHeader.tsx`,
  `src/renderer/src/components/native-chat/subagents/native-chat-subagent-sheet-tab.ts` and
  `src/shared/native-chat/transcript/subagents/native-chat-subagent-group-header.ts`.
- `src/nebula/messageFold.ts` and `LongWords` in `src/components/reader/SentBody.tsx`: a long
  message of yours shown by its first lines, decided from its text, dropped when it fits, and
  opened by Find, from `src/shared/native-chat/transcript/folding/native-chat-user-message-fold.ts`
  and `src/renderer/src/components/native-chat/messages/rows/NativeChatUserMessageFold.tsx`.
- `src/nebula/railTicks.ts` and the list of every message in `src/components/reader/TurnRail.tsx`:
  a long thread's rail drawn as the ticks that fit, spread from first to last, with all its
  messages listed beside it (the sampling and the idea of the list, from
  `src/renderer/src/components/native-chat/viewport/rail/native-chat-message-rail-items.ts` and
  `NativeChatRailSearch.tsx`; the list here is the app's own menu).


Adapted elsewhere:

- `src-tauri/src/team/` and `src/components/reader/TeamRoster.tsx`: agents on one machine starting
  each other and passing messages, a message never typed into a thread but pointed to once it's
  idle, a worker that exits without reporting told on to its coordinator, the skill that teaches
  it, and the roster of workers (the design of `src/main/runtime/orchestration/`,
  `src/cli/skills/guides/orchestration.md` and
  `src/renderer/src/components/native-chat/tools/tasks/dock/WorkerDockRoster.tsx`; no task graph,
  schema or decision gates were taken).
- `src/components/reader/ContextGauge.tsx` and `src/nebula/contextGauge.ts`: the reply box's
  context ring, its label and hover card, opening and closing on a delay, not taking focus
  (`src/renderer/src/components/native-chat/usage/NativeChatContextUsageRing.tsx`,
  `native-chat-context-usage-answer.ts`).
- `src/components/reader/LimitCard.tsx` and `src/nebula/limitCard.ts`: the usage-limit card's
  words, Continue once the limit resets, and Continue after a stopped turn
  (`src/renderer/src/components/native-chat/usage/NativeChatUsageLimitCard.tsx`,
  `native-chat-usage-limit-row-words.ts`, `native-chat-usage-limit-dock-state.ts`,
  `NativeChatInterruptedContinue.tsx`).
- `src/nebula/readerView.ts`: the Read view's loading, error, empty and ready states, keeping what's
  on screen through a retryable error
  (`src/renderer/src/components/native-chat/session/status/native-chat-view-state.ts`).
- `src/nebula/follow.ts` and `src/components/reader/useReaderScroll.ts`: following the end of a
  thread, left only by an upward scroll of the reader's, the app's own scrolls marked with where
  they land, and the input read before its scroll
  (`src/renderer/src/components/native-chat/viewport/scroll/native-chat-autoscroll.ts`,
  `native-chat-reader-scroll-input.ts`, `use-native-chat-transcript-scroll.ts`,
  `src/renderer/src/lib/list-interaction/virtualized-scrolling/programmatic-scroll-marks.ts`).
- `src/nebula/readingPosition.ts`: a thread's reading place, by its row and how far into it
  (`src/renderer/src/components/native-chat/viewport/navigation/use-native-chat-reading-position.ts`).
- `src/components/reader/useDockInset.ts`: the scroller reaching on behind the reply box
  (`src/renderer/src/components/native-chat/viewport/scroll/use-native-chat-viewport-inset.ts`,
  `src/renderer/src/components/native-chat/appearance/native-chat-appearance.css`).
- `src/components/reader/useNewRows.ts` and `src/nebula/readmark.ts`: the New line above rows that
  came or grew while the reader was away
  (`src/renderer/src/components/native-chat/viewport/new-rows/`).
- `src/components/reader/useTurnLeave.ts`: a finished turn's rows fading, then closing
  (`src/renderer/src/components/native-chat/conversation/turns/use-native-chat-quiet-turn-leave.ts`,
  `src/renderer/src/assets/main.css`).
- `src/components/reader/StepOutput.tsx`: a step's whole output read on request, with a note
  when it's cut and a line when it can't be read
  (`src/renderer/src/components/native-chat/tools/lines/NativeChatToolOutput.tsx`).
- `src/nebula/transcript.ts` (`stepCounts`) and `src/components/reader/Steps.tsx`: failed and
  interrupted calls counted apart, the check only once a run settled with every call working,
  and a folded failure's last line (`src/renderer/src/components/native-chat/tools/runs/`,
  `src/renderer/src/components/native-chat/tools/tasks/NativeChatBackgroundTaskRun.tsx`).
- `src-tauri/src/step_output.rs` (`opened_pr`) and `src/components/reader/OpenedPr.tsx`: a pull
  request a `gh pr create` printed, and its row at the turn's end
  (`src/shared/native-chat/tools/native-chat-opened-pull-requests.ts`,
  `src/renderer/src/components/native-chat/tools/pull-requests/`).
- `src/nebula/fileLinks.ts`: file paths with a line and column (`a.ts:12:5`, `#L10C5`, `file:`
  links) in replies and steps (`src/renderer/src/components/native-chat/links/actions/native-chat-file-link.ts`,
  `src/renderer/src/components/native-chat/markdown/native-chat-markdown-file-destinations.ts`).
- `src/nebula/drafts.ts`: saving reply-box drafts a moment after typing stops and again as the
  window goes, with removals written at once so a sent draft can't come back
  (`src/renderer/src/components/native-chat/drafts/native-chat-composer-draft-persistence.ts`,
  `native-chat-composer-draft-journal.ts`).
- `src/nebula/pastes.ts`, `src-tauri/src/pastes.rs` and `src/components/reader/Pastes.tsx`: a long
  paste saved as a file and sent as an `@` path, its chip and the not-saved state
  (`src/renderer/src/components/native-chat/paste/`).
- `src/nebula/promptHistory.ts`: ↑ through what you sent, rebuilt from the transcript, and which
  user turns a harness put in (`src/renderer/src/components/native-chat/drafts/native-chat-sent-prompt-history.ts`,
  `src/shared/agent-session/journal/harness-injected-user-turns.ts`).
- `src/nebula/hiddenChars.ts`: which invisible characters a paste or quote loses, and what's kept
  in context, with the note's words (`src/shared/text/prompt-hidden-characters.ts`).
- `src/nebula/steer.ts`, `src/components/reader/useChordHeld.ts`, `Composer.tsx` and `Queue.tsx`:
  steering a working thread or queueing for its turn's end, the chord that does the other, Send
  relabelled while the modifier is held, the Esc ladder, the double-click guard on Send and Stop,
  and the queue's Send now, reorder, inline edit, header and Send all
  (`src/renderer/src/components/native-chat/composer/`, `src/shared/native-chat/input/composer/use-native-chat-steer-chord-preview.ts`,
  `src/renderer/src/components/native-chat/queue/`).
- `src/nebula/approvals.ts` and `src/components/reader/Answered.tsx`: turning a permission prompt
  down with your own words, and an answered prompt as one line
  (`src/renderer/src/components/native-chat/prompts/`).
- `src/nebula/termDraft.ts`: refusing to take unsent terminal text holding a folded paste or
  picture (`src/renderer/src/components/native-chat/drafts/use-native-chat-terminal-draft-pickup.ts`).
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
- `src/nebula/issues.ts`: the issue and pull request link pattern, and starting a task from a
  pasted link or `#123` (`src/shared/github/repositories/links.ts`,
  `src/renderer/src/components/new-workspace/source-search/`).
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
- `src/nebula/markup.ts`: the marked-up screenshot's pixel budget, one uniform scale so marks stay
  on what they point at (`src/renderer/src/components/browser-pane/annotate/capture/markup-screenshot-compose.ts`).
- `src/nebula/mermaid.ts`: the sanitizer settings for Mermaid's SVG
  (`src/renderer/src/components/editor/diagrams/mermaid-sanitize.ts`).
- `src/nebula/quickCommands.ts`, `src/components/QuickMenu.tsx` and
  `src/components/SettingsQuick.tsx`: quick commands, their two kinds, Enter or not, scope by
  project, and the menu that lists a project's first (`src/shared/terminal/quick-commands/`,
  `src/renderer/src/components/terminal-quick-commands/`,
  `src/renderer/src/components/tab-bar/quick-commands/TabBarQuickCommandsMenuContent.tsx`).
- `src-tauri/src/gh/review.rs` and `src/nebula/prReview.ts`: the review threads query, resolving a
  thread, and auto-merge's path through a merge queue in a repo with auto-merge off
  (`src/main/github/client/fetch/pr-review-threads-query.ts`,
  `src/main/github/client/fetch/pr-conversation-response.ts`,
  `src/main/github/client/update/resolve-review-thread.ts`,
  `src/main/github/client/merge/pr-auto-merge.ts`).
- `src/components/ProjectPageRows.tsx`: a project setting that follows the app-wide default,
  shown as "Use global (…)" first in its picker with the default named under it
  (`src/renderer/src/components/settings/repository/worktrees/RepositoryWorktreeDefaultsSection.tsx`,
  `src/renderer/src/components/settings/page/setting-ownership.ts`).
- `src-tauri/src/files.rs`: quick open's ranking, files opened lately first in the order they
  were opened, then the rest by match (`file-actions/quick-open/quick-open-history-ranking.ts`).
- `src-tauri/src/convo_search_said.rs`: a search hit's lead-in, trimmed to a word's start
  (`src/renderer/src/components/right-sidebar/ai-vault/search/AiVaultSearchEvidence.tsx`).
- `src/styles.css`: the motion timings and the hover, selected and keyboard-cursor shading
  (`src/renderer/src/assets/main.css`).
- `src/components/Canvas.tsx` and `src/components/canvas.css`: panes as hairline rounded cards
  with gaps between them, only the focused card's border brightened and a lone card's hidden
  (`src/renderer/src/assets/terminal.css`), and the empty split pane's short list of what to open
  in it (`src/renderer/src/components/tab-group/landing/SplitPaneLanding.tsx`).
- `src/nebula/animationClock.ts`: one clock for looping status animations, and stopping them out
  of sight (`src/renderer/src/components/ui/shared-animation-clock.ts`, `src/renderer/src/assets/main.css`).
- `src/nebula/statusShape.ts` and `src/components/StatusDot.tsx`: a shape for each status as well
  as a color (`src/renderer/src/components/sidebar/workspace-card/surface/StatusIndicator.tsx`).
- `src/components/SessionRow.tsx`: the status dot that turns into its action on hover or focus
  (`src/renderer/src/components/sidebar/workspace-card/surface/WorktreeCardStatusSlot.tsx`).
- `src/nebula/continuation.ts`: continuing a thread in another agent, which agents to offer and
  the continuation prompt's wording (`src/renderer/src/components/agent-session-continuation/agent-session-continuation-selection.ts`,
  `src/shared/agent-session/conversation-context/agent-session-continuation.ts`).
- `src-tauri/src/agent_cli.rs` and `src/components/AgentCliUpdate.tsx`: agent CLI updates, how
  each CLI's install is recognized and updated, its output as plain text, the update card, the
  failed-update dialog and its red chip (`src/main/agent-cli-update/agent-cli-update-agents.ts`,
  `src/main/agent-cli-update/agent-cli-updater-output.ts`,
  `src/renderer/src/components/agent-cli-update/`,
  `src/renderer/src/components/agent-command-failure/AgentCommandFailedChip.tsx`).
- `src/components/Palette.tsx`: the key-hint footer, live status and short ages on thread rows,
  and highlighted matches (`src/renderer/src/components/worktree-jump/worktree-jump-palette-surface.tsx`,
  `src/renderer/src/components/cmd-j/palette-live-status.tsx`, `src/renderer/src/components/cmd-j/palette-session-age.ts`).
- `src/nebula/machineHealth.ts` and `src-tauri/src/machine_window.rs`: a machine's connection
  states, with only a verdict of down getting the warning look
  (`src/renderer/src/runtime/hosts/connections/runtime-host-connection-state.ts`), and
  `src/components/StatusMachines.tsx`: the status-bar segment with a row and a reconnect per host
  (`src/renderer/src/components/status-bar/host-connections/SshStatusSegment.tsx`).
- `src/nebula/settingsSearch.ts` and `src/nebula/settingsTarget.ts`: ranking settings by where the
  query lands, and opening Settings at one row, waiting for it to mount and tinting it
  (`src/renderer/src/components/settings/search/settings-search.ts`,
  `src/renderer/src/components/settings/navigation/settings-deep-link-target-watcher.ts`,
  `src/renderer/src/components/settings/section-layout/settings-target-highlight.ts`).
- `src/components/AppRail.tsx`: a 40px rail of the app's pages at the window's edge
  (`src/renderer/src/components/app-rail/app-rail-layout.ts`), and `src/components/InboxFeed.tsx`:
  an inbox row's layout, its face, title with kind and age, one line of what it says and a muted
  line of where it lives, its actions over the age on hover
  (`src/renderer/src/components/activity/inbox/ActivityInboxRow.tsx`).
- `src/nebula/remote.ts` and `src/components/MachineTag.tsx`: one list across machines, where a
  project on both is one project with its threads tagged by machine, and a lost machine's rows
  stay from what was last seen (`src/shared/sidebar-list/hosts/host-section-rows.ts`,
  `src/renderer/src/components/sidebar/worktree-list/rows/project-header-host-context.ts`,
  `docs/site/content/docs/model/worktrees.mdx`).
- `src/nebula/runOn.ts` and `src/components/RunOnField.tsx`: New task's Run on picker, where a
  machine that can't run yet keeps its place with its state and a Retry, and a project a machine
  lacks offers to be cloned there or pointed at a folder that's there
  (`src/renderer/src/components/new-workspace/run-target/RunTargetCombobox.tsx`,
  `src/renderer/src/components/new-workspace/run-target/RunTargetRowActions.tsx`,
  `src/renderer/src/components/new-workspace/project-location/SetProjectLocationDialog.tsx`).
- `src/components/SettingsKit.tsx` and `src/styles.css`: a group of settings as a rounded card
  with its title above it and hairlines between rows, its body set a pixel under the card's
  border (`src/renderer/src/components/settings/section-layout/SettingsGroup.tsx`).

## @pierre/diffs

The Read view draws diffs with `@pierre/diffs` (and the `@pierre/patches`, `@pierre/theme` and
`@pierre/theming` packages it uses), loaded when a diff first opens. Copyright 2025 Pierre
Computer Company. Licensed under the Apache License, Version 2.0, the same license as Observatory
(see `LICENSE` for its text); the packages are used unmodified from npm. It colours code with
Shiki (MIT, Copyright (c) 2021 Pine Wu, Copyright (c) 2023 Anthony Fu), whose grammars keep their own licenses in
`node_modules/@shikijs/langs`.

```
Copyright 2025 Pierre Computer Company

Licensed under the Apache License, Version 2.0 (the "License"); you may not use
this file except in compliance with the License. You may obtain a copy of the
License at http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software distributed
under the License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR
CONDITIONS OF ANY KIND, either express or implied. See the License for the
specific language governing permissions and limitations under the License.
```

## Orca license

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

## Agent icons

The SVGs in `src/vendor/agent-icons` come from [Lobe Icons](https://github.com/lobehub/lobe-icons), @lobehub/icons-static-svg 1.107.0. [MIT license](src/vendor/agent-icons/LICENSE).

## Connector icons

The SVGs in `src/vendor/app-icons` come from [Simple Icons](https://github.com/simple-icons/simple-icons) 16.42.0, coloured with the brand colour it lists, but for Gmail's, which is drawn in its own colours. [CC0 1.0](src/vendor/app-icons/LICENSE.md). The logos are their owners' trademarks, shown only to say which app a connector uses.
