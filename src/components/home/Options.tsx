// A question's options on Decide: each with its picture when the reply says
// which is whose, else its words. A picture opens it big (Compare.tsx);
// picking is the button under it, so looking never picks.
import type { KeyboardEvent } from "react";
import type { Ask } from "../../nebula/replycard";
import { previewUrl } from "../../nebula/preview";
import { withoutImages } from "../../nebula/replyImages";
import type { Mapped } from "../../nebula/home/pictures";
import { plain } from "../../nebula/home/words";
import { toHtml } from "../reader";
import type { Side } from "./Compare";

export function Options({
  ask,
  map,
  sides,
  picked,
  disabled,
  onPick,
  onEnlarge,
  onBroken,
  onPage,
}: {
  ask: Ask;
  map: Mapped;
  sides: Side[];
  picked: string;
  disabled: boolean;
  onPick: (letter: string) => void;
  onEnlarge: (letter: string) => void;
  onBroken: (path: string) => void;
  onPage: (path: string) => void;
}) {
  // The arrows move the pick, as in any radio group.
  const arrows = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0;
    if (!step || disabled || e.metaKey || e.altKey || e.ctrlKey || !(e.target as Element).matches("[role=radio]")) return;
    const all = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("[role=radio]")];
    const next = (all.indexOf(e.target as HTMLButtonElement) + step + all.length) % all.length;
    e.preventDefault();
    all[next].focus();
    onPick(ask.options[next].letter);
  };
  const reach = ask.options.some((o) => o.letter === picked) ? picked : ask.options[0].letter;
  return (
    <div className={`hub-opts${sides.length ? " is-pictured" : ""}`} role="radiogroup" aria-label={plain(ask.text)} onKeyDown={arrows}>
      {ask.options.map((o) => {
        const side = sides.find((s) => s.letter === o.letter);
        const on = picked === o.letter;
        const say = (s: string) => toHtml(withoutImages(s), true);
        return (
          <div key={o.letter} className={`hub-opt${on ? " is-on" : ""}`}>
            {side && (
              <button className="hub-pic" onClick={() => onEnlarge(o.letter)} aria-label={`Look closer at ${o.letter}, ${side.label}`} title="Look closer, and compare">
                <img src={previewUrl(side.files[0].path, side.files[0].modified, false, side.files[0].machine)} alt="" onError={() => onBroken(side.files[0].path)} />
              </button>
            )}
            <button role="radio" className="hub-radio" aria-checked={on} disabled={disabled} tabIndex={o.letter === reach ? 0 : -1} onClick={() => onPick(o.letter)}>
              <span className="hub-mark" aria-hidden />
              <span>
                <b>{o.letter}</b> · <span dangerouslySetInnerHTML={{ __html: say(o.label) }} />
                {o.detail && <small dangerouslySetInnerHTML={{ __html: say(o.detail) }} />}
              </span>
            </button>
            {map.pages[o.letter]?.map((path) => (
              <button key={path} className="link-btn hub-page" onClick={() => onPage(path)} title={path}>
                Open {path.split("/").pop()} in the preview
              </button>
            ))}
          </div>
        );
      })}
    </div>
  );
}
