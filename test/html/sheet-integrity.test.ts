// A `<link rel=stylesheet integrity>`: a sheet that is not what its metadata
// says styles nothing and is its link's `error` (SRI 3.3.5).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { act, renderX11 } from 'react-x11/test';

import { Html } from '../../src/html/index.js';
import type { ResourceRequest, ResourceResult } from '../../src/html/index.js';
import { h } from './harness.js';
import { PAGE_URL, scripted } from './csp-harness.js';

const CSS = (id: string): string => `#${id} { color: rgb(1, 2, 3) }`;
const hash = (text: string, by = 'sha256'): string =>
  `${by}-${createHash(by).update(text).digest('base64')}`;

scripted(
  'a linked sheet is held to its integrity, and its load and the page’s wait for that',
  async () => {
    const wrong = hash('another');
    const links: [id: string, attributes: string, host?: string][] = [
      ['right', `integrity="${hash(CSS('right'))}"`],
      ['wrong', `integrity="${wrong}"`],
      [
        'strongest',
        `integrity="${hash(CSS('strongest'))} ${hash('x', 'sha512')}"`,
      ],
      ['either', `integrity="${wrong} ${hash(CSS('either'))}"`],
      ['unread', 'integrity="sha256-... sha256- foo666-abcd"'],
      ['cors', `crossorigin integrity="${hash(CSS('cors'))}"`, 'cdn'],
      ['opaque', `integrity="${hash(CSS('opaque'))}"`, 'cdn'],
    ];
    const asked: string[] = [];
    const logs: string[] = [];
    const at = (id: string, host = 'example') =>
      `https://${host}.test/${id}.css`;
    await renderX11(
      h(Html, {
        source:
          `<!doctype html><head><script>var said = {};</script>` +
          links
            .map(
              ([id, attributes, host]) =>
                `<link rel=stylesheet href="${at(id, host)}" ${attributes} onload="said.${id}='load'" onerror="said.${id}='error'">`,
            )
            .join('') +
          // one address, held to what each link says of it
          `<link rel=stylesheet href="${at('right')}" integrity="${wrong}" onload="said.again='load'" onerror="said.again='error'">` +
          `</head><body>${links.map(([id]) => `<p id=${id}>t</p>`).join('')}<script>
          addEventListener('load', () => {
            for (const { id } of document.querySelectorAll('p')) {
              const on = getComputedStyle(document.getElementById(id)).color === 'rgb(1, 2, 3)';
              console.log(id, said[id], on ? 'styled' : 'not');
            }
            console.log('again', said.again);
            console.log('end');
          });</script></body>`,
        partial: false,
        baseUrl: PAGE_URL,
        onResource: async (
          request: ResourceRequest,
        ): Promise<ResourceResult> => {
          asked.push(request.url);
          const id = request.url.replace(/^.*\/|\.css$/g, '');
          return {
            kind: 'stylesheet',
            text: CSS(id),
            url: request.url,
            headers: [['access-control-allow-origin', '*']],
          };
        },
        scripts: { log: (_: string, text: string) => void logs.push(text) },
      }),
      { backend: 'mock' },
    );
    for (const end = Date.now() + 15_000; Date.now() < end;) {
      if (logs.includes('end')) break;
      await act(() => new Promise((r) => setTimeout(r, 5)));
    }
    assert.deepEqual(logs, [
      'right load styled',
      'wrong error not',
      'strongest error not',
      'either load styled',
      'unread load styled',
      'cors load styled',
      'opaque error not',
      'again error',
      'end',
    ]);
    assert.equal(
      asked.filter((url) => url === at('right')).length,
      1,
      'one request for two links of one address',
    );
  },
);
