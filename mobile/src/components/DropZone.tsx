// A thread as a drop target (iOS): photos and videos dragged onto it from
// Photos or Files go up and into its reply, as dropping a file on the Mac
// app's Read view does. While one is held over it, the thread says "Drop to
// attach". A build from before the native module (modules/observatory-media)
// has no drop; the thread is simply itself.
import { useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { NativeDropView } from "@/lib/nativeMedia";
import { uploadName } from "@/lib/media";
import { toast } from "@/nebula/toast";
import { addPicked } from "./Attach";
import { DropHint } from "./DropHint";

export function DropZone({ hostId, agentId, children, off }: { hostId: string; agentId: string; children: ReactNode; off?: boolean }) {
  const [over, setOver] = useState(false);
  if (!NativeDropView || off) return <View style={styles.fill}>{children}</View>;
  return (
    <NativeDropView
      style={styles.fill}
      onDropOver={(e) => setOver(e.nativeEvent.over)}
      onDropFiles={(e) => {
        setOver(false);
        const { files, skipped } = e.nativeEvent;
        addPicked(
          hostId,
          agentId,
          files.map((f, i) => ({ uri: f.uri, name: uploadName({ uri: f.uri, fileName: f.name, kind: f.kind }, i + 1), kind: f.kind, size: f.size || null })),
        );
        if (skipped) toast(skipped === 1 ? "One of them couldn't be read, so it wasn't added" : `${skipped} couldn't be read, so they weren't added`);
      }}
    >
      {children}
      {over ? <DropHint /> : null}
    </NativeDropView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
