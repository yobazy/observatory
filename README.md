<p align="center">
  <img src="src-tauri/icons/128x128@2x.png" width="96" height="96" alt="Observatory icon">
</p>

<h1 align="center">Observatory</h1>

<p align="center">
  <a href="https://github.com/yobazy/observatory/releases/latest"><img src="https://img.shields.io/github/v/release/yobazy/observatory?label=release" alt="Latest release"></a>
  <a href="https://github.com/yobazy/observatory/releases"><img src="https://img.shields.io/github/downloads/yobazy/observatory/total" alt="Downloads"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache%202.0-blue" alt="Apache 2.0 license"></a>
  <img src="https://img.shields.io/badge/platform-macOS-lightgrey" alt="macOS">
</p>

<h2 align="center">See only the agents that need you.</h2>

<p align="center">
  A Mac app for running Claude Code, Codex and other coding agents across all your projects and
  branches at once. It's built on <a href="https://github.com/AgentSystemLabs/nebula">nebula</a>,
  so your agents keep running when the window closes.
</p>

<p align="center">
  <a href="https://github.com/yobazy/observatory/releases/latest/download/Observatory.dmg"><b>Download Observatory</b></a>
  &nbsp;·&nbsp;
  <a href="docs/FEATURES.md">Everything it does →</a>
</p>

<p align="center">
  <img src="docs/demo.gif" width="880" alt="Demo: opening a thread that's waiting on you, reading it as a conversation, jumping between threads from the Live strip, switching projects, agent usage, and switching color themes">
</p>

## Features

<table>
<tr>
<td width="50%">

### Waiting on you

Agents stuck on a question or a permission prompt, in any project, show up in one list. Answer a
prompt with its buttons and step through the rest with `⌘J`.

[More →](docs/FEATURES.md#sessions)

</td>
<td width="50%"><img src="docs/screenshots/sessions.jpg" alt="Projects on the left, a project's branches and threads in the middle, and a thread's terminal with its permission prompt as buttons"></td>
</tr>
<tr>
<td width="50%">

### Read a thread like a chat

Any Claude Code or Codex thread opens as a conversation, starting at what's new. Lettered options
in a reply turn into buttons, so answering a round of questions takes a few clicks.

[More →](docs/FEATURES.md#reading-a-thread)

</td>
<td width="50%"><img src="docs/screenshots/read.jpg" alt="An agent's reply as a card with a headline, status chips and a Needs you list with options as buttons"></td>
</tr>
<tr>
<td width="50%">

### Know what it costs

Cost and tokens for Claude Code, Codex, Pi and OpenCode, by agent, project, task and day. Set a
daily or weekly budget to see how close you are.

[More →](docs/FEATURES.md#agent-usage)

</td>
<td width="50%"><img src="docs/screenshots/usage.jpg" alt="Agent usage: today and the last 7 days, cost by agent, budgets, and spend by project and per day"></td>
</tr>
<tr>
<td width="50%">

### Works with the nebula TUI

Observatory talks to the same daemon as the `nebula` TUI and writes the same settings files, so
you can keep both open on the same sessions.

[More →](docs/FEATURES.md#settings)

</td>
<td width="50%"><img src="docs/screenshots/settings.jpg" alt="Settings in light mode with the Forest theme"></td>
</tr>
<tr>
<td width="50%">

### A cat for company

A pixel cat lives at the bottom of the sidebar. It naps, watches the sky through its telescope,
and sits up when an agent starts waiting on you.

[More →](docs/FEATURES.md#the-cat)

</td>
<td width="50%" align="center"><img src="docs/cat.gif" width="300" alt="The pixel cat at its telescope under a night sky"></td>
</tr>
</table>

**Also in the box:**

- **[Sand plates](docs/FEATURES.md#sessions)**: each thread's status dot is a sand figure that moves while the agent works and settles when it's done.
- **[Decisions](docs/FEATURES.md#sessions)** (`⌥⌘J`): every open question from every thread on one screen, and one **Send** answers them all.
- **[Previews](docs/FEATURES.md#previews)**: rest the pointer on a file path an agent printed to see the mockup, doc, image or PDF, and pin comments on it for the agent.
- **[Git and pull requests](docs/FEATURES.md#git-and-shipping)**: each branch shows what's changed, its PR and its checks, with buttons to commit and push, fix CI and merge.
- **[Run the project](docs/FEATURES.md#running-the-project)**: start the dev server for any branch and click its address to open it.
- **[Try it several ways](docs/FEATURES.md#sessions)**: give one task to several agents on separate branches, then keep the best attempt.
- **[Ideas and Dispatch](docs/FEATURES.md#organizing)**: jot an idea from any app, or paste a to-do list and let it route each item to a project.
- **[Mark this moment](docs/FEATURES.md#usage-log-and-marked-moments)** (`⇧⌘M`): saves a screenshot and the last minute of what you did, and can start an agent on fixing it.
- **[Command palette](docs/FEATURES.md#sessions)** (`⌘K`): every action, thread and project.
- **[Everything else](docs/FEATURES.md)**, and what changed in each [release](https://github.com/yobazy/observatory/releases).

## Supported agents

Works with any agent CLI that nebula can start:

<kbd>Claude Code</kbd> <kbd>Codex</kbd> <kbd>Cursor</kbd> <kbd>Pi</kbd> <kbd>OpenCode</kbd> <kbd>Grok</kbd> <kbd>Muse</kbd>

## Install

**[Download Observatory](https://github.com/yobazy/observatory/releases/latest/download/Observatory.dmg)**
for macOS (Apple Silicon and Intel), open it, and drag the app into Applications.

- The first time it opens, it installs [nebula](https://github.com/AgentSystemLabs/nebula) at the
  version it's built for and starts it. You'll also want an agent CLI, such as
  [Claude Code](https://code.claude.com/docs/en/setup).
- It updates itself. **Restart to update** appears in the sidebar when a new version is ready, and
  your agents keep running while it restarts.

To build it yourself instead, this one command installs the build tools, nebula and the app:

```sh
curl -fsSL https://raw.githubusercontent.com/yobazy/observatory/main/scripts/setup.sh | bash
```

## Developing

[docs/DEVELOPING.md](docs/DEVELOPING.md) covers running it from source, the sandbox, the layout and
releasing. Read [CONTRIBUTING.md](CONTRIBUTING.md) before you open a PR.

## License

[Apache 2.0](LICENSE)
