// Settings › Reading & previews › Read view › Text size: a message and a
// reply set as the Read view sets them (reader/Reader.tsx), so the size, the
// width and the bubbles can be seen where they're picked.
import type { CSSProperties } from "react";
import { hueOf } from "../nebula/projectIcons";
import { useAppState } from "../nebula/store";
import "./readSample.css";

export function ReadSample() {
  const { prefs } = useAppState();
  const look = `${prefs.readerText ? ` is-text-${prefs.readerText}` : ""}${prefs.readerWidth === "wide" ? " is-wide" : ""}${prefs.chatBubbles !== false ? " is-bubbles" : ""}`;
  return (
    <div className={`reader read-sample${look}`} style={{ "--rd-hue": hueOf("storefront") } as CSSProperties} aria-hidden>
      <div className="rd-col">
        <div className="rd-you">Why are synonyms ignored in search?</div>
        <div className="rd-reply">
          <div className="md-doc rd-md">
            <p>
              <strong>Rebuilding the index drops the synonym filter.</strong> The first build sets it in <code>analyzer.ts</code>, but a rebuild starts from an empty list.
              I kept the filter and added a test for it.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
