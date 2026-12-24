// The webview's half of the dev build's control socket (control.rs): each
// request `scripts/drive` sends arrives here as an event, is done to the
// window the way you'd do it, and its answer goes back. Nothing arrives
// unless the app was started by `scripts/sandbox.sh app`.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getState, projectOfWorktree, setState, type State } from "./store";
import { openPreview } from "./preview";
import { openHere } from "./browser";
import { snapshot } from "./moments";
import { setPaneMode, standIn, type PaneMode } from "./pane";
import { chord, labelOf, matching, matchingAny, pick } from "./drive";
import type { Transcript } from "./transcript";

type Req = Record<string, unknown> & { cmd?: string };

const VIEWS: State["view"][] = ["home", "sessions", "usage", "activity", "ideas", "settings", "review", "compare", "dispatch", "uncommitted", "metrics", "matrix", "automations", "pipelines", "stages", "threads"];

/** What can be clicked. */
const CONTROLS = "button, a[href], [role=button], [role=tab], [role=radio], [role=menuitem], [role=option], [role=treeitem], summary, label, input[type=checkbox]";

/** What only a right-click works: a branch's header over its threads. */
const BRANCH_HEAD = ".band-head";

const visible = (el: Element) => el.getClientRects().length > 0 && !el.closest("[aria-hidden=true], [hidden]");

const labelFor = (el: Element) =>
  labelOf({ label: el.getAttribute("aria-label"), text: (el as HTMLElement).innerText ?? el.textContent, title: el.getAttribute("title") });

/** What a right-click finds it by: a branch's header is its branch, not the
 *  buttons beside that. */
const menuLabel = (el: Element) => {
  const branch = el.matches(BRANCH_HEAD) && el.querySelector(".band-branch-name");
  return branch ? labelOf({ label: null, text: branch.textContent, title: null }) : labelFor(el);
};

/** What a field is called: its own label, hint and name, and the words of
 *  the `<label>` (or whatever `aria-labelledby` names) beside it. */
const namesOf = (el: Element) => [
  ...["aria-label", "placeholder", "name"].map((a) => el.getAttribute(a)),
  ...[...((el as HTMLInputElement).labels ?? [])].map((l) => l.textContent),
  ...(el.getAttribute("aria-labelledby")?.split(/\s+/) ?? []).map((id) => document.getElementById(id)?.textContent),
];

const str = (req: Req, key: string): string => {
  const v = req[key];
  if (typeof v !== "string" || !v.trim()) throw new Error(`${req.cmd} needs "${key}"`);
  return v;
};

const frames = (n = 2) => new Promise<void>((r) => {
  const step = (left: number) => (left ? requestAnimationFrame(() => step(left - 1)) : r());
  step(n);
});

function threads(s: State) {
  return Object.values(s.agents)
    .filter((a) => !a.archived)
    .map((a) => ({ id: a.id, name: a.name, status: a.status, harness: a.kind, project: projectOfWorktree(s, a.worktree_id)?.name ?? null }));
}

function select(id: string) {
  const s = getState();
  const agent = s.agents[id];
  const project = agent ? projectOfWorktree(s, agent.worktree_id) : undefined;
  setState({ view: "sessions", selectedSession: { Agent: id }, ...(project ? { selectedProject: project.id } : {}) });
}

/** A sandbox thread to show a replay on: the open one, else any, else a new
 *  one in the first project. */
async function replayThread(): Promise<string> {
  const s = getState();
  const sel = s.selectedSession;
  if (sel && "Agent" in sel && s.agents[sel.Agent] && !s.agents[sel.Agent].archived) return sel.Agent;
  const any = Object.values(s.agents).find((a) => !a.archived);
  if (any) return any.id;
  const main = Object.values(s.worktrees).find((w) => w.is_main);
  if (!main) throw new Error("the sandbox has no project to start a thread in");
  const { createAgent, defaultKind } = await import("./actions");
  const { readSettings } = await import("./client");
  const settings = await readSettings();
  const id = await createAgent({ worktree: main.id, kind: defaultKind(settings), settings, prompt: null, select: false });
  if (!id) throw new Error("the sandbox daemon didn't start a thread");
  for (let i = 0; i < 50 && !getState().agents[id]; i++) await new Promise((r) => setTimeout(r, 100));
  return id;
}

