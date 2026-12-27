// What a worker's own script is asked for as, and where it may come from
// (HTML 8.1.4.2, "fetch a classic worker script" and "fetch a single module
// script"): a `same-origin` request, a module's as much as a classic one's,
// at every redirect. WPT's workers/same-origin-check.sub.html and
// fetch/metadata/generated/worker-dedicated-constructor are the check.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { act, cleanup } from 'react-x11/test';

import { preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import type { FetchRequest } from '../../src/html/scripts/host.js';
import { scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

/** Where each script redirects to, by its file's name. */
const REDIRECTS: Record<string, string[]> = {
  'away.js': ['https://other.test/w.js'],
  'round.js': ['https://other.test/r.js', '/home.js'],
  'near.js': ['/home.js'],
};

for (const asks of [true, false]) {
  test(`a worker's script that a redirect takes to another origin is its error, ${asks ? 'and is not asked for there' : 'where the network asks nothing of a hop as well'}`, async () => {
    const asked: FetchRequest[] = [];
    const sent: string[] = [];
    const logs: string[] = [];
    const page = await scriptedPage(
      `<script>
        const told = [];
        const cases = [];
        for (const type of ['classic', 'module']) {
          for (const file of ['home.js', 'near.js', 'away.js', 'round.js']) cases.push([type, file]);
        }
        cases.forEach(([type, file], i) => {
          const done = (how) => {
            told[i] = how;
            if (Object.keys(told).length === cases.length) console.log('out ' + told.join('|'));
          };
          const w = new Worker('/' + file, { type });
          w.onmessage = () => done('ran');
          w.onerror = () => done('error');
        });
      </script>`,
      0,
      {},
      1,
      '<!doctype html>',
      {},
      {
        scripts: {
          log: (level: string, text: string) =>
            void logs.push(`${level}: ${text}`),
          fetch: async (request: FetchRequest) => {
            asked.push(request);
            let url = request.url;
            sent.push(url);
            for (const to of REDIRECTS[url.split('/').pop()!] ?? []) {
              url = new URL(to, request.url).href;
              if (asks && request.nextHop && request.nextHop(url) === null) {
                throw new TypeError('Failed to fetch');
              }
              sent.push(url);
            }
            return {
              url,
              status: 200,
              statusText: 'OK',
              redirected: url !== request.url,
              headers: [
                ['content-type', 'text/javascript'],
                ['access-control-allow-origin', '*'],
              ],
              body: 'postMessage(1)',
            };
          },
        },
      },
    );
    const out = (): string | undefined =>
      logs.find((l) => l.startsWith('log: out '))?.slice(9);
    // eight threads, each a second or more to come up on a busy machine
    const end = Date.now() + 60_000;
    while (!out() && Date.now() < end) {
      await act(() => new Promise((r) => setTimeout(r, 20)));
    }
    page.result.unmount();
    // a network that asks nothing of a hop and came home says nothing of
    // where it went
    const round = asks ? 'error' : 'ran';
    assert.equal(out(), `ran|ran|error|${round}|ran|ran|error|${round}`);
    assert.equal(
      sent.some((url) => url.includes('other.test')),
      !asks,
    );
    assert.deepEqual(
      asked.map((r) => [r.mode, r.destination]),
      asked.map(() => ['same-origin', 'worker']),
    );
  });
}
