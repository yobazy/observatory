// An old thread link, `observatory://thread/<id>` (S48, from before threads
// were per machine; Copy link now adds `?machine=<name>`): the machine named,
// else the one machine with a thread of that id, then that thread. When no
// paired machine has it (or two do and the link doesn't say), Home, with a
// toast.
import { useEffect } from "react";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useApp } from "@/nebula/store";
import { machineWith } from "@/push/route";
import { threadHref } from "@/nebula/routes";
import { toast } from "@/nebula/toast";
import { Empty } from "@/components/Empty";

/** How long to wait for the machines' worlds before giving up. */
const WAIT_MS = 15_000;

export default function OldThreadLink() {
  const { id, machine } = useLocalSearchParams<{ id: string; machine?: string }>();
  const hosts = useApp((s) => s.hosts);
  const live = useApp((s) => s.live);
  const booted = useApp((s) => s.booted);
  const to = booted ? machineWith(hosts, live, id, machine ?? null) : "wait";

  useEffect(() => {
    if (to === "wait") return;
    if (to) router.replace(threadHref(to.id, id));
    else {
      toast(machine ? `That thread isn't on ${machine}` : "That thread isn't on a paired machine");
      router.replace("/");
    }
  }, [to, id, machine]);

  useEffect(() => {
    const t = setTimeout(() => {
      toast("Couldn't find that thread: a machine didn't answer");
      router.replace("/");
    }, WAIT_MS);
    return () => clearTimeout(t);
  }, []);

  return (
    <>
      <Stack.Screen options={{ title: "" }} />
      <Empty title="Finding the thread…" body="Looking for it on your machines." />
    </>
  );
}
