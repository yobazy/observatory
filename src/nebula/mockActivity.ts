// The browser preview's processes: the demo's threads and dev servers here,
// a build and a browser on pc, and each machine's other apps. Never loaded
// in the app.
import type { Other, Proc, ProcessAction } from "./activity";
import type { State } from "./store";

const MB = 1024 ** 2;

export function mockActivity(s: State, machine: string | null, done: ReadonlyMap<number, ProcessAction>): { processes: Proc[]; others: Other[] } {
  let pid = machine ? 5100 : 4100;
  /** The process each made-up thread started with, by its worktree. */
  const roots: Record<string, [number, string]> = { w1: [4105, "a2"], wm0: [4110, "a6"], "pc-w0": [5103, "pc-a1"], "pc-w1": [5104, "pc-a2"] };
  const p = (worktree: string, name: string, command: string, cpu: number, memory: number, elapsed: number, more: Partial<Proc> = {}): Proc => ({
    pid: pid++,
    ppid: 1,
    started: "preview",
    paused: false,
    sessionRoot: more.nebula ? roots[worktree][0] : null,
    agentId: more.nebula ? roots[worktree][1] : undefined,
    name,
    command,
    cpu,
    memory: memory * MB,
    elapsed,
    worktree: s.worktrees[worktree]?.path ?? "",
    direct: true,
    nebula: false,
    ports: [],
    ...more,
  });
  const chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  // A little drift between reads, so the view looks alive, and a dev
  // server that rebuilds now and then, so the order has a reason to change.
  const j = (n: number) => Math.max(0, n * (0.85 + Math.random() * 0.3));
  const rebuilding = Math.floor(Date.now() / 15_000) % 2 === 1;
  const app = (name: string, cpu: number, memory: number, count: number): Other => ({ name, cpu: j(cpu), memory: memory * MB, count });
  const theirs = { direct: false, nebula: true };
  const processes = machine
    ? [
        p("pc-w0", "rustc", "rustc --crate-name search_index", j(610), 2900, 40, theirs),
        p("pc-w0", "rustc", "rustc --crate-name catalog", j(240), 1300, 38, theirs),
        p("pc-w0", "cargo", "cargo build --release", j(4), 90, 95, theirs),
        p("pc-w0", "claude", "claude --model opus", j(3), 410, 1800, { nebula: true }),
        p("pc-w1", "codex", "codex", j(1), 260, 2600, { nebula: true }),
        p("pc-wm0", "node", "node node_modules/.bin/vite --port 4321", j(2), 190, 9 * 3600, { ports: [4321] }),
      ]
    : [
        p("wm3", "Python", "uv run python -m jobs.invoice_worker --watch", j(114), 1680, 6 * 3600 + 1240),
        p("wm3", "uv", "uv run python -m jobs.invoice_worker --watch", 0, 22, 6 * 3600 + 1241),
        p("w1", "Google Chrome Helper (Renderer)", `${chrome} Helper (Renderer) --type=renderer --headless`, j(23), 610, 380, theirs),
        p("w1", "Google Chrome", `${chrome} --headless=new --remote-debugging-pipe`, j(2), 180, 382, theirs),
        p("w1", "node", "node ~/.npm/_npx/mcp-server-playwright/cli.js", j(0.4), 96, 900, theirs),
        p("w1", "claude", "claude --model opus", j(3), 380, 1480, { nebula: true }),
        p("w0", "node", "node node_modules/.bin/vite --port 5173", j(1.2), 214, 3 * 3600 + 400, { ports: [5173] }),
        p("w0", "esbuild", "esbuild --service=0.25.1 --ping", j(0.1), 18, 3 * 3600 + 399),
        p("w0", "zsh", "-zsh", 0, 4, 5 * 3600),
        p("wm0", "node", "node node_modules/.bin/next dev -p 3000", j(rebuilding ? 160 : 8), 450, 2400, { ports: [3000], ...theirs }),
        p("wm0", "claude", "claude --model sonnet", j(1), 310, 2500, { nebula: true }),
        p("wm5", "node", "node scripts/watch.js", j(0.3), 64, 26 * 3600),
      ];
  const others = machine
    ? [app("ollama", 96, 5200, 2), app("dockerd", 11, 420, 1), app("Linux kernel", 6, 0, 210)]
    : [app("Google Chrome", 52, 2900, 31), app("WindowServer", 19, 700, 1), app("Slack", 3, 640, 6), app("Finder", 0, 120, 1)];
  return {
    processes: processes.filter((x) => {
      const action = done.get(x.pid);
      if (action === "pause") { x.paused = true; x.cpu = 0; }
      return x.worktree && action !== "stop" && action !== "force";
    }),
    others,
  };
}
