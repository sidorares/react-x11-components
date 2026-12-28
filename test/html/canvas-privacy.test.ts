// What a script may read of a document by drawing it into a canvas (HTML in
// canvas): one page with every row of the design's table in it, drawn with
// the reader's secrets one way and another, whose pictures are the same to
// the byte. docs/prd-html-in-canvas.md, "Privacy"
import { afterEach, test } from 'node:test';
import assert from 'node:assert';
import React from 'react';
import type { Element } from 'domhandler';
import { PNG } from 'pngjs';
import { ThemeProvider } from 'react-x11';
import { Image } from 'react-x11/ntk';
import { act, cleanup, renderX11, waitFor } from 'react-x11/test';
import { Html, useHtmlHandle } from '../../src/index.js';
import type { HtmlHandle } from '../../src/index.js';
import type { ResourceRequest, ResourceResult } from '../../src/html/index.js';
import { TAINTED_CANVAS } from '../../src/html/canvas-content.js';
import type { CanvasPicture } from '../../src/html/canvas-content.js';
import { HtmlViewNode } from '../../src/html/index.js';
import { SB_ORIGIN } from '../../src/html/scripts/sandbox.js';
import { MEDIA_CUES } from '../../src/html/dom.js';
import type { ShownCue } from '../../src/html/dom.js';
import type { StreamShown } from '../../src/html/media-devices.js';
import { FONTS, findById } from './harness.js';

const h = React.createElement;
afterEach(cleanup);

type Color = [number, number, number, number];

/** What a page is not to find out, one way or another. */
interface Secrets {
  /** What every image of another origin shows. */
  image: Color;
  /** Whether its links are visited. */
  visited: boolean;
  /** What is outside the canvas, by what an id there draws. */
  outside: string;
  /** The desktop's colours. */
  theme: Record<string, string>;
  /** The URL's text directive. */
  text: string;
  /** Whether all of it is selected, which a page can read. */
  selected: boolean;
}

const RED: Color = [255, 0, 0, 255];
const NOTHING: Color = [0, 0, 0, 0];
const SECRETS: Secrets = {
  image: RED,
  visited: true,
  outside: 'rgb(255 0 0)',
  theme: {
    text: '#3b2f4a',
    background: '#fbe7f0',
    surface: '#efe6d8',
    accent: '#b8432f',
    border: '#c9b79c',
    textMuted: '#8a7a66',
    selection: '#7fd0a0',
    focusRing: '#a000a0',
  },
  text: '#:~:text=named%20text',
  selected: false,
};
/** And with each of them taken out: the images hold nothing. */
const TAKEN_OUT: Secrets = {
  image: NOTHING,
  visited: false,
  outside: 'rgb(0 0 255 / 0.5)',
  theme: {},
  text: '',
  selected: false,
};

/** What a page's scripts drew on a canvas. */
const pixels = (color: Color) =>
  new Image({
    width: 12,
    height: 12,
    data: new Uint8Array(Array(144).fill(color).flat()),
  });

function png([r, g, b, a]: Color): Uint8Array {
  const image = new PNG({ width: 12, height: 12 });
  for (let i = 0; i < image.data.length; i += 4) {
    image.data.set([r, g, b, a], i);
  }
  return new Uint8Array(PNG.sync.write(image));
}

