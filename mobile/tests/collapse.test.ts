import { describe, expect, it } from "vitest";
import { FIRST_THREADS, isCollapsed, readFolded, setAll, setCollapsed, visibleRows } from "@/nebula/collapse";

const at = (hostId: string, projectId: string) => ({ hostId, hostName: hostId, projectId, name: "garden", path: `/${hostId}/garden`, online: true });
const local = { key: "local:pc:p1", locations: [at("pc", "p1")] };
// The same project once its origin is known, and found on the Mac too.
const grouped = { key: "github:acme/garden", locations: [at("pc", "p1"), at("mac", "m7")] };

describe("folding a project on Projects", () => {
  it("stays folded when its key changes from local: to GitHub's, and opens everywhere", () => {
    const folded = setCollapsed(new Set(), local, true);
    expect(isCollapsed(folded, grouped)).toBe(true);
    const opened = setCollapsed(folded, grouped, false);
    expect(isCollapsed(opened, grouped)).toBe(false);
    expect(isCollapsed(opened, local)).toBe(false);
    expect([...opened]).toEqual([]);
  });

  it("collapse all and expand all, and the stored set read back", () => {
    const all = setAll([local, grouped], true);
    expect(isCollapsed(all, local) && isCollapsed(all, grouped)).toBe(true);
    expect(setAll([local, grouped], false).size).toBe(0);
    expect(readFolded(JSON.stringify([...all]))).toEqual(all);
    expect(readFolded("{nope")).toEqual(new Set());
    expect(readFolded('["a", 3]')).toEqual(new Set(["a"]));
  });

  it("an open project shows its first threads and how many more; folded none; a search every match", () => {
    const rows = Array.from({ length: 13 }, (_, i) => i);
    expect(visibleRows(rows, { collapsed: false, searching: false, showAll: false })).toEqual({ rows: rows.slice(0, FIRST_THREADS), more: 5 });
    expect(visibleRows(rows, { collapsed: false, searching: false, showAll: true })).toEqual({ rows, more: 0 });
    expect(visibleRows(rows.slice(0, FIRST_THREADS), { collapsed: false, searching: false, showAll: false }).more).toBe(0);
    expect(visibleRows(rows, { collapsed: true, searching: false, showAll: false })).toEqual({ rows: [], more: 0 });
    expect(visibleRows(rows, { collapsed: true, searching: true, showAll: false })).toEqual({ rows, more: 0 });
  });
});
