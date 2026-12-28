// A lead's suggested bigger task through the app's own runners
// (support/leadApp.mjs): a draft in every copy, nothing in a plan until it's
// added, added and told once, and read by the lead's machine's server too.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pcServe, settled, start } from './support/leadApp.mjs';

const TASK = 'ASK task Carts: nobody loses their cart | agent: Find why | you: Try it';
const STEP = 'ASK step Carts: agent: Say when a sync gave up | before: Try it | why: It drops updates.';
const drafts = (x) => x.m.openAsks('L', 'p', x.m.getState(), x.m.leadActs());
const spaces = (x) => x.m.getState().prefs.workspaces;
const names = (x) => spaces(x)[0].plan.map((s) => s.text);
const count = (text, part) => text.split(part).length - 1;

test('a suggested task is a draft until you add it, then it is under the project once, and the lead hears of it once', async () => {
  const app = await start({ level: 2 });
  app.says(`It's big, so I'd split it.\n${TASK}`);
  await app.rests();
  const [open] = drafts(app);
  assert.equal(open.ask.name, 'Carts');
  assert.equal(spaces(app), undefined);

  const ids = await Promise.all([app.m.answerPlan('L', 'p', open, open.ask), app.m.answerPlan('L', 'p', open, open.ask)]);
  await settled();
  assert.equal(ids[0], ids[1]);
  assert.equal(spaces(app).length, 1);
  assert.deepEqual([spaces(app)[0].name, spaces(app)[0].repo, names(app), typeof spaces(app)[0].active], ['Carts', '/r', ['Find why', 'Try it'], 'number']);
  assert.deepEqual(drafts(app), []);
  assert.equal(count(app.did().join('\n'), 'the user added your bigger task "Carts"'), 1);
  // And it can see where it stands.
  await app.later(5_000);
  assert.equal(app.record().roster, '[observatory] bigger tasks: "Carts" (goal: nobody loses their cart): 0 of 2 done; left: Find why [agent, now, not sent yet]; Try it [the user]');
});

test('no thanks changes nothing and tells the lead; suggested again, it is asked again', async () => {
  const app = await start({ level: 2 });
  app.says(TASK);
  await app.rests();
  assert.equal(await app.m.answerPlan('L', 'p', drafts(app)[0], null), null);
  assert.equal(spaces(app), undefined);
  assert.deepEqual(drafts(app), []);
  assert.match(app.did().join('\n'), /the user said no to your bigger task "Carts"/);
  app.works();
  app.told('Smaller, please');
  app.says(TASK);
  await app.rests();
  assert.equal(drafts(app).length, 1);
});

test('a step goes in before the one it names, as you changed it, and one for a task that is not there is refused', async () => {
  const app = await start({ level: 2 });
  app.says(STEP);
  await app.rests();
  assert.deepEqual(drafts(app), []);
  assert.match(app.did().join('\n'), /refused ASK step Carts: .*there's no bigger task called "Carts"/);
  app.works();
  app.told('Start with the whole of it');
  app.says(TASK);
  await app.rests();
  await app.later(5_000);
  await app.m.answerPlan('L', 'p', drafts(app)[0], drafts(app)[0].ask);
  app.works();
  app.told('Anything missing?');
  app.says(STEP);
  await app.rests();
  await app.later(5_000);
  const [open] = drafts(app);
  await app.m.answerPlan('L', 'p', open, { ...open.ask, step: { owner: 'work', text: 'Say it in the cart' } });
  assert.deepEqual(names(app), ['Find why', 'Say it in the cart', 'Try it']);
  assert.match(app.did().join('\n'), /added your step for "Carts": Say when a sync gave up \(your ASK\), with changes/);
});

test("the lead's machine's server puts a suggestion to you in the app, and knows the workspaces the app told it of", async () => {
  const serve = pcServe();
  const app = await start({ level: 2, serve });
  const pc = await start({ beside: app, hand: true, storage: new Map() });
  await app.later(10_000);
  pc.says(TASK);
  for (const c of [app, pc]) await c.rests();
  await app.later(11_000);
  assert.equal(spaces(app), undefined);
  // Decided by one of them, once.
  assert.equal(app.record().asks.length, 1);
  await app.later(11_000);
  const [open] = drafts(app);
  await app.m.answerPlan('L', 'p', open, open.ask);
  assert.deepEqual(names(app), ['Find why', 'Try it']);
  await app.m.tellHands();
  await pc.later(5_000);
  assert.deepEqual(names(pc), ['Find why', 'Try it']);
  for (const c of [app, pc]) c.works();
  pc.says(STEP);
  for (const c of [app, pc]) await c.rests();
  await app.later(11_000);
  await app.later(11_000);
  assert.deepEqual(drafts(app).map((d) => d.ask.step.text), ['Say when a sync gave up']);
  assert.deepEqual(names(app), ['Find why', 'Try it']);
});
