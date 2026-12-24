// One alert when an app's errors jump, or a new one keeps happening (S180).
// What counts is worked out where the metrics are (metrics/alerts.rs); this
// says it in words, on the desktop and the phone. Pure, tested in
// tests/errorAlerts.test.mjs.
import { nameOf } from "./metricsWords.ts";

export interface ErrorAlert {
  id: string;
  app: "desktop" | "web" | "phone";
  name: string;
  kind: string | null;
  /** In the 24 hours before it was told, and on a usual day. */
  count: number;
  usual: number;
  /** Not seen in the two weeks before. */
  fresh: boolean;
  version: string | null;
  screens: { name: string; count: number }[];
  at: number;
}

/** The answer's alerts; what isn't one is left out (an older server). */
export function readAlerts(v: unknown): ErrorAlert[] {
  if (!Array.isArray(v)) return [];
  return v.filter((a): a is ErrorAlert => !!a && typeof a.id === "string" && typeof a.app === "string" && typeof a.name === "string" && typeof a.count === "number" && typeof a.usual === "number" && Array.isArray(a.screens));
}

const APP: Record<string, string> = { desktop: "desktop app", web: "web page", phone: "phone app" };
const app = (a: ErrorAlert) => APP[a.app] ?? "app";

export const alertTitle = (a: ErrorAlert) => `Observatory's ${app(a)} is failing more than usual`;

/** "Something broke on screen: 41 times in a day, usually 3. On Decisions, in 0.28.0." */
export function alertLine(a: ErrorAlert): string {
  const usual = a.fresh ? "none in the two weeks before" : `usually ${a.usual}`;
  const on = a.screens.length ? `on ${a.screens.map((s) => nameOf(s.name)).join(", ")}` : "";
  const where = [on, a.version && `in ${a.version}`].filter(Boolean).join(", ");
  return `${nameOf(a.kind ?? a.name)}: ${a.count} times in a day, ${usual}.${where ? ` ${where.charAt(0).toUpperCase()}${where.slice(1)}.` : ""}`;
}

/** The task Start a fix fills in New task with. */
export function fixTask(a: ErrorAlert): string {
  const day = new Date(a.at).toISOString().slice(0, 16).replace("T", " ");
  const screens = a.screens.length ? `\n- Screens: ${a.screens.map((s) => `${s.name} (${s.count})`).join(", ")}` : "\n- Screens: not noted";
  return `Find out why Observatory's ${app(a)} fails more than usual, and fix it.

- Error: ${a.name}${a.kind ? `, ${a.kind}` : ""}
- ${a.count} times in the 24 hours before ${day} UTC; ${a.fresh ? "none in the two weeks before" : `usually ${a.usual} a day`}
- Version: ${a.version ?? "not noted"}${screens}

The metrics keep no message or stack, so start by finding what throws: what changed on those screens up to that version, then the app's own logs. \`observatory metrics\` has the counts.`;
}
