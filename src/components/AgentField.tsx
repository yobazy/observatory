// New task's Agent picker (LaunchDialog.tsx): the harnesses Settings has
// on, and, as Orca's picker has, a way to make the one picked the default
// new tasks start with.
import { useState } from "react";
import { defaultKind } from "../nebula/actions";
import { writeSetting } from "../nebula/settings";
import { KIND_LABEL, settingsStem } from "../nebula/status";
import { flash } from "../nebula/store";
import type { AgentKind } from "../nebula/types";

type Settings = Record<string, unknown>;

export function AgentField({
  enabled,
  kind,
  setKind,
  settings,
  onSettings,
}: {
  enabled: AgentKind[];
  kind: AgentKind;
  setKind: (k: AgentKind) => void;
  settings: Settings;
  onSettings: (s: Settings) => void;
}) {
  const [saving, setSaving] = useState(false);
  const isDefault = defaultKind(settings) === kind;
  async function makeDefault() {
    setSaving(true);
    try {
      await writeSetting("quick_prompt_kind", settingsStem(kind));
      onSettings({ ...settings, quick_prompt_kind: settingsStem(kind) });
      flash(`New tasks start with ${KIND_LABEL[kind]} now`);
    } catch (e) {
      flash(`Couldn't make ${KIND_LABEL[kind]} the default: ${e instanceof Error ? e.message : e}`);
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="field">
      <span className="field-label" id="launch-agent">
        Agent
      </span>
      <div className="segmented" role="radiogroup" aria-labelledby="launch-agent">
        {enabled.map((k) => (
          <button type="button" key={k} role="radio" aria-checked={kind === k} className={kind === k ? "is-on" : ""} onClick={() => setKind(k)}>
            {KIND_LABEL[k]}
          </button>
        ))}
      </div>
      {!isDefault && (
        <button
          type="button"
          className="link-btn field-aside"
          onClick={() => void makeDefault()}
          disabled={saving}
          title="New tasks start with this agent from now on (Settings › Agents › Default agent)"
        >
          Make default
        </button>
      )}
    </div>
  );
}
