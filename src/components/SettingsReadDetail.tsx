// Settings › Reading & previews › Read view › Detail (S137): how much of the
// work the Read view shows, as three choices each drawn as a tiny thread at
// that level (readDetail.ts). A thread's band ⋯ sets one for that thread.
import { READ_DETAILS, defaultDetail, type ReadDetail } from "../nebula/readDetail";
import { savePrefs } from "../nebula/theme";
import { useAppState } from "../nebula/store";
import { Setting } from "./SettingsKit";
import "./readDetail.css";

/** A thread at a level, in lines: your message, then what it shows of the
 *  work, then the reply. */
function DetailPreview({ level }: { level: ReadDetail }) {
  return (
    <span className="rdl-preview" aria-hidden>
      <span className="rdl-you" />
      {level === "verbose" ? (
        <>
          <span className="rdl-step is-open" />
          <span className="rdl-call" />
          <span className="rdl-call" />
          <span className="rdl-out" />
        </>
      ) : (
        <>
          {level === "thinking" && (
            <span className="rdl-thought">
              <span className="rdl-line" style={{ width: "85%" }} />
              <span className="rdl-line" style={{ width: "60%" }} />
            </span>
          )}
          <span className="rdl-step" />
        </>
      )}
      <span className="rdl-line is-reply" style={{ width: "90%" }} />
      <span className="rdl-line is-reply" style={{ width: "70%" }} />
    </span>
  );
}

export function ReadDetailSetting() {
  const { prefs } = useAppState();
  const current = defaultDetail(prefs);
  return (
    <Setting id="read-detail" search="normal thinking verbose steps tool calls output" stack>
      <div className="setting-text">
        <span className="setting-label" id="read-detail-label">
          Detail
        </span>
        <span className="setting-hint">How much of the work a thread shows as Read. A thread's ⋯ can set its own.</span>
      </div>
      <div className="looks rdl-looks" role="radiogroup" aria-labelledby="read-detail-label">
        {READ_DETAILS.map((d) => (
          <button
            key={d.id}
            role="radio"
            aria-checked={current === d.id}
            className={`look${current === d.id ? " is-on" : ""}`}
            onClick={() => void savePrefs({ ...prefs, readDetail: d.id === "normal" ? undefined : d.id })}
          >
            <DetailPreview level={d.id} />
            <span className="look-name">{d.label}</span>
            <span className="look-note">{d.note}</span>
          </button>
        ))}
      </div>
    </Setting>
  );
}
