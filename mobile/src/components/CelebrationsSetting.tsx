// Settings › App › Celebrations (S82), beside Workflow metrics: the rare
// moments of joy (All clear, a merged task, a machine paired) on or off. On
// by default. Reduce Motion, in iOS's settings, stills every motion either
// way. Calm-down round 1: what they are, behind (i).
import { setCelebrations, useCelebrations } from "@/lib/motion";
import { IconRow, Toggle } from "./SettingRows";
import { TINT } from "./icons";

export function CelebrationsSetting() {
  const on = useCelebrations();
  return (
    <IconRow
      icon="star"
      tint={TINT.pink}
      label="Celebrations"
      info={'"All clear" when nothing needs you, and sparks when a task merges or a machine pairs.'}
      right={<Toggle on={on} label="Celebrations" onChange={setCelebrations} />}
    />
  );
}
