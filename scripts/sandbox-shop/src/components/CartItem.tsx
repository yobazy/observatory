import { dollars, cents } from "../lib/money";

export function CartItem({ name, size, price }: { name: string; size: string; price: number }) {
  return (
    <div className="item">
      <span className="thumb" />
      <div>{name}<br /><small>{size}</small></div>
      <span className="price">{dollars(cents(price))}</span>
    </div>
  );
}
