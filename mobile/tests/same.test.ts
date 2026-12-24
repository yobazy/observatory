// What keeps rows from being drawn again: plain data that says the same is
// the same object, and only what changed is new.
import { describe, expect, it } from "vitest";
import { keep, keepEach, keepValues, same, sameProps } from "@/lib/same";

describe("same", () => {
  it("compares plain data by what it says, keys in any order", () => {
    expect(same({ a: 1, b: [{ c: "x" }] }, { b: [{ c: "x" }], a: 1 })).toBe(true);
    expect(same({ a: 1 }, { a: 1, b: undefined })).toBe(false);
    expect(same([1, 2], [1, 2, 3])).toBe(false);
    expect(same([], {})).toBe(false);
    expect(same(null, {})).toBe(false);
  });

  it("never calls two maps, dates or functions the same unless they're one", () => {
    expect(same(new Map([[1, 2]]), new Map([[1, 3]]))).toBe(false);
    expect(same(new Date(1), new Date(2))).toBe(false);
    expect(same(() => 1, () => 1)).toBe(false);
    const f = () => 1;
    expect(sameProps({ f, x: { y: 1 } }, { f, x: { y: 1 } })).toBe(true);
  });

  it("says changed, not the same, past the depth it looks", () => {
    const deep = (n: number): unknown => (n ? { x: deep(n - 1) } : { v: 1 });
    expect(same(deep(3), deep(3))).toBe(true);
    expect(same(deep(20), deep(20))).toBe(false);
  });
});

describe("keeping", () => {
  const key = (r: { id: string }) => r.id;

  it("hands back the old object, else the new", () => {
    const was = { a: [1] };
    expect(keep(was, { a: [1] })).toBe(was);
    expect(keep(was, { a: [2] })).not.toBe(was);
    expect(keep(undefined, was)).toBe(was);
  });

  it("keeps each row that says the same through moves, and the whole list when all do", () => {
    const was = [{ id: "a", n: 1 }, { id: "b", n: 1 }];
    expect(keepEach(was, [{ id: "a", n: 1 }, { id: "b", n: 1 }], key)).toBe(was);
    const now = keepEach(was, [{ id: "c", n: 9 }, { id: "a", n: 1 }, { id: "b", n: 2 }], key);
    expect(now[1]).toBe(was[0]);
    expect(now[2]).toEqual({ id: "b", n: 2 });
    // Only the order changed: a new list of the same rows.
    const turned = keepEach(was, [{ id: "b", n: 1 }, { id: "a", n: 1 }], key);
    expect(turned).not.toBe(was);
    expect(turned[0]).toBe(was[1]);
  });

  it("does the same for a record", () => {
    const was = { pc: [1], mac: [2] };
    expect(keepValues(was, { pc: [1], mac: [2] })).toBe(was);
    const now = keepValues(was, { pc: [1], mac: [3] });
    expect(now.pc).toBe(was.pc);
    expect(keepValues(was, { pc: [1] })).toEqual({ pc: [1] });
  });
});
