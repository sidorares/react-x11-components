// <Html>'s resources, as a host on a network sees them: URLs resolved
// against the document's base and a stylesheet's own, stylesheets that
// arrive after the first paint, `@import`s inside `@import`s, the families a
// document declares with `@font-face`, and the GIFs documents are still full
// of. The pure halves — the resolver, the parser, face matching, the GIF
// decoder — are tested directly; the rest through the harness, on the mock
// backend where no metric is involved and on the in-process X server where
// a font has to be registered with a real font manager.
import { test, afterEach } from 'node:test';
import assert from 'node:assert';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { brotliDecompressSync, deflateSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import React from 'react';

import {
  renderX11,
  cleanup,
  screen,
  act,
  expectPixel,
  waitForPixel,
} from 'react-x11/test';
import { openFont } from 'react-x11';
import type { DrawnNode } from 'react-x11';

import { Html, useHtmlHandle } from '../src/html/index.js';
import type {
  HtmlViewNode,
  ResourceRequest,
  ResourceResult,
} from '../src/html/index.js';
import { absoluteUrls, parseStylesheet } from '../src/html/css/parse.js';
import { ResourceStore } from '../src/html/resources.js';
import type { FontFaceRule } from '../src/html/css/parse.js';
import { bestFace, fontClock, refusal } from '../src/html/fonts.js';
import type { Slant } from '../src/html/fonts.js';
import { GifCanvas, decodeGif, readGif } from '../src/html/gif.js';
import { AnimatedImage, gifAnimation } from '../src/html/animated.js';
import { WebPCanvas, readAnimatedWebP } from '../src/html/webp.js';
import { ApngCanvas, readApng } from '../src/html/apng.js';
import { pngColourSpace, toSrgb } from '../src/html/png-colour.js';
import { jpegProfile, profileTransform } from '../src/html/icc.js';
import {
  densityCorrected,
  exifResolution,
  headerSize,
} from '../src/html/image-header.js';
import * as ntk from 'react-x11/ntk';
import { mulberry32 } from './mulberry32.js';
import { WebPDecoder } from 'image-in-browser/lib/src/formats/webp-decoder.js';
import { PngDecoder } from 'image-in-browser/lib/src/formats/png-decoder.js';
import { gifBytes } from './gif-fixture.js';
import { fontAxes } from '../src/html/layout/axes.js';
import type { FontsLike } from '../src/html/layout/inline.js';
import { isWoff2, readWoff2, woff2ToSfnt } from '../src/html/woff2.js';
import {
  UrlResolver,
  originAt,
  requestKeyed,
  resolveUrl,
} from '../src/html/url.js';
import { withDensity } from './html/harness.js';

const h = React.createElement;

afterEach(cleanup);

// Real font files, as in html/harness.ts: DejaVu on Linux, Arial on macOS, and
// the metric tests skip on a box with neither.
const FONT_CANDIDATES: Array<[string, string]> = [
  [
    '/System/Library/Fonts/Supplemental/Arial.ttf',
    '/System/Library/Fonts/Monaco.ttf',
  ],
  [
    '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf',
  ],
];
const found = FONT_CANDIDATES.find(
  ([sans, mono]) => existsSync(sans) && existsSync(mono),
);
const FONTS = found ? { 'sans-serif': found[0], monospace: found[1] } : null;

/** The family the harness's sans-serif file is, which is what a `local()`
 *  can name there: the font manager has that one family to find. */
const LOCAL = found?.[0].includes('Arial') ? 'Arial' : 'DejaVu Sans';

// Web fonts to load: KaTeX's, which `katex` (an optional dependency) ships
// as WOFF2 — the format a web font nearly always is now.
const KATEX = new URL('../node_modules/katex/dist/fonts/', import.meta.url);
const woff2 = (name: string): Uint8Array | null => {
  const file = new URL(`KaTeX_${name}.woff2`, KATEX);
  return existsSync(file) ? new Uint8Array(readFileSync(file)) : null;
};
const REGULAR = woff2('Main-Regular');
const BOLD = woff2('Main-Bold');
const withFonts = FONTS && REGULAR && BOLD ? test : test.skip;

// A variable font as the web serves one, WOFF2, small enough to sit here:
// a rectangle for `x` and a `wght` axis, 100 to 900 from 400, that widens
// it. Made with fontTools' FontBuilder (`setupFvar`, `setupGvar`) and saved
// with `flavor = 'woff2'`, its `glyf` transformed as an encoder leaves one.
const WEDGE =
  'd09GMgABAAAAAAGEAAwAAAAAA0QAAAE4AAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAPC8kCjRC' +
  'MEYBNgIkAwwLCAAEIAWBBAcoG3kCAC4K7IZjh1jyDM0e0WMpJzQ1hGgtM7v7RXAoUZ2qA2FqAY1s' +
  'JZB9I2tEWdVYQE+kbtsfiqmbosUsfOwHk9yE5AEpRd38VwtYd/xdDni7HAR/+c1iDyTKy4JECsP0' +
  'hosS5RD5lHc/yrFm1BQuAZg+CiM2c/9T5BFXAIARkJDRJwv0KUbRoAjJiM1/9M//XyMAgS5J6EPT' +
  'hrIREHXyHgSQQQMSmtACKCAQpbTW2ktrbk3Vcf1Y9XL1AgQCDMhArf6tpEvblhnWO2d7NlHfmsn2' +
  '4cw2eY9AcDTxeX382pTzEzzcVMrcJC7TMbIEggsuxItKFZcCAJC3d38RkyqBrAiQAADQYI6BUEOA' +
  'pFFNQNCgTRalWWjRo5p0GCiDNuPz/+VkVkY2NYyNgtBC8l3HS6gKqbmSOWIZAA==';
const wedge = (): Uint8Array => new Uint8Array(Buffer.from(WEDGE, 'base64'));

// The same and a `wdth` axis besides, 50 to 200 from 100: an `x`, and a
// `0` in the same glyph, 500 units wide at the defaults, 250 wider at the
// heaviest and 200 narrower at the lightest, and twice as wide at the
// widest and half at the narrowest, linear either side of each default
// (`spreadX`).
const SPREAD =
  'd09GMgABAAAAAAGoAAwAAAAAA5wAAAFdAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAARC84Chg4' +
  'MHIBNgIkAwwLCAAEIAWBLgcoG+ECAJ4FztmHVlGCRvCCF7hd8Tzvfuh9SQoIbmPNRhMJ28qNbYWd' +
  'UcCyxm58PMFXt01DMXVT1PAoh5//YBC5oRcTx+A/lxSlp27qj23/Tds2AWBMDDANLADpPNE4oAQS' +
  'CETSHbJjiiKmrzt7oppH2dOjiSCAp++Fdbt1vUNdtw8AWAcFFdOqYFpzFP36Faw7areb+s3u7Z8A' +
  'CMYVxTSGd8wTAtmj3oPYuZ6OjutgHxJQQS+Chh5AA5CWnpHmxdcXQFDAsgqWAQduNduGbzkDSN84' +
  'nDl6w+2zvt+3zvi3H7bf6aiOn6/5uuTrTnegdwjC+8curXbiW3+tX+DTh8+XcSJfywtUBYT7r/lK' +
  'VQPsa77iN8gGVUsocNfT76YCohcBRZ9egdBrRCDRY0qVNiCGzeu0GLVdCMOObzHolLNW65HVeFjV' +
  '729fANNxKSYGZZ6NXUQF4xIJIrlqzDWncw==';
const spread = (): Uint8Array => new Uint8Array(Buffer.from(SPREAD, 'base64'));

/** How wide the spread's `x` is at a width and a weight, in its em's
 *  thousandths. */
function spreadX(wdth: number, wght = 400): number {
  const width =
    wdth < 100 ? (-250 * (100 - wdth)) / 50 : (500 * (wdth - 100)) / 100;
  const weight =
    wght < 400 ? (-200 * (400 - wght)) / 300 : (250 * (wght - 400)) / 500;
  return 500 + width + weight;
}

// A font with each thing a WOFF2 stores another way, and the TrueType it
// was made from: a box whose contour overlaps itself, an instructed glyph
// of two contours with curves and a move of every width a triplet has, a
// composite of the two with a scale, and side bearings that equal `xMin`
// throughout, so `hmtx` is transformed too. fontTools' FontBuilder, saved
// with `WOFF2FlavorData(transformedTables={'glyf', 'loca', 'hmtx'})`.
const PIECES_WOFF2 =
  'd09GMgABAAAAAAGEAAoAAAAAAugAAAE6AAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAAPAp4fwE2' +
  'AiRDFAsLDAAEIAVdBywbKAIArgpscE1Piie7zag3Lxx+zFIaPaqI8fC5Rr6fZPcAaNXNabQsLJTA' +
  '6FY6IFlf2fHIkiCD5xZNM0zdfyuwKirx2flkzxAI+Ma4GeNVFSvNQnmLTyfHd7tB80sUWQuY8gAT' +
  'DJBzGwOX4BGFTuO4UW53I6EKcsCOFTpXPaYDCRmTssCkYg2tIiSdq7Wic7nW+rJ+IIDQgH5kjGAR' +
  'oxhEC0KqtYg80AyVo553asK162cfj+unB8qHv96OyvCtyfvqq9txJ+e0KhEjcjpVv3R6Yf23HnyT' +
  'vh1uI51A8OgG5eJI+CZy/gDvXnVuW/9aIP1DlkCQu2qYemH92w0BAGhyOiUdCYNANAYkI7IEAJJA' +
  'sS1AaBEg6dHKovQJg4Z6JcPmBrl8h+oGldWoN7o0RrPHoXVCLJrf8lCUAQAAAA==';
const PIECES_TTF =
  'AAEAAAAKAIAAAwAgT1MvMkEXRecAAAEoAAAAYGNtYXAAtgA8AAABnAAAADxnbHlmPhi9ZgAAAeQA' +
  'AAB2aGVhZEImqBUAAACsAAAANmhoZWEYbQqSAAAA5AAAACRobXR4H0AAtAAAAYgAAAAUbG9jYQAr' +
  'AEgAAAHYAAAADG1heHAADQAdAAABCAAAACBuYW1l1ZcRlgAAAlwAAABdcG9zdABPAIoAAAK8AAAA' +
  'LAABAAAAAQAABekIbF8PPPUAAwPoAAAAAObit/gAAAAA5uK3+AAy9EgVGAL9AAAAAwACAAAAAAAA' +
  'AAEAAAMg/zgAABXgADL1dBUYAAEAAAAAAAAAAAAAAAAAAAAFAAEAAAAFAAsAAgAPAAMAAgAAAAAA' +
  'AAAAAAAAAAACAAEAAwZAAZAABQAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAB' +
  'AAAAAAAAAAAAAAAAPz8/PwAAACAAYwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAACWAAAAlgA' +
  'AAJYADIV4ABQAlgAMgAAAAIAAAADAAAAFAADAAEAAAAUAAQAKAAAAAYABAABAAIAIABj//8AAAAg' +
  'AGH////h/6EAAQAAAAAAAAAAAAAAAAANACsAOwABADIAAAHCArwAAwAAcxEhETIBkAK8/UQAAAIA' +
  'UPRIFRgC/QAHAAoAA7ABIRcRNhchFQEBExIBUAoKBLAQBOtMZGQBOMgDwAUFAfFRCvABLAFA/sAA' +
  '//8AMvoQDOQCvAImAAIAAAEPAAMCWP/sIAAAA7ACIQAAAAAAAAQANgABAAAAAAABAAYAAAABAAAA' +
  'AAACAAcABgADAAEECQABAAwADQADAAEECQACAA4AGVBpZWNlc1JlZ3VsYXIAUABpAGUAYwBlAHMA' +
  'UgBlAGcAdQBsAGEAcgAAAAACAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAUAAAADAEQA' +
  'RQBG';
const brotli = (data: Uint8Array): Uint8Array =>
  new Uint8Array(brotliDecompressSync(data));

/** An sfnt's tables, by tag. */
function tablesOf(sfnt: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(sfnt.buffer, sfnt.byteOffset, sfnt.byteLength);
  const tables = new Map<string, Uint8Array>();
  for (let i = 0; i < view.getUint16(4); i += 1) {
    const at = 12 + 16 * i;
    const from = view.getUint32(at + 8);
    tables.set(
      String.fromCharCode(...sfnt.subarray(at, at + 4)),
      sfnt.subarray(from, from + view.getUint32(at + 12)),
    );
  }
  return tables;
}

/**
 * Each glyph of an sfnt as what it draws, whichever way its record packs
 * it: a simple glyph's box, where its contours end, its instructions and
 * its points — where each is, on the curve or off it, and the first one's
 * overlap flag — and a composite's record less its padding.
 */
function outlinesOf(tables: Map<string, Uint8Array>): string[] {
  const dv = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.length);
  const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');
  const long = dv(tables.get('head')!).getInt16(50) === 1;
  const loca = dv(tables.get('loca')!);
  const glyf = tables.get('glyf')!;
  const count = dv(tables.get('maxp')!).getUint16(4);
  const at = (i: number) =>
    long ? loca.getUint32(i * 4) : loca.getUint16(i * 2) * 2;
  const out: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const bytes = glyf.subarray(at(i), at(i + 1));
    if (!bytes.length) {
      out.push('');
      continue;
    }
    const g = dv(bytes);
    const contours = g.getInt16(0);
    if (contours < 0) {
      let end = bytes.length;
      while (end > 0 && bytes[end - 1] === 0) end -= 1;
      out.push(`composite ${hex(bytes.subarray(0, end))}`);
      continue;
    }
    const box = [2, 4, 6, 8].map((o) => g.getInt16(o));
    let p = 10;
    const ends: number[] = [];
    for (let c = 0; c < contours; c += 1, p += 2) ends.push(g.getUint16(p));
    const length = g.getUint16(p);
    const program = hex(bytes.subarray(p + 2, p + 2 + length));
    p += 2 + length;
    const flags: number[] = [];
    while (flags.length <= ends[contours - 1]) {
      const flag = bytes[p++];
      flags.push(flag);
      if (flag & 8) for (let r = bytes[p++]; r > 0; r -= 1) flags.push(flag);
    }
    const axis = (short: number, same: number): number[] => {
      let v = 0;
      return flags.map((flag) => {
        if (flag & short) v += flag & same ? bytes[p++] : -bytes[p++];
        else if (!(flag & same)) {
          v += g.getInt16(p);
          p += 2;
        }
        return v;
      });
    };
    const xs = axis(2, 16);
    const ys = axis(4, 32);
    const points = flags.map(
      (flag, n) => `${xs[n]},${ys[n]},${flag & (n ? 1 : 65)}`,
    );
    out.push(JSON.stringify([box, ends, program, points]));
  }
  return out;
}

/** `console.warn` and `console.error` held for a test, as the lines said. */
function quiet(t: { after(fn: () => void): void }): {
  warned: string[];
  errors: string[];
} {
  const { warn, error } = console;
  const said = { warned: [] as string[], errors: [] as string[] };
  console.warn = (message: unknown) => void said.warned.push(String(message));
  console.error = (message: unknown) => void said.errors.push(String(message));
  t.after(() => {
    console.warn = warn;
    console.error = error;
  });
  return said;
}

function view(node: DrawnNode): HtmlViewNode {
  return (node as unknown as { children: HtmlViewNode[] }).children[0];
}

interface LaidBox {
  el: { attribs: Record<string, string> } | null;
  style: {
    fontFamily: string;
    fontSize: number;
    color: string;
    backgroundImage: unknown;
  };
  children: LaidBox[];
}

function boxOf(el: HtmlViewNode, id: string): LaidBox {
  const root = (el as unknown as { _tree: { root: LaidBox } })._tree.root;
  const find = (box: LaidBox): LaidBox | null => {
    if (box.el?.attribs.id === id) return box;
    for (const child of box.children) {
      const hit = find(child);
      if (hit) return hit;
    }
    return null;
  };
  const hit = find(root);
  assert.ok(hit, `#${id} has a box`);
  return hit;
}

type Answer = (
  request: ResourceRequest,
) => Promise<ResourceResult | null> | ResourceResult | null;

async function mount(
  source: string,
  onResource: Answer,
  extra: Record<string, unknown> = {},
  fonts = false,
) {
  const result = await renderX11(
    h(
      'box',
      { style: { width: 400, flexDirection: 'column' } },
      h(Html, {
        source,
        partial: false,
        onResource,
        'data-testname': 'doc',
        ...extra,
      }),
    ),
    fonts
      ? { width: 440, height: 300, fonts: FONTS! }
      : { backend: 'mock' as const },
  );
  const node = view(screen.getByTestName('doc') as DrawnNode);
  return { result, node };
}

/** Let a host's promises settle, and the document catch up with them. */
async function settle(node: HtmlViewNode, rounds = 4): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
  }
  (node as unknown as { _prepare(width: number): void })._prepare(400);
}

// --- resolving ----------------------------------------------------------------

test('a URL resolves against a base, and stays as written without one', () => {
  assert.strictEqual(resolveUrl('a/b.png', null), 'a/b.png');
  assert.strictEqual(
    resolveUrl(' b.png\n', 'https://example.test/docs/page.html'),
    'https://example.test/docs/b.png',
    'the white space round an attribute value is not the URL',
  );
  assert.strictEqual(
    resolveUrl('../img/a.png', 'https://example.test/css/site.css'),
    'https://example.test/img/a.png',
  );
  assert.strictEqual(
    resolveUrl('//cdn.test/x.css', 'https://example.test/'),
    'https://cdn.test/x.css',
  );
  const data =
    'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg"/>';
  assert.strictEqual(resolveUrl(data, 'https://example.test/'), data);
  assert.strictEqual(
    resolveUrl('http://[bad', 'https://example.test/'),
    'http://[bad',
    'a pair that makes no URL is left as it was',
  );
});

test("a sheet's url()s come out absolute, wherever they stand", () => {
  const base = 'https://example.test/css/site.css';
  assert.strictEqual(
    absoluteUrls('url(a.png) no-repeat', base),
    'url("https://example.test/css/a.png") no-repeat',
  );
  assert.strictEqual(
    absoluteUrls('URL( "../b c.png" )', base),
    'url("https://example.test/b%20c.png")',
  );
  assert.strictEqual(
    absoluteUrls('image-set(url(a.png) 1x, url(b.png) 2x)', base),
    'image-set(url("https://example.test/css/a.png") 1x, ' +
      'url("https://example.test/css/b.png") 2x)',
    'inside a function too',
  );
  assert.strictEqual(
    absoluteUrls('var(--bg, url(a.png))', base),
    'var(--bg, url("https://example.test/css/a.png"))',
  );
  for (const same of [
    '"url(a.png)"',
    'url(#clip)',
    'url(data:image/png;base64,AAAA)',
    'curl(a.png)',
    'none',
  ]) {
    assert.strictEqual(absoluteUrls(same, base), same, same);
  }
});

test('the string an image-set() option starts with is a URL, and comes out absolute as a url() does', () => {
  // CSS Images 4, 2.4: `image-set("a.png" 1x)` names the image a `url()`
  // would, and it was left relative, to be resolved by a host that cannot
  // know which sheet it came from
  const base = 'https://example.test/css/site.css';
  const abs = (name: string) => `url("https://example.test/css/${name}")`;
  assert.strictEqual(
    absoluteUrls(`image-set('a.png' 1x, "b.png" type("image/png") 2x)`, base),
    `image-set(${abs('a.png')} 1x, ${abs('b.png')} type("image/png") 2x)`,
    "and a type()'s string is a string",
  );
  assert.strictEqual(
    absoluteUrls('-webkit-image-set( "a.png" 1x , url(b.png) 2x)', base),
    `-webkit-image-set( ${abs('a.png')} 1x , ${abs('b.png')} 2x)`,
  );
  assert.strictEqual(
    absoluteUrls('image-set(linear-gradient(red, blue) 1x, "c.png")', base),
    `image-set(linear-gradient(red, blue) 1x, ${abs('c.png')})`,
  );
  assert.strictEqual(
    absoluteUrls(`var(--x, image-set('v.png'))`, base),
    `var(--x, image-set(${abs('v.png')}))`,
  );
  for (const same of [
    '"a.png"',
    'foo-image-set("a.png")',
    'image-set("#a" 1x, "data:image/png;base64,AAAA" 2x)',
  ]) {
    assert.strictEqual(absoluteUrls(same, base), same, same);
  }
});

test("a url()'s request modifiers come out absolute with it, in the grammar's order", () => {
  const base = 'https://example.test/css/site.css';
  assert.strictEqual(
    absoluteUrls(
      'url( "a.png" referrer-policy(origin) cross-origin(anonymous) ) no-repeat',
      base,
    ),
    'url("https://example.test/css/a.png" cross-origin(anonymous) ' +
      'referrer-policy(origin)) no-repeat',
  );
  assert.strictEqual(
    absoluteUrls('image-set(url("b.png" integrity("sha256-x")) 2x)', base),
    'image-set(url("https://example.test/css/b.png" integrity("sha256-x")) 2x)',
  );
});

