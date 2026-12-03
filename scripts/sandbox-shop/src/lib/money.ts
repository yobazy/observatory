// Sums a cart total in cents, so rounding never drifts.
export const cents = (dollars: number) => Math.round(dollars * 100);

export function total(lines: { price: number; qty: number }[]): number {
  return lines.reduce((sum, l) => sum + cents(l.price) * l.qty, 0);
}

export const dollars = (c: number) => `$${(c / 100).toFixed(2)}`;
