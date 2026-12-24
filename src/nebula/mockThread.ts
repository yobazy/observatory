// A long thread for the browser preview's Read view: several turns over a
// couple of hours, one with a long run of steps, a failed command, a
// multi-file change, code and HTML in a reply, todo lists (TodoWrite, then the
// Task tools), two subagents with their own threads, pictures and a GitHub
// link. All of it made up. Never loaded in the app.
import type { Entry, TStep, Transcript } from "./transcript";
import type { LinkPreview } from "./linkPreview";

/** Diff lines as transcript.rs writes them: "- old", "+ new". */
const diff = (old: string[], next: string[]) => [...old.map((l) => `- ${l}`), ...next.map((l) => `+ ${l}`)].join("\n");
/** The same with where it landed, as transcript.rs writes a logged patch:
 *  `before` and `after` are unchanged lines around it. */
const patch = (at: number, old: string[], next: string[], before: string[] = [], after: string[] = []) =>
  [
    `@@ -${at},${before.length + old.length + after.length} +${at},${before.length + next.length + after.length} @@`,
    ...before.map((l) => `  ${l}`),
    diff(old, next),
    ...after.map((l) => `  ${l}`),
  ].join("\n");

const SLUG_OLD = [
  "export function slugify(name: string): string {",
  "  return name",
  "    .toLowerCase()",
  "    .replace(/[^a-z0-9]+/g, \"-\")",
  "    .replace(/^-|-$/g, \"\");",
  "}",
];

// Long enough that transcript.rs clips it, as it does past 40 lines.
const SLUG_NEW = [
  'import { transliterate } from "./transliterate";',
  "",
  "/** A product name as a URL slug: lower case, words joined by hyphens.",
  " *  Letters outside ASCII are spelled out where there's a common",
  " *  spelling, and kept as they are where there isn't. */",
  "export function slugify(name: string, max = 80): string {",
  "  const spelled = transliterate(name.normalize(\"NFKC\"));",
  "  const words = spelled",
  "    .toLocaleLowerCase(\"en\")",
  "    .split(/[^\\p{L}\\p{N}]+/u)",
  "    .filter(Boolean);",
  "  let out = \"\";",
  "  for (const word of words) {",
  "    const next = out ? `${out}-${word}` : word;",
  "    if (next.length > max) break;",
  "    out = next;",
  "  }",
  "  return out || fallbackSlug(name);",
  "}",
  "",
  "/** A name with no letters or digits at all still gets a slug. */",
  "function fallbackSlug(name: string): string {",
  "  let hash = 0;",
  "  for (const ch of name) hash = (hash * 31 + ch.codePointAt(0)!) >>> 0;",
  "  return `item-${hash.toString(36)}`;",
  "}",
  "",
  "/** Two products can't share a slug: the second gets a number. */",
  "export function uniqueSlug(name: string, taken: Set<string>): string {",
  "  const base = slugify(name);",
  "  if (!taken.has(base)) return base;",
  "  for (let n = 2; ; n++) {",
  "    const next = `${base}-${n}`;",
];

const TEST_NEW = [
  'test("keeps letters outside ASCII", () => {',
  '  expect(slugify("Café Crème")).toBe("cafe-creme");',
  '  expect(slugify("Ünïcödé Tee")).toBe("unicode-tee");',
  '  expect(slugify("Футболка")).toBe("futbolka");',
  "});",
];

const TRANSLIT = [
  "const MAP: Record<string, string> = {",
  '  ß: "ss", æ: "ae", ø: "o", ł: "l", đ: "d",',
  '  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ж: "zh",',
  "};",
  "",
  "export function transliterate(s: string): string {",
  '  const bare = s.normalize("NFD").replace(/\\p{M}/gu, "");',
  '  return [...bare].map((c) => MAP[c.toLowerCase()] ?? c).join("");',
  "}",
];