test("an image a url()'s integrity() holds to is in only where its bytes are what it says, and a policy it says is the one it is asked under", async () => {
  const png = new Uint8Array(
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAIAAAACUFjqAAAAIUlEQVR4AX3BAQEAAAiDMKR/' +
        '59uA7UaRJEmSJEmSJEmS9EEsAROhAw00AAAAAElFTkSuQmCC',
      'base64',
    ),
  );
  const digest = createHash('sha384').update(png).digest('base64');
  const asked: ResourceRequest[] = [];
  const urls = new UrlResolver();
  urls.setBase('https://a.example/page');
  const store = new ResourceStore(
    (request) => {
      asked.push(request);
      return Promise.resolve({ kind: 'image', bytes: png });
    },
    () => {},
    urls,
    // the document's origin is said, and never its base's
    () => originAt('https://a.example/page'),
  );
  const settled: string[] = [];
  store.settled = (key) => void settled.push(key);
  const keys = {
    holds: requestKeyed('https://a.example/a.png', {
      mode: null,
      integrity: `sha384-${digest}`,
      referrerPolicy: 'no-referrer',
    }),
    wrong: requestKeyed('https://a.example/b.png', {
      mode: null,
      integrity: 'sha256-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    }),
    // another origin's, with no CORS, may not be checked at all
    opaque: requestKeyed('https://b.example/c.png', {
      mode: null,
      integrity: `sha384-${digest}`,
    }),
    // and metadata that names no hash SRI knows holds of anything
    unknown: requestKeyed('https://b.example/d.png', {
      mode: null,
      integrity: 'md5-x',
    }),
  };
  for (const key of Object.values(keys)) {
    store.request({ url: key, kind: 'image', element: null as never }, true);
  }
  for (let i = 0; settled.length < 4 && i < 400; i += 1) {
    await new Promise((go) => setTimeout(go, 5));
  }
  assert.deepEqual(
    Object.fromEntries(
      Object.entries(keys).map(([k, v]) => [k, store.state(v)]),
    ),
    { holds: 'ready', wrong: 'failed', opaque: 'failed', unknown: 'ready' },
  );
  const a = asked.find((r) => r.url === 'https://a.example/a.png');
  assert.equal(a?.referrerPolicy, 'no-referrer');
  assert.equal(a?.policyOfUrl, true);
  assert.equal(
    asked.find((r) => r.url === 'https://a.example/b.png')?.referrerPolicy,
    undefined,
  );
});

test('a sheet parsed with a base resolves its imports and its values', () => {
  const sheet = parseStylesheet(
    '@import "reset.css"; @import url(//cdn.test/x.css) screen;' +
      'p { background: url(../img/bg.png) }',
    0,
    new Map(),
    'https://example.test/css/site.css',
  );
  assert.deepStrictEqual(sheet.imports, [
    'https://example.test/css/reset.css',
    'https://cdn.test/x.css',
  ]);
  assert.strictEqual(
    sheet.rules[0].declarations[0].value,
    'url("https://example.test/img/bg.png")',
  );
  const bare = parseStylesheet('p { background: url(../img/bg.png) }');
  assert.strictEqual(
    bare.rules[0].declarations[0].value,
    'url(../img/bg.png)',
    'with none, as written',
  );
});

// --- @font-face ---------------------------------------------------------------

test('@font-face rules are read, descriptor by descriptor', () => {
  const sheet = parseStylesheet(
    `@font-face {
       font-family: "Open Sans";
       src: local("Open Sans"), url(os.woff2) format("woff2"),
            url('os.woff') format(woff), url(os.eot?#iefix) format("embedded-opentype");
       font-weight: 300 800;
       font-style: oblique 10deg;
       font-stretch: 100% 75%;
       unicode-range: U+0000-00FF, U+0131, U+4??;
     }
     @font-face { font-family: Icons Two; src: url(i.ttf); font-weight: bold;
                  font-family: not, a list; unicode-range: nonsense;
                  font-stretch: condensed; font-stretch: -10% }
     @font-face { font-family: sans-serif; src: url(hijack.ttf) }
     @font-face { font-family: "Only Local";
                  src: local(Gentium Bold), local("Gentium-Bold") }
     @font-face { font-family: Keyword; src: local(inherit), local(serif) }
     @font-face { font-family: Nothing; src: format("woff2") }
     @media (max-width: 600px) {
       @font-face { font-family: Small; src: url(s.woff2) }
     }`,
    0,
    new Map(),
    'https://example.test/css/fonts.css',
  );
  const [open, icons, local, small] = sheet.fontFaces;
  assert.deepStrictEqual(
    sheet.fontFaces.map((f) => f.family),
    ['Open Sans', 'Icons Two', 'Only Local', 'Small'],
    'no generic name, and no rule without a source',
  );
  assert.deepStrictEqual(open, {
    family: 'Open Sans',
    sources: [
      { local: 'Open Sans' },
      { url: 'https://example.test/css/os.woff2', format: 'woff2' },
      { url: 'https://example.test/css/os.woff', format: 'woff' },
      {
        url: 'https://example.test/css/os.eot?#iefix',
        format: 'embedded-opentype',
      },
    ],
    weight: [300, 800],
    style: 'italic',
    oblique: true,
    stretch: [75, 100],
    unicodeRange: [
      [0, 0xff],
      [0x131, 0x131],
      [0x400, 0x4ff],
    ],
    media: null,
    // and the matching descriptors as written, which `FontFace` reads
    written: { stretch: '100% 75%', style: 'oblique 10deg', weight: '300 800' },
  } satisfies FontFaceRule);
  assert.strictEqual(icons.family, 'Icons Two', 'a list is no family');
  assert.deepStrictEqual(icons.weight, [700, 700]);
  assert.strictEqual(icons.unicodeRange, null, 'nonsense is dropped');
  assert.deepStrictEqual(
    icons.stretch,
    [75, 75],
    'a keyword is its width, and a width below nothing is dropped',
  );
  assert.strictEqual(local.stretch, null, 'and none is `auto`');
  // A family of `local()`s alone is a family the document declares, and its
  // rule is kept: dropped, the name went to the system as any other would.
  assert.deepStrictEqual(
    local.sources,
    [{ local: 'Gentium Bold' }, { local: 'Gentium-Bold' }],
    'a name as identifiers or as a string, and never a keyword',
  );
  assert.strictEqual(small.family, 'Small');
  assert.ok(small.media, 'a face in @media keeps its condition');
});

test('a face is matched as CSS Fonts 4 matches one', () => {
  const face = (
    lo: number,
    hi = lo,
    style: 'normal' | 'italic' = 'normal',
    stretch: [number, number] | null = null,
  ) => ({
    rule: {
      family: 'F',
      sources: [],
      weight: [lo, hi] as [number, number],
      style,
      stretch,
      unicodeRange: null,
      media: null,
    },
  });
  const weights = [face(300), face(400), face(700)];
  const pick = (faces: ReturnType<typeof face>[], w: number, italic = false) =>
    bestFace(faces, w, italic)?.rule.weight[0];
  assert.strictEqual(pick(weights, 400), 400);
  assert.strictEqual(pick(weights, 600), 700, 'above 500: heavier first');
  assert.strictEqual(pick(weights, 350), 300, 'below 400: lighter first');
  assert.strictEqual(pick(weights, 500), 400, 'up to 500, then down');
  assert.strictEqual(
    pick([face(300), face(500), face(700)], 450),
    500,
    'between 400 and 500: up to 500 before down',
  );
  assert.strictEqual(pick([face(100, 900)], 650), 100, 'inside a range');
  assert.strictEqual(
    pick([face(400), face(700, 700, 'italic')], 400, true),
    700,
    'the slant before the weight',
  );
  // and the width before both: at or under normal the nearest narrower,
  // then the nearest wider, and over it the other way round
  const widths = [
    face(400, 400, 'normal', null),
    face(500, 500, 'normal', [75, 75]),
    face(600, 600, 'normal', [125, 150]),
  ];
  const width = (w: number) => bestFace(widths, 400, false, w)?.rule.weight[0];
  assert.strictEqual(width(100), 400, '`auto` is the normal width');
  assert.strictEqual(width(80), 500, 'narrower first');
  assert.strictEqual(width(50), 500, 'then wider');
  assert.strictEqual(width(110), 600, 'over normal, wider first');
  assert.strictEqual(width(140), 600, 'inside a range');
  assert.strictEqual(width(300), 600, 'then narrower');
  assert.strictEqual(
    bestFace(
      [face(400, 400, 'italic'), face(400, 400, 'normal', [75, 75])],
      400,
      true,
      75,
    )?.rule.style,
    'normal',
    'the width before the slant',
  );
});

test('an oblique face is matched apart from an italic one, and oblique-only keeps an italic off it', () => {
  // CSS Fonts 4 (5.2): an italic tries the italic faces, then the oblique
  // ones, then the upright; an oblique the oblique faces, then the upright,
  // which is an oblique of 0deg, then the italic (csswg-drafts#9389, WPT's
  // italic-oblique-fallback); and an italic under `font-synthesis-style:
  // oblique-only` takes no oblique face, but the upright
  // (csswg-drafts#9390)
  const face = (style: 'normal' | 'italic' | 'oblique') => ({
    rule: {
      family: 'F',
      sources: [],
      weight: [400, 400] as [number, number],
      style: style === 'normal' ? ('normal' as const) : ('italic' as const),
      ...(style === 'oblique' && { oblique: true as const }),
      stretch: null,
      unicodeRange: null,
      media: null,
    },
    style,
  });
  const upright = face('normal');
  const italic = face('italic');
  const oblique = face('oblique');
  const pick = (faces: ReturnType<typeof face>[], slant: Slant) =>
    bestFace(faces, 400, slant)?.style;
  assert.strictEqual(pick([upright, oblique], 'italic'), 'oblique');
  assert.strictEqual(pick([upright, oblique], 'oblique'), 'oblique');
  assert.strictEqual(pick([upright, oblique], 'italic-only'), 'normal');
  assert.strictEqual(pick([upright, oblique], 'normal'), 'normal');
  assert.strictEqual(pick([upright, italic, oblique], 'italic'), 'italic');
  assert.strictEqual(pick([upright, italic, oblique], 'oblique'), 'oblique');
  assert.strictEqual(pick([upright, italic], 'oblique'), 'normal');
  assert.strictEqual(pick([italic], 'oblique'), 'italic');
  assert.strictEqual(pick([italic, oblique], 'normal'), 'oblique');
  assert.strictEqual(pick([upright, italic], 'italic-only'), 'italic');
  assert.strictEqual(bestFace([upright, oblique], 400, true)?.style, 'oblique');
});

test('an oblique is matched by its angle: the faces that hold it, then the steeper or the shallower by how steep it is, then the other side, and the italic last', () => {
  // CSS Fonts 4 (5.2) and WPT's matching/*-over-weight* tests: the slant is
  // matched before the weight, an upright is an oblique of 0deg, and a
  // negative angle is matched as its negation
  const face = (style: string, weight = 400) => ({
    rule: {
      family: 'F',
      sources: [],
      weight: [weight, weight] as [number, number],
      style: style === 'normal' ? ('normal' as const) : ('italic' as const),
      ...(style.startsWith('oblique') && { oblique: true as const }),
      stretch: null,
      unicodeRange: null,
      media: null,
      written: { style },
    },
    style,
  });
  const steep = face('oblique 45deg 60deg');
  const shallow = face('oblique 5deg 8deg', 700);
  const back = face('oblique -30deg -20deg');
  const italic = face('italic');
  const upright = face('normal');
  const all = [steep, shallow, back, italic, upright];
  const pick = (faces: typeof all, slant: Slant, angle: number | null) =>
    bestFace(faces, 400, slant, 100, angle)?.style;
  assert.strictEqual(pick(all, 'oblique', 50), 'oblique 45deg 60deg');
  // 20deg is past 11deg: the steeper first, whatever the weight
  assert.strictEqual(pick(all, 'oblique', 20), 'oblique 45deg 60deg');
  // 3deg is not: the shallower first, but of the positive angles alone, so an
  // upright's 0deg comes after the steeper (WPT's at-font-face-font-matching,
  // as Firefox has it; Chromium and WebKit take the upright)
  assert.strictEqual(
    pick([steep, shallow, upright], 'oblique', 3),
    'oblique 5deg 8deg',
  );
  // and with none below it, the steeper nearest it
  assert.strictEqual(pick([steep, shallow], 'oblique', 3), 'oblique 5deg 8deg');
  assert.strictEqual(pick([steep, shallow], 'oblique', 9), 'oblique 5deg 8deg');
  // with nothing on its side, the other side before the italic, upright
  // text too (WPT's at-font-face-font-matching)
  for (const angle of [0, 10, 20]) {
    assert.strictEqual(
      pick([italic, back], 'oblique', angle),
      'oblique -30deg -20deg',
    );
  }
  assert.strictEqual(
    pick([italic, back], 'normal', null),
    'oblique -30deg -20deg',
  );
  assert.strictEqual(pick([back, upright], 'oblique', 20), 'normal');
  // the negative side mirrors it
  assert.strictEqual(pick(all, 'oblique', -25), 'oblique -30deg -20deg');
  assert.strictEqual(
    pick([steep, back], 'oblique', -10),
    'oblique -30deg -20deg',
  );
  // an upright takes the faces nearest 0deg on the positive side first
  assert.strictEqual(
    pick([steep, shallow, back], 'normal', null),
    'oblique 5deg 8deg',
  );
  // an italic falls to the obliques as one of 14deg, weight choosing among
  // those that hold it (WPT's oblique-last-resort-weight-selection)
  const wide = face('oblique 14deg 30deg');
  const bold = face('oblique 5deg 14deg', 700);
  assert.strictEqual(
    pick([bold, wide], 'italic-only', null),
    'oblique 14deg 30deg',
  );
  assert.strictEqual(pick([bold, wide], 'italic', null), 'oblique 14deg 30deg');
});

// --- GIF ----------------------------------------------------------------------

// Pillow's, 16 colours: palette entry i is (16i, 255 − 16i, 48i) mod 256,
// and the pixel at (x, y) is entry (3x + 5y) mod 16 — enough runs that the
// codes grow past their starting width.
const PALETTE = (i: number) => [
  (i * 16) % 256,
  (255 - i * 16) % 256,
  (i * 48) % 256,
];
const PLAIN_GIF =
  'R0lGODdhEAAQAIMAAAD/ABDvMCDfYDDPkEC/wFCv8GCfIHCPUIB/gJBvsKBf4LBPEMA/QNAvcOAf' +
  'oPAP0CwAAAAAEAAQAAAIaQABDDCQgMEDAQUQLHAQgMABBQ0SLmz4sIFAggYFQLxY8KBEhg49KgRZ' +
  'kSMDhxsHdkQ4MsDKjxRTGiAp86VClRlhorTYcqdJjxZxipyIkiXRkkKRYhwKMmdPpQliBl1q1AFV' +
  'nUiP1nQaEAA7';
// the same pattern at 12 by 20, stored interlaced
const INTERLACED_GIF =
  'R0lGODdhDAAUAIMAAAD/ABDvMCDfYDDPkEC/wFCv8GCfIHCPUIB/gJBvsKBf4LBPEMA/QNAvcOAf' +
  'oPAP0CwAAAAADAAUAEAIZQABDDCQgMEDAQUQLHAQQCFDAgcUNBBIkGLBgwkXBoAo0aJBhB8zPozY' +
  'oOPAiwgdbiTpEaNKjhNPhnzJUqbLBSJXmjRwc2RHlDk52kypkUBMgjMX1kTqUudRlEWXFgy6tKdT' +
  'AAEBADs=';
// the one-pixel transparent spacer every table layout of its day used
const SPACER_GIF = 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

const bytesOf = (base64: string) =>
  new Uint8Array(Buffer.from(base64, 'base64'));

function assertPattern(gif: string, width: number, height: number): void {
  const decoded = decodeGif(bytesOf(gif));
  assert.ok(decoded, 'decodes');
  assert.strictEqual(decoded.width, width);
  assert.strictEqual(decoded.height, height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const o = (y * width + x) * 4;
      assert.deepStrictEqual(
        [...decoded.data.subarray(o, o + 4)],
        [...PALETTE((x * 3 + y * 5) % 16), 255],
        `pixel ${x},${y}`,
      );
    }
  }
}

test("a GIF's first frame is decoded, its codes growing", () => {
  assertPattern(PLAIN_GIF, 16, 16);
});

test('an interlaced GIF has its rows put back in order', () => {
  assertPattern(INTERLACED_GIF, 12, 20);
});

test("a GIF's transparent colour is transparent", () => {
  const spacer = decodeGif(bytesOf(SPACER_GIF));
  assert.ok(spacer);
  assert.deepStrictEqual([...spacer.data], [0, 0, 0, 0]);
});

test('bytes that are not a GIF, or stop short, decode to nothing or less', () => {
  assert.strictEqual(decodeGif(new Uint8Array([0x89, 0x50, 0x4e, 0x47])), null);
  const whole = bytesOf(PLAIN_GIF);
  const cut = decodeGif(whole.subarray(0, whole.length - 40));
  assert.ok(cut, 'a frame cut short is still a frame');
  assert.strictEqual(cut.width, 16);
});

const RGB: [number, number, number][] = [
  [255, 0, 0],
  [0, 255, 0],
  [0, 0, 255],
  [255, 255, 255],
];

/** The screen's pixels as colour indices into `RGB`, or -1 where it is
 *  transparent. */
function indicesOf(data: Uint8Array): number[] {
  const out: number[] = [];
  for (let o = 0; o < data.length; o += 4) {
    out.push(
      data[o + 3] === 0
        ? -1
        : RGB.findIndex(
            ([r, g, b]) =>
              data[o] === r && data[o + 1] === g && data[o + 2] === b,
          ),
    );
  }
  return out;
}

test('a GIF with no colour table is a transparent image, where a page puts one for a spacer', () => {
  // the smallest there is, and the one Apple's pages inline
  for (const data of [
    'R0lGODlhAQABAHAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==',
    'R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==',
  ]) {
    const gif = decodeGif(new Uint8Array(Buffer.from(data, 'base64')));
    assert.ok(gif, data);
    assert.deepEqual([gif.width, gif.height], [1, 1]);
    assert.deepEqual([...gif.data], [0, 0, 0, 0]);
  }
});

test("a GIF's frames are found, each with its delay, and its loop count is its plays", () => {
  const frames = [
    { pixels: [0, 0, 0, 0], delay: 20 },
    { pixels: [1, 1, 1, 1], delay: 0 },
    { pixels: [2, 2, 2, 2], delay: 1 },
    { pixels: [3, 3, 3, 3], delay: 2 },
  ];
  const file = readGif(gifBytes({ width: 2, height: 2, palette: RGB, frames }));
  assert.ok(file);
  assert.deepStrictEqual(
    file.frames.map((f) => f.delay),
    [200, 100, 100, 20],
    'a delay of 10 ms or less is shown for 100, as browsers show it',
  );
  assert.strictEqual(file.plays, 1, 'with no loop extension, once');
  const forever = gifBytes({
    width: 2,
    height: 2,
    palette: RGB,
    frames,
    loops: 0,
  });
  assert.strictEqual(readGif(forever)?.plays, Infinity);
  const twice = gifBytes({
    width: 2,
    height: 2,
    palette: RGB,
    frames,
    loops: 2,
  });
  assert.strictEqual(readGif(twice)?.plays, 3, 'the count, and the first play');
});

test("a GIF's frames are drawn over each other, each leaving what its disposal says", () => {
  const file = readGif(
    gifBytes({
      width: 2,
      height: 2,
      palette: RGB,
      frames: [
        { pixels: [0, 0, 0, 0] },
        // the top row, kept
        { pixels: [1, 1], height: 1, disposal: 1 },
        // the left column, cleared after
        { pixels: [2, 2], width: 1, disposal: 2 },
        // the right column, put back after; its first pixel not drawn
        { pixels: [3, 3], left: 1, width: 1, disposal: 3, transparent: 3 },
        { pixels: [3], left: 1, top: 1, width: 1, height: 1 },
      ],
    }),
  );
  assert.ok(file);
  const canvas = new GifCanvas(file);
  const at = (i: number) => indicesOf(canvas.at(i));
  assert.deepStrictEqual(at(0), [0, 0, 0, 0]);
  assert.deepStrictEqual(at(1), [1, 1, 0, 0]);
  assert.deepStrictEqual(at(2), [2, 1, 2, 0]);
  assert.deepStrictEqual(at(3), [-1, 1, -1, 0], 'the column before cleared');
  assert.deepStrictEqual(at(4), [-1, 1, -1, 3], 'and this one put back first');
  assert.deepStrictEqual(at(1), [1, 1, 0, 0], 'going back starts again');
  assert.deepStrictEqual(
    indicesOf(
      decodeGif(
        gifBytes({
          width: 2,
          height: 2,
          palette: RGB,
          frames: [{ pixels: [3, 2, 1, 0] }, { pixels: [0, 0, 0, 0] }],
        }),
      )!.data,
    ),
    [3, 2, 1, 0],
    'decodeGif is the first frame',
  );
});

/** GIF's LZW (Appendix F), as an encoder writes it: codes grow from one bit
 *  past the minimum to twelve, and a clear code goes in when the table is
 *  full. The decoder's table, strings and widening are what this reads. */
function lzwBytes(indices: Uint8Array, min: number): number[] {
  const clear = 1 << min;
  const end = clear + 1;
  const out: number[] = [];
  let bits = 0;
  let count = 0;
  let size = min + 1;
  const put = (code: number) => {
    bits |= code << count;
    count += size;
    while (count >= 8) {
      out.push(bits & 0xff);
      bits >>>= 8;
      count -= 8;
    }
  };
  let table = new Map<string, number>();
  let next = end + 1;
  put(clear);
  let prefix = '';
  for (const index of indices) {
    const tried = prefix + String.fromCharCode(index);
    if (tried.length === 1 || table.has(tried)) {
      prefix = tried;
      continue;
    }
    put(prefix.length === 1 ? prefix.charCodeAt(0) : table.get(prefix)!);
    if (next < 4096) {
      table.set(tried, next);
      next += 1;
      if (next - 1 === 1 << size && size < 12) size += 1;
    } else {
      put(clear);
      table = new Map();
      next = end + 1;
      size = min + 1;
    }
    prefix = String.fromCharCode(index);
  }
  put(prefix.length === 1 ? prefix.charCodeAt(0) : table.get(prefix)!);
  put(end);
  if (count) out.push(bits & 0xff);
  return out;
}

