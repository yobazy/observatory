# Observatory

Observatory is a Mac app for running several coding agents at once. You see which ones are working
and which have stopped to ask you something, and you answer, review and merge from one window.

**[Download for Mac](https://github.com/yobazy/observatory/releases/latest/download/Observatory.dmg)** ·
[All features](docs/FEATURES.md) ·
[Release notes](https://github.com/yobazy/observatory/releases)

<a href="docs/film/film.mp4"><img src="docs/film/decisions.webp" width="100%" alt="Five agents are working. Three stop with questions, someone answers all three on one page, and the agents go back to work."></a>

<sub>Observatory's own interface, with made-up data.</sub>

It's for developers who already use Claude Code, Codex or a similar command-line agent and want more
than one or two going at a time. It runs the agents you have installed, on the plans you already pay
for. They keep working when you close the window. What it adds to a row of terminals: one page that
collects their questions, notes you pin on the pictures they send you, and a list that starts work
across your projects.

The whole film, just over a minute, with music:

https://github.com/user-attachments/assets/b1d75351-4739-4b67-902a-aefaa07e414f

## Answer their questions in one place

Each agent session is a **thread**. When threads stop to ask you something, **Decisions** (`⌥⌘J`)
puts their questions on one page. Choose an answer for each, and they carry on. That's the clip
at the top. Choices Claude Code or Codex offers in its terminal show up by themselves. For questions in a
written reply, tell your agents to list them under "Needs you", with lettered options.
[More on decisions](docs/FEATURES.md#sessions)

## Point at what should change

When an agent shows you a mockup or a screenshot, enlarge it right in the conversation. Flip between
before and after, click a spot and say what to change. The agent gets your note with the place you
clicked. [More on reading a thread](docs/FEATURES.md#reading-a-thread)

<img src="docs/film/pictures.webp" width="100%" alt="An agent shows a checkout page before and after its change. The new one is enlarged, a click on its button leaves the note 'Put the total on the button', and the agent sends back a new version.">

## Start from a to-do list

**New task** on Home is one box. Type a task and it works out which project it's for. Paste a
bulleted list and **Dispatch** does that for each item: you check it before anything runs, then it
starts a few agents at a time, each on its own branch in its own copy of the repository unless you
say otherwise. Dispatch sorts the list with Claude Code, so it needs that installed.
[More on Dispatch](docs/FEATURES.md#organizing)

<img src="docs/film/dispatch.webp" width="100%" alt="A list of four items is pasted into the box on Home and sorted into three projects. Three agents start, and 'book the dentist' stays on the list.">

## Go from review to merge

The pull request sits beside the conversation. Send its review comments and failed checks to the
agent together, and merge when the checks pass.
[More on pull requests](docs/FEATURES.md#git-and-shipping)

<img src="docs/film/review.webp" width="100%" alt="Two review comments and a failed check are sent to the agent. It fixes them, the checks pass, and the pull request is merged.">

## Carry on when you hit a limit

If Claude Code runs out of usage, continue the thread in Codex or another agent. It gets the last few
turns and can read the rest. Or have the thread go on by itself when the limit resets.
[More on limits](docs/FEATURES.md#reading-a-thread)

<img src="docs/film/limit.webp" width="100%" alt="A Claude Code thread stops at its usage limit and is continued in Codex, which picks up where it left off.">

## Answer from your phone

Turn on **Let my phone connect** in Settings › Machines, and your phone's browser opens the same
threads over [Tailscale](https://tailscale.com). To have work go on while your Mac sleeps, run the
agents on a computer you leave on. [Setting that up](docs/SERVE.md)

<img src="docs/film/phone.webp" width="100%" alt="On a phone, a thread's question is opened and answered, and the agent goes back to work.">

## And the rest

Keep threads in tabs or windows of their own, search what Claude Code and Codex said in any project,
and see how much of your limits is left. There are also side-by-side terminals, ideas ranked by value
and effort, and a cat. [See all features](docs/FEATURES.md)

<img src="docs/film/tools.webp" width="100%" alt="Three threads are opened in tabs, and a search finds the word 'cache' in two projects.">

## Install

1. [Download the disk image](https://github.com/yobazy/observatory/releases/latest/download/Observatory.dmg)
   and drag Observatory into Applications. It runs on Apple Silicon and Intel.
2. Open it. If it asks, click **Install nebula**.
   [nebula](https://github.com/AgentSystemLabs/nebula) is the open-source background service the
   agents run in.
3. Press `⌘O` to add a Git repository, then `⌘N` to start a task.

You need at least one agent installed and signed in: Claude Code, Codex, OpenCode, Pi, Cursor or Muse.
Claude Code is on from the start; turn the others on in Settings › Agents.
[What works with each](docs/FEATURES.md#supported-agents). Pull requests need the GitHub CLI, `gh`.

**Before you start:** Claude Code asks for permission as it does in a terminal, unless you change
that. Codex and Cursor don't ask, because nebula starts them with their permission checks off.
OpenCode, Pi and Muse go by their own settings.
[Permissions](docs/FEATURES.md#what-agents-can-do-without-asking)

To build it yourself or help out, see [docs/DEVELOPING.md](docs/DEVELOPING.md) and
[CONTRIBUTING.md](CONTRIBUTING.md). Observatory is free and open source under
[Apache 2.0](LICENSE).
