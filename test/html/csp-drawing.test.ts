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
import { FONTS } from './harness.js';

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

test("a cursor's image, and a list image on what is no list item, are asked for as the style is computed", async () => {
  // a browser fetches what a style names whether it is used or not (WPT's
  // fetch/metadata css-images): neither was asked for at all
  const asked = await askedBy(
    '<!doctype html><html><body style="margin:0">' +
      '<div style="cursor: url(/c.png) 2 2, auto"></div>' +
      '<div style="list-style-image: url(/l.png)"></div>' +
      '</body></html>',
    'https://example.test/l.png',
  );
  assert.ok(asked.includes('https://example.test/c.png'), asked.join(' '));
  assert.ok(asked.includes('https://example.test/l.png'), asked.join(' '));
});
