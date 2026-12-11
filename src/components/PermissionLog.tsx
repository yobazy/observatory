// Reviewer approves' recent decisions for one project, on its card, so you can
// see what the judge let through, refused or passed to you.
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isPreview } from "../nebula/client";
import { decisionWords, type PermissionDecision } from "../nebula/permissions";

const SHOWN = 8;

const when = (ms: number) => new Date(ms).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export function PermissionLog({ root }: { root: string }) {
  const [list, setList] = useState<PermissionDecision[] | null>(null);
  const [all, setAll] = useState(false);
  useEffect(() => {
    if (isPreview()) return setList([]);
    invoke<PermissionDecision[]>("permission_log", { root, limit: 50 })
      .then(setList)
      .catch(() => setList([]));
  }, [root]);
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