/** Each way to an image, by the URL it is at. */
const IMAGES: Record<string, (url: string) => string> = {
  img: (u) => `<img src="${u}" width="12" height="12">`,
  srcset: (u) => `<img srcset="${u} 1x" width="12" height="12">`,
  picture: (u) =>
    `<picture><source srcset="${u}"><img width="12" height="12"></picture>`,
  object: (u) => `<object data="${u}" width="12" height="12"></object>`,
  embed: (u) => `<embed src="${u}" width="12" height="12">`,
  poster: (u) => `<video poster="${u}" width="12" height="12"></video>`,
  button: (u) => `<input type="image" src="${u}" width="12" height="12">`,
  background: (u) => `<b style="background:url(${u})"></b>`,
  'image-set': (u) => `<b style="background:image-set(url(${u}) 1x)"></b>`,
  border: (u) =>
    `<b style="border:4px solid transparent;border-image:url(${u}) 4 fill"></b>`,
  mask: (u) => `<b style="background:#00f;mask:url(${u})"></b>`,
  content: (u) => `<b style="content:url(${u})"></b>`,
  marker: (u) =>
    `<ul style="margin:0;padding-left:20px;list-style:url(${u})"><li>i</li></ul>`,
  before: (u) =>
    `<style>.b::before{content:url(${u})}</style><p class="b">x</p>`,
  'first-letter': (u) =>
    `<style>.fl::first-letter{background:url(${u})}</style><p class="fl">Letter</p>`,
  'first-line': (u) =>
    `<style>.fn::first-line{background:url(${u})}</style><p class="fn">Line</p>`,
  'svg image': (u) =>
    `<svg width="12" height="12"><image href="${u}" width="12" height="12"/></svg>`,
  pattern: (u) =>
    `<svg width="12" height="12"><pattern id="pt" width="12" height="12" patternUnits="userSpaceOnUse"><image href="${u}" width="12" height="12"/></pattern><rect width="12" height="12" fill="url(#pt)"/></svg>`,
  feImage: (u) =>
    `<svg width="0" height="0"><filter id="fi" x="0" y="0" width="1" height="1"><feImage href="${u}"/></filter></svg><b style="background:#0f0;filter:url(#fi)"></b>`,
  'foreignObject img': (u) =>
    `<svg width="12" height="12"><foreignObject width="12" height="12"><img src="${u}" width="12" height="12"></foreignObject></svg>`,
  'foreignObject background': (u) =>
    `<svg width="12" height="12"><foreignObject width="12" height="12"><b style="background:url(${u})"></b></foreignObject></svg>`,
  'nested background': (u) =>
    `<div style="opacity:.5"><div style="filter:invert(1)"><b style="background:url(${u})"></b></div></div>`,
};

/** Each way to a document of drawings, by the element it names of it. */
const DRAWINGS: Record<string, (url: string) => string> = {
  use: (u) => `<svg width="12" height="12"><use href="${u}#shape"/></svg>`,
  fill: (u) =>
    `<svg width="12" height="12"><rect width="12" height="12" fill="url(${u}#paint) #0f0"/></svg>`,
  'clip-path': (u) =>
    `<svg width="12" height="12"><rect width="12" height="12" fill="#00f" clip-path="url(${u}#clip)"/></svg>`,
  'svg mask': (u) =>
    `<svg width="12" height="12"><rect width="12" height="12" fill="#00f" mask="url(${u}#mask)"/></svg>`,
};
const drawing = (color: Color) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12"><defs>` +
  `<linearGradient id="paint"><stop stop-color="${color[3] ? '#f00' : '#00f'}"/></linearGradient>` +
  `<clipPath id="clip"><rect width="${color[3] ? 4 : 9}" height="12"/></clipPath>` +
  `<mask id="mask"><rect width="${color[3] ? 4 : 9}" height="12" fill="#fff"/></mask></defs>` +
  `<rect id="shape" width="12" height="12" fill="${color[3] ? '#f00' : 'none'}"/></svg>`;

/** What a visited link is drawn in, wherever it is drawn. */
const LINK = 'href="https://seen.test/"';
const VISITED: Record<string, string> = {
  link: `<a ${LINK}>link</a>`,
  'in a link': `<a ${LINK}><b style="background:currentColor"></b></a>`,
  'link before': `<a class="lb" ${LINK}>x</a>`,
  'link letter': `<p class="ll"><a ${LINK}>Letter</a></p>`,
  'link decoration': `<a class="ld" ${LINK}>line</a>`,
  'link border': `<a class="lr" ${LINK}>box</a>`,
  'link marker': `<a ${LINK}><ul style="margin:0"><li>i</li></ul></a>`,
  'link svg': `<a ${LINK}><svg width="12" height="12"><rect width="12" height="12" fill="currentColor"/></svg></a>`,
  'link selection': `<a class="ls" ${LINK}>selected</a>`,
  'link highlight': `<a class="lh" ${LINK}>marked</a>`,
  'link foreignObject': `<svg width="40" height="20"><foreignObject width="40" height="20"><a ${LINK}><b style="background:currentColor"></b></a></foreignObject></svg>`,
  'svg link': `<svg width="12" height="12"><a ${LINK}><rect width="12" height="12" fill="currentColor"/></a></svg>`,
};

