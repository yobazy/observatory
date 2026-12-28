# Later

- Cross-project tasks as linked subtasks: one subtask per project, each in its own worktree, grouped under a parent row. Plans are approved together, and each subtask gets its sibling's approved plan as a contract. Optional ordering: a dependent subtask starts after the other finishes and receives its diff summary. The parent is done when all children are done. Why: valuable, but MVP routing works fine with single-project tasks.
- Persistent rolling to-do list: unfinished items carry over from day to day. Why: moves Dispatch toward replacing a scheduling app, which is not needed to prove routing and dispatch.
- Learning from routing corrections: offer to update a project card when the user re-routes a task. Why: needs real correction data first; cards can be edited by hand in the meantime.
- Smarter file-contention handling in Shared projects beyond concurrency caps. Why: per-project caps (plus the project's own writer locks) cover the MVP risk.
- Other input sources beyond paste (for example, pulling lists from Notion). Why: paste plus quick capture covers the core loop, and integrations go against the "nothing hardwired" principle unless they are done through agents.
- Native plan mode for Claude tasks (`--permission-mode plan`) in place of the prompt postfix. Why: `CreateAgent` has no field for launch flags, so this needs a nebula-core protocol change. The postfix works for every harness in the meantime.
- Home as a plain (non-git) folder: nebula's AddProject only takes a git repo (or `git init`s one with `create_missing`, which needs the user's OK), so Home and `you` tasks there stay blocked with "Home needs to be a git folder for now". Why: letting Home sessions run outside a repo needs a daemon change, or an explicit "make it a git repo" confirm in the app.
- More activities for the sidebar cat, beyond stargazing, catching stars, grooming and stretching (#37). Why: wanted, set aside for now (2026-10-16).
- Pick the sidebar pet: a cat or a dog, in Settings beside the on/off switch; the dog needs its own frames for every activity. Why: wanted, set aside for now (2026-10-16).
- Enable and disable a launchd job from the Automations view (`launchctl bootstrap` / `bootout`, with a confirm), and the same for a cloud routine (`enabled` through the routines API). Why: the panel starts read-only plus Run now (2026-10-22).
- Add a job from the Automations view (write a plist, or create a routine). Why: jobs are made in agent threads today; the view only watches them.
- Tagging prompt suggestions for new tags: the prompt proposes a tag that isn't in the project's list for the user to accept. Why: S16 only picks from the list, so a hand-made list stays the source of truth.
- S19, model and effort per task: each Dispatch task gets a model and effort, the router picks them from routing rules on the card ("docs and copy: haiku", "migrations: opus, high effort"), and a task that loops (S9's "Same error 3 times") is restarted one model up. Why: nebula's `CreateAgent` has no field for launch flags, so the model can't be set when a task starts; this needs a nebula-core protocol change, like native plan mode above. S17's leads now pass their model in `CreateAgent`'s `model` field, which nebula v0.45 has, so per-task models may not need a protocol change after all; a typed `/model` (tried first) saves the user's default model in Claude Code, so it's out (2026-11-09).
- Sandbox demo repos get a bare `origin` remote, so S21's push-after-turn can be checked live.
- A "Check again" button on a row whose review couldn't run or wasn't trusted: today it waits for the checkout to change. Why: S10 keeps reruns automatic only, to avoid paid calls on unchanged work.
- S26: fan-out attempts (New task with several agents) start without the ask-a-lead line, since attempts are compared side by side; add it there too if leads prove useful. Also the top lead needs a git folder (nebula projects only), so "the home folder" default fails unless Home is a project; see the Home-as-plain-folder note above.
- S27: a "Talk to a lead" command in the ⌘K palette, and the pet clickable by keyboard on its project row (it sits inside the row's button, so today ⌘L is the keyboard way in). Also the dialogue's ▼ page turn has no way back to an earlier page.
- S28: a lead's START in a Shared-policy project runs in the main checkout, as every Dispatch task there does (whereTo()), not in a new worktree on its branch; give lead starts their own worktree if that matters.
- S29: a "Chat with <project>" command in the ⌘K palette (the lead's thread is out of its thread list now, and ⌘L is gone), and a call badge that stays until an ASK is answered rather than going quiet when the chat is opened.
- Put the Observatory icon back as the app's Dock icon. The Dock shows the plate of whichever thread needs you most (dockIcon.ts, dock.rs), which changes all the time; the plain app icon is enough, and the red count badge already says when a thread waits (2026-11-15).
- S33: the top lead's Settings entry (prefs.topLead) isn't re-read when another window starts a top lead, so isLeadThread() in this window only knows it by id after a reload; cards now reload on a storage event, prefs don't.
- S32 spawn log: `nebula spawn --worktree <branch>` logs the spawning thread's worktree id, not the new worktree's (the guard can't know its id yet), so S33 can't pair that child.
- S32: check whether Claude Code picks up a hook added to a worktree's settings.local.json after its session started; a brand-new worktree may get the guard a moment after its first agent starts.
- In-app browser, next: a CodeMirror editor for quick edits beside the preview, and a `nebula browser` command so agents drive the page themselves (headless Playwright, mirrored in the pane). Skipped on purpose: browser profiles, extensions, downloads and cookie import. Why: the browser tab, its errors and markup cover the loop of looking and telling the agent first (2026-11-30).
- S39: a lead's NUDGE (leadRunner's `nudge`, lead → thread) isn't in the traffic log; log it as `send` if the map should draw it.
- S39: two guard processes trimming traffic.log at the same moment can drop a line written between one's read and its rename; lock the file if that ever matters.
- S39: the guard logs a `nebula send` / `nebula ask` before the command runs, so an attempt nebula rejects (no such agent, refused) still shows in Traffic; log after it succeeds, or mark the failures.
- Split `src-tauri/src/files.rs` (687 lines) and `src/components/Browser.tsx` (636): both were written before the max-lines ratchet and went into its baseline when browser-and-files merged.
- Search conversations: open a Claude Code or Codex session nebula didn't start as a thread (resume it under nebula). Why: nebula has no way to adopt an outside session, so that needs a daemon protocol change; such hits offer Copy first prompt and Copy session id for now (2026-12-11).
- iPhone app (S57+): leads (S29) show as ordinary threads, since which threads are leads is kept per device on the Mac; hide them once S42 moves that onto the hub.
- iPhone app: the screen reader replays a thread's output at 100×40 when the phone hasn't sized it, so a question drawn for another width can misread; ask the server for the PTY's size if that bites.
- iPhone app: the web build's dev-only same-origin host and plain-HTTP localhost pairing (EXPO_PUBLIC_DEV_SAME_ORIGIN) can go once there's a simulator or device loop.
- iPhone app: a notification's Reply opens the app to send (so it goes over a live socket); sending from the background needs a background task holding the socket, or a reply route on the hub.
- iPhone app: the phone has no queue (queue.ts), so a quick-command prompt to a thread waiting on you is refused rather than held until it's answered.
- Rust tests: `scope_guard::notes` "a task thread writes notes without asking…" fails on pc at e09f72d too (it depends on the real home folder); make it use a temp home.
- iPhone app updates (S72): sign them (expo-updates `codeSigningCertificate`, the private key on pc) if the updates folder or the server ever sits somewhere less trusted than pc.
- iPhone app updates (S72): a `--no-push` build has its own runtime version, so it only gets updates published with `OBSERVATORY_NO_PUSH=1`; publish both if that build is ever used for long.
- iPhone app New task (S70): a worktree made from the phone skips the desktop's setup script and folder-trust preflight (both read the Mac's local project cards); run `workspace_hook` from the phone once cards live on the hub.
- iPhone app New task (S70): From lists local branches, but nebula starts a worktree from origin's copy of the base; list the remote branches too, or say which it uses.
- iPhone app terminal (S71): Home lists threads only, so terminal tabs (the phone's and the Mac's) are reached only through Terminal again; list a checkout's terminals on Home or in a project's ⋯.
- iPhone app terminal (S71): a machine's Terminal opens in its first project's main checkout because nebula keeps every terminal in a checkout; open it in the home folder once nebula has a place for loose terminals.
- iPhone app icons (S75): an SVG logo or picked SVG icon can't be drawn without react-native-svg (native), so the phone passes over it for the next choice; rasterize SVGs server-side in `project_logo_small` (e.g. resvg) if repos keep only SVG logos.
- iPhone app Usage (S75): two machines count as the same account when their providers' numbers match; have `plan_limits` say which account it read (a hash of the account id) so the merge doesn't rest on numbers.
- Phone previews (S81): a dev server's page (the desktop's `web` kind) through the machine, since its localhost isn't the phone's.
- S79: the desktop's reply-card taps aren't in the metrics (Reader.tsx is at its line limit); split it, then note `card.option` / `card.send` there as the phone does.
- S79: the web build opened from the Mac's own `observatory serve` keeps its metrics on the Mac; forward them to pc as the Tauri app's outbox does.
- S76: the desktop logs React's "two children with the same key" for a selected thread's id in the river sidebar (seen in the s76 sandbox before any machine was paired); find the list that renders it twice.
- S76 stage 3: the status bar's "need you" count, the Waiting card and Needs you count only this Mac's threads; count the paired machines' waiting threads too.
- S74: bundle the web build in the Mac app (a Tauri resource, `Contents/Resources/dist-web`, built by `build:web` before `tauri build`), so the switch serves the web app without serve-mac.sh having installed one; the switch already looks there.
- S74: pc's `tailscale serve` refuses this user (no `tailscale set --operator`); the switch on Linux says so, but setting the operator on pc is the user's call.
- S74: a port setting in the pane (today `OBSERVATORY_SERVE_PORT` in the app's environment) for when 7420 is taken by something else.
- S84: keep the outbox's unsent and failed messages across a restart of the app (AsyncStorage), so a message waiting on an unreachable machine survives iOS ending the app; today it lasts while the app runs.
- S84: when the words were in flight as the connection dropped, read the terminal's screen on reconnect to tell whether they're sitting in its input, instead of asking you (Not sent · Retry · Edit).
- S83, the icon's number with two machines and the app closed: each serve adds what the phone last told it of the others, so an answer on the Mac to a Mac thread leaves pc's number one too high until the app opens (or the Mac's own serve pushes). The serves could tell each other their counts.
- S83: the Mac's Decisions doesn't leave out what was put away on the phone, though the thread's machine now has the list (`decisions_away`); the phone does leave out what the Mac put away.
- S83: the Mac keeps what you put away in the reader (`putAway.ts`, by thread and session) and in Decisions (`decisions.ts`, a list) under one storage key, `observatory.decisions.putAway`, in two shapes: each forgets the other's when it writes. Give one of them a key of its own.
- Round 1 (phone): show a working thread's live line on Home's Working rows too, so a glance at Home says what each agent is doing; it needs a screen or transcript read per row, so batch or slow it.
- Round 1 (phone): New task's Start bar over the keyboard (InputAccessoryView) and the full-height modal are unchecked on an iPhone; look at both, and at the form with the largest text size.
- Round 2 (phone): New task's freeze once you type (project, machine, place) is unchecked against a slow origin or a machine coming in late; the sandbox's come in too fast to see it move.
- Round 3 (phone): a failed Start's toast Edit pushes another New task when the form is still open under where you went; bring that one forward instead.
- Round 3 (phone): habits round 1 kept under a `local:…` group key aren't found once the project's origin turns its key to `github:…` (round 2's machine-project keys are); they fade as new starts are noted.
- Phone Decisions reads (2026-12-12): a lead's chat row (`useLeads.ts`) still reads its lead's whole transcript once per status change; read its tail too (`thread_transcript`'s `last`) if leads' logs grow long on a slow link.
- Decisions round 1 (phone): check on an iPhone the swipe right against the list's scroll, the Undo bar on the native driver, holding a chip, the haptics and Older opening with LayoutAnimation; the web build can't show them.
- S85: a 1M-context Claude thread reads against 200k until it passes 200k or its model (or Claude Code's settings) says `[1m]`; the TUI's log doesn't say the window. Read it from somewhere that does (a status-line hook's `context_window`) if the early meter matters.
- S167: a thread whose window reset before the plan was next read (within 5 minutes of the stop) stays "not known" and isn't continued, as nothing shows which window it was. Reading the plan at once for a new stop, past the gap, would close it.
- S167: a thread that stopped with auto-continue off isn't looked up in the plan until it's back on; after its session has reset, that's too late to learn the time. Look while it's off too.
- S167: a Claude thread switched to Fable whose very first request there is refused, in words that don't name Fable, is taken to be on its last model, so Fable's week isn't counted.
- S85: idle compaction leaves a thread nebula put to sleep alone (Orca wakes it to compact, then lets it go); revisit if long idle threads are usually reaped before 54 minutes.
- Decisions round 2 (phone): the tab's header counts what's listed (Older too) while the badge counts Waiting now, so they can differ (16 against 8 in the sandbox); show the header as "8 now · 16" if that reads as a mismatch.
- Decisions round 2 (phone): check on an iPhone VoiceOver's Send and Put away actions on a card's head, a tap completing a one-decision card while scrolling, and that a held answer goes when the app is sent to the background.
- Merge with 0.22.0: S76's sidebar gave way to S44's one list, which matches a project across machines by its folder name (`remote.ts` `twins`); S76 matched by git origin (https and ssh alike, asked once per project with `git_origin`). Bring origin matching to `twins` if two clones of one repo under different folder names show apart.
- Merge with 0.22.0: on the phone web build, S51's tab bar (Threads, Waiting, Usage, Settings) and 0.22.0's app rail as a row in the dock both show; fold the rail's other pages (Inbox, Ideas, Automations, Activity) into the tab bar or a More tab and drop the row.
- S86, the Matrix on the phone: scores and Do next in the phone app (the scores are already in the desktop prefs it reads). Why: the story kept to the desktop (2026-12-13).
- S86: Suggest scores runs through the thread tagging command (Settings › Dispatch & automations) or Claude Haiku; give it a setting of its own if scoring wants a different model than tagging.
- S92, Stages on the phone: the same board in the phone app (the grouping in `stages.ts` is pure and could be shared). Why: the story kept to the desktop (2026-12-13).
- S92: a merged branch whose threads have all stopped is cleaned up on its own (`autoclean.ts`), so the board's Merged column mostly shows what's kept and why; a "Clean up" there only does something once the policy's hour has passed. Say on the card when autoclean already tried and git kept it, if that reads as a dead end.
- S92 (seen in the sandbox): `git worktree remove` without force refuses a checkout holding ignored files, and nebula's own `.claude/` is one, so a clean up by hand (`cleanUp(wt, false, …)`) may fail on worktrees `cleanup.rs` already cleared; the PR line and Stages offer "Clean up anyway" by hand. Check on a Mac, and force when `cleanup_check` found only the app's own files.
- Main sync (S87): fork sync, fast-forwarding a fork's main from `upstream` as Orca's `git-fork-sync.ts` does, isn't built; only origin is.
- Main sync (S87): a pc project in the Mac's list gets its sync status on focus only (`sync_status` over the hub); pc's serve's `observatory://sync` events don't reach the Mac app. Forward them over the hub socket.
- Main sync (S87): a failed fetch (offline, a sign-in) shows on hover but puts no ↓ on the row, so a project whose origin went away stays quiet; mark it once fetches have failed for a day.
- S88: the phone's Add project doesn't offer Import repositories for a folder of repos (`scan_repos`), as the desktop's does.
- S94: the phone (web build and app) neither shows nor sets branch notes or hidden projects: the web build's thread sheet has no Branch note item (its `…` stays hidden there), and the phone's project list ignores `hiddenProjects`. Read both from the desktop prefs the serve already shares, if the phone should follow.
- Shared files (S90): a Copy of a big folder on a disk without copy-on-write (Linux ext4, a non-APFS volume) holds the new task until it's done; give it a size budget as Orca does (`worktree-include-copy-budget.ts`), skipping with a log line past it, or say the size beside Copy.
- S89: the phone's New task doesn't use a project's "Start new work from" (cards live in the desktop's localStorage); share the base through the prefs or the serve when the phone starts worktrees.
- S89: a task started on a pull request's branch goes through nebula's CreatePrAgent, which makes the worktree with the agent, so the folder-trust preflight (Settings › Agents) can't run first and the CLI may ask once.
- S89: From lists origin's branches as last fetched; fetch in the background when New task opens if branches pushed meanwhile go missing.
- S93: scheduled tasks are this machine's only: the Mac's Automations page doesn't list or edit pc's (its serve has the `schedules_*` commands). Show each machine's, as Inbox shows each machine's threads.
- S93: a run in a new worktree doesn't run the project's setup script (`runSetup`, which New task starts from the webview); run it from Rust, or say so on the form.
- S93: a run in a new worktree pre-accepts the CLI's folder trust only when Settings has trust preflight on; with it off, an unattended Claude run waits at the trust prompt. Consider pre-accepting for scheduled worktrees always.
- S93: no web or phone page for scheduled tasks yet (the Automations page is the desktop's); the serve already answers the commands and the event.
- S91: the sandbox has no PR of its own; S91 was checked live with a stand-in `gh` (Python, in its throwaway sandbox dir) serving a PR, threads and a failed log. Commit one as `scripts/fake-gh` and have `sandbox.sh` put it first on PATH, so PR work can be seen without GitHub.
- S91: the panel reads a log only for GitHub Actions checks; another CI's check (Vercel, CircleCI) links to its page. Read those through their own CLIs or APIs if it's worth it.
- S95: a project's settings the phone changes on pc land in pc's nebula settings, but pc has no desktop brain to act on permissions, care, checks or push after a turn there (S43); the Mac app keeps its own card for a pc project. Act on pc's entry once the brain runs on the hub.
- S95: the phone shows a project's shared files read only, and its worktree scripts, skills, task kinds, open command and lead not at all; add them if they're wanted away from the Mac.
- S95: the phone has one dark palette (`userInterfaceStyle: dark`), so "light and dark" screenshots look the same; a light palette is a change to every screen.
- S96: Up next lists only Ideas (each machine's desktop prefs, through `read_desktop_prefs`); queued Dispatch items live in the desktop's localStorage, which no serve shares. Put the Dispatch queue in the prefs (or a serve command) to list them too.
- S96: Start on an Up next idea opens New task with it written in, but doesn't mark the idea started on the desktop (`startedAs`), so it stays in Up next until the desktop marks it. Writing `ideas` back from the phone would race the desktop's in-memory prefs; give the serve an "idea started" command that merges one idea.
- S96: the phone has one palette (dark; `userInterfaceStyle: "dark"`), so Tasks' light and dark screenshots are the same. A light theme is its own story.
- S96: a row's live line is read off the terminal for the first 4 working threads only (each read is up to 48 KB and a parse); the rest say their last reply or what you asked. Have the serve send each working thread's live line with its status if more should show.
- S96: nebula has no error status, so Stopped is ended, cut off, or at a usage limit; a thread whose CLI crashed reads as ended. The assistant (S97) is left out of Tasks by its folder (`…/observatory/assistant`); S97 should name its thread the same way or give `tasksAcross` its key.
- S97: the assistant starts tasks only on its own machine (nebula's orchestrator spawn is local). Starting one on another paired machine needs the serve to reach its peers (pair pc with the Mac, or route through the phone).
- S97: the context file hears about the other machines only while a phone has Chat open; have each serve push its own summary to the assistant's home once machines pair with each other.
- S97: the phone finds the assistant's tasks by its `Started <branch> in <project>.` line; if a real Claude words it differently the card is missing (the task still runs and shows in Tasks). Reading its `nebula orchestrator spawn` tool calls too would be sturdier.
- S97: the assistant keeps reminders in its `notes.md` and brings them up when you next talk; it can't ping you at a time. Have the serve read the due lines and push them to the phone.
- S97: Settings goes by the assistant's thread status, which nebula leaves at stopped after the serve restarts it, and at finished when it ended while idle. Have `assistantLine` go by the thread's `alive` too, on the Mac's row and the phone.
- S97: turning the assistant off leaves its thread (and the serve keeps it attached, so nebula's reaper doesn't take it until the serve restarts); detach it, or archive it, when it's turned off.
- S97: the assistant's project shows in New task's project picker on the phone and the desktop's sidebar; hide it there as Projects does.
- S97: the desktop keeps its own top lead; pointing the desktop's top lead at pc's assistant is still to do.
- S97: the phone's system rows say only the latest state of each task (finished, or needs you), not each time it happened.
- S100: pc's serve applies permissions from nebula's settings and the desktop default only, so with the desktop app closed it doesn't know Home's plain folder (a `folder:` card) and keeps the leads the app last named in `permissions.json`. Put Home's folder and the leads where the serve can read them if pc should cover them.
- S100: the serve stands back while a desktop app runs for the same daemon (`permissions-app-<key>.lock`); on a Mac where the app is open the app's cards decide, as before. A Mac whose app is closed and serve open follows nebula's settings, which the app keeps in step with its cards.
- S100: `scripts/drive shot` missed the confirm dialog over Settings while `text` and an X screenshot of the Xvfb screen showed it; the dialog shots were taken with the S88 sandbox's `xshot.sh`.
- S100: Run free reads only the paths a shell command names, so `cd ~ && echo x >> .zshrc` (a relative path after `cd`) or a script that writes `~/.zshrc` itself isn't seen as touching a guarded file. Following `cd` would catch the first.
- S98: a push for a thread waiting on a terminal prompt (a `[y/N]`, a permission menu) says the reply's first sentence, not the prompt: the serve reads the turn's log, not the screen (`health/screen.rs` could give it).
- S98: the other machines' finished threads reach the home's check-ins only through the phone's note while Chat is open; with the phone closed, a Mac's finished work shows in the next check-in after the phone next opens. A serve-to-serve note would fix it.
- S98: if the assistant's home is down, a machine that knows of it holds its finished pushes with no one to send them; fall back to pushing at once when the home hasn't been heard from (needs a heartbeat between serves).
- S98: the desktop app's own banners don't follow "what pushes at once" or answer first (they keep notify.ts's words); only quiet hours and their nights are shared.
- S98: the web build's service worker (`web/public/sw.js`) opens `/` for a check-in or the brief; it could open Tasks or the brief as the iPhone app does.
- S99: on macOS Quick entry's box is a plain always-on-top window, so showing it activates Observatory; if that brings the main window forward too, make the box a non-activating panel (NSPanel, as tauri-nspanel does) so the app you were in stays in front.
- S99: Quick entry's default moved from ⌥Space to ⌃⌥Space (the user's pick); anyone who set ⌥Space by hand keeps it. If ⌃⌥Space turns out taken on the Mac (an input-source switcher uses ⌃⌥Space by default when two input sources are on), say so on first run rather than only in the failure toast.
- S99: the menu bar icon has no Quick entry item; add one beside Mini board for when the hotkey is off.
- Phone calm-down r1: the boxes-and-arrows AskUserQuestion reader (`listed` in mobile/src/nebula/terminalAsk.ts) is built from the iPhone screenshot's footer, not a capture; take a real one from the Mac's Claude Code and add it to mobile/tests/captures.ts, and move the reader into src/nebula/question.ts if the desktop wants it too.
- Phone calm-down r1: Decisions still has its row of project and machine chips while Tasks moved them behind one "Everywhere ▾" button; pick one for both.
- Phone calm-down r1: on the web build, a thread's long name in the header runs under the back arrow (app/h/[host]/thread/[id].tsx `title` maxWidth); check on the iPhone.
- S103: on the phone a long press on a reply shows its action row instead of iOS's text selection, so "Reply about this" on part of a reply isn't reachable there; offer a Select text item in the row if it's missed.
- iPhone app: the reply box could read "Message <project>" as the desktop's Read view does since S101 (S105 left the placeholders as they are).
- Motion r1: the phone web view (src/web/*.css) keeps its own timings (sheet's iOS curve, S110 chat); put them on the --t-* tokens once the phone gets its own motion pass.
- Motion r2: a split's neighbour cards take their new size at once and only slide to their new place; growing them would mean scaling a terminal mid-reflow.
- S112: ideas sent to Dispatch as a list (Ideas' and the Matrix's Dispatch) still don't follow their threads: the router can merge or split them, so its plan would have to say which idea each task came from. One started from New task does.
- S112: a started idea whose thread was deleted (not archived) leaves the Matrix without landing; offer Mark done for it too once every machine's threads are in.
- S113: nebula's CreateAgent has no launch-flags field, so Run free starts Claude through a launcher named in nebula's `config.local.json`. A per-thread flags or permission-mode field upstream would replace it.
- S113: the launcher's copy of nebula's shared `harnesses` (in `config.local.json`) is refreshed by pc's serve every few seconds, but by the desktop app only when a project's level changes or the app starts.
- S113: the launcher starts `claude` (or the Claude program you set in nebula) directly, so a `claude` alias or shell function in your rc files, which nebula's own start honours, doesn't apply to Run free threads.
- S113: Run free's hook reads shell commands with a denylist, which can't be made sound: interpreters (`python3 -c`, `node -e`), encodings, a script written then run, and anything computed at runtime get past it. It stops mistakes and the obvious escapes, not a hostile agent.
- S113: research Claude Code's own OS-level sandbox (the `sandbox` settings, with auto-allow for sandboxed Bash; Seatbelt on macOS, bubblewrap on Linux) as the structural replacement for parsing shell commands in Run free: writes outside the checkout and reads of secrets refused by the OS rather than by reading the command.
- S113: a loop variable (`for f in *.log; do rm "$f"; done`) can't be told, so its delete asks; reading what the loop runs over would let it through when that's inside the checkout.
- S113: the Claude program you set yourself is run by the launcher but isn't added to the hook's guarded files, as any `claude` on the PATH is.
- Motion r3: the phone app's motion was checked by tests, the iOS export and the web export (tabs); swipes, sheets and status haptics need a try on a device against the sandbox.
- n8n: check the failed-node and error paths (`resultData.error`, `runData`), `/workflows/{id}/run` and the editor link against the live instance once its URL exists, and record a real fixture (key scrubbed).
- n8n: more than one instance in the UI (the stored shape already allows it).
- n8n: the desktop shows a paired machine's n8n (pc's) over the existing connection instead of connecting the Mac separately; dismissals synced across machines.
- n8n: a Pipelines page in the iPhone app (S148 only puts failures in Next).
- n8n: run history beyond the last 5 per workflow, filters, search, and paging through older runs.
- n8n: per-workflow mute, or "only notify after N failures in a row".
- n8n: stop a running or waiting execution, and delete executions.
- n8n: run now with an input payload (choose a test item) rather than an empty body.
- n8n: show each node's runtime and items in/out for a run (a run's detail page), without becoming an editor.
- n8n: per-workflow success rate and duration trends (a small chart on the row).
- n8n: Ollama step health (model loading slow, pc unreachable) called out separately from pipeline errors.
- n8n: receive failures by webhook from n8n's Error Trigger instead of polling.
- n8n: Orca-style generic connector model (one connector interface for n8n, GitHub and future tools).
- n8n: Pipelines page entry in Quick entry and voice commands ("retry the ingest pipeline").
- n8n: Run now on a workflow with several end nodes runs only up to one of them (n8n's /run takes one destination node)
- S146: the Dock badge (notify.ts updateBadge) still counts only threads waiting on you, not failing pipelines; and the Pipelines page's "N failing" reads each workflow's newest run, not pipelineFailures.ts's rule (a canceled run last).
- S146: a pipeline banner's click is read as the window coming forward within 10 minutes of it (desktop Tauri notifications report no click); a real click action would need the notification plugin's desktop actions.
- S147: Run now learns that a workflow can't be run from here (no webhook, or off) only on the first click, since n8n can't be asked ahead; the reason is kept for the session, not across restarts.
- S147: a Webhook trigger with its own auth (header or basic) answers 401/403 to Run now's fallback; the app has no way to give that credential.
- S148: pipeline pushes have no switch of their own in Settings › Notifications (they follow only the quiet hours); add one beside "waiting" and "stopped".
- S148: a Mac running both the app and `observatory serve` reads the same n8n twice (one `n8n.json`, one Keychain key), so a failure can banner on the Mac and push to the phone.
- S148: a pipeline push tapped in the web view opens its home, not the Waiting tab where the row is (sw.js only knows threads).
- S148: the iPhone app's Next, with only pipelines left, opens Tasks rather than the pipeline's own sheet.

## Do it by saying it (S142 to S144)

- The phone: the same Do row in the web view's Go to (S104) and the iPhone app's (S107). `intent.ts` and `goTo.ts` have no app imports so the phone can take them; its actions run through the phone's own paths.
- Answer a thread's terminal prompt by voice ("answer yes", a [y/N] or a permission menu, through S78's `sendChoice`); S142 answers reply-card decisions only.
- "this" meaning the Decisions panel's open card when that panel is in front, not only the thread open in the main view.
- More verbs: stop, restart, rename, ship (commit & push, open PR), review changes, new idea, run a quick command ("run the tests in blog"), dispatch a list.
- Several commands in one sentence ("open garden and start a task to …").
- Remember picks: when a candidate row is chosen, prefer that thread for the same word next time.
- The model fallback in Quick entry (S144 uses the parser only, so messages never wait up to 4 s).
- ⌘K's model fallback from the desktop web build (`dist-web`, served by the Mac's serve): its origin isn't in Ollama's default allowed origins, so it needs `OLLAMA_ORIGINS` set on pc or the call made through the serve.
- Metrics (S79): count Do rows shown and run, by action kind and parser against model, to see which verbs to add next.
- Undo for a Do row's start or tell (mark done already has S127's Undo; a started task can be archived by hand, and a sent message can't be taken back).
- S142: "start a task to fix X" with no project named could start it in the open thread's project instead of asking which.
- S143: ⌘K's model fallback was checked in Chromium's browser preview (stand-in server and pc's real Ollama, 0.3 s warm), not the Tauri window: check it there, where the page's origin is tauri://localhost (Ollama's default origins allow it).
- S144: Quick entry's answer line ("pick B") could read the open decision first and name the option, as ⌘K's row does; today the main window checks it when it runs and the note says why it couldn't.

## Your pet in the corner (S157)

- Float it over every app (a non-activating panel, as for Quick entry above), with its own hotkey. Wanted, after the in-app one has been lived with.
- "Make it a project" on an idea: move its folder out of Ideas into a project of its own, and its thread with it.
- The assistant starts work only on its own machine; let it start a task on the Mac too. And decide whether the Mac's top lead still earns its place.
- The pet on the iPhone, where the assistant has no face yet.
- Keep a picked model on a task waiting in Dispatch.

## Check before done where the thread runs

- Tell a machine's server of every project's card there, not only its leads': with every app closed it checks only threads in a lead's project today.
- Let the server run the triage pass (`triage_threads` isn't one of its commands), so a turn that ended on a question isn't checked with no app open.
- Show a thread's check on the phone and the web page: they run no runners, and its record is on the thread's machine for them to read.
- Remove a thread's review record (`reviews-<daemon>/`) once nebula no longer lists the thread.

## Moving the assistant (S97)

- A move made on the phone while its old machine is off can be undone when that machine is back: it still says the assistant lives on itself, and nothing says which was set last. Write the time with each home (`assistantHome`), have `assistant_status` answer it, and let the newest win everywhere.

## Words kept for a terminal's question

- Keep what you've half typed to a thread waiting at its terminal when its card goes or you look elsewhere, as reply cards do. #517 tried it and took it out after four reviews: a thread's status, its terminal's drawing and our reads of the screen come in any order, so words written for one question could answer the next with one Enter. It needs something that says which question is on the screen (an id from nebula with each stop and with the output it was drawn in), not times. The tries and the scripts that broke them are in #517's reviews.

## Tabs and thread windows (S169, S170)

- ⌘W closes the open tab when there's more than one: it's the Mac menu's Close Window today.
- Closing the open tab when the next one's thread hasn't loaded leaves the closed thread on screen, with no tab lit.
- A tab appears and goes at once, with no enter or exit (docs/MOTION.md).
- Thread windows come back after an update's relaunch, where they were.
- Drag a tab along the strip to reorder it, or out of the window to open it in one of its own.
- Closing a thread's window while a reply it sent is still waking the thread loses that reply: hand such a send to the main window.
- A thread that couldn't be archived from its own window says so in the main one, which may be behind it.
- A thread's window forgets its inspector's width and tab when it closes.
- A "! command" run from one window says "Running a command" only there (`shellRuns`).
- ⇧⌘M in a thread's window marks nothing: the moment card is the main window's.
- Each window tracks its own sends, so one typed in a thread's window in the moment after the main window sends that thread a queued prompt could land on top of it.

## Parts of a reply (S183–S187)

- Look at S185 again (parts that appear as the reply is written) if an agent's log starts recording partial messages. On 2026-12-24 none of the 196 messages in a Claude Code log was written in pieces, and a Codex log had only finished ones. OpenCode wasn't checked.
- Next steps (S186) as buttons on the phone, where they're text.
- The view a thread is on (S187) offered on the phone too, and in the Mac app for a thread shown only as its terminal by its steps, which only Read has now.
- Wanted (2026-12-27, from docs/research/killer-feature.md): software that changes while you use it. Mark what's wrong in a running project and an agent's fix turns up in it, with each open change switched on or off. Moments and the `live` branch do this for Observatory alone. Start with web apps; check GitButler and other rivals first. Open: changes that clash.
- Wanted (2026-12-27, same study): walled projects. Each project gets its own files, keys and agent accounts; agents can't reach across, leads ask each other, and every request is logged. Needs the operating system's sandbox (see S113), since reading commands only catches mistakes.
- Wanted (2026-12-27, same study): leads learn from your answers and handle more of them, always showing what they answered and why, with a way to overrule. Has to be opt-in.
- Wanted (2026-12-27): people adapt the app to how they work, from inside it, though it's a normal download: what's on the rail and the pages, how they're laid out, their own panels and steps. Changes have to survive updates, be easy to undo, and never reach what threads may do. Start with choices the app already knows how to draw; panels an agent builds come after, in a sealed frame. docs/research/orca-and-pi.md turned plugins down as a rebuild with little to see; this is wanted for its own sake.
- Wanted (2026-12-27): Pi as a full agent. In this order, from docs/research/orca-and-pi.md: its updates, usage and "done" (6), then reading its threads as conversations (10), so its questions reach Decisions and the phone.
- Wanted (2026-12-27): work and personal accounts kept apart. An agent account per project, shown on the thread before it starts, and usage counted per account (25 in docs/research/orca-and-pi.md). The first piece of walled projects, and useful without the rest.
- Wanted (2026-12-27): more than one person in a project: see a thread together, answer it, with roles. Pi Roam is the one to study; its repo is MIT but Roam's own package names no licence, so ask before copying code. Needs people to have identities first, which serve doesn't.
- Wanted (2026-12-27): ready for a company to use. Likely pieces, none checked with a company yet: sign-in through their own provider, settings an admin can fix, a record of who did what, a limit on which agents and models run, and an install that IT can push. Accounts, walls and people come first, since it stands on them.
- Wanted (2026-12-27): a room for agents working together, where you watch them talk. Asked for from Pi Roam, which by its code (295ba95e) has no shared room: sessions message each other, a message shows in the receiver's chat under the sender's name, and subagents sit in a chip over the reply box. We can go further, since `team_read` already sends the app a team's last 200 messages in full and the roster shows only each one's newest line. First: **Show conversation** on the roster, every message in order with the agent's icon and name, who it's to, long ones folded, an answer under its question, and Open and Stop at the top. Then: a room of its own in the sidebar, writing into it (mail is always from an agent today, so yours has to be marked as yours), and what leads say to each other, which isn't kept with the mail. Teams have only been tried with Claude Code on both sides, so try Codex too.
- Fix with the room: a thread told "You have a message from the agents you work with" counts that line as yours. `SENT_BY_AGENT` in `src/nebula/workItems.ts` knows only "You have 2 messages", and one message is the common case (`pointer` in `src-tauri/src/team/brief.rs`). Found by reading, not run.

## One box, and the model said or picked (S205)
- "Have opus fix the badge", "start an opus thread to…" and "spin up codex for this" aren't read as asking for a model; the pill shows it wasn't.
- "Show usage for threads started with codex" is read as asking for Codex. The pill shows it, and a tap changes it.
- "New chat, when tapped, opens twice" starts a chat, which has no Undo.
- With nothing asked for, picking the project after Start uses that project's usual agent, which can differ from the pill.
- Claude Duet's stack of waiting cards, swiped and answered in place, on the phone's Home.
