// What a drawing names of another document — a paint server, a clip path —
// asked for under the document's Content Security Policy, as any image is.
// A drawing asks as it is painted, so these render with fonts, which the
// mock backend does not paint.

import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import React from 'react';
import { act, cleanup, renderX11 } from 'react-x11/test';
import { Html, preloadHtmlScripts } from '../../src/html/index.js';
import type { ResourceRequest } from '../../src/html/resources.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { FONTS, pixelsIn } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();
const test = SCRIPTS_CONTAINED && FONTS ? nodeTest : nodeTest.skip;

test('a paint server in another document is asked for where img-src allows it, and nowhere it does not', async () => {
  const asked: string[] = [];
  await renderX11(
    React.createElement(Html, {
      source:
        '<!doctype html><html><body style="margin:0">' +
        '<svg width="20" height="20"><rect width="20" height="20" fill="url(https://other.test/paints.svg#g)"/></svg>' +
        '<svg width="20" height="20"><rect width="20" height="20" fill="url(/paints.svg#g)"/></svg>' +
        '</body></html>',
      partial: false,
      baseUrl: 'https://example.test/page.html',
      onResource: (request: ResourceRequest) => {
        asked.push(request.url);
        return null;
      },
      scripts: {
        headers: [['Content-Security-Policy', "img-src 'self'"]],
        log: () => {},
      },
    }),
    { width: 200, height: 100, fonts: FONTS! },
  );
  const end = Date.now() + 4000;
  while (
    !asked.includes('https://example.test/paints.svg') &&
    Date.now() < end
  ) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  // the control: its own origin's, which `'self'` lets through
  assert.ok(asked.includes('https://example.test/paints.svg'), asked.join(' '));
  // and another origin's, which it does not, asked for by nothing
  assert.ok(
    !asked.some((url) => url.startsWith('https://other.test/')),
    asked.join(' '),
  );
});

test('a list image on what is no list item is asked for as the style is computed', async () => {
  // a browser fetches what a style names whether it is used or not (WPT's
  // fetch/metadata css-images): it was not asked for at all
  const asked = await askedBy(
    '<!doctype html><html><body style="margin:0">' +
      '<div style="list-style-image: url(/l.png)"></div>' +
      '</body></html>',
    'https://example.test/l.png',
  );
  assert.ok(asked.includes('https://example.test/l.png'), asked.join(' '));
});

test("a filter naming another document's <filter> asks for that document, and one in this document nothing", async () => {
  // a browser fetches it as an image, which img-src holds it to (WPT's
  // content-security-policy img-src/css-filter-blocked)
  const asked = await askedBy(
    '<!doctype html><html><body style="margin:0">' +
      '<div style="filter: url(filter.svg#bar)">a</div>' +
      '<div style="filter: url(#here)">b</div>' +
      '</body></html>',
    'https://example.test/filter.svg',
  );
  assert.ok(asked.includes('https://example.test/filter.svg'), asked.join(' '));
  assert.ok(!asked.some((u) => u.includes('#')), asked.join(' '));
});

/** The URLs a document asks its host for, as it renders. */
async function askedBy(source: string, want: string): Promise<string[]> {
  const asked: string[] = [];
  await renderX11(
    React.createElement(Html, {
      source,
      partial: false,
      baseUrl: 'https://example.test/page.html',
      onResource: (request: ResourceRequest) => {
        asked.push(request.url);
        return null;
      },
    }),
    { width: 200, height: 100, fonts: FONTS! },
  );
  const end = Date.now() + 3000;
  while (!asked.includes(want) && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  return asked;
}

test('a drawing below the fold asks for what its elements name in another document, as it is first seen', async () => {
  // asked for only by the paint, a drawing nothing had painted asked for
  // nothing (WPT's referrer-policy/css-integration/svg)
  const asked = await askedBy(
    '<!doctype html><html><body style="margin:0">' +
      '<div style="height:2000px"></div>' +
      '<svg width="20" height="20"><path d="M0 0H20V20z" style="filter:url(/f.svg#f)" mask="url(/m.svg#m)"/></svg>' +
      '</body></html>',
    'https://example.test/m.svg',
  );
  assert.ok(asked.includes('https://example.test/f.svg'), asked.join(' '));
  assert.ok(asked.includes('https://example.test/m.svg'), asked.join(' '));
});

test("a rule's marker of another document is asked for", async () => {
  // the shape cascade read no `marker-*`: a rule's marker was neither drawn
  // nor asked for
  const asked = await askedBy(
    '<!doctype html><html><body style="margin:0">' +
      '<style>path { marker-start: url(/k.svg#k) }</style>' +
      '<svg width="20" height="20"><path d="M0 0H20V20z"/></svg>' +
      '</body></html>',
    'https://example.test/k.svg',
  );
  assert.ok(asked.includes('https://example.test/k.svg'), asked.join(' '));
});

test("what a drawing names of another origin's document is asked for by CORS, and drawn where its response lets it be", async () => {
  // WPT's url-processing-fetch-properties-001 and -002
  const modes = new Map<string, unknown>();
  const sprite =
    '<svg xmlns="http://www.w3.org/2000/svg"><linearGradient id="g"><stop stop-color="#0f0"/></linearGradient></svg>';
  const result = await renderX11(
    React.createElement(Html, {
      source:
        '<!doctype html><html><body style="margin:0">' +
        ['open', 'shut']
          .map(
            (name) =>
              `<svg width="20" height="20" style="display:block"><rect width="20" height="20" fill="url('https://other.test/${name}.svg#g') #f00"/></svg>`,
          )
          .join('') +
        '</body></html>',
      partial: false,
      baseUrl: 'https://example.test/page.html',
      onResource: (request: ResourceRequest) => {
        modes.set(request.url, request.cors?.mode);
        return {
          kind: 'image',
          bytes: new TextEncoder().encode(sprite),
          contentType: 'image/svg+xml',
          url: request.url,
          headers: request.url.includes('open')
            ? [['Access-Control-Allow-Origin', '*']]
            : [],
        } as never;
      },
    }),
    { width: 40, height: 40, fonts: FONTS! },
  );
  const at = async (y: number) =>
    [...(await pixelsIn(result.ctx, { x: 10, y, width: 1, height: 1 }))].slice(
      0,
      3,
    );
  const end = Date.now() + 4000;
  while ((await at(10))[1] !== 255 && Date.now() < end) await act();
  assert.deepEqual([...modes.values()], ['anonymous', 'anonymous']);
  assert.deepEqual(await at(10), [0, 255, 0]);
  assert.deepEqual(await at(30), [255, 0, 0]);
});
