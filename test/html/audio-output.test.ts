// <Html scripts>' Audio Output Devices API (a media element's `sinkId` and
// `setSinkId`, in `src/html/scripts/dom.ts`): the output it plays on already
// is chosen as it is asked, and a document `speaker-selection` is not
// allowed in chooses none, each settled at once.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { Html, preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { FONTS, PAGE, h } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

/** Whether `setSinkId` settled before a promise already rejected, and how,
 *  on a page with these response headers. */
async function settles(
  sink: string,
  headers: [string, string][] = [],
  of = 'new Audio()',
): Promise<string> {
  const logs: string[] = [];
  const result = await renderX11(
    h(Html, {
      source: `<!doctype html><script>
        Promise.race([
          ${of}.setSinkId(${JSON.stringify(sink)}),
          Promise.reject(new Error('later')),
        ]).then(
          function () { console.log('out ok'); },
          function (e) { console.log('out ' + (e.name === 'Error' ? e.message : e.name)); });
      </script>`,
      partial: false,
      baseUrl: PAGE,
      scripts: {
        log: (level: string, text: string) => void logs.push(text),
        headers,
      },
    }),
    FONTS ? { width: 200, height: 120, fonts: FONTS } : { backend: 'mock' },
  );
  const end = Date.now() + 5000;
  while (!logs.some((l) => l.startsWith('out ')) && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  result.unmount();
  const line = logs.find((l) => l.startsWith('out '));
  assert.ok(line, `no answer in:\n${logs.join('\n')}`);
  return line.slice(4);
}

test('setSinkId of the output it plays on already resolves at once', async () => {
  assert.equal(await settles(''), 'ok');
  // another output is the host's to find, and so not settled at once
  assert.equal(await settles('elsewhere'), 'later');
});

test("setSinkId is refused at once where the document may not use 'speaker-selection'", async () => {
  assert.equal(
    await settles('', [['permissions-policy', 'speaker-selection=()']]),
    'NotAllowedError',
  );
});

test("an AudioContext's setSinkId is refused where the document may not use 'speaker-selection'", async () => {
  // WPT's speaker-selection-disabled-by-permissions-policy: the context's
  // setSinkId asked no policy, and answered NotFoundError for its device
  assert.equal(
    await settles(
      'fake_device_id',
      [['permissions-policy', 'speaker-selection=()']],
      'new AudioContext()',
    ),
    'NotAllowedError',
  );
});
