// When the words don't parse (S143): ⌘K asks a local model of yours
// (Ollama's OpenAI-compatible API, qwen3:8b) what was meant, as one tool
// call, and its names go through intent.ts's same finding, candidates and
// confirm. Pure: `fetch`, the timer and the clock are handed in, so the
// tests run with no network and no real waiting. It's off until you turn it
// on in Settings and give it an address: what's typed and your names go only
// there, and nothing is sent while it's off or has no address (`ready`).
import { resolveNamed, type Answer, type Choice, type Intent, type World } from "./intent.ts";

// ---- Settings ----

export interface ModelSettings {
  /** Read commands with a local model; off unless turned on. */
  on: boolean;
  /** Where Ollama listens, without /v1; "" until you give one. */
  endpoint: string;
  model: string;
}

export const MODEL_DEFAULT: ModelSettings = { on: false, endpoint: "", model: "qwen3:8b" };

export interface IntentModelPrefs {
  /** ⌘K's model fallback (S143); each field its default when unset. */
  intentModel?: Partial<ModelSettings>;
}

export function modelSettings(prefs: IntentModelPrefs): ModelSettings {
  const p = prefs.intentModel ?? {};
  const endpoint = p.endpoint?.trim() || MODEL_DEFAULT.endpoint;
  return {
    // An address saved while this was on by default, with no switch saved
    // beside it, was in use: it stays on.
    on: p.on ?? (endpoint ? true : MODEL_DEFAULT.on),
    endpoint,
    model: p.model?.trim() || MODEL_DEFAULT.model,
  };
}

/** Whether anything may be sent: it's on, and there's an address to send to. */
export const ready = (settings: ModelSettings) => settings.on && settings.endpoint.trim() !== "";

// ---- When to ask ----

/** Typing has paused this long before the model is asked. */
export const PAUSE_MS = 500;
/** The longest an answer is waited for. */
export const CAP_MS = 4000;
/** A warm-up goes at most this often. */
export const WARM_EVERY_MS = 60_000;

export const NOTHING_LINE = "The model didn't find a command in that.";
export const UNREACHABLE_LINE = "The model didn't answer. Search results below.";
export const NO_ADDRESS = "no address set";
export const WAITING_LINE = "Do: reading that…";

const wordCount = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;

/** Whether `text` goes to the model: the parser found no command in it (or
 *  a verb with nothing it names), it has 3 or more words, and the fallback
 *  is on with an address. ⌘K's search prefixes (? and #) are searches, never commands. */
export function shouldAsk(text: string, parsed: Intent, settings: ModelSettings): boolean {
  const t = text.trim();
  if (!ready(settings) || t.startsWith("?") || t.startsWith("#")) return false;
  if (parsed.kind !== "none" && parsed.kind !== "missing") return false;
  return wordCount(t) >= 3;
}

// ---- The request ----

const str = { type: "string" } as const;
const fn = (name: string, description: string, properties: Record<string, unknown>, required: string[]) => ({
  type: "function",
  function: { name, description, parameters: { type: "object", properties, required } },
});

/** One tool per kind of action intent.ts runs. */
export const TOOLS = [
  fn(
    "navigate",
    "Open a project, a thread, a page or Settings.",
    { target: { ...str, description: "Its name, as listed" }, kind: { type: "string", enum: ["project", "thread", "page", "settings"] } },
    ["target"],
  ),
  fn("start_task", "Start a new task in a project.", { project: str, brief: { ...str, description: "What the task is, in the user's words" } }, ["project", "brief"]),
  fn("send_to_thread", "Send a message to a thread.", { thread: str, message: str }, ["thread", "message"]),
  fn("mark_done", "Mark a thread done. No thread means the open one.", { thread: str }, []),
  fn("archive", "Archive a thread. No thread means the open one.", { thread: str }, []),
  fn(
    "answer_decision",
    "Answer the open thread's decision: an option's letter, and the decision's number when it asks more than one.",
    {
      answers: {
        type: "array",
        items: { type: "object", properties: { n: { type: "integer" }, letter: str }, required: ["letter"] },
      },
    },
    ["answers"],
  ),
];

/** The most threads named to the model, the most recent first. */
const THREADS_NAMED = 100;

/** What the model is told: what it's for, and every name it may use. Ends
 *  with /no_think, since qwen3 thinks first by default and that won't fit
 *  in the cap. */