const TODOS_FIRST = {
  todos: [
    { content: "Find where slugs are made", status: "completed", activeForm: "Finding where slugs are made" },
    { content: "Spell out letters outside ASCII", status: "in_progress", activeForm: "Spelling out letters outside ASCII" },
    { content: "Keep slugs unique per shop", status: "pending", activeForm: "Keeping slugs unique per shop" },
    { content: "Run the catalog tests", status: "pending", activeForm: "Running the catalog tests" },
  ],
};

const TODOS_LATER = {
  todos: [
    { content: "Find where slugs are made", status: "completed", activeForm: "Finding where slugs are made" },
    { content: "Spell out letters outside ASCII", status: "completed", activeForm: "Spelling out letters outside ASCII" },
    { content: "Keep slugs unique per shop", status: "completed", activeForm: "Keeping slugs unique per shop" },
    { content: "Redirect old slugs to new ones", status: "in_progress", activeForm: "Redirecting old slugs to new ones" },
    { content: "Run the catalog tests", status: "pending", activeForm: "Running the catalog tests" },
  ],
};

/** A task made with TaskCreate, as transcript.rs keeps it: what it was
 *  given, and the id its result gave back. */
const taskCreate = (id: string, subject: string, activeForm: string): TStep => ({
  tool: "TaskCreate",
  target: subject,
  ok: true,
  input: { subject, activeForm },
  output: { id },
});
const taskUpdate = (taskId: string, status: string): TStep => ({ tool: "TaskUpdate", target: "", ok: true, input: { taskId, status } });

const FAILED_TEST = [
  "> storefront@0.4.0 test",
  "> vitest run src/catalog",
  "",
  " FAIL  src/catalog/slug.test.ts > keeps letters outside ASCII",
  "AssertionError: expected 'futbolka' to be 'futbolka' // Object.is equality",
  "  - Expected  \"futbolka\"",
  "  + Received  \"футболка\"",
  "",
  " Test Files  1 failed | 3 passed (4)",
  "      Tests  1 failed | 41 passed (42)",
].join("\n");

const REPLY_CODE = `Slugs keep their letters now. Names are normalized, spelled out in ASCII where there's a common spelling, and split on anything that isn't a letter or a digit:

\`\`\`ts
export function slugify(name: string, max = 80): string {
  const spelled = transliterate(name.normalize("NFKC"));
  const words = spelled
    .toLocaleLowerCase("en")
    .split(/[^\\p{L}\\p{N}]+/u)
    .filter(Boolean);
  let out = "";
  for (const word of words) {
    const next = out ? \`\${out}-\${word}\` : word;
    if (next.length > max) break;
    out = next;
  }
  return out || fallbackSlug(name);
}
\`\`\`

The product page links them like this, so the old ASCII-only slugs still resolve:

\`\`\`html
<link rel="canonical" href="/p/cafe-creme-tee">
<a class="crumb" href="/c/tees">Tees</a>
<h1 class="title">Café Crème Tee</h1>
<p class="slug">Slug: <code>cafe-creme-tee</code></p>
\`\`\`

Run the catalog tests again with:

\`\`\`sh
npm test -- src/catalog
\`\`\`

The upstream issue about Cyrillic names is https://github.com/example/storefront/issues/214, and the draft PR is https://github.com/example/storefront/pull/221.`;

