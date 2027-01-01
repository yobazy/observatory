# Gemini in Observatory

On the computer that will run the task, install [Google's Antigravity CLI](https://antigravity.google/docs/getting-started/?app=antigravity&tab=cli),
run `agy login` and check `agy models`. Use `command -v agy` for its full path.

Merge this entry into the existing `harnesses` in nebula's `config.local.json`, keeping
any other agents. On a Mac the file normally lives in
`~/Library/Application Support/dev.nebula.nebula/`. Substitute the path you found
and model IDs listed for your account.

```json
{
  "harnesses": {
    "gemini": {
      "program": "/absolute/path/to/agy",
      "enabled": true,
      "prompt_flag": "--prompt-interactive",
      "model_flag": "--model",
      "model_default": "gemini-4-neon-medium",
      "models": [
        { "id": "gemini-4-neon-medium", "hint": "Neon (Medium)" },
        { "id": "gemini-4-carbon-high", "hint": "Carbon (High)" }
      ]
    }
  }
}
```

On **Home**, choose a project and computer, click the current agent (for example, **Codex**) and choose **Gemini**. Click **Start** or open **More options** to continue in **New task** with the same machine and model. You can also choose Gemini directly in **New task**.
Choose a model beside the agent name for this task. Omit `models` and `model_default` to use
Antigravity's own choice. The list comes from this file, so update it when Google
changes the models on your account.

The task opens an interactive terminal. Check it for folder trust and approval
prompts. Observatory doesn't capture an Antigravity
transcript or automatically resume its conversation after the process exits.

![Choosing a Gemini model for a demo task](pr-shots/1230-gemini/models.png)

## Other ways to start

- After marking a moment, click the agent beside **with**, choose **Gemini**, then pick a model. The queued task keeps both choices.
- **Continue in another agent** starts a new thread on the same checkout with a conversation excerpt. Choosing Gemini sends that excerpt to Antigravity.
- **Duplicate task** carries over the Gemini model. Choose **Several new worktrees, to compare** to include Gemini alongside other agents.
- The corner pet offers Gemini when starting a project task or an idea. Roles requiring structured turn reports still need an agent that supplies them.

![A marked moment with Gemini selected](pr-shots/1230-gemini/moment.png)

## Optional desktop usage chip

Check that `agy usage` works on the desktop computer. Add this entry to the
`jobs` array in `~/.config/observatory/automations.json`, preserving existing entries.
Use the absolute executable path on that computer.

```json
{
  "label": "observatory.gemini.usage",
  "statusCommand": ["/absolute/path/to/agy", "usage"]
}
```

This registers a read-only status command. No scheduled job is needed. The
four-point star in the status bar shows the percentage **used** on the
local Antigravity account. Click Usage for the five-hour and weekly windows
and their reset times. A narrow bar can collapse the chip into that menu.
When Claude or Codex is running low, **New task** can offer **Use Gemini** if the desktop account has room. It waits for your click.

Readings are cached for five minutes or until a reset. This does not track
token costs, and a remote computer's account is never queried by the chip.

![Gemini quota in the demo usage menu](pr-shots/1230-gemini/usage.png)
