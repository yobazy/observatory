// An explicit, local photograph of the active browser tab. Never send these
// images to a conversation, include them in prefs, or capture on navigation.
import { useEffect, useState } from "react";
import { capture } from "./Markup";
import { flash } from "../nebula/store";

async function pictures<T>(act: (s: IDBObjectStore) => IDBRequest<T>) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("observatory.fluid.pictures", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("pictures");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction("pictures", "readwrite");
      const r = act(tx.objectStore("pictures"));
      tx.onabort = () => reject(tx.error);
      tx.oncomplete = () => resolve(r.result);
    });
  } finally {
    db.close();
  }
}

export async function savePicture(tab: string) {
  const src = await capture(tab);
  try {
    const image = new Image();
    image.src = src;
    await image.decode();
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight));
    canvas.width = Math.round(image.naturalWidth * scale);
    canvas.height = Math.round(image.naturalHeight * scale);
    canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
    const data = canvas.toDataURL("image/jpeg", 0.88);
    if (!data.startsWith("data:image/jpeg;")) throw new Error("Snapshot unavailable");
    const id = crypto.randomUUID();
    await pictures((s) => s.put(data, id));
    return id;
  } finally {
    URL.revokeObjectURL(src);
  }
}

export function discardPicture(id: string) {
  void pictures((s) => s.delete(id)).catch(() => flash("Couldn’t remove the saved picture on this device."));
}

function Photo({ id, label }: { id: string; label: string }) {
  const [src, set] = useState<string>();
  useEffect(() => {
    let live = true;
    pictures((s) => s.get(id)).then((value) => {
      if (live) set(typeof value === "string" && value.startsWith("data:image/jpeg;") ? value : "");
    }).catch(() => { if (live) set(""); });
    return () => { live = false; };
  }, [id]);
  return src ? <img src={src} alt={label} /> : <small>{src === undefined ? "Loading…" : "Picture unavailable"}</small>;
}

export function FluidSnapshot({ left, right }: { left: string; right?: string }) {
  const [split, move] = useState(50);
  return <div className="flow-picture">
    <Photo key={left} id={left} label="Saved page A" />
    {right && <>
      <div style={{ clipPath: "inset(0 0 0 " + split + "%)" }}>
        <Photo key={right} id={right} label="Saved page B" />
      </div>
      <i style={{ left: split + "%" }} />
      <input type="range" aria-label="Reveal saved page B" value={split} onChange={(e) => move(+e.target.value)} />
    </>}
  </div>;
}
