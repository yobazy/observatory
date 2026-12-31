# Observatory

Observatory is a Mac app for running several coding agents at once. It shows which ones are working
and which have stopped to ask you something, and you can answer, review and merge from the same window.

[Download for Mac](https://github.com/yobazy/observatory/releases/latest/download/Observatory.dmg) ·
[All features](docs/FEATURES.md) ·
[Release notes](https://github.com/yobazy/observatory/releases)

<a href="docs/demo.mp4"><img src="docs/demo.webp" alt="Three agents are working and one stops with a question about retries. Someone picks an answer, and the agent edits two files, runs the tests and opens pull request #131. Its checks pass, and the pull request is merged and its worktree deleted."></a>

<sub>The real interface with sample data. No sound. [Open the video](docs/demo.mp4) to pause or go back.</sub>

It's for developers who already use Claude Code, Codex or a similar command-line agent and want to
run more than one or two at a time. Each agent session is a **thread**. Threads are grouped by
project and branch, and each has its own terminal. Claude Code, Codex and OpenCode threads can also be read as
a conversation, which is what the demo shows.

The agents run in [nebula](https://github.com/AgentSystemLabs/nebula), an open-source background
service, so they keep going when you close the window. Threads start from Observatory or nebula. A
session you started in another terminal won't appear.

## Install

1. [Download the disk image](https://github.com/yobazy/observatory/releases/latest/download/Observatory.dmg)
   and drag Observatory into Applications. It runs on Apple Silicon and Intel.
2. Open it. If you don't have nebula, click **Install nebula** and the app installs the version it needs.
3. Press `⌘O` to add a Git repository, then `⌘N` to start a task.

You need at least one agent installed and signed in, such as
[Claude Code](https://code.claude.com/docs/en/setup). Claude Code is on from the start. Turn on the
others in Settings › Agents. For pull requests and issues you also need the GitHub CLI, `gh`.

### What agents can do without asking

Claude Code asks for permission as it does in a terminal. In each project's
[settings](docs/FEATURES.md#settings) you can keep that, have a second model approve routine requests
and pass you the rest, or choose **Run free**, which allows everything, including deletes and force
pushes.

Codex and Cursor don't ask. By default, nebula starts them with their permission checks off.

## Answer questions

The sidebar marks a thread **Needs you** when it's waiting, and you get a notification. `⌘J` takes you
to it. The choices in a permission prompt become buttons, and you can refuse one and type what to do
instead. The **Inbox** lists waiting threads, then the ones that finished while you were away.

When several threads have questions, open **Decisions** (`⌥⌘J`), choose an answer for each, and send
them together.

![Decisions, with three threads waiting. Answers are picked for two questions about a Lighthouse score, and Send all is ready.](docs/screenshots/decisions.jpg)

A [conversation](docs/FEATURES.md#reading-a-thread) opens at the first thing you haven't read. Click a
step to see its diff or output. Select text to quote it in your reply. If the agent is still working,
your reply waits for its turn to end. Press `⌥↵` to get it in sooner, which interrupts any agent
except Claude Code. To search old Claude Code and Codex conversations, press `⌘K` and type `?`.

## Start tasks

A task runs in your project folder or in a new
[Git worktree](docs/FEATURES.md#sessions), a separate copy on its own branch, so two agents can work on
one repository without overwriting each other. You can start from a GitHub issue, a pull request or
any branch. Worktrees can get a copy of files Git ignores, such as `.env`. You can also give one task
to several agents, compare the changes and keep the branch you prefer.

[Dispatch](docs/FEATURES.md#organizing) takes a pasted to-do list, suggests a project for each item,
and runs a few at a time once you've checked it. Other ways to plan work:

- `⌘I` saves an idea for later, and the **Matrix** ranks ideas by value and effort.
- An [automation](docs/FEATURES.md#running-the-project) runs a saved prompt every day, week or few hours.
- A project can have a lead, an agent that starts other threads and collects their results.

## Review and merge

Press `⌥⌘I` to open a panel beside the conversation with the branch's diff, files and pull request.
Choose review comments and failed checks, and send them to the agent with the end of each log. In
**Review changes** you can comment on any line.

![A thread beside its pull request. Three review comments and one failed check are selected to send to the agent.](docs/screenshots/pull-request.jpg)

If the agent started a dev server, its thread gets a **Browser** tab, and you can send the page's
console errors back. Click an HTML mockup or an image that an agent made to
[preview it](docs/FEATURES.md#previews) and pin comments on it.

**Merge** appears when the checks pass. Afterwards Observatory removes the worktree, its threads and
its local branch, once the threads have stopped and nothing is uncommitted. Pin a thread to keep them.
[More on Git and pull requests](docs/FEATURES.md#git-and-shipping).

## See what's going on

**Stages** is a board of your agents' branches, from working to merged. **Activity** lists the
processes and ports each project is using. [Usage](docs/FEATURES.md#agent-usage) estimates cost by
agent, project and day from the logs on your Mac. If you set a budget, new Dispatch tasks wait once
you reach it. Agents already running carry on.

![Usage for the last seven days by agent and project, with a daily and a weekly budget](docs/screenshots/usage.jpg)

There is also a cat. It lives at the bottom of the sidebar, and
[you can turn it off](docs/FEATURES.md#the-cat).

## Use another computer or your phone

Observatory can also run agents on a computer you leave on, with no window, so work continues while
your Mac sleeps. [docs/SERVE.md](docs/SERVE.md) explains how to set that up over Tailscale. Its
projects then appear in the Mac app, and you can open the same threads in your phone's browser. The
[iPhone app](mobile/README.md) isn't in the App Store, so you have to build it.

## Supported agents

| | Terminal | Conversation | Usage |
| --- | :-: | :-: | :-: |
| Claude Code | Yes | Yes | Yes |
| Codex | Yes | Yes | Yes |
| OpenCode | Yes | Yes | Yes |
| Pi | Yes | No | Yes |
| Cursor, Muse | Yes | No | No |
| [Gemini via Antigravity](docs/GEMINI.md) | Yes | No | No |

Choose Gemini in **New task** after setting up Antigravity on the computer that will run it.
Grok and other custom agents started from nebula show in their terminals too. For Muse, Grok and custom agents, Observatory can tell that they're running but not always
that they're waiting.

## Build from source

```sh
curl -fsSL https://raw.githubusercontent.com/yobazy/observatory/main/scripts/setup.sh | bash
```

This installs nebula if it's missing, builds the app and puts it in Applications, replacing the copy
there. It offers to install Node and Rust if you need them. To work on the app, see
[docs/DEVELOPING.md](docs/DEVELOPING.md) and [CONTRIBUTING.md](CONTRIBUTING.md).

[Apache 2.0](LICENSE)