export function systemPrompt(world: World): string {
  const threads = [...world.threads].sort((a, b) => b.recentAt - a.recentAt).slice(0, THREADS_NAMED);
  const open = world.threads.find((t) => t.id === world.openThread);
  const lines = [
    "You turn what the user says into one call to one of the tools, which drive the Observatory app. Use only names listed below. When nothing fits, call no tool.",
    "",
    `Projects: ${world.projects.map((p) => p.name).join("; ") || "none"}`,
    `Threads (name, project): ${threads.map((t) => `${t.name} (${t.projectName})`).join("; ") || "none"}`,
    `Pages: ${world.pages.map((p) => p.label).join("; ")}`,
    `Settings tabs: ${world.settingsTabs.join("; ")}`,
    `Open thread: ${open ? open.name : "none"}`,
    "",
    "/no_think",
  ];
  return lines.join("\n");
}

export function requestBody(text: string, world: World, model: string) {
  return {
    model,
    temperature: 0,
    // Ollama 0.40 has qwen3 think whatever the prompt says, which takes it
    // past the cap (5 s against 0.3 s); this is its switch for that.
    reasoning_effort: "none",
    messages: [
      { role: "system", content: systemPrompt(world) },
      { role: "user", content: text.trim() },
    ],
    tools: TOOLS,
  };
}

const base = (endpoint: string) => endpoint.trim().replace(/\/+$/, "");

// ---- The reply ----

/** What the model's answer comes to. A guess is a `do` or a `pick`, from
 *  the same resolver as said words. `call` says what came back, for
 *  Settings' Test. */
export type ModelAnswer =
  | { kind: "guess"; intent: Extract<Intent, { kind: "do" } | { kind: "pick" }>; call: string; ms: number }
  | { kind: "nothing"; line: string; call: string; ms: number }
  | { kind: "unreachable"; line: string; why: string; ms: number };

type Call = { name: string; args: Record<string, unknown> };

/** The first tool call in an OpenAI-shaped reply; null for none. */
function callOf(reply: unknown): Call | null {
  const msg = (reply as { choices?: { message?: { tool_calls?: unknown[] } }[] })?.choices?.[0]?.message;
  const call = (msg?.tool_calls?.[0] as { function?: { name?: unknown; arguments?: unknown } } | undefined)?.function;
  if (!call || typeof call.name !== "string") return null;
  let args: unknown = call.arguments ?? {};
  if (typeof args === "string") {
    try {
      args = JSON.parse(args || "{}");
    } catch {
      return null;
    }
  }
  return args && typeof args === "object" ? { name: call.name, args: args as Record<string, unknown> } : null;
}

const text = (v: unknown) => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");

function answersOf(v: unknown): Answer[] {
  if (!Array.isArray(v)) return [];
  const out: Answer[] = [];
  for (const a of v) {
    const letter = text((a as { letter?: unknown })?.letter).toUpperCase();
    const n = Number((a as { n?: unknown })?.n);
    if (/^[A-Z]$/.test(letter)) out.push({ n: Number.isInteger(n) && n > 0 ? n : null, letter });
  }
  return out;
}

/** A navigate's target as said: a kind word after it ("Old docs thread"),
 *  or "settings" before it, so intent.ts reads it the way it reads words. */
function targetSaid(args: Record<string, unknown>): string {
  const target = text(args.target);
  const kind = text(args.kind).toLowerCase();
  if (kind === "settings") return /\bsettings?\b/i.test(target) ? target : `settings ${target}`;
  if ((kind === "thread" || kind === "project" || kind === "page") && !new RegExp(`\\b${kind}$`, "i").test(target)) return `${target} ${kind}`;
  return target;
}

/** A tool call, resolved as said words would be. */
export function intentOfCall(call: Call, world: World): Intent {
  const a = call.args;
  switch (call.name) {
    case "navigate":
      return resolveNamed.navigate(targetSaid(a), world);
    case "start_task":
      return resolveNamed.startTask(text(a.project), text(a.brief), world);
    case "send_to_thread":
      return resolveNamed.sendToThread(text(a.thread), text(a.message), world);
    case "mark_done":
      return resolveNamed.markDone(text(a.thread), world);
    case "archive":
      return resolveNamed.archive(text(a.thread), world);
    case "answer_decision":
      return resolveNamed.answer(answersOf(a.answers), world);
    default:
      return { kind: "none" };
  }
}

const callLine = (c: Call | null) => (c ? `${c.name} ${JSON.stringify(c.args)}` : "no tool call");

/** The model's reply read against `world`. */
export function readReply(reply: unknown, world: World, ms: number): ModelAnswer {
  const call = callOf(reply);
  const intent = call ? intentOfCall(call, world) : ({ kind: "none" } as Intent);
  if (intent.kind === "do" || intent.kind === "pick") return { kind: "guess", intent, call: callLine(call), ms };
  return { kind: "nothing", line: NOTHING_LINE, call: callLine(call), ms };
}

