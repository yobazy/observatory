// The mockups an agent "drew" in the film: a made-up shop's checkout, in two
// layouts, and the first again with its total on the button. By file name, for
// the preview's pictures (src/nebula/preview.ts).
const INK = "#1c1a17", SOFT = "#8b857a", LINE = "#e3ddd1", PAPER = "#faf7f1", GREEN = "#24594a";
const text = (x, y, s, size = 17, fill = INK, weight = 500, anchor = "start") =>
  `<text x="${x}" y="${y}" font-family="Geist, 'Geist Variable', Inter, system-ui, sans-serif" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}">${s}</text>`;
const box = (x, y, w, h, fill = "#fff", stroke = LINE, r = 10) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" stroke="${stroke}"/>`;
const field = (x, y, w, label, value) => text(x, y, label, 14, SOFT) + box(x, y + 10, w, 46) + text(x + 16, y + 39, value);
const tee = (x, y, s, c) => `<g transform="translate(${x} ${y}) scale(${s})"><path d="M18 6 L30 0 Q40 9 50 0 L62 6 L78 22 L66 34 L60 29 L60 72 L20 72 L20 29 L14 34 L2 22 Z" fill="${c}"/></g>`;
const mug = (x, y, s, c) => `<g transform="translate(${x} ${y}) scale(${s})"><rect x="8" y="10" width="46" height="54" rx="7" fill="${c}"/><path d="M54 22 h8 a12 12 0 0 1 0 28 h-8" fill="none" stroke="${c}" stroke-width="7"/></g>`;
const item = (x, y, w, art, name, note, price) =>
  `<rect x="${x}" y="${y}" width="74" height="74" rx="10" fill="#efe9dc"/>${art}` + text(x + 92, y + 32, name, 18, INK, 600) + text(x + 92, y + 56, note, 15, SOFT) + text(x + w, y + 32, price, 18, INK, 500, "end");
const page = (inner) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="750" viewBox="0 0 1200 750"><rect width="1200" height="750" fill="${PAPER}"/>` +
  `<rect width="1200" height="68" fill="#fff"/><rect y="68" width="1200" height="1" fill="${LINE}"/>${text(56, 43, "Fernway", 24, GREEN, 700)}${text(1144, 42, "Secure checkout", 15, SOFT, 500, "end")}${inner}</svg>`;
const totals = (x, y, w) =>
  text(x, y, "Subtotal", 16, SOFT) + text(x + w, y, "$62.00", 16, INK, 500, "end") + text(x, y + 30, "Shipping", 16, SOFT) + text(x + w, y + 30, "Free", 16, INK, 500, "end");
const button = (x, y, w, label) => box(x, y, w, 60, GREEN, GREEN, 12) + text(x + w / 2, y + 38, label, 20, "#fff", 600, "middle");

const side = (label, below) =>
  page(
    text(56, 128, "Checkout", 34, INK, 700) +
      field(56, 172, 640, "Email", "sam@example.com") + field(56, 260, 640, "Address", "14 Alder Street") + field(56, 348, 310, "City", "Portland") + field(386, 348, 310, "Postcode", "97205") +
      field(56, 436, 640, "Card number", "4242 4242 4242 4242") + field(56, 524, 310, "Expiry", "04 / 29") + field(386, 524, 310, "Security code", "•••") +
      box(760, 104, 384, 560, "#fff", LINE, 16) + text(788, 150, "Your order", 22, INK, 700) +
      item(788, 180, 328, tee(797, 188, 0.7, "#c96f4a"), "Everyday Tee", "Rust, medium", "$38.00") + item(788, 276, 328, mug(800, 288, 0.75, "#3f6f8f"), "Stoneware Mug", "Harbor blue", "$24.00") +
      `<rect x="788" y="384" width="328" height="1" fill="${LINE}"/>` + totals(788, 420, 328) + below + button(788, 576, 328, label),
  );
const total = text(788, 520, "Total", 20, INK, 700) + text(1116, 520, "$62.00", 20, INK, 700, "end");

const pictures = {
  "checkout-after.png": side("Place order", total),
  "checkout-total.png": side("Pay $62.00", text(952, 540, "You can still change your order after this.", 15, SOFT, 500, "middle")),
  "checkout-before.png": page(
    text(600, 126, "Checkout", 34, INK, 700, "middle") +
      item(330, 156, 540, tee(339, 164, 0.7, "#c96f4a"), "Everyday Tee", "Rust, medium", "$38.00") + item(330, 246, 540, mug(342, 258, 0.75, "#3f6f8f"), "Stoneware Mug", "Harbor blue", "$24.00") +
      `<rect x="330" y="340" width="540" height="1" fill="${LINE}"/>` + field(330, 376, 540, "Email", "sam@example.com") + field(330, 460, 540, "Address", "14 Alder Street") + field(330, 544, 540, "Card number", "4242 4242 4242 4242") +
      button(330, 636, 540, "Place order"),
  ),
};
export default Object.fromEntries(Object.entries(pictures).map(([name, svg]) => [name, `data:image/svg+xml,${encodeURIComponent(svg)}`]));
