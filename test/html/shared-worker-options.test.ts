// A SharedWorker's `extendedLifetime` and `sameSiteCookies` (HTML 10.2.6.4):
// one that goes on for a while with no page connected to it, and one whose
// requests have the `SameSite=None` cookies alone, as a third party's have
// whatever they ask. WPT's workers/SharedWorker-extendedLifetime* and
// workers/same-site-cookies/ are the check.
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

/** A worker that keeps what it is told and says what it has. */
const MEMORY = `let kept = 'nothing';
  onconnect = (e) => {
    const port = e.ports[0];
    port.onmessage = (m) => {
      port.postMessage(kept);
      kept = m.data;
    };
  };`;

/** A page of `body`, whose network answers each URL with `answer`, until it
 *  logs `out`, and what it asked for. */
async function run(
  body: string,
  answer: (url: URL) => { type: string; body: string },
): Promise<{ out: string; asked: FetchRequest[] }> {
  const asked: FetchRequest[] = [];
  const logs: string[] = [];
  const page = await scriptedPage(
    body,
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
          const { type, body: text } = answer(new URL(request.url));
          return {
            url: request.url,
            status: 200,
            statusText: 'OK',
            redirected: false,
            headers: [['content-type', type]],
            body: text,
          };
        },
      },
    },
  );
  const found = (): string | undefined =>
    logs.map((l) => /out (.*)/.exec(l)?.[1]).find((l) => l !== undefined);
  // a thread or two, each a second or more to come up on a busy machine
  const end = Date.now() + 60_000;
  while (found() === undefined && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 20)));
  }
  page.result.unmount();
  assert.ok(found() !== undefined, logs.join('\n'));
  return { out: found()!, asked };
}

const TELL = `const tell = (worker, text) => new Promise((done, fail) => {
    worker.onerror = () => done('error');
    worker.port.onmessage = (e) => done(e.data);
    worker.port.postMessage(text);
  });`;

for (const extended of [true, false]) {
  test(`a shared worker ${extended ? 'of extendedLifetime is there for the next page once the frame that made it is gone, a blob of that frame’s too' : 'goes with the last page connected to it'}`, async () => {
    const options = extended ? '{ extendedLifetime: true }' : '{}';
    const { out } = await run(
      `<iframe id=f src="/f.html"></iframe><script>
        ${TELL}
        onmessage = async (e) => {
          f.remove();
          await new Promise((go) => setTimeout(go, 50));
          const said = [await tell(new SharedWorker('/memory.js', ${options}), 'page')];
          try {
            said.push(await tell(new SharedWorker(e.data, ${options}), 'page'));
          } catch (error) {
            said.push(error.name);
          }
          console.log('out ' + said.join('|'));
        };
      </script>`,
      (url) =>
        url.pathname === '/memory.js'
          ? { type: 'text/javascript', body: MEMORY }
          : {
              type: 'text/html',
              body: `<script>
                ${TELL}
                (async () => {
                  const blob = URL.createObjectURL(new Blob([${JSON.stringify(MEMORY)}], { type: 'text/javascript' }));
                  await tell(new SharedWorker('/memory.js', ${options}), 'frame');
                  await tell(new SharedWorker(blob, ${options}), 'blob');
                  parent.postMessage(blob, '*');
                })();
              </script>`,
            },
    );
    // a blob that went with its frame is a script that fails to be fetched
    // (HTML 10.2.4), told as `error`
    assert.equal(out, extended ? 'frame|blob' : 'nothing|error');
  });
}

test('a shared worker of sameSiteCookies: none asks for its script, and all it asks for, as another site’s request would, and one with all as its own', async () => {
  const { asked } = await run(
    `<script>
      const connect = (name, sameSiteCookies) => new Promise((done) => {
        const w = new SharedWorker('/' + name + '.js', { sameSiteCookies });
        w.port.onmessage = done;
      });
      Promise.all([connect('none', 'none'), connect('all', 'all'), connect('plain', undefined)])
        .then(() => console.log('out done'));
    </script>`,
    (url) => ({
      type: 'text/javascript',
      body: url.pathname.endsWith('.js')
        ? `onconnect = async (e) => { await fetch('${url.pathname.slice(0, -3)}.txt'); e.ports[0].postMessage(1); };`
        : '',
    }),
  );
  assert.deepEqual(
    asked
      .map((r) => `${r.url.split('/').pop()} ${r.sameSiteCookies ?? '-'}`)
      .sort(),
    [
      'all.js -',
      'all.txt -',
      'none.js none',
      'none.txt none',
      'plain.js -',
      'plain.txt -',
    ],
  );
});

test('a third party’s shared worker has the SameSite=None cookies alone, and one that asks for all is a SecurityError', async () => {
  const { out, asked } = await run(
    `<iframe src="https://other.test/f.html"></iframe><script>
      onmessage = (e) => console.log('out ' + e.data);
    </script>`,
    (url) =>
      url.pathname === '/f.html'
        ? {
            type: 'text/html',
            body: `<script>
              const said = [];
              try {
                new SharedWorker('/w.js', { sameSiteCookies: 'all' });
                said.push('started');
              } catch (error) {
                said.push(error.name);
              }
              const w = new SharedWorker('/w.js');
              // the same options, by another way of saying them
              const again = new SharedWorker('/w.js', { sameSiteCookies: 'none' });
              Promise.all([w, again].map((one) => new Promise((done) => {
                one.port.onmessage = done;
                one.onerror = () => said.push('error');
              }))).then(() => parent.postMessage(said.join('|'), '*'));
            </script>`,
          }
        : {
            type: 'text/javascript',
            body: 'onconnect = (e) => e.ports[0].postMessage(1);',
          },
  );
  assert.equal(out, 'SecurityError');
  assert.deepEqual(
    asked.filter((r) => r.url.endsWith('w.js')).map((r) => r.sameSiteCookies),
    ['none'],
  );
});
