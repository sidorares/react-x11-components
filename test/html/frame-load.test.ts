// When a frame hears `load` (HTML 13.2.7, "the end", and 4.8.5, "iframe load
// event steps"): once its document is parsed, its scripts have run and
// nothing it asked for is on its way, without a wait for the window to draw.
// A page listens to a frame from its `load`, so one told late loses what the
// frame's document posts before it.
import { afterEach, test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import type { DrawnNode } from 'react-x11';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { Html } from '../../src/html/index.js';
import { boxLayoutsMade } from '../../src/html/layout/block.js';
import { HtmlViewNode } from '../../src/html/node.js';
import { preloadHtmlScripts } from '../../src/html/scripts/hook.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import type {
  FetchRequest,
  FetchResponse,
} from '../../src/html/scripts/host.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

interface Framed {
  window?: { requestAnimationFrame?: (run: () => void) => unknown } | null;
}

/** A page that puts frames in once it has loaded (`body`, run then), what it
 *  logged, and what it asked for of `/held…`, each answered as it is called.
 *  `/frame.html` is `frame`, held as well where `holds` says so, and any other
 *  document says nothing. */
async function framed(body: string, frame: string, holds = false) {
  const logs: string[] = [];
  const held: (() => void)[] = [];
  const wait = (url: string): Promise<void> =>
    url.includes('/held') || (holds && url.endsWith('/frame.html'))
      ? new Promise((go) => void held.push(go))
      : Promise.resolve();
  const result = await renderX11(
    React.createElement(Html, {
      source:
        '<!doctype html><script>function log(x) { console.log(x); }' +
        'function add(style, into) { var i = document.createElement("iframe");' +
        '  i.src = "/frame.html"; i.style.cssText = style || "";' +
        '  i.onload = function () { log("load"); };' +
        '  (into || document.body).appendChild(i); return i; }' +
        'onload = function () { log("ready"); setTimeout(function () {' +
        `${body} }, 100); };</script>`,
      partial: false,
      baseUrl: 'https://example.test/page.html',
      onResource: async (request) => {
        await wait(request.url);
        return null;
      },
      scripts: {
        log: (level: string, text: string) =>
          void (level === 'log' && logs.push(text)),
        fetch: async (request: FetchRequest): Promise<FetchResponse> => {
          await wait(request.url);
          return {
            url: request.url,
            status: 200,
            statusText: 'OK',
            redirected: false,
            headers: [['content-type', 'text/html']],
            body: request.url.endsWith('/frame.html') ? frame : '<p>inner',
          };
        },
      },
    }),
    { backend: 'mock' },
  );
  const until = async (
    done: () => boolean,
    step = () => act(() => new Promise((r) => setTimeout(r, 10))),
  ) => {
    const end = Date.now() + 15000;
    while (!done() && Date.now() < end) {
      await step();
    }
  };
  await until(() => logs.length > 0);
  assert.deepEqual(logs, ['ready']);
  logs.length = 0;
  /** Answers the page's `frames` frames once it has laid their boxes out, as
   *  a network does, in a window that draws `ms` after it is asked, once
   *  `from` holds, and is drawn by nothing else, as `act` draws it. Then
   *  waits until `done`, and until the window has no more to draw. */
  const answered = async (
    frames: number,
    ms: number,
    done: () => boolean,
    from: () => boolean = () => true,
  ): Promise<void> => {
    await until(() => held.length >= frames);
    for (let i = 0; i < 3; i += 1) {
      await act(() => new Promise((r) => setTimeout(r, 10)));
    }
    const { window } = (result as unknown as { windowNode: Framed }).windowNode;
    let owed = 0;
    window!.requestAnimationFrame = (run) => {
      owed += 1;
      const draw = (): void => {
        if (!from()) return void setTimeout(draw, ms);
        owed -= 1;
        run();
      };
      return setTimeout(draw, ms);
    };
    for (const go of held.splice(0)) go();
    let still = 0;
    await until(
      () => {
        still = done() && owed === 0 ? still + 1 : 0;
        return still > 5;
      },
      () => new Promise((r) => setTimeout(r, 10)),
    );
  };
  /** How many documents' views the window has: the page's, and its frames'. */
  const views = (): number => {
    const count = (node: DrawnNode): number =>
      (node instanceof HtmlViewNode ? 1 : 0) +
      node.children.reduce((sum, kid) => sum + count(kid as DrawnNode), 0);
    return count((result as unknown as { windowNode: DrawnNode }).windowNode);
  };
  return { logs, until, answered, held, views };
}

/** A frame's document that posts `said` in the first task it can, once its
 *  script has run, and whose parse goes on past the script, which leaves it
 *  to be laid out again. */
const SAYS =
  '<!doctype html><p>frame<script>' +
  'setTimeout(function () { parent.postMessage("said", "*"); }, 0);' +
  '</script><p>more';
const LISTENS =
  'i.addEventListener("load", function () {' +
  '  addEventListener("message", function (e) { log(e.data); }); });';

for (const [name, style] of [
  ['', ''],
  [', where it has no box as well', 'display: none'],
]) {
  test(`a page that listens to a frame from its load hears what the frame posts in the task after its script${name}`, async () => {
    const page = await framed(
      `var i = add("${style}"); ${LISTENS}`,
      SAYS,
      true,
    );
    await page.answered(1, 100, () => page.logs.length > 1);
    assert.deepEqual(page.logs, ['load', 'said']);
  });
}

