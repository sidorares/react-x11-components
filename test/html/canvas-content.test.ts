// A drawable canvas's content (HTML in canvas): laid out in the canvas, and
// shown nowhere until a script draws it. docs/prd-html-in-canvas.md
import { afterEach, test } from 'node:test';
import assert from 'node:assert';
import React from 'react';
import { PNG } from 'pngjs';
import type { Element } from 'domhandler';
import { act, cleanup, renderX11, waitFor } from 'react-x11/test';
import type { ResourceRequest, ResourceResult } from '../../src/html/index.js';
import { Html, useHtmlHandle } from '../../src/index.js';
import type { HtmlHandle } from '../../src/index.js';
import { FONTS, findById } from './harness.js';

const h = React.createElement;
afterEach(cleanup);

async function shown(source: string, scripting = true): Promise<HtmlHandle> {
  let handle!: HtmlHandle;
  function App() {
    const own = useHtmlHandle();
    handle = own;
    return h(
      'box',
      { style: { width: 400, flexDirection: 'column' } },
      h(Html, {
        source,
        partial: false,
        scripting,
        _canvasContent: true,
        ref: own.ref,
      } as never),
    );
  }
  await renderX11(h(App), FONTS ? { fonts: FONTS } : { backend: 'mock' });
  await act();
  return handle;
}

const rect = (doc: HtmlHandle, id: string) =>
  doc.elementRect(findById(doc.document, id) as Element);

const PAGE =
  '<!doctype html><style>body{margin:0}canvas{padding:10px;display:block}' +
  '#a{width:50%;height:50%;position:absolute;left:7px;display:inline;float:right}' +
  '#b{width:30px;height:20px}#deep{position:relative}</style>' +
  '<canvas id="c" width="200" height="100" content="CONTENT">text' +
  '<span id="a" drawable></span><div id="b"><i id="deep" drawable>x</i></div>' +
  '</canvas><p id="after">after</p>';

test('a drawable canvas lays its children out over its content box, each a block in its flow, and takes no room for them', async () => {
  const doc = await shown(PAGE.replace('CONTENT', 'Drawable'));
  const c = rect(doc, 'c')!;
  assert.deepStrictEqual([c.width, c.height], [220, 120]);
  const a = rect(doc, 'a')!;
  // half of the content box, in its corner, whatever it says of its place
  assert.deepStrictEqual(
    [a.x - c.x, a.y - c.y, a.width, a.height],
    [10, 10, 100, 50],
  );
  const b = rect(doc, 'b')!;
  assert.deepStrictEqual([b.x - c.x, b.y - c.y], [10, 60]);
  const style = (id: string) =>
    doc.computedStyle(findById(doc.document, id) as Element)!;
  assert.deepStrictEqual(
    [style('a').position, style('a').display, style('a').isolation],
    ['static', 'block', 'isolate'],
  );
  assert.strictEqual(style('b').isolation, 'auto', 'not drawable');
  assert.deepStrictEqual(
    [style('deep').position, style('deep').isolation],
    ['relative', 'isolate'],
  );
});

test('a canvas of no such content lays out none of it, nor one in a document that runs no scripts', async () => {
  for (const doc of [
    await shown(PAGE.replace('CONTENT', 'fallback')),
    await shown(PAGE.replace('CONTENT', 'drawable'), false),
  ]) {
    assert.strictEqual(rect(doc, 'a'), null);
    assert.strictEqual(rect(doc, 'c')!.height, 120);
  }
});

/** A page that runs its scripts, and what it wrote in `#out` once it
 *  ends in `end`. */
async function ran(
  source: string,
  onResource?: (r: ResourceRequest) => ResourceResult | null,
  props: object = {},
): Promise<{ out: string; doc: HtmlHandle }> {
  let handle!: HtmlHandle;
  function App() {
    const own = useHtmlHandle();
    handle = own;
    return h(
      'box',
      { style: { width: 400, flexDirection: 'column' } },
      h(Html, {
        source,
        partial: false,
        baseUrl: 'https://page.test/',
        scripts: { htmlInCanvas: true },
        onResource,
        ref: own.ref,
        ...props,
      }),
    );
  }
  await renderX11(h(App), { fonts: FONTS!, width: 420, height: 400 });
  const out = () => {
    const el = findById(handle.document, 'out') as Element | null;
    const text = el?.children[0] as { data?: string } | undefined;
    return text?.data ?? '';
  };
  await waitFor(
    () => {
      if (!out().endsWith('end')) throw new Error(`the page said: ${out()}`);
    },
    { timeout: 6000 },
  );
  return { out: out().replace(/ ?end$/, ''), doc: handle };
}

const scripted = FONTS ? test : test.skip;

const PIXEL =
  'var at = function (g, x, y) { return [].slice.call(g.getImageData(x, y, 1, 1).data).join(",") };' +
  'var $ = function (id) { return document.getElementById(id) };' +
  'var say = function (list) { $("out").textContent = list.join(" ") + " end" };' +
  'var thrown = function (f) { try { f(); return "none" } catch (e) { return e.name } };';

