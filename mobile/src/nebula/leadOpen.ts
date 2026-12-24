// What each machine's leads have open for you, read from their
// transcripts as the desktop reads them: a project's lead has a desk
// (leadDesk.ts), the top lead a chat (topTalk.ts). Once per change
// of a lead's status, while the app is in front.
import { useEffect, useMemo, useState } from "react";
import { AppState } from "react-native";
import { leadAsksOf, type LeadAsks } from "@shared/nebula/assistant";
import { openQuestions, readDesk } from "@shared/nebula/leadDesk";
import { chatAsks, openCount, questionsIn, replyIn } from "@shared/nebula/topTalk";
import { conn } from "./client";
import type { HostMachine } from "./fleet";
import { useLeadsAcross } from "./useLeads";

/** All a server keeps of a thread: a question can be days old. */
const ALL = { last: 600, talk: true };

type Open = { since: number; asks: string };
type Entries = NonNullable<Awaited<ReturnType<ReturnType<typeof conn>["readTranscript"]>>>["entries"];
const NONE: ReadonlySet<number> = new Set();

function openIn(entries: Entries, top: boolean): Open | null {
  if (top) {
    const said = replyIn(entries);
    return chatAsks(said && { ...said, open: openCount(entries, NONE), questions: questionsIn(entries, NONE) });
  }
  const open = openQuestions(readDesk(entries));
  return open.length ? { since: Math.min(...open.map((q) => q.askedAt)) * 1000, asks: leadAsksOf(open) } : null;
}

/** Each lead's open questions on the machines reached; null until every one
 *  of them has been looked at. One that couldn't be read has none. */
export function useLeadsOpen(machines: readonly HostMachine[]): LeadAsks[] | null {
  const leads = useLeadsAcross();
  const [read, setRead] = useState<Record<string, { stamp: string; open: Open | null }>>({});
  const rows = useMemo(
    () =>
      machines
        .filter((m) => m.online && m.world.loaded)
        .flatMap((m) =>
          (leads[m.hostId] ?? []).flatMap((l) => {
            const agent = m.world.agents[l.agentId];
            const projectId = agent && m.world.worktrees[agent.worktree_id]?.project_id;
            return projectId ? [{ hostId: m.hostId, projectId, top: l.projectId === null, agent, id: `${m.hostId}/${agent.id}`, stamp: `${agent.session_id}:${agent.status_changed_at}` }] : [];
          }),
        ),
    [machines, leads],
  );
  const want = rows.map((r) => `${r.id}:${r.stamp}`).join(",");
  useEffect(() => {
    if (AppState.currentState !== "active") return;
    let live = true;
    void (async () => {
      for (const r of rows) {
        if (read[r.id]?.stamp === r.stamp) continue;
        const t = await conn(r.hostId).readTranscript(r.agent, null, ALL).catch(() => null);
        if (!live) return;
        const open = openIn(t?.entries ?? [], r.top);
        setRead((was) => ({ ...was, [r.id]: { stamp: r.stamp, open } }));
      }
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [want]);
  return useMemo(() => {
    if (rows.some((r) => !read[r.id])) return null;
    return rows.flatMap(({ id, hostId, projectId, top, agent }) => {
      const { open } = read[id];
      const prompt = agent.status === "needs_feedback";
      if (!open && !prompt) return [];
      return [{ hostId, projectId, top, since: prompt ? agent.status_changed_at : open!.since, asks: open?.asks ?? "" }];
    });
  }, [rows, read]);
}
