# What Observatory's killer feature should be

Researched 2026-12-27. Nothing here is built or decided. It builds on
[future-ux.md](future-ux.md), which has the wider trends. Story numbers (S92) are in
[SPEC.md](../../SPEC.md).

## Where this stands

Updated 2026-12-27, after the maintainer read it. **The killer feature is still open.** Decisions, recommended
below, was turned down as too small: it improves a chore, and doesn't let anyone do something new. A
project that runs itself (candidate 2, taken further) didn't convince either.

Three other ideas are wanted in the app, though none is the answer yet. They're in
[LATER.md](../../LATER.md) and nobody has checked rivals for them:

- **Software that changes while you use it.** Mark what's wrong in the running app, and the fix turns up in
  it, with a switch for each change.
- **Walled projects.** Each has its own files, keys and accounts, and only leads can ask across.
- **It learns how you decide.** Leads answer more of what you would have answered the same way.

One finding is worth holding on to: **makers and users name different features.** Orca leads with bots, and people
say they came for the phone and other machines. Roam leads with working together, and its first users like
the workspace.

Four more rounds of research follow. After them is the study as first written.

## Second round: what are we not considering?

Added 2026-12-27. Three more read-only searches, started from what people struggle with and not from our own ideas.
Each source was opened once and not re-checked. Reddit, X and Discord aren't covered.

**What people struggle with most**

