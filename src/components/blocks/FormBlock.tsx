// A few short answers asked for at once, sent as one message you could have
// typed. What you put in is kept until you send it.
import { useContext, useId } from "react";
import { formSaid, formText, valueOf, type Field, type Form } from "../../nebula/blockForm";
import { addParagraph } from "../../nebula/drafts";
import { toHtml } from "../reader/Md";
import { BlockHomeContext, useKept, useSay } from "./context";

export function FormBlock({ form, raw }: { form: Form; raw: string }) {
  const { live, said, sendAll, from } = useContext(BlockHomeContext);
  const { label, title, say } = useSay();
  const [kept, setKept] = useKept(raw);
  const told = live ? null : formSaid(form, said);
  // You said something else after it: what you put in here never went.
  const unsent = !live && !told && said !== null && Object.keys(kept).length > 0;
  const values = told ?? kept;
  const set = (f: Field, v: string) => setKept({ ...kept, [f.label]: v });
  return (
    <form
      className="rb rb-form"
      aria-label={form.title || "Form"}
      onSubmit={(e) => {
        e.preventDefault();
        if (live && sendAll) sendAll();
        else if (live) say(formText(form, values));
      }}
    >
      {form.title && (
        <header className="rb-head">
          <h5 dangerouslySetInnerHTML={{ __html: toHtml(form.title, true) }} />
        </header>
      )}
      <div className="rb-fields">
        {form.fields.map((f) => (
          <FieldRow key={f.label} f={f} value={valueOf(f, values)} live={live} onSet={(v) => set(f, v)} />
        ))}
      </div>
      {live && !sendAll ? (
        <footer className="rb-foot">
          <button type="submit" className="btn btn-primary btn-sm" title={title}>
            {label === "Send" ? "Send answers" : label}
          </button>
        </footer>
      ) : (
        (told || unsent) && (
          <p className="rb-told">
            {told ? "You answered this" : "These answers didn't go. "}
            {unsent && (
              <button type="button" className="link-btn" onClick={() => addParagraph(from, formText(form, kept))}>
                Add to reply
              </button>
            )}
          </p>
        )
      )}
    </form>
  );
}

function FieldRow({ f, value, live, onSet }: { f: Field; value: string; live: boolean; onSet: (v: string) => void }) {
  const id = useId();
  const name = <span dangerouslySetInnerHTML={{ __html: toHtml(f.label, true) }} />;
  if (f.kind === "choice")
    return (
      <div className="rb-field" role="radiogroup" aria-labelledby={id}>
        <span id={id} className="rb-label">
          {name}
        </span>
        <span className="rb-choices">
          {f.options.map((o) => (
            <label key={o} className={`rb-choice${value === o ? " is-on" : ""}`}>
              <input type="radio" name={id} checked={value === o} disabled={!live} onChange={() => onSet(o)} />
              <span dangerouslySetInnerHTML={{ __html: toHtml(o, true) }} />
            </label>
          ))}
        </span>
      </div>
    );
  return (
    <div className="rb-field">
      <label className="rb-label" htmlFor={id}>
        {name}
      </label>
      <span className="rb-box">
        <input
          id={id}
          type="text"
          autoComplete="off"
          inputMode={/^-?\d+(\.\d+)?$/.test(f.start) ? "decimal" : undefined}
          value={value}
          disabled={!live}
          aria-describedby={f.unit ? `${id}-unit` : undefined}
          onChange={(e) => onSet(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.metaKey || e.ctrlKey) return;
            // On to the next one; from the last it sends. In an input method
            // it picks a word.
            const all = [...(e.currentTarget.form?.querySelectorAll<HTMLInputElement>("input[type=text], input[type=radio]") ?? [])];
            const rest = all.slice(all.indexOf(e.currentTarget) + 1);
            const next = rest.find((x) => x.type === "text" || x.checked) ?? rest[0];
            if (next || e.nativeEvent.isComposing) e.preventDefault();
            if (!e.nativeEvent.isComposing) next?.focus();
          }}
        />
        {f.unit && <span id={`${id}-unit`}>{f.unit}</span>}
      </span>
    </div>
  );
}
