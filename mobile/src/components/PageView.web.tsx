// The web build's previewed page (S81): a sandboxed iframe, as the desktop's
// preview frame is, with pick.js's messages from it alone. Dev loop and
// screenshots only.
import { createElement, useCallback, useEffect, useRef } from "react";
import { View } from "react-native";
import type { PageProps } from "./PageView";
import { C } from "@/theme";

export type { PageProps, Pin } from "./PageView";

export function PageView({ uri, pins, onPick, media }: PageProps) {
  const frame = useRef<HTMLIFrameElement | null>(null);
  const sendPins = useCallback(() => frame.current?.contentWindow?.postMessage({ observatory: true, type: "pins", pins }, "*"), [pins]);
  useEffect(sendPins, [sendPins]);
  const latest = useRef(onPick);
  latest.current = onPick;
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow || e.data?.observatory !== true) return;
      if (e.data.type === "ready") sendPins();
      else if (e.data.type === "pick") latest.current?.(e.data);
    };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  }, [sendPins]);
  return (
    <View style={{ flex: 1, backgroundColor: C.term }}>
      {createElement("iframe", {
        ref: frame,
        src: uri,
        title: "Preview",
        // A page runs sandboxed; Chromium shows a PDF only outside a sandbox.
        sandbox: media ? undefined : "allow-scripts allow-forms allow-modals allow-popups",
        style: { border: 0, width: "100%", height: "100%", background: "#fff" },
      })}
    </View>
  );
}
