// A project's hue for its chats' bubbles (S105), as its icon takes it
// (ProjectMark): the colour picked for it on any machine it's on, else its
// name's hue. Null when there's no project (the assistant's chat, the top
// lead's), or it isn't known yet.
import { useMemo } from "react";
import { hueIn } from "@/lib/bubbles";
import { useApp } from "./store";
import { useProjectGroups } from "./fleet";

export function useProjectHue(hostId: string, projectId: string | null | undefined): number | null {
  const groups = useProjectGroups();
  const live = useApp((s) => s.live);
  return useMemo(() => hueIn(groups, live, hostId, projectId), [groups, live, hostId, projectId]);
}
