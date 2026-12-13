// The folder picker on the web (plugins.ts's `open`): a browser can't pick
// from the hub's disk, so this lists the hub's folders (`list_folders` in
// serve/folders.rs) and you tap your way down. "Use this folder" picks the
// one you're in; you can also type a path. Plain DOM, so the shim needs
// nothing from the app. The Mac app uses it too, for a folder on another
// machine (Add a project's On pc, S88), with that machine's `invoke`.
import { invoke } from "./socket";
import "./folderPicker.css";

type Listing = { path: string; parent: string | null; folders: string[]; repo: boolean };

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

type Call = <T>(cmd: string, args: Record<string, unknown>) => Promise<T>;

export function pickFolderOnHub(defaultPath?: string, title = "Pick a folder", call: Call = invoke, where = "On the hub"): Promise<string | null> {
  return new Promise((resolve) => {
    const back = el("div", "fp-backdrop");
    const box = el("div", "fp");
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", title);
    const head = el("div", "fp-head");
    head.append(el("div", "fp-title", title), el("div", "fp-sub", where));
    const path = el("input", "fp-path");
    path.type = "text";
    path.autocapitalize = "off";
    path.spellcheck = false;
    path.setAttribute("autocorrect", "off");
    path.setAttribute("aria-label", "Folder path");
    const list = el("div", "fp-list");
    const note = el("div", "fp-note");
    const foot = el("div", "fp-foot");
    const cancel = el("button", "btn", "Cancel");
    const use = el("button", "btn btn-primary", "Use this folder");
    foot.append(cancel, use);
    box.append(head, path, note, list, foot);
    back.append(box);
    document.body.append(back);

    let current: Listing | null = null;
    const done = (v: string | null) => {
      back.remove();
      resolve(v);
    };

    const go = async (to?: string) => {
      note.textContent = "";
      try {
        const got = await call<Listing>("list_folders", { path: to ?? null });
        current = got;
        path.value = got.path;
        note.textContent = got.repo ? "A git checkout" : "";
        list.replaceChildren();
        if (got.parent) {
          const up = el("button", "fp-row fp-up", "‹ Up");
          up.onclick = () => void go(got.parent!);
          list.append(up);
        }
        for (const name of got.folders) {
          const row = el("button", "fp-row", name);
          row.onclick = () => void go(`${got.path.replace(/\/$/, "")}/${name}`);
          list.append(row);
        }
        if (!got.folders.length) list.append(el("div", "fp-empty", "No folders in here"));
      } catch (e) {
        note.textContent = String(e);
      }
    };

    path.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        void go(path.value.trim());
      } else if (e.key === "Escape") done(null);
    });
    cancel.onclick = () => done(null);
    back.onclick = (e) => e.target === back && done(null);
    // A typed path that hasn't been opened yet is the one you mean.
    use.onclick = () => {
      const typed = path.value.trim();
      done(typed && typed !== current?.path ? typed : (current?.path ?? null));
    };
    void go(defaultPath);
  });
}
