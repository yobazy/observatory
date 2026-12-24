// Pictures with captions, two of them side by side at one size. One that
// isn't there keeps its caption and says so.
import { useContext } from "react";
import type { Shots } from "../../nebula/replyBlocks";
import { baseName, previewUrl } from "../../nebula/preview";
import { PreviewImage } from "../PreviewImage";
import { useShown } from "../ReaderAttach";
import { useEnlarged } from "../reader/Enlarged";
import { Where } from "../reader/Md";
import { saidPlainly } from "../../nebula/blockText";
import { Words } from "./Words";

export function ShotsBlock({ shots: s }: { shots: Shots }) {
  const { root, from } = useContext(Where);
  const { ready, settled } = useShown(s.shots.map((x) => x.path), from, root || null);
  const { open, big, at } = useEnlarged(from);
  return (
    <section className={`rb rb-shots${s.shots.length === 1 ? " is-one" : ""}`} aria-label={s.title || "Pictures"}>
      {s.title && (
        <header className="rb-head">
          <h5>
            <Words text={s.title} links />
          </h5>
        </header>
      )}
      {big}
      <div className="rb-gallery">
        {s.shots.map(({ path, caption }) => {
          const file = ready.find((r) => r.path === path)?.file;
          const alt = saidPlainly(caption) || baseName(path);
          return (
            <figure key={path}>
              {file ? (
                <button
                  type="button"
                  className="rd-pic"
                  data-file={file.path}
                  aria-expanded={at === file.path}
                  title={at === file.path ? "Shrink it" : `Enlarge ${path}`}
                  onClick={(e) => open(file, ready.map((r) => r.path), e)}
                >
                  <PreviewImage src={previewUrl(file.path, 0, false, file.machine)} alt={alt} />
                </button>
              ) : (
                <span className="rb-missing" title={path}>
                  {settled ? `Not found: ${path}` : ""}
                </span>
              )}
              {caption && (
                <figcaption>
                  <Words text={caption} links />
                </figcaption>
              )}
            </figure>
          );
        })}
      </div>
    </section>
  );
}
