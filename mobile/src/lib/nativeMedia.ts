// The app's own native module (modules/observatory-media): HEIC made JPEG,
// and the view photos and videos are dropped on. Missing in a build from
// before it (an update over the air can't add it): then there's no drop,
// and pictures go up as the picker gave them.
import { requireNativeView, requireOptionalNativeModule } from "expo";
import type { ComponentType } from "react";
import type { ViewProps } from "react-native";

export interface DroppedFile {
  uri: string;
  name: string;
  kind: "image" | "video";
  size: number;
}

interface MediaModule {
  toJpeg(uri: string, quality: number): Promise<{ uri: string; name: string; size: number }>;
}

const mod = requireOptionalNativeModule<MediaModule>("ObservatoryMedia");

/** `uri` as a JPEG when it's a picture an agent may not read (HEIC); else as it is. */
export async function asJpeg(uri: string): Promise<{ uri: string; name?: string; size?: number }> {
  if (!mod || !/\.(heic|heif|tiff?|dng)$/i.test(uri.split("?")[0])) return { uri };
  return mod.toJpeg(uri, 0.85);
}

export type DropViewProps = ViewProps & {
  onDropFiles?: (e: { nativeEvent: { files: DroppedFile[]; skipped: number } }) => void;
  onDropOver?: (e: { nativeEvent: { over: boolean } }) => void;
};

/** The native drop target, or null when this build hasn't got it. */
export const NativeDropView: ComponentType<DropViewProps> | null = mod ? requireNativeView<DropViewProps>("ObservatoryMedia") : null;