scripted(
  'a script draws an element of a canvas once its paint event has come, at its own size, at another, and a part of it',
  async () => {
    const { out } = await ran(
      '<!doctype html><style>body{margin:0}#d{width:20px;height:10px;background:linear-gradient(to right,#f00 50%,#00f 50%)}</style>' +
        '<canvas id="c" width="200" height="100" content="drawable"><div id="d" drawable></div><b id="n">x</b></canvas>' +
        `<p id="out"></p><script>${PIXEL}` +
        'var c = $("c"), g = c.getContext("2d"), r = [];' +
        'r.push(thrown(function () { g.drawElementImage($("d"), 0, 0) }));' +
        'c.onpaint = function (e) { c.onpaint = null;' +
        '  r.push(e.constructor.name, e.isTrusted, e.changedElements.length, e.changedElements[0] === $("d"));' +
        '  var size = c.getElementImageDefaultSize($("d")); r.push(size.width, size.height);' +
        '  g.drawElementImage($("d"), 5, 5);' +
        '  r.push(at(g, 4, 5), at(g, 5, 5), at(g, 24, 14), at(g, 25, 14));' +
        '  g.drawElementImage($("d"), 50, 5, 40, 20);' +
        '  r.push(at(g, 60, 24), at(g, 80, 24), at(g, 90, 24));' +
        '  g.drawElementImage($("d"), 10, 0, 10, 10, 100, 5);' +
        '  r.push(at(g, 100, 5), at(g, 109, 14), at(g, 110, 5));' +
        '  r.push(thrown(function () { g.drawElementImage($("n"), 0, 0) }),' +
        '    thrown(function () { g.drawElementImage($("out"), 0, 0) }),' +
        '    thrown(function () { g.drawElementImage({}, 0, 0) }), thrown(function () { g.drawElementImage($("d"), 0) }));' +
        '  c.content = "fallback"; r.push(thrown(function () { g.drawElementImage($("d"), 0, 0) }));' +
        '  say(r) };' +
        '</script>',
    );
    const [red, blue, none] = ['255,0,0,255', '0,0,255,255', '0,0,0,0'];
    assert.strictEqual(
      out,
      [
        'InvalidStateError',
        'CanvasPaintEvent true 1 true 20 10',
        [none, red, blue, none].join(' '),
        [red, blue, none].join(' '),
        [blue, blue, none].join(' '),
        'InvalidStateError InvalidStateError TypeError TypeError',
        'InvalidStateError',
      ].join(' '),
    );
  },
);

scripted(
  'a paint event comes when what a canvas holds draws otherwise, and when it is asked for, and not else',
  async () => {
    const { out } = await ran(
      '<!doctype html><canvas id="c" content="drawable"><div id="d" drawable style="width:9px;height:9px;background:#f00"></div></canvas>' +
        `<i id="o">x</i><p id="out"></p><script>${PIXEL}` +
        'var c = $("c"), g = c.getContext("2d"), r = [], told = [];' +
        'c.addEventListener("paint", function (e) { g.drawElementImage($("d"), 0, 0); told.push(e.changedElements.length + ":" + at(g, 1, 1)) });' +
        // frames, until the first picture has come and nothing more does
        'var frames = function (n) { return new Promise(function (ok) { var go = function () { n -= 1; if (n < 0) ok(); else requestAnimationFrame(go) }; go() }) };' +
        'var until = async function (n) { while (told.length < n) await frames(1) };' +
        '(async function () {' +
        '  await until(1); await frames(5); r.push(told.join("/")); told = [];' +
        '  $("o").style.color = "#0f0"; await frames(5); r.push(told.length);' +
        '  $("d").style.background = "#00f"; await until(1); await frames(3); r.push(told.join("/")); told = [];' +
        '  c.requestPaint(); c.requestPaint(); await until(1); await frames(3); r.push(told.join("/"));' +
        '  say(r) })();' +
        '</script>',
    );
    assert.strictEqual(out, '1:255,0,0,255 0 1:0,0,255,255 0:0,0,255,255');
  },
);

/** A 10 by 10 PNG of one colour. */
function square(color: [number, number, number]): Uint8Array {
  const png = new PNG({ width: 10, height: 10 });
  for (let i = 0; i < 400; i += 4) {
    png.data.set([...color, 255], i);
  }
  return new Uint8Array(PNG.sync.write(png));
}

