// A frame's viewport, as its window and its document read it: the frame's
// content box in the frame's own CSS pixels. A `zoom` on the frame, or a
// transform, scales how it is drawn and not the size its document is laid
// out at (CSS Viewport 1, 5). WPT's css-viewport/zoom/iframe-zoom-* hold it.
import { afterEach, test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import { cleanup } from 'react-x11/test';

import { preloadHtmlScripts } from '../../src/html/scripts/hook.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { embeddingAllowed } from '../../src/html/frame-sizing.js';
import { scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

test("a frame's viewport is its CSS size, whatever its zoom or a transform draws it at", async () => {
  const page = await scriptedPage(
    '<iframe id="z" srcdoc="<p>z</p>"' +
      ' style="border:0;width:80px;height:40px;zoom:0.5"></iframe>' +
      '<iframe id="t" srcdoc="<p>t</p>" style="border:0;padding:3px;' +
      'width:60px;height:30px;transform:scale(2)"></iframe>' +
      '<script>onload = function () {' +
      '  var z = document.getElementById("z").contentWindow;' +
      '  var t = document.getElementById("t").contentWindow;' +
      '  console.log("sizes " + [z.innerWidth, z.innerHeight,' +
      '    z.document.documentElement.clientWidth,' +
      '    z.matchMedia("(width: 80px)").matches,' +
      '    t.innerWidth, t.innerHeight].join(" "));' +
      '};</script>',
  );
  assert.equal(await page.until('sizes'), '80 40 80 true 60 30');
});

test("a frame's viewport reads in whole pixels where its box is a fraction of one", async () => {
  // CSSOM View's `long`: YouTube sends its frame's `innerHeight` on as an
  // integer, and its API refused the player's request for `485.5`
  const page = await scriptedPage(
    ['', '<script>1</script>']
      .map(
        (script, i) =>
          `<iframe id="f${i}" srcdoc="<p>z</p>${script}" style="border:0;` +
          'width:80.75px;height:40.25px"></iframe>',
      )
      .join('') +
      '<script>onload = function () {' +
      '  console.log("sizes " + ["f0", "f1"].map(function (id) {' +
      '    var w = document.getElementById(id).contentWindow;' +
      '    var root = w.document.documentElement;' +
      '    return [w.innerWidth, w.innerHeight, w.outerWidth, w.outerHeight,' +
      '      root.clientWidth, root.clientHeight].join(" ");' +
      '  }).join(", "));' +
      '};</script>',
  );
  assert.equal(
    await page.until('sizes'),
    '81 40 81 40 81 40, 81 40 81 40 81 40',
  );
});

test("a frame's devicePixelRatio is its window's by the frame's zoom, and a change of it is a resize", async () => {
  // CSS Viewport 1, 5.4; css-viewport/zoom/zoom-iframe-dynamic and
  // srcset/select-an-image-source-zoom. A transform changes neither
  const page = await scriptedPage(
    ['<script>1</script>', '']
      .map(
        (script, i) =>
          `<iframe id="f${i}" srcdoc="<p>z</p>${script}" style="border:0;` +
          'width:40px;height:20px;zoom:2"></iframe>',
      )
      .join('') +
      '<iframe id="t" srcdoc="<p>t</p>" style="border:0;width:40px;' +
      'height:20px;transform:scale(2)"></iframe>' +
      '<script>onload = async function () {' +
      '  var said = [];' +
      '  for (var id of ["f0", "f1", "t"]) {' +
      '    var f = document.getElementById(id), w = f.contentWindow;' +
      '    said.push(w.devicePixelRatio / devicePixelRatio, w.innerWidth,' +
      '      w.matchMedia("(resolution: " + 2 * devicePixelRatio + "dppx)").matches);' +
      '    if (id === "t") break;' +
      '    var heard = new Promise(function (r) { w.onresize = r; });' +
      '    f.style.zoom = 3;' +
      '    await Promise.race([heard, new Promise(function (r) { setTimeout(r, 1500); })' +
      '      .then(function () { said.push("no resize"); })]);' +
      '    said.push(w.devicePixelRatio / devicePixelRatio, w.innerWidth);' +
      '  }' +
      '  console.log("ratio " + said.join(" "));' +
      '};</script>',
  );
  assert.equal(
    await page.until('ratio'),
    '2 40 true 3 40 2 40 true 3 40 1 40 false',
  );
});

test("a frame's document no view draws runs its animations as a page reads its style", async () => {
  const page = await scriptedPage(
    // with no box, no view draws it, and its viewport is nothing (WPT's
    // cssom-view/matchMedia-display-none-iframe)
    '<iframe id="f" style="display:none"></iframe>' +
      '<script>var f = document.getElementById("f");' +
      'var doc = f.contentDocument, win = f.contentWindow;' +
      'doc.body.innerHTML = "<style>@keyframes a { from { height: 0px;' +
      ' margin-left: 0px } to { height: 300px; margin-left: 10px } }' +
      ' div { padding-top: 100vw; animation: a linear 10s -5s paused }</style><div></div>";' +
      'var s = win.getComputedStyle(doc.querySelector("div"));' +
      'console.log("style " + s.height + " " + s.marginLeft + " " + s.paddingTop);</script>',
  );
  // half way through both, where it read neither
  assert.equal(await page.until('style'), '150px 5px 0px');
});

test("frame-sizing takes a frame's size from its document, where the document opts in", async () => {
  const doc = (meta: boolean, h: number) =>
    (meta
      ? "<meta name='responsive-embedded-sizing' content='allow-origins=*'>"
      : '') +
    `<style>body{margin:0}</style><div style='height:${h}px;width:40px'></div>`;
  const page = await scriptedPage(
    '<style>iframe{border:0;width:100px;frame-sizing:content-height}' +
      '#w{frame-sizing:content-width;height:20px;width:auto}' +
      '#a{frame-sizing:auto}</style>' +
      `<iframe id="h" srcdoc="${doc(true, 500)}"></iframe>` +
      `<iframe id="n" srcdoc="${doc(false, 500)}"></iframe>` +
      `<iframe id="a" srcdoc="${doc(true, 500)}"></iframe>` +
      `<iframe id="w" srcdoc="${doc(true, 10)}"></iframe>` +
      '<script>onload = function () {' +
      '  var t = setInterval(function () {' +
      '    var r = function (id) {' +
      '      var b = document.getElementById(id).getBoundingClientRect();' +
      '      return b.width + "x" + b.height;' +
      '    };' +
      '    if (r("h") === "100x150") return;' +
      '    clearInterval(t);' +
      '    console.log("sizes " + ["h", "n", "a", "w"].map(r).join(" "));' +
      '  }, 20);' +
      '};</script>',
  );
  // the document's height where it opted in; HTML's 150 where it did not,
  // or where frame-sizing is auto; and across, the width it is laid out at
  assert.equal(await page.until('sizes'), '100x500 100x150 100x150 300x20');
});

test("frame-sizing goes by what a frame's document said as its body came in: a meta a script adds or renames after says nothing", async () => {
  // WPT's responsive-iframe-meta-dynamic-append-after-body and
  // -name-change-after-body
  const doc = (head: string, script: string, where: 'head' | 'body') =>
    `<head>${head}${where === 'head' ? `<script>${script}</script>` : ''}</head><body>` +
    (where === 'body' ? `<script>${script}</script>` : '') +
    "<style>body{margin:0}</style><div style='height:400px'></div></body>";
  const append =
    "var m = document.createElement('meta'); m.name = 'responsive-embedded-sizing';" +
    " m.content = 'allow-origins=*'; document.head.append(m);";
  const rename =
    "document.querySelector('meta').name = 'responsive-embedded-sizing';";
  const named = "<meta name='name' content='allow-origins=*'>";
  const frames: [string, string][] = [
    ['before', doc('', append, 'head')],
    ['added', doc('', append, 'body')],
    ['renamed', doc(named, rename, 'body')],
  ];
  const page = await scriptedPage(
    '<style>iframe{border:0;width:100px;frame-sizing:content-height}</style>' +
      frames
        .map(([id, d]) => `<iframe id="${id}" srcdoc="${d}"></iframe>`)
        .join('') +
      '<script>onload = function () { (function look() {' +
      '  var h = ["before", "added", "renamed"].map(function (id) { return document.getElementById(id).getBoundingClientRect().height; });' +
      '  if (h[0] !== 400) return setTimeout(look, 20);' +
      '  console.log("heights " + h.join(" ")); })(); };</script>',
    20_000,
  );
  assert.equal(await page.until('heights'), '400 150 150');
});

test("frame-sizing takes a frame's size only where its document allows the embedder's origin", async () => {
  const doc = (content: string | null) =>
    "<meta name='responsive-embedded-sizing'" +
    // in the frame's `srcdoc`, double quotes around what holds single ones
    (content === null ? '' : ` content=&quot;${content}&quot;`) +
    "><style>body{margin:0}</style><div style='height:400px'></div>";
  const frames: [string, string | null][] = [
    ['self', "allow-origins='self'"],
    ['list', 'allow-origins=https://other.example *'],
    ['other', 'allow-origins=https://other.example'],
    ['none', "allow-origins='none'"],
    ['bare', '*'],
    ['upper', 'ALLOW-ORIGINS=*'],
    ['empty', 'allow-origins= '],
    ['missing', null],
  ];
  const page = await scriptedPage(
    '<style>iframe{border:0;width:100px;frame-sizing:content-height}</style>' +
      frames
        .map(([id, c]) => `<iframe id="${id}" srcdoc="${doc(c)}"></iframe>`)
        .join('') +
      '<script>onload = function () {' +
      '  var ids = ' +
      JSON.stringify(frames.map(([id]) => id)) +
      ';' +
      '  var h = function (id) {' +
      '    return document.getElementById(id).getBoundingClientRect().height;' +
      '  };' +
      '  var n = 0;' +
      '  var t = setInterval(function () {' +
      '    if (h("self") !== 400 && ++n < 100) return;' +
      '    clearInterval(t);' +
      '    setTimeout(function () {' +
      '      console.log("heights " + ids.map(h).join(" "));' +
      '    }, 50);' +
      '  }, 20);' +
      '};</script>',
  );
  // an srcdoc document is of its embedder's origin, which `'self'` and `*`
  // name; any other origin, `'none'`, a list with nothing in it and any
  // other spelling leave the frame HTML's 150
  assert.equal(await page.until('heights'), '400 400 150 150 150 150 150 150');
});

test("embeddingAllowed reads an origin list as CSP's source expressions", () => {
  const top = 'http://web-platform.test:8000';
  const sub = 'http://www.web-platform.test:8000';
  const wild = 'allow-origins=http://*.web-platform.test:8000';
  assert.equal(embeddingAllowed(wild, top, top), false);
  assert.equal(embeddingAllowed(wild, sub, top), true);
  assert.equal(embeddingAllowed('allow-origins=http:', top, top), true);
  assert.equal(embeddingAllowed('allow-origins=https:', top, top), false);
  assert.equal(embeddingAllowed(`allow-origins=${top}`, top, sub), true);
  assert.equal(embeddingAllowed(`allow-origins=${top}/`, top, sub), true);
  assert.equal(embeddingAllowed("allow-origins='self'", top, sub), false);
  assert.equal(
    embeddingAllowed('allow-origins=https://a.test', 'https://a.test:443', top),
    true,
  );
  assert.equal(embeddingAllowed('allow-origins=*', undefined, 'null'), true);
  assert.equal(embeddingAllowed('', top, top), false);
  assert.equal(embeddingAllowed(null, top, top), false);
});

test('a frame is as small as what its document holds, and measured in the viewport it had first', async () => {
  const srcdoc = (style: string, held: string) =>
    'srcdoc="<meta name=responsive-embedded-sizing content=allow-origins=*>' +
    `<style>*{margin:0}${style}</style>${held}\"`;
  const page = await scriptedPage(
    '<style>iframe{border:0;frame-sizing:content-height}#w{frame-sizing:content-width}</style>' +
      `<iframe id="h" ${srcdoc('', "<div style='height:90px'></div>")}></iframe>` +
      `<iframe id="w" ${srcdoc(':root{width:200px}', '<p>x</p>')}></iframe>` +
      `<iframe id="v" ${srcdoc('', "<div style='height:260px'></div>")}></iframe>` +
      '<script>onload = function () {' +
      '  var box = function (id) { return document.getElementById(id).getBoundingClientRect(); };' +
      '  var t = setInterval(function () {' +
      '    if (box("h").height !== 90 || box("v").height !== 260 || box("w").width !== 200) return;' +
      '    clearInterval(t);' +
      '    var v = document.getElementById("v");' +
      '    v.contentDocument.querySelector("div").style.height = "100vh";' +
      '    v.contentWindow.requestResize();' +
      '    console.log("held " + box("v").height);' +
      '  }, 20);' +
      '};</script>',
  );
  // the 150px it was before it grew to 260, and not those
  assert.equal(await page.until('held'), '150');
});

test("requestResize gives a frame its document's size again, and a window in no frame refuses it", async () => {
  const page = await scriptedPage(
    '<style>iframe{border:0;width:100px;frame-sizing:content-height}</style>' +
      '<iframe id="f" srcdoc="<meta name=responsive-embedded-sizing' +
      ' content=allow-origins=*>' +
      "<style>body{margin:0}</style><div style='height:200px'></div>\"></iframe>" +
      '<iframe id="n" srcdoc="<p>n</p>"></iframe>' +
      '<script>onload = function () {' +
      '  var f = document.getElementById("f");' +
      '  var tall = function () { return f.getBoundingClientRect().height; };' +
      '  var t = setInterval(function () {' +
      '    if (tall() !== 200) return;' +
      '    clearInterval(t);' +
      '    var d = f.contentDocument;' +
      '    d.querySelector("div").style.height = "320px";' +
      '    var before = tall();' +
      '    f.contentWindow.requestResize();' +
      '    var refused = [];' +
      '    try { requestResize(); } catch (e) { refused.push(e.name); }' +
      '    try { document.getElementById("n").contentWindow.requestResize(); }' +
      '    catch (e) { refused.push(e.name); }' +
      '    console.log("resized " + before + " " + tall() + " " + refused.join(" "));' +
      '  }, 20);' +
      '};</script>',
  );
  // a change after its load moves nothing until it asks
  assert.equal(
    await page.until('resized'),
    '200 320 NotAllowedError NotAllowedError',
  );
});

test('a frame hidden and shown again is where it was scrolled to', async () => {
  // its pane is its view's, which goes with its box: shown again, the
  // document started at its top (dom/events/scrolling/save-iframe-scroll-
  // offset-when-display-none)
  const doc = (script: string) =>
    '<style>body{margin:0}</style>' +
    `<div style='width:400px;height:900px'></div>${script}`;
  const page = await scriptedPage(
    // one with a realm of its own, and one of the page's
    ['<script>1</script>', '']
      .map(
        (script, i) =>
          `<iframe id="f${i}" style="border:0;width:100px;height:50px"` +
          ` srcdoc="${doc(script)}"></iframe>`,
      )
      .join('') +
      '<script>onload = async function () {' +
      '  var frame = function () {' +
      '    return new Promise(function (r) { requestAnimationFrame(r); }); };' +
      '  var said = [];' +
      '  for (var id of ["f0", "f1"]) {' +
      '    var f = document.getElementById(id), w = f.contentWindow;' +
      '    w.scrollTo(60, 300);' +
      '    for (var i = 0; i < 40 && w.scrollX !== 60; i++) await frame();' +
      '    said.push(w.scrollX, w.scrollY);' +
      '    f.style.display = "none"; f.offsetTop;' +
      '    for (i = 0; i < 5; i++) await frame();' +
      '    f.style.display = "";' +
      '    for (i = 0; i < 5; i++) await frame();' +
      '    for (i = 0; i < 40 && w.scrollX !== 60; i++) await frame();' +
      '    said.push(w.scrollX, w.scrollY);' +
      '  }' +
      '  console.log("at " + said.join(" "));' +
      '};</script>',
  );
  assert.equal(await page.until('at'), '60 300 60 300 60 300 60 300');
});

test('a frame hidden in the task that scrolled it is shown again where that put it', async () => {
  // its pane takes a scroll across a pass later, once it knows how far the
  // document reaches: hidden before it said so, the frame came back at its
  // left edge
  const doc = (script: string) =>
    '<style>body{margin:0}</style>' +
    `<div style='width:400px;height:900px'></div>${script}`;
  const page = await scriptedPage(
    ['<script>1</script>', '']
      .map(
        (script, i) =>
          `<iframe id="f${i}" style="border:0;width:100px;height:50px"` +
          ` srcdoc="${doc(script)}"></iframe>`,
      )
      .join('') +
      '<script>onload = async function () {' +
      '  var frame = function () {' +
      '    return new Promise(function (r) { requestAnimationFrame(r); }); };' +
      '  var said = [];' +
      '  for (var id of ["f0", "f1"])' +
      '    for (var to of [[60, 300], [90, 300], [90, 20]]) {' +
      '      var f = document.getElementById(id), w = f.contentWindow;' +
      '      w.scrollTo(to[0], to[1]);' +
      '      f.style.display = "none"; f.offsetTop;' +
      '      for (var i = 0; i < 5; i++) await frame();' +
      '      f.style.display = "";' +
      '      for (i = 0; i < 5; i++) await frame();' +
      '      for (i = 0; i < 40 && w.scrollX !== to[0]; i++) await frame();' +
      '      said.push(w.scrollX, w.scrollY);' +
      '    }' +
      '  console.log("at " + said.join(" "));' +
      '};</script>',
  );
  assert.equal(
    await page.until('at'),
    '60 300 90 300 90 20 60 300 90 300 90 20',
  );
});

test('a right-to-left document in a frame is scrolled from its right, and stays as far from it as the frame narrows', async () => {
  // WPT's css-scroll-anchoring/vertical-rl-viewport-size-change-000 and
  // -001: a frame said nothing of where its scroll is counted from, so
  // scrollX was from its left, and a scroll to the left went nowhere
  const doc = (script: string) =>
    '<!doctype html><html dir=rtl><style>body{margin:0}</style>' +
    `<div style='width:400px;height:20px'></div>${script}`;
  const page = await scriptedPage(
    ['<script>1</script>', '']
      .map(
        (script, i) =>
          `<iframe id="f${i}" style="border:0;width:100px;height:50px"` +
          ` srcdoc="${doc(script)}"></iframe>`,
      )
      .join('') +
      '<script>onload = async function () {' +
      '  var frame = function () {' +
      '    return new Promise(function (r) { requestAnimationFrame(r); }); };' +
      '  var said = [];' +
      '  for (var id of ["f0", "f1"]) {' +
      '    var f = document.getElementById(id), w = f.contentWindow;' +
      '    for (var i = 0; i < 40 && w.scrollX !== 0; i++) await frame();' +
      '    said.push(w.scrollX);' +
      '    w.scrollTo(-60, 0);' +
      '    for (i = 0; i < 40 && w.scrollX !== -60; i++) await frame();' +
      '    said.push(w.scrollX);' +
      '    f.style.width = "40px"; f.offsetTop;' +
      '    for (i = 0; i < 40 && w.innerWidth !== 40; i++) await frame();' +
      '    for (i = 0; i < 5; i++) await frame();' +
      '    said.push(w.scrollX);' +
      '  }' +
      '  console.log("at " + said.join(" "));' +
      '};</script>',
  );
  assert.equal(await page.until('at'), '0 -60 -60 0 -60 -60');
});

test("a frame's document scrolls as far as its content reaches, as the page reads it", async () => {
  // `scrollWidth` and `scrollHeight` of a document the page's realm runs
  // were its root's box, so a page that sizes its frame to them, or scrolls
  // it to its end, had the frame's own width
  const page = await scriptedPage(
    '<iframe id="f" style="border:0;width:100px;height:50px" srcdoc="' +
      "<!doctype html><style>body{margin:0}</style><div style='width:400px;" +
      'height:300px\'></div>"></iframe>' +
      '<script>onload = function () {' +
      '  var s = document.getElementById("f").contentDocument.scrollingElement;' +
      '  console.log("reach " + s.scrollWidth + " " + s.scrollHeight);' +
      '};</script>',
  );
  assert.equal(await page.until('reach'), '400 300');
});
