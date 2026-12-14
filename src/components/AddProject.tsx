import { useEffect, useRef, useState } from "react";
import { clearNotice, useAppState } from "../nebula/store";
import { addAndOpen } from "../nebula/addProjectOps";
import type { PermissionLevel } from "../nebula/cards";
import { Scrim } from "./Scrim";

/** What Browse folder stopped to ask about (AddProjectDialog.tsx), or the
 *  daemon's refusal, on the machine it was browsing, with the permissions
 *  level picked for it. */
export type AddStep = (
  | { kind: "create"; path: string }
  | { kind: "init"; path: string }
  | { kind: "error"; path: string; message: string }
) & { machine: string | null; level: PermissionLevel };

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Add the folder, making it or running git init in it first (nebula's
 *  create_missing); a refusal comes back as the next step. */
async function register(step: AddStep): Promise<AddStep | null> {
  try {
    await addAndOpen(step.machine, step.path, "new", step.level, true);
    return null;
  } catch (e) {
    return { kind: "error", path: step.path, message: errText(e), machine: step.machine, level: step.level };
  }
}

const COPY = {
  create: {
    title: "Create folder",
    body: (p: string) => `${p} doesn't exist. Create it and make it a git repository?`,
    confirm: "Create project",
  },
  init: {
    title: "Not a git repository",
    body: (p: string) => `${p} isn't a git repository, and nebula projects are. Run git init in it?`,
    confirm: "Run git init",
  },
  error: {
    title: "Couldn't add project",
    body: (p: string) => p,
    confirm: "",
  },
};

/** A browsed folder that's missing or outside git: make it a project? */
export function AddConfirmDialog({
  step,
  onDone,
}: {
  step: AddStep;
  onDone: (next: AddStep | null) => void;
}) {
  const [busy, setBusy] = useState(false);
  const confirmBtn = useRef<HTMLButtonElement>(null);
  const closeBtn = useRef<HTMLButtonElement>(null);
  const copy = COPY[step.kind];

  useEffect(() => {
    (confirmBtn.current ?? closeBtn.current)?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !busy && onDone(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onDone]);

  return (
    <Scrim onMouseDown={(e) => e.target === e.currentTarget && !busy && onDone(null)}>
      <form
        className="dialog dialog-narrow"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="add-project-title"
        aria-describedby="add-project-body"
        onSubmit={async (e) => {
          e.preventDefault();
          if (step.kind === "error" || busy) return;
          setBusy(true);
          onDone(await register(step));
        }}
      >
        <h2 id="add-project-title">{copy.title}</h2>
        <p id="add-project-body" className={step.kind === "error" ? "dialog-error" : "dialog-body"}>
          {step.kind === "error" ? step.message : copy.body(step.path)}
        </p>
        <footer className="dialog-foot">
          <span className="hint" />
          {step.kind === "error" ? (
            <button ref={closeBtn} type="button" className="btn" onClick={() => onDone(null)}>
              OK
            </button>
          ) : (
            <>
              <button type="button" className="btn" onClick={() => onDone(null)} disabled={busy}>
                Cancel
              </button>
              <button ref={confirmBtn} type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? "Adding…" : copy.confirm}
              </button>
            </>
          )}
        </footer>
      </form>
    </Scrim>
  );
}

export function Notice() {
  const { notice, noticeAction } = useAppState();
  return notice ? (
    <div className="notice" role="status">
      {notice}
      {noticeAction && (
        <button
          className="link-btn notice-action"
          onClick={() => {
            noticeAction.run();
            clearNotice();
          }}
        >
          {noticeAction.label}
        </button>
      )}
    </div>
  ) : null;
}
