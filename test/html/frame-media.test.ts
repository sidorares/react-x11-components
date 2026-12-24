// A frame sent to a media file (HTML 7.5.6, "read-media"): a document of one
// element that plays it, as Chromium's is, and not the file's bytes as text.
// WPT's navigation-timing/dom-interactive-media-document is the check.
import { afterEach, test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { Html } from '../../src/html/index.js';
import { preloadHtmlScripts } from '../../src/html/scripts/hook.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import type {
  FetchRequest,
  FetchResponse,
} from '../../src/html/scripts/host.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

/** A page with a frame of each file, and what it logged: what each frame
 *  holds as it hears `load`, and the page's own `load` after them. */
async function framesOf(
  files: Record<string, string | { type: string | null; body: Uint8Array }>,
): Promise<string[]> {
  const logs: string[] = [];
  const names = Object.keys(files);
  await renderX11(
    React.createElement(Html, {
      source:
        '<!doctype html><html><body><script>' +
        'onload = function () { console.log("page") };' +
        'function heard(f) { var b = f.contentDocument.body;' +
        'console.log(f.id + " " + f.contentDocument.readyState + " " +' +
        'f.contentDocument.contentType + " " +' +
        'Array.from(b.childNodes).map(function (n) {' +
        'var s = n.firstElementChild; return n.nodeName +' +
        '(s ? " " + s.getAttribute("src") + " " + s.type : "") })) }' +
        '</script>' +
        names
          .map((n) => `<iframe id="${n}" src="${n}" onload="heard(this)">`)
          .join('</iframe>') +
        '</iframe></body></html>',
      partial: false,
      baseUrl: 'https://example.test/page.html',
      scripts: {
        log: (level: string, text: string) =>
          void (level === 'log' && logs.push(text)),
        fetch: async (request: FetchRequest): Promise<FetchResponse> => {
          const file = files[request.url.split('/').pop()!];
          const { type, body } =
            typeof file === 'string'
              ? {
                  type: file,
                  // no character of any encoding, in what a clip's bytes are
                  body: Uint8Array.from(
                    { length: 4096 },
                    (_, i) => (i * 73) % 256,
                  ),
                }
              : file;
          return {
            url: request.url,
            status: 200,
            statusText: 'OK',
            redirected: false,
            headers: type === null ? [] : [['content-type', type]],
            body: '',
            bytes: body,
          };
        },
      },
    }),
    { backend: 'mock' },
  );
  const end = Date.now() + 5000;
  while (logs.length <= names.length && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  return logs;
}

test('a frame sent to a video or a sound shows a media document, and the page is loaded', async () => {
  const logs = await framesOf({
    'clip.webm': 'video/webm',
    'clip.mp4': 'video/mp4; codecs="avc1.42E01E"',
    'song.mp3': 'audio/mpeg',
    'song.ogg': 'application/ogg',
  });
  assert.equal(logs.pop(), 'page', 'after its frames');
  const playing = (name: string, type: string): string =>
    `${name} complete ${type} VIDEO https://example.test/${name} ${type}`;
  assert.deepEqual(logs.sort(), [
    playing('clip.mp4', 'video/mp4'),
    playing('clip.webm', 'video/webm'),
    playing('song.mp3', 'audio/mpeg'),
    playing('song.ogg', 'application/ogg'),
  ]);
});

test('a frame sent to text is the text still, and to an image the image, and each says its type', async () => {
  const logs = await framesOf({
    'a.txt': 'text/plain',
    'a.json': 'application/json',
    'a.png': 'image/png',
  });
  assert.equal(logs.pop(), 'page');
  assert.deepEqual(logs.sort(), [
    // and each says the type of what it shows (HTML 7.5.5, 7.5.6), as
    // WPT's read-media and read-text read it
    'a.json complete application/json PRE',
    'a.png complete image/png IMG',
    'a.txt complete text/plain PRE',
  ]);
});

test("a frame sent to markup served as an image type but a drawing's shows nothing of it", async () => {
  // WPT's svg-image-document-svg-xml-mime-type: markup is no image by a
  // raster's signature, so it is in no image document's `<img>`, which
  // drew it as a broken image
  const logs = await framesOf({
    'a.svg': {
      type: 'image/svg',
      body: new TextEncoder().encode(
        '<svg xmlns="http://www.w3.org/2000/svg"/>',
      ),
    },
    'b.png': 'image/png',
  });
  assert.equal(logs.pop(), 'page');
  assert.deepEqual(logs.sort(), [
    'a.svg complete image/svg ',
    'b.png complete image/png IMG',
  ]);
});

test('a frame sent to what says no type, or `*/*`, shows what its bytes are, as MIME Sniffing finds them', async () => {
  // WPT's a-type.historical serves text with a byte order mark as `*/*`:
  // it was a document of type `*/*`, and is text
  const bytes = (s: string, bom = false): Uint8Array => {
    const text = new TextEncoder().encode(s);
    return bom ? Uint8Array.of(0xef, 0xbb, 0xbf, ...text) : text;
  };
  const logs = await framesOf({
    'a.unknown': { type: '*/*', body: bytes('Hello World!', true) },
    'b.unknown': { type: null, body: bytes('<!DOCTYPE html><p>hi</p>') },
    'c.unknown': { type: 'unknown/unknown', body: bytes('just words') },
    // a type it says stands, whatever the bytes are
    'd.txt': { type: 'text/plain', body: bytes('<!DOCTYPE html><p>hi</p>') },
  });
  assert.equal(logs.pop(), 'page');
  assert.deepEqual(logs.sort(), [
    'a.unknown complete text/plain PRE',
    'b.unknown complete text/html P',
    'c.unknown complete text/plain PRE',
    'd.txt complete text/plain PRE',
  ]);
});

test('a frame sent to text is laid out in no-quirks mode, as it says it is', async () => {
  // WPT's scroll-initial-target-with-hash-fragment-navigation, whose frame
  // is sent to a JSON 404: its `<pre>` was laid out in quirks mode, its
  // body filling the frame, and the document overflowed it. Laid out, not
  // only answered: `compatMode` said no-quirks all along
  const logs: string[] = [];
  await renderX11(
    React.createElement(Html, {
      source:
        '<!doctype html><html><body>' +
        '<iframe id="f" src="a.json" style="width:200px;height:150px" onload="' +
        "var d = this.contentDocument; console.log(d.compatMode + ' ' + (d.body.offsetHeight < 100));" +
        '"></iframe></body></html>',
      partial: false,
      baseUrl: 'https://example.test/page.html',
      scripts: {
        log: (level: string, text: string) =>
          void (level === 'log' && logs.push(text)),
        fetch: async (request: FetchRequest): Promise<FetchResponse> => ({
          url: request.url,
          status: 404,
          statusText: 'Not Found',
          redirected: false,
          headers: [['content-type', 'application/json']],
          body: '{"error": {"code": 404, "message": "404"}}',
        }),
      },
    }),
    { width: 400, height: 300 },
  );
  const end = Date.now() + 5000;
  while (!logs.length && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  assert.deepEqual(logs, ['CSS1Compat true']);
});