test('a GIF with real LZW data decodes to the indices it was made of', () => {
  for (let seed = 1; seed <= 24; seed += 1) {
    const rand = mulberry32(seed);
    const min = 2 + (seed % 7);
    const colours = 1 << min;
    const width = 40 + Math.floor(rand() * 90);
    const height = 30 + Math.floor(rand() * 90);
    // runs and repeats, so the strings grow and the code that is being
    // defined is read as it is defined, and noise, so the table fills
    const indices = new Uint8Array(width * height);
    for (let i = 0; i < indices.length;) {
      const run = 1 + Math.floor(rand() * (seed % 3 === 0 ? 3 : 40));
      const value = Math.floor(rand() * colours);
      const noisy = rand() < 0.4;
      for (let k = 0; k < run && i < indices.length; k += 1, i += 1) {
        indices[i] = noisy ? Math.floor(rand() * colours) : value;
      }
    }
    const palette: number[] = [];
    for (let c = 0; c < colours; c += 1)
      palette.push(c, 255 - c, (c * 7) & 255);
    const out: number[] = [...'GIF89a'].map((c) => c.charCodeAt(0));
    out.push(width & 255, width >> 8, height & 255, height >> 8);
    out.push(0x80 | (min - 1), 0, 0, ...palette);
    out.push(
      0x2c,
      0,
      0,
      0,
      0,
      width & 255,
      width >> 8,
      height & 255,
      height >> 8,
    );
    out.push(0, min);
    const data = lzwBytes(indices, min);
    for (let at = 0; at < data.length; at += 255) {
      const block = data.slice(at, at + 255);
      out.push(block.length, ...block);
    }
    out.push(0, 0x3b);
    const decoded = decodeGif(new Uint8Array(out));
    assert.ok(decoded, `seed ${seed}: the file reads`);
    for (let i = 0; i < indices.length; i += 1) {
      const c = indices[i];
      const at = i * 4;
      const same =
        decoded!.data[at] === c &&
        decoded!.data[at + 1] === 255 - c &&
        decoded!.data[at + 2] === ((c * 7) & 255);
      if (!same) {
        assert.fail(
          `seed ${seed} (min ${min}): pixel ${i} of ${indices.length}`,
        );
      }
    }
  }
});

test('a frame made smaller is the mean of the pixels it stands for, as bytes and as words', () => {
  const rand = mulberry32(7);
  for (const offset of [0, 1]) {
    const noise = new Uint8Array(40 * 40 * 4 + 1);
    for (let i = 0; i < noise.length; i += 1)
      noise[i] = Math.floor(rand() * 256);
    const frame = noise.subarray(offset, offset + 40 * 40 * 4);
    const animation = new AnimatedImage(
      {
        width: 40,
        height: 40,
        plays: 0,
        frames: Array.from({ length: 6000 }, () => ({ delay: 10 })) as never,
        at: () => frame,
      },
      (rgba) => ({ ...rgba }),
    );
    const small = animation.image(0, 20) as { data: Uint8Array };
    for (let y = 0; y < 20; y += 1) {
      for (let x = 0; x < 20; x += 1) {
        for (let k = 0; k < 4; k += 1) {
          const at = (px: number, py: number) => frame[(py * 40 + px) * 4 + k];
          const mean =
            (at(2 * x, 2 * y) +
              at(2 * x + 1, 2 * y) +
              at(2 * x, 2 * y + 1) +
              at(2 * x + 1, 2 * y + 1)) >>
            2;
          assert.strictEqual(
            small.data[(y * 20 + x) * 4 + k],
            mean,
            `offset ${offset}, ${x},${y},${k}`,
          );
        }
      }
    }
  }
});

test('an animation of frames too large to keep is made smaller to be drawn smaller, and a draw of the frame asks for it', () => {
  const frames = Array.from({ length: 20 }, (_, i) => ({ delay: 100, i }));
  const made: { width: number; height: number; data: Uint8Array }[] = [];
  const animation = new AnimatedImage(
    {
      width: 1000,
      height: 1000,
      plays: 0,
      frames: frames as never,
      at: (index) => {
        const data = new Uint8Array(1000 * 1000 * 4);
        for (let p = 0; p < data.length; p += 4) {
          data[p] = index * 10;
          data[p + 3] = 255;
        }
        return data;
      },
    },
    (rgba) => {
      made.push(rgba);
      return { ...rgba };
    },
  );
  const whole = animation.image(0) as { width: number };
  assert.strictEqual(whole.width, 1000, 'no size asked: as it is');
  const small = AnimatedImage.reframe(whole, 200) as {
    width: number;
    height: number;
    data: Uint8Array;
  };
  assert.strictEqual(small.width, 200);
  assert.strictEqual(small.height, 200);
  assert.strictEqual(small.data[0], 0);
  assert.strictEqual(small.data[3], 255, 'opaque stays opaque');
  const next = animation.image(3) as { width: number; data: Uint8Array };
  assert.strictEqual(next.width, 200, 'the frames after are as small');
  assert.strictEqual(next.data[0], 30, 'and are the frame asked for');
  const bigger = AnimatedImage.reframe(next, 400) as { width: number };
  assert.strictEqual(bigger.width, 500, 'a larger draw has the frame larger');
  assert.strictEqual(
    AnimatedImage.reframe({ width: 5 }, 100) instanceof AnimatedImage,
    false,
  );
});

test('an animated GIF shows each frame for its delay, from its first showing, and rests on the last', () => {
  const file = readGif(
    gifBytes({
      width: 1,
      height: 1,
      palette: RGB,
      loops: 1,
      frames: [
        { pixels: [0], delay: 20 },
        { pixels: [1], delay: 30 },
      ],
    }),
  )!;
  const made: number[] = [];
  const animation = new AnimatedImage(gifAnimation(file), (rgba) => {
    made.push(rgba.data[1]);
    return { ...rgba };
  });
  assert.strictEqual(animation.indexAt(1000), 0, 'the clock starts here');
  assert.strictEqual(animation.nextChange(1000), 1200);
  assert.strictEqual(animation.indexAt(1199), 0);
  assert.strictEqual(animation.indexAt(1200), 1);
  assert.strictEqual(animation.nextChange(1250), 1500);
  assert.strictEqual(animation.indexAt(1500), 0, 'the second play');
  assert.strictEqual(animation.nextChange(1600), 1700);
  assert.strictEqual(animation.indexAt(1999), 1);
  assert.strictEqual(animation.nextChange(2000), null, 'two plays, then over');
  assert.strictEqual(animation.indexAt(5000), 1, 'resting on the last frame');
  const first = animation.image(0);
  assert.strictEqual(animation.image(1), animation.image(1));
  assert.strictEqual(animation.image(0), first, 'a frame is made once');
  assert.deepStrictEqual(made, [0, 255]);
});

// --- WebP --------------------------------------------------------------------

// Made with libwebp's cwebp and webpmux, 4 by 4. BLEND_WEBP: red for 200 ms;
// a 2 by 2 green square at (2, 2) for 300, not blended and disposed of to
// transparent after; a blue top row over transparency, blended, for 0 —
// which is 100 — and a loop count of 2.
const BLEND_WEBP =
  'UklGRrYAAABXRUJQVlA4WAoAAAASAAAAAwAAAwAAQU5JTQYAAAD/////AgBBTk1GKAAAAAAAAAAA' +
  'AAMAAAMAAMgAAAJWUDhMDwAAAC8DwAAABxD9j/4HIqL/AQBBTk1GKAAAAAEAAAEAAAEAAAEAACwB' +
  'AANWUDhMDwAAAC8BQAAAB9D/iP4HIqL/AQBBTk1GKgAAAAAAAAAAAAMAAAMAAAAAAABWUDhMEQAA' +
  'AC8DwAAQDxAx//MfjHmI6H8EAA==';
// red, then the blue top row not blended: it replaces the red, transparency
// and all; looping for ever
const REPLACE_WEBP =
  'UklGRoYAAABXRUJQVlA4WAoAAAASAAAAAwAAAwAAQU5JTQYAAAD/////AABBTk1GKAAAAAAAAAAA' +
  'AAMAAAMAAMgAAAJWUDhMDwAAAC8DwAAABxD9j/4HIqL/AQBBTk1GKgAAAAAAAAAAAAMAAAMAACwB' +
  'AAJWUDhMEQAAAC8DwAAQDxAx//MfjHmI6H8EAA==';
// the same two frames lossy, the second with its alpha in an ALPH chunk
const LOSSY_WEBP =
  'UklGRvIAAABXRUJQVlA4WAoAAAASAAAAAwAAAwAAQU5JTQYAAAD/////AABBTk1GTAAAAAAAAAAA' +
  'AAMAAAMAAGQAAAJWUDggNAAAADACAJ0BKgQABAAAwBIloAJ0ugH4AfgABGgAAP76IZf/d5qw03f1' +
  'rf/1o5+uif60c/9ZWABBTk1GcgAAAAAAAAAAAAMAAAMAAGQAAAJBTFBIDAAAAAEPMP8REWIeIvof' +
  'AVZQOCBGAAAAcAIAnQEqBAAEAADAEiWoAnRrgMEA9f8D0QCteAD+//4juuD6NmKf/+rb/5ovw8Z/' +
  '0J//+cVf5ovw8Z/0Eps2ZwVi3nwAAA==';

/** image-in-browser's decoder, as `resources.ts` hands it a frame. */
const decodeStill = (bytes: Uint8Array) => {
  const decoded = new WebPDecoder().decode({ bytes, frameIndex: 0 });
  return decoded
    ? {
        width: decoded.width,
        height: decoded.height,
        data: decoded.getBytes({ order: 0 }),
      }
    : null;
};

test("an animated WebP's frames are found, with their delays, flags and plays", () => {
  const file = readAnimatedWebP(bytesOf(BLEND_WEBP));
  assert.ok(file);
  assert.deepStrictEqual([file.width, file.height, file.plays], [4, 4, 2]);
  assert.deepStrictEqual(
    file.frames.map((f) => [f.left, f.top, f.width, f.height, f.delay]),
    [
      [0, 0, 4, 4, 200],
      [2, 2, 2, 2, 300],
      [0, 0, 4, 4, 100],
    ],
  );
  assert.deepStrictEqual(
    file.frames.map((f) => [f.blend, f.dispose]),
    [
      [false, false],
      [false, true],
      [true, false],
    ],
  );
  assert.strictEqual(readAnimatedWebP(bytesOf(REPLACE_WEBP))?.plays, Infinity);
  assert.strictEqual(readAnimatedWebP(bytesOf(PLAIN_GIF)), null);
});

test("an animated WebP's frames blend, replace and are disposed of as their flags say", () => {
  const R = [255, 0, 0, 255];
  const G = [0, 255, 0, 255];
  const B = [0, 0, 255, 255];
  const T = [0, 0, 0, 0];
  const canvas = new WebPCanvas(
    readAnimatedWebP(bytesOf(BLEND_WEBP))!,
    decodeStill,
  );
  const at = (i: number) => {
    const data = canvas.at(i);
    const out: number[][] = [];
    for (let o = 0; o < data.length; o += 4) {
      // a transparent pixel's colour is anything
      out.push(data[o + 3] ? [...data.subarray(o, o + 4)] : T);
    }
    return out;
  };
  assert.deepStrictEqual(at(0), new Array(16).fill(R));
  assert.deepStrictEqual(at(1), [
    R,
    R,
    R,
    R,
    R,
    R,
    R,
    R,
    R,
    R,
    G,
    G,
    R,
    R,
    G,
    G,
  ]);
  assert.deepStrictEqual(
    at(2),
    [B, B, B, B, R, R, R, R, R, R, T, T, R, R, T, T],
    'the square cleared after it showed, and the row blended over the rest',
  );
  const replaced = new WebPCanvas(
    readAnimatedWebP(bytesOf(REPLACE_WEBP))!,
    decodeStill,
  ).at(1);
  assert.deepStrictEqual(
    [replaced[2], replaced[3], replaced[19], replaced[63]],
    [255, 255, 0, 0],
    'not blended, its transparency replaces the red',
  );
  const lossy = new WebPCanvas(
    readAnimatedWebP(bytesOf(LOSSY_WEBP))!,
    decodeStill,
  ).at(1);
  assert.deepStrictEqual(
    [lossy[3], lossy[63]],
    [255, 0],
    "a lossy frame's alpha is its ALPH chunk's",
  );
  assert.ok(lossy[2] > 200 && lossy[0] < 60, 'and its colour its own');
});

/** A PNG chunk: its length, name, data and CRC. */
function pngChunk(name: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i += 1) out[4 + i] = name.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32Of(out.subarray(4, 8 + data.length)));
  return out;
}

function crc32Of(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of bytes) {
    c ^= byte;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}

const u32be = (...ns: number[]) => {
  const out = new Uint8Array(ns.length * 4);
  ns.forEach((n, i) => new DataView(out.buffer).setUint32(i * 4, n));
  return out;
};

/** RGBA pixels, `width` across, as a PNG's compressed scanlines. */
function scanlines(width: number, pixels: number[][]): Uint8Array {
  const rows: number[] = [];
  for (let i = 0; i < pixels.length; i += 1) {
    if (i % width === 0) rows.push(0);
    rows.push(...pixels[i]);
  }
  return new Uint8Array(deflateSync(new Uint8Array(rows)));
}

interface ApngFrameSpec {
  left: number;
  top: number;
  width: number;
  pixels: number[][];
  dispose: number;
  blend: number;
}

/** An animated PNG: the first frame is its default image. `seqFrom` moves
 *  the sequence numbers, to break them. */
function apngBytes(
  width: number,
  height: number,
  frames: ApngFrameSpec[],
  plays: number,
  seqFrom = 0,
): Uint8Array {
  const parts: Uint8Array[] = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', new Uint8Array([...u32be(width, height), 8, 6, 0, 0, 0])),
    pngChunk('acTL', u32be(frames.length, plays)),
  ];
  let seq = seqFrom;
  frames.forEach((f, i) => {
    const h = f.pixels.length / f.width;
    const control = new Uint8Array(26);
    control.set(u32be(seq++, f.width, h, f.left, f.top));
    control.set([0, 5, 0, 100, f.dispose, f.blend], 20);
    parts.push(pngChunk('fcTL', control));
    const data = scanlines(f.width, f.pixels);
    if (i === 0) parts.push(pngChunk('IDAT', data));
    else
      parts.push(pngChunk('fdAT', new Uint8Array([...u32be(seq++), ...data])));
  });
  parts.push(pngChunk('IEND', new Uint8Array(0)));
  return Buffer.concat(parts);
}

const decodePngStill = (bytes: Uint8Array) => {
  const decoded = new PngDecoder().decode({ bytes });
  return decoded
    ? {
        width: decoded.width,
        height: decoded.height,
        data: decoded.getBytes({ order: 0 }),
      }
    : null;
};

test("an animated PNG's frames are found, and drawn as their fcTL says", () => {
  const R = [255, 0, 0, 255];
  const G = [0, 255, 0, 255];
  const B = [0, 0, 255, 255];
  const T = [0, 0, 0, 0];
  const frames: ApngFrameSpec[] = [
    { left: 0, top: 0, width: 2, pixels: [R, R], dispose: 0, blend: 0 },
    // shown, then put back as it was
    { left: 1, top: 0, width: 1, pixels: [G], dispose: 2, blend: 0 },
    // blended over: a transparent pixel leaves what is under it
    { left: 0, top: 0, width: 2, pixels: [T, B], dispose: 1, blend: 1 },
    { left: 0, top: 0, width: 1, pixels: [G], dispose: 0, blend: 0 },
  ];
  const file = readApng(apngBytes(2, 1, frames, 0));
  assert.ok(file);
  assert.deepStrictEqual(
    [file.width, file.height, file.plays],
    [2, 1, Infinity],
  );
  assert.deepStrictEqual(
    file.frames.map((f) => [f.left, f.width, f.delay, f.dispose, f.blend]),
    [
      [0, 2, 50, 0, false],
      [1, 1, 50, 2, false],
      [0, 2, 50, 1, true],
      [0, 1, 50, 0, false],
    ],
  );
  const canvas = new ApngCanvas(file, decodePngStill);
  const at = (i: number) => {
    const data = canvas.at(i);
    return [[...data.subarray(0, 4)], [...data.subarray(4, 8)]];
  };
  assert.deepStrictEqual(at(0), [R, R]);
  assert.deepStrictEqual(at(1), [R, G]);
  assert.deepStrictEqual(at(2), [R, B]);
  // the frame before was cleared, all of it
  assert.deepStrictEqual(at(3), [G, T]);
  // and from the start again
  assert.deepStrictEqual(at(1), [R, G]);
  assert.strictEqual(readApng(apngBytes(2, 1, frames, 3))?.plays, 3);
});

test('an animated PNG that breaks its rules is its default image', () => {
  const R = [255, 0, 0, 255];
  const one = { left: 0, top: 0, width: 1, pixels: [R], dispose: 0, blend: 0 };
  // sequence numbers out of order
  assert.strictEqual(readApng(apngBytes(1, 1, [one, one], 0, 1)), null);
  // a frame out of the canvas
  assert.strictEqual(
    readApng(apngBytes(1, 1, [one, { ...one, left: 1 }], 0)),
    null,
  );
  // a still PNG, and something that is no PNG
  const still = Buffer.concat([
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', new Uint8Array([...u32be(1, 1), 8, 6, 0, 0, 0])),
    pngChunk('IDAT', scanlines(1, [R])),
    pngChunk('IEND', new Uint8Array(0)),
  ]);
  assert.strictEqual(readApng(still), null);
  assert.strictEqual(readApng(bytesOf(PLAIN_GIF)), null);
});

withFonts(
  "a PNG whose cICP names Display P3 is drawn in sRGB, an animated one's frames too",
  async () => {
    // a browser draws a PNG's samples in the space its cICP names (PNG 3,
    // 11.3.2.6; WPT's png/cicp-chunk, png/apng/fDAT-inherits-cICP), and
    // the decoder read them as sRGB's: P3's 51, 102, 153 is sRGB's 27,
    // 104, 157, where it was drawn as #336699
    const cicp = (primaries: number, transfer: number) =>
      pngChunk('cICP', new Uint8Array([primaries, transfer, 0, 1]));
    const P3 = [51, 102, 153, 255];
    const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const ihdr = (w: number, h: number) =>
      pngChunk('IHDR', new Uint8Array([...u32be(w, h), 8, 6, 0, 0, 0]));
    const still = (...colour: Uint8Array[]) =>
      Buffer.concat([
        signature,
        ihdr(4, 4),
        ...colour,
        pngChunk('IDAT', scanlines(4, Array(16).fill(P3))),
        pngChunk('IEND', new Uint8Array(0)),
      ]);
    assert.strictEqual(pngColourSpace(still(cicp(12, 13))), 'display-p3');
    assert.strictEqual(pngColourSpace(still(cicp(1, 13))), null, 'sRGB');
    // a PQ transfer needs a tone mapping, and is drawn as it was
    assert.strictEqual(pngColourSpace(still(cicp(12, 16))), null, 'PQ');
    assert.strictEqual(pngColourSpace(still()), null);
    // after the image data it is no cICP of the image's
    const late = still();
    const iend = late.length - 12;
    assert.strictEqual(
      pngColourSpace(
        Buffer.concat([
          late.subarray(0, iend),
          cicp(12, 13),
          late.subarray(iend),
        ]),
      ),
      null,
    );
    const frame = { left: 0, top: 0, width: 4, dispose: 0, blend: 0 };
    const apng = apngBytes(
      4,
      4,
      [
        { ...frame, pixels: Array(16).fill(P3) },
        { ...frame, pixels: Array(16).fill(P3) },
      ],
      0,
    );
    // every frame's still carries the chunks before the image data
    const animated = Buffer.concat([
      apng.subarray(0, 33),
      cicp(12, 13),
      apng.subarray(33),
    ]);
    const files: Record<string, Uint8Array> = {
      'p3.png': still(cicp(12, 13)),
      'srgb.png': still(),
      'a.png': animated,
    };
    const { result, node } = await mount(
      '<style>body{margin:0}img{display:block}</style>' +
        '<img src="p3.png"><img src="srgb.png"><img src="a.png">',
      (r) =>
        r.kind === 'image' && files[r.url]
          ? { kind: 'image', bytes: files[r.url] }
          : null,
      {},
      true,
    );
    await settle(node);
    await waitForPixel(result.ctx, 1, 1, '#1b689d', { tolerance: 2 });
    await expectPixel(result.ctx, 1, 5, '#336699', {
      tolerance: 2,
      message: 'no cICP: as it is',
    });
    await waitForPixel(result.ctx, 1, 9, '#1b689d', { tolerance: 2 });
    // a second and a third document draw it as the first did: a picture
    // decoded once and shared between documents has to be converted on a
    // copy, or each document converts it again (#3299 did, before its fix)
    for (let again = 0; again < 2; again += 1) {
      const next = await mount(
        '<style>body{margin:0}img{display:block}</style><img src="p3.png">',
        (r) =>
          r.kind === 'image' && files[r.url]
            ? { kind: 'image', bytes: files[r.url] }
            : null,
        {},
        true,
      );
      await settle(next.node);
      await waitForPixel(next.result.ctx, 1, 1, '#1b689d', {
        tolerance: 2,
        message: `document ${again + 2}`,
      });
    }
  },
);

/** An ICC v2 matrix-and-curves RGB profile, of colourants (D50 XYZ, one a
 *  channel) and a curve of one gamma for all three. */
