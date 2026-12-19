// Settings › Agents › Agents: one line per agent CLI, with the model and
// effort its new sessions launch with and whether it's offered at all. Each
// control is its own row to search, ⌘K and Show changed (SettingRow's `of`).
import { harnessRows, value, type Settings } from "../nebula/settings";
import { Group, SettingRow } from "./SettingsKit";

export function AgentTable({ settings, save }: { settings: Settings; save: (k: string, v: unknown) => void }) {
  return (
    <Group title="Agents" note="Default leaves it to the agent">
      <div className="agent-table">
        <div className="agent-line agent-table-head" aria-hidden>
          <span>Agent</span>
          <span>Model</span>
          <span>Effort</span>
          <span>Enabled</span>
        </div>
        {harnessRows().map((h) => {
          const cell = (end: string) => {
            const row = h.rows.find((r) => r.key.endsWith(end));
            return row ? <SettingRow row={row} v={value(settings, row)} save={save} of={h.title} /> : <span className="agent-none">Not settable</span>;
          };
          return (
            <div key={h.title} className="agent-line">
              <span className="agent-name">{h.title}</span>
              {cell("_model")}
              {cell("_effort")}
              {cell("_enabled")}
            </div>
          );
        })}
      </div>
    </Group>
  );
}
