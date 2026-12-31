// The status bar's usage item (S73), after Orca's: one chip per provider
// with how much of its plan is used (planLimits.ts), then a refresh button.
// Compact shows the most-used window's percent; Detailed the 5-hour's and the
// week's. When each resets, and Fable's own week, are in the tooltip and the
// popover. Chips stay uncoloured; the popover's bars carry the colour. Today's tokens and spend, and the
// budgets, sit in the popover's footer.
import { Fragment, useContext, useEffect, useMemo, useState } from "react";
import { useBudgets } from "../nebula/budget";
import { budgetHold, budgetLevel, topLine } from "../nebula/budgetHold";
import { clockTime } from "../nebula/sessionHealth";
import { budgeted, notCounted, todayOf, todayWhose } from "../nebula/budgetSpend";
import { useCards } from "../nebula/cards";
import { refreshLimits, useLimits } from "../nebula/limitsLoad";
import {
  barProviders,
  byMostUsed,
  chipParts,
  chipState,
  chipTitle,
  clampPercent,
  extraText,
  isUrgent,
  level,
  percentText,
  planLabel,
  providerName,
  resetTimes,
  resetsIn,
  rolled,
  sections,
  type ChipMode,
  type ProviderLimits,
} from "../nebula/planLimits";
import { nextTick } from "../nebula/resets";
import { setState, type State } from "../nebula/store";
import { savePrefs } from "../nebula/theme";
import { compact, money } from "../nebula/usageData";
import { Item, ItemContext, PopHead } from "./StatusParts";
import "../limits.css";

const MODES: { id: ChipMode; label: string }[] = [
  { id: "compact", label: "Compact" },
  { id: "detailed", label: "Detailed" },
];

/** Now, ticking when the soonest shown countdown's minute (or hour) turns. */
function useNow(times: number[]): number {
  const [now, setNow] = useState(() => Date.now());
  const key = times.join(",");
  useEffect(() => {
    const t = setTimeout(() => setNow(Date.now()), nextTick(times, Date.now()));
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, now]);
  return now;
}

function spend(t: { cost: number; unpricedTokens: number }): string {
  return t.unpricedTokens ? (t.cost ? `${money(t.cost)}+` : "Unpriced") : money(t.cost);
}

export function UsageItem({ state }: { state: State }) {
  const { report: read, error, busy } = useLimits();
  const mode: ChipMode = state.prefs.limitsMode ?? "compact";
  const now = useNow(useMemo(() => resetTimes(read), [read]));
  // A window whose reset has passed shows as started again, not its old number.
  const report = useMemo(() => rolled(read, now), [read, now]);
  const shown = barProviders(report);
  const anyUrgent = shown.some(isUrgent);
  const title = report
    ? shown.map((p) => chipTitle(p, now)).join("\n\n")
    : error
      ? `Couldn't read the plans' limits: ${error}`
      : "Reading the plans' limits…";
  return (
    <>
      <Item
        title={title}
        label={
          <span className="limit-chips">
            {shown.length === 0 ? (
              <Chip p={null} mode={mode} now={now} failed={error} />
            ) : (
              shown.map((p, i) => (
                // A provider at 80% or more keeps its chip when the bar is short of room.
                <Chip key={p.provider} p={p} mode={mode} now={now} canHide={!isUrgent(p) && (anyUrgent || i > 0)} />
              ))
            )}
          </span>
        }
        popClass="limits-pop"
      >
        <UsagePop state={state} providers={report ? byMostUsed(report.providers) : []} mode={mode} now={now} error={error} />
      </Item>
      <button
        className={`status-refresh${busy ? " is-busy" : ""}`}
        onClick={() => void refreshLimits(true)}
        disabled={busy}
        title="Read the limits again (at most every 5 minutes)"
        aria-label="Refresh usage limits"
      >
        <RefreshGlyph />
      </button>
    </>
  );
}

function Chip({ p, mode, now, canHide, failed }: { p: ProviderLimits | null; mode: ChipMode; now: number; canHide?: boolean; failed?: string | null }) {
  const st = failed ? "unavailable" : chipState(p, now);
  const cls = `limit-chip${canHide ? " can-hide" : ""}`;
  const mark = <ProviderMark provider={p?.provider ?? "claude"} />;
  if (st === "loading")
    return (
      <span className={`${cls} is-quiet`}>
        {mark}
        <span>···</span>
      </span>
    );
  if (st === "unavailable" || !p)
    return (
      <span className={`${cls} is-off`}>
        {mark}
        <span>--</span>
      </span>
    );
  if (st === "error")
    return (
      <span className={`${cls} is-quiet`}>
        <AlertGlyph />
        {mark}
      </span>
    );
  return (
    <span className={cls}>
      {mark}
      {chipParts(p, mode).map((percent, i) => (
        <Fragment key={i}>
          {i > 0 && <span className="limit-dot">·</span>}
          <span className="limit-num">{percent}</span>
        </Fragment>
      ))}
      {st === "stale" && <AlertGlyph />}
    </span>
  );
}

