// Whose policies a frame's local document has (HTML 7.4.2.3, "determine
// navigation params policy container"): a blob's are those of the document
// that made it, and a `data:` URL's or an `about:blank`'s those of whatever
// navigated the frame there, which need not be the document the frame is in.
// And where a frame's link goes that names a frame of a document around it,
// or its parent (HTML 7.3.1.7, "find a navigable by target name").

import { afterEach, test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { Html, preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import type {
  FetchRequest,
  FetchResponse,
} from '../../src/html/scripts/host.js';

afterEach(cleanup);
await preloadHtmlScripts();
const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

const ORIGIN = 'https://example.test';
/** A policy under which no string is compiled. */
const HELD: [string, string][] = [
  ['content-type', 'text/html'],
  ['content-security-policy', "script-src 'unsafe-inline'"],
];
const FREE: [string, string][] = [['content-type', 'text/html']];
/** What each document says to the page: whether it may compile a string. */
const ASKS = (name: string) =>
  `<body><script>var may = 'free'; try { eval('1') } catch (e) { may = 'held' }` +
  ` top.postMessage('${name} ' + may, '*');</script>`;

/** Markup as a script's string literal, which ends no script it is in. */
const quoted = (markup: string) =>
  JSON.stringify(markup).replaceAll('</', '<\\/');

/** A page with frames, each path answered with its markup and headers: what
 *  the page logged, and where the host was asked to go. */
async function framed(
  body: string,
  files: Record<string, [string, [string, string][]]>,
) {
  const logs: string[] = [];
  const went: string[] = [];
  const result = await renderX11(
    React.createElement(Html, {
      source: `<!doctype html><body>${body}`,
      partial: false,
      baseUrl: `${ORIGIN}/page.html`,
      scripts: {
        log: (level: string, text: string) =>
          void logs.push(level === 'log' ? text : `${level}: ${text}`),
        navigate: (url: string, how: string) => void went.push(`${how} ${url}`),
        fetch: async (request: FetchRequest): Promise<FetchResponse> => {
          const at = files[new URL(request.url).pathname];
          return {
            url: request.url,
            status: at ? 200 : 404,
            statusText: 'OK',
            redirected: false,
            headers: at?.[1] ?? [],
            body: at?.[0] ?? '',
          };
        },
      },
    }),
    { backend: 'mock' },
  );
  return {
    logs,
    went,
    async until(line: string) {
      const end = Date.now() + 8000;
      while (!logs.includes(line) && Date.now() < end) {
        await act(() => new Promise((r) => setTimeout(r, 10)));
      }
      assert.ok(logs.includes(line), `no "${line}" in:\n${logs.join('\n')}`);
    },
    unmount: () => result.unmount(),
  };
}

/** The page logs what each document said. Its frames are one under the other:
 *  with no fonts, frames on one line are painted one over the other. */
const HEARS =
  '<style>iframe { display: block }</style>' +
  '<script>onmessage = function (e) { console.log(e.data); };</script>';

test("a blob a frame made and goes to has the frame's policies, and one the page made and shows there has the page's", async () => {
  const page = await framed(
    `${HEARS}<iframe src="/own.html"></iframe><iframe id="given"></iframe><script>
      document.getElementById('given').src = URL.createObjectURL(
        new Blob([${quoted(ASKS('given'))}], { type: 'text/html' }));
    </script>`,
    {
      '/own.html': [
        `<script>location.href = URL.createObjectURL(
          new Blob([${quoted(ASKS('own'))}], { type: 'text/html' }));</script>`,
        HELD,
      ],
    },
  );
  await page.until('own held');
  await page.until('given free');
  page.unmount();
});

test("a data: URL a frame's document sends its frame to, or another frame by a link that names it, has that document's policies", async () => {
  const data = (name: string) =>
    `data:text/html;base64,${Buffer.from(ASKS(name)).toString('base64')}`;
  const page = await framed(
    `${HEARS}<iframe name="named" src="/named.html"></iframe>`,
    {
      '/named.html': [
        `<script>
          onload = function () {
            var f = parent.document.createElement('iframe');
            f.src = '/links.html';
            parent.document.body.append(f);
          };
        </script>`,
        FREE,
      ],
      '/links.html': [
        `<a id="a" target="named" href="${data('linked')}">go</a><script>
          onload = function () {
            document.getElementById('a').click();
            setTimeout(function () { location.href = '${data('own')}'; }, 50);
          };
        </script>`,
        HELD,
      ],
    },
  );
  // the page's own frame, whose sibling's link named it, where the link
  // opened a window
  await page.until('linked held');
  await page.until('own held');
  assert.deepEqual(page.went, []);
  page.unmount();
});

test('a link to _parent in a frame in a frame goes to the frame around it, and not to the page', async () => {
  const page = await framed(`${HEARS}<iframe src="/outer.html"></iframe>`, {
    '/outer.html': ['<iframe src="/inner.html"></iframe>', FREE],
    '/inner.html': [
      `<a id="a" target="_parent" href="/landed.html">up</a><script>
        onload = function () { document.getElementById('a').click(); };
      </script>`,
      FREE,
    ],
    '/landed.html': [
      `<script>top.postMessage('landed ' + (parent === top), '*');</script>`,
      FREE,
    ],
  });
  await page.until('landed true');
  assert.deepEqual(page.went, []);
  page.unmount();
});
