// Where the bundle starts (scripts/build-leads.mjs). What the rules find for
// a page has to be there before any of them is loaded, and a bundler may put
// a module two files share ahead of a plain first import: so env.ts runs on
// its own, and the rest is only asked for after it.
import "./env";

await import("./leads");