export function longThread(root: string, nowSec: number): Entry[] {
  const entries: Entry[] = [];
  // `ago` is minutes before now. The first turn, before the summary, was the
  // day before, so the Read view's time dividers show a new day.
  const back = (ago: number) => (ago > 150.5 ? ago + 21 * 60 : ago);
  const add = (ago: number, kind: Entry["kind"], text = "", steps: TStep[] = [], thought?: Entry["thought"]) =>
    entries.push({ n: entries.length, kind, text, at: Math.round(nowSec - back(ago) * 60), steps, ...(thought ? { thought } : {}) });
  const p = (rel: string) => `${root}/${rel}`;
  const step = (tool: string, target: string, ok: boolean | null = true, detail?: string): TStep =>
    detail === undefined ? { tool, target, ok } : { tool, target, ok, detail };
  // A command run `ago` minutes back that took `ms`, with its exit code (the
  // Read view shows the code only when it isn't 0).
  const ran = (target: string, ago: number, ms: number, exit = 0, detail?: string): TStep => {
    const startMs = Math.round((nowSec - back(ago) * 60) * 1000);
    return { ...step("Bash", target, exit === 0, detail), startMs, endMs: startMs + ms, exit };
  };

  // A subagent sent off `ago` minutes back that ran for `ms`.
  const sent = (id: string, about: string, ago: number, ms: number, agent: NonNullable<TStep["agent"]>): TStep => {
    const startMs = Math.round((nowSec - back(ago) * 60) * 1000);
    return { tool: "Agent", target: about, ok: true, id, startMs, endMs: startMs + ms, agent: { ms, ...agent } };
  };

  // Turn 1: a long run of work, a failed command and a multi-file change.
  add(184, "you", "accept unicode product names in URL slugs");
  add(183.6, "claude", "I'll find where slugs are made first, then change them and run the catalog tests.", [], {
    secs: 12,
    text: "Slugs are probably made in one helper, but the sitemap and the product route might build their own. If I only change `slugify`, a link from the sitemap could still point at the old ASCII slug.\n\nI should check for other places that lower-case product names before changing anything, then decide whether old slugs need to keep working. They do if anyone has linked to them, which is likely for a shop.\n\nFor letters outside ASCII there are two choices:\n\n1. Keep them in the slug and let the browser encode them.\n2. Spell them out (é to e, ж to zh) so the slug stays readable when pasted.\n\nThe second reads better in a chat or an email, and search engines handle both. I'll spell them out where there's a common spelling and keep the letter where there isn't, so nothing is lost.",
  });
  add(183.5, "steps", "", [
    sent(EXPLORE, "Find every place that builds a product URL", 183.5, 41_000, { id: "a3f91c", kind: "Explore", tokens: 18_250 }),
    step("Grep", "slugify"),
    step("Glob", "src/**/slug*"),
    step("Read", p("src/catalog/slug.ts")),
    step("Read", p("src/catalog/slug.test.ts")),
    step("Read", p("src/catalog/product.ts")),
    step("Read", p("package.json")),
    { ...step("TodoWrite", ""), input: TODOS_FIRST },
    step("Edit", p("src/catalog/slug.ts"), true, `${patch(1, SLUG_OLD, SLUG_NEW).split("\n").slice(0, 41).join("\n")}\n… 12 more lines`),
    step("Edit", p("src/catalog/slug.test.ts"), true, patch(18, [], TEST_NEW, ["});", ""], ['test("caps the length", () => {'])),
    step("Write", p("src/catalog/transliterate.ts"), true, `new file\n${patch(0, [], TRANSLIT).replace("@@ -0,0 +0,", "@@ -0,0 +1,")}`),
    ran("npm test -- src/catalog", 178, 4_180, 1, FAILED_TEST),
    step(
      "Edit",
      p("src/catalog/transliterate.ts"),
      true,
      patch(3, ['  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ж: "zh",'], ['  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ж: "zh", з: "z",', '  и: "i", к: "k", л: "l", о: "o", т: "t", у: "u", ф: "f",'], ['  ß: "ss", æ: "ae", ø: "o", ł: "l", đ: "d",'], ["};"]),
    ),
    step("Edit", p("src/catalog/index.ts"), true, patch(4, [], ['export { slugify, uniqueSlug } from "./slug";'], ['export { products } from "./products";'])),
    step("Edit", p("src/routes/sitemap.ts"), true, patch(27, ["    loc: `/p/${encodeURIComponent(p.name)}`,"], ["    loc: `/p/${p.slug}`,"], ["  return all.map((p) => ({"], ["    lastmod: p.updatedAt,"])),
    step("Edit", p("README.md"), true, patch(52, ["Slugs are ASCII only."], ["Slugs keep their letters: `Café Crème` becomes `cafe-creme`."])),
    ran("npm test -- src/catalog", 174, 3_920),
    ran("npm run lint", 173, 860),
  ]);
  add(
    171,
    "claude",
    `**Product names keep their letters in URL slugs now.**\n\n✅ Tests pass · 🟠 Not committed\n\nBefore and after, on the product page:\n\n\`${p("docs/shots/slug-before.png")}\`\n\`${p("docs/shots/slug-after.png")}\`\n\n${REPLY_CODE}\n\n**Needs you**\n1. Redirect the old slugs too?  A yes, with a 301 · B no\n\n**🟠 Keep open:** the change isn't committed.`,
  );

  // The CLI compacted the conversation here; its recap is logged as yours.
  add(151, "summary", "This session is being continued from a previous conversation that ran out of context. The summary below covers the earlier portion of the conversation.\n\nSummary:\n1. Primary Request and Intent:\n   Accept unicode product names in URL slugs.\n\n2. Key Technical Concepts:\n   - `slugify` in src/catalog/slug.ts\n   - Old ASCII slugs keep redirecting");
  // Turn 2: a short one, all reading.
  add(150, "you", "1A. Also, what happens to two products with the same name?");
  add(149.7, "steps", "", [{ ...step("TodoWrite", ""), input: TODOS_LATER }, step("Read", p("src/catalog/slug.ts")), step("Grep", "uniqueSlug")]);
  add(
    148,
    "claude",
    "The second one gets a number on the end: `cafe-creme-tee-2`. `uniqueSlug` in `src/catalog/slug.ts` checks the slugs already taken in that shop before it hands one out, so two shops can both have `cafe-creme-tee`.",
    [],
    { secs: 4, text: "`uniqueSlug` already handles this: it appends a number. Worth saying it's per shop, not global." },
  );

  // Turn 3: redirects, more pictures, and the end of the thread. By now the
  // CLI plans with the Task tools instead of TodoWrite.
  add(120, "you", "Good. Add the redirects and show me the product page on a phone.");
  add(119.6, "steps", "", [
    taskCreate("1", "Redirect old slugs to new ones", "Redirecting old slugs to new ones"),
    taskCreate("2", "Check the product page on a phone", "Checking the product page on a phone"),
    taskCreate("3", "Commit and push", "Committing and pushing"),
    taskUpdate("1", "in_progress"),
    step("Read", p("src/routes/product.ts")),
    step("Edit", p("src/routes/product.ts"), true, diff(['  const product = await products.bySlug(params.slug);', "  if (!product) return notFound();"], ['  const product = await products.bySlug(params.slug);', "  if (!product) {", "    const moved = await products.byOldSlug(params.slug);", "    return moved ? redirect(`/p/${moved.slug}`, 301) : notFound();", "  }"])),
    step("Write", p("src/catalog/old-slugs.ts"), true, `new file\n@@ -0,0 +1,3 @@\n${diff([], ["export async function byOldSlug(slug: string) {", "  return db.oldSlugs.find({ slug });", "}"])}`),
    // One word changed, where the log says it landed.
    step("Edit", p("src/routes/product.ts"), true, patch(9, ["  const shop = await shops.byHost(request.headers.host);"], ["  const shop = await shops.byDomain(request.headers.host);"], ["export async function productPage(request: Request, params: { slug: string }) {"], ["  const product = await products.bySlug(params.slug);"])),
    // A file moved with its contents changed, as Codex logs one.
    step("Edit", p("src/catalog/ascii-slug.ts"), true, `rename from ${p("src/catalog/legacy-slug.ts")}\n${patch(3, ["export const LEGACY = true;"], ["export const LEGACY = false;"])}`),
    ran("git mv src/catalog/slug-map.ts src/catalog/old-slug-map.ts", 113, 40),
    ran("rm docs/slug-notes.md", 113, 20),
    // Long enough to be coloured off the main thread.
    step("Write", p("src/catalog/fixtures/names.json"), true, `new file\n@@ -0,0 +1,${NAMES.length} @@\n${diff([], NAMES)}`),
    ran("npm test -- src/routes", 112, 2_410),
    taskUpdate("1", "completed"),
    taskUpdate("2", "in_progress"),
    sent(PHONE, "Check an old link on a slow phone connection", 111, 52_000, {
      id: "b20e7d",
      kind: "general-purpose",
      tokens: 7_400,
      background: true,
      ended: "completed",
    }),
    ran("npx playwright screenshot --device 'iPhone 13' http://localhost:5173/p/cafe-creme-tee docs/shots/phone.png", 110, 6_300),
  ]);
  add(
    96,
    "claude",
    `**Old slugs redirect to the new ones, and the product page reads well on a phone.**\n\n✅ Tests pass · ✅ Redirects work · 🟠 Not committed\n\n\`${p("docs/shots/phone.png")}\`\n\`${p("docs/shots/phone-menu.png")}\`\n\nA screen recording of an old link redirecting: \`${p("docs/shots/redirect.webm")}\`\n\n[Read the full product brief](sandbox:/mnt/data/Nebula-Attention-Hub.md)\n\nA request for an old slug looks it up in \`old-slugs.ts\` and answers with a 301 to the new one. A slug nobody ever had is still a 404.\n\n**🟠 Keep open:** commit and push when you're happy with it.`,
  );
  return entries;
}

