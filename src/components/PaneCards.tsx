// The open thread's cards (Canvas.tsx): what each shows, its title and its
// menu, from its worktree's arrangement (splitsStore.ts). The thread's own
// terminal comes in as `term`, laid over its card; its Read view, Browser,
// Preview and Files draw inside theirs, and a card can follow another
// thread's terminal or conversation instead.
import { useEffect, type ReactNode } from "react";
import { getState, threadAgents, urgency, useAppState } from "../nebula/store";
import { cardsOf, focusedCard, MAX_CARDS, VIEW_LABEL, type Card, type CardView } from "../nebula/splits";
import {
  closeCardById,
  dropView,
  focusCardById,
  openView,
  focusToward,
  resizeAt,
  setNarrow,
  showIn,
  splitAt,
  useArrangement,
} from "../nebula/splitsStore";
import { openDevServer } from "../nebula/browser";
import type { Agent, TerminalTab } from "../nebula/types";
import type { Choice, Question } from "../nebula/screen";
import type { MenuItem } from "./Menu";
import { Canvas, CardPicker } from "./Canvas";
import { useIsPhone } from "../web/phone";
import { useFluid } from "./FluidLayout";
import { OWN_THREAD } from "../nebula/ownThread";
import { FluidStage } from "./FluidStage";
import { Reader } from "./reader/Reader";
import { ThreadTerm } from "./ThreadTerm";
import { FileTree } from "./FileTree";
import { PreviewCard } from "./PreviewHost";
import { hasLog } from "./TurnStrip";
import { ReadBegins } from "./ReadBegins";
import { useWaitsForLog } from "../nebula/startingRead";
import { AgentDot } from "./StatusDot";

const PICKABLE: CardView[] = ["read", "terminal", "browser", "files"];

/** Which of the open thread's views are on screen, and where its terminal lies. */
export interface SelfCards {
  /** The card the thread's terminal lies over, if one shows it. */
  term: string | null;
  /** The card its Read view is in, if one shows it and it can be read. */
  read: string | null;
  /** The focused card is its terminal. */
  termFocused: boolean;
}

/** `archived`: nebula keeps no terminal for it, so its terminal's card reads
 *  instead, and is the terminal again for the next thread. */
export function selfCards(cards: Card[], focus: Card, self: string | null, canRead: boolean, waits = false, archived = false): SelfCards {
  const mine = (c: Card) => !c.thread || c.thread === self;
  const readCard = cards.find((c) => mine(c) && c.view === "read");
  if (archived && canRead) return { term: null, read: (readCard ?? cards.find((c) => mine(c) && c.view === "terminal"))?.id ?? null, termFocused: false };
  // A thread with nothing to read shows its terminal in the Read card's place,
  // unless its conversation is about to begin there.
  const term = cards.find((c) => mine(c) && c.view === "terminal") ?? (readCard && !canRead && !waits ? readCard : undefined);
  return { term: term?.id ?? null, read: canRead && readCard ? readCard.id : null, termFocused: !!term && term.id === focus.id };
}