async function run(req: Req): Promise<unknown> {
  switch (req.cmd) {
    case "state": {
      const s = getState();
      return { ...snapshot(s), threads: threads(s) };
    }
    case "text":
      return document.body.innerText.slice(0, 40_000);
    case "view": {
      const view = str(req, "view") as State["view"];
      if (!VIEWS.includes(view)) throw new Error(`views are ${VIEWS.join(", ")}`);
      setState({ view });
      return view;
    }
    case "select": {
      const t = pick(threads(getState()), str(req, "thread"));
      select(t.id);
      return t;
    }
    case "pane": {
      const mode = str(req, "mode");
      if (mode !== "read" && mode !== "terminal") throw new Error('pane is "read" or "terminal"');
      setPaneMode(mode);
      return mode;
    }
    case "open": {
      const paths = req.paths;
      if (!Array.isArray(paths) || !paths.length || !paths.every((p) => typeof p === "string" && (p.startsWith("/") || /^https?:\/\//.test(p)))) {
        throw new Error("open needs \"paths\", absolute paths or web addresses");
      }
      // A web address goes to a browser tab, the way a dev server's link does.
      const urls = (paths as string[]).filter((p) => /^https?:\/\//.test(p));
      urls.forEach((u) => openHere(u));
      const files = (paths as string[]).filter((p) => !urls.includes(p));
      if (files.length) await openPreview(files);
      const preview = getState().preview;
      return preview ? preview.files.map((f) => ({ path: f.path, kind: f.kind })) : [];
    }
    case "drop": {
      const paths = req.paths;
      if (!Array.isArray(paths) || !paths.length || !paths.every((p) => typeof p === "string" && p.startsWith("/"))) {
        throw new Error("drop needs \"paths\", absolute paths");
      }
      // Where Finder would let go of them: the middle of the open thread.
      const pane = [...document.querySelectorAll(".column-terminal [data-drop-session]")].find(visible);
      if (!pane) throw new Error("no thread is open to drop on");
      const r = pane.getBoundingClientRect();
      const { dropFiles } = await import("./dropfiles");
      dropFiles(r.left + r.width / 2, r.top + r.height / 2, paths as string[]);
      await frames(4);
      return paths;
    }
    case "click":
    case "menu": {
      const menu = req.cmd === "menu";
      const all = [...document.querySelectorAll(menu ? `${CONTROLS}, ${BRANCH_HEAD}` : CONTROLS)].filter(visible);
      const label = menu ? menuLabel : labelFor;
      const hits = matching(all, label, str(req, "text"));
      const nth = typeof req.nth === "number" ? req.nth : null;
      if (!hits.length) throw new Error(`nothing to click called "${req.text}"`);
      if (hits.length > 1 && nth === null) {
        const list = hits.slice(0, 12).map((h, i) => `${i}: ${label(h).slice(0, 60)}`).join("; ");
        throw new Error(`${hits.length} controls match; pass nth. ${list}`);
      }
      const el = hits[nth ?? 0] as HTMLElement | undefined;
      if (!el) throw new Error(`there are only ${hits.length} matches`);
      // Only when it's out of sight: the scroll would close a menu it opens.
      const box = el.getBoundingClientRect();
      if (!el.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)))
        el.scrollIntoView({ block: "center" });
      if (req.cmd === "click" && req.hold === undefined) el.click();
      else if (req.cmd === "click") {
        // With keys held ("shift", "cmd+shift"), read as a chord's.
        const { metaKey, shiftKey, altKey, ctrlKey } = chord(`${str(req, "hold")}+esc`);
        el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, composed: true, view: window, detail: 1, metaKey, shiftKey, altKey, ctrlKey }));
      } else {
        // A right-click, for the menus a row keeps there.
        const r = el.getBoundingClientRect();
        el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
      }
      await frames();
      return labelFor(el);
    }
    case "drag": {
      // A press at one point of the window, moved to another and let go:
      // drawing on a picture, dragging a divider. Points are window px.
      const pts = req.points;
      if (!Array.isArray(pts) || pts.length < 2 || !pts.every((p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)))
        throw new Error('drag needs "points": [[x, y], [x, y], ...]');
      const [[x0, y0]] = pts as number[][];
      const el = document.elementFromPoint(x0, y0);
      if (!el) throw new Error(`nothing at ${x0}, ${y0}`);
      const at = (type: string, [x, y]: number[], buttons: number) =>
        el.dispatchEvent(
          new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId: 1, pointerType: "mouse", isPrimary: true, button: 0, buttons, clientX: x, clientY: y }),
        );
      at("pointerdown", pts[0] as number[], 1);
      for (const p of (pts as number[][]).slice(1)) {
        await frames();
        at("pointermove", p, 1);
      }
      at("pointerup", pts[pts.length - 1] as number[], 0);
      await frames();
      return labelFor(el) || el.tagName.toLowerCase();
    }
    case "type": {
      const text = typeof req.text === "string" ? req.text : str(req, "text");
      let el = document.activeElement as HTMLElement | null;
      if (typeof req.into === "string") {
        const fields = [...document.querySelectorAll("input, textarea, select")].filter(visible);
        const hits = matchingAny(fields, namesOf, req.into);
        if (hits.length !== 1) throw new Error(hits.length ? `${hits.length} fields match "${req.into}"` : `no field called "${req.into}"`);
        el = hits[0] as HTMLElement;
        el.focus();
      }
      if (el instanceof HTMLSelectElement) {
        // A picker: the option by its value or its text, as picking it would.
        const opt = [...el.options].find((o) => o.value === text || o.text.trim() === text.trim());
        if (!opt) throw new Error(`"${text}" isn't one of its options`);
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(el, opt.value);
        el.dispatchEvent(new Event("change", { bubbles: true }));
        await frames();
        return opt.text;
      }
      if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) throw new Error("no text field has the focus; pass \"into\"");
      // React tracks the value itself, so it's set the way a keystroke would.
      const proto = el instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
      Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, text);
      // As typed text, so a terminal's own input box (xterm reads the
      // event's data) takes it too.
      el.dispatchEvent(new InputEvent("input", { bubbles: true, data: text, inputType: "insertText" }));
      await frames();
      return text;
    }
    case "blur": {
      // Leave the field, as a click elsewhere would: Settings' text fields
      // save then. A window that isn't in front (xvfb) gets no focus events
      // of its own, so the one React listens for is sent when none came.
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) throw new Error("nothing has the focus");
      let left = false;
      const seen = () => (left = true);
      el.addEventListener("focusout", seen, { once: true });
      el.blur();
      if (!left) el.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
      await frames();
      return namesOf(el).find((n) => n?.trim())?.trim() ?? el.tagName.toLowerCase();
    }
    case "key": {
      const c = chord(str(req, "keys"));
      const target = (document.activeElement as HTMLElement | null) ?? document.body;
      for (const type of ["keydown", "keyup"]) target.dispatchEvent(new KeyboardEvent(type, { ...c, bubbles: true, cancelable: true }));
      await frames();
      return req.keys;
    }
    case "replay": {
      const moment = req.moment as { state?: { view?: string; pane?: PaneMode } } | undefined;
      const thread = req.thread as Transcript | null | undefined;
      if (!moment?.state) throw new Error("replay needs \"moment\", a moment.json");
      const id = await replayThread();
      if (thread?.entries?.length) {
        standIn(id, thread);
        // Decisions reads it again too, as the moment had it.
        (await import("./decisions")).recheck([id]);
      }
      select(id);
      const view = moment.state.view as State["view"] | undefined;
      if (view && VIEWS.includes(view)) setState({ view });
      setPaneMode(moment.state.pane ?? (thread?.entries?.length ? "read" : "terminal"));
      await frames(4);
      return { thread: getState().agents[id]?.name ?? id, id, view: getState().view, entries: thread?.entries?.length ?? 0 };
    }
    default:
      throw new Error(`unknown command "${req.cmd}"`);
  }
}

/** Answer the control socket's requests; returns the unsubscribe. */
export async function startControl(): Promise<() => void> {
  return listen<{ id: number; req: Req }>("observatory://control", async ({ payload }) => {
    let reply: unknown;
    try {
      reply = { ok: true, value: (await run(payload.req)) ?? null };
    } catch (e) {
      reply = { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
    await invoke("control_reply", { id: payload.id, reply }).catch(() => {});
  });
}
