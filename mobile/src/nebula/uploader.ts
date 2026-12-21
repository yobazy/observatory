// Sends a photo or video up to its machine (attachments.ts), streamed from
// the file on the phone with its progress, so a long video never has to fit
// in memory. iOS keeps it going for a while if you switch apps.
import { createUploadTask, FileSystemUploadType, uploadAsync } from "expo-file-system/legacy";
import { authHeaders, uploadUrl, uploadedPath } from "@/api/api";
import type { Upload } from "./attachments";
import { getApp, hostOf } from "./store";

export const upload: Upload = (hostId, file, thread, progress) => {
  const host = hostOf(getApp(), hostId);
  if (!host) return { done: Promise.reject(new Error("That machine isn't paired any more.")), cancel() {} };
  const task = createUploadTask(
    uploadUrl(host, file.name, thread),
    file.uri,
    {
      httpMethod: "POST",
      uploadType: FileSystemUploadType.BINARY_CONTENT,
      headers: { ...authHeaders(host), "Content-Type": "application/octet-stream" },
    },
    (p) => progress(p.totalBytesSent, p.totalBytesExpectedToSend),
  );
  return {
    done: task.uploadAsync().then((res) => {
      if (!res) throw new Error("Stopped");
      return uploadedPath(res.status, res.body);
    }),
    cancel: () => void task.cancelAsync().catch(() => {}),
  };
};

/** A file sent up on its own, for no thread yet (a bug report's screenshot):
 *  the path it was saved at. */
export async function uploadFile(hostId: string, uri: string, name: string): Promise<string> {
  const host = hostOf(getApp(), hostId);
  if (!host) throw new Error("That machine isn't paired any more.");
  const res = await uploadAsync(uploadUrl(host, name, null), uri, {
    httpMethod: "POST",
    uploadType: FileSystemUploadType.BINARY_CONTENT,
    headers: { ...authHeaders(host), "Content-Type": "application/octet-stream" },
  });
  return uploadedPath(res.status, res.body);
}
