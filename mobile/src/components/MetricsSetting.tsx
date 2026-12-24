// Settings › App › Workflow metrics (S79): on or off, and the paired machine
// they go to (the first by default), with how many wait to be sent.
// Calm-down round 1: what's noted, and where it's kept, behind (i). Rows
// for the App group's card.
import { useState } from "react";
import { useApp } from "@/nebula/store";
import { metricsHost, setMetricsPrefs, useMetricsPrefs } from "@/metrics/phone";
import { Sheet } from "./Sheet";
import { IconLine, IconRow, Toggle } from "./SettingRows";
import { TINT } from "./icons";

export function MetricsSetting() {
  const m = useMetricsPrefs();
  const hosts = useApp((s) => s.hosts);
  const [picking, setPicking] = useState(false);
  const to = hosts.find((h) => h.id === metricsHost());
  return (
    <>
      <IconRow
        icon="chart"
        tint={TINT.orange}
        label="Workflow metrics"
        info={`Which screens you use, what you start and answer, and errors by kind. Never what you type or read. Kept only on ${to?.name ?? "your machine"}, for its Metrics view and report.`}
        right={<Toggle on={m.on} label="Workflow metrics" onChange={(on) => setMetricsPrefs({ on })} />}
      />
      {m.on && hosts.length > 0 ? (
        <>
          <IconLine />
          <IconRow
            icon="machine"
            tint={TINT.orange}
            label="Sent to"
            value={`${to?.name ?? "–"}${m.waiting ? ` · ${m.waiting} waiting` : ""}`}
            onPress={() => setPicking(true)}
            a11y={`Metrics sent to ${to?.name ?? "no machine"}${m.waiting ? `, ${m.waiting} waiting to be sent` : ""}`}
          />
        </>
      ) : null}
      <Sheet
        open={picking}
        title="Send metrics to"
        onClose={() => setPicking(false)}
        groups={[
          hosts.map((h) => ({
            label: h.name,
            detail: h.id === to?.id ? "✓" : undefined,
            onPress: () => setMetricsPrefs({ to: h.id }),
          })),
        ]}
      />
    </>
  );
}
