// The Read view of a thread that's just been started (startingRead.ts): what
// you sent, and that it's starting, until there's a log to read.
import { withoutAdded } from "../nebula/addedLines";
import type { Agent } from "../nebula/types";

export function ReadBegins({ agent, text, onTerminal }: { agent: Agent; text: string; onTerminal: () => void }) {
  return (
    <div className="reader is-beginning">
      <div className="rd-scroll" role="log" aria-label="Conversation">
        <div className="rd-col">
          <div className="rd-you">{withoutAdded(text)}</div>
          <p className="rd-note" role="status">
            Starting {agent.name}…{" "}
            <button type="button" className="link-btn" onClick={onTerminal}>
              Show the terminal
            </button>
          </p>
        </div>
      </div>
    </div>
  );
}
