// A machine's folders, one level at a time, as the desktop's folder browser
// (src/web/folderPicker.ts): places to jump to (Home, Programming, where new
// projects go), the folder you're in as crumbs to tap back up (~ ›
// Programming › observatory), then its folders with git checkouts and
// projects marked. Rows that stand in while it lists; when it can't, why and
// Retry. The button under it is the caller's, named for the folder.
import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View, type ScrollViewInstance } from "react-native";
import { conn, errText } from "@/nebula/client";
import { projectAt, type Listing } from "@/nebula/addProject";
import { useLive } from "@/nebula/store";
import { checkoutSet, childPath, crumbs, parentPath, quickPlaces } from "@shared/nebula/folderBrowse";
import { Glyph } from "./icons";
import { haptic } from "@/lib/haptics";
import { C, R, SLOP, T } from "@/theme";
import { EDGE } from "@/lib/edge";

export function FolderBrowser({
  hostId,
  machine,
  home,
  start,
  projectsFolder,
  onListing,
}: {
  hostId: string;
  /** The machine's name, for when it can't list. */
  machine: string;
  home: Listing;
  start: string;
  projectsFolder?: string;
  onListing(l: Listing | null): void;
}) {
  const world = useLive(hostId).world;
  const [listing, setListing] = useState<Listing | null>(null);
  const [want, setWant] = useState(start);
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState("");
  const seq = useRef(0);
  const crumbBar = useRef<ScrollViewInstance>(null);

  /** Open `path`. `fallback`: when it can't be listed, its nearest parent
   *  that can, else home (where it starts). */
  const go = useCallback(
    async (path: string, fallback = false) => {
      const n = ++seq.current;
      setWant(path);
      setError("");
      // Rows stand in only once it's taken a moment.
      const t = setTimeout(() => n === seq.current && setWaiting(true), 150);
      try {
        const l = await conn(hostId).invoke<Listing>("list_folders", { path });
        if (n !== seq.current) return;
        setListing(l);
        onListing(l);
      } catch (e) {
        if (n !== seq.current) return;
        if (fallback) {
          clearTimeout(t);
          const up = parentPath(path);
          return void go(up ?? home.path, up !== null);
        }
        setListing(null);
        onListing(null);
        setError(errText(e));
      } finally {
        clearTimeout(t);
        if (n === seq.current) setWaiting(false);
      }
    },
    [hostId, home.path, onListing],
  );

  useEffect(() => {
    void go(start, true);
    // A listing that lands after it's gone (another machine, another mode) is dropped.
    return () => {
      seq.current++;
    };
    // Only where it starts; after that the taps move it.
  }, [start]);

  const tap = (path: string) => {
    haptic.tap();
    void go(path);
  };
  const places = quickPlaces(home, projectsFolder);
  const git = checkoutSet(listing);
  const at = listing?.path ?? want;
  const trail = crumbs(at, home.path);
  const here = listing ? projectAt(world, listing.path, true) : undefined;
  const tilde = (p: string) => (p === home.path || p.startsWith(`${home.path}/`) ? `~${p.slice(home.path.length)}` : p);

  return (
    <View style={{ gap: 12 }}>
      {places.length > 1 ? <View style={styles.places}>
        {places.map((q) => {
          const on = at === q.path;
          return (
            <Pressable key={q.path} onPress={() => tap(q.path)} hitSlop={SLOP} style={({ pressed }) => [styles.place, on && styles.placeOn, pressed && { opacity: 0.6 }]} accessibilityRole="button" accessibilityState={{ selected: on }}>
              <Text style={[styles.placeText, on && { color: C.accent, fontWeight: "600" }]}>{q.label}</Text>
            </Pressable>
          );
        })}
      </View> : null}

      <ScrollView ref={crumbBar} horizontal showsHorizontalScrollIndicator={false} onContentSizeChange={() => crumbBar.current?.scrollToEnd({ animated: false })} contentContainerStyle={styles.crumbs} accessibilityLabel="Folder">
        {trail.map((c, i) => {
          const last = i === trail.length - 1;
          return (
            <View key={c.path} style={styles.crumbSlot}>
              {i > 0 && <Glyph id="right" color={C.faint} size={10} />}
              <Pressable
                onPress={() => !last && tap(c.path)}
                hitSlop={SLOP}
                accessibilityRole="button"
                accessibilityLabel={c.label === "~" ? "Home" : c.label === "/" ? "Root folder" : c.label}
                accessibilityState={{ selected: last }}
                style={({ pressed }) => [styles.crumb, pressed && !last && { backgroundColor: C.press }]}
              >
                <Text style={[styles.crumbText, last && styles.crumbHere]} numberOfLines={1}>
                  {c.label}
                </Text>
              </Pressable>
            </View>
          );
        })}
        {listing && <Mark git={listing.repo} project={!!here} />}
      </ScrollView>

      {error ? (
        <View style={styles.error} accessibilityRole="alert">
          <Text style={styles.errorTitle}>
            Couldn't list {tilde(want)} on {machine}.
          </Text>
          <Text style={styles.errorWhy}>{error}</Text>
          <View style={styles.errorActs}>
            <Small label="Retry" primary onPress={() => tap(want)} />
            {want !== home.path && <Small label="Home" onPress={() => tap(home.path)} />}
          </View>
        </View>
      ) : waiting || !listing ? (
        <View style={styles.group} accessible accessibilityLabel="Listing folders" accessibilityState={{ busy: true }}>
          {[62, 40, 54, 70, 46].map((w, i) => (
            <View key={i} style={[styles.row, i > 0 && styles.rowLine]}>
              <View style={styles.skelIcon} />
              <View style={[styles.skel, { width: `${w}%` }]} />
            </View>
          ))}
        </View>
      ) : (
        <View style={styles.group}>
          {listing.folders.map((f, i) => {
            const to = childPath(listing.path, f);
            return <Row key={f} label={f} git={git.has(f)} project={!!projectAt(world, to, true)} onPress={() => tap(to)} first={i === 0} />;
          })}
          {!listing.folders.length && <Text style={styles.none}>No folders in here.</Text>}
        </View>
      )}
    </View>
  );
}

