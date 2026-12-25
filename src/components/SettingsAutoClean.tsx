// Settings › Sessions › Worktrees: each machine cleaning up its own worktrees
// (S160, S171): three rules, how many each matches now, what goes when you
// apply a change, what went lately and what stays. The machine keeps the
// rules and does the work (src-tauri autoclean/).
import { isDetached } from "../nebula/branches";
import { treeName } from "../nebula/copies";
import { copyName, copyTitle, goneName } from "../nebula/copyName.ts";
import { FOLD_COPIES } from "./QuietBranches";
import { useEffect, useState, type ReactNode } from "react";
import { readAutoclean, setAutoclean, setCleanRules, useAutoclean, type AutocleanState, type Cleaned } from "../nebula/autocleanNote";
import { daysOf, going, IDLE_DAYS, matching, sameRules, unseenOf, type CleanMatch, type CleanRule, type CleanRules } from "../nebula/autocleanRules";
import { relativeTime } from "../nebula/status";
import { useAppState } from "../nebula/store";
import { More, Setting, Switch } from "./SettingsKit";

const RUNS = {
  serve: "With this app closed too",
  app: "While this app is open",
};

const RULES: { rule: CleanRule; label: string; hint: string }[] = [
  { rule: "merged", label: "Merged", hint: "Everything in it is in a merged pull request or in main." },
  { rule: "unchanged", label: "Unchanged", hint: "Nothing was committed or left in it, and a day went by." },
  { rule: "idle", label: "Inactive", hint: "Nothing happened there for" },
];

/** A worktree in one of the lists: its branch, or in words what one on no
 *  branch is a copy of. */
function TreeName({ id, at }: { id: string; at: { branch: string; path: string } }) {
  const wt = useAppState().worktrees[id];
  if (!isDetached(at)) return <code>{at.branch}</code>;
  return <b title={copyTitle(at)}>{wt ? treeName(wt) : copyName(at)}</b>;
}

function Matches({ list }: { list: CleanMatch[] }) {
  return (
    <ul className="cleanup-list">
      {list.map((m) => (
        <li key={m.worktree} title={m.path}>
          <TreeName id={m.worktree} at={m} /> {m.project}
          {m.quiet !== null && ` · quiet for ${relativeTime(m.quiet)}`}
          {m.held && ` · stays for now: ${m.held}`}
        </li>
      ))}
    </ul>
  );
}

function RuleRow({ id, label, hint, extra, list, on, onChange }: { id: string; label: string; hint: string; extra?: ReactNode; list: CleanMatch[]; on: boolean; onChange: (on: boolean) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="autoclean-rule">
      <div className="autoclean-row">
        <div className="setting-text">
          <label className="setting-label" htmlFor={id}>
            {label}
          </label>
          <span className="setting-hint">
            {hint} {"· "}
            {list.length ? (
              <button type="button" className="link-btn" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
                {list.length} matching now
              </button>
            ) : (
              "none matching now"
            )}
          </span>
        </div>
        {extra}
        <Switch id={id} on={on} onChange={onChange} />
      </div>
      {open && list.length > 0 && <Matches list={list} />}
    </div>
  );
}

function Days({ id, text, onText }: { id: string; text: string; onText: (text: string) => void }) {
  return (
    <span className="budget-input">
      <input
        id={id}
        className="setting-input"
        type="number"
        min={1}
        max={3650}
        step={1}
        aria-label="Days with nothing happening"
        aria-invalid={daysOf(text) === null}
        value={text}
        onChange={(e) => onText(e.target.value)}
      />{" "}
      days
    </span>
  );
}

/** The three rules on one machine. A change waits for Apply, with the
 *  worktrees it takes named first. */
