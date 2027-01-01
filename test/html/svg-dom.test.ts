// SVG 2's DOM types as a page's scripts see them (src/html/scripts/svg-dom.ts):
// the values an attribute is reflected as, the live lists of them, the
// animated objects an element's attributes are, and SVG's properties in
// `getComputedStyle` and `el.style` (src/html/css/svg-properties.ts). Every
// expected answer is what Chromium, Firefox and WebKit give for the same
// script, or two of them where they differ, as `svg-dom.ts` says; the cases
// were run in all three through Playwright.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, cleanup, expectPixel, renderX11, waitFor } from 'react-x11/test';

import { Html, useHtmlHandle } from '../../src/html/index.js';
import { useScripts } from '../../src/html/scripts/hook.js';
import type { ScriptsOptions } from '../../src/html/scripts/runner.js';
import { FONTS, h, scriptedPage } from './harness.js';

afterEach(cleanup);

const PAGE = 'https://example.test/page.html';

/** An `<Html scripts>` page: what its console said once it said `done`. */
async function page(source: string): Promise<string[]> {
  const logs: string[] = [];
  const seams: ScriptsOptions = {
    userAgent: 'test',
    language: 'en-US',
    viewport: () => ({
      width: 400,
      height: 300,
      scrollX: 0,
      scrollY: 0,
      zoom: 1,
      dpr: 1,
      left: 0,
      top: 0,
    }),
    scrollTo() {},
    navigate() {},
    reload() {},
    go() {},
    log: (_level, text) => void logs.push(text),
    title() {},
    fetch: () => Promise.reject(new Error('none')),
    load: async () => null,
    onTimeout() {},
  };
  function Page() {
    const handle = useHtmlHandle();
    const scripts = useScripts(true, handle, PAGE, seams);
    return h(Html, {
      source,
      partial: false,
      ref: handle.ref,
      baseUrl: PAGE,
      ...scripts,
    });
  }
  await renderX11(
    h('box', { style: { width: 400, flexDirection: 'column' } }, h(Page)),
    FONTS ? { width: 440, height: 400, fonts: FONTS } : { backend: 'mock' },
  );
  const end = Date.now() + 15000;
  while (!logs.includes('done') && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  return logs;
}

/** What `body` answers, run in a page of a 200 by 100 `<svg id="s">` once it
 *  is laid out, through JSON: a thrown error as `throws <name>`. `make`
 *  makes an SVG element in the drawing, with attributes. */
async function run(body: string, markup = ''): Promise<unknown> {
  const logs = await page(
    `<!DOCTYPE html><html><body><svg id="s" width="200" height="100">${markup}</svg><script>` +
      'const NS = "http://www.w3.org/2000/svg"; const svg = document.getElementById("s");' +
      'function make(tag, attrs) { const el = document.createElementNS(NS, tag);' +
      '  for (const k in attrs || {}) el.setAttribute(k, attrs[k]); svg.appendChild(el); return el; }' +
      'function L(s) { const l = svg.createSVGLength(); l.valueAsString = s; return [l.valueAsString, l.unitType, l.valueInSpecifiedUnits].join("|"); }' +
      'function tried(fn) { try { return fn(); } catch (e) { return "throws " + e.name; } }' +
      'setTimeout(() => { let out; try { out = (() => {' +
      body +
      '})(); } catch (e) { out = "threw " + e.name + ": " + e.message; }' +
      ' console.log(JSON.stringify(out)); console.log("done"); }, 30);' +
      '</script></body></html>',
  );
  assert.ok(logs.includes('done'), logs.join('\n'));
  return JSON.parse(logs[0]);
}

test("a text's box is anchored by the text-anchor a rule or its style gives it, as by its attribute", async () => {
  // mermaid and every chart library measure a label by getBBox, and one a
  // class centred was measured from its point on
  const out = (await run(
    'const box = (id) => { const b = document.getElementById(id).getBBox(); return [Math.round(b.x + b.width / 2), Math.round(b.x + b.width)]; };' +
      'return ["a", "b", "c", "d"].map(box);',
    '<style>#b { text-anchor: middle } .e { text-anchor: end }</style>' +
      '<text id="a" x="100" y="20" text-anchor="middle">label</text>' +
      '<text id="b" x="100" y="20">label</text>' +
      '<g class="e"><text id="c" x="100" y="20">label</text></g>' +
      '<text id="d" x="100" y="20" style="text-anchor: end">label</text>',
  )) as number[][];
  assert.deepEqual([out[0][0], out[1][0]], [100, 100], 'about its middle');
  assert.deepEqual([out[2][1], out[3][1]], [100, 100], 'up to its end');
});

test("a tspan is raised by its baseline-shift, as far as the parts of a line's box go", async () => {
  // CSS Inline 3, 4.2.2 (WPT's css-inline/baseline-shift): none was read, so
  // every one stood on the line
  const out = (await run(
    'return ["o", "sub", "sup", "p", "l", "h", "t", "m", "b"].map((id) => { const b = document.getElementById(id).getBBox(); return [b.y, b.y + b.height]; });',
    '<style>.up { baseline-shift: 5px }</style>' +
      '<text x="0" y="50" font-size="20"><tspan id="o">x</tspan>' +
      '<tspan id="sub" baseline-shift="sub">x</tspan><tspan id="sup" baseline-shift="super">x</tspan>' +
      '<tspan id="p" class="up">x</tspan>' +
      '<tspan id="l" style="line-height:30px" baseline-shift="-100%">x</tspan></text>' +
      '<text x="0" y="200"><tspan id="h" font-size="100">x</tspan>' +
      '<tspan id="t" font-size="20" baseline-shift="top">x</tspan>' +
      '<tspan id="m" font-size="20" baseline-shift="center">x</tspan>' +
      '<tspan id="b" font-size="20" baseline-shift="bottom">x</tspan></text>',
  )) as number[][];
  const [o, s, u, p, l, h, t, m, b] = out;
  const near = (a: number, c: number) =>
    assert.ok(Math.abs(a - c) < 0.05, `${a}, not ${c}`);
  near(s[0] - o[0], 5.25);
  near(o[0] - u[0], 20 / 3 + 1.25);
  near(o[0] - p[0], 5);
  near(l[0] - o[0], 30);
  near(t[0], h[0]);
  near(m[0] + m[1], h[0] + h[1]);
  near(b[1], h[1]);
});

test("an SVG length in a container's units is of the nearest size container, and setting it writes user units", async () => {
  // CSS Conditional 5, 3.1: they were the viewport's, 400 wide (WPT's
  // container-units-svglength)
  const logs = await page(
    '<!DOCTYPE html><html><body><div id="c" style="container-type: size; width: 200px; height: 150px">' +
      '<svg><rect id="r" width="10cqw" height="10cqh"/></svg></div><script>' +
      'setTimeout(() => { const r = document.getElementById("r");' +
      ' const out = [r.width.baseVal.value, r.height.baseVal.value];' +
      ' r.width.baseVal.value = 80; out.push(r.getAttribute("width"));' +
      ' console.log(JSON.stringify(out)); console.log("done"); }, 30);' +
      '</script></body></html>',
  );
  assert.ok(logs.includes('done'), logs.join('\n'));
  assert.deepEqual(JSON.parse(logs[0]), [20, 15, '80']);
});

test('an SVG <a> reflects relList and referrerPolicy as an HTML <a> does', async () => {
  // SVG 2, 16.3.1: SVGAElement has an HTML <a>'s `relList` and
  // `referrerPolicy`, which it did not have (WPT's
  // a-referrerpolicy-reflection, a.referrer-invalid-value,
  // rellist-feature-detection)
  const out = await run(
    'const a = make("a"); const r = [];' +
      'a.setAttribute("referrerpolicy", "NO-REFERRER"); r.push(a.referrerPolicy);' +
      'a.referrerPolicy = "nonsense"; r.push(a.referrerPolicy, a.getAttribute("referrerpolicy"));' +
      'a.rel = "noopener whatever"; r.push(a.relList.contains("whatever"), a.relList.supports("noreferrer"), a.relList.supports("stylesheet"));' +
      'a.relList.add("x"); r.push(a.getAttribute("rel")); return r;',
  );
  assert.deepEqual(out, [
    'no-referrer',
    '',
    'nonsense',
    true,
    true,
    false,
    'noopener whatever x',
  ]);
});

test("an outermost <svg> hears its own load after the window's, and an inner one none", async () => {
  // SVG 2, 15.2: Chromium dispatches `load` to each outermost <svg> as the
  // document closes, after the window's. No <svg onload> ran, and every WPT
  // test that waited on one (svg/animations/conditional-processing-01,
  // svg/render/reftests/change-sync-for-nested-use, an SVG document's root
  // reftest-wait) waited for good
  const logs = await page(
    '<!DOCTYPE html><html><body>' +
      '<svg id="a" onload="console.log(\'a \' + event.target.id)">' +
      '<svg id="inner" onload="console.log(\'inner\')"></svg>' +
      '<foreignObject><svg id="fo" onload="console.log(\'fo\')"></svg>' +
      '</foreignObject></svg>' +
      '<script>window.addEventListener("load", () => console.log("window"));' +
      'setTimeout(() => console.log("done"), 300);</script></body></html>',
  );
  assert.deepEqual(
    logs.filter((l) => l !== 'done'),
    ['window', 'a a', 'fo'],
  );
});

test('an <svg> lists what a rectangle meets or holds whole, as a pointer could hit it', async () => {
  // SVG 2, 5.11.2: getIntersectionList, getEnclosureList, checkIntersection
  // and checkEnclosure, which no <svg> had (WPT's svg-getIntersectionList-*,
  // svg-checkIntersection-*): what a pointer could not hit is left out, a
  // clip path cuts what it clips, a <use> is what it draws, and a group
  // passes where every graphics element in it does
  const out = await run(
    'const g = make("g", { id: "g" });' +
      'const a = document.createElementNS(NS, "rect"); a.id = "a";' +
      'a.setAttribute("width", "50"); a.setAttribute("height", "50"); g.appendChild(a);' +
      'const b = document.createElementNS(NS, "rect"); b.id = "b";' +
      'b.setAttribute("x", "50"); b.setAttribute("width", "50"); b.setAttribute("height", "50"); g.appendChild(b);' +
      'make("rect", { id: "none", width: "200", height: "100", "pointer-events": "none" });' +
      'make("rect", { id: "gone", width: "200", height: "100", display: "none" });' +
      'const clip = make("clipPath", { id: "c" });' +
      'const cr = document.createElementNS(NS, "rect"); cr.setAttribute("y", "60");' +
      'cr.setAttribute("width", "200"); cr.setAttribute("height", "40"); clip.appendChild(cr);' +
      'make("rect", { id: "clipped", width: "200", height: "100", "clip-path": "url(#c)" });' +
      'make("use", { id: "u", href: "#a", x: "120" });' +
      'const r = (x, y, w, h) => Object.assign(svg.createSVGRect(), { x, y, width: w, height: h });' +
      'const ids = (l) => Array.from(l).map((e) => e.id).join(" ");' +
      'return [' +
      '  ids(svg.getIntersectionList(r(10, 10, 10, 10), null)),' +
      '  ids(svg.getIntersectionList(r(10, 70, 10, 10), null)),' +
      '  ids(svg.getIntersectionList(r(130, 10, 5, 5), null)),' +
      '  ids(svg.getIntersectionList(r(10, 10, 80, 10), g)),' +
      '  ids(svg.getEnclosureList(r(-1, -1, 52, 52), null)),' +
      '  svg.checkIntersection(g, r(10, 10, 80, 10)),' +
      '  svg.checkIntersection(g, r(60, 10, 10, 10)),' +
      '  svg.checkEnclosure(a, r(0, 0, 50, 50)),' +
      '  tried(() => svg.checkIntersection(null, r(0, 0, 1, 1))),' +
      '  tried(() => svg.getIntersectionList(null, null)),' +
      '  ((b) => [b.x, b.y, b.width, b.height].join(" "))(document.getElementById("u").getBBox()),' +
      '];',
  );
  assert.deepEqual(out, [
    'a',
    'clipped',
    'u',
    'a b',
    'a',
    true,
    false,
    true,
    'throws TypeError',
    'throws TypeError',
    '120 0 50 50',
  ]);
});

test("a shape's box is nothing where a negative size makes it no shape, and an ellipse's auto radius is its other one", async () => {
  // SVG 2, 10.2–10.4: a negative size is an error, so `auto`, which is 0
  // for a width, a height and a radius, and an ellipse's other radius; a
  // shape rendered as nothing has a box of nothing (svgwg#1018)
  const box = (id: string) =>
    `((b) => [b.x, b.y, b.width, b.height].join(" "))(document.getElementById("${id}").getBBox())`;
  const out = await run(
    'make("rect", { id: "w", x: "1", y: "2", width: "-10", height: "20" });' +
      'make("circle", { id: "c", cx: "1", cy: "2", r: "-10" });' +
      'make("ellipse", { id: "e", cx: "1", cy: "12", rx: "-5", ry: "10" });' +
      'make("ellipse", { id: "a", cx: "6", cy: "2", rx: "5", ry: "auto" });' +
      'make("ellipse", { id: "z", cx: "6", cy: "2", rx: "5", ry: "0" });' +
      'make("foreignObject", { id: "f", x: "1", y: "2", width: "10", height: "-20" });' +
      `return [${box('w')}, ${box('c')}, ${box('e')}, ${box('a')}, ${box('z')}, ${box('f')}];`,
  );
  assert.deepEqual(out, [
    '0 0 0 0',
    '0 0 0 0',
    '-9 2 20 20',
    '1 -3 10 10',
    '0 0 0 0',
    '0 0 0 0',
  ]);
});

test('an SVGLength parses, serializes and converts as the browsers do', async () => {
  assert.deepEqual(
    await run(
      'return [L(" 5"), L(".5"), L("1E2px"), L("5PX"), L("-0"), L("5vw"), L("5q"), L("5%"), L("-.5em"),' +
        ' tried(() => L("1.")), tried(() => L("5 px")), tried(() => L("10deg")), tried(() => L("calc(5px)"))];',
    ),
    [
      '5|1|5',
      '0.5|1|0.5',
      '100px|5|100',
      '5px|5|5',
      '0|1|0',
      '5vw|0|5',
      '5q|0|5',
      '5%|2|5',
      '-0.5em|3|-0.5',
      'throws SyntaxError',
      'throws SyntaxError',
      'throws SyntaxError',
      'throws SyntaxError',
    ],
  );
  // a float, written with six significant digits as Chromium and Firefox
  // write one
  assert.deepEqual(
    await run(
      'return [1 / 3, 123456789, 1e-7, 0.1 + 0.2, 1.27, 2.5e-5].map((n) => {' +
        ' const l = svg.createSVGLength(); l.valueInSpecifiedUnits = n; return l.valueAsString + "|" + l.valueInSpecifiedUnits; });',
    ),
    [
      '0.333333|0.3333333432674408',
      '1.23457e+08|123456792',
      '1e-07|1.0000000116860974e-7',
      '0.3|0.30000001192092896',
      '1.27|1.2699999809265137',
      '2.5e-05|0.00002499999936844688',
    ],
  );
  // Web IDL's float and unsigned short, and what a length of no element
  // converts with: a percentage of 100
  assert.deepEqual(
    await run(
      'const l = svg.createSVGLength(); l.valueAsString = "2px";' +
        'const out = [tried(() => { l.value = NaN; }), tried(() => l.convertToSpecifiedUnits(11)),' +
        ' tried(() => l.newValueSpecifiedUnits(5, "x")), tried(() => l.newValueSpecifiedUnits("x", 4))];' +
        'l.convertToSpecifiedUnits(2); out.push(l.valueAsString, l.value);' +
        'l.valueAsString = "48px"; l.convertToSpecifiedUnits(6); out.push(l.valueAsString, l.value);' +
        'return out;',
    ),
    [
      'throws TypeError',
      'throws NotSupportedError',
      'throws TypeError',
      'throws NotSupportedError',
      '2%',
      2,
      '1.27cm',
      48,
    ],
  );
});

test('a length attribute is one SVGLength with its element, written through and read back live', async () => {
  assert.deepEqual(
    await run(
      'const r = make("rect", { x: "5" }); const b = r.x.baseVal;' +
        'const out = [r.x === r.x, b === r.x.baseVal, b === r.x.animVal];' +
        'r.setAttribute("x", "7px"); out.push(b.valueAsString);' +
        'r.removeAttribute("x"); out.push(b.valueAsString, b.unitType);' +
        'b.newValueSpecifiedUnits(6, 2); out.push(r.getAttribute("x"), r.x.animVal.value);' +
        'out.push(tried(() => { r.x.animVal.value = 3; }), tried(() => r.x.animVal.convertToSpecifiedUnits(1)));' +
        'const e = make("rect", { x: "5em", style: "font-size: 10px" }); e.x.baseVal.value = 30; out.push(e.getAttribute("x"));' +
        'const p = make("rect", { x: "50%", y: "50%", width: "10%" }); const c = make("circle", { r: "10%" });' +
        'out.push(p.x.baseVal.value, p.y.baseVal.value, p.width.baseVal.value, Math.round(c.r.baseVal.value * 1e4) / 1e4);' +
        'const loose = document.createElementNS(NS, "rect"); loose.setAttribute("x", "50%");' +
        'out.push(tried(() => loose.x.baseVal.value));' +
        'for (const a of ["abc", "10 20", "-5", " 10 ", "calc(10px + 5px)"]) { r.setAttribute("x", a); out.push(r.x.baseVal.valueAsString); }' +
        'return out;',
    ),
    [
      true,
      true,
      false,
      '7px',
      '0',
      1,
      '2cm',
      75.5905532836914,
      'throws NoModificationAllowedError',
      'throws NoModificationAllowedError',
      '3em',
      100,
      50,
      20,
      15.8114,
      'throws NotSupportedError',
      '0',
      '0',
      '-5',
      '10',
      '0',
    ],
  );
});

test('each length an element has starts at its initial value, a geometry size at none below nought', async () => {
  assert.deepEqual(
    await run(
      'const v = (el, n) => el[n].baseVal.valueAsString;' +
        'const f = make("filter"), m = make("mask"), g = make("radialGradient"), lg = make("linearGradient"), k = make("marker"), b = make("feBlend");' +
        'const out = [v(f, "x"), v(f, "width"), v(m, "y"), v(g, "cx"), v(g, "fr"), v(lg, "x2"), v(k, "markerWidth"), v(b, "width"), v(svg, "x")];' +
        'const r = make("rect", { width: "-10", rx: "auto" }); out.push(v(r, "width"), v(r, "rx"), r.rx.baseVal.value, r.rx.baseVal.unitType);' +
        'return out;',
    ),
    [
      '-10%',
      '120%',
      '-10%',
      '50%',
      '0%',
      '100%',
      '3',
      '100%',
      '0',
      '0',
      '0',
      0,
      1,
    ],
  );
});

test('an attribute of an element HTML made in a drawing is read by the name the tree keeps', async () => {
  // HTML's parser keeps `viewBox` in lower case here, as `getAttribute`
  // looks for it
  assert.deepEqual(
    await run(
      'const v = document.getElementById("v"); const g = document.getElementById("g");' +
        'return [v.viewBox.baseVal.height, v.preserveAspectRatio.baseVal.align, g.gradientUnits.baseVal];',
      '<svg id="v" viewBox="0 0 1 2" preserveAspectRatio="none"><linearGradient id="g" gradientUnits="userSpaceOnUse"/></svg>',
    ),
    [2, 1, 1],
  );
});

test('a transform list parses, serializes and keeps its items live', async () => {
  assert.deepEqual(
    await run(
      'const r = make("rect", { transform: "translate(10,20) rotate(45 5 5) scale(2) skewX(10) matrix(1,2,3,4,5,6)" });' +
        'const l = r.transform.baseVal; const items = [];' +
        'for (let i = 0; i < l.numberOfItems; i++) { const t = l.getItem(i); const m = t.matrix;' +
        '  items.push([t.type, t.angle, ...[m.a, m.b, m.c, m.d, m.e, m.f].map((x) => Math.round(x * 1000) / 1000)].join(",")); }' +
        'const t = make("rect", { transform: "translate(10,20)" }).transform.baseVal;' +
        'const one = t.getItem(0); one.setTranslate(1, 2); const rot = svg.createSVGTransform(); rot.setRotate(45, 1, 2); t.appendItem(rot);' +
        'const s = svg.createSVGTransform(); s.setScale(2, 2); t.appendItem(s);' +
        'const m = svg.createSVGTransform(); m.setMatrix({ a: 1, b: 2, c: 3, d: 4, e: 5, f: 6 }); t.appendItem(m);' +
        'const z = svg.createSVGTransform(); z.setRotate(30, 0, 0); t.appendItem(z);' +
        'const live = make("rect", { transform: "translate(10,20)" }); const lt = live.transform.baseVal.getItem(0); lt.matrix.a = 2;' +
        'const c = make("rect", { transform: "translate(10,20) scale(2)" }); const cc = c.transform.baseVal.consolidate();' +
        'return [items, t.getItem(0) === one, t.getItem(0).matrix.e, one.matrix === one.matrix,' +
        ' one.matrix instanceof SVGMatrix, one.matrix instanceof DOMMatrix, t.numberOfItems,' +
        ' lt.type, live.getAttribute("transform"), cc.type, c.getAttribute("transform"),' +
        ' make("rect").transform.baseVal.consolidate(), make("rect", { transform: "translate(1) foo(2)" }).transform.baseVal.numberOfItems];',
    ),
    [
      [
        '2,0,1,0,0,1,10,20',
        '4,45,0.707,0.707,-0.707,0.707,5,-2.071',
        '3,0,2,0,0,2,0,0',
        '5,10,1,0,0.176,1,0,0',
        '1,0,1,2,3,4,5,6',
      ],
      true,
      1,
      true,
      true,
      false,
      5,
      1,
      'matrix(2 0 0 1 10 20)',
      1,
      'matrix(2 0 0 2 10 20)',
      null,
      0,
    ],
  );
  // what a list writes, as Chromium and WebKit write it
  assert.equal(
    await run(
      'const r = make("rect", { transform: "translate(10,20)" }); const l = r.transform.baseVal;' +
        'l.getItem(0).setTranslate(1, 2); const t = svg.createSVGTransform(); t.setRotate(45, 1, 2); l.appendItem(t);' +
        'for (const [f, a] of [["setScale", [2, 2]], ["setSkewX", [10]], ["setSkewY", [1.5]], ["setTranslate", [5, 0]], ["setRotate", [30, 0, 0]]]) {' +
        '  const x = svg.createSVGTransform(); x[f](...a); l.appendItem(x); }' +
        'return r.getAttribute("transform");',
    ),
    'translate(1 2) rotate(45 1 2) scale(2 2) skewX(10) skewY(1.5) translate(5 0) rotate(30)',
  );
});

test('a list keeps its items across a change of its attribute, copies what is anything else, and is read only as an animVal', async () => {
  assert.deepEqual(
    await run(
      'const t = make("text", { x: "10 20 30", y: "40" }); const l = t.x.baseVal; const held = l.getItem(0); const last = l.getItem(2);' +
        't.setAttribute("x", "40 50"); const out = [held.value, l.getItem(0) === held, l.numberOfItems];' +
        'last.value = 9; out.push(t.getAttribute("x"));' +
        't.setAttribute("x", "10 20 INVALID"); out.push(l.numberOfItems);' +
        'const a = make("rect", { transform: "translate(1)" }); const b = make("rect", { transform: "translate(2)" });' +
        'const item = a.transform.baseVal.getItem(0); const got = b.transform.baseVal.appendItem(item);' +
        'out.push(got === item, a.transform.baseVal.numberOfItems, b.getAttribute("transform"));' +
        'const fresh = svg.createSVGTransform(); fresh.setScale(3, 3); b.transform.baseVal[1] = fresh;' +
        'out.push(b.getAttribute("transform"), b.transform.baseVal[1] === fresh, b.transform.baseVal.length);' +
        'out.push(tried(() => a.transform.animVal.clear()), tried(() => a.transform.baseVal.getItem(5)),' +
        ' tried(() => a.transform.baseVal.appendItem(svg.createSVGNumber())));' +
        'const r = make("text", { rotate: "10, 20 30" }); r.rotate.baseVal.getItem(0).value = 1.5; out.push(r.getAttribute("rotate"));' +
        'const p = make("polygon", { points: "1,2 3,4 5" }); p.points.getItem(0).x = 10.5;' +
        'const pt = svg.createSVGPoint(); pt.x = 7; pt.y = 8; p.points.appendItem(pt);' +
        'out.push(p.getAttribute("points"), p.points === p.points, p.points === p.animatedPoints, make("polyline", { points: "0,0 100,0 INVALID" }).points.numberOfItems);' +
        'const c = make("rect", { transform: "translate(1) scale(2)" }); c.transform.baseVal.clear(); out.push(JSON.stringify(c.getAttribute("transform")));' +
        'const s = make("rect", { systemLanguage: "en, fr-CA", requiredExtensions: "a b  c" });' +
        'out.push(s.systemLanguage.numberOfItems, s.systemLanguage.getItem(1), s.requiredExtensions.appendItem("d"), s.getAttribute("requiredExtensions"));' +
        'return out;',
    ),
    [
      40,
      true,
      2,
      '40 50',
      0,
      false,
      1,
      'translate(2 0) translate(1 0)',
      'translate(2 0) scale(3 3)',
      true,
      2,
      'throws NoModificationAllowedError',
      'throws IndexSizeError',
      'throws TypeError',
      '1.5 20 30',
      '10.5 2 3 4 7 8',
      true,
      false,
      0,
      '""',
      2,
      'fr-CA',
      'd',
      'a b c d',
    ],
  );
});

test('a viewBox, a preserveAspectRatio and the enumerations reflect their attributes', async () => {
  assert.deepEqual(
    await run(
      'const vb = (v) => { const s = document.createElementNS(NS, "svg"); if (v !== null) s.setAttribute("viewBox", v);' +
        ' const b = s.viewBox.baseVal; return [b.x, b.y, b.width, b.height].join(" "); };' +
        'const par = (v) => { const s = document.createElementNS(NS, "svg"); if (v !== null) s.setAttribute("preserveAspectRatio", v);' +
        ' const b = s.preserveAspectRatio.baseVal; return b.align + "|" + b.meetOrSlice; };' +
        'const out = [vb("0,0,100,50"), vb("0 0 -10 5"), vb("abc"), vb(null), par("xMinYMax slice"), par("bogus"), par(" xMaxYMid  meet ")];' +
        'const s = document.createElementNS(NS, "svg"); s.setAttribute("viewBox", "0 0 100 50"); const held = s.viewBox.baseVal;' +
        'held.width = 10.5; out.push(s.getAttribute("viewBox")); s.setAttribute("viewBox", "1 2 3 4"); out.push(held.x, s.viewBox.baseVal === held, held instanceof DOMRect);' +
        'out.push(tried(() => { s.viewBox.animVal.width = 5; }));' +
        's.preserveAspectRatio.baseVal.align = 2; out.push(s.getAttribute("preserveAspectRatio"), tried(() => { s.preserveAspectRatio.baseVal.align = 0; }));' +
        'const g = make("linearGradient", { gradientUnits: "bogus" }); out.push(g.gradientUnits.baseVal, g.spreadMethod.baseVal);' +
        'g.spreadMethod.baseVal = 3; out.push(g.getAttribute("spreadMethod"), tried(() => { g.gradientUnits.baseVal = 0; }), tried(() => { g.gradientUnits.baseVal = 9; }));' +
        'out.push(make("clipPath").clipPathUnits.baseVal, make("mask").maskContentUnits.baseVal, make("marker").markerUnits.baseVal, make("text").lengthAdjust.baseVal);' +
        'return out;',
    ),
    [
      '0 0 100 50',
      // a negative width is no `viewBox`, as Gecko and WebKit have it
      '0 0 0 0',
      '0 0 0 0',
      '0 0 0 0',
      '8|2',
      '6|1',
      '7|1',
      '0 0 10.5 50',
      1,
      true,
      false,
      'throws NoModificationAllowedError',
      'xMinYMin meet',
      'throws NotSupportedError',
      2,
      1,
      'repeat',
      'throws TypeError',
      'throws TypeError',
      1,
      1,
      2,
      1,
    ],
  );
});

test("an element's strings, a marker's orient and a filter's numbers reflect theirs", async () => {
  assert.deepEqual(
    await run(
      'const r = make("rect", { class: "a b" }); const out = [r.className instanceof SVGAnimatedString, r.className.baseVal, r.className === r.className];' +
        'r.className.baseVal = "c d"; out.push(r.getAttribute("class"), r.classList.length);' +
        'r.className = "zz"; out.push(typeof r.className, r.getAttribute("class"));' +
        'const u = make("use"); u.setAttributeNS("http://www.w3.org/1999/xlink", "xlink:href", "#a"); out.push(u.href.baseVal);' +
        'u.href.baseVal = "#c"; out.push(u.getAttribute("href"), u.getAttributeNS("http://www.w3.org/1999/xlink", "href"));' +
        'const o = (v) => { const m = make("marker", v === null ? {} : { orient: v }); const a = m.orientAngle.baseVal;' +
        ' return [m.orientType.baseVal, a.unitType, Math.round(a.value * 1e4) / 1e4, a.valueAsString].join("|"); };' +
        'out.push(o("auto"), o("1rad"), o("10grad"), o("0.5turn"), o("auto-start-reverse"), o(null));' +
        'const m = make("marker", { orient: "auto" }); m.setOrientToAngle(svg.createSVGAngle()); const one = m.getAttribute("orient");' +
        'm.orientAngle.baseVal.value = 30; out.push(one, m.getAttribute("orient"), m.orientAngle.animVal.value); m.setOrientToAuto(); out.push(m.getAttribute("orient"), m.orientType.baseVal);' +
        'const f = make("feGaussianBlur", { stdDeviation: "2 3", in: "SourceGraphic", edgeMode: "wrap" });' +
        'out.push(f.constructor.name, f.stdDeviationX.baseVal, f.stdDeviationY.baseVal, f.in1.baseVal, f.edgeMode.baseVal, f.x.baseVal.valueAsString);' +
        'f.stdDeviationX.baseVal = 5; out.push(f.getAttribute("stdDeviation")); f.setStdDeviation(7, 8); out.push(f.getAttribute("stdDeviation"));' +
        'const c = make("feConvolveMatrix", { order: "3", preserveAlpha: "true", kernelMatrix: "1 0 0 0 1 0 0 0 1" });' +
        'out.push(c.orderX.baseVal, c.preserveAlpha.baseVal, c.kernelMatrix.baseVal.numberOfItems, c.divisor.baseVal);' +
        'const t = make("feTurbulence", { numOctaves: "2.5" }); out.push(t.numOctaves.baseVal); t.numOctaves.baseVal = 3.7; out.push(t.getAttribute("numOctaves"));' +
        'const s = make("stop", { offset: "50%" }); out.push(s.offset.baseVal); s.offset.baseVal = 0.25; out.push(s.getAttribute("offset"), tried(() => { s.offset.baseVal = NaN; }));' +
        'return out;',
    ),
    [
      true,
      'a b',
      true,
      'c d',
      2,
      'object',
      'c d',
      '#a',
      null,
      '#c',
      '1|1|0|0',
      '2|3|57.2958|1rad',
      '2|4|9|10grad',
      '2|0|180|0.5turn',
      '3|1|0|0',
      '2|1|0|0',
      '0',
      '30',
      30,
      'auto',
      1,
      'SVGFEGaussianBlurElement',
      2,
      3,
      'SourceGraphic',
      2,
      '0%',
      '5 3',
      '7 8',
      3,
      true,
      9,
      1,
      1,
      '3',
      0.5,
      '0.25',
      'throws TypeError',
    ],
  );
});

test('SVGPoint, SVGRect and SVGMatrix are interfaces of their own, with float numbers', async () => {
  assert.deepEqual(
    await run(
      'const p = svg.createSVGPoint(); const out = [p instanceof DOMPoint, p.constructor.name, p.w, tried(() => { p.x = NaN; })];' +
        'p.y = null; out.push(p.y);' +
        'const m = svg.createSVGMatrix(); out.push(m instanceof DOMMatrix, m.multiply({ a: 3, d: 2 }).a, tried(() => m.multiply({ a: 1, m11: 5 })),' +
        ' tried(() => m.scaleNonUniform(1, 0).inverse()), tried(() => m.rotateFromVector(0, 1)), m.translate(10, 20).scale(2).e);' +
        'p.x = 2; p.y = 3; const moved = p.matrixTransform(m.translate(10, 20).scale(2)); out.push(moved.x, moved.y);' +
        'const r = svg.createSVGRect(); out.push(r instanceof DOMRect, tried(() => { r.height = NaN; }));' +
        'const box = make("rect", { width: "10", height: "10" }); out.push(box.getBBox().constructor.name, box.getCTM().constructor.name);' +
        'out.push(svg.currentTranslate === svg.currentTranslate, svg.currentTranslate.constructor.name, document.rootElement);' +
        'out.push(["SVGLength", "SVGTransform", "SVGNumber", "SVGAnimatedLength"].map((n) => tried(() => new window[n]())).join(" "));' +
        'return out;',
    ),
    [
      false,
      'SVGPoint',
      null,
      'throws TypeError',
      0,
      false,
      3,
      'throws TypeError',
      'throws InvalidStateError',
      'throws InvalidAccessError',
      10,
      14,
      26,
      false,
      'throws TypeError',
      'SVGRect',
      'SVGMatrix',
      true,
      'SVGPoint',
      null,
      'throws TypeError throws TypeError throws TypeError throws TypeError',
    ],
  );
});

test('a shape says whether a point is in its fill or its stroke, by its rule, its width, its caps and its dashes', async () => {
  assert.deepEqual(
    await run(
      'const $ = (id) => document.getElementById(id); const pts = [[150, 150], [275, 150], [250, 225], [0, 0], [275, 250]];' +
        'return [pts.map(([x, y]) => $("e").isPointInFill({ x, y })), $("o").isPointInFill(), $("o").isPointInFill({ x: NaN, y: 0 }),' +
        ' $("eo").isPointInFill({ x: 250, y: 250 }), $("nz").isPointInFill({ x: 360, y: 250 }),' +
        ' [[275, 250], [300, 200], [375, 375], [0, 0], [150, 150]].map(([x, y]) => $("e").isPointInStroke({ x, y })),' +
        ' $("d").isPointInStroke({ x: 250, y: 50 }), $("d").isPointInStroke({ x: 300, y: 100 }), $("d").isPointInStroke({ x: 250, y: 150 })];',
      '<circle id="o" r="10"/><ellipse id="e" cx="150" cy="150" rx="200" ry="100" stroke-width="100"/>' +
        '<path id="eo" d="M200,200h100v100h-100z m20,20h60v60h-60z" fill-rule="evenodd"/>' +
        '<path id="nz" d="M310,200h100v100h-100z m20,20h60v60h-60z"/>' +
        '<rect id="d" width="100" height="100" x="200" y="50" stroke-dasharray="100" stroke-width="10" fill="none"/>',
    ),
    [
      [true, true, true, false, false],
      true,
      false,
      false,
      true,
      [true, true, false, false, false],
      true,
      false,
      true,
    ],
  );
});

test("getComputedStyle answers SVG's properties for every element, from rules, style and presentation attributes", async () => {
  assert.deepEqual(
    await run(
      'const g = (el, p) => getComputedStyle(el)[p];' +
        'const d = document.getElementById("d"); const c = document.getElementById("c"); const st = document.getElementById("st"); const r = document.getElementById("r");' +
        'return [g(d, "fill"), g(d, "stroke"), g(d, "strokeWidth"), g(d, "paintOrder"), g(d, "stopColor"), "rx" in getComputedStyle(d),' +
        ' g(c, "fill"), g(c, "cx"), g(c, "r"), g(c, "strokeDasharray"), g(c, "fillOpacity"), g(c, "markerEnd"),' +
        ' g(st, "stopColor"), g(st, "stopOpacity"), g(r, "rx"), g(r, "x"), g(r, "fill")];',
      '<style>#c { fill: url(#x) green; stroke-dasharray: 10 20%; fill-opacity: 300%; marker: url(#m) } .p circle { r: 0.5em }</style>' +
        '<g class="p" style="font-size: 40px; color: blue"><circle id="c" cx="5" r="7" fill="red"/></g>' +
        '<stop id="st" style="stop-color: currentcolor; stop-opacity: 50%; color: rgb(1, 2, 3)"/><rect id="r" rx="-5" x="5%" fill="inherit"/>' +
        '</svg><div id="d" style="fill: #00f; stroke-width: 2; paint-order: stroke fill"><svg>',
    ),
    [
      'rgb(0, 0, 255)',
      'none',
      '2px',
      'stroke',
      'rgb(0, 0, 0)',
      true,
      'url("#x") rgb(0, 128, 0)',
      '5px',
      '20px',
      '10px, 20%',
      '1',
      'url("#m")',
      'rgb(1, 2, 3)',
      '0.5',
      'auto',
      '5%',
      'rgb(0, 0, 0)',
    ],
  );
});

test("a drawing's lists, enumerations and owners read as SVG 2 has them, and what a reader's language passes over has no box", async () => {
  // WPT's svg/struct/systemLanguage-parsing and -matching,
  // SVGPointList-error-handling, SVGAnimatedEnumeration-SVGMarkerElement,
  // viewBox-invalid-attribute-baseval, SVGElement.ownerSVGElement-01 and
  // currentScale-outermost
  assert.deepEqual(
    await run(
      'const tags = (v) => [...make("rect", { systemLanguage: v }).systemLanguage].join("|");' +
        'const lang = navigator.language; const shown = (el) => el.getBoundingClientRect().width > 0;' +
        'const box = (v) => { const el = make("rect", { width: 5, height: 5 }); if (v !== null) el.setAttribute("systemLanguage", v); return el; };' +
        'const points = (v) => { const el = make("polyline", { points: v }); return `${el.points.numberOfItems}:${el.getBBox().width}`; };' +
        'const sw = make("switch"); const kids = ["x-aa", null, null].map((v) => sw.appendChild(box(v)));' +
        'const m = make("marker"); m.orientType.baseVal = SVGMarkerElement.SVG_MARKER_ORIENT_AUTO_START_REVERSE;' +
        'const vb = make("svg", { viewBox: "0 0 -100 50" }).viewBox.baseVal;' +
        'const held = make("foreignObject").appendChild(document.createElementNS(NS, "svg")); const inner = held.appendChild(document.createElementNS(NS, "rect")); held.currentScale = 3;' +
        'return [tags("en ,fr,,de"), make("rect", { systemLanguage: "" }).systemLanguage.numberOfItems, make("rect").systemLanguage.numberOfItems,' +
        ' shown(box(lang)), shown(box("x-aa, " + lang + "-sub")), shown(box("x-aa")), shown(box("")), kids.map(shown).join(),' +
        ' points("1,1 7,1 4,5 2"), points("bogus 1,1 7,1"), points(",1,1 7,1"), m.orientType.baseVal, m.getAttribute("orient"),' +
        ' vb.width, vb.height, held.ownerSVGElement, inner.ownerSVGElement === held, held.currentScale];',
    ),
    [
      'en|fr||de',
      1,
      0,
      true,
      true,
      false,
      false,
      'false,true,false',
      '3:6',
      '0:0',
      '0:0',
      3,
      'auto-start-reverse',
      0,
      0,
      null,
      true,
      3,
    ],
  );
});

test("a drawing's <a> is a link by XLink's href as well, once its own is gone", async () => {
  // WPT's svg/linking/reftests/href-a-element-attr-change
  assert.deepEqual(
    await run(
      'const a = svg.querySelector("a"); const r = a.firstElementChild; const now = () => a.matches(":link") + " " + getComputedStyle(r).fill;' +
        'const out = [now()]; a.removeAttribute("href"); out.push(now()); a.removeAttributeNS("http://www.w3.org/1999/xlink", "href"); out.push(now());' +
        'return out;',
      '<style>rect { fill: rgb(255, 0, 0) } a:link rect { fill: rgb(0, 128, 0) }</style>' +
        '<a href="a.html" xlink:href="b.html"><rect width="5" height="5"/></a>',
    ),
    ['true rgb(0, 128, 0)', 'true rgb(0, 128, 0)', 'false rgb(255, 0, 0)'],
  );
});

test("a drawing's CSS animations are listed and sought as a box's are", async () => {
  // no frame of the document's samples a shape, so `getAnimations()` listed
  // one only where its style had been read (WPT's
  // clip-path-animation-svg-zoom)
  assert.deepEqual(
    await run(
      'const a = document.getAnimations(); const at = (ms) => { a[0].currentTime = ms; return getComputedStyle(a[0].effect.target).fill; };' +
        'return [a.length, a[0].animationName, a[0].effect.target.id, a[1].effect.target.id, a[0].playState, at(500), at(250)];',
      '<style>@keyframes k { from { fill: rgb(0, 0, 0) } to { fill: rgb(200, 100, 0) } } #a, #b { animation: k 1s linear paused }</style>' +
        '<g id="b"><rect id="a" width="5" height="5"/></g>',
    ),
    [2, 'k', 'b', 'a', 'paused', 'rgb(100, 50, 0)', 'rgb(50, 25, 0)'],
  );
});

test('currentcolor is inherited as a keyword by a paint, and marker reads as its three', async () => {
  // CSS Color 4, 9.2; WPT's stop-color-inheritance-currentcolor and
  // marker-computed
  assert.deepEqual(
    await run(
      'const g = (id, p) => getComputedStyle(document.getElementById(id))[p];' +
        'const a = document.getElementById("a"); a.style.marker = "url(#m)"; const both = g("a", "marker");' +
        'a.style.markerMid = "none"; const items = [...getComputedStyle(a)];' +
        'return [g("st", "stopColor"), g("c", "fill"), g("c", "stroke"), g("e", "fill"), both, g("a", "marker"), g("c", "marker"), items.includes("marker")];',
      '<g color="red"><linearGradient stop-color="currentcolor"><stop id="st" stop-color="inherit" color="green"/></linearGradient>' +
        '<g fill="currentcolor" stroke="url(#x) currentcolor"><circle id="c" color="blue"/><g fill="lime"><circle id="e" color="blue"/></g></g></g>' +
        '<path id="a"/>',
    ),
    [
      'rgb(0, 128, 0)',
      'rgb(0, 0, 255)',
      'url("#x") rgb(0, 0, 255)',
      'rgb(0, 255, 0)',
      'url("#m")',
      '',
      'none',
      false,
    ],
  );
});

test('a var() that comes to a bare number is a length of an attribute in quirks mode alone', async () => {
  // WPT's svg/styling/css-var-on-length-attributes-quirk
  for (const [doctype, ink] of [
    ['', '#00aa00'],
    ['<!doctype html>', '#ffffff'],
  ]) {
    const page = await scriptedPage(
      '<style>svg{display:block} rect{--w:20}</style><svg width="40" height="10">' +
        '<rect width="var(--w)" height="10" fill="#00aa00"/></svg>' +
        '<script>console.log("mode", document.compatMode)</script>',
      5000,
      {},
      1,
      doctype,
    );
    try {
      const mode = await page.until('mode');
      assert.equal(mode, doctype ? 'CSS1Compat' : 'BackCompat');
      await act();
      await expectPixel(page.result.ctx, 10, 5, ink, { message: mode });
    } finally {
      page.result.unmount();
    }
  }
});

test('an SVG document is drawn and measured at its currentScale, moved by its currentTranslate, and an <svg> in a page keeps them and is drawn as it was', async () => {
  // SVG 2, 5.15.1; WPT's svg/struct/reftests/currentScale
  const drawn = async (
    props: Record<string, unknown>,
    wrap: (svg: string) => string,
  ) => {
    const logs: string[] = [];
    const result = await renderX11(
      h(Html, {
        source: wrap(
          '<svg xmlns="http://www.w3.org/2000/svg" id="s" width="200" height="200" style="display:block"><rect id="r" width="80" height="80" fill="#00ff00"/>' +
            '<script>addEventListener("load", function () { const s = document.getElementById("s"), r = document.getElementById("r");' +
            's.currentScale = 0.5; s.currentTranslate.x = 100;' +
            'const b = r.getBoundingClientRect();' +
            'console.log("out" + JSON.stringify([s.currentScale, b.x, b.y, b.width, document.elementFromPoint(120, 20).id, document.elementFromPoint(20, 20).id])); });</script></svg>',
        ),
        partial: false,
        baseUrl: 'https://example.test/',
        scripts: { log: (_: string, text: string) => void logs.push(text) },
        ...props,
      }),
      { width: 200, height: 200, fonts: FONTS! },
    );
    const said = () => logs.find((l) => l.startsWith('out'));
    await waitFor(() => assert.ok(said(), logs.join('\n')));
    await act();
    return { result, out: JSON.parse(said()!.slice(3)) };
  };
  const own = await drawn({ contentType: 'image/svg+xml' }, (svg) => svg);
  assert.deepEqual(own.out, [0.5, 100, 0, 40, 'r', 's']);
  await expectPixel(own.result.ctx, 120, 20, '#00ff00');
  await expectPixel(own.result.ctx, 20, 20, '#ffffff', {
    message: 'not where it was',
  });
  await expectPixel(own.result.ctx, 150, 20, '#ffffff', {
    message: 'half its size',
  });
  own.result.unmount();
  // in HTML it is the page's magnification, which it does not set: Firefox
  // and Safari draw it as it was (currentScale-change-repaint, down since
  // #4451, which zoomed it)
  const inline = await drawn(
    {},
    (svg) => `<!doctype html><body style="margin:0">${svg}</body>`,
  );
  assert.deepEqual(inline.out, [0.5, 0, 0, 80, 's', 'r']);
  await expectPixel(inline.result.ctx, 70, 70, '#00ff00');
  await expectPixel(inline.result.ctx, 120, 20, '#ffffff');
  inline.result.unmount();
});

test("a drawing's script says whether it is async, as an HTML one does", async () => {
  // WPT's svg/interact/scripted/async-04, down since a drawing's <script> is
  // an SVGScriptElement (#4463)
  const page = await scriptedPage(
    '<svg><script id="s" async href="data:text/javascript,"></script><script id="p" href="data:text/javascript,"></script></svg>' +
      '<script>addEventListener("load", () => { const s = document.getElementById("s"), p = document.getElementById("p");' +
      ' const out = [s.async, p.async]; s.removeAttribute("async"); out.push(s.async);' +
      ' s.async = true; out.push(s.getAttribute("async"));' +
      ' console.log("out", JSON.stringify(out)); });</script>',
  );
  assert.deepEqual(JSON.parse(await page.until('out')), [
    true,
    false,
    false,
    '',
  ]);
  page.result.unmount();
});

test("getComputedStyle reads SVG's properties as the element's animations run them, each frame worked out against the parent and the units as they are now", async () => {
  // Web Animations 1, 5.3.3: an animation of fill-opacity, flood-color, d
  // or stroke-dasharray read as nothing ran, since no computed style keeps
  // SVG's properties and what `svgComputed` read had no animation in it. A
  // frame of `inherit` or in `em` follows its parent as it changes, an
  // opacity is clamped, a colour runs premultiplied, a path number by
  // number, a dash array as a repeatable list, a keyword at the half-way
  // point, `add` onto what is under it, and an important declaration over
  // all of it (WPT's web-animations/responsive d, opacity, strokeDasharray,
  // css-animations svg-color-visited-currentcolor and the
  // animation-types per-property tests)
  assert.deepEqual(
    await run(
      'const $ = (id) => document.getElementById(id); const g = (id, p) => getComputedStyle($(id))[p];' +
        'const at = (id, frames, t, opts) => { const a = $(id).animate(frames, opts || 10); a.pause(); a.currentTime = t; return a; };' +
        'const out = [];' +
        '$("p").style.fillOpacity = "1"; at("c", [{ fillOpacity: "inherit" }, { fillOpacity: "0.5" }], 5); out.push(g("c", "fillOpacity"));' +
        '$("p").style.fillOpacity = "0.25"; out.push(g("c", "fillOpacity")); $("p").style.fillOpacity = "-0.5"; out.push(g("c", "fillOpacity"));' +
        'at("c", [{ floodColor: "rgb(255, 0, 0)" }, { floodColor: "rgb(0, 0, 255)" }], 5); out.push(g("c", "floodColor"));' +
        'at("c", [{ stopColor: "rgba(255, 0, 0, 0.4)" }, { stopColor: "rgba(0, 0, 255, 0.8)" }], 5); out.push(g("c", "stopColor"));' +
        '$("p").style.d = "path(\'M 0 0 H 100\')"; at("pa", [{ d: "inherit" }, { d: "path(\'M 0 0 H 200\')" }], 5);' +
        '$("p").style.d = "path(\'M 0 0 H 400\')"; out.push(g("pa", "d"));' +
        '$("p").style.fontSize = "10px"; at("pa", [{ strokeDasharray: "10em 10em" }, { strokeDasharray: "10em 10em" }], 5); out.push(g("pa", "strokeDasharray"));' +
        '$("p").style.fontSize = "20px"; out.push(g("pa", "strokeDasharray"));' +
        'at("r", [{ strokeDasharray: "8, 16, 4" }, { strokeDasharray: "4, 8, 12, 16" }], 5); out.push(g("r", "strokeDasharray"));' +
        '$("r").style.strokeWidth = "2px"; at("r", [{ strokeWidth: "1px" }, { strokeWidth: "3px" }], 5, { duration: 10, composite: "add" }); out.push(g("r", "strokeWidth"));' +
        'const rule = at("r", [{ fillRule: "evenodd" }, { fillRule: "nonzero" }], 4); out.push(g("r", "fillRule")); rule.currentTime = 5; out.push(g("r", "fillRule"));' +
        'at("i", [{ fillOpacity: "0" }, { fillOpacity: "1" }], 5); out.push(g("i", "fillOpacity"), g("fl", "floodColor"));' +
        'return out;',
      '<style>@keyframes flood { from, to { flood-color: currentColor } } #fl { color: rgb(0, 255, 0); animation: flood 1s paused }</style>' +
        '<g id="p"><circle id="c"/><path id="pa"/></g><rect id="r"/><rect id="i" style="fill-opacity: 0.2 !important"/>' +
        '<filter><feFlood id="fl"/></filter>',
    ),
    [
      '0.75',
      '0.375',
      '0.25',
      'rgb(128, 0, 128)',
      'rgba(85, 0, 170, 0.6)',
      'path("M 0 0 H 300")',
      '100px, 100px',
      '200px, 200px',
      '6px, 12px, 8px, 12px, 10px, 6px, 10px, 16px, 4px, 8px, 14px, 10px',
      '4px',
      'evenodd',
      'nonzero',
      '0.2',
      'rgb(0, 255, 0)',
    ],
  );
});

test("getComputedStyle reads SVG's properties as their CSS transitions run them, a keyword half-way under allow-discrete and a colour of its own space in Oklab", async () => {
  // CSS Transitions 1, 3: a change of fill or fill-rule read as nothing
  // ran, since no computed style keeps SVG's properties. A transition starts
  // from what a page read before the change, as the interpolation tests
  // read it, runs a colour premultiplied, in Oklab where either end is no
  // legacy sRGB colour (CSS Color 4, 12.4), and a keyword only under
  // allow-discrete, where it goes over half-way (WPT's fill-interpolation
  // and the *-no-interpolation tests of fill-rule, clip-rule and their kin)
  assert.deepEqual(
    await run(
      'const r = document.getElementById("r"); const g = (p) => getComputedStyle(r)[p]; const out = [];' +
        'const go = (p, from, to, at, discrete) => { r.style[p] = from; g(p);' +
        ' r.style.transition = "none"; r.style.transitionDuration = "100s"; r.style.transitionDelay = (-at * 100) + "s";' +
        ' r.style.transitionTimingFunction = "linear"; r.style.transitionProperty = p.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase());' +
        ' if (discrete) r.style.transitionBehavior = "allow-discrete"; r.style[p] = to; out.push(g(p)); r.style.transition = ""; };' +
        'go("fill", "rgb(0, 0, 0)", "rgb(255, 255, 255)", 0.5); go("fill", "rgb(0 0 0)", "color(srgb 1 1 1)", 0.3);' +
        'go("fillRule", "nonzero", "evenodd", 0.4, true); go("clipRule", "nonzero", "evenodd", 0.6, true);' +
        'go("fillRule", "evenodd", "nonzero", 0.4); return out;',
      '<rect id="r"/>',
    ),
    ['rgb(128, 128, 128)', 'oklab(0.3 0 0)', 'nonzero', 'evenodd', 'nonzero'],
  );
});

test("a path's d in a rule or its style is the outline its length and points are of, over its attribute", async () => {
  // SVG 2, 9.3.2: `d` is a property, and its attribute a presentation
  // attribute under every rule. The drawing went by it, and the outline a
  // page measured by the attribute alone, so a path whose `d` is in its
  // `style` was 0 long, and one with both was its attribute's length
  // (WPT's SVGPathElement.getTotalLength-01, getPointAtLength-04)
  assert.deepEqual(
    await run(
      'const len = (id) => document.getElementById(id).getTotalLength();' +
        'const at = document.getElementById("s1").getPointAtLength(150);' +
        'return [len("s1"), len("s2"), len("s3"), len("s4"), at.x, at.y, tried(() => document.getElementById("s4").getPointAtLength(1))];',
      '<style>#s2 { d: path("M 0 0 t 0 100") } #s4 { d: none }</style>' +
        '<path id="s1" style="display: none; d: path(\'M0,0L100,0L100,100\')"/>' +
        '<path id="s2" d="M 110,10 l 80,80 v -80 h -40" style="display: none"/>' +
        '<path id="s3" d="M 0 0 h 30" style="d: var(--nothing, path(\'M 0 0 h 70\'))"/>' +
        '<path id="s4" d="M 0 0 h 30"/>',
    ),
    [200, 100, 70, 0, 100, 50, 'throws InvalidStateError'],
  );
});

test("a shape's length and its points are its outline's in no document as much as in one, and an empty one has no point", async () => {
  // SVG 2, 4.6.4: a shape a page made and put nowhere has an outline of its
  // attributes, which every engine measures, where this answered 0 and the
  // origin; a rectangle, a circle or an ellipse of no size has no path, so
  // getPointAtLength throws InvalidStateError, as it did for a path alone;
  // and getTotalLength is a `float` (WPT's getPointAtLength-03 and -05 and
  // getTotalLength-01)
  assert.deepEqual(
    await run(
      'const free = (tag, attrs) => { const el = document.createElementNS(NS, tag); for (const k in attrs) el.setAttribute(k, attrs[k]); return el; };' +
        'const p = free("path", { d: "M0,0L100,0L100,100", pathLength: "1000" }); const r = free("rect", { width: "200", height: "300" });' +
        'const c = free("circle", { r: "10" }); const at = r.getPointAtLength(300);' +
        'const empty = ["path", "rect", "circle", "ellipse"].map((t) => tried(() => free(t, {}).getPointAtLength(1)));' +
        'const drawn = ["rect", "circle", "ellipse"].map((t) => tried(() => make(t, {}).getPointAtLength(1)));' +
        'const line = make("rect", { height: "50" }).getPointAtLength(10);' +
        'const odd = make("path", { d: "M50,100l0,0l0,-50l100,0l86.3325,122.665z" });' +
        'return [p.getTotalLength(), r.getTotalLength(), at.x, at.y, Math.round(c.getTotalLength()), ...empty, ...drawn, line.x, line.y, odd.getTotalLength(), free("rect", {}).getTotalLength()];',
    ),
    [
      200,
      1000,
      200,
      100,
      63,
      'throws InvalidStateError',
      'throws InvalidStateError',
      'throws InvalidStateError',
      'throws InvalidStateError',
      'throws InvalidStateError',
      'throws InvalidStateError',
      'throws InvalidStateError',
      0,
      10,
      500,
      0,
    ],
  );
});

test('getScreenCTM goes through the CSS transforms around an <svg> and its own, from its content box', async () => {
  // SVG 2, 8.10: the screen CTM is from user units to the document's, so
  // through every CSS transform from the <svg> up, from where its drawing
  // is, inside its padding. It went from the corner of the box around
  // where the <svg> was drawn, through no matrix, so a scaled or padded
  // drawing read 1 and where nothing is drawn, and so did a shape's
  // getBoundingClientRect (WPT's SVGGraphicsElement.getScreenCTM)
  assert.deepEqual(
    await run(
      'document.body.style.margin = "0";' +
        'const wrap = document.createElement("div"); wrap.style.cssText = "position: absolute; left: 0; top: 0; transform: scale(2, 1); transform-origin: 0 0";' +
        'document.body.append(wrap); wrap.append(svg);' +
        'svg.style.cssText = "display: block; padding-left: 10px; transform: scale(0.5); transform-origin: 0 0";' +
        'const m = svg.getScreenCTM(); const r = make("rect", { x: "20", y: "20", width: "10", height: "10" }); const b = r.getBoundingClientRect();' +
        'const t = make("rect", { width: "200", height: "100" }); svg.setAttribute("viewBox", "0 0 400 200"); const v = t.getScreenCTM();' +
        'return [m.a, m.b, m.c, m.d, m.e, m.f, b.x, b.y, b.width, b.height, v.a, v.d, v.e];',
    ),
    [1, 0, 0, 0.5, 10, 0, 30, 10, 10, 5, 0.5, 0.25, 10],
  );
});

test("an SVG element's presentation attributes are the properties SVG 2 names, on the elements it names them on", async () => {
  // SVG 2, 6.6: `filter`, `mask`, `overflow`, `transform-origin`,
  // `white-space` and the rest are presentation attributes on every SVG
  // element; `transform` is spelled `gradientTransform` on a gradient and
  // `patternTransform` on a pattern; `width` and `height` are on a
  // rectangle, an image and a foreignObject, and an `<svg>` only where it is
  // the outermost one (svgwg#1057); and an animation element's `fill` is
  // SMIL's. Each read the computed value of before, and WPT's
  // presentation-attributes tests found which
  assert.deepEqual(
    await run(
      'const g = (el, p) => getComputedStyle(el).getPropertyValue(p);' +
        'const a = make("g", { filter: "url(#f)", mask: "url(#m)", transform: "scale(2)", "transform-origin": "1 2", overflow: "scroll", "white-space": "pre" });' +
        'const t = make("text", { "baseline-shift": "3", "text-overflow": "ellipsis", "font-size-adjust": "0.5", "glyph-orientation-vertical": "90" });' +
        'const lg = make("linearGradient", { gradientTransform: "scale(2)" }); const wrong = make("linearGradient", { transform: "scale(2)" });' +
        'const pt = make("pattern", { patternTransform: "translate(3 4)" });' +
        'const r = make("rect", { width: "7", height: "50%" }); const i = make("svg", { width: "7", height: "8" });' +
        'const an = make("animate", { fill: "freeze" }); const gf = make("g", { fill: "blue" });' +
        'return [g(a, "filter"), g(a, "mask"), g(a, "transform"), g(a, "transform-origin"), g(a, "overflow"), g(a, "white-space"),' +
        ' g(t, "baseline-shift"), g(t, "text-overflow"), g(t, "font-size-adjust"), g(t, "glyph-orientation-vertical"),' +
        ' g(lg, "transform"), g(wrong, "transform"), g(pt, "transform"), g(r, "width"), g(r, "height"), g(i, "width"), g(i, "height"),' +
        ' g(an, "fill"), g(gf, "fill"), g(svg, "width")];',
    ),
    // a transform resolves to the matrix it comes to, as an element of a
    // drawing has a reference box to resolve against, as in Chrome
    [
      'url("#f")',
      'url("#m")',
      'matrix(2, 0, 0, 2, 0, 0)',
      '1px 2px',
      'scroll',
      'pre',
      '3px',
      'ellipsis',
      '0.5',
      '90deg',
      'matrix(2, 0, 0, 2, 0, 0)',
      'none',
      'matrix(1, 0, 0, 1, 3, 4)',
      // the used size, as the rectangle is drawn (WPT's height-computed)
      '7px',
      '50px',
      'auto',
      'auto',
      'rgb(0, 0, 0)',
      'rgb(0, 0, 255)',
      '200px',
    ],
  );
});

test('what a drawing does not render has no client rect, no visibility and no focus, and an SVG document with no body has its root active', async () => {
  // CSSOM View, `getClientRects`, and SVG 2, 15.6: an element in a <defs>
  // or a <mask>, or in what is `display: none`, was measured where it would
  // be drawn (WPT's svg-geometry-apis-in-non-rendered-elements)
  const out = await run(
    'const r = []; for (const id of ["shown", "defs", "mask", "grad", "none", "hidden"]) {' +
      ' const el = document.getElementById(id); el.focus();' +
      ' r.push([id, el.getClientRects().length, el.getBoundingClientRect().width,' +
      '  el.checkVisibility(), document.activeElement === el]); }' +
      ' const doc = new DOMParser().parseFromString("<svg xmlns=\'" + NS + "\'/>", "image/svg+xml");' +
      ' r.push(doc.activeElement === doc.documentElement); return r;',
    '<rect id="shown" tabindex="0" width="10" height="10"/>' +
      '<defs><rect id="defs" tabindex="0" width="10" height="10"/></defs>' +
      '<mask><rect id="mask" tabindex="0" width="10" height="10"/></mask>' +
      '<linearGradient><rect id="grad" tabindex="0" width="10" height="10"/></linearGradient>' +
      '<g display="none"><g><rect id="none" tabindex="0" width="10" height="10"/></g></g>' +
      '<g visibility="hidden"><rect id="hidden" width="10" height="10"/></g>',
  );
  assert.deepEqual(out, [
    ['shown', 1, 10, true, true],
    ['defs', 0, 0, false, false],
    ['mask', 0, 0, false, false],
    ['grad', 0, 0, false, false],
    ['none', 0, 0, false, false],
    // hidden, and it has a box all the same
    ['hidden', 1, 10, true, false],
    true,
  ]);
});

test("an <svg> a foreignObject holds is an outermost one, placed through the object's screen CTM", async () => {
  // SVG 2, 5.1.2: what a foreignObject holds is HTML, and an <svg> in it
  // is an outermost one, whose drawing starts inside its padding, through
  // the matrices down to the object. It was taken for an <svg> nested in
  // the drawing around the object, at the drawing's corner (WPT's
  // SVGGraphicsElement-padding)
  assert.deepEqual(
    await run(
      'document.body.style.margin = "0"; svg.style.display = "block";' +
        'const m = document.getElementById("in").getScreenCTM(), r = document.getElementById("r").getScreenCTM();' +
        'return [m.a, m.e, m.f, r.e, r.f];',
      '<g transform="translate(20 0)"><foreignObject x="10" y="5" width="100" height="100">' +
        '<svg xmlns="http://www.w3.org/2000/svg" id="in" width="50" height="50" style="padding-left: 4px; display: block">' +
        '<rect id="r" x="3" y="2" width="5" height="5" transform="translate(1 1)"/></svg></foreignObject></g>',
    ),
    [1, 34, 5, 35, 6],
  );
});

test("what a foreignObject holds is offset from the object's corner, in its user units", async () => {
  // WPT's svg/extensibility/foreignObject/containing-block: each read 0
  assert.deepEqual(
    await run(
      'const at = (id) => { const e = document.getElementById(id); return [e.offsetLeft, e.offsetTop, e.offsetWidth, e.offsetHeight, e.clientWidth]; };' +
        'return [at("a"), at("b"), at("c"), at("d"), document.getElementById("c").offsetParent && document.getElementById("c").offsetParent.id];',
      '<g transform="scale(2)"><foreignObject id="o" x="10" y="5" width="100" height="100">' +
        '<div id="a" style="margin:5px;border:1px solid;width:50px;height:20px"></div>' +
        '<div id="b" style="position:relative;left:6px;width:50px;height:20px"><i id="c" style="position:absolute;left:3px;top:4px;width:5px;height:6px"></i></div>' +
        '<div id="d" style="position:fixed;left:6px;top:5px;width:50px;height:20px"></div>' +
        '</foreignObject></g>',
    ),
    [
      [5, 5, 52, 22, 50],
      [6, 32, 50, 20, 50],
      [3, 4, 5, 6, 5],
      [6, 5, 50, 20, 50],
      'b',
    ],
  );
});

test('a shape in no document has a CTM and a screen CTM of its own transform, each an SVGMatrix', async () => {
  // SVG 2, 8.10: a graphics element's CTM is of the transforms down to
  // it, and one in no document has no viewport above it, so both are its
  // own `transform`, an SVGMatrix as every engine answers; this answered
  // null for both (WPT's SVGGraphicsElement.svg)
  assert.deepEqual(
    await run(
      'const r = document.createElementNS(NS, "rect"); r.setAttribute("transform", "translate(3 4) scale(2)");' +
        'const c = r.getCTM(), s = r.getScreenCTM(), b = document.createElementNS(NS, "rect").getCTM();' +
        'return [c instanceof SVGMatrix, s instanceof SVGMatrix, c.a, c.e, c.f, s.d, s.e, s.f, b.a, b.e];',
    ),
    [true, true, 2, 3, 4, 2, 3, 4, 1, 0],
  );
});

test("isPointInStroke goes by a stroke's joins, its miter limit, its caps at a dash's ends and a stroke that does not scale", async () => {
  // SVG 2, 13.5 and 13.6: a join is a miter while the limit allows it and
  // a bevel past it, a dash ends as its cap says, and a non-scaling
  // stroke's width is the screen's. Every join was round and a dash's end
  // too, and a stroke's width was its user units' (WPT's
  // isPointInStroke-01 and -02)
  assert.deepEqual(
    await run(
      'const at = (id, x, y) => document.getElementById(id).isPointInStroke({ x, y });' +
        'return [at("bevel", 110, 320), at("bevel", 113, 320), at("miter", 123, 320), at("miter", 147, 320),' +
        ' at("round", 114, 320), at("round", 116, 320), at("dash", 10.4, 50), at("dash", 9.6, 50), at("square", 24, 60), at("square", 26, 60),' +
        ' at("thin", 9.975, 20), at("thin", 9.9, 20)];',
      '<polygon id="bevel" points="10,300 110,320 10,340" fill="none" stroke="black" stroke-width="10"/>' +
        '<polygon id="miter" points="20,300 120,320 20,340" fill="none" stroke="black" stroke-width="10" stroke-miterlimit="10"/>' +
        '<polygon id="round" points="10,300 110,320 10,340" fill="none" stroke="black" stroke-width="10" stroke-linejoin="round"/>' +
        '<line id="dash" x1="0" y1="50" x2="100" y2="50" stroke="black" stroke-width="4" stroke-dasharray="10 10"/>' +
        '<line id="square" x1="0" y1="60" x2="20" y2="60" stroke="black" stroke-width="10" stroke-linecap="square"/>' +
        '<g transform="scale(10)"><circle id="thin" cx="20" cy="20" r="10" fill="none" stroke="black" stroke-width="1" vector-effect="non-scaling-stroke"/></g>',
    ),
    [
      true,
      false,
      true,
      false,
      true,
      false,
      false,
      true,
      true,
      false,
      true,
      false,
    ],
  );
});

test("el.style keeps an SVG property's value canonical, and none it does not take", async () => {
  assert.deepEqual(
    await run(
      'const e = document.createElement("div"); const set = (p, v) => { e.style[p] = ""; e.style[p] = v; return e.style[p]; };' +
        'return [set("cx", "0"), set("cx", "10"), set("rx", "auto"), set("r", "-1px"), set("stopColor", "#ffffff"), set("stopColor", "currentcolor"),' +
        ' set("stroke", "rgb(0 128 0)"), set("stroke", "green"), set("stroke", "auto"), set("fillOpacity", "-100%"), set("fillOpacity", "1."),' +
        ' set("paintOrder", "markers fill stroke"), set("paintOrder", "normal stroke"), set("strokeDasharray", "10pt 20% 30pc 40in"),' +
        ' set("strokeWidth", "calc(2 + 1)"), set("strokeDashoffset", "40Q"), set("marker", "url(#a)"), e.style.markerMid, "cx" in e.style];',
    ),
    [
      '0px',
      '',
      'auto',
      '',
      'rgb(255, 255, 255)',
      'currentcolor',
      'rgb(0, 128, 0)',
      'green',
      '',
      '-1',
      '',
      'markers',
      '',
      '10pt, 20%, 30pc, 40in',
      'calc(3)',
      '40q',
      'url("#a")',
      'url("#a")',
      true,
    ],
  );
});

test("a chart library's page sets its geometry through baseVal and reads it back, as d3 and draw.io do", async () => {
  // what d3-zoom, draw.io's graph view and a chart's axis do with a drawing:
  // place marks through `x.baseVal.value`, move a group through its
  // transform list and consolidate it, size the drawing through its
  // viewBox, and turn a pointer's point into the drawing's units
  assert.deepEqual(
    await run(
      'const bars = []; for (let i = 0; i < 4; i++) { const r = make("rect"); r.x.baseVal.value = i * 30; r.width.baseVal.value = 20;' +
        ' r.height.baseVal.newValueSpecifiedUnits(SVGLength.SVG_LENGTHTYPE_PERCENTAGE, 25 * (i + 1)); bars.push(r); }' +
        'const g = make("g"); bars.forEach((r) => g.appendChild(r));' +
        'const list = g.transform.baseVal; const move = svg.createSVGTransform(); move.setTranslate(10, 5); list.appendItem(move);' +
        'const zoom = svg.createSVGTransform(); zoom.setScale(2, 2); list.appendItem(zoom);' +
        'const placed = bars.map((r) => [r.getAttribute("x"), r.getAttribute("height"), r.height.baseVal.value]);' +
        'const attr = g.getAttribute("transform"); const one = list.consolidate();' +
        'svg.viewBox.baseVal.width = 400; svg.viewBox.baseVal.height = 200;' +
        'const pt = svg.createSVGPoint(); pt.x = 50; pt.y = 20; const local = pt.matrixTransform(g.getCTM().inverse());' +
        'return [placed, attr, g.getAttribute("transform"), one.matrix.a, one.matrix.e, svg.getAttribute("viewBox"),' +
        ' [local.x, local.y].map((n) => Math.round(n * 100) / 100), bars[3].getBBox().width];',
    ),
    [
      [
        ['0', '25%', 25],
        ['30', '50%', 50],
        ['60', '75%', 75],
        ['90', '100%', 100],
      ],
      'translate(10 5) scale(2 2)',
      'matrix(2 0 0 2 10 5)',
      2,
      10,
      '0 0 400 200',
      // the viewBox written is in what `getCTM` answers, as Chromium and
      // WebKit have it; Firefox writes no viewBox where there was none
      [45, 17.5],
      20,
    ],
  );
});

test("a shape's box and its used size are the ones its rules, its style and its attributes come to", async () => {
  const out = await run(
    'const at = (id) => document.getElementById(id);' +
      'const box = (id) => { const b = at(id).getBBox(); return [b.x, b.y, b.width, b.height]; };' +
      'const size = (id) => { const c = getComputedStyle(at(id)); return [c.width, c.height, c.pointerEvents]; };' +
      'at("g").style.pointerEvents = "visibleFill";' +
      'return [box("r"), box("g"), at("r").getCTM().a, size("r"), size("f"), size("none"),' +
      ' getComputedStyle(at("g")).pointerEvents, at("g").style.pointerEvents];',
    '<style>#r { width: 50%; height: 2em; font-size: 10px; x: 5px; transform: scale(3) }' +
      ' #f { width: 40px; height: 25% }</style>' +
      '<rect id="r" width="1" height="1" transform="scale(2)"/>' +
      '<g id="g"><rect style="width:30px;height:calc(10px + 5px)"/></g>' +
      '<foreignObject id="f"></foreignObject>' +
      '<rect id="none" width="-5" height="7"/>',
  );
  assert.deepEqual(out, [
    [5, 0, 100, 20],
    [0, 0, 30, 15],
    3,
    ['100px', '20px', 'auto'],
    ['40px', '25px', 'auto'],
    ['0px', '7px', 'auto'],
    'visiblefill',
    'visiblefill',
  ]);
});

test('a computed `d` is absolute, `23.` is no number, and a move alone is a point', async () => {
  // WPT's svg/path/property/serialization.svg and d-interpolation-*.svg, and
  // svg/path/parsing's number-error-trailing-decimal, number-exponent and
  // moveto-absolute; and svg/styling/invalidation/attribute-style-invalidation
  assert.deepEqual(
    await run(
      'const path = (d) => make("path", { d });' +
        'const d = (text) => { const p = make("path"); p.style.d = text; return [p.style.d, getComputedStyle(p).d].join(" | "); };' +
        'const out = [d("path(\'m 10 20 q 30 60 40 50 h 5 z l 1 2 a 3 4 0 1 0 5 6\')"), d("path(\'M 0 0 L 23. 4\')"), getComputedStyle(path("m 1 2 l 3 4")).d];' +
        'const p = make("path"); const a = p.animate([{ d: "path(\'m 0 0 l 10 10\')" }, { d: "path(\'M 20 20 L 40 60\')" }], 1000); a.pause(); a.currentTime = 500; out.push(getComputedStyle(p).d);' +
        'const arc = make("path").animate([{ d: "path(\'M 0 0 A 1 1 0 1 0 5 5\')" }, { d: "path(\'M 0 0 A 1 1 0 0 1 5 5\')" }], 1000); arc.pause(); arc.currentTime = 250; out.push(getComputedStyle(arc.effect.target).d);' +
        'const by = make("rect", { "data-w": "7" }); by.style.strokeWidth = "attr(data-w px)"; out.push(getComputedStyle(by).strokeWidth); by.setAttribute("data-w", "9"); out.push(getComputedStyle(by).strokeWidth);' +
        'const at = (text) => { const q = path(text); const e = q.getPointAtLength(q.getTotalLength()); return [Math.round(e.x), Math.round(e.y)].join(); };' +
        'out.push(at("M 10,10 L 50,50 L 23.,100"), at("M0 0L15. 20"), at("M0 0 1.5.5"), at("M 1e+2,2e+1"), at("m5-6"), tried(() => at("")), tried(() => at("L 1 2")));' +
        'return out;',
    ),
    [
      'path("m 10 20 q 30 60 40 50 h 5 Z l 1 2 a 3 4 0 1 0 5 6") | path("M 10 20 Q 40 80 50 70 H 55 Z L 11 22 A 3 4 0 1 0 16 28")',
      ' | none',
      'path("M 1 2 L 4 6")',
      'path("M 10 10 L 25 35")',
      // a flag between 1 and 0 is set, and an attr() is the attribute's
      'path("M 0 0 A 1 1 0 1 1 5 5")',
      '7px',
      '9px',
      '50,50',
      '0,0',
      '2,1',
      '100,20',
      '5,-6',
      'throws InvalidStateError',
      'throws InvalidStateError',
    ],
  );
});

test("a drawing's attributes keep SVG's case, for a script, a selector and a copy", async () => {
  // HTML 13.2.6.1, "adjust SVG attributes": the parser kept them in lower
  // case, so `getAttribute('viewBox')` was null and `setAttribute` made a
  // second one beside it (html5lib's tests11, WPT's
  // repeatcount-attribute-mutation); and a clone of what only its place says
  // is SVG's was an unknown HTML element
  assert.deepEqual(
    await run(
      'const g = document.getElementById("g"), $ = (q) => document.querySelectorAll(q).length;' +
        'const r = [g.getAttribute("viewBox"), g.getAttribute("viewbox"), g.getAttributeNames().join()];' +
        'g.setAttribute("preserveAspectRatio", "none"); g.removeAttribute("viewBox");' +
        'r.push(g.outerHTML);' +
        'g.setAttribute("viewBox", "0 0 5 5");' +
        'r.push($("svg[viewBox]"), $(\'svg[viewBox="0 0 5 5"]\'), $("[viewBox$=\'9 9\']"), getComputedStyle(g).opacity);' +
        'const c = document.getElementById("a").cloneNode(false), f = document.getElementById("f").cloneNode(true);' +
        'r.push(c instanceof SVGElement, c.namespaceURI === NS, c.getAttribute("repeatCount"), f.firstElementChild.getAttribute("stdDeviation"));' +
        'const m = document.getElementById("m"); r.push(m.getAttribute("definitionURL"), document.getElementById("d").getAttribute("viewbox"));' +
        'return r;',
      '<style>svg[viewBox$="5 5"] { opacity: 0.5 }</style>' +
        '<svg id="g" viewBox="0 0 9 9" preserveaspectratio="xMinYMin"></svg>' +
        '<animate id="a" REPEATCOUNT="2"/><filter id="f"><feGaussianBlur stddeviation="3"/></filter></svg>' +
        '<math><mi id="m" definitionurl="u" viewbox="1">x</mi></math><div id="d" viewBox="2"></div><svg>',
    ),
    [
      '0 0 9 9',
      null,
      'id,viewBox,preserveAspectRatio',
      '<svg id="g" preserveAspectRatio="none"></svg>',
      1,
      1,
      0,
      '0.5',
      true,
      true,
      '2',
      '3',
      'u',
      '2',
    ],
  );
});

test("a drawing's <script> is SVG's, and XLink's href stays beside one in no namespace", async () => {
  // WPT's svg/linking/scripted href-script-element-markup and
  // xlink-href-compat: a parsed one was an HTMLScriptElement, with no
  // animated `href`; and an `href` set in no namespace took the place of one
  // XLink's has with no prefix
  assert.deepEqual(
    await run(
      'const s = document.getElementById("sc"); const X = "http://www.w3.org/1999/xlink";' +
        'const out = [s instanceof SVGElement, s.constructor.name, s.href.baseVal, [...document.scripts].includes(s), document.querySelector("script#sc") === s, s.type, s.fetchPriority];' +
        'const a = make("a"); a.setAttributeNS(X, "href", "x"); out.push(a.href.baseVal);' +
        'a.setAttributeNS(null, "href", "n"); out.push(a.href.baseVal, a.getAttributeNS(X, "href"), a.getAttributeNS(null, "href"), a.attributes.length);' +
        'a.removeAttributeNS(null, "href"); out.push(a.href.baseVal, a.hasAttributeNS(X, "href"), a.hasAttributeNS(null, "href"));' +
        'a.removeAttributeNS(X, "href"); out.push(a.href.baseVal, a.attributes.length); return out;',
      '<script id="sc" type="text/none" href="a.js"></script></svg><svg>',
    ),
    [
      true,
      'SVGScriptElement',
      'a.js',
      false,
      true,
      'text/none',
      'auto',
      'x',
      'n',
      'x',
      'n',
      2,
      'x',
      true,
      false,
      '',
      0,
    ],
  );
});

test("a shape's side that inherits reads as its parent's, and what a drawing never draws reads as it computes", async () => {
  // WPT's css-viewport/zoom/svg-computed-style and svg/render/foreignObject-
  // in-non-rendered-getComputedStyle: each read 0px
  const out = await run(
    'const at = (id) => document.getElementById(id);' +
      'const size = (id) => { const c = getComputedStyle(at(id)); return [c.width, c.height]; };' +
      'at("r").ownerSVGElement.style.width = "9px";' +
      'return [size("r"), size("f")];',
    '<rect id="r" width="200" height="100" style="width: inherit"/>' +
      '<pattern><foreignObject id="f"></foreignObject></pattern>',
  );
  assert.deepEqual(out, [
    ['9px', '100px'],
    ['auto', 'auto'],
  ]);
});

test('an SVG length computes to six digits, and an opacity through a length of the element’s', async () => {
  // WPT's stroke-width-computed and flood-opacity-computed
  const page = await scriptedPage(
    `<svg><g id="g" style="font-size: 20px; stroke-width: 987cm; flood-opacity: calc(50% * sign(10em - 1px))"/></svg>
     <script>var g = getComputedStyle(document.getElementById('g'));
     console.log('out', g.strokeWidth, g.floodOpacity);</script>`,
  );
  const out = await page.until('out');
  page.result.unmount();
  assert.equal(out, '37303.9px 0.5');
});

test('a drawing’s operations are held to their interface and their arguments, and its images reflect their fetch', async () => {
  assert.deepEqual(
    await run(
      'const out = [tried(() => SVGSVGElement.prototype.createSVGPoint.call({})), svg.suspendRedraw.length, tried(() => svg.suspendRedraw()),' +
        ' tried(() => make("rect").getPointAtLength()), svg.setCurrentTime.name, svg.suspendRedraw(1)];' +
        'const i = make("image", { referrerpolicy: "ORIGIN", fetchpriority: "high" }); out.push(i.referrerPolicy, i.fetchPriority, make("script").referrerPolicy);' +
        'const a = svg.createSVGAngle(); a.newValueSpecifiedUnits(3, 1e38); a.convertToSpecifiedUnits(2); out.push(a.valueInSpecifiedUnits);' +
        'const p = make("path", { d: "M 0 0 A 1e30 1e-30 0 0 1 3 4" }); out.push(Math.round(p.getTotalLength()));' +
        'p.setPathData([{ type: "M", values: [0, 0] }, { type: "A", values: [1, 1, 0, 2, 0, 5, 5] }]); out.push(p.getAttribute("d"));' +
        'out.push(["title", "script", "style", "desc"].map((n) => getComputedStyle(svg.appendChild(make(n))).display).join(" "));' +
        'const t = svg.appendChild(make("text")); t.append("ab", make("desc")); t.lastChild.textContent = "cde"; out.push(t.getNumberOfChars());' +
        'const s = make("style"); s.textContent = "rect { fill: lime }"; svg.append(s); s.disabled = true; out.push(s.sheet.disabled);' +
        'return out;',
    ),
    [
      'throws TypeError',
      1,
      'throws TypeError',
      'throws TypeError',
      'setCurrentTime',
      1,
      'origin',
      'high',
      '',
      3.4028234663852886e38,
      5,
      'M 0 0',
      'inline inline inline inline',
      2,
      true,
    ],
  );
});

test('an SVGLength of a var() says nothing, and one written out of range reads as markup does', async () => {
  // SVG 2, 4.2: a `var()` is the property's to substitute, and a negative
  // radius is an error whichever way it is set
  assert.deepStrictEqual(
    await run(
      'const r = make("rect", { width: "var(--w)", rx: "20" }); const w = r.width.baseVal;' +
        ' const out = [w.value, w.unitType, w.valueAsString]; w.value = 12;' +
        ' out.push(w.value, w.unitType, r.getAttribute("width"));' +
        ' r.rx.baseVal.value = -20; out.push(r.rx.baseVal.value, r.getAttribute("rx"));' +
        ' return out;',
    ),
    [0, 0, 'var(--w)', 12, 1, '12', 0, '-20'],
  );
});

test("an inner <svg>'s currentTranslate is read only, and a pattern's negative width is its initial value", async () => {
  // SVG 2, 5.15.1 and 4.2; WPT's SVGSVGElement-currentTranslate and
  // SVGLength-invalid-value-initial-value
  assert.deepStrictEqual(
    await run(
      'const outer = make("svg", {}), inner = make("svg", {}), out = [];' +
        ' document.body.appendChild(outer); outer.appendChild(inner);' +
        ' outer.currentTranslate.x = 3; out.push(outer.currentTranslate.x);' +
        ' try { inner.currentTranslate.x = 3; } catch (e) { out.push(e.name); }' +
        ' out.push(inner.currentTranslate.x);' +
        ' const p = make("pattern", { width: "20" }), w = p.width.baseVal;' +
        ' w.newValueSpecifiedUnits(5, -20);' +
        ' out.push(w.value, w.unitType, p.getAttribute("width")); return out;',
    ),
    [3, 'NoModificationAllowedError', 0, 0, 1, '-20px'],
  );
});

test('a shape with no fill is met by its outline, as wide as its stroke, and not by its box', async () => {
  // WPT's svg-getIntersectionList-005
  const page = await scriptedPage(
    '<svg id="s" width="200" height="200">' +
      '<path id="none" fill="none" stroke="#00f" stroke-width="2" d="M0 100 L100 0"/>' +
      '<path id="wide" fill="none" stroke="#00f" stroke-width="40" d="M0 100 L100 0"/>' +
      '<path id="full" d="M0 100 L100 0 L100 100 z"/></svg><script>' +
      'addEventListener("load", function () { var s = document.getElementById("s");' +
      'var at = function (x, y) { var r = s.createSVGRect(); r.x = x; r.y = y; r.width = r.height = 10;' +
      'return Array.from(s.getIntersectionList(r, null)).map(function (e) { return e.id; }).join(); };' +
      'console.log("out " + [at(45, 45), at(65, 65), at(10, 10)].join(" | ")); });</script>',
  );
  const out = await page.until('out');
  page.result.unmount();
  assert.equal(out, 'none,wide,full | wide,full | full');
});
