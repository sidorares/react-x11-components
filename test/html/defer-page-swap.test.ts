// `NavigateEvent.deferPageSwap()`: a navigation to another document that leaves
// this one only once the page is ready.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { Html, preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { h } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

/** A page whose script may say `say(…)`: what it said, and where it went, in
 *  the order the two came. */
async function page(script: string) {
  const heard: string[] = [];
  await renderX11(
    h(Html, {
      source: `<!doctype html><body><script>
        const say = (text) => console.log(text);
        ${script}
      <\/script>`,
      partial: false,
      baseUrl: 'https://app.example/',
      scripts: {
        log: (_level, text) => void heard.push(text),
        navigate: (url) => void heard.push(`went ${url}`),
      },
    }),
    { backend: 'mock' as const },
  );
  return async (last: string) => {
    for (const end = Date.now() + 8000; !heard.includes(last);) {
      assert.ok(Date.now() < end, `no ${last}, in:\n${heard.join('\n')}`);
      await act(() => new Promise((r) => setTimeout(r, 5)));
    }
    return heard;
  };
}

test('a navigation to another document waits for every handler that defers it', async () => {
  const until = await page(`
    navigation.onnavigate = (e) => {
      for (const ms of [20, 40]) {
        e.deferPageSwap({ handler: () => new Promise((go) => setTimeout(() => {
          say('ready ' + ms);
          go();
        }, ms)) });
      }
      say('asked');
    };
    onload = () => setTimeout(() => (location.href = '/next'), 0);`);
  assert.deepEqual(await until('went https://app.example/next'), [
    'asked',
    'ready 20',
    'ready 40',
    'went https://app.example/next',
  ]);
});

test('a navigation within the document, and one no longer asked about, defer nothing', async () => {
  const until = await page(`
    navigation.onnavigate = (e) => {
      const tried = (when) => {
        try { e.deferPageSwap({ handler() {} }); say(when + ' none'); }
        catch (error) { say(when + ' ' + error.name); }
      };
      tried('during');
      setTimeout(() => { tried('after'); say('end'); }, 0);
    };
    onload = () => setTimeout(() => (location.hash = 'a'), 0);`);
  assert.deepEqual(
    (await until('end')).filter((line) => !line.startsWith('went')),
    ['during InvalidStateError', 'after InvalidStateError', 'end'],
  );
});

test('a handler that rejects has the navigation go on at once, and one to another origin is never deferred', async () => {
  const until = await page(`
    navigation.onnavigate = (e) => {
      try {
        e.deferPageSwap({ handler: () => new Promise(() => {}) });
        e.deferPageSwap({ handler: () => Promise.reject() });
      } catch (error) { say(error.name); }
    };
    onload = () => setTimeout(() => (location.href = '/next'), 0);`);
  assert.deepEqual(await until('went https://app.example/next'), [
    'went https://app.example/next',
  ]);
  const away = await page(`
    navigation.onnavigate = (e) => {
      try { e.deferPageSwap({ handler() {} }); } catch (error) { say(error.name); }
    };
    onload = () => setTimeout(() => (location.href = 'https://b.example/'), 0);`);
  assert.deepEqual(await away('went https://b.example/'), [
    'SecurityError',
    'went https://b.example/',
  ]);
});
