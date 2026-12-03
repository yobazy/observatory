import { cartSummary, type Cart } from "./cart";

export async function checkout(cart: Cart) {
  const summary = await cartSummary(cart);
  // TODO: create the payment intent before confirming.
  return { ok: false, reason: "payment intent missing", summary };
}
