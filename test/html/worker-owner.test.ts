// What a worker shares with the document that made it, by the way its script
// came (HTML 10.2.4): a `data:` URL's is of an origin of its own whose own
// graph is still its owner's to fetch, a blob's is of its owner's origin,
// an opaque one too, and a frame's window makes one at its document's URL.
// WPT's workers/ is the check.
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

/** What a page logs under `out`, over a network that answers with `files`
 *  by their paths. A worker's thread is a second or more to come up on a
 *  busy machine. */
async function said(
  body: string,
  files: Record<string, string> = {},
): Promise<string> {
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
          const path = new URL(request.url).pathname;
          const text = files[path];
          return {
            url: request.url,
            status: text === undefined ? 404 : 200,
            statusText: '',
            redirected: false,
            headers: [
              [
                'content-type',
                path.endsWith('.html') ? 'text/html' : 'text/javascript',
              ],
            ],
            body: text ?? '',
          };
        },
      },
    },
  );
  const found = (): string | undefined =>
    logs.find((l) => l.startsWith('log: out '))?.slice(9);
  const end = Date.now() + 40_000;
  while (!found() && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 20)));
  }
  page.result.unmount();
  const out = found();
  assert.ok(out !== undefined, `nothing told in:\n${logs.join('\n')}`);
  return out;
}

test("a data: URL's module worker imports its page's modules and data: ones, and an import() of its own reaches none it has not got", async () => {
  assert.equal(
    await said(
      `<script>
        const at = new URL('/a.js', location.href).href;
        const other = new URL('/c.js', location.href).href;
        const inner = 'data:text/javascript,' + encodeURIComponent('export const d = "data";');
        const code = 'import { a } from "' + at + '"; import { d } from "' + inner + '";' +
          'const own = (u) => import(u).then(() => "read", () => "refused");' +
          'Promise.all([own("' + at + '"), own("' + other + '")]).then((own) =>' +
          '  import("' + inner + '").then((m) => m.d, () => "none").then((late) =>' +
          '    postMessage([a, d, ...own, late, self.origin].join("|"))));';
        const w = new Worker('data:text/javascript,' + encodeURIComponent(code), { type: 'module' });
        w.onmessage = (e) => console.log('out ' + e.data);
        w.onerror = () => console.log('out error');
      </script>`,
      {
        '/a.js': 'export { b as a } from "./b.js";',
        '/b.js': 'export const b = "page";',
        '/c.js': 'export const c = "page";',
      },
    ),
    // what its own graph brought is in its module map, whoever asks
    'page|data|read|refused|data|null',
  );
});

test("a sandboxed page's worker made of its blob reads its blobs, imports one and hears its channels, and one of a data: URL does none of it", async () => {
  const inside = `<script>
    const from = (text) => URL.createObjectURL(new Blob([text], { type: 'text/javascript' }));
    const kept = from('from page');
    const mod = from('export const m = "imported";');
    const channel = new BroadcastChannel('c');
    channel.onmessage = (e) => channel.postMessage('heard ' + e.data);
    const code = 'const read = (u) => fetch(u).then((r) => r.text()).catch(() => "none");' +
      'const c = new BroadcastChannel("c");' +
      'const heard = new Promise((done) => { c.onmessage = (e) => done(e.data); setTimeout(() => done("silent"), WAIT); c.postMessage(NAME); });' +
      'Promise.all([read("' + kept + '"), import("' + mod + '").then((m) => m.m, () => "refused"), heard])' +
      '.then((all) => postMessage(all.join("/")));';
    const told = [];
    const run = (url, i, options) => {
      const w = new Worker(url, options);
      w.onmessage = (e) => { told[i] = e.data; if (told[0] && told[1]) parent.postMessage(told.join('|'), '*'); };
      w.onerror = () => { told[i] = 'error'; };
    };
    run(from(code.replace('NAME', '"blob"').replace('WAIT', '60000')), 0, { type: 'module' });
    run('data:text/javascript,' + encodeURIComponent(code.replace('NAME', '"data"').replace('WAIT', '1500')), 1, { type: 'module' });
  </script>`;
  assert.equal(
    await said(`<script>
        addEventListener('message', (e) => console.log('out ' + e.data));
        const f = document.createElement('iframe');
        f.sandbox = 'allow-scripts';
        f.srcdoc = ${JSON.stringify(inside)
          .replace(/<\/script/g, '<\\/script')
          .replace(/<script/g, '<\\x73cript')};
        document.documentElement.appendChild(f);
      </script>`),
    'from page/imported/heard blob|none/refused/silent',
  );
});

test("a frame window's Worker is made at that document's URL, and a shared worker of a revoked blob is found by those who connect after", async () => {
  assert.equal(
    await said(
      `<iframe id="f" src="/dir/f.html"></iframe>
      <script>
        const told = [];
        const done = () => told.length === 3 && console.log('out ' + told.sort().join('|'));
        onload = () => {
          const w = new f.contentWindow.Worker('w.js');
          w.onmessage = (e) => { told.push('worker ' + e.data); done(); };
          w.onerror = () => { told.push('worker error'); done(); };
        };
        const url = URL.createObjectURL(new Blob(['let n = 0; onconnect = (e) => e.ports[0].postMessage(++n);']));
        const one = new SharedWorker(url);
        URL.revokeObjectURL(url);
        one.port.onmessage = (e) => {
          told.push('shared ' + e.data);
          new SharedWorker(url).port.onmessage = (e) => { told.push('shared ' + e.data); done(); };
        };
      </script>`,
      {
        '/dir/f.html': '<!doctype html><p>f</p>',
        '/dir/w.js': 'postMessage("dir")',
        '/w.js': 'postMessage("root")',
      },
    ),
    'shared 1|shared 2|worker dir',
  );
});