/** What the desktop's colours reach. */
const COLOURS: Record<string, string> = {
  text: 'plain text',
  'unvisited link': '<a href="https://page.test/new">a link</a>',
  quote: '<blockquote>quote</blockquote>',
  rule: '<hr>',
  group: '<fieldset><legend>l</legend>f</fieldset>',
  'push button': '<button>push</button>',
  'audio controls': '<audio controls></audio>',
  'a drawn select':
    '<style>.bs,.bs::picker(select){appearance:base-select}</style><select class="bs"><option>one</select>',
  'an input button':
    '<input type="button" value="go" style="border:1px solid ButtonBorder">',
  disclosure: '<details open><summary>s</summary>d</details>',
  mark: '<mark>m</mark>',
  bars: '<div style="width:40px;height:30px;overflow:scroll"><p style="height:90px;width:90px">s</p></div>',
  ring: '<b style="outline:auto;margin:6px"></b>',
  'ring colour':
    '<b style="outline:3px solid -webkit-focus-ring-color;margin:6px"></b>',
  ...Object.fromEntries(
    [
      'Canvas',
      'CanvasText',
      'LinkText',
      'ButtonFace',
      'ButtonText',
      'ButtonBorder',
      'Field',
      'FieldText',
      'Highlight',
      'HighlightText',
      'GrayText',
      'AccentColor',
      'AccentColorText',
      'Window',
      'Menu',
    ].map((name) => [name, `<b style="background:${name}"></b>`]),
  ),
  gradient: '<b style="background:linear-gradient(Canvas,ButtonFace)"></b>',
  shadow: '<b style="box-shadow:3px 3px 0 AccentColor"></b>',
  mixed: '<b style="background:color-mix(in srgb,Highlight,#0f0)"></b>',
  'svg paint':
    '<svg width="12" height="12"><rect width="12" height="12" fill="AccentColor"/></svg>',
  'svg ink':
    '<svg width="12" height="12"><rect width="12" height="12" fill="currentColor"/></svg>',
  foreignObject:
    '<svg width="12" height="12"><foreignObject width="12" height="12"><b style="background:AccentColor"></b></foreignObject></svg>',
  'foreignObject ink':
    '<svg width="12" height="12"><foreignObject width="12" height="12"><b style="background:CanvasText"></b></foreignObject></svg>',
  'an svg image':
    '<img src="https://page.test/own.svg" width="12" height="12">',
  'an svg background':
    '<b style="background:url(https://page.test/own.svg)"></b>',
  inherited: '<b style="background:inherit"></b>',
  'inherited colour': '<b style="background:currentColor"></b>',
  registered: '<b style="background:var(--registered)"></b>',
  custom: '<b style="background:var(--custom)"></b>',
  initial: '<b style="color:initial;background:currentColor"></b>',
  before: '<p class="sb">x</p>',
};

/** And the rest of the table. */
const REST: Record<string, string> = {
  selected: 'selected text',
  'selected image':
    '<img src="https://page.test/own.png" width="12" height="12">',
  'text a link named': '<p>some named text here</p>',
  'a gradient outside, in a link':
    '<svg width="12" height="12"><rect width="12" height="12" fill="url(#outside)"/></svg>',
  'a gradient outside, in a colour':
    '<svg width="12" height="12"><rect width="12" height="12" fill="url(#coloured)"/></svg>',
  'a symbol outside': '<svg width="12" height="12"><use href="#symbol"/></svg>',
  'a filter outside': '<b style="background:#0f0;filter:url(#flood)"></b>',
  'a mask outside': '<b style="background:#0f0;mask:url(#cover)"></b>',
  'a frame of another origin':
    '<iframe src="https://other.test/frame" width="12" height="12"></iframe>',
  'a frame in the page':
    '<iframe srcdoc="<body style=background:red>" width="12" height="12"></iframe>',
  'a tainted canvas': '<canvas id="nested" width="12" height="12"></canvas>',
  'a caption': '<video id="told" width="60" height="40"></video>',
  'a playing video':
    '<video id="playing" style="filter:sepia(1)" poster="https://page.test/own.png" width="12" height="12"></video>',
  'a field': '<input value="typed">',
  'a video of another origin':
    '<video src="https://other.test/film" controls width="12" height="12"></video>',
};

