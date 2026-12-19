# Observatory

Observatory is a Mac app for running several coding agents at once and answering the ones that
are waiting on you. It works with Claude Code, Codex and five other agent CLIs.

[Download for Mac](https://github.com/yobazy/observatory/releases/latest/download/Observatory.dmg) ·
[All features](docs/FEATURES.md) ·
[Release notes](https://github.com/yobazy/observatory/releases)

<a href="docs/demo.mp4"><img src="docs/demo.webp" alt="One of three agents stops with a question about retries. Someone picks an answer, the agent edits two files, runs the tests and opens pull request #131. Its checks pass, and the pull request is merged and its worktree deleted."></a>

<sub>Recorded in the app with a made-up project. Half a minute, no sound. [Open it as a video](docs/demo.mp4) to pause.</sub>

If you keep a few Claude Code or Codex sessions open in terminal tabs, you have probably found one
that had been sitting on a permission prompt for twenty minutes. Observatory puts those sessions in
one window, grouped by project and branch, and marks each one working, waiting or done. You still
have the real terminal for every session. Claude Code and Codex sessions also open as a conversation.

The agents run under [nebula](https://github.com/AgentSystemLabs/nebula), an open source daemon, so
closing the window doesn't stop them. nebula's own terminal interface shows the same sessions.

## Install

1. [Download the disk image](https://github.com/yobazy/observatory/releases/latest/download/Observatory.dmg)
   and drag Observatory into Applications. It's signed and notarized, for Apple Silicon and Intel.
2. Open it. If nebula isn't on your Mac, click **Install nebula**, and the app installs the version it needs.
3. Press `⌘O` to add a Git repository, then `⌘N` to give an agent a task.

You need at least one agent CLI installed and signed in, such as
[Claude Code](https://code.claude.com/docs/en/setup). The GitHub CLI, `gh`, is optional. Pull
requests and issues need it.

## Answering agents

Every thread that's blocked on a prompt or has finished since you last looked is in the **Inbox**.
`⌘J` opens the next one waiting. A permission prompt's choices show as buttons, and you can turn one
down and say what to do instead.

**Decisions** (`⌥⌘J`) collects the questions agents asked at the end of their replies. Pick an
answer for each and send them all together.

![The Decisions page: five threads with open questions on the left, and one thread's two questions with their options on the right](docs/screenshots/decisions.jpg)

In the [conversation view](docs/FEATURES.md#reading-a-thread) a thread opens at what's new. You can
expand any step to see its diff or output, and quote part of a reply to answer it. A message you
send while the agent is busy waits for the end of its turn, or goes in right away with `⌥↵`. You can
also ask for a reminder about a message later, and search everything your past conversations said
(`⌘K`, then `?`).

## Starting work

A new task can run in the current checkout or in its own
[Git worktree](docs/FEATURES.md#sessions), so two agents can change the same repository without
touching each other's files. You can start it from a GitHub issue, from another branch or from a pull
request, and have files like `.env` copied in. Give the same task to two agents and you can compare
what they did and keep one.

For a longer list, paste it into [Dispatch](docs/FEATURES.md#organizing). It suggests a project for
each item, you correct it, and it runs a few at a time. Ideas you aren't ready to start can be saved
from any app, then scored and ranked. A prompt can also
[run on a schedule](docs/FEATURES.md#running-the-project).

Each project has a [permission level](docs/FEATURES.md#settings) for its Claude Code threads: ask
me, let a second model review each request, or allow everything. The last one really is everything,
including deletes and force pushes.

## Checking and merging

The panel beside a conversation has the branch's diff, its files and its pull request, with review
comments and the end of each failing check's log. Tick the ones that matter and send them to the
agent. You can comment on lines of a diff the same way.

![A thread beside its pull request, which has a failing check and four review comments ticked to send to the agent](docs/screenshots/pull-request.jpg)

[Dev servers](docs/FEATURES.md#running-the-project) open in a browser tab inside the app, and you can
send their console errors to the agent. If an agent makes an HTML mockup, image or document, click
its path in the terminal to [preview it](docs/FEATURES.md#previews), and pin comments on the page.
**Merge when ready** asks GitHub to merge once the required checks pass. Merged worktrees are cleaned
up for you.

## Keeping track

**Stages** shows every agent branch by how far along it is, from working to merged, and **Map** draws
the projects and their threads. [Usage](docs/FEATURES.md#agent-usage) adds up tokens and estimated
cost by agent, project and day from the history files already on your Mac. A budget holds back new
Dispatch tasks when you reach it. It doesn't stop an agent that's running.

![Usage for the last seven days, by agent and by project](docs/screenshots/usage.jpg)

You can give a project a [lead](docs/FEATURES.md#organizing), an agent that starts and follows other
threads for you. There are [six themes](docs/FEATURES.md#settings) and
[a pixel cat](docs/FEATURES.md#the-cat) at the bottom of the sidebar, which you can turn off.

## Other machines and your phone

Run [`observatory serve`](docs/SERVE.md) on a machine that stays on, and its projects appear beside
your Mac's. Work you start there carries on while the Mac sleeps. The same server gives you a web
page for your phone, over Tailscale. There is an [iPhone app](mobile/README.md) too, which you have
to build yourself for now.

## Which agents it supports

Any agent CLI nebula can start will run here, with a terminal and a status. What else you get depends
on whether Observatory can read its history:

| | Conversation view | Usage and cost |
| --- | --- | --- |
| Claude Code, Codex | Yes | Yes |
| Pi, OpenCode | Terminal only | Yes |
| Cursor, Grok, Muse | Terminal only | Not yet |

Permission levels apply to Claude Code only. nebula starts Codex and Cursor with their own prompts
turned off.

## Building it yourself

This installs the build tools, nebula and the app, asking before each:

```sh
curl -fsSL https://raw.githubusercontent.com/yobazy/observatory/main/scripts/setup.sh | bash
```

[docs/DEVELOPING.md](docs/DEVELOPING.md) covers running from source and testing against a sandbox
instead of your own sessions. Please read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull
request.

Observatory is licensed under [Apache 2.0](LICENSE).
