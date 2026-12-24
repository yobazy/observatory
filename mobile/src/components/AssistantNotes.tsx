// While the app is open, whichever tab is showing, the phone tells the
// assistant's machine what the other machines have, for its context file.
// Draws nothing; the tabs' layout mounts it.
import { useEffect, useMemo, useState } from "react";
import { tasksAcross } from "@shared/nebula/taskStates";
import { useAssistant, useHomeKnown, useNoteMachines } from "@/nebula/assistant";
import { useDecisions } from "@/nebula/decisions";
import { useMachines } from "@/nebula/fleet";
import { useFoldTasks } from "@/nebula/items";
import { useLeadsOpen } from "@/nebula/leadOpen";
import { leadKeys, useLeadsAcross } from "@/nebula/useLeads";

/** How often the other machines' summary is worked out again. */
const SUMMARY_MS = 60_000;

export function AssistantNotes() {
  const { at, home, statuses } = useAssistant();
  const machines = useMachines();
  const leads = useLeadsAcross();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), SUMMARY_MS);
    return () => clearInterval(t);
  }, []);
  const { list, ready } = useDecisions();
  const each = useMemo(() => tasksAcross({ machines: machines.filter((m) => m.world.loaded), decisions: list.map((d) => d.key), hide: leadKeys(leads), now }), [machines, list, leads, now]);
  const asking = useLeadsOpen(machines);
  const tasks = useFoldTasks(each, machines);
  useNoteMachines(home?.hostId ?? at?.hostId ?? null, tasks, ready ? list : null, asking, now);
  useHomeKnown(home, statuses);
  return null;
}
