// New task's From: the project's branches, its default first. Past a few,
// a box to find one by any part of its name, and the first of them until then.
import { useState } from "react";
import { StyleSheet, Text, TextInput, View } from "react-native";
import { C, MONO, R, T, TAP } from "@/theme";
import { Option } from "./PickRow";

/** This many or fewer are all there to see. */
const FEW = 8;
/** What's drawn at most: a repo can have hundreds. */
const DRAWN = 30;

/** The branches whose name has every word of `query`, those starting with it first. */
export function findBranches(branches: readonly string[], query: string): string[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...branches];
  const has = branches.filter((b) => words.every((w) => b.toLowerCase().includes(w)));
  const starts = (b: string) => b.toLowerCase().startsWith(words[0]);
  return [...has.filter(starts), ...has.filter((b) => !starts(b))];
}

export function BranchPick({ main, branches, base, onPick }: { main: string; branches: readonly string[]; base: string | null; onPick(b: string | null): void }) {
  const [query, setQuery] = useState("");
  const others = branches.filter((b) => b !== main);
  const many = others.length > FEW;
  const found = findBranches(others, query);
  // The one picked is always there to see.
  const first = !query && base && found.includes(base) ? [base, ...found.filter((b) => b !== base)] : found;
  const shown = first.slice(0, many && !query.trim() ? FEW : DRAWN);
  const more = first.length - shown.length;
  return (
    <View>
      {many ? (
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder={`Find one of ${others.length} branches`}
          placeholderTextColor={C.faint}
          selectionColor={C.accent}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
          clearButtonMode="while-editing"
          style={styles.find}
          accessibilityLabel="Find a branch"
        />
      ) : null}
      {query.trim() ? null : <Option label={main} detail="The default" on={!base} onPress={() => onPick(null)} />}
      {shown.map((b) => (
        <Option key={b} label={b} on={base === b} onPress={() => onPick(b)} />
      ))}
      {!shown.length && query.trim() ? <Text style={styles.note}>No branch has that in its name.</Text> : more > 0 ? <Text style={styles.note}>{`${more} more: type part of its name`}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  find: { minHeight: TAP, color: C.text, fontSize: T.body, fontFamily: MONO, backgroundColor: C.panel, borderRadius: R.row, paddingHorizontal: 12, marginVertical: 4 },
  note: { color: C.muted, fontSize: T.small, paddingLeft: 36, paddingVertical: 8 },
});