// ---- Asking ----

export interface ModelDeps {
  fetch: (url: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }) => Promise<{
    ok: boolean;
    status: number;
    json: () => Promise<unknown>;
  }>;
  /** Run `fn` after `ms`; the function returned cancels it. */
  after: (ms: number, fn: () => void) => () => void;
  now: () => number;
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Ask the model what `said` means. Resolves within CAP_MS whatever the
 *  network does: an answer that hasn't come by then, a refusal, or a reply
 *  that isn't OK is `unreachable`. `stop` aborts it early (the text moved
 *  on); what it resolves with then is never shown. */
export function askModel(said: string, world: World, settings: ModelSettings, deps: ModelDeps, stop?: AbortSignal): Promise<ModelAnswer> {
  const started = deps.now();
  const abort = new AbortController();
  return new Promise((resolve) => {
    let settled = false;
    const finish = (a: ModelAnswer) => {
      if (settled) return;
      settled = true;
      cancel();
      abort.abort();
      resolve(a);
    };
    const unreachable = (why: string) => finish({ kind: "unreachable", line: UNREACHABLE_LINE, why, ms: deps.now() - started });
    const cancel = deps.after(CAP_MS, () => unreachable(`no answer in ${CAP_MS / 1000} s`));
    stop?.addEventListener("abort", () => unreachable("stopped"));
    if (stop?.aborted) return unreachable("stopped");
    if (!ready(settings)) return unreachable(settings.on ? NO_ADDRESS : "it's off");
    let sent: ReturnType<ModelDeps["fetch"]>;
    try {
      sent = deps.fetch(`${base(settings.endpoint)}/v1/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(requestBody(said, world, settings.model)),
        signal: abort.signal,
      });
    } catch (e) {
      return unreachable(errText(e));
    }
    sent
      .then(async (r) => {
        if (!r.ok) return unreachable(`HTTP ${r.status}`);
        const reply = await r.json();
        if (!settled) finish(readReply(reply, world, deps.now() - started));
      })
      .catch((e) => unreachable(errText(e)));
  });
}

/** Ollama loads a model on a request naming only it. Sent when ⌘K opens
 *  with the fallback on and an address set, so the model is loaded by the time words don't
 *  parse; at most once a minute, and its failure is silent. Returns when
 *  it last went. */
export function warmUp(settings: ModelSettings, deps: Pick<ModelDeps, "fetch" | "now">, lastAt: number): number {
  const now = deps.now();
  if (!ready(settings) || now - lastAt < WARM_EVERY_MS) return lastAt;
  try {
    void deps
      .fetch(`${base(settings.endpoint)}/api/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: settings.model }),
        signal: new AbortController().signal,
      })
      .catch(() => {});
  } catch {
    // Silent: the fallback's own call says when it can't be reached.
  }
  return now;
}

// ---- What ⌘K's Do row shows while you type ----

/** The model's row for the text in the box. */
export type ModelRow =
  | { kind: "waiting" }
  /** `meta` marks it as the model's: "Guessed · qwen3:8b". */
  | { kind: "guess"; choices: Choice[]; meta: string }
  | { kind: "nothing"; line: string }
  | { kind: "unreachable"; line: string };

/** Watches what's typed: asks once typing pauses PAUSE_MS, one request at
 *  a time, and shows an answer only for the text still in the box. Each
 *  change of text clears the row (`show(text, null)`). */
export function modelAsker(deps: ModelDeps, show: (text: string, row: ModelRow | null) => void) {
  let pending: (() => void) | null = null;
  let inflight: AbortController | null = null;
  let seq = 0;
  const halt = () => {
    pending?.();
    pending = null;
    inflight?.abort();
    inflight = null;
  };
  return {
    /** The box now holds `said`, which the parser read as `parsed`. */
    typed(said: string, parsed: Intent, world: World, settings: ModelSettings) {
      const id = ++seq;
      halt();
      show(said, null);
      if (!shouldAsk(said, parsed, settings)) return;
      pending = deps.after(PAUSE_MS, () => {
        pending = null;
        const stop = new AbortController();
        inflight = stop;
        show(said, { kind: "waiting" });
        void askModel(said, world, settings, deps, stop.signal).then((a) => {
          if (id !== seq) return;
          inflight = null;
          if (a.kind === "guess") {
            const choices = a.intent.kind === "do" ? [a.intent] : a.intent.options;
            show(said, { kind: "guess", choices, meta: `Guessed · ${settings.model}` });
          } else show(said, { kind: a.kind, line: a.line });
        });
      });
    },
    /** ⌘K closed: nothing more is asked or shown. */
    stop() {
      seq++;
      halt();
    },
  };
}
