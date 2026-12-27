// react-native-reanimated for the tests: a shared value is a box, an
// animation lands when the test says so (`anims`), and a style is worked out
// as it's asked for.
import { createElement, useRef, type ReactNode } from "react";

export class Shared<T> {
  constructor(public value: T) {}
  get = () => this.value;
  set = (v: T | ((was: T) => T)) => void (this.value = typeof v === "function" ? (v as (was: T) => T)(this.value) : v);
}
/** Every animation asked for, oldest first: where to, and its end. */
export const anims: { to: number; velocity?: number; end(finished?: boolean): void }[] = [];
const run = (to: number, how?: { velocity?: number }, done?: (finished: boolean) => void) => (anims.push({ to, velocity: how?.velocity, end: (f = true) => done?.(f) }), to);
export const withSpring = run;
export const withTiming = run;
export const cancelAnimation = () => {};
export const useSharedValue = <T>(first: T) => {
  const box = useRef<Shared<T> | null>(null);
  return (box.current ??= new Shared(first));
};
export const useDerivedValue = <T>(f: () => T) => ({ get value() { return f(); } });
export const useAnimatedStyle = <T>(f: () => T) => f();
export const useAnimatedScrollHandler = (f: unknown) => f;
export const interpolate = (x: number, [a, , c]: number[], out: number[]) => (x <= a ? out[0] : x >= (c ?? 0) ? (out.at(-1) as number) : out[0]);
export const interpolateColor = (_: number, __: number[], out: string[]) => out[0];
export const Easing = { in: (f: unknown) => f, out: (f: unknown) => f, quad: 0 };
export const ReduceMotion = { Never: "never", System: "system" };
const tag = (name: string) => (p: Record<string, unknown>) => createElement(name, { onLayout: p.onLayout }, p.children as ReactNode);
export default { View: tag("a-view"), Text: tag("a-text"), ScrollView: tag("a-scroll") };
