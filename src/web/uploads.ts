// A file from this device (a phone's photo, say) sent to the machine the
// page is served from, where its agents can read it (serve/uploads.rs).

/** Sends `file` up and gives the path it was saved at there. */
export async function upload(file: File): Promise<string> {
  const res = await fetch(`/upload?name=${encodeURIComponent(file.name || "photo")}`, { method: "POST", body: file });
  if (!res.ok) throw new Error((await res.text()) || `the upload failed (${res.status})`);
  return ((await res.json()) as { path: string }).path;
}
