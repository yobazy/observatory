# What to take from Orca and Pi

Researched 2026-12-27. Nothing here is built or decided. [killer-feature.md](killer-feature.md) covers why
people choose these tools. This covers what's in their code and interface that Observatory could use.

Read at: Orca 1.4.324 ([8a116fef](https://github.com/stablyai/orca/tree/8a116fef4218a44026416c83ed3ed09ff081945e)),
Pi 1.12.0 ([295ba95e](https://github.com/earendil-works/pi/tree/295ba95efc37a1096fe9aea1f6ee518447968008)), and
Pi Roam, whose source is public in Pi's repo under `apps/roam`.

## In short

- Observatory already has most of what these apps have. The gaps are mostly small and everyday: a
  notification that opens its thread, find in the terminal, a proper review page.
- The biggest lesson from Orca is about **messages that get lost**. It checks that a message went in and tries
  again. We wait a fixed time and hope.
- **Pi support has a bug today.** We watch Pi's old, abandoned package, so its updates never show.
- Orca hasn't solved the force quit that stops the Mac's threads either. It has an open bug for the same thing.
- For builds and memory, ours is ahead. I found no build queue in Orca.

## The list

Ranked by how much you'd notice against the effort. **S** is one small pull request, **M** a story, **L**
several stories. "Notice" is a judgement.

| # | Idea | From | Notice | Size |
| --- | --- | --- | --- | --- |
| 1 | [Click a notification to open its thread](#1-click-a-notification-to-open-its-thread) | Orca | High | M |
| 2 | [Messages that surely arrive](#2-messages-that-surely-arrive) | Orca | High | M |
| 3 | [Stop also holds the queue](#3-stop-also-holds-the-queue) | Pi, Roam | High | S |
| 4 | [A review page that's easier to read](#4-a-review-page-thats-easier-to-read) | Orca, Roam | High | S to M |
| 5 | [Find in the terminal](#5-find-in-the-terminal) | Orca | Medium | S |
| 6 | [Fix Pi's updates, usage and "done"](#6-fix-pis-updates-usage-and-done) | Pi | High with Pi | S |
| 7 | [Threads survive a force quit](#7-threads-survive-a-force-quit) (decided: leave it) | Orca | High, rarely | M |
| 8 | [Load earlier messages](#8-load-earlier-messages) | Roam | High in long threads | M |
| 9 | [Re-run failed checks](#9-re-run-failed-checks) | Orca | Medium | S |
| 10 | [Read Pi threads as conversations](#10-read-pi-threads-as-conversations) | Pi | Very high with Pi | M to L |
| 11 | [Reopen a closed tab, and jump between recent ones](#11-reopen-a-closed-tab-and-jump-between-recent-ones) | Orca | Medium | S |
| 12 | [Check the connection on waking](#12-check-the-connection-on-waking) | Orca | Medium | S |
| 13 | [What a thread has cost, beside the context ring](#13-what-a-thread-has-cost-beside-the-context-ring) | Pi, Roam | Medium | S to M |
| 14 | [Review only what's new since last time](#14-review-only-whats-new-since-last-time) | Pi, Roam | High | M |
| 15 | [Mute a thread, mark one unread](#15-mute-a-thread-mark-one-unread) | Orca | Medium | S to M |
| 16 | [Say which private files a delete takes](#16-say-which-private-files-a-delete-takes) | Orca | Rare, matters | S |
| 17 | [A right-click menu in the terminal](#17-a-right-click-menu-in-the-terminal) | Orca | Medium | S |
| 18 | [Carry on after a restart](#18-carry-on-after-a-restart) | Orca | High, rarely | M |
| 19 | [Fast drawing comes back after a graphics reset](#19-fast-drawing-comes-back-after-a-graphics-reset) | Orca | Low | S |
| 20 | [Go easier on GitHub and git](#20-go-easier-on-github-and-git) | Orca | Medium with many threads | S to M |
| 21 | [Find a file when its path is slightly wrong](#21-find-a-file-when-its-path-is-slightly-wrong) | Roam | Medium | S to M |
| 22 | [One terminal size across devices](#22-one-terminal-size-across-devices) | Roam | High with Mac and phone | M |
| 23 | [Redraw less with many threads](#23-redraw-less-with-many-threads) | Orca | Unknown: measure | M to L |
| 24 | [Go back to an earlier message](#24-go-back-to-an-earlier-message) | Both | High | L |
| 25 | [An account per project](#25-an-account-per-project) | Orca's most wanted | High with two accounts | L |

[Smaller ones](#smaller-ones) follow.

## The best ten

### 1. Click a notification to open its thread

- **What:** a banner says a thread needs you. Clicking it opens that thread.
- **Theirs:** Orca ties each banner to its worktree and pane
  ([`native-notification-delivery.ts`](https://github.com/stablyai/orca/blob/8a116fef4218a44026416c83ed3ed09ff081945e/src/main/ipc/notifications/native-notification-delivery.ts#L104)).
- **Ours:** a banner is only a title and text (`src/nebula/notify.ts:117`). A click brings the app forward,
  wherever you left it. The phone and web already open the thread. LATER.md notes the same limit for pipelines.
- **Size:** M. The Tauri plugin doesn't report clicks on the Mac, so this needs a little native code.
- **Risk:** low. It has to be tried on a real, signed Mac build.

### 2. Messages that surely arrive

- **What:** the app checks that a message went in, and presses Enter again if it's still sitting in the box.
  These are four small parts of one change:
  1. Press Enter again while our text is still in the box, and never into a question
     ([`held-agent-prompt-retries.ts`](https://github.com/stablyai/orca/blob/8a116fef4218a44026416c83ed3ed09ff081945e/src/main/runtime/terminal/input/held-agent-prompt-retries.ts#L15)).
  2. After waking an agent, wait until its input box is drawn
     ([`draft-paste-ready-scanner.ts`](https://github.com/stablyai/orca/blob/8a116fef4218a44026416c83ed3ed09ff081945e/src/shared/agent-launch/startup/readiness/draft-paste-ready-scanner.ts#L38)).
  3. After a long paste, wait for `[Pasted text #1]` to show before Enter
     ([`claude-pasted-text-chip.ts`](https://github.com/stablyai/orca/blob/8a116fef4218a44026416c83ed3ed09ff081945e/src/shared/agent-launch/startup/claude-pasted-text-chip.ts#L5)).
  4. Take escape characters out of the text, since they'd act as keys
     ([`agent-draft-paste-chunks.ts`](https://github.com/stablyai/orca/blob/8a116fef4218a44026416c83ed3ed09ff081945e/src/shared/terminal/input/agent-draft-paste-chunks.ts#L5)).
- **Ours:** we type the text, wait 150 ms and press Enter once (`deliverPrompt` in `src/nebula/actions.ts`). We
  wait a fixed 2.5 s after waking. If no turn starts in 60 s, only a message from another thread is reported,
  not yours (`src/nebula/queue.ts:91`). Hidden characters are taken out of what you paste into the box, but not
  out of what leads and schedules send.
- **Better in ours:** putting a message back when its thread closes under it, and checking Decisions answers.
- **Size:** M in all. Each part is S, and part 1 matters most.
- **Risk:** misreading the screen could press Enter on a question. Our prompt reader already guards the first
  Enter, so use it again. The signs change with CLI versions, so keep the timers as a fallback.

### 3. Stop also holds the queue

- **What:** when you press Stop, queued messages wait for you.
- **Theirs:** Pi stops and puts the queued text back in the box
  ([`interactive-mode.ts`](https://github.com/earendil-works/pi/blob/295ba95efc37a1096fe9aea1f6ee518447968008/packages/coding-agent/src/modes/interactive/interactive-mode.ts#L5111)). Roam does it on whichever device you're
  using ([`taken-back.ts`](https://github.com/earendil-works/pi/blob/295ba95efc37a1096fe9aea1f6ee518447968008/apps/roam/plugins/transcript/taken-back.ts#L1)).
- **Ours:** nothing in the queue looks at whether you stopped the turn (`src/nebula/queuegate.ts:81`). So the next
  message should go in a second or so later, and the thread sets off again. That's from reading, not trying it.
- **Better for us:** leave them queued under "Paused because you stopped", with **Resume**. Moving several
  messages into the box would mix them up.
- **Size:** S.
- **Risk:** **Interrupt & send** also stops the turn, and has to keep sending. A lead's messages shouldn't be held
  for ever without telling it.

### 4. A review page that's easier to read

![Orca's review: a note under line 27 of a diff with edit and delete, beside the chat where the agent is acting on it](orca-and-pi/orca-review-notes.jpg)

*From [Orca's README](https://github.com/stablyai/orca), MIT, © 2026 Lovecast Inc.*

- **What:** four small things on one page:
  1. Code in color.
  2. A **Viewed** tick on each file, which folds it ([`viewed-toggle.tsx`](https://github.com/stablyai/orca/blob/8a116fef4218a44026416c83ed3ed09ff081945e/src/renderer/src/components/pull-request-page/files/viewed-toggle.tsx#L7)).
  3. Drag over several lines to comment on them together
     ([`diff-comment-range-drag.ts`](https://github.com/stablyai/orca/blob/8a116fef4218a44026416c83ed3ed09ff081945e/src/renderer/src/components/diff-comments/diff-comment-range-drag.ts#L29)).
  4. Edit a comment, where today you can only delete it.
- **Ours:** the full page draws plain text (`src/components/Review.tsx:391`), though the small panel beside it
  already colors its lines (`src/components/InspectorChanges.tsx:186`). Comments take one line or a whole file.
  There's no Viewed.
- **Size:** S for color and Viewed, S for the comments.
- **Risk:** low. Color needs a limit on very long files, and a tick should clear when its file changes again.

### 5. Find in the terminal

- **What:** `⌘F` in a terminal finds words in its output, with a count and next and previous.
- **Theirs:** [`TerminalSearch.tsx`](https://github.com/stablyai/orca/blob/8a116fef4218a44026416c83ed3ed09ff081945e/src/renderer/src/components/terminal-pane/search/TerminalSearch.tsx#L60)
- **Ours:** `⌘F` works in the Read view and the browser, not the terminal. The search add-on for the terminal
  library we use isn't installed (`package.json`).
- **Size:** S.
- **Risk:** low, but it finds less in some agents: one drawing full screen keeps little history. It's most use in
  shells and dev servers.

### 6. Fix Pi's updates, usage and "done"

Three faults in what we have:

1. **Updates.** Pi moved to a new package. We still watch `@mariozechner/pi-coding-agent`, which stops at 0.73.1
   and is marked abandoned on npm. Pi is at 1.12.0. So a current Pi never shows an update, and our install command
   would fetch the old one (`src-tauri/src/agent_cli.rs:59`). Pi can also update itself now, which our comment
   says it can't.
2. **Usage.** Pi also spends on summaries and tools
   ([`usage-totals.ts`](https://github.com/earendil-works/pi/blob/295ba95efc37a1096fe9aea1f6ee518447968008/packages/coding-agent/src/core/usage-totals.ts#L66)). We count its replies only
   (`src-tauri/src/usage_sources.rs:226`). A forked conversation probably counts twice.
3. **Done too early.** Pi says one run ended, then may retry or carry on. A later signal means it has finished
   ([`extensions.md`](https://github.com/earendil-works/pi/blob/295ba95efc37a1096fe9aea1f6ee518447968008/packages/coding-agent/docs/extensions.md#L663)). nebula listens for the first, so a Pi thread could look done
   mid-work and get its next queued message.

- **Size:** S each. The third is in nebula, not this repo.
- **Risk:** low. Older Pi versions may not send the later signal.

### 7. Threads survive a force quit

**Decided on 24 December: the maintainer is leaving this as it is.** What follows is for reference only.

- **What:** force quitting the Mac app no longer stops every thread on the Mac.
- **Theirs:** Orca has macOS itself start its background process
  ([`macos-daemon-launch-job.ts`](https://github.com/stablyai/orca/blob/8a116fef4218a44026416c83ed3ed09ff081945e/src/main/daemon/executable-host/macos/macos-daemon-launch-job.ts#L62)). It isn't a full cure:
  [#48922](https://github.com/stablyai/orca/issues/48922) is an open report of a Dock force quit stopping it
  anyway. Orca's job is still tied to the app by name, which the reporter suspects.
- **Ours:** the app starts nebula itself, in its own session (`src-tauri/src/daemon.rs:357`). macOS still counts
  it as part of the app. We saw it happen three times on 23 December.
- **If it's ever picked up again:** a macOS launch job with no tie to the app, tested on the Mac first.
- **Size:** M.
- **Risk:** macOS may ask again for access to folders and the Keychain. The always-on PC
  doesn't have this problem.

### 8. Load earlier messages

- **What:** scroll up, or press a button, to see the start of a long thread.
- **Theirs:** Roam loads older pages as you scroll ([`sessions.md`](https://github.com/earendil-works/pi/blob/295ba95efc37a1096fe9aea1f6ee518447968008/apps/roam/docs/sessions.md#L350)).
- **Ours:** Read keeps the last 600 entries (`src-tauri/src/transcript.rs:51`), then says "Earlier messages
  aren't shown; the terminal has them." In a full-screen agent, the terminal often doesn't.
- **Size:** M.
- **Risk:** the page jumping as older messages arrive. Our tests for keeping your place would need to cover it.

### 9. Re-run failed checks

- **What:** a button on a failed check runs it again, when it's a flaky test and not your code.
- **Theirs:** [`rerun.ts`](https://github.com/stablyai/orca/blob/8a116fef4218a44026416c83ed3ed09ff081945e/src/renderer/src/components/pull-request-page/checks/rerun.ts#L19), with a choice of only the failed ones.
- **Ours:** the PR tab shows the failed log and can send it to an agent. There's no way to run it again, though
  GitHub drops queued Mac jobs now and then.
- **Size:** S, through `gh run rerun --failed`.
- **Risk:** low. It only works for GitHub's own Actions.

### 10. Read Pi threads as conversations

- **What:** Pi threads get the Read view, so cards, Decisions and the phone work for them.
- **Theirs:** Pi writes each conversation to a file and documents the format
  ([`session-format.md`](https://github.com/earendil-works/pi/blob/295ba95efc37a1096fe9aea1f6ee518447968008/packages/coding-agent/docs/session-format.md)). Orca added a chat view for Pi after
  [#13185](https://github.com/stablyai/orca/issues/13185).
- **Ours:** Claude Code, Codex and OpenCode only. A Pi thread falls through to a search in Claude's folder
  (`log_for` in `src-tauri/src/thread_edits.rs:111`). nebula already tells us which Pi conversation a thread is in.
- **How:** a reader beside `opencode_log.rs` that retells Pi's file the same way.
- **Size:** M for reading on the Mac, L with the phone and steering. Pi can take a message mid-turn, and today we
  stop it first.
- **Risk:** a Pi conversation can branch, so it has to be followed back from its newest entry, not read top to
  bottom.
- **Worth it only if** you use Pi, or want its users.

## The next fifteen

### 11. Reopen a closed tab, and jump between recent ones

- **What:** `⇧⌘T` brings back the tab you just closed. Hold `⌃` and press Tab to pick from recent threads. A card
  can fill the pane and go back.
- **Theirs:** [`recently-closed-tabs.ts`](https://github.com/stablyai/orca/blob/8a116fef4218a44026416c83ed3ed09ff081945e/src/renderer/src/store/slices/tabs/recently-closed-tabs.ts#L5) and
  [`RecentTabSwitcher.tsx`](https://github.com/stablyai/orca/blob/8a116fef4218a44026416c83ed3ed09ff081945e/src/renderer/src/components/tab-bar/recent-switcher/RecentTabSwitcher.tsx#L103). Filling the pane is
  [#15505](https://github.com/stablyai/orca/issues/15505).
- **Ours:** closing a tab forgets it (`src/nebula/threadTabsStore.ts:120`). `⌘[` goes back one thread.
- **Size:** S each. **Risk:** low. The terminal mustn't swallow the keys.

### 12. Check the connection on waking

- **What:** after the Mac or phone wakes, a dead connection is noticed at once.
- **Theirs:** Orca tells every window the machine woke ([`system-resume-broadcast.ts`](https://github.com/stablyai/orca/blob/8a116fef4218a44026416c83ed3ed09ff081945e/src/main/power/system-resume-broadcast.ts)), and
  doesn't take its own sleep for the other side dying.
- **Ours:** waking reconnects only when the connection is already known to be gone (`src/web/socket.ts:170`). One
  that died quietly can look fine for up to about 28 s.
- **Size:** S. Check at once when the window comes back, with a shorter limit. **Risk:** low.

### 13. What a thread has cost, beside the context ring

![Pi's footer: tokens in and out, cache, cost of $0.076 marked as subscription, and context used](orca-and-pi/pi-footer.jpg)

*From [Pi's docs](https://github.com/earendil-works/pi/tree/main/packages/coding-agent/docs), MIT, © 2026 Earendil Inc.*

- **What:** the thread's cost so far, with its subagents, under the reply box.
- **Theirs:** [`figures.tsx`](https://github.com/earendil-works/pi/blob/295ba95efc37a1096fe9aea1f6ee518447968008/apps/roam/plugins/transcript/figures.tsx#L1). Pi can also say when a long pause made it pay for the
  context again ([`cache-stats.ts`](https://github.com/earendil-works/pi/blob/295ba95efc37a1096fe9aea1f6ee518447968008/packages/coding-agent/src/core/cache-stats.ts#L4)).
- **Ours:** the ring shows context only (`src/components/reader/ContextGauge.tsx`). Cost per task is on Usage.
- **Size:** S to M. **Risk:** on a subscription it isn't a bill, so call it an estimate.

### 14. Review only what's new since last time

- **What:** you review, the agent fixes, and the next review shows only what changed since.
- **Theirs:** [pi-review-loop](https://github.com/earendil-works/pi-review-loop) saves a checkpoint at each
  review. Roam has a Viewed tick per file ([`changes-pane.tsx`](https://github.com/earendil-works/pi/blob/295ba95efc37a1096fe9aea1f6ee518447968008/apps/roam/plugins/vcs/changes-pane.tsx#L221)).
- **Ours:** Uncommitted or the whole branch (`src/components/Review.tsx:24`).
- **Size:** M, after the Viewed tick in 4. **Risk:** a rebase breaks a plain comparison, so it needs a snapshot.

### 15. Mute a thread, mark one unread

- **What:** no banners or sounds from one noisy thread, with a small mark on its row. Mark unread puts a finished
  thread back as if you hadn't seen it.
- **Theirs:** [`WorktreeNotificationMuteMenuItem.tsx`](https://github.com/stablyai/orca/blob/8a116fef4218a44026416c83ed3ed09ff081945e/src/renderer/src/components/sidebar/workspace-actions/context-menu/WorktreeNotificationMuteMenuItem.tsx#L7).
  [#26779](https://github.com/stablyai/orca/pull/26779) has a picture of the menu.
- **Ours:** quiet hours for everything. Flag for follow-up covers much of Mark unread.
- **Size:** S on the Mac, M with phone alerts. **Risk:** a forgotten mute hides a question. Let questions through.

### 16. Say which private files a delete takes

- **What:** deleting a worktree by hand first lists files git doesn't keep, such as `.env`.
- **Theirs:** [`DeleteWorktreeLocalFilesHint.tsx`](https://github.com/stablyai/orca/blob/8a116fef4218a44026416c83ed3ed09ff081945e/src/renderer/src/components/sidebar/workspace-actions/deletion/DeleteWorktreeLocalFilesHint.tsx#L11)
- **Ours:** automatic clean-up keeps such a worktree. The menu's Delete worktree doesn't mention them
  (`src/components/RowMenu.tsx:264`).
- **Size:** S. The clean-up's check can be reused. **Risk:** noise, unless build folders and shared files are left out.

### 17. A right-click menu in the terminal

- **What:** Copy, Paste, Select all, Clear, and **Quote in reply** for what's selected.
- **Theirs:** [`TerminalContextMenu.tsx`](https://github.com/stablyai/orca/blob/8a116fef4218a44026416c83ed3ed09ff081945e/src/renderer/src/components/terminal-pane/context-menu/TerminalContextMenu.tsx#L217)
- **Ours:** none in `src/components/TerminalPane.tsx`. Quoting a selection works only in Read.
- **Size:** S. **Risk:** some agents take the mouse, so it needs a key to hold.

### 18. Carry on after a restart

- **What:** if the machine restarts mid-turn, threads that were working pick up again.
- **Theirs:** Orca notices the restart and resumes them, but leaves those that were waiting for approval
  ([`reboot-recovery.ts`](https://github.com/stablyai/orca/blob/8a116fef4218a44026416c83ed3ed09ff081945e/src/main/startup/pty-startup/reboot-recovery.ts), [#76683](https://github.com/stablyai/orca/pull/76683)).
- **Ours:** such a thread shows as cut off. A project's lead is woken once for it. Without a lead, it waits for you.
- **Size:** M. **Risk:** repeating something half done. Make it a choice, once per thread, a few at a time.
  `observatory spawn` and schedules skip our memory and disk check today, and should go through it first.

### 19. Fast drawing comes back after a graphics reset

- **What:** the terminal returns to fast drawing after the graphics chip resets, as it can after sleep.
- **Theirs:** three tries in a minute, then it stops
  ([`pane-webgl-context-loss-policy.ts`](https://github.com/stablyai/orca/blob/8a116fef4218a44026416c83ed3ed09ff081945e/src/renderer/src/lib/pane-manager/terminal-rendering/pane-webgl-context-loss-policy.ts#L9)).
- **Ours:** the first reset drops to slow drawing until that terminal is made again
  (`src/components/TerminalPane.tsx:274`).
- **Size:** S. **Risk:** low.

### 20. Go easier on GitHub and git

- **What:** stop asking GitHub when it says we've asked too much, and don't start a git check for every worktree
  at once.
- **Theirs:** at most 60 background pull request reads in 5 minutes
  ([`pr-refresh-pacing.ts`](https://github.com/stablyai/orca/blob/8a116fef4218a44026416c83ed3ed09ff081945e/src/main/github/pull-requests/refresh/pr-refresh-pacing.ts#L5)), and none until the limit resets. Git commands
  wait in line.
- **Ours:** three GitHub reads at a time, with no handling of its limit that I could find (`src/nebula/prs.ts:49`).
  Git status runs on the whole list together (`src/nebula/git.ts:113`).
- **Size:** S for git, S to M for GitHub. **Risk:** old information, so show its age.

### 21. Find a file when its path is slightly wrong

- **What:** an agent names a file by half its path. One match opens, several are offered, none says so.
- **Theirs:** [`file-links.tsx`](https://github.com/earendil-works/pi/blob/295ba95efc37a1096fe9aea1f6ee518447968008/apps/roam/plugins/files/file-links.tsx#L1)
- **Ours:** a path that isn't found is plain text (`src/components/reader/FileLink.tsx:37`).
- **Size:** S to M. **Risk:** slow in a big repo, so search only on a click.

### 22. One terminal size across devices

- **What:** opening a terminal on the phone doesn't squeeze it on the Mac.
- **Theirs:** whoever typed last sets the size ([`running.ts`](https://github.com/earendil-works/pi/blob/295ba95efc37a1096fe9aea1f6ee518447968008/apps/roam/plugins/terminals/running.ts#L5)).
- **Ours:** each screen sends its own size (`src/components/TerminalPane.tsx:296`,
  `mobile/src/nebula/hostClient.ts:177`). The squeeze is worked out from that, not seen.
- **Size:** M. **Risk:** the other screen needs a **Fit** button.

### 23. Redraw less with many threads

- **What:** a change in one thread redraws that row, not the whole window.
- **Theirs:** each row listens for its own thread, and long lists draw only what's on screen
  ([`use-virtualizer.ts`](https://github.com/stablyai/orca/blob/8a116fef4218a44026416c83ed3ed09ff081945e/src/renderer/src/components/sidebar/worktree-list/viewport/use-virtualizer.ts)).
- **Ours:** 165 component files listen to everything (`src/nebula/store.ts:386`). A narrower way exists beside it.
- **Size:** M to L. **Risk:** rows that miss a change. Nobody has measured this as slow, so measure first.

### 24. Go back to an earlier message

![Pi's tree of a conversation, with branches where the user went back and tried something else](orca-and-pi/pi-tree.jpg)

*From [Pi's docs](https://github.com/earendil-works/pi/tree/main/packages/coding-agent/docs), MIT, © 2026 Earendil Inc.*

- **What:** pick an earlier message, change it, and carry on from there. Or start a second thread from that point.
- **Theirs:** [`NativeChatRewindDialog.tsx`](https://github.com/stablyai/orca/blob/8a116fef4218a44026416c83ed3ed09ff081945e/src/renderer/src/components/native-chat/messages/actions/NativeChatRewindDialog.tsx#L89), and Pi's `/tree`
  and `/fork` ([`sessions.md`](https://github.com/earendil-works/pi/blob/295ba95efc37a1096fe9aea1f6ee518447968008/packages/coding-agent/docs/sessions.md)).
- **Ours:** **Duplicate** copies a whole thread. [future-ux.md](future-ux.md#12-put-back-what-a-turn-changed) has
  the files half.
- **Size:** L. **Risk:** each CLI does it differently, and files don't go back with the talk unless we make them.

### 25. An account per project

- **What:** work on a client's account in their project and your own elsewhere.
- **Theirs:** Orca can switch accounts. Tying one to a project is its third most wanted request
  ([#23227](https://github.com/stablyai/orca/issues/23227), 67 reactions), and still open.
- **Ours:** one Claude folder for everything (`src-tauri/src/limits/claude.rs:333`). It's part of Walled projects in
  LATER.md, so it belongs there.
- **Size:** L. **Risk:** sign-ins, usage, logs and hooks all assume one folder.

## Smaller ones

All **S** unless it says otherwise.

| Idea | Theirs | Ours today |
| --- | --- | --- |
| Enter that confirms Japanese or Chinese text shouldn't send it | [`composer.tsx`](https://github.com/earendil-works/pi/blob/295ba95efc37a1096fe9aea1f6ee518447968008/apps/roam/plugins/transcript/composer.tsx#L243) | One of two checks, probably the same bug (`Composer.tsx:125`) |
| Pictures in a diff, before and after (S to M) | [`ImageDiffViewer.tsx`](https://github.com/stablyai/orca/blob/8a116fef4218a44026416c83ed3ed09ff081945e/src/renderer/src/components/editor/diff/large-files/ImageDiffViewer.tsx#L6) | "Binary file, not shown." |
| Review a single commit | [`change-scope-menu.tsx`](https://github.com/stablyai/orca/blob/8a116fef4218a44026416c83ed3ed09ff081945e/src/renderer/src/components/right-sidebar/source-control/panel/change-scope-menu.tsx#L84) ([picture in #44229](https://github.com/stablyai/orca/pull/44229)) | Uncommitted or whole branch |
| Say when a draft couldn't be saved | [`draft.ts`](https://github.com/earendil-works/pi/blob/295ba95efc37a1096fe9aea1f6ee518447968008/apps/roam/plugins/transcript/draft.ts#L1) | Fails silently (`src/nebula/drafts.ts:100`) |
| Don't put a thread to sleep with words typed in its terminal (in nebula) | [`agent-hibernation-input-guard.ts`](https://github.com/stablyai/orca/blob/8a116fef4218a44026416c83ed3ed09ff081945e/src/renderer/src/lib/agent-session/hibernation/agent-hibernation-input-guard.ts#L3) | No check. The reply box's own drafts are safe |
| Cut off a phone that falls too far behind, then catch it up (S to M) | [`ws-outbound-backpressure-queue.ts`](https://github.com/stablyai/orca/blob/8a116fef4218a44026416c83ed3ed09ff081945e/src/shared/network/websocket/ws-outbound-backpressure-queue.ts#L82) | No limit on what piles up (`src-tauri/src/serve/mod.rs:436`) |
| Memory counted per thread on the PC (M, in nebula) | [`terminal-scopes.ts`](https://github.com/stablyai/orca/blob/8a116fef4218a44026416c83ed3ed09ff081945e/src/main/daemon/process-scopes/terminal-scopes.ts#L250) | Builds can have a limit; threads share one |
| Choose ↵ or ⌘↵ to send | [`native-chat-send-shortcut.ts`](https://github.com/stablyai/orca/blob/8a116fef4218a44026416c83ed3ed09ff081945e/src/shared/native-chat/input/composer/native-chat-send-shortcut.ts#L21) | ↵ only; ⌘↵ is Send & next |
| "Answers only" in Read | [`detail.ts`](https://github.com/earendil-works/pi/blob/295ba95efc37a1096fe9aea1f6ee518447968008/apps/roam/plugins/transcript/detail.ts#L7) | Normal, Thinking, Verbose |
| Change the app's shortcuts (M) | [`ShortcutRecorderButton.tsx`](https://github.com/stablyai/orca/blob/8a116fef4218a44026416c83ed3ed09ff081945e/src/renderer/src/components/settings/shortcuts/ShortcutRecorderButton.tsx#L15) | Only Quick entry's |
| A microphone in the Mac's reply box (M) | [`DictationIndicator.tsx`](https://github.com/stablyai/orca/blob/8a116fef4218a44026416c83ed3ed09ff081945e/src/renderer/src/components/dictation/DictationIndicator.tsx#L33) | Phone and web only |
| Copy a relative path from the file tree | [`file-explorer-row-context-menu.tsx`](https://github.com/stablyai/orca/blob/8a116fef4218a44026416c83ed3ed09ff081945e/src/renderer/src/components/right-sidebar/file-explorer/panel/file-explorer-row-context-menu.tsx#L182) | Full path only |
| Edit the phone's row of terminal keys | [`terminal-keys.tsx`](https://github.com/stablyai/orca/blob/8a116fef4218a44026416c83ed3ed09ff081945e/mobile/app/terminal-keys.tsx#L41) | A fixed row |

## The problems we've had

| Problem | Orca and Pi | Us | Verdict |
| --- | --- | --- | --- |
| Too many builds at once | No build queue found | Builds take turns; starts wait for memory and disk | Ours is ahead. `observatory spawn` and schedules still skip the check |
| Memory | Orca can put idle agents to sleep, as an experiment | On by default | Ours, apart from the typed words above |
| Long terminal output | Orca keeps 5,000 lines, and up to four hidden terminals ready | 10,000 lines, but each switch replays up to 1 MB | Mixed. Try keeping two or three ready, after measuring |
| Waking after sleep | Checks at once | Up to about 28 s | Theirs: 12 and 19 |
| Lost prompts | Checks, then presses Enter again | Fixed waits, one Enter | Theirs: 2 |
| Many threads | Narrow redraws, git in line | Everything listens to everything | Theirs on paper: 20 and 23 |
| Force quit | macOS starts it, but an open bug remains | The app starts it | Unsolved in both, and ours stays as it is: 7 |

## Could we reuse their code?

Orca, Pi, pi-review-loop and pi-claude-code are all **MIT**. We may copy code if we keep their copyright line and
licence text with it.

- **Mostly take the idea.** Orca is Electron and we're Tauri, so little fits as it is. The small self-contained
  parts could be copied: the signs that an agent's box is ready (2) and Pi's usage sums (6).
- **Roam has no licence file of its own.** Pi's MIT licence at the top of the repo appears to cover it. Its look
  comes from separate packages (`elanor`) whose repo states no licence, so don't copy its styles.
- Some bundled parts carry other licences, such as Roam's terminal and what's in Orca's `resources/licenses`.

## Looked at and rejected

- **Sharing live with other people, roles, a shared canvas** (Roam). Nobody has asked, and strategy is the other
  study's job.
- **Plugins** (Orca, Pi, Roam). A rebuild, with little you'd see.
- **A code editor inside the app.** It's Orca's most wanted (76 reactions). LATER.md has a small version, and the
  big one is a different app.
- **Orca's own version of the terminal library.** Real memory savings, and a fork to look after for ever.
- **More places to take tasks from** (Gitea, Jira, Linear). You use GitHub.
- **Keeping the prompt cache warm** (Pi). It spends money, and an open report says it can stop without a word.
- **Sharing a thread as a public link** (Pi). Transcripts hold private things.
- **Approving pull requests in the app.** GitHub won't let you approve your own, and those are the ones here.
- **Warnings about runaway processes.** Big builds would set them off.
- **Already here:** queue and steer, long pastes as files, `@` and `/`, the list of messages down the side, quick
  commands, side-by-side cards, a menu bar list of what's waiting, starting from an issue, and carrying on in
  another agent.

## How far to trust this

- Four read-only agents did the reading. I checked our side of most of the best ten myself, and some of the
  main claims about their code. A script checked that every file and line linked here exists. The rest was opened once.
- **Nothing was installed or run,** theirs or ours. How things behave is worked out from code. "Should" and
  "probably" mean nobody has tried it.
- "We don't have it" means a search of our code, FEATURES.md and LATER.md found nothing.
- Release notes cover about two months, sampled in places. Most pull requests and issues were judged by title.
- Sizes are estimates. How much you'd notice is a guess: nobody was asked.
- No text in the repos, issues or pages tried to give the agents instructions.
