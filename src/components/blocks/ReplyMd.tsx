// A reply's Markdown with its blocks drawn as parts of the app
// (replyBlocks.ts). Only for what an agent replied: a file or someone
// else's words are plain Markdown, whatever is fenced in them.
import { memo, useContext, useMemo } from "react";
import { partsOf, type Block } from "../../nebula/replyBlocks";
import { Md, openLink, Where } from "../reader/Md";
import { BlockHomeContext } from "./context";
import { CompareBlock } from "./CompareBlock";
import { ChecklistBlock } from "./ChecklistBlock";
import { ChartBlock } from "./ChartBlock";
import { ShotsBlock } from "./ShotsBlock";
import { FormBlock } from "./FormBlock";
import { DoBlock } from "./DoBlock";
import "./blocks.css";

export const ReplyMd = memo(function ReplyMd({ text, className = "" }: { text: string; className?: string }) {
  const parts = useMemo(() => partsOf(text), [text]);
  // Another reply in this one's place starts its blocks over.
  const { id } = useContext(BlockHomeContext);
  const only = parts.length === 1 ? parts[0] : null;
  if (!parts.length) return null;
  if (only && "md" in only) return <Md className={className} text={only.md} />;
  return (
    <div className={`rb-parts ${className}`}>
      {parts.map((p, i) => ("md" in p ? <Md key={i} text={p.md} /> : <BlockView key={`${id} ${i} ${p.raw}`} block={p.block} raw={p.raw} />))}
    </div>
  );
});

/** One block. Its links open as the rest of the reply's do. */
export function BlockView(p: { block: Block; raw: string }) {
  const { from } = useContext(Where);
  return (
    <div data-thread={from || undefined} onClick={openLink}>
      <Drawn {...p} />
    </div>
  );
}

function Drawn({ block, raw }: { block: Block; raw: string }) {
  switch (block.kind) {
    case "compare":
      return <CompareBlock c={block} />;
    case "checklist":
      return <ChecklistBlock list={block} raw={raw} />;
    case "chart":
      return <ChartBlock chart={block} />;
    case "shots":
      return <ShotsBlock shots={block} />;
    case "form":
      return <FormBlock form={block} raw={raw} />;
    case "do":
      return <DoBlock acts={block.acts} />;
  }
}
