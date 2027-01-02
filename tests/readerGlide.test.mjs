// Sample each handoff before paint, even on a slow machine.
import assert from 'node:assert/strict';
import test from 'node:test';
import { openPage, src } from './support/page.mjs';

const PAGE = `
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { useRef } from 'react';
import { useGlide } from '${src}components/useGlide.ts';
import { EntryRow } from '${src}components/reader/ReaderRows.tsx';
import { Sending, Working } from '${src}components/ReaderArrival.tsx';
import '${src}styles.css';
import '${src}components/chatBubbles.css';
function Chat({ step, width = 420, working = true, text = "Can we stop here?" }) {
  const log = useRef(null);
  useGlide(log, () => { log.current.scrollTop = log.current.scrollHeight }, true, "chat", [step]);
  return <div className="reader is-bubbles" style={{width, "--rd-hue": 26}}>
    <div ref={log} style={{height:460,overflow:"auto"}}>
      <div className="rd-col">
        <div style={{height:540}}>Earlier</div>
        {step === 1 && <Sending bubbles out={{text, at:12, sent:true}} agent={{id:"a",name:"Sync Retry Backoff",alive:true}}/>}
        {step >= 2 && <EntryRow bubbles agentId="a" glide="sent-12" entry={{kind:"you", text, at:1, n:1}}/>}
        {step === 2 && <Working show bubbles grows={working} text={working ? "Reading design-review-schedule.md" : "Getting ready"} arrival={{}} since={Date.now()}/>}
        {step === 3 && <div className="rd-reply is-new"><p>We can stop here.</p></div>}
      </div>
    </div>
  </div>;
}
const root = createRoot(document.getElementById("root"));
window.step = (step, options) => flushSync(() => root.render(<Chat step={step} {...options}/>));
step(0);
`;

test('sending, delivery and the reply keep the same line breaks and leave whole words visible', async t => {
  const { page, ready } = await openPage(t, PAGE);
  await ready(page.locator('.rd-col'));
  const result = await page.evaluate(() => {
    const width = () => document.querySelector('.rd-you').offsetWidth;
    window.step(1);
    const start = width();
    for (const a of document.getAnimations()) a.currentTime = 100;
    const moving = width();
    const top = () => document.querySelector('.rd-you').getBoundingClientRect().top;
    const before = top();
    window.step(2);
    const delivered = width();
    const distance = Math.abs(top() - before);
    window.step(3);
    const reply = document.querySelector('.rd-reply');
    return { continuous: distance < 1, sameWidth: start === moving && moving === delivered, clips: [reply, reply.firstChild].map(e => getComputedStyle(e).clipPath) };
  });
  assert.deepEqual(result, { continuous: true, sameWidth: true, clips: ['none', 'none'] });
});

test('a working line that joins mid-send stays below the outgoing bubble', async t => {
  const { page, ready } = await openPage(t, PAGE);
  await ready(page.locator('.rd-col'));
  for (const width of [450, 320]) {
    const gaps = await page.evaluate(width => {
      const text = Array.from({ length: 10 }, (_, i) => 'Check the schedule ' + (i + 1)).join('\n');
      const options = { text, width, working: width === 450 };
      window.step(0, options);
      for (const a of document.getAnimations()) if (Number.isFinite(a.effect.getComputedTiming().endTime)) a.finish();
      window.step(1, options);
      for (const a of document.getAnimations()) a.currentTime = 83;
      window.step(2, options);
      const runs = document.getAnimations().map(a => [a, a.currentTime]);
      return [0, 50, 117, 180, 300, 530].map(ms => {
        for (const [a, start] of runs) a.currentTime = start + ms;
        return Math.round(document.querySelector('.rd-pill-row').getBoundingClientRect().top -
          document.querySelector('.rd-you').getBoundingClientRect().bottom);
      });
    }, width);
    assert.ok(gaps.every(g => g > 0), `${width}px gaps: ${gaps}`);
  }
});
