// The app's own native module for what iOS says and gives
// (modules/observatory-phone). Missing in a build from before it (an update
// over the air can't add it): then System is dark, a send has the few
// seconds iOS happens to give, and the screen dims as ever.
// Read off `globalThis.expo`, as requireOptionalNativeModule does: theme.ts
// asks at launch, and the tests, under Node, have no expo to import.

interface PhoneModule {
  systemStyle(): "light" | "dark";
  beginFinishing(): Promise<number>;
  endFinishing(id: number): Promise<void>;
  keepAwake(on: boolean): Promise<void>;
}

const mod = (globalThis as unknown as { expo?: { modules?: { ObservatoryPhone?: PhoneModule } } }).expo?.modules?.ObservatoryPhone ?? null;

/** Whether this build can say what iOS is set to. */
export const followsSystem = !!mod;

/** iOS's own light or dark, whatever the app shows; null in an older build. */
export function systemStyle(): "light" | "dark" | null {
  try {
    return mod?.systemStyle() ?? null;
  } catch {
    return null;
  }
}

/** Ask iOS for time to finish; what's returned gives it back. */
export function finishing(): () => void {
  const id = mod?.beginFinishing().catch(() => 0);
  return () => void id?.then((n) => (n ? mod?.endFinishing(n) : undefined)).catch(() => {});
}

/** Whether iOS gives time to finish when it's asked. */
export const givesTime = !!mod;

export const keepAwake = (on: boolean) => void mod?.keepAwake(on).catch(() => {});
