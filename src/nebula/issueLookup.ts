// The app's side of starting a task from GitHub (issues.ts): gh.rs's lookups,
// or invented ones in the browser preview so the list can be seen.
import { invoke } from "@tauri-apps/api/core";
import { isPreview } from "./client";
import { getState } from "./store";
import { closingRefs, type GhItem, type GhItemDetail, type IssueQuery, type ItemKind } from "./issues";
import type { Worktree } from "./types";

const MOCK_REPO = "https://github.com/acme/storefront";
const mock = (kind: ItemKind, number: number, title: string, updatedAt: string, isDraft = false): GhItem => ({
  kind,
  number,
  title,
  url: `${MOCK_REPO}/${kind === "pr" ? "pull" : "issues"}/${number}`,
  state: "OPEN",
  isDraft,
  updatedAt,
});
const MOCK_ITEMS: GhItem[] = [
  mock("issue", 214, "Checkout rejects names with Cyrillic letters", "2026-03-04T09:00:00Z"),
  mock("pr", 221, "Accept any letters in the name fields", "2026-03-04T08:00:00Z", true),
  mock("issue", 198, "Cart badge shows the old count after removing an item", "2026-03-02T15:00:00Z"),
  mock("issue", 187, "Search facets reset when going back", "2026-02-27T11:00:00Z"),
];
const MOCK_BODY =
  "Entering a name like Ольга in the checkout form shows \"Please enter a valid name\".\n\n" +
  "Steps:\n1. Add anything to the cart\n2. Go to checkout\n3. Type a name with Cyrillic letters\n\n" +
  "Expected: the order goes through.";

const wait = <T>(v: T) => new Promise<T>((r) => setTimeout(() => r(v), 400));

/** Issues and pull requests for what the task box asks, from the repo at `path`. */
export function findItems(path: string, query: IssueQuery): Promise<GhItem[]> {
  if (!isPreview()) return invoke<GhItem[]>("gh_issue_find", { path, query });
  if (query.kind === "number") {
    const hit = MOCK_ITEMS.find((i) => i.number === query.number);
    return hit ? wait([hit]) : wait(null).then(() => Promise.reject(new Error(`No issue or pull request #${query.number} here`)));
  }
  if (query.kind === "link") return wait(MOCK_ITEMS.filter((i) => query.url.startsWith(i.url)));
  const words = query.text.toLowerCase().split(/\s+/).filter(Boolean);
  return wait(MOCK_ITEMS.filter((i) => words.every((w) => i.title.toLowerCase().includes(w))));
}

/** The picked one in full: its body and last few comments. */
export function itemDetail(path: string, item: GhItem): Promise<GhItemDetail> {
  if (!isPreview()) return invoke<GhItemDetail>("gh_issue_detail", { path, url: item.url, kind: item.kind });
  return wait({
    ...item,
    body: MOCK_BODY,
    comments: [{ author: "sam", body: "Same with Greek letters. The pattern only allows A to Z." }],
    commentCount: 1,
  });
}

/** The owner/repo a pull request from `path` goes to, or null. */
function repoSlug(path: string): Promise<string | null> {
  if (isPreview()) return Promise.resolve("acme/storefront");
  return invoke<string | null>("gh_repo_slug", { path }).catch(() => null);
}

/** What a pull request from `wt` closes: the issues its threads were
 *  started from. Asks gh for the repo only when there are some. */
export async function closingRefsFor(wt: Worktree): Promise<string[]> {
  const urls = Object.values(getState().agents)
    .filter((a) => a.worktree_id === wt.id && a.issue_url)
    .map((a) => a.issue_url);
  if (!closingRefs(urls, null).length) return [];
  return closingRefs(urls, await repoSlug(wt.path));
}
