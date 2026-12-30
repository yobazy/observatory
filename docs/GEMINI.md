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

On **Home**, choose a project and computer, click the current agent (for example, **Codex**) and choose **Gemini**. Click **Start** or open **More options** to continue in **New task** with the same machine and model. You can also choose Gemini directly in **New task**.
Choose a model beside the agent name for this task. Omit `models` and `model_default` to use
Antigravity's own choice. The list comes from this file, so update it when Google
changes the models on your account.

The task opens an interactive terminal. Check it for folder trust and approval
prompts. Use `agy usage` for limits. Observatory doesn't capture an Antigravity
transcript or automatically resume its conversation after the process exits.

![Choosing a Gemini model for a demo task](pr-shots/1230-gemini/models.png)
