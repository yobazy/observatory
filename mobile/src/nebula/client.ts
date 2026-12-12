// How the phone reaches a machine's daemon: a WebSocket with the pairing's
// token (React Native's takes headers, a browser's doesn't), and, per
// machine, `conn(hostId)` (conns.ts, hostClient.ts).
import { Platform } from "react-native";
import type { WsFactory } from "@/api/socket";

export { errText } from "./hostClient";
export { conn, refreshHost, retryNow, whenReady } from "./conns";

export const openWs: WsFactory = (url, headers) =>
  // React Native's WebSocket takes headers as a third argument; a browser's
  // takes none (the dev-only same-origin host has none to send).
  Platform.OS === "web"
    ? (new WebSocket(url) as never)
    : (new (WebSocket as unknown as new (u: string, p: string[] | null, o: { headers: Record<string, string> }) => WebSocket)(url, null, {
        headers,
      }) as never);