interface Shown {
  /** Whether each cell is in the window as well, painted before any picture
   *  of it is taken: what a paint keeps is shared with it. */
  warm?: boolean;
  /** The other origin, named by a `<base>` of the page's. */
  base?: string;
  sandbox?: number;
  /** Whether the document has no address at all. */
  nowhere?: boolean;
  /** Whether no image says where its response came from. */
  unsaid?: boolean;
  /** A box the application draws over the page. */
  over?: boolean;
}

function page(origin: string, { warm, base }: Shown = {}): string {
  const cells: [string, string][] = [
    ...Object.entries(IMAGES).map(([name, way], i): [string, string] => [
      `image: ${name}`,
      way(`${origin}/${i}.png`),
    ]),
    ...Object.entries(DRAWINGS).map(([name, way], i): [string, string] => [
      `drawing: ${name}`,
      way(`${origin}/${i}.svg`),
    ]),
    ...Object.entries(VISITED).map(([n, c]): [string, string] => [
      `visited: ${n}`,
      c,
    ]),
    ...Object.entries(COLOURS).map(([n, c]): [string, string] => [
      `colour: ${n}`,
      c,
    ]),
    ...Object.entries(REST),
  ];
  return (
    `<!doctype html>${base ? `<base href="${base}">` : ''}<style>` +
    '@property --registered{syntax:"<color>";inherits:true;initial-value:#0f0}' +
    ':root{--registered:Highlight;--custom:ButtonFace}' +
    'body{margin:0;background:ButtonFace}canvas{background:inherit;width:300px}b{display:block;width:12px;height:12px}p{margin:0}' +
    '[drawable]{width:100px;background-color:#fff}[data-of="colour: inherited"]{background:inherit}' +
    ':link{color:#00f}:visited{color:#f00}.lb::before{content:"v"}.ld{text-decoration:underline double}.lr{border:3px solid}' +
    '.ll a::first-letter{color:currentColor}.sb::before{content:"";display:block;width:9px;height:9px;background:CanvasText}' +
    '[data-of="colour: unvisited link"] a{color:revert}' +
    '.ls:visited::selection{background:#f00;color:#ff0}.ls::selection{background:#0ff}' +
    '.lh::highlight(h){background:#0ff}.lh:visited::highlight(h){background:#f00;color:#ff0}' +
    '</style>' +
    `<a ${LINK}><svg width="0" height="0"><linearGradient id="outside"><stop stop-color="currentColor"/></linearGradient></svg></a>` +
    // in a colour the canvas's content may not find
    '<svg width="0" height="0"><linearGradient id="coloured"><stop stop-color="OUTSIDE"/></linearGradient>' +
    '<symbol id="symbol"><rect width="12" height="12" fill="AccentColor"/><a href="https://seen.test/"><rect width="6" height="6" fill="currentColor"/></a><rect y="6" width="6" height="6" fill="url(#coloured)"/></symbol>' +
    '<filter id="flood"><feFlood flood-color="OUTSIDE"/></filter>' +
    '<mask id="cover"><rect width="12" height="12" fill="OUTSIDE"/></mask></svg>' +
    '<canvas id="c" width="300" height="300" content="drawable">' +
    cells
      .map(([name, cell]) => `<div drawable data-of="${name}">${cell}</div>`)
      .join('') +
    '</canvas>' +
    (warm
      ? `<section style="display:flex;flex-wrap:wrap">${cells.map(([, cell]) => `<div style="width:60px;height:40px;overflow:hidden">${cell}</div>`).join('')}</section>`
      : '')
  );
}

interface Pictures {
  snapshotCanvases(): void;
  canvasPictures(): { reading: boolean; moved: boolean } | null;
  takeCanvasPictures(): [Element, CanvasPicture | null][];
}

