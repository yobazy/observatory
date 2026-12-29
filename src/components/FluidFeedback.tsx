import { useRef, useState } from "react";
import { useFluid } from "./FluidLayout";
import { currentLook, requestTrial } from "./FluidTrial";
import { trialPrompt } from "../nebula/fluidLook";
import { feedbackMoment, type MarkState, type MomentMarks } from "../nebula/moments";
import { threadAgents, useAppState } from "../nebula/store";

export function FluidFeedback({
  mark,
  note,
  marks,
}: {
  mark: Extract<MarkState, { kind: "saved" }>;
  note: string;
  marks: () => MomentMarks | undefined;
}) {
  const on = useFluid();
  const s = useAppState();
  const [target, set] = useState(() => {
    try {
      return localStorage.getItem("observatory.fluidReviewer") ?? "";
    } catch {
      return "";
    }
  });
  const busy = useRef(false);
  const [sending, wait] = useState(false);
  const [error, fail] = useState("");
  if (!on) return null;
  const current = s.selectedSession && "Agent" in s.selectedSession ? s.selectedSession.Agent : "";
  const threads = threadAgents(s)
    .filter((a) => !a.archived && !!a.session_id && !!s.worktrees[a.worktree_id])
    .sort((a, b) => Number(b.id === current) - Number(a.id === current) || b.status_changed_at - a.status_changed_at);
  const receiver = threads.find((a) => a.id === target);
  async function send() {
    if (busy.current || !receiver) return;
    busy.current = true;
    wait(true);
    fail("");
    try {
      const ticket = crypto.randomUUID(),
        drawn = marks(),
        look = currentLook();
      await feedbackMoment(mark, target, note, drawn, (dir) => trialPrompt(dir, note.trim(), !!drawn?.png, !mark.noScreenshot, ticket, look));
      try {
        localStorage.setItem("observatory.fluidReviewer", target);
      } catch {
        /* Optional. */
      }
      requestTrial(target, ticket);
    } catch (e) {
      fail(e instanceof Error ? e.message : String(e));
    } finally {
      busy.current = false;
      wait(false);
    }
  }
  return (
    <div className="fs-feedback">
      <div>
        <select aria-label="Feedback thread" disabled={sending} value={receiver?.id ?? ""} onChange={(e) => set(e.target.value)}>
          <option value="">Send a layout idea to a thread…</option>
          {threads.map((a) => (
            <option key={a.id} value={a.id}>
              {current === a.id ? "Here · " : ""}
              {s.projects[s.worktrees[a.worktree_id].project_id]?.name} / {a.name} · {s.machineOf[a.id] || "local"}
            </option>
          ))}
        </select>
        <button className="btn btn-sm" type="button" disabled={sending || !receiver || !note.trim()} onClick={() => void send()}>
          {sending ? "Sending…" : "Send feedback"}
        </button>
      </div>
      {receiver && (
        <small>
          Shares this moment, including {mark.noScreenshot ? "" : "the screenshot, "}recent actions and thread context with {receiver.name}. Try
          suggested layouts in Fluid.
        </small>
      )}
      {error && <small role="alert">{error}</small>}
    </div>
  );
}
