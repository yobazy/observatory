// A chat's bubbles and its time dividers (S105), shared by a thread's reader
// and a lead's chat: yours on the right in the project's tint (lib/bubbles),
// a reply on the left on neutral grey, both rounded 20, and "Yesterday
// 10:28 PM" as a small centred line only where time has passed (the
// desktop's chatTime.ts decides where).
import type { ReactNode } from "react";
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { MINE_PLAIN } from "@/lib/bubbles";
import { C, T } from "@/theme";
import { wordsOf } from "@/lib/media";
import type { MediaHostValue } from "./mediaHost";

export const BUBBLE_RADIUS = 20;

/** What you said: right-aligned, at most four fifths of the width. In a
 *  thread (`media`, mediaHost.ts), the pictures and videos it carries show
 *  under it rather than as paths in it. */
export function YouBubble({
  text,
  tint = MINE_PLAIN,
  dim,
  children,
  media,
  attach,
}: {
  text: string;
  tint?: string;
  dim?: boolean;
  children?: ReactNode;
  media?: MediaHostValue | null;
  /** Those it's still sending up (attachments.ts). */
  attach?: readonly string[];
}) {
  const words = media ? wordsOf(text) : text;
  return (
    <View style={styles.youWrap}>
      {words ? (
        <View style={[styles.you, { backgroundColor: tint }, dim ? styles.dim : null]}>
          <Text style={styles.youText} selectable>
            {words}
          </Text>
        </View>
      ) : null}
      {media && (words !== text || attach?.length) ? <media.Media text={text} attach={attach} /> : null}
      {children}
    </View>
  );
}

/** A reply, or the part of one that's said: on the left, on raised grey,
 *  stopping short of the far edge as yours does of the near one. */
export function ReplyBubble({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.reply, style]}>{children}</View>;
}

/** "Yesterday 10:28 PM": a pause in the thread, small and quiet. */
export function TimeDivider({ label }: { label: string }) {
  return (
    <Text style={styles.divider} accessibilityRole="text">
      {label}
    </Text>
  );
}

/** Your bubble's parts, for the one that becomes it as it's sent (SendMorph). */
export const youStyle = () => ({ wrap: styles.youWrap, shape: styles.you, text: styles.youText, dim: styles.dim });

const styles = StyleSheet.create({
  youWrap: { alignSelf: "flex-end", maxWidth: "80%", alignItems: "flex-end", gap: 4 },
  you: { borderRadius: BUBBLE_RADIUS, paddingHorizontal: 16, paddingVertical: 11 },
  youText: { color: C.text, fontSize: T.body, lineHeight: 23 },
  dim: { opacity: 0.7 },
  reply: { alignSelf: "flex-start", maxWidth: "92%", backgroundColor: C.bubble, borderRadius: BUBBLE_RADIUS, paddingHorizontal: 16, paddingVertical: 12, gap: 10 },
  divider: { alignSelf: "center", color: C.faint, fontSize: T.caption, fontWeight: "500", letterSpacing: 0.1, fontVariant: ["tabular-nums"], paddingTop: 6, paddingBottom: 2 },
});
