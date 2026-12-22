// How the Metrics tiles compare with the period before (MetricsView.tsx).
// Only one count is kept a day range, so the period before is the last two
// together less this one: right for counts and shares. A median can't be
// taken apart that way, so time to answer is set beside both periods'.
import { durationText, type MetricsSummary } from "./metricsSchema.ts";

export interface Changes {
  answer: string | null;
  started: string | null;
  terminal: string | null;
}

const NONE: Changes = { answer: null, started: null, terminal: null };
/** Days with anything on them the period before needs to be worth comparing. */
const MIN_DAYS = 3;
/** Times New task was opened before a share of them says much. */
const MIN_OPENED = 5;

const steps = (s: MetricsSummary) => s.funnels.find((f) => f.name === "new_task")?.steps ?? [];
const terminal = (s: MetricsSummary) => s.fallbacks.reduce((n, f) => n + f.count, 0);

/** `both` covers this period and the one before it, counted in one place. */
export function changes(now: MetricsSummary, both: MetricsSummary): Changes {
  if (both.source !== now.source || both.days !== now.days * 2) return NONE;
  const before = both.daily.slice(0, Math.max(0, both.daily.length - now.daily.length));
  if (before.filter((d) => d.desktop + d.web + d.phone > 0).length < MIN_DAYS) return NONE;
  const than = `the ${now.days} days before`;

  const opened = (steps(both)[0]?.count ?? 0) - (steps(now)[0]?.count ?? 0);
  const begun = (steps(both)[1]?.count ?? 0) - (steps(now)[1]?.count ?? 0);
  const [openedNow, begunNow] = [steps(now)[0]?.count ?? 0, steps(now)[1]?.count ?? 0];
  const was = Math.round((begun / opened) * 100);
  const is = Math.round((begunNow / openedNow) * 100);
  const started = opened < MIN_OPENED || !openedNow ? null : is === was ? `same as ${than}` : `${is > was ? "up" : "down"} from ${was}% in ${than}`;

  const diff = terminal(now) - (terminal(both) - terminal(now));
  const went = diff === 0 ? `same as ${than}` : `${Math.abs(diff)} ${diff > 0 ? "more" : "fewer"} than ${than}`;

  const [mid, all] = [now.answer.medianMs, both.answer.medianMs];
  const answer =
    mid === null || all === null || both.answer.count === now.answer.count
      ? null
      : durationText(mid) === durationText(all)
        ? `same as over ${both.days} days`
        : `${mid < all ? "quicker" : "slower"} than over ${both.days} days: ${durationText(all)}`;
  return { answer, started, terminal: went };
}