scripted(
  'a picture a page can read holds no image of another origin, however it is named, and holds its own',
  async () => {
    // each a 10px box of its own, green under what would be drawn over it:
    // red from another origin, blue from the page's
    const ways: [string, (url: string) => string][] = [
      ['img', (u) => `<img src="${u}">`],
      ['background', (u) => `<b style="background:url(${u})"></b>`],
      [
        'border',
        (u) =>
          `<b style="box-sizing:border-box;border:5px solid transparent;border-image:url(${u}) 5 fill"></b>`,
      ],
      ['content', (u) => `<b style="content:url(${u})"></b>`],
      ['mask', (u) => `<b style="background:#f00;mask:url(${u})"></b>`],
      [
        'svg image',
        (u) =>
          `<svg width="10" height="10"><image href="${u}" width="10" height="10"/></svg>`,
      ],
      ['object', (u) => `<object data="${u}"></object>`],
      ['poster', (u) => `<video poster="${u}" width="10" height="10"></video>`],
      ['image button', (u) => `<input type="image" src="${u}">`],
    ];
    const cells = (origin: string) =>
      ways
        .map(
          ([, way], i) =>
            `<div class="cell">${way(`${origin}/${i}.png`)}</div>`,
        )
        .join('');
    const { out } = await ran(
      '<!doctype html><style>body{margin:0}.cell{width:10px;height:10px;background:#0f0;overflow:hidden}' +
        '.cell>*{display:block;width:10px;height:10px;padding:0}</style>' +
        '<canvas id="c" width="20" height="100" content="drawable">' +
        `<div id="mine" drawable>${cells('https://page.test')}</div>` +
        `<div id="theirs" drawable>${cells('https://other.test')}</div></canvas>` +
        `<p id="out"></p><script>${PIXEL}` +
        'onload = function () { var c = $("c"), g = c.getContext("2d");' +
        '  var draw = function () { g.clearRect(0, 0, 20, 100); g.drawElementImage($("mine"), 0, 0); g.drawElementImage($("theirs"), 10, 0) };' +
        '  var frames = 0; c.onpaint = function () { draw() }; c.requestPaint();' +
        '  var go = function () { frames += 1; if (frames < 30) { requestAnimationFrame(go); return }' +
        `    var r = []; for (var i = 0; i < ${ways.length}; i += 1) r.push(at(g, 5, 10 * i + 5) + "|" + at(g, 15, 10 * i + 5)); say(r) };` +
        '  requestAnimationFrame(go) };' +
        '</script>',
      (r) =>
        r.kind === 'image'
          ? ({
              kind: 'image',
              url: r.url,
              bytes: square(
                r.url.startsWith('https://page.test')
                  ? [0, 0, 255]
                  : [255, 0, 0],
              ),
            } as ResourceResult)
          : null,
    );
    const got = Object.fromEntries(
      out.split(' ').map((said, i) => [ways[i][0], said]),
    );
    for (const [name] of ways) {
      const [mine, theirs] = got[name].split('|');
      if (name !== 'mask') {
        assert.strictEqual(mine, '0,0,255,255', `${name}, the page's own`);
      }
      assert.strictEqual(theirs, '0,255,0,255', `${name}, another origin's`);
    }
  },
);

scripted(
  'a link a script can draw is drawn unvisited, wherever the link is around the canvas',
  async () => {
    const { out } = await ran(
      '<!doctype html><style>:link{color:#0f0}:visited{color:#f00}b{display:block;width:9px;height:9px;background:currentColor}</style>' +
        '<a href="https://seen.test/"><canvas id="c" content="drawable"><b id="a" drawable></b></canvas></a><canvas id="e" content="drawable"><a id="i" drawable href="https://seen.test/"><b></b></a></canvas>' +
        `<p id="out"></p><script>${PIXEL}` +
        'var r = {}; ["c", "e"].forEach(function (id) { var c = $(id), g = c.getContext("2d"), el = c.querySelector("[drawable]");' +
        '  c.onpaint = function () { g.drawElementImage(el, 0, 0); r[id] = at(g, 4, 4); if (r.c && r.e) say([r.c, r.e]) } });' +
        '</script>',
      undefined,
      { visitedLinks: () => true },
    );
    assert.strictEqual(out, '0,255,0,255 0,255,0,255');
  },
);

scripted(
  "a drawing's mask tells a script nothing of the links in it: one outside the canvas is not there, and one inside has them unvisited",
  async () => {
    // white shows what is masked, so a visited link in the mask would show
    const mask = (id: string) =>
      `<mask id="${id}" maskContentUnits="objectBoundingBox"><a href="https://seen.test/"><rect width="1" height="1" fill="currentColor"/></a></mask>`;
    for (const visited of [true, false]) {
      const { out } = await ran(
        '<!doctype html><style>mask a:link{color:#000}mask a:visited{color:#fff}</style>' +
          `<svg width="0" height="0">${mask('outside')}</svg>` +
          `<canvas id="c" content="drawable"><svg id="a" drawable width="40" height="20">${mask('inside')}` +
          '<rect width="20" height="20" fill="#0f0" mask="url(#outside)"/><rect x="20" width="20" height="20" fill="#0f0" mask="url(#inside)"/></svg></canvas>' +
          `<p id="out"></p><script>${PIXEL}` +
          'var g = $("c").getContext("2d");' +
          '$("c").onpaint = function () { g.fillStyle = "#00f"; g.fillRect(0, 0, 40, 20); g.drawElementImage($("a"), 0, 0); say([at(g, 10, 10), at(g, 30, 10)]) };' +
          '</script>',
        undefined,
        { visitedLinks: () => visited },
      );
      assert.strictEqual(
        out,
        '0,255,0,255 0,0,255,255',
        visited ? 'visited' : 'unvisited',
      );
    }
  },
);

