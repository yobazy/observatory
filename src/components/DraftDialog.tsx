// Draft a commit message or a PR's title and body from the diff, with your
// own agent CLI headless and read-only (drafting.ts, drafting.rs). The draft
// is yours to edit; it's only used when you press the button that uses it.
import { treeName } from "../nebula/copies";
import { writeClipboard } from "../nebula/clipboard";
import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isPreview } from "../nebula/client";
import { flash } from "../nebula/store";
import { buildCommitPrompt, buildPrPrompt, parseCommit, parsePr, type DraftContext } from "../nebula/drafting";
import type { Worktree } from "../nebula/types";
import { withClosingLines } from "../nebula/issues";
import { closingRefsFor } from "../nebula/issueLookup";
import { Scrim } from "./Scrim";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** What the preview (no daemon) drafts, so the dialog can be seen. */
const MOCK = {
  commit: "Keep the cart in sync across tabs\n\nA change in one tab now reaches the others through storage events.",
  pr: '{"title": "Keep the cart in sync across tabs", "body": "Adding an item in one tab now shows in every open tab.\\n\\n**How to check**\\n- Open two tabs, add an item in one, see it in the other."}',
};

async function draft(worktree: Worktree, kind: "commit" | "pr"): Promise<string> {
  if (isPreview()) {
    await new Promise((r) => setTimeout(r, 600));
    return MOCK[kind];
  }
  const ctx = await invoke<DraftContext>("draft_context", { path: worktree.path, kind, base: null });
  if (kind === "commit" && !ctx.files.trim()) throw new Error("There's nothing uncommitted to describe.");
  if (kind === "pr" && !ctx.commits.trim()) throw new Error("This branch has no commits its base lacks.");
  const prompt = kind === "commit" ? buildCommitPrompt(ctx) : buildPrPrompt(ctx);
  return invoke<string>("draft_text", { path: worktree.path, prompt });
}

export function DraftDialog({
  worktree,
  kind,
  onUse,
  onClose,
}: {
  worktree: Worktree;
  kind: "commit" | "pr";
  /** Use the draft: commit with the message, or open the PR with it. */
  onUse: (draft: { title: string; body: string }) => Promise<unknown>;
  onClose: () => void;
}) {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState<"drafting" | "using" | null>("drafting");
  const [error, setError] = useState<string | null>(null);

  // Only the latest draft lands: a second (Draft again, or React's dev
  // double effect) makes an earlier one moot.
  const latest = useRef(0);
  const run = () => {
    const n = ++latest.current;
    setBusy("drafting");
    setError(null);
    // A thread started from an issue: the pull request closes it.
    const closing = kind === "pr" ? closingRefsFor(worktree) : Promise.resolve([]);
    draft(worktree, kind)
      .then(async (text) => {
        if (n !== latest.current) return;
        if (kind === "commit") {
          const msg = parseCommit(text);
          if (!msg) throw new Error("The draft came back empty. Try again.");
          setTitle("");
          setBody(msg);
        } else {
          const pr = parsePr(text);
          if (!pr) throw new Error("The draft didn't have a title. Try again.");
          const refs = await closing;
          if (n !== latest.current) return;
          setTitle(pr.title);
          setBody(withClosingLines(pr.body, refs));
        }
      })
      .catch((e) => n === latest.current && setError(errText(e)))
      .finally(() => n === latest.current && setBusy(null));
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(run, []);

  const ready = kind === "commit" ? !!body.trim() : !!title.trim();
  const use = async () => {
    setBusy("using");
    try {
      await onUse({ title: title.trim(), body: body.trim() });
      onClose();
    } catch (e) {
      setError(errText(e));
      setBusy(null);
    }
  };

  return (
    <Scrim onMouseDown={(e) => e.target === e.currentTarget && busy !== "using" && onClose()}>
      <form
        className="dialog draft-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="draft-title"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready && !busy) void use();
        }}
      >
        <h2 id="draft-title">{kind === "commit" ? `Commit message for ${treeName(worktree)}` : `Pull request for ${treeName(worktree)}`}</h2>
        {busy === "drafting" ? (
          <p className="dialog-note" role="status">
            Drafting from the diff…
          </p>
        ) : (
          <>
            {kind === "pr" && (
              <input
                className="setting-input run-input"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                aria-label="Title"
                placeholder="Title"
                spellCheck
              />
            )}
            <textarea
              className="task-box draft-body"
              rows={kind === "commit" ? 6 : 12}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              aria-label={kind === "commit" ? "Commit message" : "Description"}
              spellCheck
            />
            <p className="dialog-note">
              Drafted by your agent CLI from the diff, read-only. Edit it as you like; nothing is used until you press{" "}
              {kind === "commit" ? "Commit & push" : "Open PR"}.
            </p>
          </>
        )}
        {error && (
          <p className="dialog-error" role="alert">
            {error}
          </p>
        )}
        <footer className="dialog-foot">
          <span className="hint" />
          <button type="button" className="btn" onClick={onClose} disabled={busy === "using"}>
            Cancel
          </button>
          <button type="button" className="btn" onClick={run} disabled={!!busy}>
            Draft again
          </button>
          <button
            type="button"
            className="btn"
            disabled={!!busy || !ready}
            onClick={() =>
              void writeClipboard(kind === "commit" ? body : `${title}\n\n${body}`)
                .then(() => flash("Copied the draft"))
                .catch(() => flash("Couldn't copy it; select the text instead."))
            }
          >
            Copy
          </button>
          <button type="submit" className="btn btn-primary" disabled={!!busy || !ready}>
            {busy === "using" ? "Sending…" : kind === "commit" ? "Commit & push with this" : "Open PR"}
          </button>
        </footer>
      </form>
    </Scrim>
  );
}
