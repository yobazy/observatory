// A project's hue for its chats' bubbles (S105), as its icon takes it
// (ProjectMark): the colour picked for it on any machine it's on, else its
// name's hue. Null when there's no project (the assistant's chat, the top
// lead's), or it isn't known yet.
import { hueIn } from "@/lib/bubbles";
import { useApp } from "./store";
import { useProjectGroups } from "./fleet";

export function useProjectHue(hostId: string, projectId: string | null | undefined): number | null {
  const groups = useProjectGroups();
  return useApp((s) => hueIn(groups, s.live, hostId, projectId));
}
