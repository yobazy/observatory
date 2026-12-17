// The web build has no native module: pictures go up as the browser gives
// them, and the drop is the page's own (DropZone.web.tsx).
import type { ComponentType } from "react";
import type { ViewProps } from "react-native";

export interface DroppedFile {
  uri: string;
  name: string;
  kind: "image" | "video";
  size: number;
}

export async function asJpeg(uri: string): Promise<{ uri: string; name?: string; size?: number }> {
  return { uri };
}

export type DropViewProps = ViewProps;
export const NativeDropView: ComponentType<DropViewProps> | null = null;
