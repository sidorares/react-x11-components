// What a page's `Request`, `Response` and `fetch` are handed and hand back.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { Html, preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { h } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

/** What an async function's source comes to in a page. */
async function inPage(source: string): Promise<unknown> {
  const logs: string[] = [];
  await renderX11(
    h(Html, {
      source: `<!doctype html><body><script>
        (async () => {${source}})().then(
          (value) => console.log('said: ' + JSON.stringify(value)),
          (error) => console.log('said: ' + JSON.stringify(String(error))));
      <\/script>`,
      partial: false,
      baseUrl: 'https://app.example/',
      scripts: {
        log: (_level, text) => void logs.push(text),
        fetch: async (request) => ({
          url: request.url,
          status: 206,
          statusText: '',
          redirected: false,
          headers: [],
          body: 'part',
        }),
      },
    }),
    { backend: 'mock' as const },
  );
  for (const end = Date.now() + 8000; ;) {
    const found = logs.find((line) => line.startsWith('said: '));
    if (found) return JSON.parse(found.slice(6));
    assert.ok(Date.now() < end, logs.join('\n'));
    await act(() => new Promise((r) => setTimeout(r, 5)));
  }
}

test("a request's signal is its own, which follows the one it was given", async () => {
  assert.deepEqual(
    await inPage(`
      const controller = new AbortController();
      const first = new Request('/a', { signal: controller.signal });
      const second = new Request(first);
      const free = new Request(first, { signal: null });
      const own = first.signal !== controller.signal &&
        first.signal === first.signal && second.signal !== first.signal;
      controller.abort('why');
      return [own, first.signal.reason, second.signal.aborted, free.signal.aborted];`),
    [true, 'why', true, false],
  );
});

test("a cloned response's chunks stand where they stood in their buffers", async () => {
  assert.deepEqual(
    await inPage(`
      const chunk = new Uint8Array([1, 2, 3, 4]).subarray(1, 3);
      const response = new Response(new ReadableStream({
        start(c) { c.enqueue(chunk); c.close(); },
      }));
      const copy = response.clone();
      const { value } = await copy.body.getReader().read();
      return [value.byteOffset, [...value], value.buffer === chunk.buffer];`),
    [1, [2, 3], false],
  );
});

test('a body an abort errored says so each time it is read', async () => {
  assert.deepEqual(
    await inPage(`
      const errored = new Response(new ReadableStream({
        start(c) { c.error(new DOMException('gone', 'AbortError')); },
      }));
      const read = () => errored.text().then(() => 'read', (e) => e.name);
      const taken = new Response('a');
      await taken.text();
      return [await read(), await read(), await taken.text().catch((e) => e.name)];`),
    ['AbortError', 'AbortError', 'TypeError'],
  );
});

test('a cache keeps no part of a response, one it cannot read the status of among them', async () => {
  assert.deepEqual(
    await inPage(`
      const cache = await caches.open('a');
      const got = await fetch('https://other.example/', { mode: 'no-cors' });
      const refused = await cache.put('/a', got).then(() => 'kept', (e) => e.name);
      return [got.type, got.status, refused, (await cache.keys()).length];`),
    ['opaque', 0, 'TypeError', 0],
  );
});
