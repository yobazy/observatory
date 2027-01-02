// Both kinds of lead keep their own answers and send rules. The box, its
// files, suggestions and live model switches work as they do in Read.
import type { KeyboardEvent, RefObject } from "react";
import type { TContext } from "../nebula/contextGauge";
import { withoutToken } from "../nebula/drafts";
import { chatThread } from "../nebula/leadCalls";
import { suggestsFor } from "../nebula/nextprompts";
import type { ChatItem } from "../nebula/projectChat";
import { useStore } from "../nebula/store";
import type { Agent } from "../nebula/types";
import { Attached } from "./ReaderAttach";
import { StopButton } from "./ReaderArrival";
import { NextChips, useSuggestions } from "./reader/NextChips";
import type { PasteBox } from "./reader/Pastes";
import { ReplyBox } from "./reader/ReplyBox";
import { StripMenus } from "./reader/StripMenus";
import type { Draft } from "./reader/useDraft";

const STARTERS = ["What's waiting on me?", "What should I do next?", "What changed since yesterday?"];

export function LeadComposer(p: {
  agent: Agent;
  root: string;
  context?: TContext;
  talk: ChatItem[];
  asked: boolean;
  pending: boolean;
  box: RefObject<HTMLTextAreaElement | null>;
  d: Draft;
  pastes: PasteBox;
  label: string;
  placeholder: string;
  blocked: string | null;
  outgoing: string;
  action: string;
  onSend: () => void;
  onKey?: (e: KeyboardEvent<HTMLTextAreaElement>) => void;
}) {
  const { agent, box, d, pastes, talk } = p;
  // A later model switch must not get ahead of a send checking its files.
  const blocked = p.blocked ?? (pastes.checking ? "Checking the pasted text…" : null);
  const prefs = useStore((s) => s.prefs);
  // Only the conversation on the page goes to the suggester. The lead's
  // instructions, events and held lines aren't part of what you asked it.
  const last = talk.at(-1);
  const latest = !p.asked && !p.pending && !blocked && last?.kind === "pet" ? last : undefined;
  const next = useSuggestions(agent, p.root, chatThread(agent), latest, () => [...talk].reverse().find((it) => it.kind === "me")?.text ?? "", prefs);
  const offer = !p.asked && !blocked && !d.words && !pastes.list.length && suggestsFor(agent.kind, prefs.suggestNext, prefs.suggestCommand);
  const choose = (text: string) => {
    d.type(text, text.length);
    box.current?.focus({ preventScroll: true });
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>, picking: boolean) => {
    if (picking || e.nativeEvent.isComposing) return;
    if (e.key === "Escape" && pastes.peek) {
      e.preventDefault();
      e.stopPropagation();
      pastes.closePeek();
    } else if (e.key === "Enter" && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      if (!e.repeat) p.onSend();
    } else p.onKey?.(e);
  };
  return (
    <>
      {offer && <NextChips prompts={next ?? STARTERS} onChoose={choose} />}
      <form
        className="chat-compose"
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault();
          p.onSend();
        }}
      >
        <Attached draft={d.draft} files={d.files} from={agent.id} onRemove={(token) => (d.setDraft(withoutToken(d.draft, token)), box.current?.focus())} />
        <ReplyBox box={box} root={p.root} text={d.words} caret={d.caret} composer label={p.label} onType={d.type} onCaret={d.setCaret} onPaste={pastes.onPaste} onKeyDown={onKey} placeholder={p.placeholder} />
        {agent.status === "running" && !p.outgoing && !blocked ? (
          <StopButton agent={agent} />
        ) : (
          <button type="submit" className="btn chat-send" disabled={!p.outgoing || !!blocked} title={blocked ?? "↵ sends, ⇧↵ starts a new line"}>
            {p.action}
          </button>
        )}
      </form>
      <StripMenus lead agent={agent} context={p.context} box={box} blocked={!!blocked || agent.status === "needs_feedback"} />
    </>
  );
}