function Rules({ machine, id, rules, s }: { machine: string; id: string; rules: CleanRules; s: AutocleanState }) {
  const { minute } = useAppState();
  const [draft, setDraft] = useState<CleanRules | null>(null);
  /** The days as typed, until they're applied or put back. */
  const [typed, setTyped] = useState<string | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const now = minute * 60_000 || Date.now();
  const all = s.matches ?? [];
  const next = draft ?? rules;
  const edit = (patch: Partial<CleanRules>) => {
    const to = { ...next, ...patch };
    setRefused(null);
    setDraft(sameRules(to, rules) ? null : to);
  };
  const badDays = next.idleDays !== null && typed !== null && daysOf(typed) === null;
  const unseen = draft ? [] : unseenOf(all, s.unseen ?? [], rules, now);
  const goes = draft ? going(all, next, now) : unseen;
  const putBack = () => {
    setDraft(null);
    setTyped(null);
    setRefused(null);
  };
  const days = next.idleDays ?? IDLE_DAYS;
  const isOn = { merged: next.merged, unchanged: next.unchanged, idle: next.idleDays !== null };
  const turn = (rule: CleanRule, on: boolean) => {
    if (rule === "idle") setTyped(null);
    edit(rule === "idle" ? { idleDays: on ? (rules.idleDays ?? IDLE_DAYS) : null } : { [rule]: on });
  };
  const type = (text: string) => {
    setTyped(text);
    const idleDays = daysOf(text);
    if (idleDays !== null) edit({ idleDays });
  };
  const apply = async () => {
    setBusy(true);
    const why = await setCleanRules(machine, next, goes.map((m) => m.worktree));
    setBusy(false);
    if (why) setRefused(why);
    else putBack();
  };
  const say = () => {
    if (badDays) return "Say how many days: a whole number from 1.";
    if (refused) return `Not changed: ${refused}.`;
    const these = goes.length === 1 ? "This worktree" : `These ${goes.length} worktrees`;
    if (unseen.length) return `${these} couldn't be checked when you turned the rules on. Let ${goes.length === 1 ? "it" : "them"} go too?`;
    if (!goes.length) return "Nothing goes now. Later ones go on their own.";
    return `${these} ${goes.length === 1 ? "goes" : "go, about one a minute"}. Later ones go on their own.`;
  };
  return (
    <>
      {RULES.map(({ rule, label, hint }) => (
        <RuleRow
          key={rule}
          id={rule === "merged" ? id : `${id}-${rule}`}
          label={label}
          hint={rule === "idle" ? `${hint} ${days} ${days === 1 ? "day" : "days"}.` : hint}
          extra={rule === "idle" && isOn.idle && <Days id={`${id}-days`} text={typed ?? String(days)} onText={type} />}
          list={matching(all, rule, next, now)}
          on={isOn[rule]}
          onChange={(on) => turn(rule, on)}
        />
      ))}
      {(draft || badDays || unseen.length > 0) && (
        <div className="autoclean-apply" role="group" aria-label="Apply the change">
          <div className="autoclean-row">
            <span className="setting-hint" role="status">
              {say()}
            </span>
            <span className="setting-inline">
              {(draft || badDays) && (
                <button type="button" className="btn btn-sm" onClick={putBack}>
                  Cancel
                </button>
              )}
              <button type="button" className="btn btn-sm btn-primary" disabled={busy || badDays} onClick={() => void apply()}>
                {unseen.length ? "Let them go" : "Apply"}
              </button>
            </span>
          </div>
          {!badDays && goes.length > 0 && <Matches list={goes} />}
        </div>
      )}
    </>
  );
}

function GoneRow({ r }: { r: Cleaned }) {
  return (
    <li title={[isDetached(r) && copyTitle(r), ...r.threads.map((t) => t.name)].filter(Boolean).join(", ")}>
      {isDetached(r) ? <b>{goneName(r)}</b> : <code>{r.branch}</code>} removed: {r.why}
      {r.note && ` (${r.note})`} · {relativeTime(r.at)}
    </li>
  );
}

const ago = (at: number) => (relativeTime(at) === "now" ? "just now" : `${relativeTime(at)} ago`);

/** What went, the latest first: the copies of merged pull requests as one row
 *  that opens, where the sidebar folds them too. */
