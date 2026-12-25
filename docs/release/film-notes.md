# What each film round taught

The README and its film are looked over before every release
([the steps](../DEVELOPING.md#the-film-and-readme-every-release)). Newest release first. Rules that
have held up go in the first list, so nobody has to read all of it.

## Rules so far

- Show one thing per scene, and let it finish: ask, answer, result.
- Say what's on screen in the caption, in a few plain words. No slogans.
- Only show what's in the app. Don't say "only", "first" or "any agent": other apps have agents side by
  side, worktrees, diffs, phones and usage too.
- Open on agents waiting and being answered together. It's what the app does best and what similar
  apps show least.
- Check the finished file with `ffprobe`. A capture can come out small and be scaled up without
  anything failing.

## The brief for a reviewer

> You haven't seen this app or any earlier review. Don't read `docs/release/film-notes.md` or the git
> history. Don't change any file. Watch the film (take frames with ffmpeg: one a second to follow it,
> then ten a second around each click and each cut) and each clip, then read `README.md` as a developer
> who runs one coding agent today and has a minute to spare.
>
> 1. Before anything else, write what you think the app does, who it's for, and what it does that
>    similar apps don't, from the film alone. Then say what the README changed about that.
> 2. Score each out of 10, with the reason: picture quality, pace, whether each scene can be followed
>    muted, whether the captions are true and clear, how well it shows the features, whether you can tell
>    it apart from similar apps, the README's clarity, and whether you'd download it.
> 3. List what's weak, wrong or unclear, worst first, each with its time or line and a fix.
> 4. Check every claim in the README and captions against the code and `docs/FEATURES.md`. List any that
>    are wrong or overstated.

## Rounds

Scores are picture, pace, muted, captions, features, distinct, README, would download.

### 2026-12, the first film with a scene for each feature

**Round 1: 7, 6, 6, 6, 8, 6, 8, 7.**

- One scene contradicted another: you answered "stop after 5 tries", then a review of the same pull
  request said it never gives up. The review scene has a feature of its own now.
- The film didn't say what the app was until the last card. The first caption says it.
- Three questions in seven seconds were too many to read. Each thread asks one.
- Sample data gave it away: a project that wasn't in the sidebar, two terminals saying the same
  thing, threads called "agent-1", a search that only found the open thread.
- "Every question", "every conversation" and "what it all costs" were more than the app does. The
  README says what's needed for a question to show up, and that costs are estimates.
- Lesson for the process: read the scenes against each other as one story before rendering, and
  rehearse with a fresh build. A failed build left the last one in place and the rehearsal looked fine.

**Round 2: 6, 6, 7, 7, 7, 6, 8, 6.**

- The camera cut words in half ("ont", "atory"). At 1.39 looking right, the main panel fills the
  frame edge to edge; most scenes use that now.
- "Three stop to ask" showed one row asking, and "Then they carry on" showed a thread that had never
  stopped. A caption has to be over the thing it's about.
- The phone answered a question the first scene had answered. It has one of its own, on a whole phone.
- The README's clips lose the empty stage at the sides, so their text is larger on GitHub.
- The usage page went, to give the rest more time. The README says what the app adds to a row of
  terminals, and how the phone is really set up (a switch in Settings, not a build).
- Lesson for the process: rehearsals show the page, not the camera. Look at a finished draft at the
  size people will see it before asking anyone else to.
- Between rounds 33 changes landed on main. One added a question to the end of the Decisions scene,
  and the take stopped there without a word. Each scene now says what must be on screen when it ends
  (`shows`), so a changed app fails the take. Merge main and rehearse every scene before a render.

**Round 3: 6, 6, 7, 7, 7, 6, 8, 7.**

- The README's download is the last published release, and it lacked three things on show. Publish the
  release before its README reaches main.
- Staging gave itself away: a fix that "worked for 3s", a new test that wasn't in the diff, a sentence
  on the new picture that nobody had asked for. The review story now holds up when you stop on a frame.
- The first caption was one any similar app could use. It names the thing ours is for.
- Scenes dip through black. A melt put two screens of text on top of each other.
- The README says Dispatch needs Claude Code, and which agents' choices show up by themselves.
- Lesson for the process: scores stayed near 6 to 8 while the complaints got smaller, as each reviewer
  is new and strict. Go by what they'd hold the release for: five things, then five, mostly cheap.
- The app moves while the film renders: Home changed twice that evening. Rehearse every scene against
  main once more when the render is done, and refilm only the ones that changed (`shoot`, `cut`, then
  `all end` to join). Move only the camera, and `cut` is enough.
- On a shared machine, run the render in its own capped service with `HANDS=1`: it peaked near 5 GB.
