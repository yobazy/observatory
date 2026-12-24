// The agent CLI update card: low in the window's right corner, above the
// status bar, when Claude Code, Codex, Pi or OpenCode has a newer release
// (agentCli.ts). Update runs the CLI's own command and follows its output under a
// bar, filled when the output gives a percentage; a failure is a red chip that opens the command's output in a dialog.
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// src/renderer/src/components/agent-cli-update/AgentCliUpdateCard.tsx,
// AgentCliUpdateFailedDialog.tsx and
// agent-command-failure/AgentCommandFailedChip.tsx.
import { writeClipboard } from "../nebula/clipboard";
import { useEffect, useRef } from "react";
import { Scrim } from "./Scrim";
import { UpdateBar } from "./UpdateBar";
import { flash } from "../nebula/store";
import { cardRows, howLabel, linePercent, offerLine, type CliRun, type CliVersion } from "../nebula/agentCliCheck";
import { dismissAgentCliCard, openAgentCliFailure, updateAgentCli, useAgentCli } from "../nebula/agentCli";

/** A card with nothing left but finished updates closes on its own. */
const DONE_HIDE_MS = 6000;

export function AgentCliUpdateCard() {
  const { clis, runs, dismissed, failure } = useAgentCli();
  const rows = cardRows(clis, runs, dismissed);
  const failed = failure ? clis.find((c) => c.id === failure) : undefined;
  const failedRun = failure ? runs[failure] : undefined;
  const allDone = rows.length > 0 && rows.every((c) => runs[c.id]?.kind === "done");
  useEffect(() => {
    if (!allDone) return;
    const t = setTimeout(() => dismissAgentCliCard(rows), DONE_HIDE_MS);
    return () => clearTimeout(t);
    // The rows as they were when the last update finished.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allDone]);
  return (
    <>
      {rows.length > 0 && (
        <aside className="cli-update" aria-label="Agent CLI updates">
          <button className="icon-btn cli-update-close" onClick={() => dismissAgentCliCard(rows)} title="Not now: hides these until a newer release" aria-label="Close">
            ×
          </button>
          {rows.map((c) => (
            <CliRow key={c.id} cli={c} run={runs[c.id]} />
          ))}
          <p className="cli-update-note">Running threads keep the version they started with. New threads will use it.</p>
        </aside>
      )}
      {failed && failedRun?.kind === "failed" && <FailedDialog cli={failed} run={failedRun} />}
    </>
  );
}

function CliRow({ cli, run }: { cli: CliVersion; run: CliRun | undefined }) {
  if (run?.kind === "running")
    return (
      <div className="cli-update-row" role="status">
        <p className="cli-update-line">
          Updating {cli.name} to {cli.latest}…
        </p>
        <UpdateBar percent={linePercent(run.line)} label={`Updating ${cli.name}`} />
        <code className="cli-update-out">{run.line ?? cli.command}</code>
      </div>
    );
  if (run?.kind === "done")
    return (
      <div className="cli-update-row" role="status">
        <p className="cli-update-line">
          <span className="cli-update-ok" aria-hidden>
            ✓
          </span>
          {cli.name} is on {run.version}.
        </p>
      </div>
    );
  return (
    <div className="cli-update-row">
      <p className="cli-update-line">
        {offerLine(cli)}
        {run?.kind === "failed" && (
          <button className="fail-chip" onClick={() => openAgentCliFailure(cli.id)} title="See what the update printed">
            <span aria-hidden>!</span> Update failed
          </button>
        )}
      </p>
      <div className="cli-update-actions">
        <span className="cli-update-how" title={cli.command}>
          {cli.runnable ? `Through ${howLabel(cli.how)}` : <code>{cli.command}</code>}
        </span>
        {cli.runnable ? (
          <button className="btn btn-sm btn-primary" onClick={() => void updateAgentCli(cli.id)}>
            {run?.kind === "failed" ? "Try again" : "Update"}
          </button>
        ) : (
          <CopyButton text={cli.command} label="Copy command" small />
        )}
      </div>
    </div>
  );
}

function CopyButton({ text, label, small }: { text: string; label: string; small?: boolean }) {
  return (
    <button
      className={small ? "btn btn-sm" : "btn"}
      onClick={() =>
        void writeClipboard(text)
          .then(() => flash("Copied"))
          .catch(() => flash("Couldn't copy it; select the text instead."))
      }
    >
      {label}
    </button>
  );
}

/** What the update ran and what it printed, with Try again. */
function FailedDialog({ cli, run }: { cli: CliVersion; run: Extract<CliRun, { kind: "failed" }> }) {
  const close = () => openAgentCliFailure(null);
  const retry = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    retry.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return (
    <Scrim onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="dialog cli-fail-dialog" role="dialog" aria-modal="true" aria-labelledby="cli-fail-title">
        <h2 id="cli-fail-title">Couldn't update {cli.name}</h2>
        <p className="dialog-note">
          Observatory ran <code>{run.command}</code> to update {cli.name} from {cli.installed}
          {cli.latest ? ` to ${cli.latest}` : ""}, and it didn't work. Its output:
        </p>
        <pre className="cli-fail-output">{run.output}</pre>
        <footer className="dialog-foot">
          <span className="hint">You can also run the command in a terminal.</span>
          <CopyButton text={`$ ${run.command}\n${run.output}`} label="Copy output" />
          <button className="btn" onClick={close}>
            Close
          </button>
          <button
            ref={retry}
            className="btn btn-primary"
            onClick={() => {
              close();
              void updateAgentCli(cli.id);
            }}
          >
            Try again
          </button>
        </footer>
      </div>
    </Scrim>
  );
}
