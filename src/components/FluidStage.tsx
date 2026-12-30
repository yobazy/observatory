// The workspace a conversation opens inside. It sits over the thread's cards,
// which are made again for each thread, so going to another thread changes the
// conversation and leaves the work beside it mounted: a page keeps its scroll,
// a film its place. The open conversation feeds it what it has read.
import { createContext, useContext, useEffect, useLayoutEffect, useState, type ComponentProps, type CSSProperties, type ReactNode } from "react";
import { useAppState } from "../nebula/store";
import { scopeOf } from "../nebula/fluidIdeas";
import { workspaceFor } from "../nebula/workspaceStore";
import type { Agent } from "../nebula/types";
import type { Entry } from "../nebula/transcript";
import type { Plans } from "../nebula/readerTodos";
import type { ChangedFile } from "../nebula/readerFiles";
import { FluidDesk } from "./FluidDesk";
import { FluidPins } from "./FluidPins";
import { useLook } from "./fluidDesign";
import type { Where } from "./reader/Md";

export interface Feed {
  agent: Agent;
  root: string;
  entries: Entry[];
  plans: Plans;
  changes: Map<number, ChangedFile[]>;
  draft: string;
  where: ComponentProps<typeof Where.Provider>["value"];
}

const Give = createContext<(feed: Feed) => void>(() => {});

/** The open conversation's side: what it has read and what's in its box.
 *  Before paint, so the work never shows a thread you've left. */
export function useFeed(on: boolean | undefined, feed: Feed) {
  const give = useContext(Give);
  const { agent, root, entries, plans, changes, draft, where } = feed;
  useLayoutEffect(() => {
    if (on) give(feed);
  }, [on, give, agent, root, entries, plans, changes, draft, where]);
}

export function FluidStage({ on, children }: { on: boolean; children: ReactNode }) {
  const state = useAppState();
  const look = useLook();
  const [feed, give] = useState<Feed | null>(null);
  // The terminal or a split has the pane: come back to a fresh read.
  useEffect(() => {
    if (!on) give(null);
  }, [on]);
  const open = on ? feed : null;
  const uid = open && open.agent.id + ":" + open.agent.session_id;
  return (
    <FluidPins enabled={on}>
      <Give.Provider value={give}>
        <div className="fluid-stage" data-studio={open ? look.side : undefined} style={open ? ({ "--fs-work": look.work + "%" } as CSSProperties) : undefined}>
          {open && <FluidDesk key={scopeOf(uid!, workspaceFor(state, open.agent)?.id)} {...open} />}
          <div className="fs-chat">{children}</div>
        </div>
      </Give.Provider>
    </FluidPins>
  );
}