function iccProfile(
  colourants: number[][],
  gamma: number | 'srgb',
): Uint8Array {
  const tags: [string, Uint8Array][] = [];
  const xyz = (v: number[]) => {
    const out = new Uint8Array(20);
    const view = new DataView(out.buffer);
    out.set([88, 89, 90, 32]);
    v.forEach((n, k) => view.setInt32(8 + k * 4, Math.round(n * 65536)));
    return out;
  };
  let curv: Uint8Array;
  if (gamma === 'srgb') {
    // `para` of function type 3, sRGB's curve
    curv = new Uint8Array(32);
    curv.set([112, 97, 114, 97]);
    const view = new DataView(curv.buffer);
    view.setUint16(8, 3);
    [2.4, 1 / 1.055, 0.055 / 1.055, 1 / 12.92, 0.04045].forEach((n, k) =>
      view.setInt32(12 + k * 4, Math.round(n * 65536)),
    );
  } else {
    curv = new Uint8Array(14);
    curv.set([99, 117, 114, 118]);
    new DataView(curv.buffer).setUint32(8, 1);
    new DataView(curv.buffer).setUint16(12, Math.round(gamma * 256));
  }
  ['rXYZ', 'gXYZ', 'bXYZ'].forEach((name, k) =>
    tags.push([name, xyz(colourants[k])]),
  );
  for (const name of ['rTRC', 'gTRC', 'bTRC']) tags.push([name, curv]);
  let offset = 132 + tags.length * 12;
  const size = offset + tags.reduce((n, [, d]) => n + d.length + 2, 0);
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  view.setUint32(0, size);
  out.set([82, 71, 66, 32], 16);
  out.set([88, 89, 90, 32], 20);
  view.setUint32(128, tags.length);
  tags.forEach(([name, data], i) => {
    for (let k = 0; k < 4; k += 1) out[132 + i * 12 + k] = name.charCodeAt(k);
    view.setUint32(136 + i * 12, offset);
    view.setUint32(140 + i * 12, data.length);
    out.set(data, offset);
    offset += data.length + 2;
  });
  return out;
}

/** sRGB's colourants, as its ICC profile has them adapted to D50. */
const SRGB_COLOURANTS = [
  [0.4361, 0.2225, 0.0139],
  [0.3851, 0.7169, 0.0971],
  [0.1431, 0.0606, 0.7141],
];

test("an image's ICC profile makes its samples sRGB's, and sRGB's own is no transform", () => {
  const swapped = iccProfile(
    [SRGB_COLOURANTS[1], SRGB_COLOURANTS[0], SRGB_COLOURANTS[2]],
    1,
  );
  const t = profileTransform(swapped);
  assert.ok(t, 'a matrix-and-curves profile is read');
  const data = new Uint8Array([153, 0, 0, 255]);
  toSrgb(data, t);
  // the code value 153 is linear 0.6 under a gamma of 1, made green by the
  // swapped colourants: sRGB's 203
  assert.ok(Math.abs(data[1] - 203) <= 2 && data[0] <= 2, `${data}`);
  assert.strictEqual(
    profileTransform(iccProfile(SRGB_COLOURANTS, 'srgb')),
    null,
    "sRGB's own profile changes nothing",
  );
  // a JPEG's profile is its APP2 ICC_PROFILE segments, joined
  const segment = (n: number, part: Uint8Array) => {
    const body = new Uint8Array([
      ...'ICC_PROFILE'.split('').map((c) => c.charCodeAt(0)),
      0,
      n,
      2,
      ...part,
    ]);
    return new Uint8Array([
      0xff,
      0xe2,
      (body.length + 2) >> 8,
      (body.length + 2) & 0xff,
      ...body,
    ]);
  };
  const half = swapped.length >> 1;
  const jpeg = new Uint8Array([
    0xff,
    0xd8,
    ...segment(2, swapped.subarray(half)),
    ...segment(1, swapped.subarray(0, half)),
    0xff,
    0xd9,
  ]);
  assert.deepStrictEqual(jpegProfile(jpeg), swapped);
});

test("making an image sRGB's keeps its colours in Display P3 where clipping moved one, and only there", () => {
  // Display P3's colourants, adapted to D50, under sRGB's curve: the
  // profile a camera or an editor writes for a P3 image
  const p3 = profileTransform(
    iccProfile(
      [
        [0.5151, 0.2412, -0.0011],
        [0.292, 0.6922, 0.0419],
        [0.1571, 0.0666, 0.7841],
      ],
      'srgb',
    ),
  );
  assert.ok(p3, 'a P3 profile is a transform');
  // P3's red is past sRGB: clipped to sRGB's red, and kept as P3's own
  const red = new Uint8Array([255, 0, 0, 204]);
  const wide = toSrgb(red, p3, true);
  assert.ok(wide, 'a colour past sRGB keeps its P3 copy');
  assert.deepEqual([...red], [255, 0, 0, 204]);
  assert.ok(
    Math.abs(wide[0] - 255) <= 1 && wide[1] <= 1 && wide[2] <= 1,
    `${wide}`,
  );
  assert.equal(wide[3], 204, 'alpha as it was');
  // a colour inside sRGB is said by its sRGB pixels, and nothing is kept
  assert.equal(toSrgb(new Uint8Array([128, 128, 128, 255]), p3, true), null);
  // nor without asking
  assert.equal(toSrgb(new Uint8Array([255, 0, 0, 255]), p3), null);
});

withFonts(
  'a PNG whose iCCP swaps its primaries is drawn in the colours it names',
  async () => {
    // WPT's css-color/tagged-images-001: a #990000 PNG under a profile that
    // swaps red and green, which a browser draws green
    const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const ihdr = pngChunk(
      'IHDR',
      new Uint8Array([...u32be(4, 4), 8, 6, 0, 0, 0]),
    );
    const profile = iccProfile(
      [SRGB_COLOURANTS[1], SRGB_COLOURANTS[0], SRGB_COLOURANTS[2]],
      1,
    );
    const iccp = pngChunk(
      'iCCP',
      new Uint8Array([115, 119, 97, 112, 0, 0, ...deflateSync(profile)]),
    );
    const image = (...chunks: Uint8Array[]) =>
      Buffer.concat([
        signature,
        ihdr,
        ...chunks,
        pngChunk('IDAT', scanlines(4, Array(16).fill([153, 0, 0, 255]))),
        pngChunk('IEND', new Uint8Array(0)),
      ]);
    const files: Record<string, Uint8Array> = {
      'tagged.png': image(iccp),
      'plain.png': image(),
    };
    const { result, node } = await mount(
      '<style>body{margin:0}img{display:block}</style>' +
        '<img src="tagged.png"><img src="plain.png">',
      (r) =>
        r.kind === 'image' && files[r.url]
          ? { kind: 'image', bytes: files[r.url] }
          : null,
      {},
      true,
    );
    await settle(node);
    await waitForPixel(result.ctx, 1, 1, '#00cb00', { tolerance: 2 });
    await expectPixel(result.ctx, 1, 5, '#990000', {
      tolerance: 2,
      message: 'no profile: as it is',
    });
  },
);

// --- an image's size, from its header ----------------------------------------

// Each made with ImageMagick (and libwebp's cwebp for the WebPs), 5 by 3 but
// the progressive JPEG, 7 by 2: sides that differ, so a swap shows.
const HEADER_FIXTURES: Record<string, string> = {
  png:
    'iVBORw0KGgoAAAANSUhEUgAAAAUAAAADAQMAAABh+Fe7AAAAA1BMVEUAgACc+aWRAAAAC0lE' +
    'QVQI12NgAAEAAAYAAWb0yWwAAAAASUVORK5CYII=',
  // SOF0, red
  jpeg:
    '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9' +
    'PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2P/2wBDARESEhgVGC8aGi9jQjhC' +
    'Y2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2P/wAAR' +
    'CAADAAUDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAX/xAAUEAEAAAAAAAAAAAAA' +
    'AAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAABQb/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oA' +
    'DAMBAAIRAxEAPwCKALXj/9k=',
  // SOF2, its frame header after Huffman tables
  progressive:
    '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9' +
    'PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2P/2wBDARESEhgVGC8aGi9jQjhC' +
    'Y2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2P/wgAR' +
    'CAACAAcDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAX/xAAVAQEBAAAAAAAAAAAA' +
    'AAAAAAADBf/aAAwDAQACEAMQAAABjC8X/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQAB' +
    'BQJ//8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAwEBPwF//8QAFBEBAAAAAAAAAAAAAAAA' +
    'AAAAAP/aAAgBAgEBPwF//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQAGPwJ//8QAFBAB' +
    'AAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPyF//9oADAMBAAIAAwAAABAD/8QAFBEBAAAAAAAA' +
    'AAAAAAAAAAAAAP/aAAgBAwEBPxB//8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAgEBPxB/' +
    '/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxB//9k=',
  lossy:
    'UklGRjYAAABXRUJQVlA4ICoAAACQAQCdASoFAAMAAsBMJaACdLoAA5gA/u52f/FtI6FMh/8K' +
    '1zD8w9hQAAA=',
  lossless: 'UklGRhwAAABXRUJQVlA4TA8AAAAvBIAAAAdQwIj+ByKi/wEA',
  // VP8X, for its ALPH chunk, then VP8
  extended:
    'UklGRlwAAABXRUJQVlA4WAoAAAAQAAAABAAAAgAAQUxQSAoAAAARB1DAiAhERP8DVlA4ICwA' +
    'AACQAQCdASoFAAMAAsBMJaACdLoAA5gA/u5DH+5sc4twV/9tD/9aH/60P+lAAA==',
  gif: 'R0lGODlhBQADAPAAAP8AAAAAACH5BAAAAAAALAAAAAAFAAMAAAIDhI9ZADs=',
};

/** A JPEG with an Exif segment after its SOI whose IFD0 holds only an
 *  Orientation: a little-endian TIFF header, one entry, no next IFD. */
const withOrientation = (jpeg: Uint8Array, orientation: number): Uint8Array => {
  const tiff = [
    ...[0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00],
    ...[0x01, 0x00, 0x12, 0x01, 0x03, 0x00, 0x01, 0x00, 0x00, 0x00],
    ...[orientation, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00],
  ];
  const exif = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00, ...tiff];
  const segment = [0xff, 0xe1, 0x00, exif.length + 2, ...exif];
  return new Uint8Array([
    ...jpeg.subarray(0, 2),
    ...segment,
    ...jpeg.subarray(2),
  ]);
};

/** What core's ladder, or `gif.ts`, decodes bytes to. */
const decodedSize = async (bytes: Uint8Array) => {
  const gif = readGif(bytes);
  if (gif) return { width: gif.width, height: gif.height };
  const { width, height } = await ntk.decodeImageBytes(bytes);
  return { width, height };
};

/** ntk's reading of the Orientation, which its decoder turns by; not on
 *  react-x11's declared list (`resources.ts`). */
const orientation = (
  ntk as unknown as { exifOrientation: (bytes: Uint8Array) => number }
).exifOrientation;

test("an image's header says the size it decodes to, before it is decoded", async () => {
  // what `ResourceStore._decoding` lays an image out at while its pixels
  // are on a worker thread: it has to be the decoded size, or the boxes
  // are built again when they land
  const expected: Record<string, [number, number]> = {
    png: [5, 3],
    jpeg: [5, 3],
    progressive: [7, 2],
    lossy: [5, 3],
    lossless: [5, 3],
    extended: [5, 3],
    gif: [5, 3],
  };
  for (const [name, base64] of Object.entries(HEADER_FIXTURES)) {
    const bytes = bytesOf(base64);
    const header = headerSize(bytes, orientation);
    assert.deepStrictEqual(
      header && [header.width, header.height],
      expected[name],
      name,
    );
    assert.deepStrictEqual(header, await decodedSize(bytes), `${name} decoded`);
  }
  // a quarter turn swaps the sides, as the decoder turns the pixels; a half
  // turn and a mirror keep them; and without the reader a JPEG is as stored
  const jpeg = bytesOf(HEADER_FIXTURES.jpeg);
  for (const [turn, size] of [
    [6, { width: 3, height: 5 }],
    [8, { width: 3, height: 5 }],
    [5, { width: 3, height: 5 }],
    [3, { width: 5, height: 3 }],
    [2, { width: 5, height: 3 }],
  ] as const) {
    const turned = withOrientation(jpeg, turn);
    assert.deepStrictEqual(headerSize(turned, orientation), size, `${turn}`);
    assert.deepStrictEqual(
      await decodedSize(turned),
      size,
      `${turn}, as decoded`,
    );
  }
  assert.deepStrictEqual(headerSize(withOrientation(jpeg, 6)), {
    width: 5,
    height: 3,
  });
  // cut short of its size, or not an image, says nothing
  for (const bytes of Object.values(HEADER_FIXTURES).map(bytesOf)) {
    assert.strictEqual(headerSize(bytes.subarray(0, 8)), null);
  }
  assert.strictEqual(headerSize(new TextEncoder().encode('<svg/>')), null);
  assert.strictEqual(headerSize(new Uint8Array(0)), null);
});

test('image-orientation: none sizes an image as stored only where the page may read it: never one of another origin that no CORS let through', async () => {
  // CSS Images 3, 5.3: how an opaque image is stored is none of a page's
  // business, so `none` is taken for `from-image` there (WPT's
  // image-orientation-none-cross-origin and its background and border
  // image twins). A JPEG 5 by 3 turned a quarter by its orientation is 3 by
  // 5; as stored, 5 by 3
  const turned = withOrientation(bytesOf(HEADER_FIXTURES.jpeg), 6);
  const allowed: [string, string][] = [['access-control-allow-origin', '*']];
  const { node } = await mount(
    '<style>img{image-orientation:none}</style>' +
      '<img id="own" src="6.jpg">' +
      '<img id="data" src="data:image/jpeg,x">' +
      '<img id="other" src="https://b.test/6.jpg">' +
      '<img id="cors" crossorigin src="https://c.test/6.jpg">' +
      '<img id="through" src="7.jpg">' +
      '<img id="said" src="https://d.test/6.jpg">' +
      '<img id="turned" style="image-orientation:from-image" src="6.jpg">',
    (r) => {
      if (r.kind !== 'image') return null;
      const answer = { kind: 'image' as const, bytes: turned };
      // home again after another origin: opaque all the same
      if (r.url.endsWith('/7.jpg')) {
        return { ...answer, redirects: ['https://b.test/7.jpg'] };
      }
      if (r.url.startsWith('https://c.test/')) {
        return { ...answer, headers: allowed };
      }
      // a service worker's answer of another origin's, said to be basic
      if (r.url.startsWith('https://d.test/')) {
        return { ...answer, type: 'basic' as const };
      }
      return answer;
    },
    { baseUrl: 'https://a.test/page.html' },
  );
  await settle(node);
  const size = (id: string) => {
    const box = boxOf(node, id) as unknown as {
      intrinsic: { width: number; height: number } | null;
    };
    return box.intrinsic && [box.intrinsic.width, box.intrinsic.height];
  };
  const expected: Record<string, [number, number]> = {
    own: [5, 3],
    data: [5, 3],
    other: [3, 5],
    cors: [5, 3],
    through: [3, 5],
    said: [5, 3],
    turned: [3, 5],
  };
  for (const [id, want] of Object.entries(expected)) {
    assert.deepStrictEqual(size(id), want, id);
  }
});

test("a JPEG's EXIF says the density it was made at, and its size is corrected by it", () => {
  // HTML's preferred density-corrected natural width and height: a file at
  // 144 dots an inch whose PixelXDimension says half its pixels is half
  // their size, a CSS pixel being a dot at 72 (WPT's density-size-correction)
  const jpeg = bytesOf(HEADER_FIXTURES.jpeg);
  for (const big of [false, true]) {
    const at = withDensity(jpeg, { x: 36, y: 144, width: 10, height: 2, big });
    assert.deepStrictEqual(exifResolution(at), {
      resolutionX: 36,
      resolutionY: 144,
      width: 10,
      height: 2,
    });
    assert.deepStrictEqual(densityCorrected(5, 3, exifResolution(at)), {
      width: 10,
      height: 2,
    });
  }
  // a resolution is a fraction, read as one
  const fraction = withDensity(jpeg, {
    x: [72 * 1000000, 2 * 1000000],
    y: [72 * 10000000, 2 * 10000000],
    width: 10,
    height: 6,
  });
  assert.deepStrictEqual(densityCorrected(5, 3, exifResolution(fraction)), {
    width: 10,
    height: 6,
  });
  // dimensions the resolution does not come to, a unit that is not inches,
  // and no EXIF at all leave the image its pixels' size
  const wrong = withDensity(jpeg, { x: 36, y: 36, width: 10, height: 5 });
  assert.strictEqual(densityCorrected(5, 3, exifResolution(wrong)), null);
  const centimetres = withDensity(jpeg, {
    x: 36,
    y: 36,
    unit: 1,
    width: 10,
    height: 6,
  });
  assert.strictEqual(exifResolution(centimetres), null);
  assert.strictEqual(exifResolution(jpeg), null);
  assert.strictEqual(exifResolution(withOrientation(jpeg, 6)), null);
  // cut short anywhere, it says nothing and throws nothing
  const whole = withDensity(jpeg, { x: 36, y: 36, width: 10, height: 6 });
  for (let end = 0; end < 120; end += 1) {
    const cut = exifResolution(whole.subarray(0, end));
    assert.ok(cut === null || cut.width === 10, `${end}`);
  }
});

test('an image laid out at the density its EXIF says, before and after it is decoded, and turned by its orientation', async () => {
  // what lays an `<img>` out, a background's tile and a marker all read
  // the store's size, so its natural size is corrected there, for the
  // size its header says as much as for the pixels when they land: a
  // header size the decode disagreed with would build the boxes again
  const jpeg = bytesOf(HEADER_FIXTURES.jpeg);
  const files: Record<string, Uint8Array> = {
    'hi.jpg': withDensity(jpeg, { x: 36, y: 36, width: 10, height: 6 }),
    'side.jpg': withDensity(jpeg, {
      x: 36,
      y: 144,
      width: 10,
      height: 2,
      orientation: 6,
    }),
    'wrong.jpg': withDensity(jpeg, { x: 36, y: 36, width: 11, height: 6 }),
  };
  const { node } = await mount(
    '<img id="hi" src="hi.jpg"><img id="side" src="side.jpg">' +
      '<img id="none" src="side.jpg" style="image-orientation:none">' +
      '<img id="wrong" src="wrong.jpg">',
    (r) =>
      r.kind === 'image' && files[r.url]
        ? { kind: 'image', bytes: files[r.url] }
        : null,
  );
  const size = (id: string) => {
    const box = boxOf(node, id) as unknown as {
      intrinsic: { width: number; height: number } | null;
    };
    return box.intrinsic && [box.intrinsic.width, box.intrinsic.height];
  };
  const expected = {
    hi: [10, 6],
    // stored 5 by 3, at its density 10 by 2, turned a quarter
    side: [2, 10],
    none: [10, 2],
    wrong: [5, 3],
  };
  for (const [id, want] of Object.entries(expected)) {
    assert.deepStrictEqual(size(id), want, `${id}, from the header`);
  }
  await settle(node);
  for (const [id, want] of Object.entries(expected)) {
    assert.deepStrictEqual(size(id), want, `${id}, decoded`);
  }
});

withFonts(
  'a background at its EXIF density is tiled at that size, not as a pattern of its pixels',
  async () => {
    // a pattern draws an image at its own pixels, which is its natural size
    // only where no density says otherwise: 16 by 16 pixels at 144 an inch
    // are a tile 8 by 8 (WPT's density-corrected-size-bg), which a pattern
    // drew 16 by 16. The image is red over blue, eight rows each.
    const bands = bytesOf(
      '/9j/4AAQSkZJRgABAQAAAQABAAD/2wCEAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEB' +
        'AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEB' +
        'AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAf/AABEIABAA' +
        'EAMBEQACEQEDEQH/xAGiAAABBQEBAQEBAQAAAAAAAAAAAQIDBAUGBwgJCgsQAAIBAwMCBAMF' +
        'BQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYn' +
        'KCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SV' +
        'lpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz' +
        '9PX29/j5+gEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoLEQACAQIEBAMEBwUEBAABAncA' +
        'AQIDEQQFITEGEkFRB2FxEyIygQgUQpGhscEJIzNS8BVictEKFiQ04SXxFxgZGiYnKCkqNTY3' +
        'ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqCg4SFhoeIiYqSk5SVlpeYmZqi' +
        'o6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2dri4+Tl5ufo6ery8/T19vf4+fr/' +
        '2gAMAwEAAhEDEQA/APxfr/Kc/wC/gKAPyHr/ANVA/wDNfCgD/9k=',
    );
    const bytes = withDensity(bands, { x: 144, y: 144, width: 8, height: 8 });
    const { result, node } = await mount(
      '<style>body{margin:0}</style><div style="width:60px;height:40px;' +
        'background:#00ff00 url(d.jpg)"></div>',
      (r) => (r.kind === 'image' ? { kind: 'image', bytes } : null),
      {},
      true,
    );
    await settle(node);
    const tolerance = 48;
    await waitForPixel(result.ctx, 10, 1, '#ff0000', { tolerance });
    for (const [y, colour] of [
      [5, '#0000ff'],
      [9, '#ff0000'],
      [14, '#0000ff'],
    ] as const) {
      await expectPixel(result.ctx, 30, y, colour, {
        tolerance,
        message: `row ${y}, of a tile 8 tall`,
      });
    }
  },
);

test('a GIF handed over as bytes reaches the box as an image', async () => {
  const { node } = await mount('<img id="i" src="spacer.gif">', (r) =>
    r.kind === 'image'
      ? { kind: 'image', bytes: bytesOf(INTERLACED_GIF) }
      : null,
  );
  const box = boxOf(node, 'i') as unknown as {
    intrinsic: { width: number; height: number } | null;
  };
  assert.deepStrictEqual(
    box.intrinsic && [box.intrinsic.width, box.intrinsic.height],
    [12, 20],
  );
});

// --- the document's base ------------------------------------------------------

test('with a base, every reference reaches the host absolute', async () => {
  const asked: string[] = [];
  await mount(
    '<style>@import "print.css"; p { background: url(bg.png) }</style>' +
      '<link rel="stylesheet" href="/css/site.css"><p>x</p>' +
      '<div style="background-image: url(\'inline.png\')"></div>' +
      '<img src="a.png"><object data="//cdn.test/b.svg"></object>',
    (r) => {
      asked.push(`${r.kind} ${r.url}`);
      return null;
    },
    { baseUrl: 'https://example.test/docs/page.html' },
  );
  assert.deepStrictEqual(asked.sort(), [
    'image https://cdn.test/b.svg',
    'image https://example.test/docs/a.png',
    'image https://example.test/docs/bg.png',
    'image https://example.test/docs/inline.png',
    'stylesheet https://example.test/css/site.css',
    'stylesheet https://example.test/docs/print.css',
  ]);
});

