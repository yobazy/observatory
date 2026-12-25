// A reply's Markdown with its blocks drawn as the phone's own parts. Only
// for what an agent replied; anything malformed stays its text
// (src/nebula/replyBlocks.ts).
import { memo, useMemo } from "react";
import { View } from "react-native";
import { partsOf, type Block } from "@shared/nebula/replyBlocks";
import { Markdown } from "../Markdown";
import { useBlockHome } from "./context";
import { CompareBlock } from "./CompareBlock";
import { ChecklistBlock } from "./ChecklistBlock";
import { ChartBlock } from "./ChartBlock";
import { ShotsBlock } from "./ShotsBlock";
import { FormBlock } from "./FormBlock";

export const ReplyMd = memo(function ReplyMd({ text }: { text: string }) {
  const parts = useMemo(() => partsOf(text), [text]);
  const { id } = useBlockHome();
  if (!parts.length) return null;
  if (parts.length === 1 && "md" in parts[0]) return <Markdown text={parts[0].md} />;
  return (
    <View style={{ gap: 10 }}>
      {parts.map((p, i) => ("md" in p ? <Markdown key={i} text={p.md} /> : <Drawn key={`${id} ${i} ${p.raw}`} block={p.block} raw={p.raw} />))}
    </View>
  );
});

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
    // Its buttons are the Mac's: here the next steps are text.
    case "do":
      return <Markdown text={`\`\`\`\n${raw}\n\`\`\``} />;
  }
}