function Gone({ log }: { log: Cleaned[] }) {
  const [open, setOpen] = useState(false);
  const copies = FOLD_COPIES ? log.filter((r) => isDetached(r) && r.why.endsWith(" merged")) : [];
  const row = (r: Cleaned) => <GoneRow key={`${r.worktree}.${r.at}`} r={r} />;
  if (copies.length < 2) return <>{log.map(row)}</>;
  return (
    <>
      <li>
        <button type="button" className="link-btn" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {open ? "Hide" : "Show"} {copies.length} finished copies
        </button>{" "}
        removed, the last {ago(copies[0].at)}
      </li>
      {open && copies.map(row)}
      {log.filter((r) => !copies.includes(r)).map(row)}
    </>
  );
}

function MachineRules({ name, machine, s }: { name: string; machine: string; s: AutocleanState }) {
  const { prs, worktrees } = useAppState();
  const [open, setOpen] = useState(false);
  // Only the ones whose pull request merged: the rest are simply in use.
  const stays = s.kept.filter((k) => {
    const pr = prs[k.worktree];
    return s.on && pr?.kind === "found" && pr.pr.state === "merged";
  });
  const some = s.log.length + stays.length > 0;
  const id = `set-autoclean-${machine || "here"}`;
  return (
    <div className="autoclean-machine" role="group" aria-label={name}>
      <div className="setting-text">
        <span className="setting-label">{name}</span>
        <span className="setting-hint">
          {s.runner ? RUNS[s.runner] : "Nothing is watching right now"}
          {some && (
            <>
              {" · "}
              <button type="button" className="link-btn" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
                {open ? "Hide" : "Show"} {[s.log.length && `${s.log.length} removed`, stays.length && `${stays.length} kept`].filter(Boolean).join(", ")}
              </button>
            </>
          )}
        </span>
      </div>
      {open && some && (
        <ul className="cleanup-list">
          {stays.map((k) => (
            <li key={k.worktree} className="is-kept">
              {worktrees[k.worktree] && isDetached(worktrees[k.worktree]) ? <TreeName id={k.worktree} at={worktrees[k.worktree]} /> : <code>{k.path.split("/").pop()}</code>} stays: {k.why}
            </li>
          ))}
          <Gone log={s.log} />
        </ul>
      )}
      {s.rules ? (
        <Rules machine={machine} id={id} rules={s.rules} s={s} />
      ) : (
        <div className="autoclean-row autoclean-rule">
          <div className="setting-text">
            <label className="setting-label" htmlFor={id}>
              Merged
            </label>
            <span className="setting-hint">Update Observatory on {name} for the other rules.</span>
          </div>
          <Switch id={id} on={s.on} onChange={(on) => void setAutoclean(machine, on)} />
        </div>
      )}
    </div>
  );
}

export function AutoClean() {
  const { prefs } = useAppState();
  const all = useAutoclean();
  useEffect(() => void readAutoclean(), []);
  const machines = Object.keys(all).sort();
  return (
    <Setting id="autoclean" stack>
      <div className="setting-text">
        <span className="setting-label">Clean up worktrees on their own</span>
        <span className="setting-hint">
          Once its threads have been quiet for half an hour, a finished worktree goes and its threads are archived.{" "}
          <More>
            A worktree always stays with anything uncommitted, commits that aren&apos;t pushed, work in an open pull request, a file git ignores that the main checkout doesn&apos;t have (build output aside), a
            pinned or flagged thread, a message you haven&apos;t sent, or a question you haven&apos;t answered. An inactive one that didn&apos;t merge leaves its branch behind. Never the
            main checkout. The conversations stay on disk.
          </More>
        </span>
      </div>
      <div className="autoclean-machines">
        {machines.map((m) => (
          <MachineRules key={m} machine={m} name={m || prefs.machineName?.trim() || "This machine"} s={all[m]} />
        ))}
        {!machines.length && <span className="setting-hint">No machine has said yet.</span>}
      </div>
    </Setting>
  );
}
