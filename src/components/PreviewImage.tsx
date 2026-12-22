import { useState, type ComponentProps } from "react";

/** A successful file lookup doesn't guarantee that WebKit can load or decode
 *  the image. Explain the failure and try again when the source changes. */
export function PreviewImage(props: ComponentProps<"img">) {
  const [failed, setFailed] = useState<string | null>(null);
  if (failed && props.src === failed) return <span role="status">Couldn’t display {props.alt || "this image"}.</span>;
  return <img {...props} onError={() => setFailed(props.src ?? null)} />;
}
