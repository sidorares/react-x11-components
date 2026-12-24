// `<Html scripts>` and the Web Speech API: synthesis runs an utterance
// through the queue and speaks it through nothing, and recognition, with no
// recognizer, ends in an error.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { Html, preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { h } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

async function page(markup: string, url = 'https://example.test/page.html') {
  const logs: string[] = [];
  await renderX11(
    h(Html, {
      source: `<!doctype html><html><body>${markup}</body></html>`,
      partial: false,
      baseUrl: url,
      scripts: {
        log: (level: string, text: string) =>
          void logs.push(`${level}: ${text}`),
      },
    }),
    { backend: 'mock' },
  );
  return {
    logs,
    async until(prefix: string) {
      const end = Date.now() + 5000;
      const found = () => logs.find((l) => l.startsWith(`log: ${prefix}`));
      while (!found() && Date.now() < end) {
        await act(() => new Promise((r) => setTimeout(r, 5)));
      }
      const line = found();
      assert.ok(line, `no "${prefix}" in:\n${logs.join('\n')}`);
      return line.slice(`log: ${prefix}`.length).trim();
    },
  };
}

test('a first utterance with no activation behind it is refused', async () => {
  const shown = await page(`<script>
    const u = new SpeechSynthesisUtterance('hi');
    u.onerror = (e) => console.log('refused', e.error, e instanceof SpeechSynthesisErrorEvent);
    u.onstart = () => console.log('started');
    speechSynthesis.speak(u);
    console.log('voices', speechSynthesis.getVoices().length, u.text, u.voice, u.rate);
  </script>`);
  assert.equal(await shown.until('voices'), '0 hi null 1');
  assert.equal(await shown.until('refused'), 'not-allowed true');
  assert.equal(
    shown.logs.some((l) => l.includes('started')),
    false,
  );
});

test('recognition ends in an error, and nothing is available on the device', async () => {
  const shown = await page(`<script>
    const r = new SpeechRecognition();
    const events = [];
    r.onerror = (e) => events.push('error:' + e.error);
    r.onend = () => { events.push('end'); console.log('events', events.join(' ')); };
    r.start();
    try { r.start(); } catch (e) { console.log('again', e.name); }
    SpeechRecognition.available({ langs: ['en-US'] }).then((v) => console.log('available', v));
    SpeechRecognition.available({ langs: [''] }).catch((e) => console.log('tag', e.name));
    const list = new SpeechGrammarList();
    list.addFromString('a', 0.5);
    console.log('grammars', list.length, list.item(0).weight, list.item(1));
  </script>`);
  assert.equal(await shown.until('again'), 'InvalidStateError');
  assert.equal(await shown.until('events'), 'error:service-not-allowed end');
  assert.equal(await shown.until('available'), 'unavailable');
  assert.equal(await shown.until('tag'), 'SyntaxError');
  assert.equal(await shown.until('grammars'), '1 0.5 null');
});

test('recognition is a secure context’s alone, and synthesis is anyone’s', async () => {
  const shown = await page(
    `<script>console.log('insecure', typeof SpeechRecognition, typeof speechSynthesis.speak);</script>`,
    'http://example.test/page.html',
  );
  assert.equal(await shown.until('insecure'), 'undefined function');
});
