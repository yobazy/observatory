import { total } from "../lib/money";
import { shippingFor } from "../lib/shipping";

export async function cartSummary(cart: Cart) {
  const shipping = await shippingFor(cart);
  return { subtotal: total(cart.lines), shipping, total: total(cart.lines) + shipping };
}

export interface Cart {
  lines: { sku: string; price: number; qty: number }[];
}