scripted(
  'a picture waits for what is drawn late: an image that comes after the page, and a filter run over pixels read back',
  async () => {
    const { out } = await ran(
      '<!doctype html><style>#d{width:20px;height:20px;background:#0f0}#f{width:9px;height:9px;background:#f00;filter:invert(1)}</style>' +
        '<canvas id="c" content="drawable"><div id="d" drawable><div id="f"></div></div></canvas>' +
        `<p id="out"></p><script>${PIXEL}` +
        'var c = $("c"), g = c.getContext("2d"), r = [];' +
        'c.onpaint = function () { g.clearRect(0, 0, 99, 99); g.drawElementImage($("d"), 0, 0);' +
        '  r.push(at(g, 4, 4) + "/" + at(g, 15, 15));' +
        '  if (r.length === 1) $("d").style.background = "url(https://page.test/late.png)";' +
        '  else if (/0,0,255,255$/.test(r[r.length - 1])) say([r[0], r[r.length - 1]]) };' +
        '</script>',
      (r) =>
        r.kind === 'image'
          ? { kind: 'image', bytes: square([0, 0, 255]) }
          : null,
    );
    assert.strictEqual(
      out,
      '0,255,255,255/0,255,0,255 0,255,255,255/0,0,255,255',
    );
  },
);

scripted(
  'a page finds nothing of it where an application turns it off, and all of it where it says nothing',
  async () => {
    for (const on of [undefined, false]) {
      const { out } = await ran(
        '<!doctype html><canvas id="c" width="20" height="20" content="drawable"><div id="d" drawable>x</div></canvas>' +
          `<p id="out"></p><script>${PIXEL}` +
          'var c = $("c"), g = c.getContext("2d");' +
          'say(["drawElementImage" in g, "requestPaint" in c, "getElementImageDefaultSize" in c, "onpaint" in c, "content" in c,' +
          '  "drawable" in $("d"), typeof CanvasPaintEvent, $("d").getBoundingClientRect().width]);' +
          '</script>',
        undefined,
        { scripts: { htmlInCanvas: on } },
      );
      assert.strictEqual(
        out,
        on === false
          ? 'false false false false false false undefined 0'
          : 'true true true true true true function 20',
      );
    }
  },
);

scripted(
  'a canvas its page drew on with what it may not read is in no picture, and one of its own is',
  async () => {
    const { out } = await ran(
      '<!doctype html><style>canvas canvas{display:block;width:10px;height:10px;background:#0f0}</style>' +
        '<img id="mine" src="https://page.test/i.png"><img id="theirs" src="https://other.test/i.png">' +
        '<canvas id="c" content="drawable"><div id="d" drawable><canvas id="a" width="10" height="10"></canvas><canvas id="b" width="10" height="10"></canvas><canvas id="e" width="10" height="10"></canvas></div></canvas>' +
        `<p id="out"></p><script>${PIXEL}` +
        'onload = function () { var c = $("c"), g = c.getContext("2d"), fill = function (id, paint) { var x = $(id).getContext("2d"); x.fillStyle = "#00f"; x.fillRect(0, 0, 10, 10); paint(x) };' +
        '  fill("a", function (x) { x.drawImage($("mine"), 0, 0) });' +
        '  fill("b", function (x) { x.drawImage($("theirs"), 0, 0) });' +
        '  fill("e", function (x) { x.fillStyle = x.createPattern($("theirs"), "repeat") });' +
        '  c.onpaint = function () { g.clearRect(0, 0, 99, 99); g.drawElementImage($("d"), 0, 0); var got = [at(g, 5, 5), at(g, 5, 15), at(g, 5, 25)];' +
        '    if (got[0] === "255,0,0,255") say(got.concat(thrown(function () { c.toDataURL() }))) } };' +
        '</script>',
      (r) =>
        r.kind === 'image'
          ? { kind: 'image', url: r.url, bytes: square([255, 0, 0]) }
          : null,
    );
    assert.strictEqual(out, '255,0,0,255 0,255,0,255 0,255,0,255 none');
  },
);