test('a <base href> moves the base, and without either nothing resolves', async () => {
  const asked: string[] = [];
  const record: Answer = (r) => {
    asked.push(r.url);
    return null;
  };
  await mount('<base href="/assets/"><img src="a.png">', record, {
    baseUrl: 'https://example.test/docs/page.html',
  });
  assert.deepStrictEqual(asked, ['https://example.test/assets/a.png']);
  cleanup();
  asked.length = 0;
  await mount('<base href="https://cdn.test/v2/"><img src="a.png">', record);
  assert.deepStrictEqual(
    asked,
    ['https://cdn.test/v2/a.png'],
    'an absolute one',
  );
  cleanup();
  asked.length = 0;
  await mount('<img src="a.png"><link rel="stylesheet" href="s.css">', record);
  assert.deepStrictEqual(asked.sort(), ['a.png', 's.css'], 'as written');
});

test("a script's src reaches onScript resolved as every other reference is", async () => {
  // the script a host fetches has to be the one the page named: handed
  // over as written, `app.js` in a page under /docs/ was whatever the host
  // resolved it against, which is not what `onResource` was handed
  const seen: (string | null)[] = [];
  const onScript = (s: { src: string | null }) => seen.push(s.src);
  const source =
    '<script src="app.js"></script><script src="//cdn.test/lib.js"></script>' +
    '<script>inline()</script><script src=""></script>';
  await mount(source, () => null, {
    baseUrl: 'https://example.test/docs/page.html#top',
    onScript,
  });
  assert.deepStrictEqual(seen, [
    'https://example.test/docs/app.js',
    'https://cdn.test/lib.js',
    null,
    // names no script, where resolved it would be the page itself
    '',
  ]);
  cleanup();
  seen.length = 0;
  await mount('<base href="/js/">' + source, () => null, {
    baseUrl: 'https://example.test/docs/page.html',
    onScript,
  });
  assert.deepStrictEqual(
    seen.slice(0, 2),
    ['https://example.test/js/app.js', 'https://cdn.test/lib.js'],
    'a <base href> moves it',
  );
  cleanup();
  seen.length = 0;
  await mount(source, () => null, { onScript });
  assert.deepStrictEqual(
    seen,
    ['app.js', '//cdn.test/lib.js', null, ''],
    'and without a base, as written',
  );
});

test("a linked sheet's URLs resolve against it — or where it said it came from", async () => {
  const asked: string[] = [];
  const { node } = await mount(
    '<link rel="stylesheet" href="css/site.css"><p id="p">x</p><div></div>',
    (r) => {
      asked.push(r.url);
      if (r.url === 'https://example.test/css/site.css') {
        return {
          kind: 'stylesheet',
          text:
            '@import "more.css"; p { background: url(../img/bg.png) }' +
            // an image-set()'s strings are its URLs, and this its 1x
            'div { background: image-set("../img/a.png", "../img/b.png" 2x) }',
        };
      }
      if (r.url === 'https://example.test/css/more.css') {
        // a redirect: the host says where the sheet was in the end
        return {
          kind: 'stylesheet',
          text: '@import "deeper.css"; p { color: #00ff00 }',
          url: 'https://cdn.test/moved/more.css',
        };
      }
      return null;
    },
    { baseUrl: 'https://example.test/index.html' },
  );
  assert.deepStrictEqual(asked.sort(), [
    'https://cdn.test/moved/deeper.css',
    'https://example.test/css/more.css',
    'https://example.test/css/site.css',
    'https://example.test/img/a.png',
    'https://example.test/img/bg.png',
  ]);
  const p = boxOf(node, 'p');
  assert.strictEqual(p.style.color, '#00ff00', 'the import applies');
  assert.strictEqual(
    p.style.backgroundImage,
    'https://example.test/img/bg.png',
  );
});

test('a stylesheet that arrives after the first paint restyles the document', async () => {
  // A sheet the body links to arrives this way over a network; one the
  // head links to holds the first paint instead (`test/html/element`). The
  // arrival rebuilt the boxes, and the cascade the boxes are styled from
  // was never read again: the sheet did not apply until something else
  // restyled the document.
  let answer!: (result: ResourceResult) => void;
  const { node } = await mount(
    '<p id="p">text</p><link rel="stylesheet" href="a.css">',
    (r) =>
      r.kind === 'stylesheet'
        ? new Promise<ResourceResult>((resolve) => (answer = resolve))
        : null,
  );
  await settle(node);
  assert.notStrictEqual(boxOf(node, 'p').style.color, '#ff0000');
  answer({ kind: 'stylesheet', text: 'p { color: #ff0000 }' });
  await settle(node);
  assert.strictEqual(boxOf(node, 'p').style.color, '#ff0000');
});

test('imports nest, and a cycle of them is read once', async () => {
  const asked: string[] = [];
  const sheets: Record<string, string> = {
    'a.css': '@import "b.css"; p { color: #ff0000 }',
    'b.css': '@import "c.css"; @import "a.css";',
    'c.css': 'p { color: #0000ff; background-color: #00ff00 }',
  };
  const { node } = await mount(
    '<style>@import "a.css";</style><p id="p">x</p>',
    (r) => {
      asked.push(r.url);
      const text = sheets[r.url];
      return text ? { kind: 'stylesheet', text } : null;
    },
  );
  assert.deepStrictEqual(asked.sort(), ['a.css', 'b.css', 'c.css']);
  const p = boxOf(node, 'p') as unknown as {
    style: { color: string; backgroundColor: string };
  };
  assert.strictEqual(p.style.backgroundColor, '#00ff00', 'the deepest applies');
  assert.strictEqual(p.style.color, '#ff0000', 'and the importer wins a tie');
});

const metric = FONTS ? test : test.skip;

metric('links, the handle and fragments speak the resolved URL', async () => {
  const clicks: string[] = [];
  let handle!: ReturnType<typeof useHtmlHandle>;
  function Doc() {
    handle = useHtmlHandle();
    return h(Html, {
      source:
        '<p><a href="../other.html#top">a link here</a></p>' +
        '<div style="height:300px"></div><h2 id="target">Target</h2>' +
        '<p>text <a name="anchor"></a>after</p>',
      baseUrl: 'https://example.test/docs/page.html',
      partial: false,
      ref: handle.ref,
      onLink: (href: string) => clicks.push(href),
      'data-testname': 'doc',
    });
  }
  await renderX11(
    h('box', { style: { width: 400, flexDirection: 'column' } }, h(Doc)),
    { width: 440, height: 600, fonts: FONTS! },
  );
  const node = view(screen.getByTestName('doc') as DrawnNode);
  const caret = node.textCaretRect(2)!;
  const x = caret.x + 1;
  const y = caret.y + caret.height / 2;
  assert.strictEqual(
    handle.hrefAt(x, y),
    'https://example.test/other.html#top',
  );
  assert.strictEqual(handle.base, 'https://example.test/docs/page.html');

  const doc = handle.document!;
  const byId = (id: string) => {
    let hit: unknown = null;
    const walk = (n: {
      children?: unknown[];
      attribs?: Record<string, string>;
    }) => {
      if (n.attribs?.id === id || n.attribs?.name === id) hit = n;
      for (const c of (n.children ?? []) as (typeof n)[]) walk(c);
    };
    walk(doc as unknown as { children: unknown[] });
    return hit as Parameters<typeof handle.elementRect>[0];
  };
  const target = handle.elementRect(byId('target'));
  assert.ok(target, 'a block has a rect');
  assert.ok(target.y > 300, `below the spacer: ${target.y}`);
  assert.ok(target.width > 300, 'the width of the column');
  const anchor = handle.elementRect(byId('anchor'));
  assert.ok(anchor, 'an empty inline element is where its text would be');
  assert.ok(anchor.y > target.y, 'after the heading');
  assert.strictEqual(anchor.width, 0);
});

// --- fonts --------------------------------------------------------------------

/** The family a paragraph's text is set in, as the font manager resolves
 *  its list. */
function familyOf(
  app: {
    fonts: { match(family: string, opts?: object): { familyName: string } };
  },
  style: { fontFamily: string },
  weight = 400,
): string {
  return app.fonts.match(style.fontFamily, { weight }).familyName;
}

const FACES =
  '@font-face { font-family: Doc; src: url(r.woff2) format("woff2"); }' +
  '@font-face { font-family: Doc; font-weight: 700;' +
  '  src: url(b.woff2) format("woff2"); }' +
  '@font-face { font-family: Doc; src: url(cyr.woff2) format("woff2");' +
  '  unicode-range: U+0400-045F; }' +
  '@font-face { font-family: Unused; src: url(u.woff2); }';

function fontHost(asked: string[], sync = true): Answer {
  return (r) => {
    asked.push(`${r.kind} ${r.url}`);
    if (r.kind !== 'font') return null;
    const bytes = r.url.endsWith('b.woff2') ? BOLD! : REGULAR!;
    const result: ResourceResult = { kind: 'font', bytes };
    return sync ? result : Promise.resolve(result);
  };
}

withFonts(
  'a face loads when the document uses it, and its family draws the text',
  async () => {
    const asked: string[] = [];
    const { node, result } = await mount(
      `<style>${FACES} p { font-family: Doc, sans-serif }</style>` +
        '<p id="p">Plain text</p>',
      fontHost(asked, false),
      {},
      true,
    );
    await settle(node);
    assert.deepStrictEqual(
      asked,
      ['font r.woff2'],
      'the regular face only: no bold text, no Cyrillic, nothing Unused',
    );
    const p = boxOf(node, 'p');
    assert.match(p.style.fontFamily, /^html webfont [a-z]+, sans-serif$/);
    assert.strictEqual(familyOf(result.app as never, p.style), 'KaTeX_Main');
  },
);

withFonts(
  'a face that comes after its font-display lets text go over to it sets none in the document, whatever its sheets do after',
  async (t) => {
    // CSS Fonts 4, 4.9.1: `optional` has a tenth of a second to come and
    // `fallback` three more, and `swap` for ever (WPT's
    // font-display-optional-stylesheet-change, -feature-policy-02)
    let now = 1000;
    t.mock.method(fontClock, 'now', () => now);
    const arrive = new Map<string, () => void>();
    const face = (family: string, display: string) =>
      `@font-face { font-family: ${family}; src: url(${family}.ttf);` +
      ` font-display: ${display} }`;
    const source = (more: string) =>
      `<style>${face('Quick', 'optional')}${face('Opt', 'optional')}` +
      `${face('Fall', 'fallback')}${face('Late', 'fallback')}` +
      `${face('Swap', 'swap')}${more}</style>` +
      ['Quick', 'Opt', 'Fall', 'Late', 'Swap']
        .map((f) => `<p id="${f}" style="font-family:${f},monospace">x</p>`)
        .join('');
    const host: Answer = (r) =>
      r.kind !== 'font'
        ? null
        : new Promise((resolve) =>
            arrive.set(r.url, () => resolve({ kind: 'font', bytes: REGULAR! })),
          );
    const { node, result } = await mount(source(''), host, {}, true);
    await settle(node);
    const comes = async (at: number, family: string) => {
      now = 1000 + at;
      arrive.get(`${family}.ttf`)!();
      await settle(node);
    };
    await comes(90, 'Quick');
    await comes(150, 'Opt');
    await comes(3000, 'Fall');
    await comes(3200, 'Late');
    await comes(9000, 'Swap');
    const set = () =>
      ['Quick', 'Opt', 'Fall', 'Late', 'Swap'].filter((id) =>
        /^html webfont/.test(boxOf(node, id).style.fontFamily),
      );
    assert.deepStrictEqual(set(), ['Quick', 'Fall', 'Swap']);
    // and a sheet that says another face brings none of them in
    await result.rerender(
      h(
        'box',
        { style: { width: 400, flexDirection: 'column' } },
        h(Html, {
          source: source(face('Unused', 'swap')),
          partial: false,
          onResource: host,
          'data-testname': 'doc',
        }),
      ),
    );
    await settle(node);
    assert.deepStrictEqual(set(), ['Quick', 'Fall', 'Swap']);
  },
);

withFonts(
  'until a face arrives, its family is left out of the list',
  async () => {
    const { node } = await mount(
      `<style>${FACES} p { font-family: Doc, monospace }</style>` +
        '<p id="p">x</p><div id="d">y</div>',
      (r) => (r.kind === 'font' ? new Promise(() => {}) : null),
      {},
      true,
    );
    await settle(node);
    const p = boxOf(node, 'p').style;
    const d = boxOf(node, 'd').style;
    // Not `monospace` alone, which the cascade sets at 13/16: the list the
    // author wrote is not that one, and the text would jump when Doc came.
    // and, the face being in its block period, the name that hides the text
    assert.strictEqual(
      p.fontFamily,
      'monospace, monospace, html webfont-hidden',
    );
    assert.strictEqual(p.fontSize, d.fontSize, 'the size the list has');
  },
);

withFonts(
  'bold text asks for the bold face, and Cyrillic for its range',
  async () => {
    const asked: string[] = [];
    const { node, result } = await mount(
      `<style>${FACES} body { font-family: Doc }</style>` +
        '<p id="p">Plain, and <b id="b">bold</b>, and Привет</p>',
      fontHost(asked),
      {},
      true,
    );
    await settle(node);
    assert.deepStrictEqual(asked.sort(), [
      'font b.woff2',
      'font cyr.woff2',
      'font r.woff2',
    ]);
    // the range with the most of the document's characters leads the list,
    // and the font manager picks the weight among that name's faces
    const [first] = boxOf(node, 'b').style.fontFamily.split(', ');
    const fonts = (
      result.app as unknown as {
        fonts: { match(f: string, o: object): { postscriptName: string } };
      }
    ).fonts;
    assert.strictEqual(
      fonts.match(first, { weight: 700 }).postscriptName,
      'KaTeX_Main-Bold',
    );
    assert.strictEqual(
      fonts.match(first, { weight: 400 }).postscriptName,
      'KaTeX_Main-Regular',
    );
  },
);

withFonts('a range the text reaches only later is asked for then', async () => {
  // a stream: the Latin first, and the Cyrillic further down, after the
  // family's weights were asked for
  const asked: string[] = [];
  const head = `<style>${FACES} body { font-family: Doc }</style><p>Plain</p>`;
  const doc = (source: string) =>
    h(
      'box',
      { style: { width: 400, flexDirection: 'column' } },
      h(Html, { source, onResource: fontHost(asked), 'data-testname': 'doc' }),
    );
  const result = await renderX11(doc(head), {
    width: 440,
    height: 300,
    fonts: FONTS!,
  });
  const node = view(screen.getByTestName('doc') as DrawnNode);
  await settle(node);
  assert.deepStrictEqual(asked, ['font r.woff2']);
  await result.rerender(doc(`${head}<p>Привет</p>`));
  await settle(node);
  assert.deepStrictEqual(asked.sort(), ['font cyr.woff2', 'font r.woff2']);
});

withFonts(
  'a source the host declines is passed over for the next',
  async () => {
    const asked: string[] = [];
    const { node } = await mount(
      '<style>@font-face { font-family: Doc;' +
        '  src: url(x.eot?#iefix) format("embedded-opentype"),' +
        '       url(gone.woff2) format("woff2"), url(r.woff) format("woff") }' +
        'p { font-family: Doc }</style><p id="p">x</p>',
      (r) => {
        asked.push(r.url);
        return r.url === 'r.woff' ? { kind: 'font', bytes: REGULAR! } : null;
      },
      {},
      true,
    );
    await settle(node);
    assert.deepStrictEqual(asked, ['gone.woff2', 'r.woff'], 'no EOT asked for');
    assert.match(boxOf(node, 'p').style.fontFamily, /^html webfont/);
  },
);

withFonts(
  'a face that is not a font leaves its family out for good',
  async () => {
    const { node } = await mount(
      '<style>@font-face { font-family: Doc; src: url(r.woff2) }' +
        'p { font-family: Doc, monospace }</style><p id="p">x</p>',
      (r) =>
        r.kind === 'font'
          ? { kind: 'font', bytes: new Uint8Array([1, 2, 3, 4]) }
          : null,
      {},
      true,
    );
    await settle(node);
    assert.strictEqual(
      boxOf(node, 'p').style.fontFamily,
      'monospace, monospace',
    );
  },
);

// --- local() ------------------------------------------------------------------

withFonts(
  'a family of local() faces is the family the system has, by that name',
  async () => {
    // next/font's fallback: `"GeistSans Fallback"` is Arial with its metrics
    // adjusted, declared with no file at all. The rule was dropped for
    // having no `url()`, so the name reached the font manager as written,
    // and a name nobody has is answered with a guess.
    const asked: string[] = [];
    let arrive!: (result: ResourceResult) => void;
    const { node, result } = await mount(
      '<style>@font-face { font-family: Doc; src: url(r.woff2) }' +
        `@font-face { font-family: "Doc Fallback"; src: local("${LOCAL}");` +
        '  ascent-override: 92%; size-adjust: 104% }' +
        'p { font-family: Doc, "Doc Fallback" }</style><p id="p">Plain</p>',
      (r) => {
        asked.push(r.url);
        return new Promise((resolve) => (arrive = resolve));
      },
      {},
      true,
    );
    await settle(node);
    assert.deepStrictEqual(
      asked,
      ['r.woff2'],
      'a local() asks the host nothing',
    );
    // and the list ends in the document's own family, having no generic —
    // the system's, and after it the name that marks it as the face whose
    // metrics its rule adjusts, which no engine has. The text draws nothing
    // meanwhile, `Doc` being first in the list and in its block period
    assert.match(
      boxOf(node, 'p').style.fontFamily,
      new RegExp(
        `^${LOCAL}, html webfont [a-z]+, sans-serif, html webfont-hidden$`,
      ),
    );
    arrive({ kind: 'font', bytes: REGULAR! });
    await settle(node);
    const p = boxOf(node, 'p').style;
    assert.match(
      p.fontFamily,
      new RegExp(
        `^html webfont [a-z]+, ${LOCAL}, html webfont [a-z]+, sans-serif$`,
      ),
    );
    assert.strictEqual(familyOf(result.app as never, p), 'KaTeX_Main');
  },
);

test("@font-face's size-adjust and metric overrides are percentages, an override's `normal` its face's own", () => {
  const faces = parseStylesheet(
    '@font-face { font-family: A; src: local(Arial); size-adjust: 280%;' +
      '  ascent-override: 92%; descent-override: 300%; line-gap-override: 0% }' +
      '@font-face { font-family: B; src: local(Arial); size-adjust: 100%;' +
      '  ascent-override: 90%; ascent-override: normal;' +
      // none below nought, and no `normal` for a size
      '  descent-override: -5%; size-adjust: normal; line-gap-override: 1px }',
  ).fontFaces;
  const metrics = (f: FontFaceRule) => [
    f.sizeAdjust,
    f.ascentOverride,
    f.descentOverride,
    f.lineGapOverride,
  ];
  assert.deepStrictEqual(metrics(faces[0]), [2.8, 0.92, 3, 0]);
  assert.deepStrictEqual(metrics(faces[1]), [
    undefined,
    undefined,
    undefined,
    undefined,
  ]);
});

/** Each line's width, height and baseline under an element, from its
 *  top. */
function linesUnder(node: HtmlViewNode, id: string) {
  const box = boxOf(node, id) as unknown as {
    y: number;
    lines: { width: number; height: number; y: number; baseline: number }[];
  };
  return box.lines.map((l) => ({
    width: Math.round(l.width * 10) / 10,
    height: Math.round(l.height * 10) / 10,
    baseline: Math.round((l.y + l.baseline - box.y) * 10) / 10,
  }));
}

withFonts(
  "a face's size-adjust scales its glyphs and its metrics overrides set its lines, as Chromium sets them",
  async () => {
    const { node } = await mount(
      `<style>@font-face { font-family: Big; src: local("${LOCAL}"); size-adjust: 200% }` +
        `@font-face { font-family: Lined; src: local("${LOCAL}");` +
        '  ascent-override: 150%; descent-override: 50%; line-gap-override: 0% }' +
        `@font-face { font-family: Deep; src: local("${LOCAL}"); descent-override: 300% }` +
        'div { font-size: 18px; line-height: normal; white-space: nowrap }' +
        `#big { font-family: Big } #plain, #own { font-family: ${LOCAL}, serif }` +
        '#lined { font-family: Lined } #deep { font-family: Deep; line-height: 1.4 }' +
        '</style><div id="big">0 0</div><div id="plain">0 0</div>' +
        '<div id="own">0 0</div><div id="lined">0 0</div><div id="deep">0 0</div>',
      () => null,
      {},
      true,
    );
    await settle(node);
    const [big] = linesUnder(node, 'big');
    const [plain] = linesUnder(node, 'plain');
    // twice the size, to the 64th of a pixel each run's advance rounds to
    assert.ok(
      Math.abs(big.width / plain.width - 2) < 0.01,
      `${big.width} against ${plain.width}`,
    );
    // an author's own list naming the family the face came to is not the
    // face, and is set at its own size
    assert.deepStrictEqual(linesUnder(node, 'own'), [plain]);
    // `normal` lines are the overrides' together: 150% and 50% of 18px
    assert.deepStrictEqual(
      linesUnder(node, 'lined').map((l) => [l.height, l.baseline]),
      [[36, 27]],
    );
    // and under a line height of its own the line is that tall, the text
    // standing where its metrics put it: a descent of three ems takes the
    // baseline over the line's top, as Chromium draws it
    const [deep] = linesUnder(node, 'deep');
    assert.strictEqual(deep.height, 25.2);
    assert.ok(deep.baseline < 0, `baseline ${deep.baseline}`);
  },
);

