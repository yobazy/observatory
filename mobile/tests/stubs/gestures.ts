// react-native-gesture-handler for the tests: a gesture is its own callbacks,
// which the test calls as a finger would, by the detector it's on.
import { createElement, type ReactNode } from "react";

export interface Pan {
  onBegin?(e: object): void;
  onActivate?(e: object): void;
  onUpdate?(e: object): void;
  onDeactivate?(e: object): void;
  onFinalize?(e: object): void;
}
export const usePanGesture = (c: Pan) => c;
export const useNativeGesture = (c: object) => c;
export const GestureDetector = (p: { gesture: Pan; children?: ReactNode }) => createElement("pan" as string, { gesture: p.gesture } as object, p.children);
export const GestureHandlerRootView = (p: { children?: ReactNode }) => p.children;

/** A finger down at a place, moved `x`, `y` points, step by step. */
export function finger(g: Pan) {
  const at = (x: number, y: number, v = 0) => ({ translationX: x, translationY: y, velocityX: x ? v : 0, velocityY: y ? v : 0, canceled: false });
  let last = at(0, 0);
  return {
    down: () => g.onBegin?.(last),
    move(x: number, y: number) {
      if (!last.translationX && !last.translationY) g.onActivate?.(at(0, 0));
      g.onUpdate?.((last = at(x, y)));
    },
    /** `v`: points per second. */
    up(v = 0, canceled = false) {
      const e = { ...at(last.translationX, last.translationY, v), canceled };
      if (last.translationX || last.translationY) g.onDeactivate?.(e);
      g.onFinalize?.(e);
    },
  };
}
