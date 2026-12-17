// Photos and videos from the phone for a reply: the photo library (several
// at once) or the camera. Pictures come as JPEG (the picker's compatible
// form, and asJpeg for any HEIC that slips through); videos as H.264 at most
// 1080p, which keeps a minute of phone video to tens of megabytes rather
// than hundreds.
import * as ImagePicker from "expo-image-picker";
import { kindOf, uploadName, type Picked } from "./media";
import { asJpeg } from "./nativeMedia";

const shared: ImagePicker.ImagePickerOptions = {
  mediaTypes: ["images", "videos"],
  quality: 0.85,
  preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
  videoExportPreset: ImagePicker.VideoExportPreset.H264_1920x1080,
  videoQuality: ImagePicker.UIImagePickerControllerQualityType.IFrame1280x720,
  videoMaxDuration: 600,
  exif: false,
};

/** What was picked, ready to go up; null when it was cancelled; throws with
 *  words when the phone refused (the camera off in Settings). */
export async function pickMedia(from: "library" | "camera"): Promise<Picked[] | null> {
  if (from === "camera") {
    const p = await ImagePicker.requestCameraPermissionsAsync();
    if (!p.granted) throw new Error("The camera is off for Observatory in Settings.");
  }
  const res =
    from === "camera"
      ? await ImagePicker.launchCameraAsync(shared)
      : await ImagePicker.launchImageLibraryAsync({ ...shared, allowsMultipleSelection: true, selectionLimit: 10, orderedSelection: true });
  if (res.canceled) return null;
  const out: Picked[] = [];
  for (const [i, a] of res.assets.entries()) {
    const kind = a.type === "video" || a.type === "pairedVideo" ? "video" : kindOf(a.fileName ?? a.uri, a.mimeType) ?? "image";
    const file = kind === "image" ? await asJpeg(a.uri) : { uri: a.uri };
    out.push({
      uri: file.uri,
      name: uploadName({ uri: file.uri, fileName: a.fileName, mimeType: file.uri === a.uri ? a.mimeType : "image/jpeg", kind }, i + 1),
      kind,
      size: file.size ?? a.fileSize ?? a.file?.size ?? null,
    });
  }
  return out;
}
