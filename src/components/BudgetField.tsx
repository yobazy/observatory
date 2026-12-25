// One of your budgets, in dollars: on Usage, beside what's been spent, and in
// Settings › Dispatch. Saved with the desktop prefs.
import { savePrefs } from "../nebula/theme";
import { useAppState } from "../nebula/store";

export function BudgetField({ kind, label }: { kind: "dailyBudget" | "weeklyBudget"; label: string }) {
  const { prefs } = useAppState();
  return (
    <label className="budget-field">
      <span>{label}</span>
      <span className="budget-input">
        $
        <input
          // Re-read when the pref changes elsewhere (or loads late).
          key={prefs[kind] ?? "none"}
          type="number"
          min={0}
          step={5}
          inputMode="decimal"
          defaultValue={prefs[kind] ?? ""}
          placeholder="none"
          aria-label={`${label} budget in dollars`}
          onBlur={(e) => {
            const v = Number(e.target.value);
            const next = e.target.value.trim() && v > 0 ? v : undefined;
            if (next !== prefs[kind]) void savePrefs({ ...prefs, [kind]: next });
          }}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        />
      </span>
    </label>
  );
}