scripted(
  'an element is drawn as far as its border box, with its own blend, in the pixels its zoom makes, and a filter of an image the page may not read is none',
  async () => {
    const { out } = await ran(
      '<!doctype html><style>[drawable]{width:10px;height:10px;background:#0f0}#s{box-shadow:5px 5px #f00}#m{mix-blend-mode:difference}#z{zoom:2}' +
        '#f{filter:url(#fi)}#o{filter:url(#fo)}</style><a href="" style="text-decoration:underline">x<canvas id="c" width="100" height="100" content="drawable">' +
        '<svg width="0" height="0"><filter id="fi" x="0" y="0" width="1" height="1"><feImage href="https://other.test/i.png"/></filter><filter id="fo" x="0" y="0" width="1" height="1"><feImage href="https://page.test/i.png"/></filter></svg>' +
        '<div id="s" drawable></div><div id="m" drawable></div><div id="f" drawable></div><div id="o" drawable></div>' +
        '<svg id="v" drawable><rect width="5" height="10" fill="#0f0" filter="url(#fo)"/><rect x="5" width="5" height="10" fill="#0ff" filter="url(#fi)"/></svg></canvas></a>' +
        '<div style="zoom:2"><canvas id="e" width="200" height="200" style="width:50px;height:50px" content="drawable"><div id="zoomed" drawable></div></canvas></div>' +
        `<p id="out"></p><script>${PIXEL}` +
        'onload = function () { var c = $("c"), g = c.getContext("2d"), e = $("e").getContext("2d"), n = 0;' +
        '  var both = function () { n += 1; if (n < 2) return; var size = $("e").getElementImageDefaultSize($("zoomed"));' +
        '    e.drawElementImage($("zoomed"), 0, 0); g.fillStyle = "#fff"; g.fillRect(0, 0, 100, 100);' +
        '    ["s", "m", "f", "o", "v"].forEach(function (id, i) { g.drawElementImage($(id), 20 * i, 0) });' +
        '    say([at(g, 5, 5), at(g, 12, 12), at(g, 25, 5), at(g, 45, 5), at(g, 65, 5), at(g, 82, 5), at(g, 87, 5), size.width, at(e, 39, 39), at(e, 41, 41)]) };' +
        '  c.addEventListener("paint", both, { once: true }); $("e").addEventListener("paint", both, { once: true }); c.requestPaint(); $("e").requestPaint() };' +
        '</script>',
      (r) =>
        r.kind === 'image'
          ? {
              kind: 'image',
              url: r.url,
              bytes: square([255, 0, 0]),
            }
          : null,
    );
    assert.deepStrictEqual(out.split(' '), [
      '0,255,0,255',
      '255,255,255,255',
      '255,0,255,255',
      '0,255,0,255',
      '255,0,0,255',
      '255,0,0,255',
      '0,255,255,255',
      '40',
      '0,255,0,255',
      '0,0,0,0',
    ]);
  },
);

scripted(
  'a drawn element has its own transform, cut to its border box, and not the drawable elements in it, which are drawn themselves',
  async () => {
    const { out } = await ran(
      '<!doctype html><style>[drawable]{width:20px;height:20px;background:#0f0}#t{transform:translateX(10px)}#in{width:10px;height:10px;background:#f00}span{background:#00f}</style>' +
        '<canvas id="c" width="100" height="100" content="drawable"><div id="t" drawable></div><div id="p" drawable><div id="in" drawable></div></div></canvas>' +
        `<p id="out"></p><script>${PIXEL}` +
        'var c = $("c"), g = c.getContext("2d"); c.onpaint = function (e) { c.onpaint = null;' +
        '  g.drawElementImage($("t"), 0, 0); g.drawElementImage($("t"), 10, 0, 20, 20, 0, 40);' +
        '  g.drawElementImage($("p"), 40, 0); g.drawElementImage($("in"), 70, 0);' +
        '  say([e.changedElements.length, at(g, 5, 5), at(g, 15, 5), at(g, 25, 5), at(g, 5, 45), at(g, 15, 45), at(g, 45, 5), at(g, 75, 5)]) }; c.requestPaint();' +
        '</script>',
    );
    assert.deepStrictEqual(out.split(' '), [
      '3',
      '0,0,0,0',
      '0,255,0,255',
      '0,0,0,0',
      '0,255,0,255',
      '0,255,0,255',
      '0,255,0,255',
      '255,0,0,255',
    ]);
  },
);

