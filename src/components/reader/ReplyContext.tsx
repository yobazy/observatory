import { useState } from "react";
import { PASSAGE_MAX, cutPassage } from "../../nebula/replyPassage";
import type { Pointed } from "./useDraft";
import "./replyContext.css";

export function ReplyContext({ pointed, remove, resume }: { pointed: Pointed; remove: () => void; resume: () => void }) {
  const [expanded, setExpanded] = useState(false);
  // A long passage goes cut short: what's sent, then what isn't.
  const { sent, rest } = pointed.passage ? cutPassage(pointed.quote) : { sent: pointed.quote, rest: "" };
  return (
    <span className="rd-picked rd-pointed" title={pointed.shot ?? undefined}>
      <button
        type="button"
        className="rd-review"
        aria-expanded={expanded}
        title={expanded ? "Collapse quote" : "Review quote"}
        onClick={() => {
          setExpanded(!expanded);
          resume();
        }}
      >
        <span className="rd-quote">
          {pointed.passage ? "On" : "About"} “{sent}”
          {expanded && rest && (
            <span className="rd-unsent">
              <b>Not sent, past {PASSAGE_MAX} characters:</b> {rest}
            </span>
          )}
        </span>
        <span aria-hidden="true">{expanded ? "▴" : "▾"}</span>
      </button>
      <button
        type="button"
        className="link-btn"
        onClick={() => {
          remove();
          resume();
        }}
        aria-label="Stop pointing at that reply"
      >
        ×
      </button>
    </span>
  );
}