/** "git" or "project", beside a folder. */
function Mark({ git, project }: { git: boolean; project: boolean }) {
  if (!git && !project) return null;
  const color = project ? C.accent : C.done;
  return <Text style={[styles.mark, { color, borderColor: color }]}>{project ? "project" : "git"}</Text>;
}

function Small({ label, primary, onPress }: { label: string; primary?: boolean; onPress(): void }) {
  return (
    <Pressable onPress={onPress} hitSlop={SLOP} accessibilityRole="button" style={({ pressed }) => [styles.small, primary && { backgroundColor: C.accent }, pressed && { opacity: 0.7 }]}>
      <Text style={[styles.smallText, primary && { color: C.accentInk }]}>{label}</Text>
    </Pressable>
  );
}

function Row({ label, git, project, first, onPress }: { label: string; git: boolean; project: boolean; first: boolean; onPress(): void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={project ? `${label}, a project` : git ? `${label}, a git repository` : label}
      style={({ pressed }) => [styles.row, !first && styles.rowLine, pressed && { backgroundColor: C.press }]}
    >
      <Glyph id="folder" color={git || project ? C.muted : C.faint} size={18} />
      <Text style={styles.name} numberOfLines={1}>
        {label}
      </Text>
      <Mark git={git} project={project} />
      <Glyph id="right" color={C.faint} size={13} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  places: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  place: { borderRadius: R.pill, borderWidth: 1, borderColor: C.raised, backgroundColor: C.raised, paddingHorizontal: 12, paddingVertical: 6 },
  placeOn: { borderColor: C.accent },
  placeText: { color: C.text, fontSize: T.small },
  crumbs: { alignItems: "center", gap: 2, paddingRight: 8 },
  crumbSlot: { flexDirection: "row", alignItems: "center", gap: 2 },
  crumb: { borderRadius: 8, paddingHorizontal: 6, paddingVertical: 4 },
  crumbText: { color: C.muted, fontSize: T.body },
  crumbHere: { color: C.text, fontWeight: "700" },
  mark: { flexShrink: 0, fontSize: T.caption, fontWeight: "700", borderWidth: 1, borderRadius: 6, paddingHorizontal: 5, overflow: "hidden", marginLeft: 4 },
  group: { ...EDGE, backgroundColor: C.panel, borderRadius: R.card, overflow: "hidden" },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 14, minHeight: 48 },
  rowLine: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  name: { color: C.text, fontSize: T.body, flex: 1 },
  skelIcon: { width: 18, height: 14, borderRadius: 3, backgroundColor: C.raised },
  skel: { height: 12, borderRadius: 4, backgroundColor: C.raised },
  none: { color: C.faint, fontSize: T.small, padding: 14 },
  error: { ...EDGE, backgroundColor: C.panel, borderRadius: R.card, padding: 16, gap: 6 },
  errorTitle: { color: C.text, fontSize: T.body, fontWeight: "600" },
  errorWhy: { color: C.faint, fontSize: T.small, lineHeight: 19 },
  errorActs: { flexDirection: "row", gap: 8, marginTop: 6 },
  small: { borderRadius: R.pill, backgroundColor: C.raised, paddingHorizontal: 16, paddingVertical: 8 },
  smallText: { color: C.text, fontSize: T.label, fontWeight: "600" },
});