scripted(
  'the first paint event finds a picture of each element, one that shows another document or filters an image among them',
  async () => {
    const { out } = await ran(
      '<!doctype html><canvas id="c" width="100" height="20" content="drawable">' +
        '<svg id="u" drawable width="20" height="20"><use href="https://page.test/a.svg"/></svg>' +
        '<svg id="f" drawable width="20" height="20"><filter id="fi"><feImage href="https://page.test/i.png"/></filter><rect width="20" height="20" filter="url(#fi)"/></svg>' +
        '<svg id="p" drawable width="20" height="20"><pattern id="pt" patternUnits="userSpaceOnUse" width="20" height="20"><rect width="20" height="20" filter="url(#fi)"/></pattern><rect width="20" height="20" fill="url(#pt)"/></svg>' +
        '<style>#m rect { mask-image: url(https://page.test/m.svg) }</style><svg id="m" drawable width="20" height="20"><rect width="20" height="20" fill="#f0f"/></svg>' +
        '<svg id="x" drawable width="20" height="20"><filter id="fx"><feImage href="https://other.test/i.png"/></filter><rect width="20" height="10" filter="url(#fi)"/><rect y="10" width="20" height="10" fill="#0ff" filter="url(#fx)"/></svg>' +
        `</canvas><p id="out"></p><script>${PIXEL}` +
        'onload = function () { var c = $("c"), g = c.getContext("2d"); c.addEventListener("paint", function () {' +
        '  var r = ["u", "f", "p", "x", "m"].map(function (id, i) { return thrown(function () { g.drawElementImage($(id), 20 * i, 0) }) });' +
        '  say(r.concat(at(g, 10, 10), at(g, 30, 10), at(g, 50, 10), at(g, 70, 5), at(g, 70, 15), at(g, 85, 10), at(g, 95, 10))) }, { once: true }); c.requestPaint() };' +
        '</script>',
      (async (r: ResourceRequest) => {
        await new Promise((go) => setTimeout(go, 60));
        return r.kind !== 'image'
          ? null
          : r.url.endsWith('m.svg')
            ? {
                kind: 'image',
                url: r.url,
                bytes: new TextEncoder().encode(
                  '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="10" height="20"/></svg>',
                ),
              }
            : r.url.endsWith('.svg')
              ? {
                  kind: 'image',
                  url: r.url,
                  bytes: new TextEncoder().encode(
                    '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="#0f0"/></svg>',
                  ),
                }
              : { kind: 'image', url: r.url, bytes: square([0, 0, 255]) };
      }) as never,
    );
    assert.strictEqual(
      out,
      'none none none none none 0,255,0,255 0,0,255,255 0,0,255,255 0,0,255,255 0,255,255,255 255,0,255,255 0,0,0,0',
    );
  },
);

scripted(
  'a page whose element changes at every frame still hears paint events, each with a picture of it',
  async () => {
    const { out } = await ran(
      '<!doctype html><style>@keyframes k{from{background:#f00}to{background:#00f}}#a{width:20px;height:20px;animation:k 10s linear infinite}</style>' +
        '<canvas id="c" width="40" height="40" content="drawable"><div id="a" drawable></div></canvas>' +
        `<p id="out"></p><script>${PIXEL}` +
        'var c = $("c"), g = c.getContext("2d"), n = 0, ok = 0; c.onpaint = function () {' +
        '  if (n === 5) return; n += 1; g.clearRect(0, 0, 40, 40);' +
        '  if (thrown(function () { g.drawElementImage($("a"), 0, 0) }) === "none" && g.getImageData(5, 5, 1, 1).data[3] === 255) ok += 1;' +
        '  if (n === 5) say([ok]) };' +
        '</script>',
    );
    assert.strictEqual(out, '5');
  },
);

scripted(
  'an image is judged by the way it came: one a redirect took through another origin is in no picture, and one another origin let in by CORS is',
  async () => {
    const names = ['own', 'landed', 'through', 'refused', 'cors'];
    const { out } = await ran(
      '<!doctype html><style>[drawable]{width:10px;height:10px;background:#0f0}img{display:block}</style>' +
        '<canvas id="c" width="50" height="10" content="drawable">' +
        names
          .map(
            (n) =>
              `<div id="${n}" drawable><img src="https://${n === 'cors' || n === 'refused' ? 'other' : 'page'}.test/${n}.png"${n === 'cors' ? ' crossorigin' : ''} width="10" height="10"></div>`,
          )
          .join('') +
        `</canvas><p id="out"></p><script>${PIXEL}` +
        `onload = function () { var c = $("c"), g = c.getContext("2d"), n = ${JSON.stringify(names)};` +
        '  c.addEventListener("paint", function () { say(n.map(function (id, i) { g.drawElementImage($(id), 10 * i, 0); return at(g, 10 * i + 5, 5) })) }, { once: true }); c.requestPaint() };' +
        '</script>',
      (r) => {
        if (r.kind !== 'image') return null;
        const name = /(\w+)\.png$/.exec(r.url)![1];
        return {
          kind: 'image',
          url: name === 'landed' ? 'https://other.test/landed.png' : r.url,
          bytes: square([0, 0, 255]),
          ...(name === 'through' && {
            redirects: [r.url, 'https://other.test/on'],
          }),
          ...(name === 'cors' && {
            headers: [['access-control-allow-origin', '*']] as [
              string,
              string,
            ][],
          }),
        } as ResourceResult;
      },
    );
    assert.deepStrictEqual(
      Object.fromEntries(out.split(' ').map((said, i) => [names[i], said])),
      {
        own: '0,0,255,255',
        landed: '0,255,0,255',
        through: '0,255,0,255',
        refused: '0,255,0,255',
        cors: '0,0,255,255',
      },
    );
  },
);

