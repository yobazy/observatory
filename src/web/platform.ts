// Whether this is the web build (`npm run build:web`, S41): the app in a
// browser or on a phone, talking to `observatory serve` on the hub. Vite sets
// the mode at build time, so the Mac app's code paths stay as they were. Read
// with `?.` so the node tests, which have no Vite, see the Mac app.
export const IS_WEB: boolean = import.meta.env?.MODE === "web";
