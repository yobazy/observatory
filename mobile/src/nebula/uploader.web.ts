// The web build's uploader: the picked File as the request's body, its
// progress from XMLHttpRequest (fetch has none for an upload).
import { authHeaders, uploadUrl, uploadedPath } from "@/api/api";
import { CutOff } from "@/lib/media";
import type { Upload } from "./attachments";
import { getApp, hostOf } from "./store";

export const upload: Upload = (hostId, file, thread, progress) => {
  const host = hostOf(getApp(), hostId);
  if (!host) return { done: Promise.reject(new Error("That machine isn't paired any more.")), cancel() {} };
  const xhr = new XMLHttpRequest();
  const done = (async () => {
    const blob = await (await fetch(file.uri)).blob();
    return new Promise<string>((resolve, reject) => {
      xhr.open("POST", uploadUrl(host, file.name, thread, file.fid));
      for (const [k, v] of Object.entries(authHeaders(host))) xhr.setRequestHeader(k, v);
      xhr.upload.onprogress = (e) => progress(e.loaded, e.lengthComputable ? e.total : blob.size);
      xhr.onload = () => {
        try {
          resolve(uploadedPath(xhr.status, xhr.responseText));
        } catch (e) {
          reject(e);
        }
      };
      xhr.onerror = () => reject(new CutOff("Couldn't reach the machine"));
      xhr.onabort = () => reject(new Error("Stopped"));
      xhr.send(blob);
    });
  })();
  return { done, cancel: () => xhr.abort() };
};

/** A file sent up on its own, for no thread yet (uploader.ts's). */
export async function uploadFile(hostId: string, uri: string, name: string): Promise<string> {
  const host = hostOf(getApp(), hostId);
  if (!host) throw new Error("That machine isn't paired any more.");
  const blob = await (await fetch(uri)).blob();
  const res = await fetch(uploadUrl(host, name, null), { method: "POST", headers: authHeaders(host), body: blob });
  return uploadedPath(res.status, await res.text());
}