- **They lose track of their own work.** "I literally forget what I did yesterday, or day before."
  ([Hacker News, 23 December](https://news.ycombinator.com/item?id=51028081)) Another spends "about 30-40% of my
  time just asking for summaries" ([reply](https://news.ycombinator.com/item?id=51030735)).
- **They can't trust "done".** At least seven places, and a crowded market.
- **Work and personal accounts mix.** The request for several accounts in Claude's desktop app has
  [1,737 reactions](https://github.com/anthropics/claude-code/issues/18435). It's the best-proven reason to
  switch, and easy for others to copy. It would be the first piece of walled projects.
- **Remaking a tool is easier than using someone else's.** "Creating a clone of someone's tool is significantly
  easier than figuring out how to host and deploy that same tool."
  ([15 December](https://news.ycombinator.com/item?id=50912960))
- **Nobody uses what gets built.** "Everyone is building something and no one is using anything"
  ([26 December](https://news.ycombinator.com/item?id=51061881), 1,789 points).

**The strongest new idea: "I want that, in mine".** Point at one feature in someone else's app, and your agents
build it into yours, with what its author learned: what was tried, what failed and why. Every shared app can carry
the link, so using it shows it to someone new. Observatory keeps the threads a feature was built in, so it could draft those
notes; the author would have to check them before anything is shared.

- Near it: Karpathy's [idea file](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f), and
  [replica-skill](https://github.com/Jakeschincariol/replica-skill), which copies whole apps. Splicer reportedly
  moves features between repositories; its page couldn't be opened.
- Against it: licences, and a screenshot may do nearly as well. No one was found asking for it in these words.
- Test: rebuild one open-source feature twice, from the link alone and with the author's notes.

**Also new: "change your mind".** Change one early decision and only what depended on it is redone. Nobody was found
doing it reliably.

**Contribute to Pi instead?** The evidence says no, but support it properly. Pi is the fastest growing by
[npm downloads](https://api.npmjs.org/downloads/range/2026-07-01:2026-12-26/@earendil-works/pi-coding-agent), which
aren't users, and still behind Claude Code and Codex. Its
[contribution rules](https://github.com/earendil-works/pi/blob/main/CONTRIBUTING.md) close newcomers' pull requests
until a maintainer lets them in, and few of December's merges came from outsiders. Pi Durable is
[marked experimental](https://github.com/earendil-works/pi/blob/main/packages/durable/README.md). The opening is a
native iPhone app, which Roam's makers [chose not to build](https://earendil.com/posts/pi-roam/).

## Third round: bolder ideas

Added 2026-12-27. **Still open.** "I want that, in mine" was judged good, but not it. Four Codex agents (GPT-6.3-Astra)
then searched from four directions: working back from 2029, borrowing from other fields, apps people can reshape, and
what happens between people who all build. A fifth tried to knock down the idea two of them shared and checked eight sources.
Other links were opened by one agent only. No idea here has been tried with anyone.

**Splicer, and why not just ask your agent?** You would just ask. [Splicer](https://github.com/adamblackman/splicer)
is a hackathon project with one star and two commits. It copies a feature between two repositories and adapts it. No
users other than its maker were found. What it gets right is that working code holds fixes a fresh build would lose. That's worth
a small command (give the agent both projects), not a product.

**1. Everyone gets their own version.** *"I gave twelve people twelve versions of my app, and I still only maintain
one."* Anyone using an app changes their copy by asking. Updates keep arriving, agents carry each person's changes
across, and the good ones can be sent back to the maker. Observatory would be the first app to work this way, then
apps built with it could.

- For it: two directions reached it unprompted, and a third was pointed at it. It also covers the wish that people can
  adapt Observatory itself.
- Near it: Pi and [Claude Code mods](https://claude.com/resources/articles/claude-code-mods) let you change the tool,
  [Agent-Native](https://www.agent-native.com/) offers editable open-source apps, and
  [ForkSync](https://github.com/loongxjin/forksync) merges updates into changed copies. No one was found giving it to
  the users of any app you build, but this one hasn't had a sceptic's search.
- Against it: most people may not want to change software, and one quietly broken change loses their trust.
- Test: ten people who use agents each ask for one change to Observatory and get it that day. Drop it as the headline
  if fewer than four come back for a second.

**2. Show it, don't say it.** Put a result right with your hands, such as an invoice total. Agents each guess the
rule, the app asks about the one real case where they disagree, and your corrections stay as tests.

- For it: two directions reached it separately. In a [study of 18 people](https://arxiv.org/abs/2608.26359) making maps, 6%
  of edits were made in words when they could also use their hands.
- Against it: the sceptic scored it 9/10 as a demo and 3/10 as a reason to switch. The method is old
  ([FlashProg, 2015](https://alexpolozov.com/papers/uist2015-disambiguation.pdf)), a correction can mean several things, and
  Cursor could add it. No product was found doing the whole loop in a running app.

**3. Join with mine.** Two people's homemade apps are connected by their agents, which agree on what passes between
them. It's multiplayer for what people make. Against it: it needs two builders, and the apps can disagree about what
a word means.

**Also worth keeping:** a video of an agent's work that you tap to take over at that moment
([Orveli](https://juanitavanreenen.github.io/orveli/) shows it without the server side); an editor made for the
problem in front of you ([Cursor's canvases](https://cursor.com/blog/canvas) are close); and trying your app as
if you'd used it for a year.

## Fourth round: what people already long for

Added 2026-12-27. **Still open.** None of round three was it. This round had two phases, with GPT-6.3-Astra in Codex. Four agents
gathered evidence (switching stories, homemade workarounds, how other killer features came about, and people who
don't code). Four more each dug into one lead. A ninth checked nine of the sources, which all held, and argued
against the best idea. Everything else was opened once.

**The finding: people want to stay the author of what they build.** Three of the first four agents reached this
separately.

- One developer [left Codex, though he preferred its code](https://inselnova.com/chronicle/2026-06-18-claude-code-vs-codex/),
  because it made more than he could review. Another [went back to Cursor](https://www.reddit.com/r/cursor/comments/1oew917/)
  after feeling cut off from their own code.
- People install [quizzes that block their own pushes](https://github.com/guilyx/grip) until they can explain the change.
- [Mitchell Hashimoto](https://mitchellh.com/writing/my-ai-adoption-journey) runs one agent in the background, with
  notifications off. Running more agents isn't what everyone wants.
- Against it: plenty of people are happy not to read the code, and nobody was found asking for the feature below.

**1. Use it before it's built (the pick).** *"When my app can't do something yet, I tell it what should happen and
keep using it. The code catches up behind me."* The main thing on screen is the app you're making, not a list of
agents. A new behaviour is faked at once on throwaway data and marked as pretend. You use it, notice what's wrong
and change your mind. Agents write the real code behind you, checked against what you did, and then the mark goes. You can keep
the part you enjoy and write it by hand.

- For it: two of the four digs met here, one from "stay the author" and one from "I find out what I want by using it".
- Against it: the sceptic gave it 10/10 as a demo, 5/10 as a reason to switch and 4/10 for being hard to copy, and
  wouldn't switch today. Faking can lie, everything is made twice, and faster models shrink the wait it removes.
- Near it: [Cursor's Design Mode](https://cursor.com/blog/design-mode),
  [Google Stitch](https://blog.google/innovation-and-ai/technology/developers-tools/gemini-decisions-api/), and
  [A-JIT](https://arxiv.org/pdf/2609.10248), a research system that runs unfinished programs. No product was found doing
  the whole of it.
- Test: one small web app, with the fake parts prepared by hand. Drop it if a plain fast preview feels as good.

**2. Tear off.** Select part of an app you made and give someone a working copy of just that part, with only the data
you chose. 10/10 as a demo and 4/10 for people switching, both by the agent that proposed it.

**3. Soundcheck.** Hear what your app does while you walk, such as twelve emails going out when there should be two.
Lights and sounds that show what agents are doing are a real wish: a
[USB light](https://www.reddit.com/r/ClaudeAI/comments/1xcdwdx/) got 2,864 votes. That makes a nice small feature.

**What this method can't do.** The agent that studied 13 products called desk research alone the wrong way to find a
killer feature. It finds where to look. The proof is what someone refuses to give back after using it.

## Fifth round: from what the maintainer already does

Added 2026-12-27. **Still open: nothing reached the bar.** The bar is now 9 out of 10 on "reason to switch". This round started
from how the maintainer uses Observatory, not from the web. The clearest habit: marking a moment, which is pointing
at what's wrong in the running app and having an agent fix it. It starts more threads than anything else counted. Three agents
looked for ideas in those habits. A fourth, with no part in them, scored the finalists and set the scale by scoring known
tools as they looked before launch.

| | Reason to switch |
| --- | --- |
| Claude Code, before launch | 7 |
| Cursor's Tab, before launch | 7 |
| Figma's multiplayer, before launch | 6 |
| **Fix any app you've made from inside it** | **7** |
| A phone deck of working versions, where each "no" is replaced by something closer | 6 |
| Everyone gets their own version (round three) | 5 |
| Agents that know your taste | 5 |
| Use it before it's built (round four) | 4 |
| Decisions (the first pick) | 4 |

These are one agent's judgements, and it knew how the known tools turned out. Its view is that 7 is strong before
anyone has used a thing, and a 9 can only be seen in people who object when it's taken away.

**Fix any app you've made from inside it.** *"I shook my own app on the bus, circled the ugly bit, and it was fixed
before my stop."* You carry on using the app while agents at home make the fix, and it appears on the same screen with "Put
it back". Someone you gave the app to can do the same, and their request waits for your yes.

- For it: two of the three agents reached it separately, and people build pieces of it by hand.
  [Friends sharing an app over Tailscale](https://tailscale.com/blog/vibe-coding-app-tailscale-sharing) send requests from
  inside it for an agent to fix.
- Near it: [Pointfix](https://pointfix.dev/) and [Gui](https://usegui.com/) do the pointing at a desk,
  [Tellfix](https://tellfix.app/) takes reports from an app's users, and
  [Vibecode](https://www.vibecodeapp.com/docs/getting-started/pinch-to-build) has the phone gesture inside its own app.
  No one was found doing the whole of it, on a real phone with the fix coming back.
- Against it: people may want the button without switching apps. Many builders have no app they use daily. Apple's
  [rule 2.5.2](https://developer.apple.com/app-store/review/guidelines/) bars App Store apps from downloading code that
  changes what they do, so it suits web apps and your own development builds. What others type is untrusted input to an agent.
- It's a larger form of "software that changes while you use it", already wanted in LATER.md.
- Test: the maintainer's other apps first, then ten people with an app they use weekly. Switch it off after two weeks.
  It's a 9 if most used it on four days of the second week, most fixes were kept first time, half ask for it back
  unprompted, and four now start most of their work in Observatory.

## In short

| Tool | People choose it because | How sure |
| --- | --- | --- |
| Orca | The same agents are reachable from any of their machines and their phone | Fairly: about ten independent comments |
| Pi | It's small, and you change it by asking it to change itself | Well supported |
| Pi Roam | It's a ready-made workspace on your own server that agents can extend | Weak: three users, six days in |

**Recommendation: Decisions.** *Run ten agents. Answer them all in one sitting.*

Every agent's question, from every project and machine, becomes a card with lettered options and the
agent's own pick. You go through them and send all the answers together. Observatory has this today, on
the Mac and the phone. I found no other tool that does all of it, though two small ones do part.

It has a hole that matters more than any new feature: **for a new user, most questions wouldn't reach it.**
Agents have to be told to write their questions as cards, and the app doesn't tell them.
[Fix that first](#what-to-do-first). It's small.

## Orca

**The one feature: your agents, from any machine or your phone.** Orca's own headline is different:
"Run Claude Code, Codex, and any other coding agent in parallel, each in its own worktree"
([orca.dev](https://orca.dev)). Since 21 November its README has led with
[bots](https://github.com/stablyai/orca/commit/0aacd8a36). I found nobody who said they chose it for bots.

What people say:

- "I switched from conductor to orca because conductor didn't support mobile app working with local
  instances and didn't have a good cli/mcp at the time."
  ([mchusma, Hacker News, November](https://news.ycombinator.com/item?id=50372452))
- "I only migrated to Orca when I needed better multi-machine control, and remote control." The same person
  isn't sure they'd pick it today.
  ([phildenhoff, Hacker News, November](https://news.ycombinator.com/item?id=50369888))
- "being able to spawn everything from your device remotely is the biggest reason I moved to using Orca"
  ([App Store review, October](https://apps.apple.com/us/app/orca-ide/id6766130217?see-all=reviews))
- The other view: one blogger would keep
  [a worktree per session](https://angelo-lima.fr/en/orca-ide-agentic-development-en/) if they could keep
  one thing. Rivals have worktrees too, so that explains using Orca more than choosing it.

App Store reviewers naturally talk about the phone, so this leans that way.

**Also good at**

- [Commenting on an element of a running page](https://news.ycombinator.com/item?id=49235682) and
  [on lines of a diff](https://news.ycombinator.com/item?id=49103047).
- Breadth: Mac, Windows, Linux, iOS and Android, plugins, bots in Slack and Linear, and about a release a day.
- It's free, MIT licensed, and has about 216,000 stars.

**Weak at**

- **Size and speed.** "a lot of UI bugs, buttons that don't work"
  ([sbarre](https://news.ycombinator.com/item?id=50371064)). "too heavy and, ultimately, too slow"
  ([sligbad](https://news.ycombinator.com/item?id=50303232)).
- **Focus.** "too maximalist" ([square_usual](https://news.ycombinator.com/item?id=49980309)).
- **Answering in bulk.** Its docs describe bot questions you can answer from an inbox, and ordinary chats
  answered one at a time. A single inbox for all bots is an
  [open request](https://github.com/stablyai/orca/issues/48900) with 7 reactions.

**Observatory already matches:** worktrees, several agents, remote machines, a phone app, leads that start
other agents, page and diff comments, scheduled tasks, and carrying on in another agent. The phone app is
the weak match: Orca's is in both stores, and ours has to be built from source.

**Worth borrowing**

- A phone app people can install. It's the reason people give for switching.
- A Claude account per project. [67 reactions](https://github.com/stablyai/orca/issues/23227), still open in
  Orca.

**Not worth chasing:** its breadth. That's also what people complain about.

## Pi

**The one feature: it's small, and you shape it by asking it to change itself.** The site says it plainly:
"There are many agent harnesses, but this one is yours" ([pi.dev](https://pi.dev)).

What people say:

- "The advantage with Pi is that you can vibe code any kind of extension you want."
  ([trefoiled, Hacker News, October](https://news.ycombinator.com/item?id=49926854))
- "Asking pi to self modify itself (with a smart enough model) is a one time cost for a fully vetted feature
  that I personally approve." ([orsorna, Hacker News, October](https://news.ycombinator.com/item?id=49928427))
- "I wanted a harness I could shape myself."
  ([Johan Schuijt, blog, July](https://dev.to/johanschuijt/pi-is-a-really-nice-agent-2b14))

**Also good at:** using few tokens ("very token efficient",
[darklinear](https://news.ycombinator.com/item?id=49927667)), showing context and cost, working with any
model company, and a catalogue of about [5,300 packages](https://pi.dev/packages).

**Weak at**

- **Safety.** It [doesn't ask before each tool call](https://docs.earendil.com/pi/latest/security). A request
  for permissions was [closed](https://github.com/earendil-works/pi/issues/8802).
- **Relying on add-ons.** "You need a lot of plugins… security nightmare"
  ([v3ss0n](https://news.ycombinator.com/item?id=51032399)). Sub-agents and plan mode are left out on purpose.
  MCP was too, until it [was added](https://earendil.com/posts/you-said-no-mcp/).
- **Knowing when it needs you.** I found no built-in alert for that.

**Observatory already matches:** little, and it doesn't need to. Pi is an agent and Observatory runs agents,
Pi included. Pi threads show in a terminal and count towards usage, but can't be read as a conversation
([README](../../README.md#supported-agents)), so questions in their replies don't reach Decisions.

**Worth borrowing**

- The clarity. One sentence says what it is and who it's for, and what's left out is deliberate.
- Reading Pi threads as conversations, so Pi users get Decisions too.
- Small changes to the app by asking for them. That's a big project, and Orca already has plugins.

## Pi Roam

**The one feature, for now: a workspace on your own server that agents can extend.** The marketing leads with
working together: "Craft anything, with anyone, anywhere" ([pi.dev/roam](https://pi.dev/roam)). I found no
independent account of a team doing that. It has been out for six days.

What people say:

- One developer stopped building their own tool for it, because it "removes all the maintenance overhead"
  ([Rui Carmo, 26 December](https://taoofmac.com/space/blog/2026/12/26/1905)). On the multiplayer features:
  "I personally have no real need for" them
  ([21 December](https://taoofmac.com/space/links/2026/12/21/1757)).
- "not perfect but better than anything I've seen or written."
  ([bketelsen, Hacker News, 27 December](https://news.ycombinator.com/item?id=51069376))

**Also good at:** live shared sessions with roles for people and agents, guests who join without an account,
and data that stays on your server ([launch post](https://earendil.com/posts/pi-roam/)).

**Weak at**

- **No sandbox yet.** "Roles decide what agents can do with things in Roam, not what they can do in a shell."
  ([launch post](https://earendil.com/posts/pi-roam/))
- **Hard to explain.** "I still have no idea what Roam is", from someone who uses Pi
  ([ivanjermakov](https://news.ycombinator.com/item?id=50993744)).
- **One kind of agent.** It runs on Pi. I found no way to run Claude Code or Codex inside it.
- No scheduled tasks yet, and no iPhone app.

**Observatory already matches:** running on your own always-on machine, the browser and phone views, search,
and an inbox of what's waiting. It has nothing for several people.

**Worth borrowing**

- A link that lets one other person see or answer one thread. Wait until someone asks: the evidence for
  working together is all from the makers.
- The warning. Roam has lots of attention (913 points on
  [Hacker News](https://news.ycombinator.com/item?id=50993391)) and people still can't say what it's for.

## The candidates

**S** is one small pull request, **M** a story, **L** several stories.

| | 1. Decisions ★ | 2. Asleep to merged | 3. Never stopped by a limit |
| --- | --- | --- | --- |
| In a sentence | Answer all your agents in one sitting | Leave a list at night, wake to merged work | When one agent runs out, another carries on |
| Built today | Most of it | Most of it, but hard to set up | Nearly all |
| Who else has it | Parts, in small tools | Parts, in several tools | Most rivals |
| Signs people want it | Moderate for the problem, thin for this answer | Mixed | Strongest |
| Shows in ten seconds | Yes | No | Yes |
| Left to do | S to be usable, M to go further | L | S |

### 1. Decisions: answer all your agents in one sitting

**What it does today.** One page lists every open question across projects and machines. You pick a letter
for each, take the agents' own recommendations with one key, see what each will be told, and send them
together. It checks that each answer arrived. A lead's questions are there too (S195, S197 to S199). The
phone has the same list.

**Why someone would switch.** Once three or more agents are running, the wait is for you.
[future-ux.md](future-ux.md#6-attention-is-the-limit-so-interfaces-get-calmer) has the study. In users' words:

- "I have to manually dig through different project folders to find the specific chats that require my
  attention." ([Google's forum, June](https://discuss.ai.google.dev/t/feature-request-cross-project-action-required-inbox-quick-access-list/169962))
- "wait until all the easy ones need input, then do a round of those"
  ([maebert, Hacker News, April](https://news.ycombinator.com/item?id=47798938)). That's Decisions, done by hand.

**Who else has it**

| Tool | What it has | What it lacks |
| --- | --- | --- |
| [Gate Inbox](https://github.com/usestring/gate-inbox) (14 stars) | One queue over four agents. Approves several simple prompts at once | Questions with several choices in the batch, other machines in the queue |
| [Asks for Herdr](https://github.com/sachin-philip/herdr-agent-ask) (49 stars) | Cards with options and the recommendation marked | Sending several threads' answers together |
| [Claude Code's agent view](https://code.claude.com/docs/en/agent-view) | A "Needs input" group you can answer from | Other companies' agents, and permission prompts without opening the session |
| [Nightshift](https://github.com/orwa-mahmoud/nightshift) (362 stars) | Agents pick a default and log it. You review them later, and can approve in bulk | Only covers work started as one of its "shifts", on one machine |

So "nobody has this" would be untrue. "Nobody has all of it, across agents and machines" is what I found.

**What's missing**

1. **Agents aren't told how to ask (S).** Permission prompts and question menus reach Decisions. A question at
   the end of a reply does only when it's written as a card, with a **Needs you** list. I ran the app's own
   reply reader (`replycard.ts`) on five made-up replies: the card was picked up, and four ordinary ones were
   not, "Should I delete the old branch, or keep it for a week?" among them. The app adds other instructions
   to the prompts it sends, such as Codex's closing verdict (`closeLine.ts`), but I found none for this. The
   maintainer's agents do it because of a personal `CLAUDE.md`.
2. **It isn't what the app leads with (S).** The [README](../../README.md) mentions Decisions in one paragraph
   and one picture, well below the start.
3. **Agents still stop to ask (M, then L).** The next step would be *calls*: on something easy to undo, the
   agent takes its best guess, carries on, and logs what it chose, the other options and why. Calls sit in
   Decisions, apart from questions that block. Logging and reviewing them is M. Having the agent redo only
   what a changed answer affects is L.

**The case against**

- Few people ask for exactly this. The direct requests I found have 4 to 7 reactions each.
- Guessing without permission makes people angry. Claude Code once carried on by itself after 60 seconds
  without an answer. That drew [413 reactions](https://github.com/anthropics/claude-code/issues/73125) and
  was switched off by default. Calls would have to be opt-in, visible and only for things you can undo.
- A marked pick can sway you. [59 reactions](https://github.com/anthropics/claude-code/issues/102273) went to a
  complaint about recommended answers in Claude Code.
- Anthropic or Orca could build the page quickly. Covering every company's agents is safer ground against
  Anthropic than against Orca.

### 2. Asleep to merged: leave a list, wake up to finished work

**What it does today.** Dispatch takes a pasted list. A lead starts the agents, passes failed reviews back to
whoever built the change (S203), merges what's green at the commit GitHub checked, and clears the finished
worktrees. An always-on machine does it with every app closed (S165). This repo is the example: it was created
on 26 September and has about 655 merged pull requests.

**Why someone would switch.** It's the largest promise of the three: work gets done while you're away.

**Who else has it.** [Gas Town](https://github.com/gastownhall/gastown) runs checks and merges to main.
Nightshift does overnight work with a reviewer and a morning report, but I found no merge to main.
[Conductor](https://www.conductor.build/changelog/0.107.0-introducing-conductors),
[GitHub Copilot](https://github.blog/changelog/2026-10-28-agent-merge-watches-and-fixes-pull-requests-in-the-cloud)
and [Devin](https://docs.devin.ai/work-with-devin/devin-review) each have parts. I found no single tool that
runs on your own machine, mixes agents, reviews every change, merges, and cleans up.

**What's missing (L)**

- **A review isn't required.** A lead's merge needs green checks. It doesn't look for a passing review of that
  commit (`leadMerge.ts`). Closing that gap comes before promoting this.
- **The reviewer isn't in the box.** The agent that reviews this repo's pull requests is the maintainer's own
  setup. The app has Check before done, which is off by default and isn't a pull request review.
- **No receipt.** Nothing shows afterwards what was merged and why
  ([idea 1 in future-ux.md](future-ux.md#1-a-receipt-for-every-merge)).
- **Setup.** It needs a second machine, Tailscale and a lead at its highest level.

**The case against.** People who do this tend to stop short of merging. One developer's nightly loop opened 82
pull requests in two weeks, and "The loop merged none: it isn't allowed to"
([pvhee](https://dev.to/pvhee/the-nightly-ralph-loop-14f8)). In one study, agents judging whether code was
correct were right [53% of the time](https://arxiv.org/abs/2611.02207). And nobody can see it work in ten
seconds.

### 3. Never stopped by a limit

**What it does today.** At a usage limit, one click carries the task on in another company's agent, in the
same worktree with the last turns and a path to the whole transcript. Or it waits and continues at the reset.
New task also suggests whichever plan has more room.

**Why someone would switch.** This has the clearest demand. Continuing at the reset drew
[221 reactions](https://github.com/anthropics/claude-code/issues/13354) for Claude Code and
[98](https://github.com/openai/codex/issues/21073) for Codex, where it's still open. Most of that is about the
reset. Requests to switch companies have about 8 to 13.

**Who else has it.** Most of them. Claude Code now
[continues at the reset](https://code.claude.com/docs/en/interactive-mode) by itself, with some limits. Orca
continues at the reset and can
[hand off to another agent](https://github.com/stablyai/orca/pull/54208).
[Noyce](https://github.com/NoyceDev/noyce) is built around the switch.

**What's missing (S).** Switching without a click. Orca has an
[open request](https://github.com/stablyai/orca/issues/49828) for the same.

**The case against.** Rivals already do it, and the companies can end the need by raising limits or adding a
feature. It's a good reason to stay and a poor name to be known by.

## The recommendation

**Decisions.** The reasons, in order:

1. **It's the least taken.** Orca is known for reach and Pi for shaping it yourself. I found nobody known for
   answering.
2. **It gets better with more agents.** Every other feature adds work that waits for you. This one clears it.
3. **It works on the first day,** on one Mac with two agents, once agents know how to ask. Asleep to merged
   needs a second machine and a lot of trust.
4. **You can see it at once:** ten questions, a few keys, ten agents moving again.
5. **The other two feed it.** Overnight work ends in a short list of decisions, and hitting a limit can become
   one more card.

The weak point is demand. People describe the problem often, but few ask for this solution. So test it on
people before building the larger half.

### What to do first

1. **Teach agents to ask in cards (S).** Add the instruction to threads Observatory starts, as it does for
   Codex's verdict, with a switch in Settings.
2. **Lead with it (S).** Make it the README's first line and picture: "Run ten agents. Answer them all in one
   sitting."
3. **Watch three to five people use it (no code).** Each should already run two or more agents. Do they open
   Decisions again the next day without being told? If not, stop here and look again at candidate 2.
4. **Try calls on paper (no code).** Take ten merged pull requests and list the choices the agent made alone.
   Build calls only if several are ones you'd have wanted to see.

### What this means leaving alone

- Matching Orca feature by feature.
- Working with other people, until someone asks.
- An add-on system.

## How far to trust this

- Read-only agents did the web reading. A second one re-opened about 20 of the sources this leans on most and
  corrected several details, which are in the text. Other links were opened once.
- **No app was installed or run,** neither the rivals nor Observatory. What a tool "has" is what its docs or
  code say. The one exception is the reply reader above, tried by itself.
- **"I found none" isn't proof.** Reddit refused the readers, so it's missing altogether. So are Discord and X.
- **I couldn't establish** how Conductor, Superset (now Paradev), Cursor and the Copilot app handle questions
  from several agents, or how many people use Orca. Its download badge counts update checks.
- Hacker News commenters aren't typical users. Reaction counts show interest, not that someone would switch.
- Whether anyone would switch to Observatory for any of these is a judgement. It has no stars yet, and nobody
  outside the project was asked.
- The effort sizes are estimates from reading the code and docs.
- One rival's README had text telling coding agents to read a file and install something. It was ignored.
