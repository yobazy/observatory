# Where the interface is heading, and what Observatory could do next

Researched 2026-12-24. Nothing here is built or decided. Story numbers (S92) are in
[SPEC.md](../../SPEC.md).

## In short

- Agent apps are settling on the shape Observatory already has: threads by project, a lead that starts
  others, a review panel beside the conversation, a phone that answers.
- **The next problem is your attention, not the number of agents.** Tools that show more agents get
  more work started. They haven't been shown to give people more control over it.
- **Trust is moving from "may I?" to "show me".** People approve nearly every prompt, so the useful
  moment is afterwards: what was done, who passed it, and what proves it.
- Observatory is strong on starting, answering and merging. It's weaker on proof, and on keeping
  "answer this" apart from "look at this".

**Try next:** [five things](#try-next), starting with a small one.

## The trends

### 1. Lists are grouped by what you have to do

Project folders are giving way to groups that name your next action, with "it asked you something" kept
apart from "it's ready to look at".

- **Claude Code's agent view** groups sessions as Ready for review, Needs input, Working and Completed.
  You can reply from a peek without opening the session, though permission prompts still need it open.
  ([docs](https://code.claude.com/docs/en/agent-view))
- **Superset** sorts work into Needs attention, Working, Needs review, Idle and Merged, as a list or a
  board, with one view of every machine.
  ([August 2026](https://paradev.com/changelog/2026-08-16-workspaces-triage-editable-markdown))
- **GitHub's pull request inbox** groups by review requested, needs fixing and ready to merge.
  ([July 2026](https://blog.github.com/changelog/2026-07-09-new-pull-requests-dashboard-is-now-generally-available/))

Unread and unanswered need separate marks. A Claude Desktop user reported that a question vanished from
the list once it had been looked at. That was fixed, and a later comment asks for the opposite.
([issue](https://github.com/anthropics/claude-code/issues/100228))

### 2. One lead conversation, with its workers folded under it

- **Conductor's Conductors** are long-running chats that start other chats. The sidebar row opens to show
  them, and it flags itself only when it needs a decision.
  ([December 2026](https://www.conductor.build/changelog/0.107.0-introducing-conductors))
- **Devin** folds child sessions under their parent, and a closed parent still shows their pull requests.
  ([2026 release notes](https://docs.devin.ai/release-notes/2026))
- **Claude Code Projects** has one coordinator conversation and an overview of what's ready, waiting on
  you or working. ([docs](https://code.claude.com/docs/en/claude-projects.md))

### 3. Approval prompts become the exception

The order is becoming: a sandbox, then a reviewing model, then you.

- **Anthropic** says people approve 97% of permission prompts. In its test, paid testers caught a
  dangerous command 13.6% of the time, and its automatic mode blocked 89% of the same commands.
  ([August 2026](https://claude.com/blog/auto-mode-default-in-claude-code)) An earlier post says that
  mode missed 17% of real overeager actions.
  ([March 2026](https://www.anthropic.com/engineering/claude-code-auto-mode))
- **Codex** has a separate agent judge requests to leave the sandbox. OpenAI says sessions stop for a
  person about 200 times less often, and that it isn't a security guarantee.
  ([April 2026](https://openai.com/safety-alignment/auto-review/))
- **Cursor** says sandboxed agents stop 40% less often.
  ([February 2026](https://cursor.com/blog/agent-sandboxing))

These are the vendors' own numbers about their own features.

### 4. Proof replaces the agent's word

- **Cursor's cloud agents** attach videos, screenshots and logs to their pull requests.
  ([February 2026](https://cursor.com/blog/agent-computer-use))
- **Google Antigravity** has you review plans, screenshots and recordings instead of raw logs, and
  comment without stopping the agent.
  ([November 2025](https://developers.googleblog.com/build-with-google-antigravity-our-new-agentic-development-platform/))
- **GitHub Copilot** puts a link to the session that wrote it in every commit.
  ([March 2026](https://blog.github.com/changelog/2026-03-20-trace-any-copilot-coding-agent-commit-to-its-session-logs/))

There's good reason for it. In one study, 37% of 435 coding-agent reports made at least one untrue claim.
Among 339 such claims, overstated success was the most common kind (69%).
([November 2026](https://arxiv.org/abs/2611.25760)) A second model reading the report isn't enough:
language-model judges were poor at spotting false success.
([June 2026](https://arxiv.org/abs/2606.09863))

### 5. Review is laid out for a reader, and merging gets written rules

- **Devin Review** groups related changes, orders them and explains each one.
  ([January 2026](https://cognition.com/blog/devin-review))
- **CodeRabbit** numbers the layers of a change in the order someone would explain it.
  ([docs](https://docs.coderabbit.ai/pr-reviews/change-stack))
- **Claude Approvals** keeps who may approve what in a policy file, says what's still missing, and has a
  trial mode that only reports what it would have done.
  ([docs](https://code.claude.com/docs/en/approvals))

One company found that 43% of its merged pull requests were last approved on a commit older than the one
that merged. ([Rootly, November 2026](https://rootly.com/blog/when-should-ai-be-allowed-to-approve-a-pull-request))

### 6. Attention is the limit, so interfaces get calmer

- **ParallelPilot** (Microsoft Research, 16 people) is a dashboard for several agents. The most people ran
  at once rose from 2.3 to 3.3 and they finished 63% more short tasks. Their sense of control, and of
  whether stepping in worked, didn't improve significantly.
  ([September 2026](https://arxiv.org/html/2609.33113))
- **Linear** added a Priority inbox that separates what needs you from what can wait.
  ([September 2026](https://linear.app/changelog/2026-09-03-priority-inbox)) The rule behind its redesign:
  "Don't compete for attention you haven't earned."
  ([March 2026](https://linear.app/now/behind-the-latest-design-refresh))
- **Batching works.** In a trial with 237 people, phone notifications delivered three times a day were
  better for attention and mood than a constant stream, and better than none.
  ([2019](https://scholars.duke.edu/publication/1402953))

A two-person team that ran up to 19 agents for four weeks found that agents answered in minutes. Requests
waited on the person coordinating, and on approvals.
([October 2026](https://arxiv.org/abs/2611.00689))

### 7. Voice splits into dictation and conversation

- **Claude Code's dictation** shows words dimmed until they're final, and adds the project and branch
  names as hints so they're heard correctly.
  ([docs](https://code.claude.com/docs/en/voice-dictation))
- **Cursor's voice chat** is a live call: ask what an agent is doing, hear updates, switch between a
  project's workers. On an iPhone, Siri can start one.
  ([November 2026](https://cursor.com/changelog/voice-chat))
- **OpenAI's voice guide** says to confirm before a change but not before a lookup, to read names back,
  and to say "done" only once it is.
  ([guide](https://developers.openai.com/api/docs/guides/voice-prompting))

Mishearing has a cost. In a study with simulated transcription errors, accuracy fell in every
instruction-tuned model tested. Losing a word hurt far more than gaining one.
([August 2026](https://arxiv.org/abs/2608.03970))

### 8. The phone is for deciding

- **Codex in the ChatGPT app** has live threads, approvals, questions, diffs and test results, while the
  files stay on the computer.
  ([May 2026](https://openai.com/index/work-with-codex-from-anywhere/))
- **GitHub Mobile** shows an agent's progress as a Live Activity on the lock screen.
  ([February 2026](https://blog.github.com/changelog/2026-02-26-github-mobile-track-coding-agent-progress-in-real-time-with-live-notifications/))
- **Claude Code Remote Control** skips phone notifications while you're typing at the connected terminal.
  ([docs](https://code.claude.com/docs/en/remote-control))

Apple's advice is one Live Activity that rotates through events, not several. It should run for at most
eight hours, with no push for the same update.
([guidelines](https://developer.apple.com/tutorials/data/design/human-interface-guidelines/live-activities.json))

### 9. Generated interfaces, built from approved parts

- **A2UI** has the agent choose from the app's own components instead of sending code.
  ([InfoQ, December 2026](https://infoq.com/news/2026/12/google-a2ui-1/))
- **MCP Apps** lets a tool send a page, which the app shows in a sealed frame.
  ([January 2026](https://blog.modelcontextprotocol.io/posts/2026-01-26-mcp-apps/))
- **Claude Code's question cards** have a fixed shape: one to four questions, two to four options each,
  with optional previews. ([docs](https://code.claude.com/docs/en/agent-sdk/user-input))

Stability matters more than novelty. In a 12-person study, people kept approving generated screens when
their layout rules were remembered (74%, then 61% later in the session). Without those rules it fell from
71% to 33%. ([November 2026](https://arxiv.org/html/2608.25565))

### 10. Motion and polish serve reading

- **Apple** toned down Liquid Glass in iOS and macOS 27, with stronger diffusion and a slider for the
  tint. ([MacRumors, June 2026](https://macrumors.com/2026/06/10/how-liquid-glass-is-changing-in-ios-27))
  Nielsen Norman Group had criticised its low contrast and controls that move.
  ([October 2025](https://nngroup.com/articles/liquid-glass))
- **Google's Material 3 Expressive** tests found the right control 33% faster with bolder design
  ([48 people](https://research.google/pubs/usability-hasnt-peaked-exploring-how-expressive-design-overcomes-the-usability-plateau/)).
  Its wider programme found that dropping familiar lists or text labels hurt.
  ([Google Design](https://design.google/library/expressive-material-design-google-research))
- **Streaming text**: a steady pace of about 600 words a minute was preferred, and scrambled reveals did
  worst. ([April 2025](https://arxiv.org/html/2504.20365v1))

[MOTION.md](../MOTION.md) already follows most of this.

## What Observatory already has

I checked each idea below against the docs and the code, and dropped the ones that exist. These are at or
ahead of what I found elsewhere:

- One row for a builder and its reviewers, with a stage worked out from facts (S161, S162).
- A lead's desk with named questions, and a lead that's woken only when there's something to do (S149, S150).
- Decisions across machines, answered together after a list of what will be sent.
- Quiet hours, check-ins and a morning brief (S98).
- Turn summaries built from what the agent ran, not from what it says.

## Improvements, ranked

Ranked by payoff for the effort, by judgement and not by measurement. **S** is one small pull request,
**M** is a story, **L** is several stories or a new native build.

| # | Improvement | Touches | Effort | Payoff |
| --- | --- | --- | :-: | --- |
| 1 | [A receipt for every merge](#1-a-receipt-for-every-merge) | Stages, lead's desk (S31, S92, S162) | M | You can trust merges you didn't watch |
| 2 | [Claims checked against the log](#2-claims-checked-against-the-log) | Read view, Decisions, phone cards (S80) | M | "Tests pass" means they did |
| 3 | ["Answer" and "Review" kept apart](#3-answer-and-review-kept-apart) | Stages, Tasks, rail, Home (S92, S96, S122) | M | You see at once who is blocked |
| 4 | [Dictation that knows your names](#4-dictation-that-knows-your-names) | Mic on web and phone (S50, S65) | S | Fewer wrong words in every prompt |
| 5 | [Diffs in reading order](#5-diffs-in-reading-order) | Review changes, phone Changes (S66) | S, then M | Faster, better reviews |
| 6 | [New work waits when reviews pile up](#6-new-work-waits-when-reviews-pile-up) | Dispatch, leads (S28, S152) | S | Agents stop outrunning you |
| 7 | [A quiet phone while you're at the Mac](#7-a-quiet-phone-while-youre-at-the-mac) | Phone notifications (S64, S98) | S | No double buzz |
| 8 | [One log of what was done for you](#8-one-log-of-what-was-done-for-you) | Inbox, Settings (S39, S156, S160, S165) | M | One place to check what ran unwatched |
| 9 | [Teammates folded under their starter](#9-teammates-folded-under-their-starter) | Sidebar (S33, S161) | M | A calmer sidebar |
| 10 | [Answer a prompt by voice](#10-answer-a-prompt-by-voice) | Phone, Do row (S78, S142) | M | Decisions while walking |
| 11 | [One Live Activity](#11-one-live-activity) | iPhone app (S56, S64) | L | A glance instead of opening the app |
| 12 | [Put back what a turn changed](#12-put-back-what-a-turn-changed) | Read view | L | Bad turns cost less |
| 13 | [A real sandbox under Run free](#13-a-real-sandbox-under-run-free) | Permissions (S113) | L | Limits that can't be talked round |
| 14 | [Ask about a thread without disturbing it](#14-ask-about-a-thread-without-disturbing-it) | Read view | M | Answers without interrupting |
| 15 | [Snooze until something changes](#15-snooze-until-something-changes) | Remind me, Inbox (S120) | S | Less checking back |
| 16 | [Follow the Mac's contrast settings](#16-follow-the-macs-contrast-settings) | Settings › Appearance | S | Easier to read for people who need it |
| 17 | [A live call with the assistant](#17-a-live-call-with-the-assistant) | Assistant (S97) | L | Hands-free control, later |

### 1. A receipt for every merge

A merged card gets one line: "Merged by the observatory lead at `a1b2c3d`. Review passed on that commit.
4 of 4 checks. No screenshot." It opens to the review comment and the checks. When something is missing it
says so, such as a review that passed an older commit, or no review at all.

Most of the facts are already there: a lead's merge asks GitHub about the exact commit, and S162 ignores a
pass older than the last commit. They aren't kept together or shown afterwards. Today Stages also calls a
green pull request **Ready** when nobody has reviewed it, and the same line would show that before the merge.
(Trends 4 and 5.)

### 2. Claims checked against the log

When a reply says tests passed or something was pushed, the card marks the claim **ran, passed**,
**ran, failed** or **not seen in the log**. `turnsummary.ts` already reads what the agent ran, so no model
is needed. That matters, because models are poor at judging this.

Keep it to a few claims that can be checked: tests, build, commit, push, pull request. "Not seen" has to
stay neutral, since the work may have happened in an earlier turn or a subagent. The same marks can go on
the `evidence:` part of a `DONE` report. (Trend 4.)

### 3. "Answer" and "Review" kept apart

The sidebar already says Needs you or Ready for review (S122). Stages' **Needs you** column still mixes threads
stopped on a question with threads that simply finished, and so does the phone's **Ready for you**, though it
lists the questions first.

Use two groups with the same names on every page. **Answer** means an agent is stopped until you reply.
**Review** means it's done and can wait. Only Answer counts in badges and pushes. Use the change to give the
rail, status bar, pet and Home one shared count, since the status bar's is worked out separately from the
rail's. (Trends 1 and 6.)

### 4. Dictation that knows your names

Observatory sends Whisper the recording and the model's name, and nothing else (`transcribe.rs`). Send it the
project, the branch, open threads' names and a short list of your own words as hints. "Nebula", "worktree"
and project names are the words it's most likely to get wrong, and the ones that decide where a task goes.

First check that pc's Whisper server uses hints, and that they help, on a few real recordings. This covers
the app's own mic. A dictation app on the Mac has its own dictionary. (Trend 7.)

### 5. Diffs in reading order

Files are listed alphabetically (`diff.ts`), so a lockfile can come before the change that matters.

- **First, S:** the main code, then its tests, then docs, with generated files and lockfiles folded at the
  end. Plain rules, no model.
- **Then, M:** the thread's own agent groups the files and gives each group a sentence. Every file stays
  listed, and anything it left out is shown under "not explained".

(Trend 5.)

### 6. New work waits when reviews pile up

S152 holds a start when the machine is short of memory. Add your attention as a limit: when more than a set
number of pieces of work are waiting for your review, Dispatch and leads hold new starts and say why
("Waiting: 6 to review"). Work you start by hand always starts. Off by default, with 5 suggested.
(Trend 6.)

### 7. A quiet phone while you're at the Mac

The Mac app skips its own banner for a thread you're looking at. I found nothing like that in the phone's push
code. Hold the phone's push while the Mac is in use, and send it after a couple of minutes if the thread is
still waiting. The icon's number still updates. (Trend 8.)

### 8. One log of what was done for you

Permission decisions, traffic between agents, a lead's actions and clean-ups are each recorded, in different
places. Put them in one list by time, across machines: started, answered, approved, merged, deleted. Each
line says who did it, under which setting, and whether it can be undone. Open it from the morning brief with
"14 things done overnight".

It's a page to check now and then, so it gets no badge. (Trends 3 and 5.)

### 9. Teammates folded under their starter

FEATURES.md notes that teammates aren't folded yet. Fold them as S161 does reviewers, with a count and the
most urgent state showing on the closed row, so nothing that needs you is hidden. (Trend 2.)

### 10. Answer a prompt by voice

On the phone, a waiting thread's card reads its question and options aloud, then listens for a letter. It says
back what it will do before anything is sent ("B, delete the old branch. Send?"). Only letters pick an answer,
which is the rule already settled for the assistant. LATER.md has the desktop half under S142. (Trend 7.)

### 11. One Live Activity

One for everything, not one per thread: "3 working · 1 needs you", with the oldest question. It should start
only when you ask or when something is waiting, and end when work stops. iOS can also show it on the Watch and
in the Mac's menu bar.

This needs a native extension, a new Xcode build and Apple's push key, so do it when a new build is due
anyway. (Trend 8.)

### 12. Put back what a turn changed

Keep a hidden git snapshot before each turn, then offer **Put files back to before this turn**, showing the
diff first. It must say what it doesn't cover: pushes, deleted databases, messages sent. Claude Code's own
rewind misses files changed by shell commands
([docs](https://code.claude.com/docs/en/checkpointing)), and a git snapshot would catch those that git
doesn't ignore. (Trend 4.)

### 13. A real sandbox under Run free

LATER.md (S113) already says that reading commands can't be made sound, and suggests the operating system's
sandbox. The evidence supports it: Anthropic saw 84% fewer prompts with one
([October 2025](https://www.anthropic.com/engineering/claude-code-sandboxing)). Start with a trial that only
logs what would have been blocked. (Trend 3.)

### 14. Ask about a thread without disturbing it

A side box answers "why did you pick this library?" from the thread's log, using a separate small call, so the
working agent isn't interrupted. Claude Code's desktop app has side chats like this.
([April 2026](https://claude.com/blog/claude-code-desktop-redesign)) Next-prompt suggestions already make a
similar call. (Trend 6.)

### 15. Snooze until something changes

**Remind me** only takes times. Add **When it needs me** and **When its checks finish**. Linear's Workbench
has the first. ([docs](https://linear.app/docs/workbench)) (Trend 6.)

### 16. Follow the Mac's contrast settings

The app follows Reduce Motion. I found nothing in the styles for Increase Contrast or Reduce Transparency.
Add both, and check text contrast in all six themes. (Trend 10.)

### 17. A live call with the assistant

Talk to the assistant while threads run, and hear when something needs you. Wait until the assistant can act in
the app safely, with undo (planned as S175 to S177, on another branch). Without that, a call can only chat.
(Trend 7.)

## Try next

In this order. The first is small, and each of the others stands alone.

1. **Dictation that knows your names** (S). It touches the way you work most, and a few recordings will show
   whether it helps.
2. **"Answer" and "Review" kept apart** (M). It settles the words the others use.
3. **A receipt for every merge** (M). Leads already merge with every app closed, so this is the biggest gap in
   trust.
4. **Claims checked against the log** (M). The log reading exists; this puts it where you decide.
5. **Diffs in reading order** (S for the first half). Plain rules, and useful the same day.

## What to leave alone

- **Screens a model redraws.** Keep reply cards and their fixed parts. Changing layouts lose people.
- **Another overview page.** Home, Inbox, Decisions, Threads, Stages, the task board and the desk all show
  what needs you. Improve one before adding an eighth.
- **More approval prompts.** People stop reading them. Spend that effort on proof and undo.
- **Guessing an answer from loose words,** by voice or typing.

## How far to trust this

- Read-only agents did the web reading. Every page linked here was opened, mostly through a tool that
  summarises pages, and some long pages were read only in part. A second agent re-opened 18 of the sources
  this leans on most. It corrected five claims, and those corrections are in the text.
- Most product numbers come from the company selling the product. The studies are small: 12 to 48 people,
  often on short tasks.
- The notification trial is from 2019 and wasn't about agents.
- Three sources are press or other secondary reports, named in their links: InfoQ, MacRumors and the Nielsen
  Norman Group review, which is expert opinion and not a user test.
- I found no controlled study of phone approvals, Live Activities or morning briefs for coding agents, and no
  independent test of dictating prompts against typing them.
- The app wasn't run for this. "I found nothing" means a search of the code and docs on this branch.
- One page, the Jules changelog, had text telling coding agents to read sign-in details from the system
  keychain. It was ignored, and it isn't used as a source.
