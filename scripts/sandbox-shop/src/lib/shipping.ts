import { total } from "./money";

export async function shippingFor(cart: { lines: { price: number; qty: number }[] }) {
  const res = await fetch("/api/shipping");
  if (!res.ok) throw new Error(`shipping rates: ${res.status}`);
  const { price } = await res.json();
  return total(cart.lines) > 10000 ? 0 : price;
}
