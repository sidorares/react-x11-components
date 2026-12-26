// The `Link` header of the response a document came in (RFC 8288, HTML
// 4.6.4 "process link headers"): what it preloads is asked for as a
// `<link rel=preload>` would be, before anything the markup names, and what
// the markup names takes it. WPT's preload/link-header-*.html are the check.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { Html } from '../../src/html/index.js';
import type { ResourceRequest, ResourceResult } from '../../src/html/index.js';
import { linksOf, parseLinks } from '../../src/html/link-header.js';
import { RED_PNG } from './harness.js';

afterEach(cleanup);

test('a Link field is its links, each a target and its parameters, the first of a name winning', () => {
  assert.deepEqual(
    parseLinks(
      '</a.js>;rel=preload;as=script, <b.css>; REL="preload stylesheet"; as=style; crossorigin; as=font,' +
        ' junk, <c.png>; imagesrcset="c1.png 1x, c2.png 2x"; title="a \\"quoted\\" one"',
    ),
    [
      { href: '/a.js', params: { rel: 'preload', as: 'script' } },
      {
        href: 'b.css',
        params: { rel: 'preload stylesheet', as: 'style', crossorigin: '' },
      },
      {
        href: 'c.png',
        params: {
          imagesrcset: 'c1.png 1x, c2.png 2x',
          title: 'a "quoted" one',
        },
      },
    ],
  );
  assert.deepEqual(
    linksOf([
      ['Content-Type', 'text/html'],
      ['link', '<x>; rel=preload'],
      ['LINK', '<y>; rel=next'],
    ]).map((l) => l.href),
    ['x', 'y'],
  );
});

/** A document with no scripts and the response headers given, laid out
 *  `width` wide, and what it asked for, in order. */
async function served(
  source: string,
  headers: [string, string][],
  width = 400,
) {
  const asked: ResourceRequest[] = [];
  await renderX11(
    React.createElement(
      'box',
      { style: { width, height: 300 } },
      React.createElement(Html, {
        source,
        partial: false,
        baseUrl: 'https://example.test/dir/page.html',
        headers,
        onResource: (request: ResourceRequest): ResourceResult | null => {
          asked.push(request);
          if (request.kind === 'image')
            return { kind: 'image', bytes: RED_PNG };
          if (request.kind === 'stylesheet') {
            return { kind: 'stylesheet', text: '' };
          }
          return null;
        },
      }),
    ),
    { backend: 'mock', width: width + 40, height: 340 },
  );
  for (let i = 0; i < 4; i += 1) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  return asked.map((r) => r.url.replace('https://example.test/', ''));
}

test('what the header preloads is asked for first, against the document’s URL, and the markup that names it takes it', async () => {
  const asked = await served(
    '<!doctype html><base href="https://elsewhere.test/"><body>' +
      '<link rel=stylesheet href="https://example.test/dir/s.css">' +
      '<img src="https://example.test/dir/a.png">',
    [
      [
        'Link',
        '<a.png>; rel=preload; as=image, <s.css>; rel=preload; as=style, <n.png>; rel=next',
      ],
    ],
  );
  assert.deepEqual(asked, ['dir/a.png', 'dir/s.css']);
});

test('a header preload is held to the policies its response brings, where its nonce is not theirs', async () => {
  const asked = await served('<!doctype html><body>', [
    ['Content-Security-Policy', "img-src 'none'; style-src 'nonce-n'"],
    [
      'Link',
      '<a.png>; rel=preload; as=image, <s.css>; rel=preload; as=style, <t.css>; rel=preload; as=style; nonce=n',
    ],
  ]);
  assert.deepEqual(asked, ['dir/t.css']);
});

test('a preload of an imagesrcset chooses for the viewport the document is laid out in, and not for one before it', async () => {
  const link =
    '<b.png>; rel=preload; as=image; imagesrcset="w150.png 150w, w300.png 300w"; imagesizes="(min-width: 300px) 300px, 150px"';
  assert.deepEqual(await served('<!doctype html><body>', [['Link', link]]), [
    'dir/w300.png',
  ]);
  cleanup();
  assert.deepEqual(
    await served('<!doctype html><body>', [['Link', link]], 200),
    ['dir/w150.png'],
  );
  cleanup();
  // the markup's own the same way
  assert.deepEqual(
    await served(
      '<!doctype html><link rel=preload as=image href=b.png imagesrcset="w150.png 150w, w300.png 300w" imagesizes="(min-width: 300px) 300px, 150px"><body>',
      [],
    ),
    ['dir/w300.png'],
  );
});

test('a preload whose media the viewport does not match fetches nothing, a header’s or the markup’s', async () => {
  const link =
    '<wide.png>; rel=preload; as=image; media="(min-width: 300px)", <narrow.png>; rel=preload; as=image; media="(max-width: 299px)"';
  assert.deepEqual(await served('<!doctype html><body>', [['Link', link]]), [
    'dir/wide.png',
  ]);
  cleanup();
  assert.deepEqual(
    await served('<!doctype html><body>', [['Link', link]], 200),
    ['dir/narrow.png'],
  );
  cleanup();
  assert.deepEqual(
    await served(
      '<!doctype html><link rel=preload as=style href=wide.css media="(min-width: 300px)">' +
        '<link rel=preload as=style href=narrow.css media="(max-width: 299px)"><body>',
      [],
    ),
    ['dir/wide.css'],
  );
});

test('a style preload with crossorigin is asked for by CORS', async () => {
  // WPT's fetch/metadata/preload: `<link rel=preload as=style crossorigin>`
  // said Sec-Fetch-Mode: no-cors, where an image's preload said cors
  const asked: ResourceRequest[] = [];
  await renderX11(
    React.createElement(
      'box',
      { style: { width: 400, height: 300 } },
      React.createElement(Html, {
        source:
          '<!doctype html><head>' +
          '<link rel="preload" as="style" crossorigin href="c.css">' +
          '<link rel="preload" as="style" href="p.css"></head><body>',
        partial: false,
        baseUrl: 'https://example.test/dir/page.html',
        onResource: (request: ResourceRequest): ResourceResult | null => {
          asked.push(request);
          return { kind: 'stylesheet', text: '' };
        },
      }),
    ),
    { backend: 'mock', width: 440, height: 340 },
  );
  for (let i = 0; i < 4; i += 1) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  const corsOf = (file: string) =>
    asked.find((r) => r.url.endsWith(file))?.cors?.mode ?? null;
  assert.equal(corsOf('c.css'), 'anonymous');
  assert.equal(corsOf('p.css'), null);
});
