import { useRef, useState } from "react";
import { currentLook, requestTrial, useRequest } from "./fluidDesign";
import { trialPrompt } from "../nebula/fluidLook";
import { feedbackMoment, type MarkState, type MomentMarks } from "../nebula/moments";
import { threadAgents, useAppState } from "../nebula/store";

export function FluidFeedback({
  mark, note, marks, target, setTarget,
}: {
  mark: Extract<MarkState, { kind: "saved" }>;
  note: string;
  marks: () => MomentMarks | undefined;
  target: string | null;
  setTarget: (id: string) => void;
}) {
  const s = useAppState();
  const busy = useRef(false);
  const [sending, wait] = useState(false);
  const [error, fail] = useState("");
  const pending = useRequest();
  const current = s.view === "sessions" && s.selectedSession && "Agent" in s.selectedSession ? s.selectedSession.Agent : "";
  const threads = threadAgents(s)
    .filter((a) => !a.archived && !!a.session_id && !!s.worktrees[a.worktree_id])
    .sort((a, b) => Number(b.id === current) - Number(a.id === current) || b.status_changed_at - a.status_changed_at);
  const receiver = threads.find((a) => a.id === target);
  async function send() {
    if (busy.current || !receiver || !target) return;
    busy.current = true;
    wait(true);
    fail("");
    try {
      const ticket = crypto.randomUUID(), drawn = marks(), look = currentLook();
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
      <label>Send feedback to
        <select aria-label="Feedback thread" disabled={sending} value={target ?? "choose"} onChange={(e) => { setTarget(e.target.value); fail(""); }}>
          {target === null && <option value="choose" disabled>Choose the thread to refine this design…</option>}
          <option value="">No thread · Separate task</option>
          {target && !receiver && <option value={target ?? "choose"} disabled>Thread unavailable · Choose another</option>}
          {threads.map((a) => (
            <option key={a.id} value={a.id}>
              {current === a.id ? "Here · " : ""}
              {s.projects[s.worktrees[a.worktree_id].project_id]?.name} / {a.name} · {s.machineOf[a.id] || "local"}
            </option>
          ))}
        </select>
      </label>
      {receiver && <>
        <small>
          Shares {mark.noScreenshot ? "" : "the screenshot, "}recent actions and thread context. Try the reply on Home or in a Fluid thread.
          {pending && " This replaces the pending preview request. Both replies stay in their threads."}
        </small>
        <button data-send-feedback type="button" className="btn btn-primary" disabled={sending || !note.trim()} onClick={() => void send()}>
          {sending ? "Sending…" : "Send to " + receiver.name + "  ⌘↵"}
        </button>
      </>}
      {error && <small role="alert">{error}</small>}
    </div>
  );
}