/** A fixture of product names and their slugs, long enough (past 4,000
 *  characters) that its diff is coloured in a worker. */
const NAMES = [
  "[",
  ...Array.from({ length: 48 }, (_, i) => `  { "name": "Café Crème Tee ${i + 1}", "slug": "cafe-creme-tee-${i + 1}", "shop": "north-${i % 4}", "keepsLetters": ${i % 3 === 0} },`),
  '  { "name": "Футболка", "slug": "futbolka", "shop": "north-0", "keepsLetters": true }',
  "]",
];

/** The test the phone subagent wrote. */
const SPEC_WRITTEN = [
  "new file",
  "@@ -0,0 +1,5 @@",
  '+ import { test, expect } from "@playwright/test";',
  "+ ",
  '+ test("an old slug redirects once", async ({ page }) => {',
  '+   expect((await page.goto("/p/cafe-creme"))?.url()).toMatch(/cafe-creme-tee$/);',
  "+ });",
].join("\n");

// The thread's subagents, by the tool-use id of the call that sent each.
const EXPLORE = "toolu_mock_explore";
const PHONE = "toolu_mock_phone";

/** What a subagent of the thread did, as subagent_transcript would read it
 *  from its own log. Paths are left relative, as a subagent often says them. */
export async function mockSubagent(call: string): Promise<Transcript | null> {
  await new Promise((r) => setTimeout(r, 120));
  const at = Math.floor(Date.now() / 1000);
  const entry = (n: number, ago: number, kind: Entry["kind"], text: string, steps: TStep[] = [], thought?: Entry["thought"]): Entry => ({
    n,
    kind,
    text,
    at: at - Math.round(ago * 60),
    steps,
    ...(thought ? { thought } : {}),
  });
  const did = (tool: string, target: string, ok: boolean | null = true): TStep => ({ tool, target, ok });
  if (call === EXPLORE)
    return {
      dropped: 0,
      entries: [
        entry(
          0,
          183.5,
          "you",
          "Find every place in this repo that builds a product URL or a slug from a product name. Give file paths and line numbers, and say which ones don't go through `slugify`.",
        ),
        entry(
          1,
          183.4,
          "steps",
          "",
          [
            did("Grep", "slugify"),
            did("Grep", "encodeURIComponent\\(p(roduct)?\\.name"),
            did("Glob", "src/routes/**/*.ts"),
            did("Read", "src/catalog/slug.ts"),
            did("Read", "src/routes/product.ts"),
            did("Read", "src/routes/sitemap.ts"),
          ],
          { secs: 3, text: "Start with the helper's callers, then anything that builds a URL by hand from the name." },
        ),
        entry(
          2,
          182.9,
          "claude",
          "Three places build a product URL:\n\n1. `src/catalog/slug.ts:1` makes the slug with `slugify`.\n2. `src/routes/product.ts:14` looks a product up by that slug.\n3. `src/routes/sitemap.ts:28` builds `/p/${encodeURIComponent(p.name)}` by hand. It skips `slugify`, so for a name outside ASCII the sitemap links to a page that doesn't exist.\n\nNothing else lower-cases product names.",
        ),
      ],
    };
  if (call === PHONE)
    return {
      dropped: 0,
      entries: [
        entry(0, 111, "you", "Open http://localhost:5173/p/cafe-creme on a throttled iPhone 13 profile and check it lands on /p/cafe-creme-tee with one 301. Report the redirect chain and the time to first paint."),
        entry(1, 110.8, "steps", "", [
          // Named relatively: the turn's files count it with the rest.
          { ...did("Write", "e2e/old-slug.spec.ts"), detail: SPEC_WRITTEN },
          did("Bash", "npx playwright test e2e/old-slug.spec.ts --project='iPhone 13 slow 4G'"),
          did("Read", "test-results/old-slug/trace.json"),
        ]),
        entry(
          2,
          110.2,
          "claude",
          "One redirect: `/p/cafe-creme` answered **301** to `/p/cafe-creme-tee`, which answered 200. First paint came 1.9s after the request on the slow profile, about the same as a page with no redirect.",
        ),
      ],
    };
  return null;
}

