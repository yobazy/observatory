// Reviewer approves' recent decisions for one project, on its card, so you can
// see what the judge and the lead (S156) let through, refused or passed to
// you. Another machine keeps its own.
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isPreview } from "../nebula/client";
import { invokeOn } from "../nebula/hubs";
import { decisionWords, type PermissionDecision } from "../nebula/permissions";

const SHOWN = 8;

const when = (ms: number) => new Date(ms).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export function PermissionLog({ root, machine = null }: { root: string; machine?: string | null }) {
  const [list, setList] = useState<PermissionDecision[] | null>(null);
  const [all, setAll] = useState(false);
  useEffect(() => {
    let on = true;
    const args = { root, limit: 50 };
    const read = isPreview()
      ? import("../nebula/mockPermissions").then((m) => m.mockDecisions(root))
      : machine
        ? invokeOn<PermissionDecision[]>(machine, "permission_log", args)
        : invoke<PermissionDecision[]>("permission_log", args);
    read.catch(() => []).then((l) => on && setList(l));
    return () => {
      on = false;
    };
  }, [root, machine]);
  if (!list) return null;
  if (list.length === 0) return <span className="dialog-note">No decisions yet.</span>;
  const shown = all ? list : list.slice(0, SHOWN);
  return (
    <div className="perm-log" aria-label="Reviewer's recent decisions">
      {shown.map((d) => {
        const { verdict, why } = decisionWords(d);
        return (
          <div key={`${d.at}-${d.session}-${d.call}`} className={`perm-log-row is-${d.verdict}`} title={`${d.tool} in ${d.cwd}`}>
            <span className="perm-log-verdict">{verdict}</span>
            <code className="perm-log-call">{d.call}</code>
            <span className="perm-log-why">{why}</span>
            <span className="perm-log-when">{when(d.at)}</span>
          </div>
        );
      })}
      {list.length > SHOWN && (
        <button type="button" className="link-btn" onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${list.length}`}
        </button>
      )}
    </div>
  );
}
