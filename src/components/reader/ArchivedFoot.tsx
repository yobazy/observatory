// Where the reply box would be in an archived thread: it can be read, and
// restored to write in it again. What was in the box is still there then.
import { attempt } from "../../nebula/attempt";
import { request } from "../../nebula/client";
import type { Agent } from "../../nebula/types";
import "./context.css";

export const ARCHIVED_NOTE = "Archived. Restore it to send a message.";

export function ArchivedFoot({ agent }: { agent: Agent }) {
  return (
    <div className="rd-limit rd-archived" role="note">
      <span className="rd-limit-title">Archived, read only</span>
      <span className="rd-limit-acts">
        <button className="btn btn-sm" onClick={() => void attempt(request("UnarchiveAgent", { id: agent.id }))} title="Bring the thread back to write in it">
          Restore
        </button>
      </span>
    </div>
  );
}