/** The picture of each row of the page, by its name. */
async function pictures(
  secrets: Secrets,
  origin = 'https://other.test',
  shownAs: Shown = {},
): Promise<Map<string, CanvasPicture>> {
  let handle!: HtmlHandle;
  const onResource = (r: ResourceRequest): ResourceResult | null => {
    const color = r.url.startsWith('https://page.test/own')
      ? RED
      : secrets.image;
    if (r.url === 'https://page.test/own.svg') {
      return {
        kind: 'image',
        url: r.url,
        bytes: new TextEncoder().encode(
          '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12"><rect width="6" height="12" fill="AccentColor"/><rect x="6" width="6" height="12" fill="ButtonFace"/></svg>',
        ),
      } as ResourceResult;
    }
    return r.url.endsWith('.svg')
      ? ({
          kind: 'image',
          url: r.url,
          bytes: new TextEncoder().encode(drawing(color)),
        } as ResourceResult)
      : r.kind === 'image'
        ? ({ kind: 'image', url: r.url, bytes: png(color) } as ResourceResult)
        : null;
  };
  const source = page(origin, shownAs).replaceAll('OUTSIDE', secrets.outside);
  const nestedPicture = pixels(secrets.image);
  function App() {
    const own = useHtmlHandle();
    handle = own;
    return h(
      'box',
      {
        style: {
          width: 400,
          height: shownAs.warm ? 1600 : 300,
          flexDirection: 'column',
        },
      },
      h(Html, {
        source,
        partial: false,
        scripting: true,
        ...(!shownAs.nowhere && {
          baseUrl: `https://page.test/${secrets.text}`,
        }),
        onResource,
        visitedLinks: () => secrets.visited,
        canvasImage: (el: Element) =>
          el.attribs.id === 'nested' ? nestedPicture : null,
        _canvasContent: true,
        ...(shownAs.sandbox !== undefined && { _sandbox: shownAs.sandbox }),
        ref: own.ref,
      } as never),
      shownAs.over &&
        h('box', {
          style: {
            position: 'absolute',
            left: 0,
            top: 0,
            width: 400,
            height: 300,
            backgroundColor: '#f00',
          },
        }),
    );
  }
  const shown = await renderX11(
    h(
      ThemeProvider,
      { colorScheme: 'light', value: secrets.theme } as never,
      h(App),
    ),
    { fonts: FONTS!, width: 420, height: shownAs.warm ? 1640 : 340 },
  );
  await act();
  const doc = handle as unknown as HtmlHandle & Pictures;
  // drawn on with what its page may not read, but where it is all the page's
  const nested = findById(doc.document, 'nested') as Element;
  if (
    origin !== 'https://page.test' ||
    shownAs.unsaid ||
    shownAs.sandbox !== undefined
  )
    Object.assign(nested, { [TAINTED_CANVAS]: true });
  // a track's text, and a frame of what is playing, neither of which says
  // whose it is
  Object.assign(findById(doc.document, 'told') as Element, {
    [MEDIA_CUES]: [cue(secrets.image === RED ? 'secret' : 'x')],
  });
  htmlView(shown).showStream(
    findById(doc.document, 'playing') as Element,
    playing(secrets.image === RED ? 200 : 20),
  );
  const lit = (
    [...walk(doc.document!)].find(
      (n) => (n as Element).attribs?.class === 'lh',
    ) as Element
  ).children[0];
  await act(() =>
    htmlView(shown).setHighlights([
      { name: 'h', priority: 0, ranges: [{ sc: lit, so: 0, ec: lit, eo: 6 }] },
    ]),
  );
  // what a paint keeps, it keeps from the second on
  for (let i = 0; i < (shownAs.warm ? 3 : 1); i += 1) {
    await act(() => (doc as unknown as { refresh(): void }).refresh());
  }
  if (shownAs.unsaid) {
    const store = (
      htmlView(shown) as unknown as {
        _resources: { _entries: Map<string, { response?: unknown }> };
      }
    )._resources;
    for (const entry of store._entries.values()) entry.response = undefined;
    await act(() => (doc as unknown as { refresh(): void }).refresh());
  }
  if (secrets.selected) {
    await act(() =>
      view(
        (shown as unknown as { windowNode: unknown }).windowNode,
      ).selectAll(),
    );
  }
  const out = new Map<string, CanvasPicture>();
  // each look paints what moved since the last, and a picture of it is a
  // round trip away: they are all in once a look finds nothing to wait for
  let still = 0;
  await waitFor(
    async () => {
      await act(() => doc.snapshotCanvases());
      let came = false;
      for (const [el, picture] of doc.takeCanvasPictures()) {
        came = true;
        if (picture) out.set(el.attribs['data-of'], picture);
        else out.delete(el.attribs['data-of']);
      }
      const now = doc.canvasPictures();
      still = came || !now || now.reading || now.moved ? 0 : still + 1;
      assert.ok(still > 3, 'the pictures are still coming');
    },
    { timeout: 20000 },
  );
  cleanup();
  return out;
}