withFonts(
  'under a line height of its own, a line is no taller for a glyph set in a font its box has not',
  async (t) => {
    // a face with letters and none of a brace's pieces, and one of a far
    // higher ascent and deeper descent that has the pieces and no letters:
    // the engine sets U+23A7 in the second
    const letters = woff2('SansSerif-Regular');
    const braces = woff2('Size4-Regular');
    if (!letters || !braces) return t.skip('no such faces to load');
    const { node, result } = await mount(
      '<style>@font-face { font-family: Letters; src: url(letters.woff2) }' +
        '@font-face { font-family: Braces; src: url(braces.woff2) }' +
        'div { font: 40px/50px Letters, Braces; white-space: nowrap }' +
        '.wraps { white-space: normal; width: 60px }' +
        '.normal { line-height: normal }' +
        'i { display: inline-block; width: 4px; height: 4px }' +
        // the second face is asked for by the document's first brace
        '</style><div id="own">ab</div><div id="other">a\u23a7</div>' +
        '<div id="own-box">ab<i></i></div><div id="other-box">a\u23a7<i></i></div>' +
        '<div id="lines" class="wraps">ab a\u23a7 ab</div>' +
        '<div id="own-normal" class="normal">ab</div>' +
        '<div id="other-normal" class="normal">a\u23a7</div>',
      (r) => ({
        kind: 'font',
        bytes: r.url === 'braces.woff2' ? braces : letters,
      }),
      {},
      true,
    );
    await settle(node);
    const fonts = (
      result.app as unknown as {
        fonts: {
          match(
            f: string,
            o: object,
          ): {
            metrics(
              size: number,
              whole: boolean,
            ): { ascent: number; descent: number };
          };
        };
      }
    ).fonts;
    const [first, second] = boxOf(node, 'own').style.fontFamily.split(', ');
    const own = fonts.match(first, {}).metrics(40, true);
    const other = fonts.match(second, {}).metrics(40, true);
    assert.ok(
      other.ascent > own.ascent + 20 && other.descent > own.descent + 20,
      'the second face is the taller, or this tests nothing',
    );
    const lineOf = (id: string) =>
      linesUnder(node, id).map((l) => [l.height, l.baseline]);
    // one layout, a line made a piece at a time, and lines that wrap
    assert.deepStrictEqual(
      lineOf('own').map(([height]) => height),
      [50],
    );
    assert.deepStrictEqual(lineOf('other'), lineOf('own'));
    assert.deepStrictEqual(lineOf('other-box'), lineOf('own-box'));
    const [one, two, three] = lineOf('lines');
    assert.deepStrictEqual(
      [two[0], three[0], two[1] - one[1], three[1] - two[1]],
      [50, 50, 50, 50],
      'the line with the brace on it is as tall as the others',
    );
    // a `normal` line is as tall as the fonts its glyphs are in
    const [plain] = lineOf('own-normal');
    const [mixed] = lineOf('other-normal');
    assert.ok(
      mixed[0] > plain[0] + 40 && mixed[1] > plain[1] + 20,
      `taller, its baseline lower: ${mixed} and ${plain}`,
    );
  },
);

withFonts(
  'a normal line of two fonts reaches as high as the higher and as deep as the deeper',
  async (t) => {
    // a face of capitals with a deep descent, and the harness's
    // sans-serif, of a higher ascent, which the engine sets the small
    // letter in. Its line is the taller font's own, shorter than from the
    // one's ascent to the other's descent, so the small letter stood out
    // of the top of its line
    const script = woff2('Script-Regular');
    if (!script) return t.skip('no such face to load');
    const { node, result } = await mount(
      '<style>@font-face { font-family: Capitals; src: url(script.woff2) }' +
        'div { font: 40px Capitals, sans-serif; line-height: normal;' +
        '  white-space: nowrap }' +
        'i { display: inline-block; width: 4px; height: 4px }' +
        '</style><div id="mixed">Aa</div><div id="boxed">Aa<i></i></div>' +
        '<div id="own">AB</div>',
      () => ({ kind: 'font', bytes: script }),
      {},
      true,
    );
    await settle(node);
    const fonts = (
      result.app as unknown as {
        fonts: {
          match(
            f: string,
            o: object,
          ): {
            metrics(
              size: number,
              whole: boolean,
            ): {
              ascent: number;
              descent: number;
              lineHeight: number;
            };
          };
        };
      }
    ).fonts;
    const [first] = boxOf(node, 'own').style.fontFamily.split(', ');
    const deep = fonts.match(first, {}).metrics(40, true);
    const high = fonts.match('sans-serif', {}).metrics(40, true);
    assert.ok(
      high.ascent > deep.ascent + 1 &&
        deep.descent > high.descent + 1 &&
        high.ascent + deep.descent >
          Math.max(high.lineHeight, deep.lineHeight) + 1,
      "the two reach past either one's line, or this tests nothing",
    );
    for (const id of ['mixed', 'boxed']) {
      const [line] = linesUnder(node, id);
      assert.ok(
        line.baseline >= high.ascent - 0.06,
        `${id}: as high as the higher ascent, ${line.baseline}`,
      );
      assert.ok(
        line.height - line.baseline >= deep.descent - 0.06,
        `${id}: as deep as the deeper descent, ${line.height - line.baseline}`,
      );
    }
    // and a line in the one font is that font's own
    const [own] = linesUnder(node, 'own');
    assert.ok(Math.abs(own.height - deep.lineHeight) < 0.06, `${own.height}`);
  },
);

withFonts(
  "a face from a url() is set at its size-adjust, and an override answers the layout's metrics",
  async () => {
    const { node } = await mount(
      '<style>@font-face { font-family: Doc; src: url(r.woff2); size-adjust: 150%;' +
        '  ascent-override: 100%; descent-override: 0%; line-gap-override: 0% }' +
        '@font-face { font-family: Same; src: url(r.woff2) }' +
        'div { font-size: 20px; line-height: normal; white-space: nowrap }' +
        '#a { font-family: Doc } #b { font-family: Same }' +
        '</style><div id="a">Plain</div><div id="b">Plain</div>',
      () => ({ kind: 'font', bytes: REGULAR! }),
      {},
      true,
    );
    await settle(node);
    const [a] = linesUnder(node, 'a');
    const [b] = linesUnder(node, 'b');
    assert.ok(
      Math.abs(a.width / b.width - 1.5) < 0.01,
      `${a.width} against ${b.width}`,
    );
    // all of a line is its ascent, a hundred percent of 20px half again
    assert.deepStrictEqual([a.height, a.baseline], [30, 30]);
  },
);

test('a local() the system lacks leaves its family out of the list', async () => {
  // CSS Fonts 4 (5.2): a family `@font-face` defines with no face present
  // is missing, and a platform font is not matched by its name. On the
  // mock backend, which has no font manager to ask, and so no face.
  const { node } = await mount(
    '<style>@font-face { font-family: Gone; src: local("No Such Face") }' +
      'p { font-family: Gone, monospace } div { font-family: Gone }</style>' +
      '<p id="p">x</p><div id="d">y</div>',
    () => null,
  );
  await settle(node);
  assert.strictEqual(boxOf(node, 'p').style.fontFamily, 'monospace, monospace');
  assert.strictEqual(
    boxOf(node, 'd').style.fontFamily,
    'sans-serif',
    "the document's default, where the list names nothing else",
  );
});

withFonts('a face is not found by a name it does not have', async () => {
  // The font manager answers any family with its best guess — here the one
  // file it has. The guess is a face, and not the one that was named.
  const { node } = await mount(
    '<style>@font-face { font-family: Gone; src: local("No Such Face") }' +
      'p { font-family: Gone, monospace }</style><p id="p">x</p>',
    () => null,
    {},
    true,
  );
  await settle(node);
  assert.strictEqual(boxOf(node, 'p').style.fontFamily, 'monospace, monospace');
});

withFonts(
  'the sources of a face are tried in the order src has them',
  async () => {
    const asked: string[] = [];
    const { node, result } = await mount(
      '<style>' +
        // the system has it: nothing is asked for
        `@font-face { font-family: Here; src: local("${LOCAL}"), url(here.woff2) }` +
        // it does not: the file is
        '@font-face { font-family: Away;' +
        '  src: local("No Such Face"), url(r.woff2) }' +
        // and a file the host declines falls to the face the system has
        `@font-face { font-family: Last; src: url(gone.woff2), local("${LOCAL}") }` +
        '#a { font-family: Here, monospace } #b { font-family: Away, monospace }' +
        '#c { font-family: Last, monospace }</style>' +
        '<p id="a">x</p><p id="b">y</p><p id="c">z</p>',
      (r) => {
        asked.push(r.url);
        return r.url === 'r.woff2' ? { kind: 'font', bytes: REGULAR! } : null;
      },
      {},
      true,
    );
    await settle(node);
    assert.deepStrictEqual(asked.sort(), ['gone.woff2', 'r.woff2']);
    assert.strictEqual(
      boxOf(node, 'a').style.fontFamily,
      `${LOCAL}, monospace`,
    );
    const away = boxOf(node, 'b').style;
    assert.match(away.fontFamily, /^html webfont [a-z]+, monospace$/);
    assert.strictEqual(familyOf(result.app as never, away), 'KaTeX_Main');
    assert.strictEqual(
      boxOf(node, 'c').style.fontFamily,
      `${LOCAL}, monospace`,
    );
  },
);

withFonts(
  'a second document finds a local() face where the first left it',
  async () => {
    const source =
      `<style>@font-face { font-family: Doc; src: local("${LOCAL}") }` +
      'p { font-family: Doc, monospace }</style><p id="p">x</p>';
    await renderX11(
      h(
        'box',
        { style: { width: 400, flexDirection: 'column' } },
        h(Html, { source, partial: false, 'data-testname': 'one' }),
        h(Html, { source, partial: false, 'data-testname': 'two' }),
      ),
      { width: 440, height: 300, fonts: FONTS! },
    );
    for (const name of ['one', 'two']) {
      const node = view(screen.getByTestName(name) as DrawnNode);
      await settle(node);
      assert.strictEqual(
        boxOf(node, 'p').style.fontFamily,
        `${LOCAL}, monospace`,
        `${name}: the family, and not a name nothing was registered under`,
      );
    }
  },
);

withFonts(
  'a variable WOFF2 is set in its face, whether or not the engine cuts an instance out of the container',
  async (t) => {
    // ntk sets a variable face at the weight a style asks for by cutting an
    // instance out of it, inside `match`, and fontkit cut none out of a
    // WOFF2: the first bold word of nextjs.org's blog, in Geist, threw out
    // of its layout and the page was left blank. An engine that can cut one
    // takes the file as served; one that cannot is handed the font inside
    // it, which it can. Either way the text is set in the face.
    const said = quiet(t);
    const { node, result } = await mount(
      '<style>@font-face { font-family: Doc; font-weight: 100 900;' +
        '  src: url(v.woff2) format("woff2") }' +
        'body { font-family: Doc, monospace }</style>' +
        '<p id="p">x <b id="b">x</b></p><p id="q">after</p>',
      (r) => (r.kind === 'font' ? { kind: 'font', bytes: wedge() } : null),
      {},
      true,
    );
    await settle(node, 8);
    assert.ok(node['_tree' as keyof typeof node], 'laid out, not left blank');
    assert.deepStrictEqual(said.errors, [], 'and nothing failed');
    const family = boxOf(node, 'b').style.fontFamily;
    assert.match(family, /^html webfont [a-z]+, monospace$/);
    assert.strictEqual(
      familyOf(result.app as never, { fontFamily: family }, 700),
      'Wedge',
    );
    assert.deepStrictEqual(said.warned, [], 'and nothing was refused');
  },
);

withFonts(
  'a face the engine cannot cut an instance from is passed over for the next source',
  async (t) => {
    // the face a document opens is the one opened here, the same bytes, and
    // it refuses every instance. Served as the TrueType it is: there is no
    // other font inside it to hand the engine instead.
    const said = quiet(t);
    const variable = woff2ToSfnt(wedge(), brotli)!;
    const asked: string[] = [];
    const host: Answer = (r) => {
      asked.push(r.url);
      if (r.kind !== 'font') return null;
      return { kind: 'font', bytes: r.url === 'v.ttf' ? variable : BOLD! };
    };
    const { result } = await mount('<p>x</p>', host, {}, true);
    const opened = openFont(result.app as never, variable) as unknown as {
      variation(settings: Record<string, number>): unknown;
    };
    const cut: Record<string, number>[] = [];
    opened.variation = (settings) => {
      cut.push(settings);
      throw new Error('cannot instantiate a variation');
    };
    await act(() =>
      result.rerender(
        h(
          'box',
          { style: { width: 400, flexDirection: 'column' } },
          h(Html, {
            source:
              '<style>@font-face { font-family: Doc; font-weight: 100 900;' +
              '  src: url(v.ttf), url(b.woff2) format("woff2") }' +
              'p { font-family: Doc, monospace; font-weight: 700 }</style>' +
              '<p id="p">x</p>',
            partial: false,
            onResource: host,
            'data-testname': 'doc',
          }),
        ),
      ),
    );
    const node = view(screen.getByTestName('doc') as DrawnNode);
    await settle(node);
    assert.deepStrictEqual(asked, ['v.ttf', 'b.woff2']);
    assert.deepStrictEqual(cut, [{ wght: 900 }], 'asked once, off its default');
    const p = boxOf(node, 'p');
    assert.match(p.style.fontFamily, /^html webfont [a-z]+, monospace$/);
    assert.strictEqual(
      familyOf(result.app as never, p.style, 700),
      'KaTeX_Main',
    );
    assert.deepStrictEqual(said.errors, []);
    assert.strictEqual(said.warned.length, 1, 'said once');
    assert.match(said.warned[0], /v\.ttf[^]*cannot instantiate a variation/);
  },
);

withFonts(
  "a family list is gone through in order, a face of the document's or the system's",
  async () => {
    // CSS Fonts 4, 5.3. ntk took a loaded face over an installed family named
    // before it until 8.32.1, so text was set in a web font the page named as
    // its fallback
    const { node, result } = await mount(
      '<style>@font-face { font-family: Doc; src: url(r.woff2) format("woff2") }' +
        '#first { font-family: Doc, monospace }' +
        '#second { font-family: monospace, Doc }' +
        '#third { font-family: "No Such Family", Doc, monospace }</style>' +
        '<p id="first">x</p><p id="second">x</p><p id="third">x</p>',
      (r) => (r.kind === 'font' ? { kind: 'font', bytes: REGULAR! } : null),
      {},
      true,
    );
    await settle(node);
    const set = (id: string) =>
      familyOf(result.app as never, boxOf(node, id).style, 400);
    assert.match(
      boxOf(node, 'second').style.fontFamily,
      /^monospace, html webfont [a-z]+, sans-serif$/,
    );
    assert.strictEqual(set('first'), 'KaTeX_Main');
    assert.notStrictEqual(set('second'), 'KaTeX_Main', "the system's is first");
    assert.strictEqual(set('third'), 'KaTeX_Main', 'one nobody has is passed');
  },
);

withFonts(
  'a face whose outlines cannot be read is passed over, and the document is drawn',
  async (t) => {
    // a CFF table fontkit cannot decode opens as a font, and threw at the
    // first glyph drawn: the document was left blank for one word in it
    // (WPT's css-overflow/text-overflow-string-015, whose Hangul is a subset
    // fontTools wrote). Here it is a TrueType's `glyf`, by the other's name.
    const said = quiet(t);
    const broken = woff2ToSfnt(REGULAR!, brotli)!.slice();
    const tag = Buffer.from(broken.buffer, broken.byteOffset).indexOf('glyf');
    assert.ok(tag > 0 && tag < 300, 'in the table directory');
    broken.set(Buffer.from('CFF '), tag);
    const asked: string[] = [];
    const host: Answer = (r) => {
      asked.push(r.url);
      if (r.kind !== 'font') return null;
      return { kind: 'font', bytes: r.url === 'b.woff2' ? BOLD! : broken };
    };
    const { node, result } = await mount(
      '<style>@font-face { font-family: Doc;' +
        '  src: url(c.otf), url(b.woff2) format("woff2") }' +
        '@font-face { font-family: Alone; src: url(d.otf) }' +
        '#p { font-family: Doc, monospace }' +
        '#q { font-family: Alone, monospace }</style>' +
        '<p id="p">x</p><p id="q">x</p>',
      host,
      {},
      true,
    );
    await settle(node);
    assert.deepStrictEqual(asked.sort(), ['b.woff2', 'c.otf', 'd.otf']);
    assert.match(
      boxOf(node, 'p').style.fontFamily,
      /^html webfont [a-z]+, monospace$/,
      'the next source',
    );
    assert.strictEqual(
      familyOf(result.app as never, boxOf(node, 'p').style, 400),
      'KaTeX_Main',
    );
    assert.match(
      boxOf(node, 'q').style.fontFamily,
      /^monospace\b/,
      'and none, where there is no other',
    );
    assert.deepStrictEqual(said.errors, []);
    assert.strictEqual(said.warned.length, 1, 'said once');
  },
);

test('a face is asked for the instance a layout will ask it for', () => {
  const axis = (min: number, def: number, max: number) => ({
    min,
    default: def,
    max,
  });
  const asked: Record<string, number>[] = [];
  const face = (
    axes: Record<string, ReturnType<typeof axis>>,
    cuts = false,
  ) => ({
    variationAxes: axes,
    variation(settings: Record<string, number>) {
      asked.push(settings);
      if (!cuts) throw new Error('no instance');
      return this;
    },
  });
  // an engine whose faces are cut into instances, as ntk's are, and one
  // that moves an axis itself: CoreText, whose faces have no `variation`
  const ntk = { fonts: { match: () => face({}) } };
  const coreText = { fonts: { match: () => ({}) } };
  const wght = { wght: axis(100, 400, 900) };

  assert.strictEqual(refusal(ntk, face(wght), 'serif'), 'no instance');
  assert.strictEqual(refusal(ntk, face(wght, true), 'serif'), null);
  assert.strictEqual(
    refusal(coreText, face(wght), 'serif'),
    null,
    'an engine that does not draw through the face is not asked',
  );
  assert.strictEqual(refusal(ntk, face({}), 'serif'), null, 'a static face');
  assert.strictEqual(
    refusal(ntk, face({ GRAD: axis(-10, 0, 0) }), 'serif'),
    null,
    'an axis no style moves is never cut',
  );
  assert.strictEqual(
    refusal(ntk, face({ slnt: axis(-10, 0, 0) }), 'serif'),
    'no instance',
    "and the slant is one a style moves, as an oblique's angle sets it",
  );
  assert.strictEqual(
    refusal(ntk, face({ wdth: axis(75, 100, 125) }), 'serif'),
    'no instance',
    'and the width is one a style moves',
  );
  assert.strictEqual(
    refusal(ntk, face({ wght: axis(400, 400, 400) }), 'serif'),
    null,
    'nor one with nowhere to go',
  );
  asked.length = 0;
  refusal(
    ntk,
    face({ wght: axis(100, 900, 900), opsz: axis(8, 14, 144) }, true),
    'serif',
  );
  assert.deepStrictEqual(
    asked,
    [{ wght: 100, opsz: 144 }],
    'the far end of each axis a style moves, in one instance',
  );
  assert.strictEqual(
    refusal({ fonts: null }, face(wght), 'serif'),
    'no instance',
    'an engine that cannot say is taken to draw through it',
  );
});

// --- WOFF2 ------------------------------------------------------------------

test('the font inside a WOFF2 is the font it was made from', () => {
  // every WOFF2 KaTeX ships has the TrueType it was made from beside it,
  // and the one above has the two transforms theirs do not use
  const pairs: Array<[string, Uint8Array, Uint8Array]> = [
    ['Pieces', bytesOf(PIECES_WOFF2), bytesOf(PIECES_TTF)],
  ];
  if (existsSync(KATEX)) {
    for (const file of readdirSync(KATEX)) {
      if (!file.endsWith('.woff2')) continue;
      const ttf = new URL(file.replace(/woff2$/, 'ttf'), KATEX);
      if (!existsSync(ttf)) continue;
      pairs.push([
        file,
        new Uint8Array(readFileSync(new URL(file, KATEX))),
        new Uint8Array(readFileSync(ttf)),
      ]);
    }
  }
  for (const [name, woff2, ttf] of pairs) {
    assert.ok(
      isWoff2(woff2) && !isWoff2(ttf),
      `${name}: told by its signature`,
    );
    const sfnt = woff2ToSfnt(woff2, brotli);
    assert.ok(sfnt, `${name}: read`);
    const made = tablesOf(sfnt);
    const from = tablesOf(ttf);
    assert.deepStrictEqual(
      [...made.keys()],
      [...from.keys()].sort(),
      `${name}: every table, in a directory in tag order`,
    );
    for (const [tag, table] of from) {
      // the outlines are packed again and found at other offsets, and
      // `head` carries the checksum of the file it is in
      if (tag === 'glyf' || tag === 'loca') continue;
      const same = Buffer.from(made.get(tag)!);
      if (tag === 'head') {
        same.fill(0, 8, 12);
        table.fill(0, 8, 12);
        // an encoder says that it transformed the font, in a flag (bit 11),
        // and KaTeX's two files were each stamped when they were built
        same[16] &= ~0x08;
        table[16] &= ~0x08;
        same.fill(0, 20, 36);
        table.fill(0, 20, 36);
      }
      assert.ok(same.equals(table), `${name}: ${tag} is the table it was`);
    }
    const drawn = outlinesOf(made);
    const original = outlinesOf(from);
    assert.strictEqual(drawn.length, original.length, `${name}: every glyph`);
    const differs = drawn.findIndex((glyph, i) => glyph !== original[i]);
    assert.ok(
      differs < 0,
      `${name}: glyph ${differs} is ${drawn[differs]}, was ${original[differs]}`,
    );
    // the whole file sums to the constant an sfnt's `head` brings it to
    const view = new DataView(sfnt.buffer, sfnt.byteOffset, sfnt.length);
    let sum = 0;
    for (let at = 0; at < sfnt.length; at += 4) {
      sum = (sum + view.getUint32(at)) >>> 0;
    }
    assert.strictEqual(sum, 0xb1b0afba, `${name}: the checksum of an sfnt`);
  }
  assert.ok(pairs.length > 1 || !REGULAR, 'and the fonts a page is served');
});

