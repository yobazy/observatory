// A reply's next steps, as buttons (S186 on the phone). The reply only names
// them; what each does comes from the app (blockDo.ts, shared), and one that
// may not be done is its words and why. A file from the thread's checkout
// opens, a task fills in New task, a project fills in Add a project, and
// nothing starts until you press Start there. Merging stays with the Mac: here
// the thread's own pull request opens on GitHub.
import { useEffect } from "react";
import { Linking, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { inside, ownPull, type Act } from "@shared/nebula/blockDo";
import { askPr, usePrOf } from "@/nebula/items";
import { previewHref } from "@/nebula/routes";
import { useApp } from "@/nebula/store";
import { toast } from "@/nebula/toast";
import { useNamedFiles } from "@/nebula/useThreadFiles";
import { haptic } from "@/lib/haptics";
import { C, LH, R, T, TAP } from "@/theme";
import { Press } from "../Motion";
import { useBlockHome } from "./context";
import { Frame } from "./Words";

export function DoBlock({ acts }: { acts: Act[] }) {
  const { hostId, agentId, latest } = useBlockHome();
  const wt = useApp((s) => {
    const world = s.live[hostId]?.world;
    return world?.worktrees[world.agents[agentId]?.worktree_id ?? ""];
  });
  const step = (a: Act) => {
    switch (a.act) {
      case "preview":
        return <Preview path={a.path} root={wt?.path ?? ""} />;
      case "task":
        return (
          <Step
            said={a.text}
            press={latest ? "New task…" : null}
            hint="Opens New task with these words, for you to read and start"
            run={() => router.push({ pathname: "/new", params: { task: a.text, host: hostId, ...(wt ? { project: wt.project_id } : {}) } })}
          />
        );
      case "project":
        return (
          <Step
            said={a.url ?? a.name}
            press={latest ? (a.url ? "Clone project…" : "New project…") : null}
            hint="Opens Add a project with this filled in, for you to check first"
            run={() => router.push({ pathname: "/add", params: { host: hostId, ...(a.url ? { clone: a.url } : { name: a.name }) } })}
          />
        );
      case "merge":
        return <Pull number={a.number} worktree={wt} />;
    }
  };
  return (
    <Frame title="" label="Next steps">
      {acts.map((a, i) => (
        <View key={JSON.stringify(a)} style={i > 0 && styles.next}>
          {step(a)}
        </View>
      ))}
    </Frame>
  );
}

/** One step: what it's about, whole, and its button, or why there's none. */
function Step({ said, press, hint, run, why }: { said: string; press: string | null; hint?: string; run?: () => void; why?: string }) {
  return (
    <View style={styles.step}>
      <Text style={styles.said}>{said}</Text>
      {press ? (
        <Press
          onPress={() => {
            haptic.tap();
            run?.();
          }}
          style={styles.btn}
          accessibilityRole="button"
          accessibilityLabel={`${press.replace("…", "")}: ${said}`}
          accessibilityHint={hint}
        >
          <Text style={styles.btnText}>{press}</Text>
        </Press>
      ) : why ? (
        <Text style={styles.why}>{why}</Text>
      ) : null}
    </View>
  );
}

function Preview({ path, root }: { path: string; root: string }) {
  const { hostId, agentId } = useBlockHome();
  const file = useNamedFiles(hostId, agentId, [path])[path];
  // A link in the checkout can lead out of it.
  const real = file && inside(file, root) ? file : null;
  return (
    <Step
      said={path}
      press={real ? "Open" : null}
      run={() => real && router.push(previewHref(hostId, real, agentId))}
      why={file === undefined ? undefined : "Not a file in this thread's checkout"}
    />
  );
}

function Pull({ number, worktree }: { number: number; worktree: { id: string; path: string; branch: string; is_main: boolean } | undefined }) {
  const { hostId } = useBlockHome();
  const pr = usePrOf(hostId, worktree?.id);
  const [id, path] = [worktree?.id, worktree?.path];
  // Read again when what's known isn't this one: it may have been opened since.
  const known = pr?.number === number;
  useEffect(() => {
    if (!known && id && path) void askPr(hostId, { id, path });
  }, [known, hostId, id, path]);
  const url = ownPull(number, worktree, pr);
  return (
    <Step
      said={`Pull request #${number}${url && pr?.state === "merged" ? " · merged" : ""}`}
      press={url ? "Open on GitHub" : null}
      run={() => void Linking.openURL(url!).catch(() => toast("Couldn't open GitHub"))}
      why={pr === undefined && worktree ? undefined : `#${number} isn't this thread's own pull request`}
    />
  );
}

const styles = StyleSheet.create({
  // A line between two steps: each button belongs to the words over it.
  next: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line, paddingTop: 12, marginTop: 2 },
  step: { gap: 8 },
  said: { color: C.text, fontSize: T.label, lineHeight: LH.label },
  btn: { alignSelf: "flex-start", minHeight: TAP, justifyContent: "center", paddingHorizontal: 16, borderRadius: R.pill, backgroundColor: C.raised, borderWidth: 1, borderColor: C.line },
  btnText: { color: C.accent, fontSize: T.label, fontWeight: "700" },
  why: { color: C.muted, fontSize: T.small, lineHeight: LH.small },
});
