// What a task starts on, picked by hand (S205): the agent, its model and how
// hard it thinks, for this one task only. The pill that opens it says what
// it is now, whether you picked it, said it in the task or neither. The rows
// are the desktop's (startModel.ts).
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { KIND_LABEL } from "@shared/nebula/harnesses";
import type { ModelOption } from "@shared/nebula/modelCatalog";
import { pickModel, startMenu, THIS_THREAD } from "@shared/nebula/startModel";
import { listedRows } from "@shared/nebula/stripMenus";
import type { AgentKind } from "@shared/nebula/types";
import { onWords, type Hand, type StartOn } from "@shared/nebula/startOn";
import { haptic } from "@/lib/haptics";
import { layoutNext } from "@/lib/motion";
import { C, LH, R, SECTION, SLOP, T, TAP } from "@/theme";
import { Option, PickGroup } from "./PickRow";
import { Press } from "./Motion";
import { Segments } from "./SettingRows";
import { Sheet, SheetScroll } from "./Sheet";
import { Button } from "./Button";
import { Chevron } from "./icons/Chevron";

export function StartOnPill({ on, models, onPress }: { on: StartOn; models: readonly ModelOption[]; onPress(): void }) {
  const words = onWords(on, models);
  return (
    <Press onPress={() => (haptic.tap(), onPress())} hitSlop={6} accessibilityRole="button" accessibilityLabel={`Starts on ${words}. Change the model or effort`} style={styles.pill}>
      <Text style={styles.pillText} numberOfLines={1}>
        {words}
      </Text>
      <View style={styles.down}>
        <Chevron size={10} color={C.muted} />
      </View>
    </Press>
  );
}

interface Props {
  open: boolean;
  onClose(): void;
  on: StartOn;
  models(kind: AgentKind): readonly ModelOption[];
  /** The agents to pick from; absent where they have a row of their own (New task). */
  kinds?: readonly AgentKind[] | null;
  hand: Hand;
  onHand(hand: Hand): void;
}

export function StartOnSheet({ open, onClose, ...rest }: Props) {
  return (
    <Sheet open={open} title="Start on" lift={false} onClose={onClose}>
      <StartOnOptions {...rest} onClose={onClose} />
    </Sheet>
  );
}

export function StartOnOptions({ on, models, kinds, hand, onHand, onClose }: Omit<Props, "open">) {
  const [older, setOlder] = useState(false);
  const { kind, launch } = on;
  const offered = kind ? models(kind) : [];
  const menu = kind && startMenu(kind, launch, offered);
  const rows = listedRows(menu ? menu.models : [], "", older);
  const mine = hand.model?.kind === kind ? hand.model : undefined;
  const pick = (id: string) => {
    const m = offered.find((x) => x.id === id);
    if (kind && m) onHand({ ...hand, model: { kind, ...pickModel(m, launch, mine ?? {}) } });
  };
  return (
    <View style={styles.body}>
      <SheetScroll style={{ flexShrink: 1 }} contentContainerStyle={styles.in} alwaysBounceVertical={false}>
        {kinds && kinds.length > 1 ? (
          <Segments label="Agent" choices={kinds.map((k) => ({ id: k, label: KIND_LABEL[k] }))} current={kind} onPick={(k) => (layoutNext(), setOlder(false), onHand({ kind: k as AgentKind }))} />
        ) : null}
        {rows.rows.length ? (
          <View style={styles.part}>
            <Text style={styles.head}>Model</Text>
            <PickGroup>
              {[...rows.rows, ...rows.older].map((r) => (
                <Option key={r.id} label={r.label} detail={r.line || undefined} on={r.current} onPress={() => pick(r.id)} />
              ))}
            </PickGroup>
            {rows.more && !older ? (
              <Pressable onPress={() => (haptic.tap(), layoutNext(), setOlder(true))} hitSlop={SLOP} accessibilityRole="button" style={({ pressed }) => pressed && { opacity: 0.5 }}>
                <Text style={styles.link}>Older models</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
        {menu && menu.efforts.length ? (
          <View style={styles.part}>
            <Text style={styles.head}>Effort</Text>
            <Segments label="Effort" choices={menu.efforts.map((e) => ({ id: e.id, label: e.label }))} current={launch.effort} onPick={(e) => kind && onHand({ ...hand, model: { ...mine, kind, effort: e } })} />
            <Text style={styles.note}>{menu.efforts.find((e) => e.current)?.line || "On the agent's own default."}</Text>
          </View>
        ) : null}
        <Text style={styles.note}>{menu ? (menu.noEffort ? `${menu.noEffort} ${THIS_THREAD}` : THIS_THREAD) : kind ? `${KIND_LABEL[kind]} picks its own model.` : "Its machine hasn't said which agents it has yet."}</Text>
      </SheetScroll>
      <View style={styles.acts}>
        {hand.kind || mine ? <Button kind="plain" label="Reset" onPress={() => onHand({})} style={{ flex: 1 }} /> : null}
        <Button label="Done" onPress={onClose} style={{ flex: 1 }} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: { flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 1, minHeight: 36, paddingHorizontal: 12, borderRadius: R.pill, backgroundColor: C.raised },
  pillText: { color: C.text, fontSize: T.small, lineHeight: LH.small, fontWeight: "600", flexShrink: 1 },
  down: { transform: [{ rotate: "90deg" }] },
  body: { flexShrink: 1 },
  in: { gap: 18, paddingBottom: 14 },
  part: { gap: 8 },
  head: { ...SECTION, paddingHorizontal: 4 },
  note: { color: C.muted, fontSize: T.note, lineHeight: LH.note, paddingHorizontal: 4 },
  link: { color: C.link, fontSize: T.label, paddingHorizontal: 4, minHeight: TAP - 20 },
  acts: { flexDirection: "row", gap: 10, paddingVertical: 6 },
});
