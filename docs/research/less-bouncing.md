# Less bouncing between lists, threads and leads

Researched 2026-12-27. Decided the same day: both steps of A get built, the Active group for good
rather than as a trial, and folding Decisions into the Inbox gets a plan. The question: how to spend less attention moving between
the lists, the threads and the leads, and stop losing your place. Usage was looked at privately; its figures
aren't repeated here.

## In short

- **People work with a handful of threads at a time**, and go back to the same ones over and over. The app shows
  them through two lists, Inbox and Projects, that take each other's place in one column.
- **The app loses your place in a few definite ways.** They're small bugs, and each one makes a trip longer.
- **Pick: one steady list.** First, every list keeps its place. Then the threads you marked active sit on top of
  both lists, in an order that doesn't change by itself.
- Don't add another page. Home's Decide view was removed a day after it merged, because it was a second place to
  do what Decisions does.

## What the app does today

Steps are counted from reading a thread, with the list on the Inbox. Checked in the browser preview with
demo data, and in the code; the list-scroll rows also in the sandbox app.

| Job | Shortest way by mouse | What gets in the way |
| --- | --- | --- |
| Find a project you're working on | 2 clicks (Projects, then its row), or 3 and some typing with the filter | The list opens wherever the Inbox was scrolled |
| Answer a thread that's stopped on a prompt | 2 clicks (its row, the answer), then 1 to go back. **Answer** on the row does it in 2 without leaving | **Answer** shows only on hover |
| Write to a thread that's still running | 1 click, type, send, then 1 to go back | A running thread you've read isn't in the Inbox, so it takes a switch to Projects |
| Answer a lead | 2 clicks and Send, then 1 to go back | It opens on the first question, not the one you were on |

### Where your place is kept, and where it's lost

| Moving away and back | Kept? |
| --- | --- |
| A half-written reply, to a thread or a lead | Yes |
| The list's scroll, through Home or Settings | Yes |
| The list's scroll, between Inbox and Projects | **No.** Every list shares one scroller (`Sidebar.tsx`), so scrolling one moves the other |
| The list's scroll and its filter, through Decisions | **No.** Decisions hides the column, which takes the list down (`App.tsx`) |
| Where you were reading in a thread | **Mostly.** When the last reply is drawn short and then grows, you land at the end: the place is clamped to the short page and taken for "at the end" (`restore()` in `useReaderScroll.ts`) |
| Which of a lead's questions you were on | **No** |
| `⌘[` after going from a lead to one of its threads | **No.** Leads are left out of it (`recentThreads.ts`) |
| An open preview, when you click another thread | It stays on top of the thread you asked for |

Rows also move by themselves. The Inbox is newest first, and a finished thread can leave it once it's read.

## Pages that overlap

| Question | Answered today by | Suggestion |
| --- | --- | --- |
| What am I working on? | The Active, Recent and Pinned chips, Last open under the filter, tabs, the status bar's list | One Active group. The Active chip goes, then Last open if nobody misses it |
| What needs me? | Inbox, Decisions, the Needs you switch, the status bar's list, All projects | Keep the Inbox as the list. Decisions becomes its "one at a time" view, not a separate place |
| Where does each branch stand? | Stages, All threads, a lead's desk | Look at joining Stages and All threads |
| What should I start? | Home | Keep. It's for starting work, so it shouldn't list work too |

Related work: the held #665 keeps passages from a reply. That helps you remember what you read, and doesn't
overlap with this. #608 took agents' own threads out of the Inbox, and #632 gave every lead's page one layout.
[future-ux.md](future-ux.md) has "Answer" and "Review" kept apart, which would suit the Inbox below the Active group.

## Three ways to go

### A. One steady list (the pick)

The threads you marked active sit on top of the Inbox and of Projects: the same rows in the same place, leads
and chats included. Each says how it stands: needs a Yes, working, new reply, nothing new. A row's state changes,
its place doesn't.

![Now on the left, the pick on the right](https://raw.githubusercontent.com/yobazy/observatory/pr-shots/less-bouncing/pick-before-after.png)

- **Ten minutes with it:** you read a thread. Two rows up, another turns to "Needs a Yes". You click it, answer,
  and click back one row down. The lead you're talking to is in the group as well. You go to Projects only to
  start on something else.
- **Goes away:** the Active chip, most switching between the lists, and later the switch itself.
- **Costs:** a small change for keeping places, then a story for the group. The marks exist already.
- **Could make it worse:** marks go stale, and the group becomes one more list to tidy. It pushes the rest of
  the Inbox down. The marks already have a chip that filters by them, and that alone hasn't settled this.

### B. Answer without leaving

A prompt or question from another thread opens in a small tray at the edge of what you're reading.

![A tray with another thread's question over the open thread](https://raw.githubusercontent.com/yobazy/observatory/pr-shots/less-bouncing/b-tray.png)

- **Ten minutes with it:** you stay in one thread. Three times, a tray asks for a Yes and you give it.
- **Goes away:** short trips to press Yes, and Decisions as a page of its own.
- **Costs:** a large story. An answer has to reach the right prompt, and earlier work here needed many reviews.
- **Could make it worse:** it interrupts reading, and makes it easy to approve something without its context. It
  doesn't help you find a project or a running thread. Where prompts are the problem, a project's permission
  level removes them at no cost.

### C. A reliable way back

Back and forward buttons that go through threads, leads and pages, each opening just as you left it.

![Back and forward buttons with a list of recent places](https://raw.githubusercontent.com/yobazy/observatory/pr-shots/less-bouncing/c-back.png)

- **Ten minutes with it:** the same trips as today, but one button ends each of them where you started.
- **Goes away:** `⌘[` as a thread-only shortcut, and Last open.
- **Costs:** a story. Every page has to say where it was.
- **Could make it worse:** Back is a guess once you've been to three places. It shortens the bouncing and doesn't
  reduce it.

## The pick, and the first step

**A, in two steps**, since the first is useful whatever comes next.

1. **Lists keep their place.** Inbox, Projects and Chats each keep their own scroll. Leaving Decisions gives the
   list back with its scroll and filter. A thread always opens where you were reading. No new controls.
2. **The Active group**, in both lists, for good: no setting, and the Active chip goes.

**What should move.** After step 1: the time from switching lists to opening a thread, which the usage log can
already give. After step 2: list switches for each hour in the app. The group can only save the switches that
end at a thread you'd marked. If a week shows little change, look at
what else pulls people to the Inbox.

The log can't see scrolling, so step 1's bugs are known from trying them, not from how often they were met.

## What a second look changed

A separate read-only agent tried to disprove this, and checked the numbers and the code.

- It agreed that the place-keeping bugs are real, and said to fix them before building anything. That's now step 1.
- It showed that an earlier headline number (threads opened, looked at and left) counted long reads as waste. It
  was dropped.
- It pointed out that an Active filter already exists. So step 2 has a number that can
  fail it.
- It offered another explanation: a badge that's always lit pulls people to the Inbox. That isn't ruled out. If
  switching doesn't fall after step 2, look at what keeps the badge lit, starting with leads' old questions.

## How far to trust this

- It rests on one person's use, while the app was changing under them.
- Thread names had to be worked out from what was clicked, so some visits couldn't be matched.
- The walk-through used the browser preview. The two list-scroll losses were repeated in the sandbox app on Linux.
  Nothing was tried on the Mac.
- The "after" pictures are drawings made on the preview, not a build.