const cue = (text: string): ShownCue => ({
  id: 1,
  nodes: [{ t: text }],
  vertical: '',
  snap: true,
  line: null,
  lineAlign: 'start',
  position: null,
  positionAlign: 'auto',
  size: 100,
  align: 'center',
  autoLine: 0,
});

const playing = (grey: number) =>
  ({
    audio: null,
    video: {
      kind: 'video',
      id: 1,
      enabled: true,
      present: () => null,
      settings: () => ({}),
      read(heard: (frame: unknown) => void) {
        heard({
          format: 'i420',
          width: 4,
          height: 4,
          planes: [16, 4, 4].map((n, i) =>
            new Uint8Array(n).fill(i ? 128 : grey),
          ),
          strides: [4, 2, 2],
          colorSpace: 'bt601',
          timestamp: 0,
        });
        return () => {};
      },
    },
  }) as unknown as StreamShown;

function* walk(node: { children?: unknown[] }): Generator<unknown> {
  yield node;
  for (const child of node.children ?? []) yield* walk(child as never);
}

/** The document's own node. */
function htmlView(root: unknown): HtmlViewNode {
  const stack = [(root as { windowNode: unknown }).windowNode];
  for (let at = stack.pop(); at; at = stack.pop()) {
    if (at instanceof HtmlViewNode) return at;
    stack.push(...((at as { children?: unknown[] }).children ?? []));
  }
  throw new Error('no document');
}

/** The node that holds the document's selection. */
function view(root: unknown): { selectAll(): void } {
  const at = root as {
    props?: { selectable?: boolean };
    children?: unknown[];
  };
  if (at.props?.selectable) return at as never;
  for (const child of at.children ?? []) {
    const found = view(child);
    if (found) return found;
  }
  return null as never;
}

const difference = (a: CanvasPicture, b: CanvasPicture): string | null => {
  if (a.width !== b.width || a.height !== b.height) {
    return `${a.width}x${a.height} and ${b.width}x${b.height}`;
  }
  for (let i = 0; i < a.data.length; i += 4) {
    const x = [...a.data.subarray(i, i + 4)].join();
    const y = [...b.data.subarray(i, i + 4)].join();
    if (x !== y) {
      const at = i / 4;
      return `${x} and ${y} at ${at % a.pixelWidth},${Math.floor(at / a.pixelWidth)}`;
    }
  }
  return null;
};

test(
  'a picture of an element holds nothing its page could not read: it is the same with every secret in the page as with each taken out',
  { skip: !FONTS },
  async () => {
    // a selection lies over what is under its text, so it is looked at with
    // one and without
    const drawn: Map<string, CanvasPicture>[] = [];
    for (const selected of [false, true]) {
      const secret = await pictures({ ...SECRETS, selected });
      const without = await pictures({ ...TAKEN_OUT, selected });
      assert.ok(secret.size > 60, `${secret.size} rows`);
      assert.deepStrictEqual(
        [...secret.keys()].sort(),
        [...without.keys()].sort(),
      );
      const leaks = [...secret]
        .map(([name, picture]) => [
          name,
          difference(picture, without.get(name)!),
        ])
        .filter(([, how]) => how !== null);
      assert.deepStrictEqual(leaks, [], selected ? 'selected' : '');
      drawn.push(secret);
    }
    const [plain, lit] = drawn;
    // the selection is in the picture, since a page can read it
    for (const name of ['selected', 'selected image']) {
      assert.ok(difference(plain.get(name)!, lit.get(name)!), name);
    }
    // and each way to an image and a drawing does draw the page's own
    const own = await pictures(SECRETS, 'https://page.test');
    const blind = [...own]
      .filter(([name]) => /^(?:image|drawing): |^a tainted/.test(name))
      .filter(([name, picture]) => !difference(picture, plain.get(name)!))
      .map(([name]) => name);
    assert.deepStrictEqual(blind, []);
  },
);

/** The cells whose pictures differ with the secrets and without them. */
async function leaks(
  shownAs: Shown,
  origin?: string,
): Promise<[string, string | null][]> {
  const secret = await pictures(SECRETS, origin, shownAs);
  const without = await pictures(TAKEN_OUT, origin, shownAs);
  assert.ok(secret.size > 60, `${secret.size} rows`);
  return [...secret]
    .map(([name, picture]): [string, string | null] => [
      name,
      difference(picture, without.get(name)!),
    ])
    .filter(([, how]) => how !== null);
}