test("a frame's load comes before what its script posted as it ran, and before what it posts in a task of its own", async () => {
  // a browser reads the last of the document and loads it in one task (WPT's
  // sandbox-empty, which Chrome, Firefox and Safari pass)
  const page = await framed(
    'addEventListener("message", function (e) { log(e.data); }); add();',
    SAYS.replace('<script>', '<script>parent.postMessage("ran", "*");'),
    true,
  );
  await page.answered(1, 100, () => page.logs.length > 2);
  assert.deepEqual(page.logs, ['load', 'ran', 'said']);
});

test('a frame shown as it loads hears one load, and its page what it then posts', async () => {
  const page = await framed(
    'var box = document.createElement("div"); box.hidden = true; document.body.appendChild(box);' +
      `var i = add("", box); ${LISTENS} setTimeout(function () { box.hidden = false; }, 0);`,
    SAYS,
  );
  await page.until(() => page.logs.length > 1);
  await act(() => new Promise((r) => setTimeout(r, 100)));
  assert.deepEqual(page.logs, ['load', 'said']);
});

for (const [name, markup] of [
  ['an image', '<img src="/held.png">'],
  ['a style sheet', '<link rel="stylesheet" href="/held.css">'],
  ['a frame of its own', '<iframe src="/held.html"></iframe>'],
  [
    'an image its DOMContentLoaded put in',
    '<script>addEventListener("DOMContentLoaded", function () {' +
      ' document.body.appendChild(document.createElement("img")).src = "/held.png"; });</script>',
  ],
]) {
  test(`a frame's load waits for ${name}, and its pageshow comes after`, async () => {
    const page = await framed(
      'add();',
      `<!doctype html><body>${markup}<script>` +
        'addEventListener("load", function () { parent.log("window load"); });' +
        'addEventListener("pageshow", function () { parent.log("pageshow"); });' +
        '</script>',
    );
    await page.until(() => page.held.length > 0);
    await act(() => new Promise((r) => setTimeout(r, 150)));
    assert.deepEqual(page.logs, [], 'nothing while it is on its way');
    assert.ok(page.held.length > 0, 'it was asked for');
    for (const go of page.held) go();
    await page.until(() => page.logs.length > 2);
    assert.deepEqual(page.logs, ['window load', 'load', 'pageshow']);
  });
}

test("the layout a frame's load is told from is the one it is drawn with", async (t) => {
  // each frame's script leaves its document to be laid out again. The window
  // draws once each frame has one view: the one that runs a frame before it
  // is drawn is there for a moment beside the one that draws it, and a window
  // that drew in that moment laid each document out in both, whichever way
  // its `load` was told
  const body =
    `<!doctype html><body>${'<p>some text to lay out'.repeat(20)}<script>` +
    'document.body.appendChild(document.createElement("p")).textContent = "more";</script>';
  const cost = async (): Promise<number> => {
    const page = await framed('for (var n = 0; n < 4; n++) add();', body, true);
    const before = boxLayoutsMade();
    await page.answered(
      4,
      16,
      () => page.logs.length > 3,
      () => page.views() === 5,
    );
    assert.deepEqual(page.logs, ['load', 'load', 'load', 'load']);
    const made = boxLayoutsMade() - before;
    await cleanup();
    return made;
  };
  const soon = await cost();
  t.mock.method(HtmlViewNode.prototype, 'loadSoon', () => {});
  const late = await cost();
  t.diagnostic(`boxes laid out: ${soon}, and ${late} at the window's frame`);
  assert.ok(soon <= late, `${soon} boxes laid out, and ${late} without`);
});

test('a document that comes to a frame the page draws is mounted once, and one in a frame it stops drawing is held', async (t) => {
  const page = await framed(
    'for (var n = 0; n < 4; n++) add();' +
      'var said = 0; onmessage = function () { said += 1; if (said < 4) return;' +
      ' setTimeout(function () { document.querySelectorAll("iframe").forEach(' +
      'function (f) { f.style.display = "none"; }); log("hidden"); }, 200); };',
    '<!doctype html><body>frame<script>' +
      'parent.postMessage("here", "*");</script>',
    true,
  );
  const P = HtmlViewNode.prototype as unknown as {
    destroySubtree(): void;
    _noteEmbedding(...args: unknown[]): unknown;
  };
  const { destroySubtree, _noteEmbedding } = P;
  const up = new Set<unknown>();
  let gone = 0;
  P.destroySubtree = function () {
    gone += 1;
    up.delete(this);
    destroySubtree.call(this);
  };
  P._noteEmbedding = function (...args) {
    up.add(this);
    return _noteEmbedding.apply(this, args);
  };
  t.after(() => void Object.assign(P, { destroySubtree, _noteEmbedding }));
  let before = -1;
  await page.answered(4, 16, () => {
    if (page.logs.filter((l) => l === 'load').length === 4 && before < 0) {
      before = gone;
    }
    return page.logs.includes('hidden');
  });
  // what went as the documents came: the four blank ones, and none that a
  // holder had mounted beside the page's own
  assert.equal(before, 4);
  // and the four hidden have a view of the holder's each
  await page.until(() => gone === 8 && up.size === 4);
  assert.deepEqual([gone, up.size], [8, 4]);
});