test('bytes that are not a WOFF2 this reads are no font', () => {
  const woff2 = bytesOf(PIECES_WOFF2);
  assert.strictEqual(woff2ToSfnt(bytesOf(PIECES_TTF), brotli), null);
  assert.strictEqual(woff2ToSfnt(new Uint8Array(0), brotli), null);
  assert.strictEqual(
    woff2ToSfnt(woff2.subarray(0, woff2.length - 40), brotli),
    null,
    'a file that ends early',
  );
  assert.strictEqual(
    woff2ToSfnt(woff2, (data) => brotli(data).subarray(0, 200)),
    null,
    'a stream shorter than its tables',
  );
  assert.strictEqual(
    woff2ToSfnt(woff2, () => {
      throw new Error('not Brotli');
    }),
    null,
  );
  const collection = woff2.slice();
  collection.set([0x74, 0x74, 0x63, 0x66], 4); // 'ttcf'
  assert.strictEqual(woff2ToSfnt(collection, brotli), null, 'a collection');
  // every byte of the stream wrong in turn: never a throw, and never a
  // loop that does not end
  for (let i = 0; i < 300; i += 1) {
    const out = woff2ToSfnt(woff2, (data) => {
      const bytes = brotli(data);
      bytes[i % bytes.length] ^= 0xff;
      return bytes;
    });
    assert.ok(out === null || out.length > 0, `byte ${i}`);
  }
});

test("a WOFF2 that breaks the format's rules is no font", async () => {
  // WOFF 2.0's conformance requirements, which a browser holds a file to
  // and fontkit does not (WPT's css/WOFF2/)
  const woff2 = bytesOf(PIECES_WOFF2);
  assert.deepStrictEqual(
    { invalid: (await readWoff2(woff2)).invalid },
    { invalid: false },
    'the file as it was made',
  );
  const lengthIs = (bytes: Uint8Array, n: number): Uint8Array => {
    new DataView(bytes.buffer, bytes.byteOffset).setUint32(8, n);
    return bytes;
  };
  const longer = woff2.slice();
  lengthIs(longer, longer.length + 4);
  const padded = new Uint8Array(woff2.length + 4);
  padded.set(woff2);
  const cases: Array<[string, Uint8Array]> = [
    ['a length short of the file', lengthIs(woff2.slice(), woff2.length - 4)],
    ['a length past the file', longer],
    ['bytes after the last block', lengthIs(padded, padded.length)],
  ];
  for (const [name, bytes] of cases) {
    assert.strictEqual((await readWoff2(bytes)).invalid, true, name);
  }
  // and one that only cannot be rebuilt is no failure of the file
  const collection = woff2.slice();
  collection.set([0x74, 0x74, 0x63, 0x66], 4); // 'ttcf'
  assert.deepStrictEqual(await readWoff2(collection), {
    sfnt: null,
    invalid: false,
  });
});

withFonts(
  'a WOFF2 the font manager does not read is registered as the font inside it',
  async (t) => {
    // CoreText reads no WOFF2, so react-x11's font manager on macOS throws
    // for one, and a page's web font was never set there: nextjs.org's blog
    // was set in its fallback, Arial, for Geist. The same refusal, from the
    // font manager here.
    const said = quiet(t);
    const { result } = await mount('<p>x</p>', () => null, {}, true);
    const fonts = (
      result.app as unknown as {
        fonts: { load(source: unknown, opts?: object): unknown };
      }
    ).fonts;
    const load = fonts.load.bind(fonts);
    const loaded: string[] = [];
    fonts.load = (source, opts) => {
      const bytes = source as Uint8Array;
      const woff2 = isWoff2(bytes);
      loaded.push(woff2 ? 'woff2' : `sfnt ${bytes[0]},${bytes[1]}`);
      if (woff2) throw new Error('CoreText does not read that container');
      return load(source, opts);
    };
    t.after(() => {
      fonts.load = load;
    });
    const asked: string[] = [];
    const host: Answer = (r) => {
      asked.push(r.url);
      return r.kind === 'font' ? { kind: 'font', bytes: REGULAR! } : null;
    };
    await act(() =>
      result.rerender(
        h(
          'box',
          { style: { width: 400, flexDirection: 'column' } },
          h(Html, {
            source:
              '<style>@font-face { font-family: Doc;' +
              '  src: url(r.woff2) format("woff2"), url(b.woff2) }' +
              'p { font-family: Doc, monospace }</style><p id="p">x</p>',
            partial: false,
            onResource: host,
            'data-testname': 'doc',
          }),
        ),
      ),
    );
    const node = view(screen.getByTestName('doc') as DrawnNode);
    await settle(node, 8);
    const p = boxOf(node, 'p');
    assert.match(p.style.fontFamily, /^html webfont [a-z]+, monospace$/);
    assert.strictEqual(familyOf(result.app as never, p.style), 'KaTeX_Main');
    assert.deepStrictEqual(
      loaded,
      ['sfnt 0,1'],
      'offered as the TrueType inside it, which is what checked the file',
    );
    assert.deepStrictEqual(asked, ['r.woff2'], 'and no other source asked for');
    assert.deepStrictEqual(said.warned, []);
    assert.deepStrictEqual(said.errors, []);
  },
);

// --- unicode-range, and the first available font -------------------------------

/** The faces the range tests load: letters, a face of far taller lines
 *  that has a brace's pieces and two combining marks and no letters, and
 *  a second face of letters, of other widths. */
const LETTERS = woff2('SansSerif-Regular');
const BRACES = woff2('Size4-Regular');
const withRanges = FONTS && REGULAR && LETTERS && BRACES ? test : test.skip;

function rangeHost(): Answer {
  return (r) => {
    if (r.kind !== 'font') return null;
    const bytes = r.url.startsWith('braces')
      ? BRACES!
      : r.url.startsWith('letters')
        ? LETTERS!
        : REGULAR!;
    return { kind: 'font', bytes };
  };
}

withRanges(
  'a list is measured by its first available font, the first whose range holds the space',
  async () => {
    // CSS Fonts 4, 5.1. `Braces` leads the list for one character and is
    // no font to measure by: its lines are three times as tall
    const { node } = await mount(
      '<style>@font-face { font-family: Braces; src: url(braces.woff2);' +
        '  unicode-range: U+23A7 }' +
        '@font-face { font-family: Letters; src: url(letters.woff2) }' +
        'div { font-size: 40px; line-height: normal; white-space: nowrap }' +
        '.ranged { font-family: Braces, Letters } .plain { font-family: Letters }' +
        '.ex { width: 10ex } .ch { width: 10ch } .lh { width: 1lh }' +
        // the brace is what asks for its face
        '</style><div class="ranged">⎧</div>' +
        '<div id="ranged" class="ranged">ab</div>' +
        '<div id="plain" class="plain">ab</div>' +
        '<div id="ranged-ex" class="ranged ex"></div>' +
        '<div id="plain-ex" class="plain ex"></div>' +
        '<div id="ranged-ch" class="ranged ch"></div>' +
        '<div id="plain-ch" class="plain ch"></div>' +
        '<div id="ranged-lh" class="ranged lh"></div>' +
        '<div id="plain-lh" class="plain lh"></div>',
      rangeHost(),
      {},
      true,
    );
    await settle(node);
    const families = boxOf(node, 'ranged').style.fontFamily.split(', ');
    assert.strictEqual(
      families.length,
      3,
      'both faces loaded, and the default',
    );
    // the strut and a `normal` line
    assert.deepStrictEqual(
      linesUnder(node, 'ranged'),
      linesUnder(node, 'plain'),
    );
    const widthOf = (id: string) =>
      (boxOf(node, id) as unknown as { width: number }).width;
    for (const unit of ['ex', 'ch', 'lh']) {
      assert.ok(widthOf(`plain-${unit}`) > 0);
      assert.strictEqual(
        widthOf(`ranged-${unit}`),
        widthOf(`plain-${unit}`),
        `the ${unit} of the first available font`,
      );
    }
  },
);

withRanges(
  'a character is set in no family whose range leaves it out, whatever its file has',
  async () => {
    // CSS Fonts 4, 4.5. `OnlyA` is a whole face of letters declared for
    // one, and an engine, which knows the file and not the rule, set the
    // "b" in it too
    const { node } = await mount(
      '<style>@font-face { font-family: OnlyA; src: url(letters.woff2);' +
        '  unicode-range: U+61 }' +
        '@font-face { font-family: Letters; src: url(letters-too.woff2) }' +
        '@font-face { font-family: Other; src: url(r.woff2) }' +
        '@font-face { font-family: Marks; src: url(braces.woff2);' +
        '  unicode-range: U+302 }' +
        // the ampersand of a face the system has, as the property was
        // first shown off
        `@font-face { font-family: Amp; src: local("${LOCAL}");` +
        '  unicode-range: U+26 }' +
        'div { font-size: 40px; line-height: normal; white-space: nowrap }' +
        '</style><div id="mixed" style="font-family: OnlyA, Other">ab ba</div>' +
        '<div id="apart"><span style="font-family: Letters">a</span>' +
        '<span style="font-family: Other">b b</span>' +
        '<span style="font-family: Letters">a</span></div>' +
        '<div id="letters" style="font-family: Letters">ab ba</div>' +
        // a mark goes with its letter, and brings no family in by itself:
        // `Marks` has the circumflex and lines three times as tall
        '<div id="marked" style="font-family: Marks, Letters">â</div>' +
        '<div id="amp" style="font-family: Amp, Other">a&amp;b</div>' +
        '<div id="amp-other" style="font-family: Other">a&amp;b</div>',
      rangeHost(),
      {},
      true,
    );
    await settle(node);
    const [mixed] = linesUnder(node, 'mixed');
    const [apart] = linesUnder(node, 'apart');
    const [letters] = linesUnder(node, 'letters');
    assert.ok(
      Math.abs(mixed.width - letters.width) > 1,
      `the two faces set a "b" at other widths, or this tests nothing: ${mixed.width}`,
    );
    assert.deepStrictEqual(mixed, apart, 'as the same letters in spans');
    // and each piece is a span of its own, in its own list
    const spansOf = (id: string) => {
      const spans = (
        boxOf(node, id) as unknown as {
          lines: {
            texts: {
              layout: {
                lines: {
                  runs: { span?: { text: string; family: string } }[];
                }[];
              };
            }[];
          }[];
        }
      ).lines[0].texts.flatMap((text) =>
        text.layout.lines[0].runs.map((run) => run.span),
      );
      return spans
        .filter((span, i) => span !== spans[i - 1])
        .map((span) => [span?.text, span?.family.split(', ').length]);
    };
    // the "a"s in the list as written, the rest without its first family
    assert.deepStrictEqual(spansOf('mixed'), [
      ['a', 3],
      ['b b', 2],
      ['a', 3],
    ]);
    // a `local()` face's range too: the system's family leads the list of
    // the one character and is in no other's, and the name that marks it
    // (`WebFonts.map`) reaches no engine. Asked of the lists and not of the
    // glyphs: the harness's font source has the family as its sans-serif
    // file, and no name to find it by among registered faces
    const amp = (
      boxOf(node, 'amp') as unknown as {
        lines: {
          texts: {
            layout: {
              lines: { runs: { span?: { text: string; family: string } }[] }[];
            };
          }[];
        }[];
      }
    ).lines[0].texts.flatMap((text) =>
      text.layout.lines[0].runs.map((run) => [
        run.span?.text,
        run.span?.family,
      ]),
    );
    const other = boxOf(node, 'amp-other').style.fontFamily;
    assert.deepStrictEqual(amp, [
      ['a', other],
      ['&', `${LOCAL}, ${other}`],
      ['b', other],
    ]);
    const [marked] = linesUnder(node, 'marked');
    assert.ok(
      marked.height < letters.height * 1.5,
      `no line of the marks' face: ${marked.height} beside ${letters.height}`,
    );
  },
);

withRanges(
  'two families of one local() font are both in the list, where the first is for a range or at another size',
  async () => {
    // WPT's css-font-loading/fontface-size-adjust-descriptor: the second
    // family was left out, its font being in the list already, and the
    // characters the first is not for fell past it
    const faces =
      `@font-face { font-family: Caps; src: local("${LOCAL}");` +
      '  size-adjust: 200%; unicode-range: U+41-5A }' +
      `@font-face { font-family: Dots; src: local("${LOCAL}");` +
      '  unicode-range: U+2E }' +
      `@font-face { font-family: Whole; src: local("${LOCAL}") }`;
    const { node } = await mount(
      `<style>${faces}</style>` +
        '<p id="both" style="font-family: Caps, Whole">Ab</p>' +
        '<p id="three" style="font-family: Caps, Dots, Whole, Caps">Ab.</p>' +
        '<p id="first" style="font-family: Whole, Caps">Ab</p>',
      rangeHost(),
      {},
      true,
    );
    await settle(node);
    const listOf = (id: string) =>
      boxOf(node, id).style.fontFamily.replace(/html webfont [a-z]+/g, '*');
    assert.strictEqual(
      listOf('both'),
      `${LOCAL}, *, ${LOCAL}, sans-serif`,
      'the marked one, and after it the font as it is',
    );
    assert.strictEqual(
      listOf('three'),
      `${LOCAL}, *, ${LOCAL}, *, ${LOCAL}, sans-serif`,
    );
    assert.strictEqual(
      listOf('first'),
      `${LOCAL}, sans-serif`,
      'the font as it is has every character it could give',
    );
    // and what the first is not for is set in the second
    const runs = (
      boxOf(node, 'both') as unknown as {
        lines: {
          texts: {
            layout: {
              lines: { runs: { span?: { text: string; family: string } }[] }[];
            };
          }[];
        }[];
      }
    ).lines[0].texts.flatMap((text) =>
      text.layout.lines[0].runs.map((run) => [
        run.span?.text,
        run.span?.family,
      ]),
    );
    assert.deepStrictEqual(runs, [
      ['A', `${LOCAL}, ${LOCAL}, sans-serif`],
      ['b', `${LOCAL}, sans-serif`],
    ]);
  },
);

test('a run is handed on in pieces where its characters are set in different lists', () => {
  const seen: unknown[] = [];
  const matched: string[] = [];
  const engine = {
    layout(content: unknown) {
      seen.push(content);
      return 'laid out';
    },
    match(family: string) {
      matched.push(family);
      return {};
    },
  } as unknown as FontsLike;
  const faces = {
    active: false,
    ranged: true,
    // `swash` is declared for the ampersand alone
    primary: (list: string) => (list === 'swash, body' ? 'body' : list),
    forText: (list: string, text: string) =>
      list !== 'swash, body'
        ? list
        : text === 'a&b'
          ? [
              { end: 1, family: 'body' },
              { end: 2, family: list },
              { end: 3, family: 'body' },
            ]
          : 'body',
    setting: () => null,
  };
  const fonts = fontAxes(engine, faces);
  const runs = [
    { text: 'a&b', color: 'red' },
    { text: 'cd' },
    { text: 'e', family: 'other' },
  ];
  assert.strictEqual(
    fonts.layout(runs, { family: 'swash, body' }, {}),
    'laid out',
  );
  const handed = seen[0] as Array<Record<string, unknown>>;
  assert.deepStrictEqual(handed, [
    { text: 'a', color: 'red', family: 'body' },
    { text: '&', color: 'red', family: 'swash, body' },
    { text: 'b', color: 'red', family: 'body' },
    { text: 'cd', family: 'body' },
    { text: 'e', family: 'other' },
  ]);
  assert.strictEqual(
    handed[4],
    runs[2],
    'a run in its own list is handed on as it came',
  );
  assert.deepStrictEqual(
    runs[0],
    { text: 'a&b', color: 'red' },
    'and none is changed',
  );
  // a face is asked for to be measured, by the first available font
  fonts.match('swash, body', {});
  fonts.match('other', {});
  assert.deepStrictEqual(matched, ['body', 'other']);
});

// --- the weight and width axes -----------------------------------------------

test('a run is handed on with the family and the axis values it has', () => {
  const seen: Array<{ content: unknown; style: unknown }> = [];
  const engine = {
    layout(content: unknown, style: unknown) {
      seen.push({ content, style });
      return 'laid out';
    },
    match: () => ({}),
    prewarm() {
      return this === engine;
    },
  } as unknown as FontsLike & { prewarm(): boolean };
  const asked: string[] = [];
  const faces = {
    active: true,
    ranged: false,
    primary: (list: string) => list,
    forText: (list: string) => list,
    setting(list: string, weight: number, italic: Slant, stretch: number) {
      asked.push(`${list}|${weight}|${italic}|${stretch}`);
      if (!list.startsWith('web')) return null;
      return {
        // the faces of another width are under a name of their own
        family: stretch < 100 ? 'narrow, web, serif' : list,
        variations: { wght: Math.min(weight, 500) },
      };
    },
  };
  const fonts = fontAxes(engine, faces) as typeof engine;
  const base = { family: 'web, serif', weight: 400, style: 'normal' };
  const runs = [
    { text: 'a' },
    { text: 'b', weight: 700 },
    { text: 'c', family: 'serif', weight: 700 },
    { text: 'd', weight: 'bold' as const, style: 'italic' as const },
    { text: 'e', stretch: 75 },
    { text: 'f', style: 'italic' as const, slant: 'italic-only' as const },
  ];
  assert.strictEqual(fonts.layout(runs, base, {}), 'laid out');
  assert.deepStrictEqual(asked, [
    'web, serif|400|normal|100',
    'web, serif|700|normal|100',
    'serif|700|normal|100',
    'web, serif|700|italic|100',
    'web, serif|400|normal|75',
    'web, serif|400|italic-only|100',
  ]);
  const handed = seen[0].content as Array<Record<string, unknown>>;
  assert.deepStrictEqual(handed, [
    { text: 'a', variations: { wght: 400 } },
    { text: 'b', weight: 700, variations: { wght: 500 } },
    { text: 'c', family: 'serif', weight: 700 },
    { text: 'd', weight: 'bold', style: 'italic', variations: { wght: 500 } },
    {
      text: 'e',
      stretch: 75,
      family: 'narrow, web, serif',
      variations: { wght: 400 },
    },
    {
      text: 'f',
      style: 'italic',
      slant: 'italic-only',
      variations: { wght: 400 },
    },
  ]);
  assert.ok(handed[2] === runs[2], 'a run in another family is the run given');
  assert.deepStrictEqual(
    seen[0].style,
    { ...base, privateUseFallback: false },
    'and the paragraph carries no axis',
  );
  assert.deepStrictEqual(
    runs[0],
    { text: 'a' },
    'the caller’s runs are its own',
  );

  // a document with no face to set: the engine as it is
  faces.active = false;
  asked.length = 0;
  fonts.layout(runs, base, {});
  assert.ok(seen[1].content === runs, 'the runs given');
  assert.deepStrictEqual(asked, []);
  assert.strictEqual(
    fonts.prewarm(),
    true,
    'and the rest of the engine is its own',
  );
});

withFonts(
  'a variable face is set at the weight its rule has for a style’s',
  async (t) => {
    // CSS Fonts 4 (7.2): the weight a style asks for, clamped to the range
    // the face's `@font-face` declares, is where on its `wght` axis the
    // text is set. `Doc` declares all of the file's axis and `Part` a
    // fifth of it; the wedge's `x` is a box that widens with the weight.
    const source =
      '<style>@font-face { font-family: Doc; font-weight: 100 900;' +
      '  src: url(doc.woff2) format("woff2") }' +
      '@font-face { font-family: Part; font-weight: 400 500;' +
      '  src: url(part.woff2) format("woff2") }' +
      '@font-face { font-family: One; src: url(one.woff2) }' +
      'p { font-family: Doc, monospace; margin: 0; font-size: 40px }' +
      '.part { font-family: Part, monospace }' +
      '.one { font-family: One, monospace }' +
      '.mono { font-family: monospace }</style>' +
      '<p><span id="d4">x</span><span id="d7" style="font-weight: 700">x</span>' +
      '<span id="d9" style="font-weight: 900">x</span></p>' +
      '<p class="part"><span id="p1" style="font-weight: 100">x</span>' +
      '<span id="p4">x</span><span id="p5" style="font-weight: 500">x</span>' +
      '<span id="p9" style="font-weight: 900">x</span></p>' +
      '<p class="one"><b id="o7">x</b></p><p class="mono"><b id="m7">x</b></p>';
    const host: Answer = (r) =>
      r.kind === 'font' ? { kind: 'font', bytes: wedge() } : null;
    // what the engine is handed, run by run, from the first layout on
    const { result } = await mount('<p>x</p>', host, {}, true);
    const fonts = (result.app as unknown as { fonts: FontsLike }).fonts;
    const layout = fonts.layout.bind(fonts);
    const handed = new Map<string, unknown>();
    fonts.layout = (content, style, options) => {
      for (const run of content as Array<{
        family?: string;
        weight?: unknown;
        variations?: unknown;
      }>) {
        const weight = run.weight ?? style.weight;
        handed.set(`${run.family ?? style.family} ${weight}`, run.variations);
      }
      return layout(content, style, options);
    };
    t.after(() => {
      fonts.layout = layout;
    });
    await act(() =>
      result.rerender(
        h(
          'box',
          { style: { width: 400, flexDirection: 'column' } },
          h(Html, {
            source,
            partial: false,
            onResource: host,
            'data-testname': 'doc',
          }),
        ),
      ),
    );
    const node = view(screen.getByTestName('doc') as DrawnNode);
    await settle(node, 8);
    const axis = (id: string, weight: number) =>
      handed.get(`${boxOf(node, id).style.fontFamily} ${weight}`);
    assert.match(
      boxOf(node, 'd4').style.fontFamily,
      /^html webfont/,
      'the faces loaded',
    );
    assert.deepStrictEqual(
      [axis('d4', 400), axis('d7', 700), axis('d9', 900)],
      [{ wght: 400 }, { wght: 700 }, { wght: 900 }],
      'inside the range a rule declares, the weight asked for',
    );
    assert.deepStrictEqual(
      [axis('p1', 100), axis('p4', 400), axis('p5', 500), axis('p9', 900)],
      [{ wght: 400 }, { wght: 400 }, { wght: 500 }, { wght: 500 }],
      'outside it, its nearest end',
    );
    const width = (id: string) =>
      node.elementRect(boxOf(node, id).el as never)!.width;
    assert.ok(width('d4') < width('d7'), 'and drawn wider');
    assert.ok(width('d7') < width('d9'), 'the heavier it is');
    assert.strictEqual(width('p1'), width('p4'), '100 of 400–500 is 400');
    assert.strictEqual(width('p4'), width('d4'));
    assert.ok(width('p4') < width('p5'), '500 is 500');
    assert.strictEqual(width('p9'), width('p5'), 'and 900 is 500');
    assert.ok(width('p9') < width('d9'), 'not the file’s 900');
    // a rule that names no weight is `auto`, every weight the file has
    // (CSS Fonts 4, 4.3); a family that is not the document's is the
    // engine's to set
    assert.match(boxOf(node, 'o7').style.fontFamily, /^html webfont/);
    assert.deepStrictEqual(
      axis('o7', 700),
      { wght: 700 },
      'a rule with no weight',
    );
    assert.strictEqual(axis('m7', 700), undefined, 'a family of the system’s');
    assert.ok(handed.has('monospace 700'), 'which the engine was handed');
  },
);

