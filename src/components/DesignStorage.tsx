import { useState } from "react";
import { flash } from "../nebula/store";

type Command = (action: Record<string, unknown>) => Promise<{drafts?: unknown}>;

// Store one explicit checkpoint per page in the desktop app. Neither
// query parameters nor the URL itself appear in the storage key.
export async function designScope(url: string, project: string) {
  const bytes = new TextEncoder().encode(JSON.stringify([project, url]));
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, "0")).join("");
}

export function DesignStorage({ scope, run, disabled }: {scope: string; run: Command; disabled: boolean}) {
  const key = "observatory.design.v1." + scope;
  const [saved, setSaved] = useState(() => {
    try { return !!localStorage.getItem(key); } catch { return false; }
  });
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState("");
  async function act(action: string) {
    if (busy || disabled || !scope) return;
    if (saved && confirm !== action) { setConfirm(action); return; }
    setConfirm("");
    setBusy(true);
    try {
      if (action === "save") {
        const {drafts} = await run({action});
        if (!Array.isArray(drafts) || drafts.length !== 3 || !drafts.every(Array.isArray) ||
            !drafts.some(items => items.length)) throw Error("Make a change before saving.");
        localStorage.setItem(key, JSON.stringify(drafts));
        setSaved(true);
        flash("Saved A, B and C on this Mac. Use Restore after a reload.");
      } else if (action === "restore") {
        const drafts = JSON.parse(localStorage.getItem(key) ?? "null");
        await run({action, drafts});
        flash("Restored all three drafts.");
      } else {
        localStorage.removeItem(key);
        setSaved(false);
        flash("Removed the saved copy. Open drafts are unchanged.");
      }
    } catch (e) { flash(String(e)); }
    finally { setBusy(false); }
  }
  const button = (action: string, text: string) =>
    <button className="btn btn-sm" disabled={busy || disabled || !scope} onClick={() => void act(action)}>{text}</button>;
  return confirm ? <>
    {button(confirm, confirm === "restore" ? "Replace open drafts" : confirm === "save" ? "Overwrite saved drafts" : "Delete saved drafts")}
    <button className="btn btn-sm" onClick={() => setConfirm("")}>Cancel</button>
  </> : <>
    {button("save", "Save drafts")}
    {saved && button("restore", "Restore")}
    {saved && button("delete", "Forget")}
  </>;
}
