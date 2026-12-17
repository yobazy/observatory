// The web build's drop target: files dragged from the computer or the
// phone's Files onto the thread go up and into its reply (DropZone.tsx).
import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { kindOf, uploadName } from "@/lib/media";
import { toast } from "@/nebula/toast";
import { addPicked } from "./Attach";
import { DropHint } from "./DropHint";

export function DropZone({ hostId, agentId, children, off }: { hostId: string; agentId: string; children: ReactNode; off?: boolean }) {
  const ref = useRef<ComponentRef<typeof View>>(null);
  const [over, setOver] = useState(false);
  useEffect(() => {
    const el = ref.current as unknown as HTMLElement | null;
    if (!el || off) return;
    const files = (e: DragEvent) => [...(e.dataTransfer?.items ?? [])].some((i) => i.kind === "file");
    const enter = (e: DragEvent) => {
      if (!files(e)) return;
      e.preventDefault();
      setOver(true);
    };
    const leave = (e: DragEvent) => {
      if (!el.contains(e.relatedTarget as Node | null)) setOver(false);
    };
    const drop = (e: DragEvent) => {
      if (!files(e)) return;
      e.preventDefault();
      setOver(false);
      const all = [...(e.dataTransfer?.files ?? [])];
      const ok = all.filter((f) => kindOf(f.name, f.type));
      addPicked(
        hostId,
        agentId,
        ok.map((f, i) => {
          const kind = kindOf(f.name, f.type)!;
          return { uri: URL.createObjectURL(f), name: uploadName({ uri: f.name, fileName: f.name, mimeType: f.type, kind }, i + 1), kind, size: f.size };
        }),
      );
      if (ok.length < all.length) toast("Only photos and videos go into a reply this way");
    };
    el.addEventListener("dragenter", enter);
    el.addEventListener("dragover", enter);
    el.addEventListener("dragleave", leave);
    el.addEventListener("drop", drop);
    return () => {
      el.removeEventListener("dragenter", enter);
      el.removeEventListener("dragover", enter);
      el.removeEventListener("dragleave", leave);
      el.removeEventListener("drop", drop);
    };
  }, [hostId, agentId, off]);
  return (
    <View ref={ref} style={styles.fill}>
      {children}
      {over ? <DropHint /> : null}
    </View>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
