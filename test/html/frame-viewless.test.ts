// What a page reads of a frame's document before the frame's own view is
// mounted: a view no window draws, laid out at the frame's content box
// (`DomHost._viewless`, `HtmlViewNode.viewlessOf`). A page that makes a
// frame and measures in its `about:blank` in the same task reads what it
// reads once the view is there, and a page that reads nothing of its frames
// makes none of it. WPT's shadow-dom/untriaged/styles make a frame and read
// `offsetTop` in it at once.
import { afterEach, test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import { cleanup, waitFor } from 'react-x11/test';
import type { DrawnNode } from 'react-x11';

import { HtmlViewNode } from '../../src/html/node.js';
import { preloadHtmlScripts } from '../../src/html/scripts/hook.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { boxOf, scriptedPage } from './harness.js';
import { mulberry32 } from '../mulberry32.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

/** A small document of blocks, inline boxes and text, from a seed. */
function generated(seed: number): string {
  const random = mulberry32(seed);
  const pick = <T>(of: readonly T[]): T => of[Math.floor(random() * of.length)];
  const words = ['a', 'frame', 'reads', 'what', 'is', 'laid', 'out', 'here'];
  const text = (): string =>
    Array.from({ length: 1 + Math.floor(random() * 6) }, () =>
      pick(words),
    ).join(' ');
  const style = (): string =>
    [
      pick(['', 'margin: 4px;', 'margin: 0 10px;', 'margin-top: 12px;']),
      pick(['', 'padding: 3px;', 'padding: 0 6px;']),
      pick(['', 'border: 2px solid;', 'border-left: 5px solid;']),
      pick(['', 'width: 40px;', 'width: 50%;', 'display: inline-block;']),
      pick(['', '', 'float: left;']),
      pick(['', '', 'height: 20vh;', 'min-height: 10vmin;']),
    ].join(' ');
  const node = (depth: number): string => {
    if (depth > 2 || random() < 0.3) return text();
    const tag = pick(['div', 'p', 'span', 'b']);
    const kids = Array.from({ length: 1 + Math.floor(random() * 3) }, () =>
      node(depth + 1),
    ).join(' ');
    return `<${tag} style="${style()}">${kids}</${tag}>`;
  };
  return Array.from({ length: 2 + Math.floor(random() * 3) }, () =>
    node(0),
  ).join('');
}

test("a frame's document read in the task that wrote it reads as it does once the frame's view is mounted", async () => {
  const seeds = [1, 2, 3, 4, 5, 6, 7, 8];
  const page = await scriptedPage(
    '<div id="frames"></div><div style="height:300px"></div><script>' +
      `const docs = ${JSON.stringify(seeds.map(generated))};` +
      'const read = (doc) => [...doc.body.querySelectorAll("*")].map((el) => {' +
      '  const r = el.getBoundingClientRect();' +
      '  return [el.offsetTop, el.offsetLeft, el.offsetWidth, el.offsetHeight,' +
      '    r.top, r.left, r.width, r.height].map((n) => Math.round(n * 100) / 100);' +
      '}).concat([doc.body.innerText]);' +
      'onload = async () => {' +
      '  await new Promise((go) => setTimeout(go, 100));' +
      '  const before = docs.map((markup) => {' +
      '    const f = document.createElement("iframe");' +
      '    f.style.cssText = "border: 0; width: 220px; height: 160px";' +
      '    document.getElementById("frames").append(f);' +
      '    const doc = f.contentDocument;' +
      '    doc.body.innerHTML = markup;' +
      '    return [doc, read(doc)];' +
      '  });' +
      '  await new Promise((go) => setTimeout(go, 600));' +
      '  console.log("reads " + JSON.stringify(before.map(([doc, was]) => [was, read(doc)])));' +
      '};' +
      '</script>',
    10000,
  );
  const pairs = JSON.parse(await page.until('reads')) as [unknown, unknown][];
  pairs.forEach(([before, after], i) => {
    assert.deepStrictEqual(before, after, `seed ${seeds[i]}`);
  });
  // and something was laid out: a document read as unrendered reads 0s
  assert.ok(
    pairs.some(([, after]) => JSON.stringify(after).match(/\[(?!0,0,0,0,)\d/)),
  );
  page.result.unmount();
});

test("a frame's document a script wrote reads its percentage width as the frame's content box gives it, in the task that wrote it", async () => {
  // what a box decides is the view's that draws the document, and the one
  // that stands in for it where none is mounted yet; a view mounted that
  // core has not laid out was laid out a pixel wide for the read (WPT's
  // cssom/computed-style-002 to -004)
  const page = await scriptedPage(
    '<iframe id="kept" width="100" style="border:0"></iframe><script>' +
      'const write = (f) => { const d = f.contentWindow.document;' +
      '  d.open(); d.write(\'<body style="margin:0"><div style="width:100%"></div>\'); d.close();' +
      '  const div = d.querySelector("div");' +
      '  return [f.contentWindow.getComputedStyle(div).width, div.offsetWidth]; };' +
      'onload = () => {' +
      '  const made = document.createElement("iframe");' +
      '  made.style.cssText = "border:0; width:80px";' +
      '  document.body.append(made);' +
      '  console.log("widths " + JSON.stringify([write(document.getElementById("kept")), write(made)]));' +
      '};' +
      '</script>',
  );
  assert.deepStrictEqual(JSON.parse(await page.until('widths')), [
    ['100px', 100],
    ['80px', 80],
  ]);
  page.result.unmount();
});

test("a vh in a frame's document is of the frame, and so is a query on its height, in the task that made it", async () => {
  // no window holds the view the read is answered by, and its height was
  // taken for 600 (WPT's mathml lengths-vi-vb-units)
  const page = await scriptedPage(
    '<script>' +
      'onload = () => {' +
      '  const f = document.createElement("iframe");' +
      '  f.style.cssText = "border: 0; width: 300px; height: 150px";' +
      '  document.body.append(f);' +
      '  f.contentDocument.body.innerHTML = "<style>@media (max-height: 200px)' +
      ' { p { color: rgb(1, 2, 3) } }</style><p id=\\"p\\" style=\\"width: 10vh; height: 10vmax\\">";' +
      '  const p = f.contentDocument.querySelector("p");' +
      '  console.log("heights " + JSON.stringify([p.offsetWidth, p.offsetHeight,' +
      '    f.contentWindow.getComputedStyle(p).color, f.contentWindow.innerHeight]));' +
      '};' +
      '</script>',
  );
  assert.deepStrictEqual(JSON.parse(await page.until('heights')), [
    15,
    30,
    'rgb(1, 2, 3)',
    150,
  ]);
  // and the frame's own view, once it is mounted, lays it out so
  const views = () => {
    const found: HtmlViewNode[] = [];
    const walk = (n: DrawnNode) => {
      if (n instanceof HtmlViewNode) found.push(n);
      for (const kid of n.children) walk(kid as DrawnNode);
    };
    walk(page.result.windowNode as unknown as DrawnNode);
    return found;
  };
  await waitFor(() => {
    assert.strictEqual(views().length, 2, 'the frame has its view');
    const box = boxOf(views()[1], 'p');
    assert.deepStrictEqual([box.width, box.height], [15, 30]);
  });
  page.result.unmount();
});

test('a page that makes frames and reads nothing of them makes no view for them, and two reads of one make one', async () => {
  let was = HtmlViewNode.viewlessMade;
  const quiet = await scriptedPage(
    '<script>' +
      'for (let i = 0; i < 20; i++) {' +
      '  const f = document.createElement("iframe");' +
      '  document.body.append(f);' +
      '  f.contentDocument.body.innerHTML = "<p>frame " + i + "</p>";' +
      '}' +
      'console.log("made");' +
      '</script>',
  );
  await quiet.until('made');
  assert.strictEqual(HtmlViewNode.viewlessMade - was, 0);
  quiet.result.unmount();
  was = HtmlViewNode.viewlessMade;
  const read = await scriptedPage(
    '<div style="height:300px"></div><script>' +
      'onload = () => {' +
      '  const f = document.createElement("iframe");' +
      '  document.body.append(f);' +
      '  const doc = f.contentDocument;' +
      '  doc.body.innerHTML = "<p>frame</p>";' +
      '  const p = doc.querySelector("p");' +
      '  console.log("read " + p.offsetTop + " " + p.offsetHeight);' +
      '};' +
      '</script>',
  );
  const [top, height] = (await read.until('read')).split(' ').map(Number);
  assert.ok(top > 0 && height > 0, `${top} ${height}`);
  assert.strictEqual(HtmlViewNode.viewlessMade - was, 1);
  read.result.unmount();
});

test("a change made after a frame's document was read runs its transition once the frame's view is mounted", async () => {
  // the read is the before-change style, whichever view answered it. WPT's
  // dom/nodes/moveBefore/css-transition-cross-document
  const page = await scriptedPage(
    '<script>function go() { if (go.done) return; go.done = true;' +
      '  const f = document.getElementById("f"), d = f.contentDocument;' +
      '  const style = d.createElement("style");' +
      '  style.textContent = "#item, #still { position: absolute; left: 0; width: 9px; height: 9px }' +
      ' #item { transition: left 100s }";' +
      '  d.head.append(style);' +
      '  const item = d.createElement("div"), still = d.createElement("div"), late = d.createElement("div");' +
      '  item.id = "item"; still.id = "still"; late.id = "item";' +
      '  d.body.append(item, still);' +
      '  const out = [item.getBoundingClientRect().x];' +
      '  item.addEventListener("transitionstart", () => out.push("started"));' +
      '  item.style.left = still.style.left = "400px";' +
      // one more read, after which the change is no news to the last view
      '  item.offsetWidth;' +
      // one nothing read before it was given its place starts there
      '  late.style.left = "300px"; d.body.append(late);' +
      '  setTimeout(() => {' +
      '    const x = (el) => el.getBoundingClientRect().x;' +
      '    out.push(x(item) < 100, x(still), x(late), item.getAnimations().length);' +
      '    console.log("ran " + out.join(" "));' +
      '  }, 700);' +
      '}</script><iframe id="f" onload="go()"></iframe>',
    10000,
  );
  assert.equal(await page.until('ran'), '0 started true 400 300 1');
});

test("a point in a frame's document is hit from the moment the document is there", async () => {
  // test_driver presses a button in a frame by asking what is at its centre,
  // straight after the frame's `load`, while its view was yet to have a size
  const page = await scriptedPage(
    '<script>' +
      'const look = (doc) => {' +
      '  const b = doc.body.appendChild(doc.createElement("button"));' +
      '  b.textContent = "press";' +
      '  const r = b.getBoundingClientRect();' +
      '  const x = r.x + r.width / 2, y = r.y + r.height / 2;' +
      '  const hit = doc.elementFromPoint(x, y) === b;' +
      '  const all = doc.elementsFromPoint(x, y).map((e) => e.localName).join();' +
      '  b.remove();' +
      '  return hit + ":" + all;' +
      '};' +
      'onload = async () => {' +
      '  const f = document.body.appendChild(document.createElement("iframe"));' +
      '  const said = [look(f.contentDocument)];' +
      '  for (const ms of [0, 0, 5, 30]) {' +
      '    await new Promise((go) => setTimeout(go, ms));' +
      '    said.push(look(f.contentDocument));' +
      '  }' +
      '  console.log("hits " + said.join(" "));' +
      '};' +
      '</script>',
    10000,
  );
  const said = (await page.until('hits')).split(' ');
  assert.deepEqual(said, Array(5).fill('true:button,body,html'));
});
