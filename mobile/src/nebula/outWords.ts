// What a message on its way says under it (S84), in a few words, with the
// step it's on while it's sending: its machine out of reach, its photos
// going up, its card being
// checked, its thread waking, its keys going in. Free of React Native, so
// the tests read it.
import type { OutItem } from "./outbox";

export function outWords(it: OutItem, machine?: string): string {
  if (it.state === "held") return "Goes when its turn ends";
  if (it.state === "sent") return "Sent";
  if (it.state === "failed") return "Not sent";
  if (it.step === "offline") return `Sending… · waiting for ${machine ?? "its machine"}`;
  if (it.step === "upload") return it.away ? `Uploading · ${machine ?? "its machine"} sends it, you can leave` : "Sending… · uploading";
  if (it.step === "away") return `On ${machine ?? "its machine"} · goes when the thread can take it`;
  if (it.step === "prompt") return "Goes once you've answered it";
  if (it.step === "limit") return `Held${it.why ? ` · ${it.why}` : " at its usage limit"}`;
  if (it.step === "check") return "Sending… · checking";
  if (it.step === "wake") return "Sending… · starting it";
  if (it.step === "type" || it.step === "enter") return "Sending… · typing it";
  return "Sending…";
}
