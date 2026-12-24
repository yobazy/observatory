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
