// Add a project's Permissions pick (S100): the level each new project gets
// as its own, decided once when it's added. It starts at the app's default
// (Settings › Projects › Defaults); each level's line says what it does.
import type { PermissionLevel } from "../nebula/cards";
import { PERMISSION_CHOICES, PERMISSION_LINES } from "../nebula/settingsPages";

export function AddPermissions({ level, onPick, disabled }: { level: PermissionLevel; onPick: (l: PermissionLevel) => void; disabled?: boolean }) {
  return (
    <div className="add-perms" role="group" aria-labelledby="add-perms-label">
      <span className="add-perms-row">
        <span id="add-perms-label" className="field-label">
          Permissions
        </span>
        <span className="segmented">
          {PERMISSION_CHOICES.map((c) => (
            <button
              key={c.id}
              type="button"
              className={level === c.id ? "is-on" : ""}
              aria-pressed={level === c.id}
              disabled={disabled}
              title={PERMISSION_LINES[c.id]}
              onClick={() => onPick(c.id)}
            >
              {c.label}
            </button>
          ))}
        </span>
      </span>
      <span className="add-perms-note" aria-live="polite">
        {PERMISSION_LINES[level]} Change it later on the project's page.
      </span>
    </div>
  );
}