scripted(
  'no paint event tells a page that an image of another origin came or changed, and one does of its own',
  async () => {
    // each image is held until the page asks for it to come
    const held = new Map<string, () => void>();
    const { out } = await ran(
      '<!doctype html><style>div{width:10px;height:10px;background:#0f0}</style>' +
        '<canvas id="c" width="20" height="10" content="drawable"><div id="d" drawable></div></canvas>' +
        `<p id="out"></p><script>${PIXEL}` +
        'var c = $("c"), told = 0, r = []; c.onpaint = function () { told += 1 };' +
        'var frames = function (n) { return new Promise(function (ok) { var go = function () { n -= 1; if (n < 0) ok(); else requestAnimationFrame(go) }; go() }) };' +
        'var come = function (url) { return new Promise(function (ok) { var i = new Image(); i.onload = ok; i.src = url }) };' +
        '(async function () { while (!told) await frames(1); await frames(5);' +
        '  var urls = ["https://other.test/a.png", "https://other.test/b.png", "https://page.test/a.png"];' +
        '  for (var k = 0; k < 3; k += 1) { $("d").style.backgroundImage = "url(" + urls[k] + ")"; await frames(3); told = 0;' +
        '    fetch("https://page.test/go"); await come(urls[k]); if (k === 2) while (!told) await frames(1); await frames(8); r.push(told) }' +
        '  say(r) })();' +
        '</script>',
      ((r: ResourceRequest) =>
        r.kind !== 'image'
          ? null
          : new Promise<ResourceResult>((give) => {
              held.set(r.url, () =>
                give({
                  kind: 'image',
                  url: r.url,
                  bytes: square([0, 0, 255]),
                } as ResourceResult),
              );
            })) as never,
      {
        scripts: {
          htmlInCanvas: true,
          fetch: async () => {
            for (const give of held.values()) give();
            held.clear();
            return {
              url: 'https://page.test/go',
              status: 200,
              headers: {},
              body: '',
            };
          },
        },
      },
    );
    assert.strictEqual(out, '0 0 1');
  },
);

scripted(
  'a picture taken while a view transition runs over the page holds none of it, of an element it captured either',
  async () => {
    const { out } = await ran(
      '<!doctype html><style>div{width:20px;height:20px;background:#0f0}#named{view-transition-name:named}' +
        '::view-transition{background:#f00}::view-transition-group(*){animation-duration:60s}::view-transition-new(*),::view-transition-old(*){background:#f00}</style>' +
        '<canvas id="c" width="40" height="20" content="drawable"><div id="d" drawable></div><div id="named" drawable></div></canvas>' +
        `<p id="out"></p><script>${PIXEL}` +
        'var c = $("c"), g = c.getContext("2d");' +
        'var told = function () { return new Promise(function (ok) { c.addEventListener("paint", ok, { once: true }); c.requestPaint() }) };' +
        '(async function () { await told(); var t = document.startViewTransition(function () { $("d").style.background = "#00f" });' +
        '  await t.ready; await told(); var live = document.getAnimations().length > 0; await told();' +
        '  g.drawElementImage($("d"), 0, 0); g.drawElementImage($("named"), 20, 0);' +
        '  say([live, at(g, 5, 5), at(g, 25, 5)]) })();' +
        '</script>',
    );
    assert.strictEqual(out, 'true 0,0,255,255 0,255,0,255');
  },
);

scripted(
  'a canvas that handed its control on is in no picture once what it handed it to drew what the page may not read',
  async () => {
    const { out } = await ran(
      '<!doctype html><style>[drawable]{width:20px;height:20px;background:#0f0}canvas canvas{display:block}</style>' +
        '<canvas id="c" width="40" height="20" content="drawable"><div id="a" drawable><canvas id="own" width="20" height="20"></canvas></div><div id="b" drawable><canvas id="other" width="20" height="20"></canvas></div></canvas>' +
        `<p id="out"></p><script>${PIXEL}` +
        'var c = $("c"), g = c.getContext("2d");' +
        'var told = function () { return new Promise(function (ok) { c.addEventListener("paint", ok, { once: true }); c.requestPaint() }) };' +
        'var image = function (url) { return new Promise(function (ok) { var i = new Image(); i.onload = function () { ok(i) }; i.src = url }) };' +
        '(async function () { for (var id of ["own", "other"]) { var o = $(id).transferControlToOffscreen().getContext("2d");' +
        '    o.fillStyle = "#00f"; o.fillRect(0, 0, 20, 20); if (id === "other") o.drawImage(await image("https://other.test/i.png"), 0, 0) }' +
        '  await new Promise(requestAnimationFrame); await told(); await told(); g.drawElementImage($("a"), 0, 0); g.drawElementImage($("b"), 20, 0);' +
        '  say([at(g, 5, 5), at(g, 25, 5)]) })();' +
        '</script>',
      (r) =>
        r.kind === 'image'
          ? { kind: 'image', url: r.url, bytes: square([255, 0, 0]) }
          : null,
    );
    assert.strictEqual(out, '0,0,255,255 0,255,0,255');
  },
);