withFonts(
  'a variable face declared at one weight is set at that weight',
  async (t) => {
    // A single weight is a range of one (CSS Fonts 4, 7.2): Gmail declares
    // Google Sans at 400, 500 and 700, three rules of one variable file, and
    // CoreText, which moves no axis by itself, set all three at the file's
    // 400. `Each` is that; `Heavy` has its 700 alone, which text at 400 is
    // set in (5.2); and `One`'s 400 under bold is what a browser emboldens,
    // which is left to the engine.
    const face = (family: string, weight: number, file: string) =>
      `@font-face { font-family: ${family}; font-weight: ${weight};` +
      `  src: url(${file}.woff2) format("woff2") }`;
    const source =
      '<style>' +
      face('Each', 400, 'each') +
      face('Each', 500, 'each') +
      face('Each', 700, 'each') +
      face('Heavy', 700, 'heavy') +
      face('One', 400, 'one') +
      'p { font-family: Each, monospace; margin: 0; font-size: 40px }' +
      '.heavy { font-family: Heavy, monospace }' +
      '.one { font-family: One, monospace }</style>' +
      '<p><span id="e3" style="font-weight: 300">x</span><span id="e4">x</span>' +
      '<span id="e5" style="font-weight: 500">x</span>' +
      '<span id="e6" style="font-weight: 600">x</span>' +
      '<b id="e7">x</b><span id="e9" style="font-weight: 900">x</span></p>' +
      '<p class="heavy"><span id="h4">x</span><b id="h7">x</b></p>' +
      '<p class="one"><span id="o5" style="font-weight: 500">x</span>' +
      '<b id="o7">x</b></p>';
    const host: Answer = (r) =>
      r.kind === 'font' ? { kind: 'font', bytes: wedge() } : null;
    const { result } = await mount('<p>x</p>', host, {}, true);
    const fonts = (result.app as unknown as { fonts: FontsLike }).fonts;
    const layout = fonts.layout.bind(fonts);
    const handed = new Map<string, unknown>();
    fonts.layout = (content, style, options) => {
      for (const run of content as Array<{
        family?: string;
        weight?: unknown;
        variations?: unknown;
      }>) {
        const weight = run.weight ?? style.weight;
        handed.set(`${run.family ?? style.family} ${weight}`, run.variations);
      }
      return layout(content, style, options);
    };
    t.after(() => {
      fonts.layout = layout;
    });
    await act(() =>
      result.rerender(
        h(
          'box',
          { style: { width: 400, flexDirection: 'column' } },
          h(Html, {
            source,
            partial: false,
            onResource: host,
            'data-testname': 'doc',
          }),
        ),
      ),
    );
    const node = view(screen.getByTestName('doc') as DrawnNode);
    await settle(node, 8);
    const axis = (id: string, weight: number) =>
      handed.get(`${boxOf(node, id).style.fontFamily} ${weight}`);
    assert.match(boxOf(node, 'e4').style.fontFamily, /^html webfont/);
    assert.deepStrictEqual(
      [axis('e4', 400), axis('e5', 500), axis('e7', 700)],
      [{ wght: 400 }, { wght: 500 }, { wght: 700 }],
      'each face at the weight its rule declares',
    );
    assert.deepStrictEqual(
      [axis('e3', 300), axis('e6', 600), axis('e9', 900)],
      [{ wght: 400 }, { wght: 700 }, { wght: 700 }],
      'and a weight with no face of its own at the face CSS matches',
    );
    assert.deepStrictEqual(
      [axis('h4', 400), axis('h7', 700)],
      [{ wght: 700 }, { wght: 700 }],
      'a face that is heavier than the text is as heavy as it is',
    );
    assert.deepStrictEqual(axis('o5', 500), { wght: 400 }, 'and lighter');
    assert.strictEqual(axis('o7', 700), undefined, 'but a bold it emboldens');
    const width = (id: string) =>
      node.elementRect(boxOf(node, id).el as never)!.width;
    assert.ok(width('e4') < width('e5'), 'drawn wider');
    assert.ok(width('e5') < width('e7'), 'the heavier it is');
    const same = (a: number, b: number) => Math.abs(a - b) < 0.01;
    assert.ok(same(width('e9'), width('e7')), '900 is the 700 face’s');
    assert.ok(same(width('h4'), width('e7')), 'and 400 the 700 one’s');
  },
);

withFonts(
  'a variable face is set at the width its rule has for a style’s',
  async (t) => {
    // CSS Fonts 4 (7.2): a style's `font-stretch`, clamped to the range the
    // face's `@font-face` declares, is where on its `wdth` axis the text is
    // set — bun.sh's Archivo, `font-stretch: 62% 125%`, under headings at
    // 62% — and a rule's `auto` clamps it to the file's own range alone
    // (4.4). No engine moves the axis by itself.
    const source =
      '<style>@font-face { font-family: Doc; font-weight: 100 900;' +
      '  font-stretch: 62% 125%; src: url(doc.woff2) format("woff2") }' +
      '@font-face { font-family: Auto; font-weight: 100 900;' +
      '  src: url(auto.woff2) format("woff2") }' +
      'p { font-family: Doc, monospace; margin: 0; font-size: 40px }' +
      '.auto { font-family: Auto, monospace }</style>' +
      '<p><span id="d100">x</span>' +
      '<span id="d75" style="font-stretch: condensed">x</span>' +
      '<span id="d62" style="font-stretch: 62%">x</span>' +
      '<span id="d50" style="font-stretch: 50%">x</span>' +
      '<span id="d150" style="font-stretch: calc(100% + 50%)">x</span>' +
      '<span id="d9" style="font-weight: 900; font-stretch: 62%">x</span>' +
      '<span id="dx" style="font: extra-condensed 40px Doc">x</span></p>' +
      '<p class="auto"><span id="a50" style="font-stretch: 50%">x</span>' +
      '<span id="a300" style="font-stretch: 300%">x</span></p>' +
      '<p style="font-stretch: 62%"><span id="ch"' +
      ' style="display: inline-block; width: 10ch; height: 1px"></span>' +
      '<span id="ch100" style="display: inline-block; width: 10ch;' +
      ' height: 1px; font-stretch: normal"></span></p>';
    const host: Answer = (r) =>
      r.kind === 'font' ? { kind: 'font', bytes: spread() } : null;
    const { result } = await mount('<p>x</p>', host, {}, true);
    const fonts = (result.app as unknown as { fonts: FontsLike }).fonts;
    const layout = fonts.layout.bind(fonts);
    const handed = new Map<string, unknown>();
    fonts.layout = (content, style, options) => {
      for (const run of content as Array<{
        family?: string;
        weight?: unknown;
        stretch?: number;
        variations?: unknown;
      }>) {
        const weight = run.weight ?? style.weight;
        handed.set(
          `${run.family ?? style.family} ${weight} ${run.stretch}`,
          run.variations,
        );
      }
      return layout(content, style, options);
    };
    t.after(() => {
      fonts.layout = layout;
    });
    await act(() =>
      result.rerender(
        h(
          'box',
          { style: { width: 400, flexDirection: 'column' } },
          h(Html, {
            source,
            partial: false,
            onResource: host,
            'data-testname': 'doc',
          }),
        ),
      ),
    );
    const node = view(screen.getByTestName('doc') as DrawnNode);
    await settle(node, 8);
    assert.match(boxOf(node, 'd62').style.fontFamily, /^html webfont/);
    const axes = (id: string, weight: number, stretch: number) =>
      handed.get(`${boxOf(node, id).style.fontFamily} ${weight} ${stretch}`);
    assert.deepStrictEqual(
      [
        axes('d100', 400, 100),
        axes('d75', 400, 75),
        axes('d62', 400, 62),
        axes('d9', 900, 62),
        axes('dx', 400, 62.5),
      ],
      [
        { wght: 400 },
        { wght: 400, wdth: 75 },
        { wght: 400, wdth: 62 },
        { wght: 900, wdth: 62 },
        { wght: 400, wdth: 62.5 },
      ],
      'inside the range a rule declares, the width asked for',
    );
    assert.deepStrictEqual(
      [axes('d50', 400, 50), axes('d150', 400, 150)],
      [
        { wght: 400, wdth: 62 },
        { wght: 400, wdth: 125 },
      ],
      'outside it, its nearest end',
    );
    assert.deepStrictEqual(
      [axes('a50', 400, 50), axes('a300', 400, 300)],
      [
        { wght: 400, wdth: 50 },
        { wght: 400, wdth: 200 },
      ],
      'and under `auto`, the nearest the file has',
    );
    const width = (id: string) =>
      node.elementRect(boxOf(node, id).el as never)!.width;
    const near = (id: string, units: number) => {
      const want = (40 * units) / 1000;
      assert.ok(
        Math.abs(width(id) - want) < 0.1,
        `#${id} is ${width(id)} wide, where it is drawn ${want}`,
      );
    };
    near('d100', spreadX(100));
    near('d75', spreadX(75));
    near('d62', spreadX(62));
    near('d50', spreadX(62));
    near('d150', spreadX(125));
    near('d9', spreadX(62, 900));
    near('dx', spreadX(62.5));
    near('a50', spreadX(50));
    near('a300', spreadX(200));
    // a `ch` is the advance of the "0" in the face at its width
    assert.ok(
      Math.abs(width('ch') - (10 * 40 * spreadX(62)) / 1000) < 1,
      `10ch at 62% is ${width('ch')}`,
    );
    assert.ok(
      Math.abs(width('ch100') - (10 * 40 * spreadX(100)) / 1000) < 1,
      `10ch at 100% is ${width('ch100')}`,
    );
  },
);

withFonts(
  'a family of faces of several widths is matched by the width first',
  async () => {
    // CSS Fonts 4 (5.2): the width first, then the slant, then the weight.
    // `Wide` is KaTeX's regular declared at the normal width and its bold
    // declared condensed: text at 80% is set in the condensed face, whose
    // weight is not the text's, and so is text at 50%, narrower than any
    // face — at or under normal, the narrower widths are tried and then
    // the wider — while text at 110% is set in the normal face, the wider
    // having none. The font manager picks among one name's faces by weight
    // and slant alone, so the widths are two names.
    const asked: string[] = [];
    const { node } = await mount(
      '<style>' +
        '@font-face { font-family: Wide; src: url(r.woff2) }' +
        '@font-face { font-family: Wide; font-stretch: condensed;' +
        '  src: url(b.woff2) }' +
        '@font-face { font-family: Plain; src: url(r.woff2) }' +
        '@font-face { font-family: Heavy; src: url(b.woff2) }' +
        'p { font-family: Wide, monospace; margin: 0; font-size: 40px }' +
        '</style>' +
        '<p><span id="n">mm</span> <span id="c" style="font-stretch: 80%">' +
        'mm</span> <span id="u" style="font-stretch: 50%">mm</span>' +
        ' <span id="e" style="font-stretch: 110%">mm</span></p>' +
        '<p style="font-family: Plain"><span id="r">mm</span></p>' +
        '<p style="font-family: Heavy"><span id="b">mm</span></p>',
      fontHost(asked),
      {},
      true,
    );
    await settle(node);
    const width = (id: string) =>
      node.elementRect(boxOf(node, id).el as never)!.width;
    // where a span ends less where it starts, which can be a bit off
    const same = (id: string, face: string, message: string) =>
      assert.ok(Math.abs(width(id) - width(face)) < 0.01, message);
    assert.ok(width('b') > width('r') + 1, 'the bold is the wider face');
    same('n', 'r', 'normal is the normal face');
    same('c', 'b', '80% is the condensed face');
    same('u', 'b', 'and so is 50%');
    same('e', 'r', '110% is the normal face');
  },
);

withFonts(
  'a family of faces declared for ranges of weight is matched by the ranges',
  async () => {
    // CSS Fonts 4 (5.2), WPT's at-font-face-font-matching: text at 430 is
    // in the range of the first face. The font manager has one weight a
    // face, 420 and 450 here, and went up from 430 to the second.
    const { node } = await mount(
      '<style>' +
        '@font-face { font-family: F; font-weight: 420 440; src: url(r.woff2) }' +
        '@font-face { font-family: F; font-weight: 450 460; src: url(b.woff2) }' +
        '@font-face { font-family: Plain; src: url(r.woff2) }' +
        '@font-face { font-family: Heavy; src: url(b.woff2) }' +
        'p { font-family: F, monospace; margin: 0; font-size: 40px }' +
        '</style>' +
        '<p><span id="in" style="font-weight: 430">mm</span> ' +
        '<span id="over" style="font-weight: 455">mm</span> ' +
        '<span id="under" style="font-weight: 300">mm</span> ' +
        '<span id="between" style="font-weight: 445">mm</span></p>' +
        '<p style="font-family: Plain"><span id="r">mm</span></p>' +
        '<p style="font-family: Heavy"><span id="b">mm</span></p>',
      fontHost([]),
      {},
      true,
    );
    await settle(node);
    const width = (id: string) =>
      node.elementRect(boxOf(node, id).el as never)!.width;
    const same = (id: string, face: string) =>
      assert.ok(Math.abs(width(id) - width(face)) < 0.01, `#${id}`);
    assert.ok(width('b') > width('r') + 1, 'the bold is the wider face');
    same('in', 'r');
    same('over', 'b');
    same('under', 'r');
    same('between', 'b');
  },
);

withFonts(
  'an italic under font-synthesis-style: oblique-only is set in the upright face, not the oblique one',
  async () => {
    // WPT's font-synthesis-style-oblique-only: a family of an upright face
    // and an oblique one, and no italic. An italic falls back to the oblique
    // face, unless `oblique-only` says not to, when it is set upright. Both
    // faces are slanted to the font manager, which picks among one name's
    // faces by weight and slant alone, so the oblique face has a name of its
    // own. Each face has every letter here: this is the face matched, not a
    // fallback to another for a letter it lacks.
    const asked: string[] = [];
    const { node } = await mount(
      '<style>' +
        '@font-face { font-family: Sl; src: url(r.woff2) }' +
        '@font-face { font-family: Sl; font-style: oblique; src: url(b.woff2) }' +
        '@font-face { font-family: Plain; src: url(r.woff2) }' +
        '@font-face { font-family: Heavy; src: url(b.woff2) }' +
        'p { font-family: Sl, monospace; margin: 0; font-size: 40px }' +
        '</style>' +
        '<p><span id="n">mm</span> <span id="o" style="font-style: oblique">' +
        'mm</span> <span id="i" style="font-style: italic">mm</span>' +
        ' <span id="x" style="font-style: italic;' +
        ' font-synthesis-style: oblique-only">mm</span></p>' +
        '<p style="font-family: Plain"><span id="r">mm</span></p>' +
        '<p style="font-family: Heavy"><span id="b">mm</span></p>',
      fontHost(asked),
      {},
      true,
    );
    await settle(node);
    const width = (id: string) =>
      node.elementRect(boxOf(node, id).el as never)!.width;
    const same = (id: string, face: string, message: string) =>
      assert.ok(
        Math.abs(width(id) - width(face)) < 0.01,
        `${message}: ${width(id)} against ${width(face)}`,
      );
    assert.ok(width('b') > width('r') + 1, 'the two faces are told apart');
    same('n', 'r', 'upright is the upright face');
    same('o', 'b', 'oblique is the oblique face');
    same('i', 'b', 'italic falls back to the oblique face');
    same('x', 'r', 'oblique-only keeps an italic off it');
  },
);

withFonts(
  'documents that declare a family alike share it; one that differs does not',
  async () => {
    const first: string[] = [];
    const second: string[] = [];
    const third: string[] = [];
    const doc = (name: string) =>
      `<style>@font-face { font-family: Doc; src: url(${name}) }` +
      `p { font-family: Doc }</style><p id="p">x</p>`;
    await renderX11(
      h(
        'box',
        { style: { width: 400, flexDirection: 'column' } },
        h(Html, {
          source: doc('r.woff2'),
          partial: false,
          onResource: fontHost(first),
          'data-testname': 'one',
        }),
        h(Html, {
          source: doc('r.woff2'),
          partial: false,
          onResource: fontHost(second),
          'data-testname': 'two',
        }),
        h(Html, {
          source: doc('b.woff2'),
          partial: false,
          onResource: fontHost(third),
          'data-testname': 'three',
        }),
      ),
      { width: 440, height: 300, fonts: FONTS! },
    );
    const one = view(screen.getByTestName('one') as DrawnNode);
    const two = view(screen.getByTestName('two') as DrawnNode);
    const three = view(screen.getByTestName('three') as DrawnNode);
    await settle(one);
    await settle(two);
    await settle(three);
    assert.deepStrictEqual(first, ['font r.woff2']);
    assert.deepStrictEqual(second, [], 'the second found it registered');
    assert.deepStrictEqual(third, ['font b.woff2']);
    const family = (n: HtmlViewNode) => boxOf(n, 'p').style.fontFamily;
    assert.strictEqual(family(one), family(two));
    assert.notStrictEqual(
      family(one),
      family(three),
      'another file, another name',
    );
  },
);

withFonts(
  "a document's family does not leak into the window around it",
  async () => {
    const { result, node } = await mount(
      `<style>${FACES} p { font-family: Doc }</style><p id="p">x</p>`,
      fontHost([]),
      {},
      true,
    );
    await settle(node);
    const app = result.app as never;
    assert.notStrictEqual(familyOf(app, { fontFamily: 'Doc' }), 'KaTeX_Main');
    assert.strictEqual(familyOf(app, boxOf(node, 'p').style), 'KaTeX_Main');
  },
);

/** A face's metrics at a size, as the font manager answers for a family
 *  list at a weight, its line in whole pixels as a document measures it. */
function metricsOf(
  app: unknown,
  family: string,
  size: number,
  weight = 400,
): { xHeight: number; lineHeight: number } {
  const fonts = (
    app as {
      fonts: {
        match(
          f: string,
          o: object,
        ): {
          metrics(
            size: number,
            whole: boolean,
          ): { xHeight: number; lineHeight: number };
        };
      };
    }
  ).fonts;
  return fonts
    .match(family, { size, weight, style: 'normal' })
    .metrics(size, true);
}

/** A length a computed style holds, in pixels. */
const px = (box: LaidBox, prop: 'width' | 'height'): number =>
  (box.style as unknown as Record<string, number>)[prop];

withFonts(
  'an ex and an lh are measured in the face the element is set in',
  async () => {
    // A family's faces can be different fonts: a page's bold is often
    // another file. The units were measured in the family's regular face
    // whatever the weight, and before an inline weight that came after the
    // rule holding them had been applied at all.
    const { result, node } = await mount(
      `<style>${FACES} div { font-family: Doc; font-size: 100px;` +
        ' width: 10ex; height: 2lh }</style>' +
        '<div id="r"></div><div id="b" style="font-weight: 700"></div>',
      fontHost([]),
      {},
      true,
    );
    await settle(node);
    const r = boxOf(node, 'r');
    const b = boxOf(node, 'b');
    const regular = metricsOf(result.app, r.style.fontFamily, 100, 400);
    const bold = metricsOf(result.app, b.style.fontFamily, 100, 700);
    assert.notStrictEqual(regular.xHeight, bold.xHeight, 'two faces');
    assert.ok(Math.abs(px(r, 'width') - 10 * regular.xHeight) < 0.01);
    assert.ok(
      Math.abs(px(b, 'width') - 10 * bold.xHeight) < 0.01,
      `the bold face's ex: ${px(b, 'width')} for ${10 * bold.xHeight}`,
    );
    assert.ok(
      Math.abs(px(b, 'height') - 2 * bold.lineHeight) < 0.01,
      `and its line height: ${px(b, 'height')} for ${2 * bold.lineHeight}`,
    );
  },
);

withFonts(
  "an ex in a rule is the element's font, whatever the rule sets",
  async () => {
    // The cascade applies every declaration in order, the rule's own
    // `font-family` just ahead of its `width`, and the width was read in
    // the rule's family under an inline family that outranks it.
    const { result, node } = await mount(
      `<style>${FACES} div { font-family: Doc; font-size: 100px;` +
        ' width: 10ex; height: 4px }</style>' +
        '<div id="d"></div><div id="s" style="font-family: sans-serif"></div>',
      fontHost([]),
      {},
      true,
    );
    await settle(node);
    const d = boxOf(node, 'd');
    const s = boxOf(node, 's');
    assert.strictEqual(s.style.fontFamily, 'sans-serif');
    const doc = metricsOf(result.app, d.style.fontFamily, 100).xHeight;
    const sans = metricsOf(result.app, 'sans-serif', 100).xHeight;
    assert.notStrictEqual(doc, sans, 'two fonts');
    assert.ok(Math.abs(px(d, 'width') - 10 * doc) < 0.01);
    assert.ok(
      Math.abs(px(s, 'width') - 10 * sans) < 0.01,
      `sans-serif's ex: ${px(s, 'width')} for ${10 * sans}`,
    );
  },
);
