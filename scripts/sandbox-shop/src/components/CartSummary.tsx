import { dollars } from "../lib/money";

export function CartSummary({ summary }: { summary?: { subtotal: number; shipping: number; total: number } }) {
  return (
    <aside>
      <b>Summary</b>
      <Row label="Subtotal" value={dollars(summary!.subtotal)} />
      <Row label="Shipping" value={summary ? dollars(summary.shipping) : "—"} />
      <Row label="Total" value={dollars(summary!.total)} strong />
    </aside>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return <div className="row">{strong ? <b>{label}</b> : label}<span>{value}</span></div>;
}