scripted(
  "a frame's realm has it as its page has, and none of it where the application turned it off",
  async () => {
    const inside =
      '<!doctype html><canvas id=c width=20 height=20 content=drawable><div id=d drawable style=width:20px;height:20px;background:#0f0></div></canvas><script>' +
      PIXEL.replace(/var say = .*?;/, '') +
      "var c = $('c'), g = c.getContext('2d'), has = ['drawElementImage' in g, 'requestPaint' in c, 'drawable' in $('d'), typeof CanvasPaintEvent];" +
      "var tell = function (x) { parent.postMessage(has.concat(x).join(' '), '*') };" +
      "if (!has[1]) tell($('d').getBoundingClientRect().width);" +
      "else { c.onpaint = function () { c.onpaint = null; g.drawElementImage($('d'), 0, 0); tell(at(g, 5, 5)) }; c.requestPaint() }" +
      '</script>';
    for (const on of [undefined, false]) {
      const { out } = await ran(
        `<!doctype html><p id="out"></p><script>${PIXEL}` +
          'addEventListener("message", function (e) { say([e.data]) })</script>' +
          `<iframe width="100" height="60" srcdoc="${inside.replaceAll('"', '&quot;')}"></iframe>`,
        undefined,
        { scripts: { htmlInCanvas: on } },
      );
      assert.strictEqual(
        out,
        on === false
          ? 'false false false undefined 0'
          : 'true true true function 0,255,0,255',
      );
    }
  },
);

/** What a page hears of its canvas's `paint`, a step at a time: a frame, and
 *  what the page set to run after it. `now` is the time the wait for a
 *  frame's pictures is measured by (`picturesClock`). */
async function paintSteps(steps: string, now: () => number): Promise<string[]> {
  const { picturesClock } = await import('../../src/html/scripts/host.js');
  const real = picturesClock.now;
  picturesClock.now = now;
  try {
    const { out } = await ran(
      '<!doctype html><style>[drawable]{width:20px;height:20px;background:#00f}.on{background:#0f0}#f{filter:invert(1)}</style>' +
        '<canvas id="c" content="drawable"><div id="a" drawable></div><div id="f" drawable></div></canvas>' +
        `<p id="out"></p><script>${PIXEL}` +
        'var frame = function () { return new Promise(function (go) { requestAnimationFrame(function () { setTimeout(go, 0) }) }) };' +
        'var c = $("c"), log = [], heard = [];' +
        'var step = async function (name, change) { heard.length = 0; if (change) change(); await frame(); log.push(name + ":" + heard.join("/")) };' +
        '(async function () { await new Promise(function (ok) { c.onpaint = ok }); await frame();' +
        '  c.onpaint = function (e) { heard.push(e.changedElements.map(function (x) { return x.id }).join("+") || "none") };' +
        steps +
        '  say(log) })();' +
        '</script>',
    );
    return out.split(' ');
  } finally {
    picturesClock.now = real;
  }
}

scripted(
  "a change's paint event comes before what the page set to run after its frame, though the pixels are a round trip off, and none comes for no change",
  async () => {
    // held: a runner slow enough to spend the wait's 50ms in one frame has
    // the event a frame late, which the test after this holds
    const heard = await paintSteps(
      '  await step("still");' +
        '  await step("changed", function () { $("a").className = "on" });' +
        '  await step("after");' +
        '  await step("filtered", function () { $("f").className = "on" });' +
        '  var a = $("a"); await step("gone", function () { a.remove() });' +
        '  await step("back-and-gone", function () { c.append(a); a.remove() });' +
        '  await step("back", function () { c.append(a) });' +
        '  await step("off", function () { c.removeAttribute("content") });',
      () => 0,
    );
    assert.deepStrictEqual(heard, [
      'still:',
      'changed:a',
      'after:',
      'filtered:f',
      'gone:none',
      'back-and-gone:',
      'back:a',
      'off:',
    ]);
  },
);

scripted(
  'pictures that come too late to wait for hold the page up no longer, and are told in a later frame',
  async () => {
    // every look at the time finds the wait over
    let time = 0;
    const heard = await paintSteps(
      '  await step("changed", function () { $("a").className = "on" });' +
        '  while (!heard.length) await frame();' +
        '  log.push("later:" + heard.join("/"));',
      () => (time += 100),
    );
    assert.deepStrictEqual(heard, ['changed:', 'later:a']);
  },
);

scripted(
  'what a canvas holds is under no pointer until a script has drawn it',
  async () => {
    const { out } = await ran(
      '<!doctype html><style>body{margin:0}canvas{display:block}#a{width:100px;height:100px;position:relative;z-index:3}</style>' +
        '<canvas id="c" width="200" height="200" content="drawable"><a id="a" drawable href="/x">text</a></canvas>' +
        `<p id="out"></p><script>${PIXEL}` +
        'var under = function () { return document.elementsFromPoint(5, 5).map(function (e) { return e.id || e.localName }).join() };' +
        '$("c").onpaint = function () { var before = under(); $("c").getContext("2d").drawElementImage($("a"), 0, 0); say([before, under()]) };' +
        '</script>',
    );
    assert.strictEqual(out, 'c,body,html a,c,body,html');
  },
);
