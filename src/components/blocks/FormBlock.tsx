// A few short answers asked for at once, sent as one message you could have
// typed. What you put in is kept until you send it.
import { useContext, useId, useRef, type KeyboardEvent } from "react";
import { formAnswers, formSaid, formText, valueOf, type Field, type Form } from "../../nebula/blockForm";
import { useGrow } from "../useGrow";
import { Words } from "./Words";
import { BlockHomeContext, useKept, usePut } from "./context";

export function FormBlock({ form, raw }: { form: Form; raw: string }) {
  const { live: takes, said, send, sendAll, box } = useContext(BlockHomeContext);
  const toBox = usePut();
  const [kept, setKept] = useKept(raw);
  const told = formSaid(form, said);
  // Answered once your message is on its way, before the thread has it.
  const live = takes && !told;
  const touched = Object.keys(kept).length > 0;
  // You said something else after it: what you put in here never went.
  const unsent = !live && !told && said !== null && touched;
  // What the reply box says of it, which is what goes. What you're typing
  // stands while it comes to the same.
  const inBox = live ? formSaid(form, box) : null;
  const values = told ?? (inBox && formText(form, inBox) !== formText(form, kept) ? inBox : kept);
  const set = (f: Field, v: string) => {
    const now = { ...values, [f.label]: v };
    setKept(now);
    if (!send || inBox) toBox(formAnswers(form, now));
  };
  const own = live && !sendAll && !inBox;
  return (
    <form
      className="rb rb-form"
      aria-label={form.title || "Form"}
      onSubmit={(e) => {
        e.preventDefault();
        if (!live) return;
        if (sendAll) sendAll();
        else if (send) send(inBox ? "" : formText(form, values));
        else toBox(formAnswers(form, values));
      }}
    >
      {form.title && (
        <header className="rb-head">
          <h5>
            <Words text={form.title} />
          </h5>
        </header>
      )}
      <div className="rb-fields">
        {form.fields.map((f) => (
          <FieldRow key={f.label} f={f} value={valueOf(f, values)} live={live} onSet={(v) => set(f, v)} />
        ))}
      </div>
      {own && (
        <footer className="rb-foot">
          <button type="submit" className="btn btn-primary btn-sm" title={send ? "Send it now, with anything picked or typed" : "Put it in the reply box, to send from there"}>
            {send ? "Send answers" : "Add to reply"}
          </button>
        </footer>
      )}
      {(told || inBox || unsent) && (
        <p className="rb-told">
          {told ? "You answered this" : inBox ? "In your reply" : "These answers didn't go. "}
          {unsent && (
            <button type="button" className="link-btn" onClick={() => toBox(formAnswers(form, kept))}>
              Add to reply
            </button>
          )}
        </p>
      )}
    </form>
  );
}

/** Enter goes on to the next field, and from the last one sends. */
function onEnter(e: KeyboardEvent<HTMLElement>) {
  if (e.key !== "Enter" || e.metaKey || e.ctrlKey || e.shiftKey) return;
  // In an input method it picks a word.
  if (e.nativeEvent.isComposing) return;
  e.preventDefault();
  const row = e.currentTarget.closest<HTMLElement>(".rb-field");
  const next = row?.nextElementSibling;
  const to = next?.querySelector<HTMLElement>("textarea, input:checked") ?? next?.querySelector<HTMLElement>("input");
  if (to) to.focus();
  else row?.closest("form")?.requestSubmit();
}

function FieldRow({ f, value, live, onSet }: { f: Field; value: string; live: boolean; onSet: (v: string) => void }) {
  const id = useId();
  if (f.kind === "choice")
    return (
      <div className="rb-field" role="radiogroup" aria-labelledby={id}>
        <span id={id} className="rb-label">
          <Words text={f.label} />
        </span>
        <span className="rb-choices">
          {f.options.map((o) => (
            <label key={o} className={`rb-choice${value === o ? " is-on" : ""}`}>
              <input type="radio" name={id} checked={value === o} disabled={!live} onChange={() => onSet(o)} onKeyDown={onEnter} />
              <span>
                <Words text={o} />
              </span>
            </label>
          ))}
        </span>
      </div>
    );
  return (
    <div className="rb-field">
      <label className="rb-label" htmlFor={id}>
        <Words text={f.label} />
      </label>
      <TextBox id={id} f={f} value={value} live={live} onSet={onSet} />
    </div>
  );
}

/** One line of words, as tall as they wrap to: all that's sent is in view. */
function TextBox({ id, f, value, live, onSet }: { id: string; f: Extract<Field, { kind: "text" }>; value: string; live: boolean; onSet: (v: string) => void }) {
  const box = useRef<HTMLTextAreaElement>(null);
  useGrow(box, value);
  return (
    <span className="rb-box">
      <textarea
        ref={box}
        id={id}
        rows={1}
        autoComplete="off"
        inputMode={/^-?\d+(\.\d+)?$/.test(f.start) ? "decimal" : undefined}
        value={value}
        disabled={!live}
        aria-describedby={f.unit ? `${id}-unit` : undefined}
        onChange={(e) => onSet(e.target.value.replace(/\n/g, " "))}
        onKeyDown={onEnter}
      />
      {f.unit && <span id={`${id}-unit`}>{f.unit}</span>}
    </span>
  );
}
