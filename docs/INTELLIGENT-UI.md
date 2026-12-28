# Parts in a reply

A reply is prose. Where using something beats reading it, an agent can add one of six parts as a
fenced block. In a terminal, on GitHub or in an older app the block is plain text that still makes
sense; in Observatory it's drawn as part of the app.

**Prose is the default.** Use a block only when you'd pick, tick, fill in or look across it. Two options
that differ in one way are a sentence, and three numbers are a sentence. One or two blocks in a reply is
plenty. Don't repeat in prose what a block says.

Blocks go in a reply's body, under **Needs you** or in **Details**, and beside the card parts that exist
already (headline, status dots, lettered decisions, verdict), which haven't changed.

## Compare

Two to four options, each with the same few traits, one `Trait: value` a line, indented.

````
```obs-compare
2. Where should the log live?
A SQLite ★
  Setup: none
  Writes at once: one
B Postgres
  Setup: a server on pc
  Writes at once: many
```
````

- The title is optional. Starting it with a decision's number and lettering the options makes each column
  pick that decision's option under Needs you. Each letter must name the same thing in both, or there's no
  button. The option may add to the column's name after a comma, a dash or a bracket ("A SQLite, simpler").
- `★` or `(recommended)` after one name marks your pick.
- Leave out a trait an option has nothing to say on. **Only what differs** hides the rows that are alike.

## Checklist

````
```obs-checklist
Before it ships
[x] Tests pass
[ ] Try it on the iPhone
[-] New icon
```
````

- `[x]` is done, `[ ]` is open, `[-]` was skipped. Open ones are the user's to tick; they come back as a
  message naming what was done.
- What an agent still has to do itself goes in its own task list, not here.

## Chart

````
```obs-chart
Import time by batch size
Series: before, after
1,000 rows: 4.2 s, 1.3 s
10,000 rows: 38 s, 11.8 s
```
````

- One `Label: number` a line. Bars, or a line with `obs-chart line` (for something over time).
- Up to three series, named on a `Series:` line, with as many numbers on each line after it, split by
  `, ` or `|`. `–` is a missing number.
- Every number has the same unit (`$4`, `12%`, `38 s`), since they share one scale. Up to 24 bars or 120
  points.

## Pictures

````
```obs-shots
The orders page
Before: /tmp/shots/before.png
After: /tmp/shots/after.png
```
````

- `Caption: path` or just a path, up to 12. Files only: absolute, from `~/`, or relative to the checkout.
  Never a web address.

## Form

````
```obs-form
Invoice defaults
Due in: [30] days
Currency: (USD) | EUR | GBP
Note on every invoice: [ ]
```
````

- `[ ]` is a box to type in, `[30]` one that starts filled, and a word after it is its unit. `a | b | c` is
  a choice, with brackets round the one it starts on. Up to ten fields.
- A form asks something, so it's shown under Needs you wherever it's written. Its answers come back as one
  message, a line a field: `- Due in: 14 days`.
- Two forms in one reply need two titles: a second with the same one shows as text.
- For a choice between a few options, use a lettered decision. Never ask for a password or a key.

## Next steps

````
```obs-do
Preview: docs/plan.html
Task: Fix the import test that fails at random
Merge: #42
Project: garden-planner
```
````

- One to four lines, each one of these four actions, written just so. Anything else and the block is text.
- `Preview:` opens a file from the thread's own checkout beside it. One that isn't there, or is a link to
  somewhere else, has no button.
- `Task:` opens New task filled in with those words (up to 800 characters), in the thread's project. Nothing
  starts until the user presses Start. It can't begin with a mark such as `/`, `!` or `#`.
- `Merge:` is for the pull request of the thread's own branch, once it's ready to merge. It asks first,
  naming the pull request, its branch and where it merges, all from GitHub. If any of that changes before
  the yes, nothing merges. There's no button when GitHub's branch isn't the checkout's own, comes from a
  fork, or has a name with anything but plain letters, digits and `-_./+#@=,` in it.
- `Project:` is for work whose project isn't in the app yet. A short folder name opens **Create new project**
  with it filled in; a repository (`https://…`, `git@host:owner/repo`, or `owner/repo` on GitHub) opens
  **Clone from URL**. Nothing is made until the user presses Create or Clone. From a chat, New task then opens
  in the new project on what was said, so the chat can go on there. The address can't hold a password, a port
  or a query.
- A task, a merge and a project are offered on the latest reply only.
- On the phone the same steps are buttons, but `Merge:` opens the pull request on GitHub instead: nothing
  merges from a reply there.

## When a block isn't right

A block that doesn't follow the rules above, that this version doesn't know, or that's never closed shows
as its text. Nothing is guessed: a chart with one unreadable number is text, not a chart missing a bar.

A block is text from an agent, so it's treated as untrusted. Its words are drawn as they're written: only
`` `code` ``, `**bold**` and, where nothing is sent back, a `[link](https://…)` mean anything, and HTML shows
as its characters. So a block can't run anything on its own, load anything from the web or hide words in what it asks you
to send. Nothing goes until you send: by the block's button, or with your next reply. What you've ticked or
filled in goes along with that, named beside the reply box, where `×` leaves it out. In Decisions and a lead's
chat it's written into the reply box as you go.

The rest of a reply, and a document in the preview, can't get round that either: its HTML keeps no styles,
classes, controls or names of the app's (`src/nebula/safeHtml.ts`), so it can't reword, cover or imitate a
button or the question a merge asks. A document's diagram can colour its own parts, but nothing
outside it, drawn or broken (`src/nebula/mermaid.ts`).

On the phone they're drawn with its own controls, and what you've put in is named on the line over Send, with
the same `×`. In its Decisions tab a card with a form opens to be filled in, and is never sent by a swipe.

## In the code

| What | Where |
| --- | --- |
| Reading blocks (pure, shared with the phone) | `src/nebula/replyBlocks.ts`, `blockChart.ts`, `blockForm.ts` |
| Their words, and what's never shown | `src/nebula/blockText.ts` |
| What you've put in, and the message it makes | `src/nebula/blockHeld.ts` |
| Next steps: what each may do, and a merge's two looks | `src/nebula/blockDo.ts`, `replyMerge.ts` |
| What HTML in a reply or a document may be | `src/nebula/safeHtml.ts` |
| Drawing them on the Mac | `src/components/blocks/` |
| Drawing them on the phone, and what goes along there | `mobile/src/components/blocks/`, `mobile/src/nebula/replyBlocks.ts`, `answer.ts` |
| Forms moved under Needs you | `withFormsApart`, used by `readCard` in `replycard.ts` |
| Tests | `tests/replyBlocks.test.mjs`, `tests/blockDo.test.mjs`, `tests/doBlock.test.mjs`, `mobile/tests/replyBlocks.test.ts` |
