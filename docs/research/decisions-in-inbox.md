# Folding Decisions into the Inbox: the plan

Written 2026-12-27. A plan only: nothing here is built. It follows from less-bouncing.md (#682), which found
two pages answering "what needs me?".

## In short

- The Inbox becomes the one list of what needs you. Decisions stays as the way to answer it one card at a time,
  opened from the Inbox, and stops being a place of its own.
- **The lists aren't the same today, so this isn't just moving a button.** Decisions also lists questions that a
  finished thread asked in its reply. The Inbox drops a finished thread once you've read it, open questions or not.
- Three small pull requests. The cards, their keys and the code that sends answers don't change.

## What each lists today

| What | Inbox | Decisions |
| --- | --- | --- |
| A thread stopped on a prompt | Yes, "Waiting on you" | Yes |
| A lead with open questions | Yes, "Leads asking you" | Yes, but for one that only asks to merge or archive |
| Questions in a finished thread's reply | Only until it's read | **Yes, until answered or put away** |
| Finished, nothing asked | Until it's read | No |
| Follow ups, reminders, failed pipelines | Yes | No |
| Put off with Later, and Resolved | No | Yes |

So the two counts on screen differ, and neither explains the other.

## After

**The Inbox, top to bottom:** Active (#686), then **Asking you**, then the days as now, then Later and
Resolved, folded.

- **Asking you** is Decisions' own list: prompts, questions in replies, and leads. It takes the place of "Leads
  asking you" and "Waiting on you". A lead that only asks to merge or archive stays in it, and opens its desk.
- Its heading has **Answer one by one**. That opens the cards where the thread was, as `⌥⌘J` does.
- With the cards open, the row of the card you're on is lit, and clicking another goes to its card. Esc or Done
  goes back to the thread you were in, where you were reading.
- The Decisions icon leaves the rail. The count in the status bar stays, and opens the cards.
- The heading, the cards and the status bar all show the same number, from the same list.

Threads in the Active group aren't listed again under Asking you, but they do get a card, and they count.

## Steps

1. **One list and one number.** The Inbox's two groups become Asking you, read from Decisions' list
   (`useWaitingNow`), with Later and Resolved at the foot. Decisions itself is untouched, so this can ship alone.
2. **The cards beside the list.** `⌥⌘J` and the new button open them with the Inbox showing. The cards' own
   pull-down list goes, since the Inbox is that list.
3. **Take the old way in away.** The rail icon goes, and the wording in ⌘K, Home, the assistant and
   docs/FEATURES.md follows.

The iPhone app keeps its Decisions tab: it has no Inbox beside it, so nothing there is said twice.

## What could go wrong

- **The Inbox gets longer and its badge never goes out,** as old questions come in with new ones. A badge that's
  always lit teaches you to ignore it. So the badge keeps counting what stopped or finished since you looked, plus
  prompts, and the full count sits on the Asking you heading. If that still nags, questions over a week old fold.
- **Decisions was given the page to itself on purpose.** Showing the list beside it undoes part of that. `⌘B`
  still hides the list, and that choice should be remembered for the cards.
- **A row that moves while you reach for it.** Asking you keeps the order cards are asked in, oldest first, so a new
  one joins at the end.
- **Answers going to the wrong place.** That code took many reviews. None of the steps touches it, and a review
  should fail one that does.

## To decide

1. With the cards open, does the Inbox stay beside them (suggested), or hide as it does now?
2. Does clicking a row under Asking you open its card (suggested, the thread is one click further), or its thread as
   now?

## How we'd know

Fewer changes between the Inbox and Decisions, and more answers given from cards. If people still go from the
card to its thread most of the time, the card is missing something they need, and that's the next thing to fix.
