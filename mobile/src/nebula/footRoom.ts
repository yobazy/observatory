// How tall what's at the foot of the screen you're on is (a reply box, a
// question's panel, Home's box), so a toast comes up over it.
import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import type { LayoutChangeEvent } from "react-native";
import { useIsFocused } from "expo-router";

let feet: { id: object; tall: number }[] = [];
const subs = new Set<() => void>();
const tell = () => subs.forEach((f) => f());

function set(id: object, tall: number | null) {
  const was = feet.find((f) => f.id === id);
  if (was?.tall === tall || (!was && tall === null)) return;
  feet = tall === null ? feet.filter((f) => f.id !== id) : was ? feet.map((f) => (f.id === id ? { id, tall } : f)) : [...feet, { id, tall }];
  tell();
}

/** For the foot's own view: told as it's laid out, while its screen is the one shown. */
export function useFoot(): (e: LayoutChangeEvent) => void {
  const shown = useIsFocused();
  const me = useRef({ tall: 0, shown }).current;
  me.shown = shown;
  useEffect(() => {
    if (shown && me.tall) set(me, me.tall);
    else set(me, null);
    return () => set(me, null);
  }, [shown, me]);
  return useCallback(
    (e: LayoutChangeEvent) => {
      me.tall = Math.round(e.nativeEvent.layout.height);
      if (me.shown) set(me, me.tall);
    },
    [me],
  );
}

/** The foot shown now; null for a screen with none. */
export const useFootRoom = (): number | null =>
  useSyncExternalStore(
    (f) => (subs.add(f), () => void subs.delete(f)),
    () => feet[feet.length - 1]?.tall ?? null,
  );