test(
  'nor where each secret is painted in the window first, at the same size, whose rasters a picture shares',
  { skip: !FONTS },
  async () => {
    assert.deepStrictEqual(await leaks({ warm: true }), []);
  },
);

test(
  'nor where a <base> names the other origin, or the page is in a sandbox, to which its own address is another origin',
  { skip: !FONTS },
  async () => {
    assert.deepStrictEqual(await leaks({ base: 'https://other.test/' }), []);
    const sandboxed = await leaks({ sandbox: SB_ORIGIN }, 'https://page.test');
    assert.deepStrictEqual(sandboxed, []);
  },
);

test(
  'a document with no address draws the images at relative addresses, its own, and none at an absolute one',
  { skip: !FONTS },
  async () => {
    assert.deepStrictEqual(await leaks({ nowhere: true }), []);
    const theirs = await pictures(SECRETS, undefined, { nowhere: true });
    const own = await pictures(SECRETS, '.', { nowhere: true });
    const blind = [...own]
      .filter(([name]) => /^(?:image|drawing): /.test(name))
      .filter(([name, picture]) => !difference(picture, theirs.get(name)!))
      .map(([name]) => name);
    assert.deepStrictEqual(blind, []);
  },
);

test(
  "an image that nothing says the origin of is in no picture, though its address is the page's own",
  { skip: !FONTS },
  async () => {
    assert.deepStrictEqual(
      await leaks({ unsaid: true }, 'https://page.test'),
      [],
    );
  },
);

test(
  'what the application draws over a page is in no picture of it',
  { skip: !FONTS },
  async () => {
    const plain = await pictures(SECRETS);
    const under = await pictures(SECRETS, undefined, { over: true });
    const changed = [...under].filter(([name, p]) =>
      difference(p, plain.get(name)!),
    );
    assert.deepStrictEqual(
      changed.map(([name]) => name),
      [],
    );
  },
);

test(
  'an image of another origin holds up no picture and moves none as it comes, and one of the page does',
  { skip: !FONTS },
  async () => {
    for (const [origin, own] of [
      ['https://other.test', false],
      ['https://page.test', true],
    ] as const) {
      let give!: (result: ResourceResult) => void;
      let handle!: HtmlHandle;
      const App = () => {
        const mine = useHtmlHandle();
        handle = mine;
        return h(
          'box',
          { style: { width: 200, flexDirection: 'column' } },
          h(Html, {
            source:
              '<!doctype html><style>b{display:block;width:12px;height:12px}</style>' +
              '<canvas width="40" height="40" content="drawable"><svg drawable width="12" height="12">' +
              `<rect width="12" height="12" fill="#00f" style="mask-image:url(${origin}/m.png)"/></svg></canvas>`,
            partial: false,
            scripting: true,
            baseUrl: 'https://page.test/',
            onResource: () =>
              new Promise<ResourceResult>((ok) => {
                give = ok;
              }),
            _canvasContent: true,
            ref: mine.ref,
          } as never),
        );
      };
      await renderX11(h(App), { fonts: FONTS! });
      const doc = handle as unknown as Pictures;
      const settled = async (wanted: boolean) => {
        let still = 0;
        await waitFor(
          async () => {
            await act(() => doc.snapshotCanvases());
            doc.takeCanvasPictures();
            const now = doc.canvasPictures()!;
            still = now.reading === wanted && !now.moved ? still + 1 : 0;
            assert.ok(still > 3, `${origin}: ${JSON.stringify(now)}`);
          },
          { timeout: 5000 },
        );
      };
      // the picture waits for the page's own image, and for no other
      await settled(own);
      await act(() =>
        give({
          kind: 'image',
          url: `${origin}/m.png`,
          bytes: png(RED),
        } as ResourceResult),
      );
      if (own) await waitFor(() => assert.ok(doc.canvasPictures()!.moved));
      else {
        for (let i = 0; i < 5; i += 1) {
          await act();
          const { moved, reading } = doc.canvasPictures()!;
          assert.deepStrictEqual(
            { moved, reading },
            { moved: false, reading: false },
          );
        }
      }
      cleanup();
    }
  },
);