/** Cards for the thread's GitHub links, as link_preview.rs would make them. */
export async function mockLinkPreview(url: string): Promise<LinkPreview | null> {
  await new Promise((r) => setTimeout(r, 150));
  if (url.endsWith("/pull/221"))
    return {
      kind: "github",
      title: "Keep letters outside ASCII in product slugs",
      description: "Slugs spell out letters with a common ASCII spelling and keep the rest. Old slugs redirect with a 301.",
      site: "example/storefront",
      state: "draft",
      number: 221,
      author: "shop-dev",
    };
  if (url.endsWith("/issues/214"))
    return {
      kind: "github",
      title: "Cyrillic product names make empty slugs",
      description: "A product named Футболка gets the slug item-1 and its page can't be shared.",
      site: "example/storefront",
      state: "open",
      number: 214,
      author: "catalog-team",
    };
  return null;
}

/** The checkout's files and skills, for the reply box's pickers. */
export async function mockPickables() {
  const files = [
    "README.md",
    "package.json",
    "tsconfig.json",
    "docs/shots/phone.png",
    "docs/shots/slug-after.png",
    "docs/shots/slug-before.png",
    "src/catalog/index.ts",
    "src/catalog/old-slugs.ts",
    "src/catalog/product.ts",
    "src/catalog/products.ts",
    "src/catalog/slug.test.ts",
    "src/catalog/slug.ts",
    "src/catalog/transliterate.ts",
    "src/cart/retry.ts",
    "src/cart/sync.test.ts",
    "src/cart/sync.ts",
    "src/routes/product.ts",
    "src/routes/sitemap.ts",
    "src/search/analyzer.ts",
    "src/search/index.ts",
  ];
  const skills = [
    { name: "release-notes", description: "Write the release notes for what's merged since the last tag", skill: true },
    { name: "seed-catalog", description: "Fill the local database with sample products", skill: true },
  ];
  return { files, skills };
}

