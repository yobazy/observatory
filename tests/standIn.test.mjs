import test from "node:test";
import assert from "node:assert/strict";
import { standIn } from "../src/nebula/standIn.ts";

const tick = () => new Promise((r) => setImmediate(r));

/** A stand-in whose picture arrives when the test says. */
function setup(t) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const shown = [];
  const arrive = [];
  const s = standIn(
    () => new Promise((done, fail) => arrive.push({ done, fail })),
    async (picture) => void shown.push(picture),
    600,
  );
  const cover = () => {
    const c = { hidden: false };
    void s.cover().then(() => (c.hidden = true));
    return c;
  };
  return { s, shown, arrive, cover };
}

test("the page isn't hidden before a slow picture of it is up", async (t) => {
  const { shown, arrive, cover } = setup(t);
  const page = cover();
  t.mock.timers.tick(450);
  await tick();
  assert.equal(page.hidden, false);
  arrive[0].done("page");
  await tick();
  assert.deepEqual(shown, ["page"]);
  assert.equal(page.hidden, true);
});

test("a picture later than the wait still goes up", async (t) => {
  const { shown, arrive, cover } = setup(t);
  const page = cover();
  t.mock.timers.tick(600);
  await tick();
  assert.equal(page.hidden, true);
  arrive[0].done("page");
  await tick();
  assert.deepEqual(shown, ["page"]);
});

test("a picture for a menu that has closed never goes up, even with another open", async (t) => {
  const { s, shown, arrive, cover } = setup(t);
  cover();
  s.uncover();
  cover();
  arrive[0].done("old");
  await tick();
  assert.deepEqual(shown, []);
  arrive[1].done("new");
  await tick();
  assert.deepEqual(shown, ["new"]);
});

test("a picture that fails lets the page be hidden at once", async (t) => {
  const { shown, arrive, cover } = setup(t);
  const page = cover();
  arrive[0].fail(new Error("no webview"));
  await tick();
  assert.equal(page.hidden, true);
  assert.deepEqual(shown, []);
});
