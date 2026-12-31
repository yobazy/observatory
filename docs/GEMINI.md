# Gemini in New task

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

On **Home**, **New task**, **Mark moment**, and **Leads**, choose **Gemini** and pick a model (for example **Neon (Medium)** or **Carbon (High)**). Omit `models` and `model_default` to use Antigravity's own choice. The list comes from `config.local.json`, so update it when Google changes the models on your account.

Observatory wraps the configured `agy` binary with `gemini-launch` so:
- Projects in **Run free** mode launch with `--dangerously-skip-permissions` and pre-trust their checkouts in `~/.gemini/antigravity-cli/settings.json`.
- A `SessionStart` hook in `~/.gemini/config/hooks.json` records each thread's conversation ID so sleeping threads resume with `--resume <id>` and the **Read** view, turn summaries, **Mark moment** context, and **Lead** replies work automatically.
- The bottom status bar reads 5-hour and weekly quota limits from `agy usage --json`.

![Choosing a Gemini model for a demo task](pr-shots/1230-gemini/models.png)