/** The popover: every provider, most used first, with coloured bars. */
function UsagePop({ state, providers, mode, now, error }: { state: State; providers: ProviderLimits[]; mode: ChipMode; now: number; error: string | null }) {
  const { close } = useContext(ItemContext);
  const cards = useCards();
  const today = useMemo(
    () => todayOf(state, cards),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cards, state.prefs, state.usage, state.usageElsewhere, state.hubs, state.minute],
  );
  const list = useBudgets(state);
  const hold = budgetHold(list);
  const whose = todayWhose(state, cards);
  const out = budgeted(state.prefs, cards) ? notCounted(state, (ms) => clockTime(ms)) : [];
  return (
    <>
      <PopHead>Usage · all agents</PopHead>
      {providers.length === 0 && <p className="status-note">{error ? `Couldn't read the limits: ${error}` : "Reading…"}</p>}
      {providers.map((p) => (
        <ProviderRow key={p.provider} p={p} now={now} />
      ))}
      <div className="segmented segmented-sm limits-mode" role="radiogroup" aria-label="Bar shows">
        {MODES.map((m) => (
          <button key={m.id} role="radio" aria-checked={mode === m.id} className={mode === m.id ? "is-on" : ""} onClick={() => void savePrefs({ ...state.prefs, limitsMode: m.id })}>
            {m.label}
          </button>
        ))}
      </div>
      <div className="limits-foot">
        <dl className="status-facts">
          <dt>Today{whose && `, ${whose}`}</dt>
          <dd>{today ? `${compact(today.tokens)} tokens · ${spend(today)}` : state.usage ? "No usage today" : "…"}</dd>
        </dl>
        {list.length > 0 && (
          <ul className="status-meters">
            {list.map((b) => (
              <li key={b.kind} className={b.share >= 1 ? "is-over" : b.share >= 0.8 ? "is-near" : ""}>
                <span>{b.label}</span>
                <span className="status-meter" aria-hidden>
                  <span style={{ width: `${Math.min(100, b.share * 100)}%` }} />
                </span>
                <span className="status-num">
                  {money(b.spent)} of {money(b.budget)}
                </span>
              </li>
            ))}
          </ul>
        )}
        {hold && <p className="status-note">Holding new dispatch tasks until spend is back under budget. {topLine(hold)}</p>}
        {!hold && budgetLevel(list) === "near" && <p className="status-note">Near a budget.</p>}
        {out.length > 0 && <p className="status-note">{out.join(" ")}</p>}
        <div className="status-pop-actions">
          <button
            className="btn btn-sm"
            onClick={() => {
              close();
              setState({ view: "usage" });
            }}
          >
            Open Usage <kbd>⌘U</kbd>
          </button>
        </div>
      </div>
    </>
  );
}

function ProviderRow({ p, now }: { p: ProviderLimits; now: number }) {
  const rows = sections(p);
  const extra = extraText(p.extra);
  return (
    <section className="limits-provider" aria-label={providerName(p.provider)}>
      <header>
        <ProviderMark provider={p.provider} />
        <span className="limits-name">{providerName(p.provider)}</span>
        {planLabel(p.plan) && <span className="limits-plan">{planLabel(p.plan)}</span>}
      </header>
      {rows.map((s) => (
        <div key={s.key} className={`limits-row is-${level(s.window.usedPercent)}`}>
          <span className="limits-what">{s.title}</span>
          <span className="limits-bar" aria-hidden>
            <span style={{ width: `${clampPercent(s.window.usedPercent)}%` }} />
          </span>
          <span className="limits-pct">{percentText(s.window.usedPercent)}</span>
          <span className="limits-when">{resetsIn(s.window, now) ?? ""}</span>
        </div>
      ))}
      {extra && <p className="limits-note">{extra}</p>}
      {p.error && (
        <p className={`limits-note${p.status === "unavailable" ? "" : " is-error"}`}>
          {p.status !== "unavailable" && <AlertGlyph />}
          {p.error}
        </p>
      )}
    </section>
  );
}

/* ---------- glyphs (12px) ---------- */

const G = { width: 12, height: 12, viewBox: "0 0 16 16", fill: "none", stroke: "currentColor", strokeWidth: 1.4, strokeLinecap: "round", strokeLinejoin: "round" } as const;

/** A plain mark per provider, not its logo: Claude a spark, Codex a hexagon, Gemini a 4-point star. */
export function ProviderMark({ provider }: { provider: string }) {
  if (provider === "codex")
    return (
      <svg {...G} className="limit-mark" aria-label="Codex">
        <path d="M8 2.2 13 5.1v5.8L8 13.8 3 10.9V5.1Z" />
        <path d="M6.3 6.6 8 8l-1.7 1.4M8.8 9.6h1.6" />
      </svg>
    );
  if (provider === "gemini")
    return (
      <svg {...G} className="limit-mark" aria-label="Gemini">
        <path d="M8 1.8c.7 3.5 2.7 5.5 6.2 6.2-3.5.7-5.5 2.7-6.2 6.2-.7-3.5-2.7-5.5-6.2-6.2 3.5-.7 5.5-2.7 6.2-6.2Z" />
      </svg>
    );
  return (
    <svg {...G} className="limit-mark" aria-label={providerName(provider)}>
      <path d="M8 2v12M2 8h12M3.8 3.8l8.4 8.4M12.2 3.8l-8.4 8.4" />
    </svg>
  );
}

function AlertGlyph() {
  return (
    <svg {...G} className="limit-alert" aria-label="Couldn't read">
      <path d="M8 2.5 14 13H2Z" />
      <path d="M8 6.5v3M8 11.3h.01" />
    </svg>
  );
}

function RefreshGlyph() {
  return (
    <svg {...G} aria-hidden>
      <path d="M13 8a5 5 0 1 1-1.5-3.6M13 2.5v3h-3" />
    </svg>
  );
}
