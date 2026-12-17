// The thread whose pictures a bubble shows (Attach.tsx), and how to show
// them: handed down by the thread's screen, so a bubble needs none of the
// picker or the uploader to know it.
import { createContext, type ComponentType } from "react";

export interface MediaHostValue {
  hostId: string;
  thread: string;
  /** The pictures and videos a message's text names, under its bubble, and
   *  those it's still sending up (`attach`, attachments.ts). */
  Media: ComponentType<{ text: string; attach?: readonly string[] }>;
}

export const MediaHost = createContext<MediaHostValue | null>(null);
