// Where the phone's actions note themselves for the workflow metrics (S79):
// startTask, the shell, a reply, pairing, dictation, adding a project, an
// update. Free of React Native, so the modules that call it still run under
// Node in the tests (where nothing listens and it does nothing); phone.ts
// listens once the app starts, and puts the events in its queue for pc.
import type { MetricFields, MetricKind } from "@shared/nebula/metricsSchema";

export interface MetricsSink {
  /** `hostId`, when set, names the machine it's about. */
  track(k: MetricKind, n: string, fields: MetricFields, hostId: string | null): void;
  taskStarted(key: string): void;
  flush(): Promise<void>;
  /** The screen on show (screens.ts's names). */
  where(): string | null;
}

let sink: MetricsSink | null = null;

export const listen = (s: MetricsSink | null) => {
  sink = s;
};

/** Note one thing that happened (when metrics are on). */
export const track = (k: MetricKind, n: string, fields: MetricFields = {}, hostId: string | null = null) => sink?.track(k, n, fields, hostId);

/** Start made this thread (`hostId/id`): its coming on screen is timed. */
export const taskStarted = (key: string) => sink?.taskStarted(key);

/** The screen on show now, when the app is listening. */
export const where = () => sink?.where() ?? null;

/** Send what waits now (before a restart). */
export const flushMetrics = () => sink?.flush() ?? Promise.resolve();
