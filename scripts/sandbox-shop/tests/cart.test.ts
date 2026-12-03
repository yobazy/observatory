import { total } from "../src/lib/money";

test("a cart total is in cents", () => {
  expect(total([{ price: 48, qty: 1 }, { price: 86, qty: 1 }, { price: 22, qty: 1 }])).toBe(15600);
});
