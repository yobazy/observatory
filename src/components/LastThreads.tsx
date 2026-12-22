// Under the sidebar's Filter while you're in it and haven't typed: the
// threads you had open last, newest first, so going back to one is a click
// or ↵ rather than a search. Typing gives way to what it finds.
import { itemsHolding, useItemFacts } from "../nebula/itemsNow";
import { recentThreads } from "../nebula/recentThreads";
import { machineFilterOf, setState, useAppState } from "../nebula/store";
import { onMachine } from "../nebula/remote";
import { selectAgent } from "./selectAgent";
import type { OpenMenu } from "./SessionRow";
import { SideThreadRow } from "./SideThreadRow";
import "./lastThreads.css";

const SHOWN = 7;

export function LastThreads({ onOpened, onMenu }: { onOpened: () => void; onMenu: OpenMenu }) {
  const state = useAppState();
  useItemFacts();
  const filter = machineFilterOf(state);
  const last = itemsHolding(state, recentThreads(state).filter((a) => onMachine(filter, state.machineOf[a.id] ?? null))).slice(0, SHOWN);
  if (!last.length) return null;
  return (
    // A press keeps the box focused, or the list would go before its click.
    <section className="last-threads" aria-label="Threads you had open last" onMouseDown={(e) => e.preventDefault()}>
      <h2 title="↵ opens the first. ⌘[ goes back to it from anywhere.">Last open</h2>
      <div className="found-list">
        {last.map(({ item, found }) => (
          <SideThreadRow
            key={item.key}
            agent={item.lead}
            item={item}
            onOpen={() => {
              setState({ view: "sessions" });
              selectAgent(found[0]);
              onOpened();
            }}
            onMenu={onMenu}
          />
        ))}
      </div>
    </section>
  );
}
