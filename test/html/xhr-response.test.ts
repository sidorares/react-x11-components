// What an XMLHttpRequest's body is made into (XHR 3.6.9): `responseXML` a
// document of an XML response, or of HTML where a document was asked for,
// none for any other type or for XML that is not well-formed, and the same
// object at every read. WPT's xhr/responsexml-* and response-data-* are the
// check.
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

const BODIES: Record<string, [string, string]> = {
  xml: ['text/xml', '<x><y>1</y></x>'],
  svg: ['image/svg+xml', '<svg xmlns="http://www.w3.org/2000/svg"/>'],
  html: ['text/html', '<p id=a>hi</p>'],
  plain: ['text/plain', '<x/>'],
  broken: ['application/xml', '<x><y></x>'],
  json: ['application/json', '{"a":1}'],
  dated: ['text/xml', '<x/>'],
};

const MODIFIED = 'Tue, 03 Feb 2026 04:05:06 GMT';

async function run(script: string): Promise<string> {
  const logs: string[] = [];
  await renderX11(
    React.createElement(Html, {
      source: `<!doctype html><html><body><script>${script}</script></body></html>`,
      partial: false,
      baseUrl: 'https://example.test/page.html',
      scripts: {
        log: (level: string, text: string) =>
          void (level === 'log' && logs.push(text)),
        fetch: async (request: FetchRequest): Promise<FetchResponse> => {
          const [type, body] = BODIES[request.url.split('/').pop()!];
          return {
            url: request.url,
            status: 200,
            statusText: 'OK',
            redirected: false,
            headers: [
              ['content-type', type],
              ...(request.url.endsWith('/dated')
                ? [['last-modified', MODIFIED] as [string, string]]
                : []),
            ],
            body,
          };
        },
      },
    }),
    { backend: 'mock' },
  );
  const end = Date.now() + 5000;
  while (!logs.length && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  return logs[0] ?? '';
}

const GET =
  'function get(path, type) { return new Promise(function (go) {' +
  '  var x = new XMLHttpRequest(); x.open("GET", path);' +
  '  if (type) x.responseType = type;' +
  '  x.onload = function () { go(x) }; x.send(); }) }';

test('responseXML is a document of XML, and none of anything else', async () => {
  const got = await run(
    GET +
      'Promise.all(["xml", "svg", "html", "plain", "broken"].map(function (p) { return get(p) }))' +
      '.then(function (xs) { console.log(xs.map(function (x) {' +
      '  var d = x.responseXML; return d ? d.documentElement.localName + ":" + (d instanceof XMLDocument) : "null";' +
      '}).join(" ")) });',
  );
  assert.equal(got, 'x:true svg:true null null null');
});

test('a document responseType makes HTML a document, the same at every read', async () => {
  const got = await run(
    GET +
      'get("html", "document").then(function (x) {' +
      '  var d = x.response;' +
      '  console.log(d.getElementById("a").textContent + " " + (d === x.responseXML) + " " + (d === x.response));' +
      '});',
  );
  assert.equal(got, 'hi true true');
});

test('a response object is made once', async () => {
  const got = await run(
    GET +
      'Promise.all([get("json", "json"), get("json", "arraybuffer"), get("json", "blob")])' +
      '.then(function (xs) { console.log(xs.map(function (x) { return x.response === x.response }).join(" ")) });',
  );
  assert.equal(got, 'true true true');
});

test('responseXML throws for a responseType that is no document', async () => {
  const got = await run(
    GET +
      'get("json", "json").then(function (x) {' +
      '  try { x.responseXML; console.log("no") } catch (e) { console.log(e.name) }' +
      '});',
  );
  assert.equal(got, 'InvalidStateError');
});

test('getResponseHeader() finds nothing for a name no header can have, and getAllResponseHeaders() sorts by the names upper-cased', async () => {
  const logs: string[] = [];
  await renderX11(
    React.createElement(Html, {
      source:
        '<!doctype html><html><body><script>' +
        'var x = new XMLHttpRequest(); x.open("GET", "h");' +
        'x.onload = function () { console.log(JSON.stringify([x.getResponseHeader("x-a "), x.getResponseHeader("x-a:"),' +
        '  x.getResponseHeader("x\\u00be"), x.getResponseHeader("X-A"), x.getAllResponseHeaders()])) };' +
        'x.send();' +
        '</script></body></html>',
      partial: false,
      baseUrl: 'https://example.test/page.html',
      scripts: {
        log: (level: string, text: string) =>
          void (level === 'log' && logs.push(text)),
        fetch: async (request: FetchRequest): Promise<FetchResponse> => ({
          url: request.url,
          status: 200,
          statusText: 'OK',
          redirected: false,
          headers: [
            ['__custom', 'token'],
            ['x-a', '1'],
            ['ewok', 'lego'],
          ],
          body: '',
        }),
      },
    }),
    { backend: 'mock' },
  );
  const end = Date.now() + 5000;
  while (!logs.length && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  assert.deepEqual(JSON.parse(logs[0] ?? 'null'), [
    null,
    null,
    null,
    '1',
    'ewok: lego\r\nx-a: 1\r\n__custom: token\r\n',
  ]);
});

/** Bodies of bytes, by name: a type and what follows it. */
const latin = (text: string): number[] => [...text].map((c) => c.charCodeAt(0));
const ENCODED: Record<string, [string, number[]]> = {
  bom16: ['text/plain', [0xff, 0xfe, 0x50, 0x00]],
  xmldecl: [
    'application/xml',
    [
      ...latin("<?xml version='1.0' encoding='windows-1252'?><x>"),
      0xe6,
      0xa9,
      0x9f,
      ...latin('</x>'),
    ],
  ],
  meta: [
    'text/html',
    [...latin('<meta charset=windows-1252><x>'), 0xe6, 0xa9, 0x9f],
  ],
  json: ['application/json;charset=windows-1252', [0x22, 0xc3, 0xa9, 0x22]],
  // a <meta> a kilobyte down a head counts, as in every engine
  late: [
    'text/html',
    [
      ...latin(`<head><title>t</title>${'\n'.repeat(1024)}`),
      ...latin('<meta charset=windows-1252><x>'),
      0xe6,
    ],
  ],
};

test("a text response is decoded by its byte order mark, its charset, or what an XML or a document's HTML says of itself, and JSON as UTF-8", async () => {
  const logs: string[] = [];
  await renderX11(
    React.createElement(Html, {
      source:
        '<!doctype html><html><body><script>' +
        GET +
        'Promise.all([get("bom16"), get("xmldecl"), get("xmldecl", "text"), get("xmldecl", "document"),' +
        '  get("meta"), get("meta", "document"), get("json", "json"), get("late", "document")])' +
        '.then(function (x) { console.log(JSON.stringify([x[0].responseText, x[1].responseText, x[2].responseText,' +
        '  x[3].response.querySelector("x").textContent, x[4].responseText,' +
        '  x[5].response.querySelector("x").textContent, x[6].response,' +
        '  x[5].response.characterSet, x[7].response.characterSet,' +
        '  x[7].response.querySelector("x").textContent])) });' +
        '</script></body></html>',
      partial: false,
      baseUrl: 'https://example.test/page.html',
      scripts: {
        log: (level: string, text: string) =>
          void (level === 'log' && logs.push(text)),
        fetch: async (request: FetchRequest): Promise<FetchResponse> => {
          const [type, bytes] = ENCODED[request.url.split('/').pop()!];
          return {
            url: request.url,
            status: 200,
            statusText: 'OK',
            redirected: false,
            headers: [['content-type', type]],
            body: '',
            bytes: new Uint8Array(bytes),
          };
        },
      },
    }),
    { backend: 'mock' },
  );
  const end = Date.now() + 5000;
  while (!logs.length && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  const [bom, xml, xmlText, xmlDoc, html, htmlDoc, json, set, lateSet, late] =
    JSON.parse(logs[0] ?? '[]') as string[];
  assert.equal(bom, 'P');
  // windows-1252, as the declaration says, where `responseType` is ''
  assert.ok(xml.endsWith('<x>æ©Ÿ</x>'), xml);
  // and UTF-8 for `text`, which looks at nothing
  assert.ok(xmlText.endsWith('<x>機</x>'), xmlText);
  assert.equal(xmlDoc, 'æ©Ÿ');
  // an HTML `responseText` is no document, and its `<meta>` says nothing
  assert.ok(html.endsWith('<x>機'), html);
  assert.equal(htmlDoc, 'æ©Ÿ');
  assert.equal(json, 'é');
  // and the document is in the encoding it was decoded in
  assert.equal(set, 'windows-1252');
  assert.equal(lateSet, 'windows-1252');
  assert.equal(late, 'æ');
});

test('a response document is at the response URL, loaded, and last modified as its header says', async () => {
  const got = await run(
    GET +
      'Promise.all([get("dated"), get("html", "document")]).then(function (xs) {' +
      '  var x = xs[0].responseXML, h = xs[1].response;' +
      '  console.log([x.URL, x.documentURI, x.baseURI, x.readyState, x.lastModified,' +
      '    h.URL, h.baseURI, h.readyState].join("|")) });',
  );
  // `lastModified` is the date in local time (HTML 3.1.3)
  const at = new Date(Date.parse(MODIFIED));
  const two = (n: number) => String(n).padStart(2, '0');
  const local = `${two(at.getMonth() + 1)}/${two(at.getDate())}/${at.getFullYear()} ${two(at.getHours())}:${two(at.getMinutes())}:${two(at.getSeconds())}`;
  assert.equal(
    got,
    [
      'https://example.test/dated',
      'https://example.test/dated',
      'https://example.test/dated',
      'complete',
      local,
      'https://example.test/html',
      'https://example.test/html',
      'complete',
    ].join('|'),
  );
});

test("a responseXML's scripts are already started: none runs where it, or a copy of it, is put in the page", async () => {
  const got = await run(
    GET +
      'window.mark = 0;' +
      'var svg = "data:text/xml,<svg xmlns=\'http://www.w3.org/2000/svg\'><script>window.mark += 1;</scr" + "ipt></svg>";' +
      'Promise.all([get(svg), get(svg)]).then(function (xs) {' +
      '  document.body.appendChild(xs[0].responseXML.documentElement);' +
      '  document.body.appendChild(document.importNode(xs[1].responseXML.documentElement, true));' +
      '  var parsed = new DOMParser().parseFromString("<svg xmlns=\'http://www.w3.org/2000/svg\'><script>window.mark += 1;</scr" + "ipt></svg>", "image/svg+xml");' +
      '  document.body.appendChild(document.adoptNode(parsed.documentElement));' +
      '  setTimeout(function () { console.log("mark " + window.mark) }, 20) });',
  );
  assert.equal(got, 'mark 0');
});

test("a <template> is HTML's alone: in an XML document one in no namespace, or SVG's, holds its children as any element does", async () => {
  const got = await run(
    GET +
      'var x = "data:text/xml,";' +
      'Promise.all([get(x + "<template xmlns=\'http://www.w3.org/1999/xhtml\'><test/></template>"),' +
      '  get(x + "<template><test/></template>"),' +
      '  get(x + "<template xmlns=\'http://www.w3.org/2000/svg\'><test/></template>")])' +
      '.then(function (xs) { console.log(xs.map(function (x) { var t = x.responseXML.documentElement;' +
      '  return t.childElementCount + ":" + (t.content ? t.content.firstChild.localName : "-") }).join(" ")) });',
  );
  assert.equal(got, '0:test 1:- 1:-');
});

test("a DOMParser's document is at its global's document's URL, not its base, and done loading", async () => {
  const got = await run(
    'var base = document.createElement("base"); base.href = "/elsewhere/";' +
      'document.head.appendChild(base);' +
      'history.pushState(null, "", "/pushed");' +
      'var p = new DOMParser(), h = p.parseFromString("<p>", "text/html"),' +
      '  x = p.parseFromString("<x/>", "text/xml");' +
      'console.log([h.URL, h.documentURI, h.baseURI, h.readyState,' +
      '  x.URL, x.baseURI, x.readyState,' +
      '  document.implementation.createHTMLDocument().readyState,' +
      '  new Document().readyState, document.baseURI].join("|"));',
  );
  assert.equal(
    got,
    [
      'https://example.test/pushed',
      'https://example.test/pushed',
      'https://example.test/pushed',
      'complete',
      'https://example.test/pushed',
      'https://example.test/pushed',
      'complete',
      'complete',
      'complete',
      'https://example.test/elsewhere/',
    ].join('|'),
  );
});
