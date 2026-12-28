// A checkout's files, for quick open (⌘P), search (⇧⌘F), the file tree and
// @ mentions: which checkout is meant, and the calls to files.rs. Opening a
// result shows it in the preview and remembers it, so it ranks first next
// time.
import { treeName } from "./copies";
import { invoke } from "@tauri-apps/api/core";
import { isPreview } from "./client";
import { getState, type State } from "./store";
import { openPreview } from "./preview";
import { opened, type DirEntry, type GitMark, type QuickMatch, type SearchHit } from "./fileText";

/** The checkout ⌘P and ⇧⌘F look in: the open thread's, else the selected
 *  project's main one. */
export function currentRoot(s: State = getState()): { root: string; name: string; agent?: string } | null {
  const sel = s.selectedSession;
  const agent = sel && "Agent" in sel ? s.agents[sel.Agent] : undefined;
  const wt = agent ? s.worktrees[agent.worktree_id] : undefined;
  if (wt) {
    const project = s.projects[wt.project_id];
    return { root: wt.path, name: `${project?.name ?? "project"}${wt.is_main ? "" : ` · ${treeName(wt)}`}`, agent: agent!.id };
  }
  const project = s.selectedProject ? s.projects[s.selectedProject] : undefined;
  if (!project) return null;
  const main = Object.values(s.worktrees).find((w) => w.project_id === project.id && w.is_main);
  return { root: main?.path ?? project.repo_path, name: project.name };
}

const recentKey = (root: string) => `observatory.recentFiles:${root}`;

export function recentFiles(root: string): string[] {
  try {
    return JSON.parse(localStorage.getItem(recentKey(root)) ?? "[]");
  } catch {
    return [];
  }
}

function remember(root: string, rel: string) {
  try {
    localStorage.setItem(recentKey(root), JSON.stringify(opened(recentFiles(root), rel)));
  } catch {
    // A convenience: ranking just forgets.
  }
}

/** Open `rel` (from `root`) in the preview, a text file at `line` when given, and remember it. */
export async function openFile(root: string, rel: string, from?: string, line?: number): Promise<void> {
  remember(root, rel);
  await openPreview([`${root}/${rel}`], from ?? null, undefined, line);
}

export async function quickOpen(root: string, query: string): Promise<QuickMatch[]> {
  if (isPreview()) return demoMatches(query, recentFiles(root));
  return invoke<QuickMatch[]>("quick_open", { root, query, recent: recentFiles(root), limit: 60 });
}

export interface Found {
  hits: SearchHit[];
  files: number;
  more: boolean;
}

export async function searchFiles(root: string, query: string, regex: boolean, matchCase: boolean): Promise<Found> {
  if (isPreview()) return demoSearch(query);
  return invoke<Found>("search_files", { root, query, regex, case: matchCase, limit: 1000 });
}

export async function allFiles(root: string): Promise<string[]> {
  if (isPreview()) return DEMO_FILES;
  return invoke<string[]>("all_files", { root });
}

export async function listDir(root: string, dir: string): Promise<DirEntry[]> {
  if (isPreview()) return demoDir(dir);
  return invoke<DirEntry[]>("list_dir", { root, dir });
}

export async function fileStatuses(root: string): Promise<Record<string, GitMark>> {
  if (isPreview()) return { "src/routes/cart.ts": "modified", "src/lib/shipping.ts": "added", "notes/todo.md": "untracked" };
  return invoke<Record<string, GitMark>>("file_statuses", { root });
}

/** Watch `root` while `onChange` is wanted; the returned function stops. */
export function watchFiles(root: string, onChange: () => void): () => void {
  if (isPreview()) return () => {};
  let stop: (() => void) | null = null;
  let gone = false;
  void invoke("watch_files", { root }).catch(() => {});
  void import("@tauri-apps/api/event").then(({ listen }) =>
    listen<{ root: string }>("files-changed", (e) => {
      // file_watch.rs says the root as it was asked for.
      if (e.payload.root === root) onChange();
    }).then((off) => (gone ? off() : (stop = off))),
  );
  return () => {
    gone = true;
    stop?.();
    void invoke("unwatch_files", { root }).catch(() => {});
  };
}

// ---- the browser preview's stand-ins ----

const DEMO_FILES = [
  "README.md",
  "package.json",
  "src/app.ts",
  "src/routes/cart.ts",
  "src/routes/checkout.ts",
  "src/lib/shipping.ts",
  "src/lib/money.ts",
  "src/components/CartSummary.tsx",
  "src/components/CartItem.tsx",
  "tests/cart.test.ts",
  "notes/todo.md",
];

function demoMatches(query: string, recent: string[]): QuickMatch[] {
  const q = query.toLowerCase();
  const fuzzy = (p: string) => {
    const hits: number[] = [];
    let at = 0;
    for (const c of q) {
      const i = p.toLowerCase().indexOf(c, at);
      if (i < 0) return null;
      hits.push(i);
      at = i + 1;
    }
    return hits;
  };
  return DEMO_FILES.flatMap((path) => {
    const hits = fuzzy(path);
    return hits ? [{ path, hits, recent: recent.includes(path) }] : [];
  });
}

function demoSearch(query: string): Found {
  if (!query) return { hits: [], files: 0, more: false };
  const lines: [string, number, string][] = [
    ["src/components/CartSummary.tsx", 18, "  const total = cart.total.toFixed(2);"],
    ["src/components/CartSummary.tsx", 31, "      <b>{total}</b>"],
    ["src/routes/cart.ts", 7, "export function total(cart: Cart) {"],
    ["src/lib/money.ts", 3, "// Sums a cart total in cents, so rounding never drifts."],
    ["tests/cart.test.ts", 12, "  assert.equal(total(cart), 15600);"],
  ];
  const hits = lines.flatMap(([path, line, text]) => {
    const i = text.toLowerCase().indexOf(query.toLowerCase());
    return i < 0 ? [] : [{ path, line, text, ranges: [[i, i + query.length]] as [number, number][] }];
  });
  return { hits, files: new Set(hits.map((h) => h.path)).size, more: false };
}

function demoDir(dir: string): DirEntry[] {
  const prefix = dir ? `${dir}/` : "";
  const names = new Map<string, boolean>();
  for (const f of DEMO_FILES) {
    if (!f.startsWith(prefix)) continue;
    const rest = f.slice(prefix.length);
    const [head, ...more] = rest.split("/");
    names.set(head, more.length > 0 || names.get(head) === true);
  }
  const out = [...names].map(([name, isDir]) => ({ name, path: prefix + name, dir: isDir, ignored: false }));
  if (!dir) out.push({ name: "node_modules", path: "node_modules", dir: true, ignored: true });
  return out.sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name));
}
