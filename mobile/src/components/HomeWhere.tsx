// Where the words in Home's box go (S172), picked by hand from a sheet: a
// project, the assistant, or a chat in no project; and for a project the
// machine and the checkout it starts in. Nothing picked, the words say.
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { byName } from "@shared/nebula/byName";
import type { Location, ProjectGroup } from "@/nebula/projectGroups";
import { Button } from "./Button";
import { Option, PickGroup, PickRow } from "./PickRow";
import { ProjectMark } from "./ProjectMark";
import { Sheet, SheetScroll } from "./Sheet";

export const marks = (g: ProjectGroup) => g.locations.map((l) => ({ hostId: l.hostId, path: l.path }));

type Row = "machine" | "where";
interface Props {
  open: boolean;
  onClose(): void;
  projects: readonly ProjectGroup[];
  /** Where it goes now, by hand or by its words. */
  group: ProjectGroup | undefined;
  place: Location | undefined;
  fresh: boolean;
  /** Picked by hand; null when the words say. */
  picked: "project" | "assistant" | "chat" | null;
  assistant: boolean;
  /** A machine is there to start a chat on. */
  chat: boolean;
  onPick(to: { project: string } | "assistant" | "chat" | null): void;
  onMachine(hostId: string): void;
  onFresh(fresh: boolean): void;
}

export function HomeWhere({ open, onClose, ...rest }: Props) {
  return (
    <Sheet open={open} title="Where it goes" lift={false} onClose={onClose}>
      <Body {...rest} onClose={onClose} />
    </Sheet>
  );
}

function Body({ projects, group, place, fresh, picked, assistant, chat, onPick, onMachine, onFresh, onClose }: Omit<Props, "open">) {
  const [row, setRow] = useState<Row | null>(null);
  const toggle = (r: Row) => setRow((o) => (o === r ? null : r));
  const go = (to: Parameters<Props["onPick"]>[0]) => (onPick(to), onClose());
  return (
    <View style={{ flexShrink: 1 }}>
      <SheetScroll style={{ flexShrink: 1 }} contentContainerStyle={styles.in} alwaysBounceVertical={false}>
        {group && place ? (
          <PickGroup>
            <PickRow first label="In" value={group.name} icon={<ProjectMark name={group.name} places={marks(group)} size={22} />} open={false} />
            {group.locations.length > 1 ? (
              <PickRow label="Run on" value={place.hostName} open={row === "machine"} onPress={() => toggle("machine")}>
                {group.locations.map((l) => (
                  <Option key={l.hostId} label={l.hostName} detail={l.online ? l.path : "Not reached now"} disabled={!l.online} on={l.hostId === place.hostId} onPress={() => (onMachine(l.hostId), setRow(null))} />
                ))}
              </PickRow>
            ) : null}
            <PickRow label="Where" value={fresh ? "New worktree" : "Main checkout"} open={row === "where"} onPress={() => toggle("where")}>
              <Option label="New worktree" detail="A copy on a branch of its own" on={fresh} onPress={() => (onFresh(true), setRow(null))} />
              <Option label="Main checkout" detail="The project as it is there now" on={!fresh} onPress={() => (onFresh(false), setRow(null))} />
            </PickRow>
          </PickGroup>
        ) : null}
        <PickGroup>
          <Option label="Go by what I say" detail="It finds the project from your words" on={!picked} onPress={() => go(null)} />
          {assistant ? <Option label="The assistant" detail="Ask it, or hand it something to look after" on={picked === "assistant"} onPress={() => go("assistant")} /> : null}
          {chat ? <Option label="A chat" detail="Think out loud, in no project" on={picked === "chat"} onPress={() => go("chat")} /> : null}
        </PickGroup>
        {projects.length ? (
          <PickGroup>
            {byName([...projects]).map((g) => (
              <Option
                key={g.key}
                label={g.name}
                icon={<ProjectMark name={g.name} places={marks(g)} size={24} />}
                detail={g.locations.map((l) => l.hostName).join(" · ")}
                on={g.key === group?.key}
                onPress={() => go({ project: g.key })}
              />
            ))}
          </PickGroup>
        ) : null}
      </SheetScroll>
      <Button label="Done" onPress={onClose} style={{ marginVertical: 6 }} />
    </View>
  );
}

const styles = StyleSheet.create({ in: { gap: 12, paddingBottom: 12 } });
