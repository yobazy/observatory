// Sample each handoff before paint, even on a slow machine.
import assert from 'node:assert/strict';
import test from 'node:test';
import { openPage, src } from './support/page.mjs';

const PAGE = `
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { useRef } from 'react';
import { useGlide } from '${src}components/useGlide.ts';
import { Sending } from '${src}components/ReaderArrival.tsx';
import '${src}styles.css';
import '${src}components/chatBubbles.css';
const out = { text: "Can we stop here?", at: 12, sent: true };
function Chat({ step }) {
  const log = useRef(null);
  useGlide(log, () => { log.current.scrollTop = log.current.scrollHeight }, true, "chat", [step]);
  return <div className="reader is-bubbles" style={{width:420}}>
    <div ref={log} style={{height:320,overflow:"auto"}}>
      <div className="rd-col">
        <div style={{height:400}}>Earlier</div>
        {step === 1 && <Sending bubbles out={out} agent={{id:"a",name:"Sync Retry Backoff",alive:true}}/>}
        {step >= 2 && <div className="rd-you" data-glide="sent-12">{out.text}</div>}
        {step === 2 && <div data-glide="waiting">Thinking</div>}
        {step === 3 && <div className="rd-reply is-new"><p>We can stop here.</p></div>}
      </div>
    </div>
  </div>;
}
const root = createRoot(document.getElementById("root"));
window.step = step => flushSync(() => root.render(<Chat step={step}/>));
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