export function PaneCanvas({
  agent,
  tab,
  canRead,
  narrow,
  term,
  question,
  onPick,
  root,
}: {
  agent: Agent | undefined;
  tab: TerminalTab | undefined;
  canRead: boolean;
  narrow: boolean;
  term: ReactNode;
  question: Question | null;
  onPick: (c: Choice) => void;
  root: string;
}) {
  const state = useAppState();
  const phone = useIsPhone();
  const fluid = useFluid() && !OWN_THREAD && !phone;
  const { wt, arr } = useArrangement();
  const self = agent?.id ?? null;
  useEffect(() => setNarrow(narrow), [narrow]);
  const all = cardsOf(arr.root);
  const visible = narrow ? [focusedCard(arr)] : all;
  const begun = useWaitsForLog(canRead ? undefined : agent);
  const where = selfCards(visible, focusedCard(arr), self, canRead, begun !== null, agent?.archived);
  const studio = fluid && all.length === 1;
  const other = (c: Card): Agent | undefined => (c.thread && c.thread !== self ? state.agents[c.thread] : undefined);
  const toTerminal = () => {
    openView("terminal");
    requestAnimationFrame(() => document.querySelector<HTMLElement>(".self-term .xterm-helper-textarea")?.focus());
  };

  // A card turned to Browser opens the thread's dev server, if it has one.
  const browse = (view: CardView) => {
    if (view !== "browser" || !agent || getState().preview) return;
    const url = getState().agentUrls[agent.id]?.[0]?.url;
    if (url) openDevServer(url, agent.id);
  };
  const pick = (id: string, view: CardView, thread?: string) => {
    showIn(id, view, thread);
    browse(view);
  };

  const body = (card: Card, focused: boolean): ReactNode => {
    const them = other(card);
    if (card.thread && card.thread !== self && !them) return <p className="card-note">That thread is gone.</p>;
    if (them && (card.view === "terminal" || card.view === "read")) {
      if (card.view === "terminal") return <ThreadTerm key={them.id} agent={them} focused={focused} onFocus={() => focusCardById(card.id)} />;
      if (!hasLog(them)) return <CardNote text={`${them.name} has no conversation to read yet.`} action="Terminal" run={() => showIn(card.id, "terminal", them.id)} />;
      const wt = state.worktrees[them.worktree_id];
      return <Reader key={`${them.id}:${them.session_id}`} agent={them} root={wt?.path ?? ""} onTerminal={() => showIn(card.id, "terminal", them.id)} question={null} onPick={() => {}} />;
    }
    switch (card.view) {
      case "terminal":
      case "read":
        if (card.id === where.term) return null;
        if (card.id === where.read && agent) return <Reader studio={studio} key={`${agent.id}:${agent.session_id}`} agent={agent} root={root} onTerminal={toTerminal} question={question} onPick={onPick} />;
        if (agent?.archived && canRead) return <p className="card-note">Archived: its conversation is in another card.</p>;
        if (card.view === "read" && agent && begun !== null) return <ReadBegins agent={agent} text={begun} onTerminal={toTerminal} />;
        if (card.view === "read" && !canRead) return <CardNote text="This thread has no conversation to read." action="Terminal" run={() => pick(card.id, "terminal")} />;
        return <p className="card-note">{card.view === "read" ? "Read" : "The terminal"} is in another card.</p>;
      case "browser":
      case "preview":
        return <PreviewCard agent={agent} browser={card.view === "browser"} />;
      case "files":
        return <div className="card-files"><FileTree /></div>;
      default:
        return <CardPicker onPick={(v) => pick(card.id, v)} available={(v) => v !== "read" || canRead} />;
    }
  };

  const title = (card: Card): ReactNode => {
    const them = other(card);
    // The preview's card says what it holds now: a page, or files.
    const open = state.preview?.files[state.preview.active];
    const view = (card.view === "browser" || card.view === "preview") && open ? (open.kind === "web" ? "browser" : "preview") : card.view;
    return (
      <>
        {them && <AgentDot agent={them} />}
        <span>{VIEW_LABEL[card.id === where.read ? "read" : view]}</span>
        {them && <span className="card-thread">{them.name}</span>}
      </>
    );
  };

  const menu = (card: Card): MenuItem[] => {
    const them = other(card);
    const views: MenuItem[] = PICKABLE.filter((v) => v !== "read" || (them ? hasLog(them) : canRead)).map((v) => ({
      label: them && (v === "read" || v === "terminal") ? `${VIEW_LABEL[v]}, ${them.name}` : VIEW_LABEL[v],
      checked: card.view === v,
      run: () => pick(card.id, v, them && (v === "read" || v === "terminal") ? them.id : undefined),
    }));
    const room = all.length < MAX_CARDS;
    const splits: MenuItem[] = room
      ? [
          { label: "Split right", keys: "⌘D", separated: true, run: () => void splitAt(card.id, "right") },
          { label: "Split down", keys: "⇧⌘D", run: () => void splitAt(card.id, "bottom") },
        ]
      : [];
    const threads = threadAgents(state)
      .filter((a) => !a.archived && a.id !== self && a.id !== them?.id)
      .sort((a, b) => urgency(a) - urgency(b) || b.status_changed_at - a.status_changed_at)
      .slice(0, 5)
      .map((a, i): MenuItem => ({ label: `${a.name}'s terminal`, separated: i === 0, run: () => showIn(card.id, "terminal", a.id) }));
    const back: MenuItem[] = them && (agent || tab) ? [{ label: `Back to ${(agent ?? tab)!.name}`, run: () => showIn(card.id, card.view) }] : [];
    const close: MenuItem[] = all.length > 1 ? [{ label: "Close card", separated: true, destructive: true, run: () => closeCardById(card.id) }] : [];
    return [...views, ...splits, ...threads, ...back, ...close];
  };

  return (
    <FluidStage on={studio && !!where.read && !!agent}>
    <Canvas
      arr={arr}
      narrow={narrow}
      label="Thread views"
      scope={wt}
      overlay={{ card: where.term, under: where.read ?? focusedCard(arr).id, node: term }}
      body={body}
      title={title}
      menu={menu}
      onFocus={focusCardById}
      onClose={closeCardById}
      onResize={resizeAt}
      onDrop={(view, target, zone) => {
        dropView(view, target, zone);
        browse(view);
      }}
      onSplit={(edge) => splitAt(null, edge)}
      onMove={focusToward}
    />
    </FluidStage>
  );
}

function CardNote({ text, action, run }: { text: string; action: string; run: () => void }) {
  return (
    <div className="card-note">
      <p>{text}</p>
      <button className="btn btn-sm" onClick={run}>
        {action}
      </button>
    </div>
  );
}
