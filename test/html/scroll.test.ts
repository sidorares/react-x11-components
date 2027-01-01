// <Html> — scroll containers inside a document (`layout/scroll.ts`): a box
// whose `overflow` scrolls moves what it holds by its offset, under the
// wheel and the handle, and everything that reads a box finds it there.
import { afterEach, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import {
  act,
  cleanup,
  expectPixel,
  fireEvent,
  pixelAt,
  renderX11,
  screen,
  userEvent,
} from 'react-x11/test';
import {
  XK_DOWN,
  XK_END,
  XK_HOME,
  XK_PAGE_DOWN,
  XK_SPACE,
} from 'react-x11/keysyms';
import type { DrawnNode } from 'react-x11';

import { Html, removeNode } from '../../src/html/index.js';
import { useHtmlHandle } from '../../src/index.js';
import { snapClock } from '../../src/html/node.js';
import { holdClock } from '../held-clock.js';
import type { HtmlViewNode } from '../../src/html/index.js';
import { Cascade } from '../../src/html/css/cascade.js';
import { extentWalked } from '../../src/html/layout/scroll.js';
import {
  FONTS,
  boxOf,
  bytesApart,
  damageOf,
  fillsOf,
  findById,
  h,
  linesOf,
  metric,
  paneOf,
  pixelsIn,
  rebuilt,
  render,
  renderScrolled,
  snapshot,
  treeOf,
  view,
} from './harness.js';

afterEach(cleanup);

const ROWS = Array.from(
  { length: 10 },
  (_, i) =>
    `<div id="r${i}" class="row" style="background:${i % 2 ? '#0000ff' : '#ff0000'}"></div>`,
).join('');

/** A page with a list 100px tall of ten rows 40px tall, scrolling, under
 *  a header and over a footer, in a pane 300px tall. */
const LIST =
  '<style>body{margin:0}#head{height:20px;background:#00ff00}' +
  '#s{height:100px;overflow-y:auto;background:#ffffff}.row{height:40px}' +
  '#foot{height:20px;background:#ff00ff}</style>' +
  `<div id="head"></div><div id="s">${ROWS}</div><div id="foot"></div>`;

const el = (node: HtmlViewNode, id: string) => findById(node.document, id)!;
type El = ReturnType<typeof el>;

/** A turn of the wheel at a point in the document, in notches down. */
async function wheel(node: HtmlViewNode, x: number, y: number, notches = 1) {
  const dx = x - node.abs.width / 2;
  const dy = y - node.abs.height / 2;
  await act(async () =>
    fireEvent.wheel(node as unknown as DrawnNode, {
      dx,
      dy,
      deltaY: notches,
    }),
  );
}

test('the wheel over a scroll container scrolls what it holds, and the page around it stays', async () => {
  const { el: node } = await renderScrolled(LIST, 300);
  const list = el(node, 's');
  assert.deepEqual(node.scrollStateOf(list), {
    x: 0,
    y: 0,
    width: 400,
    height: 400,
    clientWidth: 400,
    clientHeight: 100,
    clientTop: 0,
    clientLeft: 0,
  });
  await wheel(node, 50, 50);
  // a notch is 48px (core's `WHEEL_NOTCH_PX`)
  assert.equal(node.scrollStateOf(list)?.y, 48);
  assert.equal(boxOf(node, 'r0').y, 20 - 48, 'the rows moved up');
  assert.equal(boxOf(node, 'r2').y, 20 + 80 - 48);
  assert.equal(boxOf(node, 's').y, 20, 'and the list did not');
  assert.equal(boxOf(node, 'foot').y, 120, 'nor what is after it');
  assert.equal(paneOf(node).scrollY, 0, 'nor the pane');
  // what is under a point is what is drawn there now
  assert.equal(node.elementAtPoint(50, 25)?.attribs.id, 'r1');
  assert.equal(
    node.elementAtPoint(50, 5)?.attribs.id,
    'head',
    'a row scrolled out above the list is no part of the header',
  );
  // and the rect a script reads
  assert.deepEqual(node.elementRect(el(node, 'r2')), {
    x: 0,
    y: 52,
    width: 400,
    height: 40,
  });
});

metric(
  'a scroll container draws what it holds where it is scrolled to, cut to its scrollport',
  async () => {
    const { el: node, result } = await renderScrolled(LIST, 300);
    await expectPixel(result.ctx, 10, 30, '#ff0000', {
      message: 'r0 at first',
    });
    node.scrollElementTo(el(node, 's'), { y: 40 });
    await act();
    await expectPixel(result.ctx, 10, 30, '#0000ff', {
      message: 'r1 at the top',
    });
    await expectPixel(result.ctx, 10, 10, '#00ff00', {
      message: 'the header, with nothing scrolled over it',
    });
    await expectPixel(result.ctx, 10, 125, '#ff00ff', {
      message: 'and the footer',
    });
  },
);

test('the wheel goes on to the pane around the document where the scroll container can go no further', async () => {
  const tall =
    LIST.replace('#foot{height:20px', '#foot{height:600px') + '<p>after</p>';
  const { el: node } = await renderScrolled(tall, 300);
  const list = el(node, 's');
  node.scrollElementTo(list, { y: 1000 });
  await act();
  assert.equal(node.scrollStateOf(list)?.y, 300, 'kept within its reach');
  await wheel(node, 50, 50);
  assert.equal(node.scrollStateOf(list)?.y, 300);
  assert.ok(paneOf(node).scrollY > 0, 'the pane scrolled instead');
  // and up again, once the gesture is over, the list takes it: core latches
  // a gesture's wheels to the pane it started on until the wheel has been
  // quiet for 250 ms (react-x11 3.2.1, its `WHEEL_LATCH_MS`), and waiting
  // longer than that can only end it
  await new Promise((r) => setTimeout(r, 300));
  await wheel(node, 50, 50 + paneOf(node).scrollY, -1);
  assert.equal(node.scrollStateOf(list)?.y, 300 - 48);
});

test("a scroll container's overscroll-behavior keeps the wheel, a finger and the scroll keys from the page around it, on its axis, with nothing to scroll in it as much", async () => {
  // CSS Overscroll Behavior 1, 3 (WPT's css-overscroll-behavior): the page
  // scrolled behind a panel at its end
  const page = (style: string) =>
    LIST.replace('#foot{height:20px', '#foot{height:600px').replace(
      '<div id="s">',
      `<div id="s" tabindex="0" style="${style}">`,
    );
  const moved = async (style: string, by: 'wheel' | 'key' | 'finger') => {
    const { el: node } = await renderScrolled(page(style), 300);
    const list = el(node, 's');
    node.scrollElementTo(list, { y: 1000 });
    await act();
    if (by === 'wheel') await wheel(node, 50, 50);
    else if (by === 'finger') {
      node.touchStart(50, 50);
      await act(async () => void node.touchPan(0, -40));
    } else await act(async () => void node.scrollForKey('y', 'line', 1, list));
    // a key's scroll glides
    for (let i = 0; by === 'key' && i < 20 && !paneOf(node).scrollY; i += 1) {
      await act(async () => void (await new Promise((r) => setTimeout(r, 10))));
    }
    const y = paneOf(node).scrollY;
    await cleanup();
    return y > 0;
  };
  for (const by of ['wheel', 'finger', 'key'] as const) {
    assert.equal(await moved('', by), true, `${by}: on to the page`);
    for (const kept of ['contain', 'none']) {
      const style = `overscroll-behavior:${kept}`;
      assert.equal(await moved(style, by), false, `${by}: ${kept}`);
    }
    const across = 'overscroll-behavior-x:contain';
    assert.equal(await moved(across, by), true, `${by}: the other axis`);
  }
  const hidden = 'overflow:hidden;overscroll-behavior:contain';
  assert.equal(await moved(hidden, 'wheel'), false, 'and one no user scrolls');
  // clipped on the axis, it is no scroll container there (WPT's
  // overscroll-behavior-single-axis)
  const clipped =
    'overflow-x:scroll;overflow-y:clip;overscroll-behavior-y:contain';
  assert.equal(await moved(clipped, 'wheel'), true, 'an axis it clips');
});

test('scroll-axis-lock: none scrolls a container, or the viewport where the root says it, on both axes under a wheel mostly along one', async () => {
  // CSS Overflow 5, scroll axis locking: a gesture mostly along one axis is
  // kept to it, as core keeps it, but where what it scrolls says `none`
  // (WPT's css-overflow/scroll-axis-lock-none-wheel*)
  const turn = (node: HtmlViewNode, deltaX: number, deltaY: number) =>
    act(async () =>
      fireEvent.wheel(node as unknown as DrawnNode, {
        dx: 50 - node.abs.width / 2,
        dy: 50 - node.abs.height / 2,
        deltaX,
        deltaY,
        smooth: true,
      }),
    );
  const list = (style: string) =>
    '<!doctype html><style>body{margin:0}#s{width:200px;height:100px;' +
    `overflow:scroll;${style}}#w{width:900px;height:900px}</style>` +
    '<div id="s"><div id="w"></div></div>';
  const scrolled = async (style: string) => {
    const { el: node } = await renderScrolled(list(style), 300);
    // a quarter of a notch across, two down, then on in the same gesture
    await turn(node, 0.25, 2);
    await turn(node, 0.25, 0);
    const { x, y } = node.scrollStateOf(el(node, 's'))!;
    cleanup();
    return [x, y];
  };
  assert.deepEqual(await scrolled(''), [0, 96], 'kept to the axis');
  assert.deepEqual(await scrolled('scroll-axis-lock:none'), [24, 96]);
  // the viewport's is the root element's, and not the body's
  const page = async (style: string) => {
    const { el: node } = await renderScrolled(
      `<!doctype html><html><head><style>${style}body{margin:0;width:2000px;` +
        'height:2000px}</style></head><body></body></html>',
      300,
    );
    await turn(node, 0.25, 2);
    const pane = paneOf(node) as unknown as { scrollX: number };
    const at = [pane.scrollX, paneOf(node).scrollY];
    cleanup();
    return at;
  };
  assert.deepEqual(await page('html{scroll-axis-lock:none}'), [12, 96]);
  assert.deepEqual(await page('body{scroll-axis-lock:none}'), [0, 96]);
});

test('a scroll container whose origin is at its end scrolls to whole pixels at both ends, where what it holds spills a fraction past the other', async () => {
  // Chromium's: scrollLeft 0 as far right as an `rtl` container goes, and
  // -(scrollWidth - clientWidth) as far left, each a whole pixel, as
  // `maxScroll` takes how far it goes. The origin kept the fraction, and a
  // script that scrolled right read -0.28 (css-overflow/unicode-bidi-
  // plaintext-scroll-direction)
  const { el: node } = await renderScrolled(
    '<style>body{margin:0}#s{direction:rtl;width:50px;height:20px;' +
      'overflow-x:auto}#w{width:100.4px;height:10px}</style>' +
      '<div id="s"><div id="w"></div></div>',
    300,
  );
  const s = el(node, 's');
  const right = node.scrollElementTo(s, { x: 100000 })!;
  assert.equal(right.x, 0);
  const state = node.scrollStateOf(s)!;
  const left = node.scrollElementTo(s, { x: -100000 })!;
  assert.equal(left.x, -(state.width - state.clientWidth));
  assert.equal(left.x, Math.round(left.x));
});

metric(
  "a change inside a scroll container repaints its bars where it moves how far what it holds reaches, though the container's box, style and ink are as they were",
  async () => {
    // css-overflow/dynamic-visible-to-clip-001: a box that comes to clip
    // what it holds takes a 5000px block out of the scroller's reach, and
    // the scroller's thumb is drawn no more; a compared build claimed only
    // the box, and the thumb stayed drawn where it was
    let handle: ReturnType<typeof useHtmlHandle> | null = null;
    function Doc() {
      handle = useHtmlHandle();
      return h(Html, {
        source:
          '<!doctype html><style>body{margin:0}#t{width:100px;height:100px}' +
          '#c{overflow:auto;height:300px}#f{height:5000px;background:blue}' +
          '</style><div id="c"><div id="t"><div id="f"></div></div></div>',
        partial: false,
        ref: handle.ref,
        'data-testname': 'doc',
      });
    }
    const result = await renderX11(
      h(
        'box',
        { style: { width: 400, height: 400, overflow: 'scroll' } },
        h(Doc),
      ),
      { width: 400, height: 400, fonts: FONTS! },
    );
    await act();
    const node = view(screen.getByTestName('doc') as DrawnNode);
    const c = el(node, 'c');
    // where the thumb is drawn, on the right of the scroller, at its top
    const state = node.scrollStateOf(c)!;
    const thumbX = state.clientWidth - 5;
    const thumbAt = async () => pixelAt(result.ctx, thumbX, 4);
    assert.notDeepEqual(await thumbAt(), [255, 255, 255], 'a thumb at first');
    const target = el(node, 't');
    target.attribs.style = 'overflow: clip';
    await act(() =>
      handle!.refresh([{ type: 'attributes', target, attributeName: 'style' }]),
    );
    await act();
    assert.equal(node.scrollStateOf(c)?.height, 300);
    assert.deepEqual(await thumbAt(), [255, 255, 255], 'and none after');
  },
);

/** A row of two boxes in a scroll container, `#t` styled `from`. */
const MOVED = (css: string, from = '') =>
  '<style>body{margin:0}#s{display:flex;overflow:auto;width:200px;' +
  'height:40px}#s>div{flex:none;width:60px;height:36px;margin:2px;' +
  `background:#cccccc}${css}</style><div id="c"><div id="s">` +
  `<div id="t" style="${from}"></div><div></div></div></div>`;

const styled = (node: HtmlViewNode, style: string) => {
  const target = el(node, 't');
  target.attribs.style = style;
  return [{ type: 'attributes', target, attributeName: 'style' } as const];
};

/** Two blocks of words in `MOVED`'s container, as wide as it lets them. */
const WORDS =
  '#s{display:block;height:90px}#s>div{width:auto;height:auto;margin:0}' +
  '#s>div::after{content:"words enough to break where a bar takes its room"}';

metric(
  'a transform taken in place draws the thumb of the scroll container around it again, where what it holds comes to reach further or less far',
  async () => {
    // the box is restyled where it is, with no layout, and how far the
    // container reaches moves with it (CSS Overflow 3, 2.2): only the box's
    // own ink was claimed, and the thumb stayed drawn as it was
    const classic = { scrollbars: 'classic' };
    type Case = [string, string, string, string, Record<string, unknown>?];
    const cases: Case[] = [
      ['a thumb down the side comes', '', '', 'translate:0 10px'],
      ['and goes', '', 'transform:translateY(10px)', ''],
      ['and gets shorter', '#s>div{height:60px}', '', 'translate:0 10px'],
      ['one along the bottom comes', '', '', 'transform:translateX(160px)'],
      ['and goes', '', 'transform:translateX(160px)', ''],
      ['by a scale', '', '', 'scale:1.5'],
      [
        'in a classic track, which is there already',
        '#s{overflow:scroll;height:60px}',
        '',
        'translate:0 40px',
        classic,
      ],
      ['a classic bar takes its room', '', '', 'translate:0 10px', classic],
      ['and gives it back', '', 'translate:0 10px', '', classic],
      // a cell kept from the layout before has to be told to look again
      [
        'a classic bar comes to a container in a table cell',
        '#c{display:table-cell}',
        '',
        'translate:0 10px',
        classic,
      ],
      [
        'on a surface kept of a faded box around the container',
        '#c{opacity:.5;height:80px}',
        '',
        'translate:0 10px',
      ],
      [
        'in the classic track of a container that is turned',
        '#s{overflow:scroll;height:60px;margin:30px;transform:rotate(8deg)}',
        '',
        'translate:0 40px',
        classic,
      ],
      [
        'on a surface kept of the container itself, faded',
        '#s{opacity:.6}',
        '',
        'translate:0 10px',
      ],
      [
        'in the classic track of a container that is scaled',
        '#s{overflow:scroll;height:60px;margin-left:40px;' +
          'transform:scale(.8);transform-origin:0 0}',
        '',
        'translate:0 40px',
        classic,
      ],
      // what it holds is narrower by the bar, so its words break elsewhere
      [
        'a classic bar takes its room from words that wrap',
        WORDS,
        '',
        'translate:0 60px',
        classic,
      ],
      ['and gives it back to them', WORDS, 'translate:0 60px', '', classic],
    ];
    for (const [what, css, from, to, props] of cases) {
      const { result, node } = await render(MOVED(css, from), 300, props);
      const v = view(node);
      await snapshot(result, v);
      const reach = () => {
        const at = v.scrollStateOf(el(v, 's'))!;
        return [at.width, at.height, at.clientWidth, at.clientHeight];
      };
      const was = reach();
      const tree = treeOf(v);
      await act(() => v.touchDocument(styled(v, to)));
      assert.ok(treeOf(v) === tree, `${what}: the boxes were built again`);
      assert.notDeepEqual(reach(), was, `${what}: it reaches as it did`);
      const drawn = await snapshot(result, v);
      assert.strictEqual(bytesApart(drawn, await rebuilt(result, v)), 0, what);
      await cleanup();
    }
  },
);

metric(
  'a transform taken in place draws the thumb of a scroll container fixed to the viewport where the pane has it',
  async () => {
    for (const scrollbars of ['classic', 'overlay']) {
      cleanup();
      const { el: node, result } = await renderScrolled(
        MOVED(
          '#s{position:fixed;top:0;left:0;overflow:scroll;height:60px}' +
            'body{height:900px}',
        ),
        200,
        300,
        { scrollbars },
      );
      paneOf(node).scrollTo({ y: 100 });
      await act();
      // the window, since the element starts above it now
      const shown = async () => {
        await act();
        return pixelsIn(result.ctx, { x: 0, y: 0, width: 300, height: 200 });
      };
      await shown();
      const tree = treeOf(node);
      await act(() => node.touchDocument(styled(node, 'translate:0 40px')));
      assert.ok(treeOf(node) === tree, 'the boxes were built again');
      const drawn = await shown();
      // nothing overflowed before, so an overlay bar has its thumb only now:
      // without one here, the two below would agree with neither drawn
      if (scrollbars === 'overlay') {
        await expectPixel(result.ctx, 195, 5, '#bfbfbf', { message: 'thumb' });
      }
      await rebuilt(result, node);
      assert.strictEqual(bytesApart(drawn, await shown()), 0, scrollbars);
    }
  },
);

metric(
  'a transform that leaves how far a scroll container reaches as it was claims nothing of its thumbs',
  async () => {
    // a thumb that is where it was is not painted again: the strips a bar
    // can be in are every edge of the container, which core would paint as
    // the whole of it, at every frame of a spinner in a list
    const { result, node } = await render(
      '<style>body{margin:0}#s{overflow:auto;width:200px;height:100px}' +
        '#s>div{width:40px;height:40px;background:#cccccc}#s>#f{height:400px}' +
        '</style><div id="s"><div id="t"></div><div id="f"></div></div>',
      300,
    );
    const v = view(node);
    await snapshot(result, v);
    const damage = await damageOf(v, () =>
      v.touchDocument(styled(v, 'translate:10px')),
    );
    assert.ok(damage.length > 0 && !damage.includes(v), 'all of it repainted');
    for (const rect of damage as { x: number; width: number }[]) {
      assert.ok(
        rect.x + rect.width < v.abs.x + 100,
        `claimed to ${rect.x + rect.width - v.abs.x}`,
      );
    }
  },
);

test('the wheel over a field in a scroll container scrolls the container, and goes on to the page past its end', async () => {
  // the field's widget is mounted beside the document, where core's walk
  // out from it met nothing of the document's but the page's pane
  const { el: node } = await renderScrolled(
    '<style>body{margin:0}#s{height:100px;overflow-y:auto}</style>' +
      '<div id="s"><input id="f" style="display:block;width:200px;height:40px">' +
      '<div style="height:90px"></div></div><div style="height:900px"></div>',
    300,
  );
  const turn = async () => {
    const field = screen.getByRole('textbox') as unknown as DrawnNode;
    await act(async () => fireEvent.wheel(field, { deltaY: 1 }));
  };
  const list = el(node, 's');
  await turn();
  assert.equal(node.scrollStateOf(list)?.y, 30, 'as far as the list goes');
  assert.equal(paneOf(node).scrollY, 0, 'and the page stays');
  await turn();
  assert.equal(node.scrollStateOf(list)?.y, 30);
  assert.ok(paneOf(node).scrollY > 0, 'and then the page');
});

test("the root's overscroll-behavior keeps a wheel the viewport has no room for from the box around the document", async () => {
  // CSS Overscroll Behavior 1, 3: the root's value is the viewport's, and
  // `contain` or `none` stops the wheel going on to what is around the
  // document where the viewport can go no further, as a frame's page does
  // under it in every engine (css-overscroll-behavior/overscroll-behavior-
  // root). Core asks each node out from the pointer whether it takes the
  // wheel; the element takes it and moves nothing
  const page = (root: string) =>
    `<!doctype html><html><head><style>body{margin:0}${root}</style></head>` +
    '<body><div style="height:2000px"></div></body></html>';
  const { el: contained } = await renderScrolled(
    page(':root{overscroll-behavior-y:contain}'),
    300,
  );
  assert.equal(contained.canScroll(0, -1), true, 'at the top, up stays');
  assert.equal(contained.canScroll(0, 1), false, 'down, the pane takes it');
  assert.equal(contained.canScroll(-1, 0), false, 'across is not contained');
  contained.scrollBy({ y: -48 });
  await act();
  assert.equal(paneOf(contained).scrollY, 0, 'and moves nothing');
  const { el: none } = await renderScrolled(
    page(':root{overscroll-behavior:none}'),
    300,
  );
  assert.equal(none.canScroll(-1, 0), true);
  const { el: plain } = await renderScrolled(page(''), 300);
  assert.equal(plain.canScroll(0, -1), false, 'auto chains');
});

test('a box positioned in a scaled one makes the document as large as it is drawn, not as it was laid out', async () => {
  // CSS Overflow 3, 2.2 (WPT's svg/text/reftests/transform-dynamic-change,
  // whose scroll bars said so): 1500 by 2000
  const { el: node } = await renderScrolled(
    '<style>body{margin:0}#s{position:absolute;left:0;top:0;transform-origin:0 0;transform:scale(.4)}' +
      '#b{position:absolute;left:0;top:0;width:1500px;height:2000px}</style>' +
      '<div id="s"><div id="b"></div></div>',
    300,
  );
  await act();
  assert.deepEqual(node.documentSize(), { width: 600, height: 800 });
});

test('a document wider than its window scrolls the pane around it across, as far as its scrollable overflow reaches, and a fixed box stays', async () => {
  // CSS Overflow 3, 2.2: the viewport's scrollable overflow is the root's
  // and what it holds; the element stays its window's width, and a box of
  // no size where the overflow ends is what core's pane scrolls to
  const { el: node } = await renderScrolled(
    '<style>body{margin:0}#wide{width:1000px;height:10px;margin-left:30px}' +
      '#fixed{position:fixed;left:1500px;top:0;width:10px;height:10px}' +
      '#off{position:absolute;left:-500px;width:10px;height:10px}</style>' +
      '<div id="wide"></div><div id="fixed"></div><div id="off"></div>',
    300,
  );
  await act();
  type Pane = {
    contentWidth: number;
    scrollX: number;
    scrollTo(to: { x: number }): void;
  };
  const pane = paneOf(node) as unknown as Pane;
  // to the wide block's right edge: the fixed box scrolls with nothing, and
  // what spills past the left is out of reach
  assert.equal(node.documentSize().width, 1030);
  assert.equal(node.abs.width, 400, 'the element stays its window wide');
  assert.equal(pane.contentWidth, 1030, 'the pane reaches the end');
  await act(() => pane.scrollTo({ x: 200 }));
  assert.equal(pane.scrollX, 200);
  // and a page as narrow as its window reaches nowhere past it
  const { el: narrow } = await renderScrolled('<p>x</p>', 300);
  assert.equal(narrow.documentSize().width, 400);
  assert.equal((paneOf(narrow) as unknown as Pane).contentWidth, 400);
});

metric(
  'what a document wider than its window draws past the element is painted once the pane scrolls across to it',
  async () => {
    // core culls a node by its box and its `paintOverhang`, and the element
    // is its window wide however far the document reaches: red 600px in,
    // past the element's 400, is drawn at 100 once the pane is 500 across
    const { el: node, result } = await renderScrolled(
      '<style>body{margin:0}#s{width:3000px;height:10px}' +
        '#r{position:absolute;left:600px;top:0;width:100px;height:50px;' +
        'background:#ff0000}</style><div id="s"></div><div id="r"></div>',
      300,
    );
    await act();
    type Pane = { scrollTo(to: { x: number }): void };
    const pane = paneOf(node) as unknown as Pane;
    await act(() => pane.scrollTo({ x: 500 }));
    await act();
    await expectPixel(result.ctx, 150, 5, '#ff0000', {
      message: 'the block past the element, scrolled in',
    });
    await expectPixel(result.ctx, 50, 5, '#ffffff', {
      message: 'and the canvas before it',
    });
  },
);

metric(
  'a vertical-rl document, its root box an anonymous one around the frame the root element turns, starts the pane at its scroll origin, at its right',
  async () => {
    // the principal writing mode is the root element's, under the anonymous
    // box that stands for the viewport (CSS Writing Modes 4, 8)
    const { el: node } = await renderScrolled(
      '<html style="writing-mode: vertical-rl"><style>body{margin:0}' +
        '#wide{width:1000px;height:10px;background:#0000ff}</style>' +
        '<div id="wide"></div></html>',
      300,
    );
    await act();
    await act();
    const pane = paneOf(node) as unknown as { scrollX: number };
    assert.ok(node.scrollOriginX() > 0, 'what spills past the left scrolls');
    assert.equal(pane.scrollX, node.scrollOriginX(), 'started at the origin');
  },
);

test('a positioned box at the corner of a vertical root element reaches no further than the viewport, which the document is laid out again in as it comes to its height', async () => {
  // a box in the root element's frame is laid out in the frame's axes,
  // which were read as the page's: a 100px box at `left: 0` of a
  // `vertical-lr` root reached a viewport's width past its right and its
  // foot, and the root, laid out as the pane was before it had a height,
  // kept that height. Chrome: the viewport's own, 500 by 400; WPT
  // css-view-transitions/new-root-vertical-writing-mode drew a scroll bar
  for (const mode of ['vertical-lr', 'vertical-rl']) {
    for (const position of ['absolute', 'fixed']) {
      const { el } = await renderScrolled(
        `<html style="writing-mode:${mode}"><style>body{margin:0}</style>` +
          `<div style="position:${position};left:0;top:0;width:100px;` +
          'height:100px;background:#00ff00"></div></html>',
        400,
        500,
      );
      await act();
      assert.deepEqual(
        el.documentSize(),
        { width: 500, height: 400 },
        `${mode}, ${position}`,
      );
      cleanup();
    }
  }
});

metric(
  'a vertical-rl rtl document starts the pane at its scroll origin, at its bottom',
  async () => {
    // CSS Overflow 3, 2.3: the viewport's scroll origin is at its block
    // start and inline start; a vertical-rl line under rtl runs upwards, so
    // what spills does so past the top, and the pane starts at the bottom
    const { el: node } = await renderScrolled(
      '<html dir="rtl" style="writing-mode: vertical-rl"><style>body{margin:0}' +
        '#tall{width:10px;height:1000px;background:#0000ff}</style>' +
        '<div id="tall"></div></html>',
      300,
    );
    await act();
    await act();
    const pane = paneOf(node) as unknown as { scrollY: number };
    assert.ok(node.scrollOriginY() > 0, 'what spills past the top scrolls');
    assert.equal(pane.scrollY, node.scrollOriginY(), 'started at the origin');
  },
);

metric(
  'an rtl document that spills past its left starts the pane at its scroll origin, at its right, and scrolls left into the spill',
  async () => {
    // CSS Overflow 3, 2.3: the viewport's scroll origin is at its right in
    // an rtl document, and what spills past its left scrolls; the document
    // is drawn that far in, and the pane starts there
    const { el: node, result } = await renderScrolled(
      '<html dir="rtl"><style>body{margin:0}' +
        '#wide{width:1000px;height:10px;background:#0000ff}' +
        '#red{width:50px;height:20px;background:#ff0000}</style>' +
        '<div id="red"></div><div id="wide"></div></html>',
      300,
    );
    await act();
    await act();
    type Pane = { scrollX: number; scrollTo(to: { x: number }): void };
    const pane = paneOf(node) as unknown as Pane;
    // 1000px from the right of a 400px window spills 600 past its left
    assert.equal(node.documentSize().width, 1000);
    assert.equal(node.scrollOriginX(), 600);
    assert.equal(pane.scrollX, 600, 'started at the origin');
    await expectPixel(result.ctx, 390, 5, '#ff0000', {
      message: 'the right edge in view, where the red block starts',
    });
    await act(() => pane.scrollTo({ x: 0 }));
    await act();
    await expectPixel(result.ctx, 5, 25, '#0000ff', {
      message: 'and the spill past the left, scrolled to',
    });
  },
);

test('a document scrolled across by more than its width is still under the pointer', async () => {
  // the element is as wide as its pane, and scrolled off by all of that no
  // press was the document's, and no wheel reached what scrolls in it
  const pressed: string[] = [];
  const { el: node } = await renderScrolled(
    '<!DOCTYPE html><style>body{margin:0;width:1200px;height:200px}' +
      'a{position:absolute;left:1000px;top:0;width:80px;height:40px}' +
      '#s{position:absolute;left:1000px;top:50px;width:80px;height:80px;' +
      'overflow:auto}#s div{height:400px}</style>' +
      '<a href="#there"></a><div id="s"><div></div></div>',
    200,
    400,
    { onLink: (href: string) => void pressed.push(href) },
  );
  await act();
  const pane = paneOf(node) as unknown as {
    scrollX: number;
    abs: { x: number; y: number };
    scrollTo(to: { x: number }): void;
  };
  await act(() => pane.scrollTo({ x: 800 }));
  assert.equal(pane.scrollX, 800);
  // a point in the pane, from the middle of the element
  const at = (x: number, y: number) => ({
    dx: pane.abs.x + x - (node.abs.x + node.abs.width / 2),
    dy: pane.abs.y + y - (node.abs.y + node.abs.height / 2),
  });
  const over = node as unknown as DrawnNode;
  await act(async () => fireEvent.click(over, at(220, 20)));
  assert.deepEqual(pressed, ['#there'], 'the link 220px into the pane');
  await act(async () => fireEvent.wheel(over, { ...at(220, 90), deltaY: 1 }));
  assert.equal(node.scrollStateOf(el(node, 's'))?.y, 48, 'and the list');
});

test('a document that spills past its window, scrolled across, claims its repaints with reasons core knows', async (t) => {
  // core warns in development of a reason outside its set, at every claim:
  // the scroll origin followed (`_followOrigin`), the reach told
  // (`_reportReach`) and a scroll across held for it (`oweScrollReach`)
  // each claimed with `'paint'`, which is none
  const warn = t.mock.method(console, 'warn', () => {});
  const { el: node } = await renderScrolled(
    '<html dir="rtl"><style>body{margin:0}' +
      '#wide{width:1000px;height:10px;background:#0000ff}</style>' +
      '<div id="wide"></div></html>',
    300,
  );
  await act();
  await act();
  assert.equal(node.scrollOriginX(), 600, 'the origin was followed');
  await act(() => node.scrollViewport(-300, 0));
  await act();
  const unknown = warn.mock.calls
    .map((call) => String(call.arguments[0]))
    .filter((message) => message.includes('unknown reason'));
  assert.deepEqual(unknown, []);
});

test('a scroll container keeps where it is scrolled to through a layout at another width and a restyle', async () => {
  const { el: node, resize } = await renderScrolled(LIST, 300);
  const list = el(node, 's');
  node.scrollElementTo(list, { y: 100 });
  await act();
  assert.equal(boxOf(node, 'r0').y, 20 - 100);
  await resize(300, 300);
  assert.equal(node.scrollStateOf(list)?.y, 100);
  assert.equal(
    boxOf(node, 'r0').y,
    20 - 100,
    'the rows laid out again where it is scrolled to',
  );
  assert.equal(boxOf(node, 'r0').width, 300);
  // a build of the boxes too
  await act(async () => {
    el(node, 'r9').attribs.style += ';height:80px';
    node.touchDocument(null);
  });
  await act();
  assert.equal(node.scrollStateOf(list)?.height, 440);
  assert.equal(boxOf(node, 'r0').y, 20 - 100);
});

test('a scroll container keeps its anchor node where it is in the scrollport when what is above it grows, as CSS Scroll Anchoring 1 has it', async () => {
  const { el: node } = await renderScrolled(LIST, 300);
  const list = el(node, 's');
  node.scrollElementTo(list, { y: 100 });
  await act();
  // r2 starts at 80 and r3 at 120: r3 is the first row wholly in the
  // scrollport, from 100 to 200
  el(node, 'r0').attribs.style += ';height:80px';
  node.touchDocument(null);
  assert.equal(node.scrollStateOf(list)?.y, 140, 'the change read at once');
  assert.equal(boxOf(node, 'r3').y, 20 + 120 - 100, 'r3 where it was');
  // what is below it moves nothing
  el(node, 'r9').attribs.style += ';height:80px';
  node.touchDocument(null);
  assert.equal(node.scrollStateOf(list)?.y, 140);
  // nor where `overflow-anchor: none` takes it out
  list.attribs.style = 'overflow-anchor:none';
  node.touchDocument(null);
  el(node, 'r1').attribs.style += ';height:80px';
  node.touchDocument(null);
  assert.equal(node.scrollStateOf(list)?.y, 140);
  // and one scrolled to its start is not anchored
  list.attribs.style = '';
  node.touchDocument(null);
  node.scrollElementTo(list, { y: 0 });
  el(node, 'r0').attribs.style += ';height:120px';
  node.touchDocument(null);
  assert.equal(node.scrollStateOf(list)?.y, 0);
});

test('a scroll container that holds another anchors on what the inner one holds, and the inner one is adjusted first', async () => {
  // CSS Scroll Anchoring 1, 2.2, as Blink selects (WPT's
  // nested-overflow-subtree-layout): the inner scroll container is
  // partly in the outer one's scrollport, so selection goes on into it
  const page =
    '<style>body{margin:0}#o{overflow:hidden;width:200px;height:200px}' +
    '#i{overflow:auto;height:1000px}#i div{height:50px}</style>' +
    '<div id="o"><div id="i"><div id="a"></div><div id="b"></div>' +
    '<div id="c"></div></div></div>';
  const { el: node } = await renderScrolled(page, 300);
  const outer = el(node, 'o');
  node.scrollElementTo(outer, { y: 60 });
  await act();
  // b, from 50 to 100, is the first box partly in the scrollport from 60
  el(node, 'a').attribs.style = 'height:100px';
  node.touchDocument(null);
  assert.equal(node.scrollStateOf(outer)?.y, 110, 'b kept where it was');
  assert.equal(boxOf(node, 'b').y, -10, 'where it was in the scrollport');

  // both scrolled, and one anchor in both: the inner one keeps b where it
  // was, so the outer one finds it moved by nothing, whichever was
  // scrolled first
  const nested =
    '<style>body{margin:0}#o{overflow:hidden;width:200px;height:200px}' +
    '#pad{height:100px}#i{overflow:auto;height:150px}#tail{height:1000px}' +
    '#i div{height:50px}</style><div id="o"><div id="pad"></div>' +
    '<div id="i"><div id="a"></div><div id="b"></div><div id="c"></div>' +
    '<div id="d"></div><div id="e"></div></div><div id="tail"></div></div>';
  cleanup();
  const { el: two } = await renderScrolled(nested, 300);
  const o = el(two, 'o');
  const i = el(two, 'i');
  two.scrollElementTo(o, { y: 120 });
  two.scrollElementTo(i, { y: 60 });
  await act();
  const was = boxOf(two, 'b').y;
  el(two, 'a').attribs.style = 'height:100px';
  two.touchDocument(null);
  assert.equal(two.scrollStateOf(i)?.y, 110, 'the inner one adjusted');
  assert.equal(two.scrollStateOf(o)?.y, 120, 'and the outer one not again');
  assert.equal(boxOf(two, 'b').y, was);
});

test('the viewport keeps its anchor node where it is when a change above it lays the document out, but where a property that moves the anchor changed', async () => {
  const page =
    '<style>body{margin:0}div{height:100px}</style>' +
    '<div id="a"></div><div id="b"></div><div id="c"></div>' +
    '<div id="d"></div><div id="e" style="height:2000px"></div>';
  const { el: node } = await renderScrolled(page, 300);
  node.scrollViewport(0, 150);
  await act();
  el(node, 'a').attribs.style = 'height:200px';
  node.touchDocument(null);
  node.settle();
  assert.equal(node.viewportScroll().y, 250, 'b kept where it was');
  // a change to b's own position moves it, and is no anchoring's: b, from
  // 200 to 300, is partly in the viewport from 250, and is the anchor
  el(node, 'b').attribs.style = 'position:relative;top:10px';
  el(node, 'a').attribs.style = 'height:300px';
  node.touchDocument(null);
  node.settle();
  assert.equal(node.viewportScroll().y, 250);
});

test('what the user is typing in is the anchor ahead of what comes before it: an editable element with the focus, by the block its caret is in', async () => {
  // WPT's css-scroll-anchoring/focus-prioritized and
  // contenteditable-near-cursor
  const { el: node } = await renderScrolled(
    '<style>body{margin:0}div{height:100px}</style><div></div><div></div>' +
      '<div id="a"></div><div id="e" style="height:auto" contenteditable>' +
      '<div id="p"></div><div id="g"></div><div id="c">x</div></div>' +
      '<div style="height:2000px"></div>',
    500,
  );
  const grow = (id: string, px: number): number => {
    el(node, id).attribs.style = `height:${px}px`;
    node.touchDocument(null);
    node.settle();
    return node.viewportScroll().y;
  };
  node.scrollViewport(0, 150);
  await act();
  // with the focus nowhere what is first in view stays, and a grows below it
  assert.equal(grow('a', 150), 150);
  node.setFocus(el(node, 'e'));
  assert.equal(grow('a', 200), 200);
  // inside the host nothing moved its start
  assert.equal(grow('g', 150), 200);
  node.setCaret({ node: el(node, 'c'), offset: 0 });
  assert.equal(grow('g', 200), 250);
});

test('a box an anchor places is no scroll anchor: it goes where its anchor goes, and the page does not scroll after it', async () => {
  // a page that scrolled as it loaded was scrolled on by as far as a box
  // anchored to its sticky header went with the header (WPT's
  // anchor-scroll-to-sticky-005 and -006, as the timing had it)
  const page =
    '<style>body{margin:0}#a{position:absolute;position-anchor:--k;' +
    'position-area:bottom;width:20px;height:20px}#k{position:relative;' +
    'top:0;height:20px;anchor-name:--k}</style><div style="height:50px"></div>' +
    '<div id="a"></div><div style="height:2000px"><div style="height:90px">' +
    '</div><div id="k"></div></div>';
  const { el: node } = await renderScrolled(page, 300);
  node.scrollViewport(0, 100);
  await act();
  const was = boxOf(node, 'a').y;
  el(node, 'k').attribs.style = 'top:40px';
  node.touchDocument(null);
  node.settle();
  await act();
  assert.equal(boxOf(node, 'a').y, was + 40, 'after its anchor');
  assert.equal(node.viewportScroll().y, 100);
});

test('a box that takes no room is no anchor node, so what overflow-anchor: none takes out is not anchored through the empty block after it', async () => {
  // CSS Scroll Anchoring 1, 2.2, as Blink selects: a candidate that
  // occupies no space is passed over (WPT's exclude-inline and
  // opt-out-inner-table)
  const page =
    '<style>body{margin:0}#x{margin-bottom:50px}#no{overflow-anchor:none}' +
    '#end{margin-bottom:2000px}</style><div style="height:20px"></div>' +
    '<div id="x"></div><span id="no">out <span>[in]</span></span>' +
    '<div id="end"></div>';
  const { el: node } = await renderScrolled(page, 300);
  node.scrollViewport(0, 50);
  await act();
  el(node, 'x').attribs.style = 'margin-bottom:100px';
  node.touchDocument(null);
  node.settle();
  assert.equal(node.viewportScroll().y, 50, 'nothing to keep');
  // where the empty block has room, it is the anchor, and is kept
  el(node, 'end').attribs.style = 'height:20px';
  node.touchDocument(null);
  node.settle();
  el(node, 'x').attribs.style = 'margin-bottom:150px';
  node.touchDocument(null);
  node.settle();
  assert.equal(node.viewportScroll().y, 100, 'end kept where it was');
});

test('a change of scroll-padding alone moves no anchor: its place is kept from the scrollport, not from what the padding leaves of it', async () => {
  // CSS Scroll Anchoring 1, 2.3; WPT's scroll-padding-change: the padding
  // chooses the anchor and moves it nowhere
  const page =
    '<!DOCTYPE html><html id="r"><head><style>:root{scroll-padding-top:' +
    '100px}:root.no{scroll-padding-top:0}body{margin:0;height:4000px}' +
    'div{height:200px}</style></head><body><div id="s"></div>' +
    '<div id="a"></div></body></html>';
  const { el: node } = await renderScrolled(page, 300);
  node.scrollViewport(0, 250);
  await act();
  const root = el(node, 'r');
  root.attribs.class = 'no';
  node.touchDocument(null);
  node.settle();
  assert.equal(node.viewportScroll().y, 250, 'the padding gone');
  root.attribs.class = '';
  node.touchDocument(null);
  node.settle();
  assert.equal(node.viewportScroll().y, 250, 'and back');
  // what grows above still moves the anchor, and the viewport with it
  el(node, 's').attribs.style = 'height:250px';
  node.touchDocument(null);
  node.settle();
  assert.equal(node.viewportScroll().y, 300, 'a kept where it was');
});

test('a vertical-rl scroll container keeps its anchor node where it is across the page, its block axis, when a block before it grows', async () => {
  // CSS Scroll Anchoring 1, 2.3, along the block axis (WPT's
  // text-anchor-in-vertical-rl): the blocks run from the right, and the
  // anchor's block-start edge is its right one
  const page =
    '<style>body{margin:0}#s{writing-mode:vertical-rl;overflow:auto;' +
    'width:300px;height:300px}#s div{height:100%}</style><div id="s">' +
    '<div id="a" style="width:300px"></div><div id="b" style="width:400px">' +
    '</div><div id="c" style="width:300px"></div></div>';
  const { el: node } = await renderScrolled(page, 400);
  const s = el(node, 's');
  node.scrollElementTo(s, { x: -300 });
  await act();
  assert.equal(node.scrollStateOf(s)?.x, -300);
  // b, from 300 to 700 from the right, is the first block in the
  // scrollport, which runs from 300 to 600
  const was = node.elementRect(el(node, 'b'))!.x;
  el(node, 'a').attribs.style = 'width:400px';
  node.touchDocument(null);
  assert.equal(node.scrollStateOf(s)?.x, -400, 'b kept where it was');
  assert.equal(node.elementRect(el(node, 'b'))!.x, was);
  // what is after it moves nothing
  el(node, 'c').attribs.style = 'width:500px';
  node.touchDocument(null);
  assert.equal(node.scrollStateOf(s)?.x, -400);
  // and one scrolled to its start is not anchored
  node.scrollElementTo(s, { x: 0 });
  el(node, 'a').attribs.style = 'width:200px';
  node.touchDocument(null);
  assert.equal(node.scrollStateOf(s)?.x, 0);
});

test('a vertical-rl document keeps its anchor node where it is in the viewport, across the page, when a block before it changes', async () => {
  // the viewport's block axis is the principal writing mode's (CSS Writing
  // Modes 4, 8), which runs its blocks from the right here
  const page =
    '<!DOCTYPE html><style>html{writing-mode:vertical-rl;width:800px}' +
    'body{margin:0}div{width:100px;height:100px}</style><div id="p"></div>' +
    '<div id="a"></div><div id="b"></div><div id="c"></div>';
  const { el: node } = await renderScrolled(page, 300, 200);
  await act();
  // the pane starts at its right, at 600, and is scrolled 150 into what
  // spills past its left: a, from 600 to 700, is the first block in it
  node.scrollViewport(450, 0);
  await act();
  assert.equal(node.viewportScroll().x, 450);
  // where it is in the viewport: its rect is the document's
  const inView = () =>
    node.elementRect(el(node, 'a'))!.x - node.viewportScroll().x;
  const was = inView();
  el(node, 'p').attribs.style = 'width:70px';
  node.touchDocument(null);
  node.settle();
  assert.equal(node.viewportScroll().x, 480, 'a kept where it was');
  assert.equal(inView(), was);
});

test('a vertical-rl document whose viewport comes to under half as wide stays as far from its scroll origin, at its right, as it was', async () => {
  // WPT's css-scroll-anchoring/vertical-rl-viewport-size-change-000: a width
  // that small was laid out first as core's question about the document's
  // size, and the pane was left where it was from the left
  const page =
    '<!DOCTYPE html><style>html{writing-mode:vertical-rl}body{margin:0}' +
    'div{height:50px}</style><div style="width:100px"></div>' +
    '<div id="a" style="width:100px"></div><div style="width:1000px"></div>';
  const { el: node, resize } = await renderScrolled(page, 100, 300);
  await act();
  assert.equal(node.viewportScroll().x, 900);
  node.scrollViewport(800, 0);
  await act();
  await resize(100, 100);
  await act();
  assert.equal(node.viewportScroll().x, 1000);
});

metric(
  'a line text-overflow cut scrolls as far as its text goes, its ellipsis at the end of what shows',
  async () => {
    // WPT's css-overflow/text-overflow-scroll-001 and text-overflow-021; and
    // what a page asks to know whether a text was cut
    const text = 'a long line of text that goes on';
    const { node } = await render(
      '<style>body{margin:0}.t{width:100px;font:16px sans-serif;' +
        'white-space:nowrap;text-overflow:ellipsis}#a,#c{overflow:hidden}' +
        '#b{overflow:visible;width:max-content}</style>' +
        `<div class="t" id="a">${text}</div><div class="t" id="b">${text}</div>` +
        `<div class="t" id="c" dir="rtl">${text}</div>`,
    );
    const v = view(node);
    const whole = boxOf(v, 'b')!.width;
    const texts = (id: string) =>
      linesOf(v, id)[0].texts.map((t) => t.layout.lines[t.layoutLine].width);
    const drawn = (id: string) => texts(id).reduce((a, b) => a + b, 0);
    for (const id of ['a', 'c']) {
      const state = v.scrollStateOf(el(v, id))!;
      const width = (state as unknown as { width: number }).width;
      assert.ok(Math.abs(width - whole) <= 1, `${id}: ${width}, not ${whole}`);
      // a line that turns is cut where it is drawn, its layout whole
      if (id === 'c') continue;
      const cut = drawn(id);
      assert.ok(cut <= 100.5, `${id}: ${cut}`);
      // part of the way the ellipsis is further on, and at the end there is
      // none
      v.scrollElementTo(el(v, id), { x: 40 });
      v.settle();
      const part = drawn(id);
      assert.ok(part > cut + 15 && part <= 140.5, `${id}: ${part}`);
      v.scrollElementTo(el(v, id), { x: 1000 });
      v.settle();
      const all = drawn(id);
      assert.ok(Math.abs(all - whole) <= 1, `${id}: ${all}, not ${whole}`);
      v.scrollElementTo(el(v, id), { x: 0 });
      v.settle();
      assert.ok(Math.abs(drawn(id) - cut) < 0.1, `${id}: back at the start`);
    }
  },
);

test('a snap container comes to rest where an area lines up, and follows it through a layout', async () => {
  // CSS Scroll Snap 1, 5.2 and 5.4: `mandatory` snaps to the nearest place
  // an area lines up at, and a layout that moves the area the container
  // was snapped to scrolls the container with it; `proximity` snaps only
  // within a third of the snapport
  const { el: node } = await renderScrolled(
    LIST.replace(
      '#s{height:100px;overflow-y:auto;',
      '#s{height:100px;overflow-y:auto;scroll-snap-type:y mandatory;',
    ).replace('.row{height:40px}', '.row{height:40px;scroll-snap-align:start}'),
    300,
  );
  const list = el(node, 's');
  assert.deepEqual(node.scrollElementTo(list, { y: 50 }), { x: 0, y: 40 });
  await act(async () => {
    el(node, 'r0').attribs.style = 'height:60px';
    node.touchDocument(null);
  });
  await act();
  assert.equal(node.scrollStateOf(list)?.y, 60, 'it follows r1');
  const { el: near } = await renderScrolled(
    LIST.replace(
      '#s{height:100px;overflow-y:auto;',
      '#s{height:100px;overflow-y:auto;scroll-snap-type:y;',
    ).replace(
      '.row{height:40px}',
      '.row{height:200px;scroll-snap-align:start}',
    ),
    300,
  );
  const far = el(near, 's');
  assert.equal(
    near.scrollElementTo(far, { y: 100 })?.y,
    100,
    'too far to snap',
  );
  assert.equal(near.scrollElementTo(far, { y: 180 })?.y, 200, 'near enough');
});

test('a scroll container is first scrolled to its scroll-initial-target, lined up as its scroll-snap-align says, until something else scrolls it', async () => {
  // CSS Scroll Snap 2, 3.1: the container's initial scroll position brings
  // the first target whose nearest scroll container it is into view, at
  // its start where its scroll-snap-align is none; a layout that lines it
  // up otherwise takes the container with it, until a script scrolls it
  const { el: node } = await renderScrolled(
    '<style>#s{position:absolute;width:300px;height:300px;overflow:scroll}' +
      '#space{width:1000px;height:1000px}' +
      '.b{position:absolute;width:200px;height:200px}' +
      '#t{top:200px;left:200px;scroll-initial-target:nearest}</style>' +
      '<div id="s"><div id="space"></div><div class="b" id="t"></div></div>',
    600,
  );
  const s = el(node, 's');
  const at = () => {
    const state = node.scrollStateOf(s);
    return [state?.x, state?.y];
  };
  assert.deepEqual(at(), [200, 200], 'at its start');
  await act(async () => {
    el(node, 't').attribs.style = 'scroll-snap-align:center';
    node.touchDocument(null);
  });
  await act();
  assert.deepEqual(at(), [150, 150], 'centred');
  node.scrollElementTo(s, { x: 0, y: 0 });
  await act(async () => {
    el(node, 't').attribs.style = 'scroll-snap-align:end';
    node.touchDocument(null);
  });
  await act();
  assert.deepEqual(at(), [0, 0], 'a script scrolled it');
});

test('a snap on both axes rests at the nearest pair of places that shows both areas, a scroll stops short of an always area it would show, and an area of no width shows at the edge', async () => {
  // CSS Scroll Snap 1, "scoping valid snap positions to visible boxes" and
  // scroll-snap-stop (WPT snap-to-combination-of-two-elements-2,
  // scroll-snap-stop-002-nested, snap-to-visible-areas-unreachable)
  const { el: node } = await renderScrolled(
    '<style>#b div, #st div, #z div { position: absolute }' +
      '#b { position: relative; width: 600px; height: 600px; overflow: hidden; scroll-snap-type: both mandatory }' +
      '#b .space { width: 2000px; height: 2000px }' +
      '#lt { left: 200px; top: 200px; width: 450px; height: 450px; scroll-snap-align: start start }' +
      '#rb { left: 600px; top: 800px; width: 50px; height: 50px; scroll-snap-align: end end }' +
      '#st { position: relative; width: 400px; height: 100px; overflow: scroll; scroll-snap-type: x mandatory }' +
      '#st .space { width: 2100px; height: 50px }' +
      '#st .t { top: 0; height: 50px; width: 50px; scroll-snap-align: start }' +
      '#z { position: relative; width: 300px; height: 300px; overflow: scroll; scroll-snap-type: y mandatory }' +
      '#z .space { width: 600px; height: 1200px }' +
      '#z .t { width: 100px; height: 100px; scroll-snap-align: start }</style>' +
      '<div id="b"><div class="space"></div><div id="lt"></div><div id="rb"></div></div>' +
      '<div id="st"><div class="space"></div><div class="t" style="left: 0"></div>' +
      '<div class="t" style="left: 400px; width: 900px"></div>' +
      '<div class="t" style="left: 900px; scroll-snap-stop: always"></div></div>' +
      '<div id="z"><div class="space"></div><div class="t" style="left: 600px; top: 0; width: 0"></div>' +
      '<div class="t" style="left: 400px; top: 600px"></div></div>',
    600,
    800,
  );
  const both = el(node, 'b');
  assert.deepEqual(node.scrollElementTo(both, { x: 100, y: 150 }), {
    x: 200,
    y: 200,
  });
  assert.deepEqual(node.scrollElementTo(both, { x: 0, y: 0 }), {
    x: 50,
    y: 250,
  });
  const stop = el(node, 'st');
  assert.equal(
    node.scrollElementTo(stop, { x: 600 }, true)?.x,
    500,
    'short of it',
  );
  node.scrollElementTo(stop, { x: 0 });
  assert.equal(node.scrollElementTo(stop, { x: 800 }, true)?.x, 900, 'at it');
  const zero = el(node, 'z');
  node.scrollElementTo(zero, { x: 300, y: 0 });
  assert.equal(
    node.scrollElementTo(zero, { x: 300, y: 280 })?.y,
    0,
    'at the edge',
  );
});

test('scroll-snap-type: pair snaps both axes to one area, the nearest to a place and the one most nearly ahead of a scroll with a direction', async () => {
  // WPT's scroll-snap-type-pair-001 to -007
  const { el: node } = await renderScrolled(
    '<style>.s { position: relative; width: 200px; height: 200px; overflow: scroll; scrollbar-width: none; scroll-snap-type: pair mandatory }' +
      '.s div { position: absolute; width: 100px; height: 100px; scroll-snap-align: start }' +
      '.s .space { width: 2000px; height: 2000px; scroll-snap-align: none }</style>' +
      '<div class="s" id="one"><div class="space"></div>' +
      '<div style="left: 200px; top: 200px; scroll-snap-align: start none"></div>' +
      '<div style="left: 300px; top: 300px; scroll-snap-align: none start"></div>' +
      '<div style="left: 400px; top: 400px"></div></div>' +
      '<div class="s" id="two"><div class="space"></div>' +
      '<div style="left: 100px; top: 100px"></div><div style="left: 100px; top: 500px"></div>' +
      '<div style="left: 800px; top: 100px"></div></div>' +
      '<div class="s" id="way"><div class="space"></div>' +
      '<div style="left: 100px; top: 100px"></div><div style="left: 350px; top: 100px"></div>' +
      '<div style="left: 100px; top: 180px"></div></div>',
    600,
    800,
  );
  // an area on one axis alone is none of its
  const one = el(node, 'one');
  const at = node.scrollStateOf(one)!;
  assert.deepEqual([at.x, at.y], [400, 400]);
  assert.deepEqual(node.scrollElementTo(one, { x: 210, y: 210 }), {
    x: 400,
    y: 400,
  });
  const two = el(node, 'two');
  assert.deepEqual(node.scrollElementTo(two, { x: 400, y: 400 }), {
    x: 100,
    y: 500,
  });
  const way = el(node, 'way');
  node.scrollElementTo(way, { x: 100, y: 100 });
  // the area under it is nearer, and is not the way it went
  assert.deepEqual(node.scrollElementTo(way, { x: 150, y: 110 }, true), {
    x: 350,
    y: 100,
  });
});

test('an absolute box at its static position in a vertical-lr scroll container starts at its left', async () => {
  // a vertical-lr flow is laid out as vertical-rl and put back across;
  // what is out of the flow goes back by its own size once it is laid out.
  // And the viewport's axes are the document's principal writing mode's,
  // the body's (CSS Writing Modes 4, 8; WPT snap-inline-block,
  // scroll-snap-type-on-root-element)
  const { el: node } = await renderScrolled(
    '<style>#s div { position: absolute; margin: 0 }' +
      '#s { position: relative; width: 400px; height: 350px; overflow: scroll; writing-mode: vertical-lr }' +
      '#space { width: 1000px; height: 1000px }</style>' +
      '<div id="s"><div id="space"></div></div>',
    600,
    800,
  );
  const s = el(node, 's');
  assert.equal(
    node.scrollStateOf(s)?.width,
    1000,
    'the box reaches 1000px across',
  );
  assert.equal(node.elementRect(el(node, 'space'))?.x, node.elementRect(s)?.x);
});

test("the viewport snaps on the axes of the body's writing mode, the document's principal one", async () => {
  const { el: root } = await renderScrolled(
    '<!doctype html><style>html { scroll-snap-type: inline mandatory } body { margin: 0; height: 3000px; width: 2000px; writing-mode: vertical-lr }' +
      '#t { position: absolute; left: 100px; top: 1000px; width: 1000px; height: 100px; scroll-snap-align: none start }</style>' +
      '<div id="t"></div>',
    300,
    400,
  );
  // the inline axis is down the page, and the block axis across is not snapped
  assert.deepEqual(root.snapViewport(200, 900), { x: 200, y: 1000 });
});

test('a viewport scroll goes as far as the document reaches on the pixel grid', async () => {
  // Blink snaps scrollHeight, so a document that ends a fraction of a pixel
  // down scrolls to a whole pixel (WPT
  // scroll-initial-target-with-anchor-navigation)
  const { el: node } = await renderScrolled(
    '<!doctype html><style>body { margin: 0 }</style><div style="height: 600.4px"></div>',
    300,
    400,
  );
  assert.deepEqual(node.snapViewport(0, 10000), { x: 0, y: 300 });
});

test("a multicol scroll container's columns are snap areas where its ::column has a scroll-snap-align, left to right and right to left", async () => {
  // CSS Overflow 5, 5.1 (WPT snap-to-column-scroll-origin)
  const page = (dir: string) =>
    '<!doctype html><style>body { margin: 0 }' +
    '.s { columns: 200px; column-gap: 0; column-fill: auto; width: 200px; height: 100px;' +
    ' overflow: auto hidden; scroll-snap-type: x mandatory }' +
    '.s::column { scroll-snap-align: start } .s p { margin: 0; height: 100px }</style>' +
    `<div class="s" id="s" style="direction: ${dir}"><p>1</p><p>2</p><p>3</p></div>`;
  for (const [dir, want] of [
    ['ltr', 200],
    ['rtl', -200],
  ] as const) {
    const { el: node } = await renderScrolled(page(dir), 300, 400);
    const s = el(node, 's');
    assert.equal(node.scrollElementTo(s, { x: want * 0.75 })?.x, want, dir);
  }
});

test('a scroll container that scrolls on one axis alone holds its areas on that axis, and leaves them the outer snap container on the other', async () => {
  // CSS Overflow 4's single-axis scroll containers (WPT single-axis-001):
  // the inner one is `overflow: auto clip`, so its area snaps the outer one
  // down and itself across
  const { el: node } = await renderScrolled(
    '<!doctype html><style>body { margin: 0 }' +
      '#o { width: 200px; height: 200px; overflow: auto; scroll-snap-type: both mandatory; scrollbar-width: none }' +
      '#i { width: 200px; height: 400px; overflow: auto clip; scroll-snap-type: x mandatory; scrollbar-width: none }' +
      '.space { width: 400px; height: 400px }' +
      '.t { position: relative; left: 150px; top: 150px; width: 100px; height: 100px; scroll-snap-align: center start }' +
      '</style><div id="o"><div id="i"><div class="space"><div class="t"></div></div></div></div>',
    300,
    400,
  );
  const outer = el(node, 'o');
  const inner = el(node, 'i');
  assert.equal(node.scrollStateOf(inner)?.x, 150, 'the inner one snaps across');
  assert.equal(node.scrollStateOf(outer)?.x, 0, 'the outer one not across');
  assert.equal(node.scrollStateOf(outer)?.y, 100, 'and the outer one down');
});

test("an area two single-axis scrollers share is lined up by the inner one's writing mode, in a vertical flow too, and so is a column", async () => {
  // WPT's css-scroll-snap/single-axis-003, -004 and -008
  const { el: node } = await renderScrolled(
    '<style>.o { width: 200px; height: 200px; overflow: auto; scroll-snap-type: both mandatory; scrollbar-width: none }' +
      '.i { width: 200px; height: 400px; overflow: auto clip; scroll-snap-type: x mandatory; scrollbar-width: none }' +
      '.v { writing-mode: vertical-lr } .w { width: 400px; height: 400px }' +
      '.t { position: relative; left: 150px; top: 150px; width: 100px; height: 100px; scroll-snap-align: start center }' +
      '#c { width: 420px; height: 100px; columns: 3; column-fill: auto; gap: 0; position: relative; top: 150px }' +
      '#c::column { scroll-snap-align: center start } #c div { height: 250px }</style>' +
      '<div class="o" id="o1"><div class="i v" id="i1"><div class="w"><div class="t"></div></div></div></div>' +
      '<div class="o v" id="o2"><div class="i" id="i2"><div class="w"><div class="t"></div></div></div></div>' +
      '<div class="o" id="o3"><div class="i" id="c"><div></div></div><div style="width: 1000px; height: 1000px"></div></div>',
    600,
    800,
  );
  const at = (id: string) => {
    const now = node.scrollStateOf(el(node, id))!;
    return [now.x, now.y];
  };
  // the inner one's block axis runs across: its start there, centred down
  assert.deepEqual(at('i1'), [150, 0]);
  assert.deepEqual(at('o1'), [0, 100]);
  assert.deepEqual(at('i2'), [150, 0], 'in a vertical flow');
  assert.deepEqual(at('o2'), [0, 100]);
  assert.deepEqual(at('o3'), [0, 100], 'the column');
});

test('in an area larger than the snapport a snap rests where it covers the snapport, but not where another area intrudes at its start', async () => {
  // CSS Scroll Snap 1, "snapping boxes that overflow the scrollport": a
  // long area holds small ones, and a scroll across one of them lines it
  // up or rests past it, nearest where it was going
  const { el: node } = await renderScrolled(
    '<style>body{margin:0}div{position:absolute}' +
      '#s{width:500px;height:500px;overflow:scroll;scroll-snap-type:x mandatory}' +
      '#space{width:4000px;height:10px}.t{height:400px;scroll-snap-align:start}</style>' +
      '<div id="s"><div id="space"></div><div style="left:200px">' +
      '<div id="long" class="t" style="width:3000px"></div>' +
      '<div class="t" style="left:200px;width:200px"></div>' +
      '<div class="t" style="left:600px;width:200px"></div>' +
      '<div class="t" style="left:1200px;width:200px"></div></div></div>',
    600,
  );
  const s = el(node, 's');
  assert.equal(
    node.scrollElementTo(s, { x: 450 })?.x,
    400,
    'the small one at 400',
  );
  assert.equal(
    node.scrollElementTo(s, { x: 950 })?.x,
    1000,
    'past the one at 800',
  );
  assert.equal(
    node.scrollElementTo(s, { x: 1650 })?.x,
    1650,
    'clear of them all',
  );
});

test('snapping on both axes comes to rest where the areas it lines up are shown, their scroll margins included', async () => {
  // CSS Scroll Snap 1, 5.1: the nearest place on each axis alone may show
  // neither area there, and then one axis is snapped first and the other
  // among the areas shown, whichever is nearer; an area is its border box
  // with its scroll-margin, which may show where the box does not
  const both = (areas: string) =>
    '<style>body{margin:0}div{position:absolute;margin:0}' +
    '#s{width:600px;height:600px;overflow:scroll;scroll-snap-type:both mandatory}' +
    '#space{width:2000px;height:2000px}' +
    '.a{width:200px;height:200px;scroll-snap-align:start}</style>' +
    `<div id="s"><div id="space"></div>${areas}</div>`;
  const { el: node } = await renderScrolled(
    both(
      '<div class="a" style="left:0;top:0"></div>' +
        '<div class="a" style="left:0;top:800px"></div>' +
        '<div class="a" style="left:800px;top:0"></div>',
    ),
    700,
  );
  const s = el(node, 's');
  assert.deepEqual(node.scrollElementTo(s, { x: 500, y: 600 }), {
    x: 0,
    y: 800,
  });
  assert.deepEqual(node.scrollElementTo(s, { x: 600, y: 500 }), {
    x: 800,
    y: 0,
  });
  const { el: margins } = await renderScrolled(
    both(
      '<div class="a" style="left:0;top:0"></div>' +
        '<div class="a" style="left:0;top:800px;scroll-margin-right:800px"></div>' +
        '<div class="a" style="left:800px;top:0;scroll-margin-bottom:800px"></div>',
    ),
    700,
  );
  assert.deepEqual(
    margins.scrollElementTo(el(margins, 's'), { x: 650, y: 750 }),
    { x: 800, y: 800 },
  );
});

test('a scroll with a direction snaps ahead of where it began: scrollBy, a scroll key, and the wheel once it rests', async () => {
  // CSS Scroll Snap 1, 5.1: a relative scroll rests at a snap position
  // ahead of it, the nearest one to where it would have gone, however
  // near the one behind; and an area's text is no area of its own
  const rows = Array.from(
    { length: 10 },
    (_, i) => `<div id="q${i}" class="row">${i}</div>`,
  ).join('');
  const { el: node } = await renderScrolled(
    '<style>body{margin:0}#s{height:100px;overflow-y:auto;' +
      'scroll-snap-type:y mandatory}.row{height:40px;scroll-snap-align:start}' +
      `</style><div id="s">${rows}</div>`,
    300,
    400,
    // where a key lands, not how it gets there: at once
    { animate: false },
  );
  const list = el(node, 's');
  const y = () => node.scrollStateOf(list)?.y;
  assert.equal(node.scrollElementTo(list, { y: 5 }, true)?.y, 40, 'by 5');
  assert.equal(node.scrollElementTo(list, { y: 45 }, true)?.y, 80, 'by 5');
  assert.equal(node.scrollElementTo(list, { y: 45 })?.y, 40, 'to 45');
  // a line down from 40 is 80, which is a snap position
  await act(async () => void node.scrollForKey('y', 'line', 1, list));
  assert.equal(y(), 80);
  await act(async () => void node.scrollForKey('y', 'line', -1, list));
  assert.equal(y(), 40);
  // the wheel moves it as it turns, and it snaps ahead once it rests
  const rect = node.elementRect(list)!;
  node.wheelAt({ x: rect.x + 10, y: rect.y + 10 });
  await act(async () => node.scrollBy({ y: 12 }));
  assert.equal(y(), 52, 'not snapped while it turns');
  await act(() => new Promise((ok) => setTimeout(ok, 150)));
  assert.equal(y(), 80, 'ahead, where it rested');
});

test('a layout while the wheel turns a snap container leaves it where the wheel has it, and it snaps ahead once it rests', async (t) => {
  // blog.google's carousels move a progress bar as they scroll, which lays
  // the document out at each notch: re-snapped to the card it was last
  // snapped to, the carousel went back at every notch, and no wheel or
  // swipe moved it at all
  const clock = holdClock(t, snapClock);
  const cards = Array.from(
    { length: 4 },
    (_, i) => `<div class="c" id="c${i}"></div>`,
  ).join('');
  const { el: node } = await renderScrolled(
    '<style>body{margin:0}#s{display:flex;width:200px;overflow-x:auto;' +
      'scroll-snap-type:x mandatory}.c{flex:0 0 150px;height:50px;' +
      'scroll-snap-align:start}#bar{height:4px}</style>' +
      `<div id="s">${cards}</div><div id="bar"></div>`,
    300,
    400,
    { animate: false },
  );
  const list = el(node, 's');
  const x = () => node.scrollStateOf(list)?.x;
  const rect = node.elementRect(list)!;
  node.wheelAt({ x: rect.x + 10, y: rect.y + 10 });
  await act(async () => node.scrollBy({ x: 30 }));
  assert.equal(x(), 30, 'as it turns');
  // the page's script answers the scroll with a change that lays it out
  await act(async () => {
    el(node, 'bar').attribs.style = 'width:30px';
    node.touchDocument(null);
  });
  await act();
  assert.equal(x(), 30, 'still where the wheel has it');
  await clock.finish();
  assert.equal(x(), 150, 'ahead, at the next card');
});

test('a page key in a snap container rests within a page where a snap position is, so that it skips no area, and goes farther where none is', async () => {
  // CSS Scroll Snap 1, "choosing snap positions": a scroll by a page takes
  // a place within a snapport of where it began before any farther, as
  // WPT's input/paged.html has it. Centred in a 200px list, the areas
  // line up at 0, 100, 210, 320, 360, 400, 510 and, past a gap, 1080 —
  // the most it scrolls — and seven eighths of a page from 0 is nearer
  // 210 than 100, which would skip the short area between
  const heights = [180, 40, 180, 40, 40, 40, 180];
  const areas = heights
    .map(
      (height, i) =>
        `<div id="p${i}" class="p" style="height:${height}px"></div>`,
    )
    .join('');
  const { el: node } = await renderScrolled(
    '<style>body{margin:0}#s{height:200px;overflow-y:auto;' +
      'scroll-snap-type:y mandatory}.p{scroll-snap-align:center}</style>' +
      `<div id="s">${areas}<div style="height:400px"></div>` +
      '<div id="last" class="p" style="height:180px"></div></div>',
    300,
    400,
    // where a key lands, not how it gets there: at once
    { animate: false },
  );
  const list = el(node, 's');
  const y = () => node.scrollStateOf(list)?.y;
  const page = async (sign: 1 | -1) =>
    act(async () => void node.scrollForKey('y', 'page', sign, list));
  await page(1);
  assert.equal(y(), 100, 'the short area, not the one past it');
  await page(1);
  assert.equal(y(), 210, 'the tall one after it');
  await page(1);
  assert.equal(y(), 400, 'the one of those in a page nearest a page on');
  await page(1);
  assert.equal(y(), 510);
  await page(1);
  assert.equal(y(), 1080, 'more than a page, where nothing is nearer');
  await page(-1);
  assert.equal(y(), 510, 'and back');
  // a line is a scroll with a direction too, and Home and End go to the
  // place nearest each end
  await act(async () => void node.scrollForKey('y', 'end', -1, list));
  assert.equal(y(), 0);
  await act(async () => void node.scrollForKey('y', 'line', 1, list));
  assert.equal(y(), 100, 'the next place on');
  // Space is a page, and Shift+Space a page back
  const dx = 20 - node.abs.width / 2;
  const dy = 20 - node.abs.height / 2;
  await act(async () => {
    fireEvent.mouseDown(node as unknown as DrawnNode, { dx, dy });
    fireEvent.mouseUp(node as unknown as DrawnNode, { dx, dy });
  });
  await userEvent.key(XK_SPACE);
  assert.equal(y(), 210);
  await userEvent.key(XK_SPACE, { modifiers: ['Shift'] });
  assert.equal(y(), 100);
});

test('a relative scroll of the viewport snaps from where the page says it began, which the pane may not have reached', async () => {
  // WPT scroll-snap-stop-change on the root: a page's scrollBy() straight
  // after its scrollTo() began where the pane still was
  const { el: node } = await renderScrolled(
    '<!DOCTYPE html><html><head><style>html{scroll-snap-type:y mandatory}' +
      'body{margin:0}.a{height:100px;margin-bottom:100px;scroll-snap-align:start;' +
      'scroll-snap-stop:always}</style></head><body><div class="a"></div>' +
      '<div class="a"></div><div class="a"></div><div class="a"></div>' +
      '<div style="height:2000px"></div></body></html>',
    300,
  );
  assert.equal(paneOf(node).scrollY, 0);
  // up from 600, the first area that stops it is the one at 400
  assert.deepEqual(node.snapViewport(0, 0, null, true, { x: 0, y: 600 }), {
    x: 0,
    y: 400,
  });
  // and from where the pane is, at 0, it goes nowhere
  assert.deepEqual(node.snapViewport(0, 0, null, true), { x: 0, y: 0 });
});

test('a scroll with a direction passes over no area whose scroll-snap-stop is always, and stops at the first it reaches', async () => {
  // CSS Scroll Snap 1, "scroll-snap-stop", as WPT's scroll-snap-stop-002
  // has it: a stop the scroll would pass is where it rests, however much
  // nearer where it was going another place is; one past where it was
  // going stops nothing; and an area larger than the snapport stops a
  // scroll at its first place, and lets the next go on inside it
  const scroller = (id: string, areas: string) =>
    `<div id="${id}" class="s"><div class="space"></div>${areas}</div>`;
  const at = (left: number, extra = '') =>
    `<div class="t" style="left:${left}px;${extra}"></div>`;
  const { el: node } = await renderScrolled(
    '<style>body{margin:0}.s{position:relative;width:400px;height:100px;' +
      'overflow:scroll;scroll-snap-type:x mandatory}' +
      '.s div{position:absolute;top:0}.space{width:2100px;height:50px}' +
      '.t{width:50px;height:50px;scroll-snap-align:start}</style>' +
      scroller('a', at(0) + at(100, 'scroll-snap-stop:always') + at(290)) +
      scroller('b', at(0) + at(120, 'scroll-snap-stop:always') + at(110)) +
      scroller(
        'c',
        at(0) +
          at(700, 'scroll-snap-stop:always') +
          at(100, 'width:500px;scroll-snap-stop:always') +
          at(600),
      ),
    400,
  );
  const by = (id: string, x: number) =>
    node.scrollElementTo(
      el(node, id),
      { x: node.scrollStateOf(el(node, id))!.x + x },
      true,
    )?.x;
  assert.equal(by('a', 300), 100, 'the stop, not 290 past it');
  assert.equal(by('a', 200), 290, 'and on from it');
  assert.equal(
    node.scrollElementTo(el(node, 'a'), { x: 300 })?.x,
    290,
    'a scroll to a place stops nowhere on its way',
  );
  assert.equal(by('b', 100), 110, 'a stop past where it was going');
  assert.equal(by('c', 150), 100, 'the first place of a large area');
  assert.equal(by('c', 50), 150, 'and anywhere in it after');
  // the wheel, once it rests, from where it began
  node.scrollElementTo(el(node, 'a'), { x: 0 });
  const rect = node.elementRect(el(node, 'a'))!;
  node.wheelAt({ x: rect.x + 10, y: rect.y + 10 });
  await act(async () => node.scrollBy({ x: 150 }));
  await act(async () => node.scrollBy({ x: 150 }));
  await act(() => new Promise((ok) => setTimeout(ok, 150)));
  assert.equal(node.scrollStateOf(el(node, 'a'))?.x, 100);
});

test('a re-snap that cannot show both areas it was snapped to keeps the focused one, then the URL target, then the block axis area', async () => {
  // CSS Scroll Snap 1, "re-snapping after layout changes", as WPT's
  // layout-follows-focused-targeted-block has it: snapped to #b2 across
  // and #b1 down, and #b1 moved out of the snapport, the container lines
  // up the one it prefers on both axes
  const page =
    '<style>body{margin:0}#s{position:relative;width:200px;height:200px;' +
    'overflow:scroll;scroll-snap-type:both mandatory}' +
    '.t{position:absolute;width:50px;height:50px;scroll-snap-align:start}' +
    '#b1{left:150px;top:0}#b2{left:0;top:150px}' +
    '.space{position:absolute;width:1000px;height:1000px}</style>' +
    '<div id="s"><div id="b1" class="t"></div><div id="b2" class="t"></div>' +
    '<div class="space"></div></div>';
  const follows = async (
    how: 'focus' | 'target' | 'neither',
  ): Promise<{ x: number; y: number }> => {
    const { el: node } = await renderScrolled(
      page,
      300,
      400,
      how === 'target' ? { baseUrl: 'https://example.test/#b2' } : {},
    );
    if (how === 'focus') node.setFocus(el(node, 'b1'));
    await act(async () => {
      el(node, 'b1').attribs.style = 'left:300px';
      node.touchDocument(null);
    });
    await act();
    const state = node.scrollStateOf(el(node, 's'))!;
    cleanup();
    return { x: state.x, y: state.y };
  };
  assert.deepEqual(await follows('focus'), { x: 300, y: 0 }, 'focused #b1');
  assert.deepEqual(
    await follows('target'),
    { x: 0, y: 150 },
    '#b2, the URL target',
  );
  assert.deepEqual(
    await follows('neither'),
    { x: 300, y: 0 },
    'the block axis area',
  );
});

test('of the areas that line up at once, a snap is to the focused one or the one that holds the focus, then the innermost, then one that lines up on both axes', async () => {
  // CSS Scroll Snap 1, "selecting between multiple aligned snap areas",
  // as WPT's nested-supercedes-common-to-both-axes and
  // prefer-focused-nested-containers have it
  const { el: node } = await renderScrolled(
    '<style>body{margin:0}#s{position:relative;width:300px;height:300px;' +
      'overflow:scroll;scroll-snap-type:both mandatory}' +
      '#s div{position:absolute;scroll-snap-align:start}' +
      '#space{width:1000px;height:1000px;scroll-snap-align:none!important}' +
      '#box1{left:0;top:0;width:200px;height:200px}' +
      '.in{width:50px;height:50px}#box2{left:100px;top:0}#box3{left:0;top:100px}' +
      '#o{position:relative;width:300px;height:300px;overflow:scroll;' +
      'scroll-snap-type:y mandatory}#o .c{position:absolute;top:100px;width:100px;' +
      'height:100px;overflow:scroll;scroll-snap-type:y mandatory;scroll-snap-align:start}' +
      '#o .space{position:absolute;width:10px;height:1000px}' +
      '#right{left:150px}#r1{position:absolute;top:0;width:10px;height:10px}</style>' +
      '<div id="s"><div id="space"></div><div id="box1">' +
      '<div id="box2" class="in"></div><div id="box3" class="in"></div></div></div>' +
      '<div id="o"><div class="space"></div>' +
      '<div id="left" class="c"><div class="space"></div></div>' +
      '<div id="right" class="c"><div class="space"></div><div id="r1"></div></div></div>',
    700,
  );
  // at no scroll, #box1 and #box2 line up down and #box1 and #box3 across:
  // the inner ones, though #box1 lines up on both
  await act(async () => {
    el(node, 'box2').attribs.style = 'top:100px';
    el(node, 'box3').attribs.style = 'left:100px';
    node.touchDocument(null);
  });
  await act();
  assert.deepEqual(
    [
      node.scrollStateOf(el(node, 's'))?.x,
      node.scrollStateOf(el(node, 's'))?.y,
    ],
    [100, 100],
    'it followed #box3 and #box2',
  );
  // two inner containers line up in the outer one, and the focus is in the
  // second: that is the one it follows
  node.setFocus(el(node, 'r1'));
  assert.equal(node.scrollElementTo(el(node, 'o'), { y: 100 })?.y, 100);
  await act(async () => {
    el(node, 'right').attribs.style = 'top:200px';
    node.touchDocument(null);
  });
  await act();
  assert.equal(node.scrollStateOf(el(node, 'o'))?.y, 200, 'it followed #right');
});

test('a scroll that brings an area into view lines it up as its scroll-snap-align says, in a container that snaps and in one that does not', async () => {
  // CSS Scroll Snap 1, "choosing snap positions": a scroll to a target
  // snaps to one of its own places; and one whose container does not
  // snap may line it up too, as WPT's scroll-target-align-00x have it
  const slides = Array.from(
    { length: 8 },
    (_, i) => `<div id="slide${i}" class="slide"></div>`,
  ).join('');
  const { el: node } = await renderScrolled(
    '<style>body{margin:0}#c{display:flex;width:300px;height:100px;' +
      'overflow-x:auto;scroll-snap-type:x mandatory}' +
      '.slide{flex:0 0 100px;height:80px;scroll-snap-align:center}' +
      '#plain{height:80px;overflow:auto;scroll-padding-top:10px}' +
      '#plain div{height:20px}#target{scroll-margin-top:10px;scroll-snap-align:center}</style>' +
      `<div id="c">${slides}</div>` +
      '<div id="plain"><div></div><div></div><div></div><div></div><div></div>' +
      '<div></div><div></div><div id="target"></div><div></div><div></div>' +
      '<div></div><div></div><div></div></div>',
    400,
  );
  // the third slide, which the carousel shows at no scroll, lined up at
  // its centre: 250 - 150
  assert.deepEqual(
    node.scrollElementTo(el(node, 'c'), {}, false, el(node, 'slide2')),
    { x: 100, y: 0 },
  );
  assert.deepEqual(
    node.scrollElementTo(el(node, 'c'), { x: 0 }),
    { x: 0, y: 0 },
    'without it, the place nearest where it asked',
  );
  // the target and its margin, 130 to 160, centred in the 10px to 80px of
  // the scrollport its padding leaves: 145 - 45
  assert.equal(
    node.scrollElementTo(
      el(node, 'plain'),
      { y: 140 },
      false,
      el(node, 'target'),
    )?.y,
    100,
  );
  assert.equal(
    node.scrollElementTo(el(node, 'plain'), { y: 140 })?.y,
    140,
    'a scroll to a place is where it asked',
  );
});

test('a scroll key scrolls the list whose pressed row went, or what is around a list that went', async () => {
  // where the press was is where the keys start from, whatever became of
  // what was pressed (WPT's css-overflow/keyboard-scroll): the page scrolled
  const { el: node } = await renderScrolled(
    '<style>body{margin:0}.s{height:100px;overflow:auto}' +
      '.t{height:1000px}</style>' +
      '<div id="outer" class="s"><div id="inner" class="s">' +
      '<p id="row" style="margin:0">a row</p><div class="t"></div></div>' +
      '<div class="t"></div></div><div class="t"></div>',
    300,
    400,
    { animate: false },
  );
  const press = async () => {
    const at = {
      dx: 20 - node.abs.width / 2,
      dy: 10 - node.abs.height / 2,
    };
    await act(async () => {
      fireEvent.mouseDown(node as unknown as DrawnNode, at);
      fireEvent.mouseUp(node as unknown as DrawnNode, at);
    });
  };
  const take = async (id: string) => {
    const gone = el(node, id);
    const target = gone.parent as typeof gone;
    removeNode(gone);
    await act(async () =>
      node.touchDocument([
        { type: 'childList', target, addedNodes: [], removedNodes: [gone] },
      ]),
    );
  };
  await press();
  await take('row');
  await userEvent.key(XK_DOWN);
  assert.equal(node.scrollStateOf(el(node, 'inner'))?.y, 40, 'the list');
  await take('inner');
  await userEvent.key(XK_DOWN);
  assert.equal(node.scrollStateOf(el(node, 'outer'))?.y, 40, 'around it');
  assert.equal(paneOf(node).scrollY, 0, 'and never the page');
});

test('the viewport snaps under the scroll keys and the wheel where the root makes it a snap container', async (t) => {
  // the wheel's rest is held (`snapClock`): a runner slow enough to spend
  // its 60ms inside the notch's `act` found the pane snapped already
  const clock = holdClock(t, snapClock);
  const sections = Array.from(
    { length: 4 },
    (_, i) => `<section id="s${i}"></section>`,
  ).join('');
  const { el: node } = await renderScrolled(
    '<!DOCTYPE html><html><head><style>html{scroll-snap-type:y mandatory}' +
      'body{margin:0}section{height:300px;scroll-snap-align:start}</style>' +
      `</head><body>${sections}</body></html>`,
    300,
    400,
    // where a key lands, not how it gets there: at once
    { animate: false },
  );
  const pane = paneOf(node);
  const dx = 20 - node.abs.width / 2;
  const dy = 20 - node.abs.height / 2;
  await act(async () => {
    fireEvent.mouseDown(node as unknown as DrawnNode, { dx, dy });
    fireEvent.mouseUp(node as unknown as DrawnNode, { dx, dy });
  });
  await userEvent.key(XK_PAGE_DOWN);
  assert.equal(pane.scrollY, 300, 'a page, at the next section');
  await userEvent.key(XK_DOWN);
  assert.equal(pane.scrollY, 600, 'a line, at the next one on');
  await userEvent.key(XK_HOME);
  assert.equal(pane.scrollY, 0);
  // a notch of the wheel moves the pane, and once it rests it snaps on
  await wheel(node, 50, 50);
  assert.equal(pane.scrollY, 48, 'as it turns');
  await clock.finish();
  assert.equal(pane.scrollY, 300, 'where it rested');
  await wheel(node, 50, 50, -1);
  await clock.finish();
  assert.equal(pane.scrollY, 0, 'and back');
});

test('the viewport re-snapped after a layout follows the area it came to rest at, not the one it was snapped to before', async () => {
  const { el: node } = await renderScrolled(
    '<!DOCTYPE html><html><head><style>html{scroll-snap-type:y mandatory}' +
      'body{margin:0}section{height:300px;scroll-snap-align:start}</style>' +
      '</head><body><div id="pad"></div><section id="c1"></section>' +
      '<section id="c2"></section><section id="c3"></section></body></html>',
    300,
  );
  const pane = paneOf(node);
  assert.deepEqual(node.snapViewport(0, 600), { x: 0, y: 600 });
  await act(() =>
    (pane as unknown as { scrollTo(to: object): void }).scrollTo({ y: 600 }),
  );
  // #c3 goes, and the viewport comes to rest at #c2, the end now
  await act(async () => {
    el(node, 'c3').attribs.style = 'display:none';
    node.touchDocument(null);
  });
  await act();
  assert.equal(pane.scrollY, 300);
  // and follows #c2 down, where the nearest place to where it was is #c1's
  await act(async () => {
    el(node, 'pad').attribs.style = 'height:200px';
    node.touchDocument(null);
  });
  await act();
  assert.equal(pane.scrollY, 500);
});

test('a snap container follows the area it rests at when a transform moves it, where no layout does', async () => {
  // CSS Scroll Snap 1, 5.4 (WPT move-current-target): a restyle in place
  // that moves the area moves no box a layout places, so the container is
  // asked whether it still rests where the area is
  const { el: node } = await renderScrolled(
    '<style>body{margin:0}div{position:relative}#b{height:100px}' +
      '#s{height:500px;width:500px;overflow:hidden;scroll-snap-type:both mandatory}' +
      '#t{width:300px;height:300px;left:100px;scroll-snap-align:start}' +
      '.area{width:2000px;height:2000px}</style>' +
      '<div id="s"><div id="b"></div><div id="t"></div><div class="area"></div></div>',
    600,
    800,
  );
  const s = el(node, 's');
  assert.deepEqual(node.scrollElementTo(s, { x: 0, y: 0 }), { x: 100, y: 100 });
  await act(async () => {
    el(node, 't').attribs.style = 'transform: translate(0, 100px)';
    node.touchDocument([
      { type: 'attributes', target: el(node, 't'), attributeName: 'style' },
    ]);
  });
  await act();
  assert.equal(node.scrollStateOf(s)?.y, 200, 'down with it');
  assert.equal(node.scrollStateOf(s)?.x, 100, 'and across where it was');
});

test('a scroll container moves the boxes positioned against it and leaves the ones positioned against what is around it', async () => {
  const { el: node } = await renderScrolled(
    '<style>body{margin:0}#s{height:100px;overflow:auto}' +
      '#s.pos{position:relative}</style>' +
      '<div id="s" class="pos"><div style="height:300px"></div>' +
      '<div id="in" style="position:absolute;top:10px;width:10px;height:10px"></div></div>' +
      '<div id="t" style="height:100px;overflow:auto"><div style="height:300px"></div>' +
      '<div id="out" style="position:absolute;top:150px;width:10px;height:10px"></div>' +
      '<div id="fixed" style="position:fixed;top:5px;width:10px;height:10px"></div></div>',
    300,
  );
  node.scrollElementTo(el(node, 's'), { y: 30 });
  node.scrollElementTo(el(node, 't'), { y: 30 });
  await act();
  assert.equal(boxOf(node, 'in').y, 10 - 30, 'its containing block scrolls');
  assert.equal(boxOf(node, 'out').y, 150, 'its containing block is the page');
  assert.equal(boxOf(node, 'fixed').y, 5, 'the viewport');
  // what is positioned outside it is no part of how far it reaches
  assert.equal(node.scrollStateOf(el(node, 't'))?.height, 300);
});

test("a scroll container reaches as far as Chrome's scrollHeight and scrollWidth say", async () => {
  // Chrome 154, overlay scroll bars: each case's scrollWidth, scrollHeight
  const cases: [string, string, number, number][] = [
    ['a', '<div style="height:300px;margin-bottom:50px"></div>', 212, 380],
    [
      'c',
      '<span style="display:inline-block;width:400px;height:20px;margin-right:30px"></span>',
      442,
      130,
    ],
    [
      'd" style="position:relative',
      '<div style="position:absolute;top:500px;left:10px;width:10px;height:10px;margin-bottom:40px"></div>',
      212,
      510,
    ],
    [
      'f',
      '<div style="overflow:hidden;height:50px"><div style="height:900px"></div></div>',
      212,
      130,
    ],
    ['g" style="overflow:hidden', '<div style="height:300px"></div>', 212, 330],
    ['h', '<div style="height:300px;margin-top:40px"></div>', 212, 370],
    [
      'i',
      '<div style="width:300px;height:10px;margin-left:30px"></div>',
      342,
      130,
    ],
    // The end padding goes past the margin boxes of the boxes in its flow,
    // a negative margin taken off and all, and past nothing else: what a
    // box in it holds, or draws past its own margin, reaches as far as it
    // reaches (CSS Overflow 3, 2.2). Chromium, Firefox and WebKit agree on
    // each. A last child drawn up by a negative margin scrolled by the
    // margin, and a row with negative side margins, Bootstrap's, across by
    // the padding (css-overflow/overflow-negative-margin.html)
    ['n1', '<div style="height:100px;margin-bottom:-10px"></div>', 212, 130],
    ['n2', '<div style="height:300px;margin-bottom:-10px"></div>', 212, 320],
    ['n3', '<div style="height:300px;margin-bottom:-50px"></div>', 212, 310],
    [
      'n4',
      '<div style="height:50px"><div style="height:300px"></div></div>',
      212,
      310,
    ],
    [
      'n5',
      '<div style="width:300px;height:10px;margin-right:-30px"></div>',
      305,
      130,
    ],
    [
      'n6',
      '<div style="width:300px;height:10px;margin-right:40px"></div>',
      352,
      130,
    ],
    ['n7', '<div style="margin:0 -7px 0 -5px;height:10px"></div>', 212, 130],
    [
      'n9',
      '<div style="height:50px"><div style="height:300px;margin-bottom:40px"></div></div>',
      212,
      310,
    ],
    [
      'n10',
      '<div style="height:50px;margin-bottom:30px"><div style="height:300px"></div></div>',
      212,
      310,
    ],
    [
      'n12',
      '<div style="width:100px;height:10px;margin-right:60px"><div style="width:300px;height:10px"></div></div>',
      305,
      130,
    ],
    [
      'n14',
      '<div style="height:120px;margin-bottom:-30px"></div><div style="height:10px"></div>',
      212,
      130,
    ],
  ];
  const { el: node } = await renderScrolled(
    '<style>body{margin:0} .s{overflow:auto;height:100px;width:200px;' +
      'padding:10px 7px 20px 5px;border:3px solid}</style>' +
      cases
        .map(([id, inner]) => `<div class="s" id="${id}">${inner}</div>`)
        .join(''),
    300,
  );
  for (const [id, , width, height] of cases) {
    const key = id.split('"')[0];
    const state = node.scrollStateOf(el(node, key));
    assert.deepEqual(
      [
        state?.width,
        state?.height,
        state?.clientWidth,
        state?.clientHeight,
        state?.clientTop,
      ],
      [width, height, 212, 130, 3],
      `#${key}`,
    );
  }
});

test("what a scroll container's child overflows with past its scroll origin's side scrolls nothing", async () => {
  // Chromium's and WebKit's scrollWidth and scrollHeight, each case (Firefox
  // counts every box). A child's overflow, its border box and all it holds,
  // cut to the side of the container's scroll origin, reaches nowhere where
  // that leaves no area (CSS Overflow 3, 2.2, Blink's
  // AdjustOverflowForScrollOrigin): a box wholly above the top widens the
  // container no more than it deepens it, and one moved there by its
  // `translate` or its relative offset has its margin box where the flow
  // has it, which is the container's in-flow bounds, and nothing past
  // (css-overflow/overflow-outside-padding, scrollable-overflow-
  // transform-009)
  const cases: [string, string, number, number][] = [
    [
      'u1',
      '<div style="position:absolute;top:-500px;left:0;width:1000px;height:100px"></div>',
      212,
      130,
    ],
    [
      'u2',
      '<div style="position:absolute;top:-50px;left:0;width:1000px;height:100px"></div>',
      1000,
      130,
    ],
    [
      'u3',
      '<div style="width:100px;height:100px;transform:translate(300px,-300px)"></div>',
      212,
      130,
    ],
    [
      'u4',
      '<div style="width:100px;height:100px;transform:translate(-300px,300px)"></div>',
      212,
      130,
    ],
    [
      'u5" style="direction:rtl',
      '<div style="position:absolute;right:-1500px;top:0;width:1000px;height:50px"></div>',
      212,
      130,
    ],
    // an absolute box positioned against the container is a child of its
    // own, whatever it is in
    [
      'u6',
      '<div><div style="position:absolute;top:-500px;left:0;width:1000px;height:10px"></div>text</div>',
      212,
      130,
    ],
    [
      'u7" style="writing-mode:vertical-rl',
      '<div style="position:absolute;top:-1000px;width:1000px;height:1000px"></div>vrl',
      212,
      130,
    ],
    [
      'u8',
      '<div style="width:100px;height:100px;position:relative;top:-300px;left:300px"></div>',
      212,
      130,
    ],
  ];
  const { el: node } = await renderScrolled(
    '<style>body{margin:0} .s{overflow:auto;width:200px;height:100px;' +
      'padding:10px 7px 20px 5px;border:3px solid;position:relative;' +
      'margin-bottom:600px;line-height:20px}</style>' +
      cases
        .map(([id, inner]) => `<div class="s" id="${id}">${inner}</div>`)
        .join(''),
    300,
  );
  for (const [id, , width, height] of cases) {
    const key = id.split('"')[0];
    const state = node.scrollStateOf(el(node, key));
    assert.deepEqual(
      [state?.width, state?.height, state?.clientWidth, state?.clientHeight],
      [width, height, 212, 130],
      `#${key}`,
    );
  }
});

test("a flex box's wrap-reverse moves its scroll origin to the end of its cross axis", async () => {
  // Its cross-start is where its block or inline axis ends (CSS Flexbox 1,
  // 5.2), one line or many, so its lines stack from there and what spills
  // the other way scrolls, as Chromium, Firefox and WebKit have it: a row's
  // from the bottom, a column's from the right, and an `rtl` column's from
  // the left (css-flexbox/negative-overflow, css-overflow/scrollable-
  // overflow-transform-unreachable-region). Each line is 100px across a
  // box 50px each way, so two of them reach 200
  const row = '<div style="width:100%;height:100px"></div>'.repeat(2);
  const column = '<div style="height:100%;width:100px"></div>'.repeat(2);
  const cases: [string, string, number, number][] = [
    ['r" style="flex-wrap:wrap-reverse', row, 50, 200],
    ['c" style="flex-flow:column wrap-reverse', column, 200, 50],
    ['l" style="flex-flow:column wrap-reverse;direction:rtl', column, 200, 50],
  ];
  const { el: node } = await renderScrolled(
    '<style>body{margin:0} .f{display:flex;overflow:auto;width:50px;' +
      'height:50px;margin-bottom:300px}</style>' +
      cases
        .map(([id, inner]) => `<div class="f" id="${id}">${inner}</div>`)
        .join(''),
    300,
  );
  for (const [id, , width, height] of cases) {
    const key = id.split('"')[0];
    const state = node.scrollStateOf(el(node, key));
    assert.deepEqual([state?.width, state?.height], [width, height], `#${key}`);
  }
});

test('a scroll container whose last block collapses its margins through it ends where its flow does, those margins collapsed', async () => {
  // css-overflow/scrollable-overflow-self-collapsing, as all three engines
  // have it: the empty block sits past the margin before it, and its own
  // margin box reached past where the margins it collapses with end. Its
  // margin box ends there in Chromium and Firefox wherever it is, so a
  // block after it with a negative margin leaves it reaching further
  // (WebKit: 115)
  const cases: [string, number][] = [
    ['<div style="height:100px;margin-bottom:10px"></div><div></div>', 110],
    [
      '<div style="height:100px;margin-bottom:10px"></div>' +
        '<div style="margin-bottom:50px"></div>',
      150,
    ],
    [
      '<div style="height:100px;margin-bottom:30px"></div>' +
        '<div style="margin-bottom:100px"><div style="margin-top:-20px">' +
        '</div></div>',
      180,
    ],
    [
      '<div style="height:100px;margin-bottom:10px"></div>' +
        '<div style="margin-top:30px"></div>',
      130,
    ],
    [
      '<div style="height:100px;margin-bottom:10px"></div>' +
        '<div style="margin-bottom:50px"></div>' +
        '<div style="height:5px;margin-top:-40px"></div>',
      150,
    ],
  ];
  const page =
    '<style>body{margin:0}.t{width:100px;height:100px;overflow:scroll}' +
    '</style>' +
    cases
      .map(([held], i) => `<div class="t" id="t${i}">${held}</div>`)
      .join('');
  const { el: node } = await renderScrolled(page, 400);
  cases.forEach(([, height], i) => {
    assert.equal(node.scrollStateOf(el(node, `t${i}`))?.height, height, `${i}`);
  });
  // and as far, scrolled
  node.scrollElementTo(el(node, 't1'), { y: 30 });
  await act();
  assert.equal(node.scrollStateOf(el(node, 't1'))?.height, 150);
});

test('a scroll container in a vertical flow reaches as far past its last block as that block has a margin, whichever way the flow runs', async () => {
  // css-overflow/scrollable-overflow-padding: in a `vertical-lr` flow the
  // margin was counted on the block's other side, and left out
  const held = [
    // its end margin, and with it moved out of the way
    ['<div style="block-size:200px;margin-block-end:50px"></div>', 260],
    [
      '<div style="block-size:200px;margin-block-end:50px;position:relative;inset-block-start:-1000px"></div>',
      260,
    ],
    // past its start margin, and drawn in by a negative one
    ['<div style="block-size:200px;margin-block:20px 50px"></div>', 280],
    ['<div style="block-size:200px;margin-block-end:-50px"></div>', 205],
    // and an empty one's, which collapse with those before
    [
      '<div style="block-size:200px;margin-block-end:10px"></div>' +
        '<div style="margin-block-end:50px"></div>',
      260,
    ],
  ] as const;
  const page =
    '<style>body{margin:0}.t{inline-size:100px;block-size:100px;' +
    'overflow:scroll;padding-block:5px}</style>' +
    ['horizontal-tb', 'vertical-rl', 'vertical-lr']
      .map(
        (mode) =>
          `<div style="writing-mode:${mode}">` +
          held
            .map(([kids], i) => `<div class="t" id="${mode}${i}">${kids}</div>`)
            .join('') +
          '</div>',
      )
      .join('') +
    // and a right-to-left one across, its end at its left
    '<div class="t" id="rtl" style="direction:rtl;padding:0 5px">' +
    '<div style="width:200px;height:9px;margin-left:-50px"></div></div>';
  const { el: node } = await renderScrolled(page, 400);
  assert.equal(node.scrollStateOf(el(node, 'rtl'))!.width, 205);
  for (const mode of ['horizontal-tb', 'vertical-rl', 'vertical-lr']) {
    assert.deepEqual(
      held.map((_, i) => {
        const state = node.scrollStateOf(el(node, mode + i))!;
        return mode === 'horizontal-tb' ? state.height : state.width;
      }),
      held.map(([, reach]) => reach),
      mode,
    );
  }
});

test("a box that does not scroll reaches by its children's border boxes, and a vertical scroller by their margin boxes", async () => {
  // Chromium's and WebKit's scrollWidth and scrollHeight, each case, and
  // Firefox's for the scroll containers: only a
  // scroll container has in-flow bounds, its children's margin boxes with
  // its end padding past them (CSS Overflow 3, 2.2, Blink's
  // ScrollableOverflowCalculator), so an `overflow: visible` or a `clip`
  // box reaches by its children's border boxes alone, no margin, no padding
  // and no grid track past them (css-overflow/scrollable-overflow-with-flex-
  // item-margin-inline-end). And a scroll container a vertical writing mode
  // turns counts its children's margin boxes in its frame, where it counted
  // their border boxes (css-overflow/orthogonal-flow-with-inline-end-margin)
  const plain: [string, string, number, number][] = [
    [
      'v1',
      '<div style="width:300px;height:10px;margin-right:40px"></div>',
      305,
      70,
    ],
    [
      'v2" style="overflow:clip',
      '<div style="width:300px;height:10px;margin-right:40px"></div>',
      305,
      70,
    ],
    [
      'v3" style="display:flex',
      '<div style="width:50px;height:50px;margin-right:950px;flex:none"></div>',
      112,
      70,
    ],
    [
      'v4" style="display:grid',
      '<div style="width:50px;height:50px;margin-right:950px"></div>',
      112,
      70,
    ],
    ['v5', '<div style="height:300px;margin-bottom:50px"></div>', 112, 310],
    [
      'v6" style="overflow-x:clip',
      '<div style="height:300px;margin-bottom:50px;width:300px"></div>',
      305,
      310,
    ],
  ];
  const scrolled: [string, string, number, number][] = [
    [
      's1" style="overflow:auto;writing-mode:vertical-lr',
      '<div style="width:30px;height:20px;margin-bottom:300px"></div>',
      112,
      350,
    ],
    [
      's2" style="overflow:auto;writing-mode:vertical-rl',
      '<div style="width:30px;height:20px;margin-bottom:300px"></div>',
      112,
      350,
    ],
    [
      's3" style="overflow:auto;writing-mode:vertical-lr;display:flex',
      '<div style="width:30px;height:20px;margin-bottom:300px"></div>',
      112,
      330,
    ],
    [
      's4" style="overflow:auto;writing-mode:vertical-lr',
      '<div style="width:30px;height:20px;margin-right:300px"></div>',
      342,
      70,
    ],
    [
      's5" style="overflow:auto;writing-mode:vertical-rl',
      '<div style="width:30px;height:20px;margin-left:300px"></div>',
      342,
      70,
    ],
    [
      's6" style="overflow:auto;writing-mode:vertical-lr;direction:rtl;display:flex',
      '<div style="width:30px;height:20px;margin-top:300px"></div>',
      112,
      330,
    ],
    [
      's7" style="overflow:auto;writing-mode:vertical-lr',
      '<div style="width:30px;height:20px"></div>' +
        '<div style="width:30px;height:20px;margin-right:300px"></div>',
      372,
      70,
    ],
  ];
  const { el: node } = await renderScrolled(
    '<style>body{margin:0} .b{width:100px;height:40px;' +
      'padding:10px 7px 20px 5px;border:3px solid;margin-bottom:200px}</style>' +
      [...plain, ...scrolled]
        .map(([id, inner]) => `<div class="b" id="${id}">${inner}</div>`)
        .join(''),
    300,
  );
  for (const [id, , width, height] of plain) {
    const key = id.split('"')[0];
    const box = node.clientBoxOf(el(node, key));
    assert.deepEqual(
      [box?.scrollWidth, box?.scrollHeight, box?.width, box?.height],
      [width, height, 112, 70],
      `#${key}`,
    );
  }
  for (const [id, , width, height] of scrolled) {
    const key = id.split('"')[0];
    const state = node.scrollStateOf(el(node, key));
    assert.deepEqual(
      [state?.width, state?.height, state?.clientWidth, state?.clientHeight],
      [width, height, 112, 70],
      `#${key}`,
    );
  }
});

test('a box drawn through a matrix reaches where the matrix draws it', async () => {
  // A turn, a scale or a skew is paint's, so the boxes stay where layout put
  // them, and what the scroll container reached was the box unturned.
  // Chromium's scrollWidth and scrollHeight, from WPT's
  // css-overflow/scrollable-overflow-transform-006 to -008: by the border
  // box, through every matrix around it, and what spills past the start
  // edges reaches nothing
  const cases: [string, string, number, number][] = [
    [
      'r',
      '<div style="width:200px;height:200px;transform:rotate(45deg)"></div>',
      241,
      241,
    ],
    [
      's',
      '<div style="width:200px;height:200px;transform:scale(2)"></div>',
      300,
      300,
    ],
    [
      'n',
      '<div style="width:200px;height:200px;transform:scale(0.5)">' +
        '<div style="width:200px;height:200px;transform:scale(3)"></div></div>',
      250,
      250,
    ],
    [
      'k',
      '<div style="width:200px;height:200px;transform:skew(15deg,15deg)"></div>',
      227,
      227,
    ],
    // a move alone is layout's, which moved the box already
    [
      't',
      '<div style="width:50px;height:50px;transform:translate(200px,300px)"></div>',
      250,
      350,
    ],
    ['u', '<div style="width:50px;height:50px"></div>', 100, 100],
  ];
  const { el: node } = await renderScrolled(
    '<style>body{margin:0} .c{width:100px;height:100px;overflow:scroll;' +
      'border:5px solid;scrollbar-width:none}</style>' +
      cases
        .map(([id, inner]) => `<div class="c" id="${id}">${inner}</div>`)
        .join(''),
    300,
  );
  for (const [id, , width, height] of cases) {
    const state = node.scrollStateOf(el(node, id));
    assert.deepEqual(
      [Math.round(state!.width), Math.round(state!.height)],
      [width, height],
      `#${id}`,
    );
  }
});

test('a transform changed in place moves how far its scroll container reaches', async () => {
  // A transform is taken in place, with no layout, and what was kept of how
  // far the container reached was what it read next: 100 for 250
  // (css-overflow/scrollable-overflow-transform-dynamic-001)
  const { el: node } = await renderScrolled(
    '<style>body{margin:0} .c{width:100px;height:100px;overflow:auto}</style>' +
      '<div class="c" id="c"><div id="e" style="width:50px;height:50px;' +
      'transform:translateX(20px)"></div></div>',
    300,
  );
  assert.equal(node.scrollStateOf(el(node, 'c'))!.width, 100);
  for (const [transform, width] of [
    ['translateX(200px)', 250],
    ['scale(4)', 125],
  ] as const) {
    await act(async () => {
      el(node, 'e').attribs.style =
        `width:50px;height:50px;transform:${transform}`;
      node.touchDocument([
        { type: 'attributes', target: el(node, 'e'), attributeName: 'style' },
      ]);
    });
    assert.equal(
      Math.round(node.scrollStateOf(el(node, 'c'))!.width),
      width,
      transform,
    );
  }
});

test("an outside list marker that hangs past a scroll container's edge is scrollable overflow", async () => {
  // A marker hangs off its item's border box at its start, and where that
  // is past the container's end, it scrolls (CSS Overflow 3, 2.2): a
  // right-to-left item's to its right, and a left-to-right one's to its
  // left in a container that scrolls from its right. It was left out, and
  // the reference's scroll bar was missing
  // (css-lists/list-style-type-string-007.html). Chromium's and Firefox's
  // scrollWidth, each case; WebKit leaves out a marker of an item whose
  // first box clips (#d) and has 150 there
  const marker = "list-style-type:'XXXXXXXXXXXXXXXXX'";
  const list = (style: string, inner = 'x') =>
    `<ul style="margin:0;width:100px;${style}"><li style="${marker}">${inner}</li></ul>`;
  const cases: [string, string, number][] = [
    ['a', list('direction:rtl;padding:0 20px 0 0'), 202],
    ['b', list('padding:0 0 0 20px'), 150],
    ['c" style="direction:rtl', list('padding:0 0 0 20px;direction:ltr'), 202],
    [
      'd',
      list(
        'direction:rtl;padding:0 20px 0 0',
        '<div style="overflow:hidden">x</div>',
      ),
      202,
    ],
  ];
  const { el: node } = await renderScrolled(
    '<style>body{margin:0;font:10px/1 monospace}' +
      '.s{width:150px;overflow:auto;height:50px}</style>' +
      cases
        .map(([id, inner]) => `<div class="s" id="${id}">${inner}</div>`)
        .join(''),
    400,
  );
  for (const [id, , width] of cases) {
    const key = id.split('"')[0];
    const state = node.scrollStateOf(el(node, key));
    assert.ok(
      Math.abs((state?.width ?? 0) - width) < 0.5,
      `#${key}: ${state?.width} where ${width}`,
    );
  }
});

test('a scroll container whose scroll origin is at its right or its bottom scrolls what spills past its left or its top, from offsets that go negative, as Chrome has it', async () => {
  // CSS Overflow 3, 2.3: an rtl box starts at its right, a vertical-rl one
  // at its right, a column-reverse flex box at its bottom; what spills the
  // other way is what scrolls, and what spills past the origin does not.
  // Each is Chrome 154's scrollWidth, scrollHeight, and where it came to
  // at -50, -50 and then at 50, 50.
  const cases: [string, string, number[]][] = [
    ['rtl', 'dir="rtl"', [300, 300, -50, 0, 0, 50]],
    [
      'rev',
      'style="display:flex;flex-direction:column-reverse"',
      [300, 300, 0, -50, 50, 0],
    ],
    ['vrl', 'style="writing-mode:vertical-rl"', [300, 300, -50, 0, 0, 50]],
  ];
  const { el: node } = await renderScrolled(
    '<style>body{margin:0}.s{overflow:scroll;width:100px;height:100px}' +
      '.c{width:300px;height:300px;flex:none}</style>' +
      cases
        .map(
          ([id, attrs]) =>
            `<div class="s" id="${id}" ${attrs}><div class="c" id="${id}-c"></div></div>`,
        )
        .join(''),
    300,
  );
  for (const [id, , want] of cases) {
    const box = el(node, id);
    const state = node.scrollStateOf(box)!;
    assert.deepEqual([state.x, state.y], [0, 0], `#${id} at its origin`);
    const back = node.scrollElementTo(box, { x: -50, y: -50 })!;
    const on = node.scrollElementTo(box, { x: 50, y: 50 })!;
    assert.deepEqual(
      [state.width, state.height, back.x, back.y, on.x, on.y],
      want,
      `#${id}`,
    );
  }
  // and what it holds is drawn where it is scrolled to: the rtl box's
  // content, 300 wide from its right edge, 50 to the right of where its
  // layout put it once scrolled to -50
  const rtl = el(node, 'rtl');
  node.scrollElementTo(rtl, { x: 0 });
  const at = node.elementRect(el(node, 'rtl-c'))!.x;
  node.scrollElementTo(rtl, { x: -50 });
  assert.strictEqual(node.elementRect(el(node, 'rtl-c'))!.x - at, 50);
  assert.strictEqual(node.scrollStateOf(rtl)!.x, -50, 'and stays there');
});

test('a scroll container in a `vertical-rl` flow scrolls across from its right and down, as the page reads it, whatever axes its frame lays it out in', async () => {
  const { el: node } = await renderScrolled(
    '<!doctype html><html><head><style>body{margin:0;writing-mode:vertical-rl}' +
      '#s{width:400px;height:400px;overflow:scroll}' +
      '#c{width:1000px;height:1000px}</style></head>' +
      '<body><div id="s"><div id="c"></div></div></body></html>',
    600,
    800,
  );
  const list = el(node, 's');
  const state = node.scrollStateOf(list)!;
  assert.deepStrictEqual(
    [state.x, state.y, state.width, state.height, state.clientWidth],
    [0, 0, 1000, 1000, 400],
  );
  assert.deepStrictEqual(node.elementRect(el(node, 'c')), {
    x: -200,
    y: 0,
    width: 1000,
    height: 1000,
  });
  node.scrollElementTo(list, { x: -300, y: 450 });
  await act();
  assert.deepStrictEqual(
    [node.scrollStateOf(list)!.x, node.scrollStateOf(list)!.y],
    [-300, 450],
  );
  const rect = node.elementRect(el(node, 'c'))!;
  assert.deepStrictEqual([rect.x, rect.y], [100, -450], 'moved right and up');
});

test('a scroller in a vertical flow starts where its own flow does, and reaches both ends of what it holds', async () => {
  // Chrome's answers, for a 120 by 90 box in a 60 by 46 scroller:
  // `scrollWidth` and `scrollHeight`, where the box stands from the
  // scroller's corner, and how far the scroller goes left, up, right and
  // down. A horizontal one in `vertical-rl` had nothing to scroll across
  const cases: [string, string, string, number[]][] = [
    ['ltr', 'vertical-rl', 'horizontal-tb', [120, 90, 0, 0, 0, 0, 60, 44]],
    ['ltr', 'vertical-rl', 'vertical-lr', [120, 90, 0, 0, 0, 0, 60, 44]],
    ['ltr', 'vertical-lr', 'horizontal-tb', [120, 90, 0, 0, 0, 0, 60, 44]],
    ['ltr', 'vertical-lr', 'vertical-rl', [120, 90, -60, 0, -60, 0, 0, 44]],
    ['ltr', 'sideways-lr', 'horizontal-tb', [120, 90, 0, 0, 0, 0, 60, 44]],
    ['rtl', 'vertical-rl', 'horizontal-tb', [120, 90, -60, 0, -60, 0, 0, 44]],
    ['rtl', 'vertical-rl', 'vertical-lr', [120, 90, 0, -44, 0, -44, 60, 0]],
    ['rtl', 'vertical-lr', 'horizontal-tb', [120, 90, -60, 0, -60, 0, 0, 44]],
    ['rtl', 'vertical-lr', 'vertical-rl', [120, 90, -60, -44, -60, -44, 0, 0]],
    ['rtl', 'sideways-lr', 'horizontal-tb', [120, 90, -60, 0, -60, 0, 0, 44]],
  ];
  for (const [direction, outer, inner, want] of cases) {
    const { node } = await render(
      '<!doctype html><body style="margin:0">' +
        `<div style="position:absolute;left:0;top:0;writing-mode:${outer}">` +
        `<div id="s" style="direction:${direction};writing-mode:${inner};` +
        'width:60px;height:46px;overflow:scroll">' +
        '<div id="c" style="width:120px;height:90px"></div></div></div>',
      220,
    );
    const doc = view(node);
    const s = el(doc, 's');
    const corner = doc.elementRect(s)!;
    const held = doc.elementRect(el(doc, 'c'))!;
    const state = () => doc.scrollStateOf(s)!;
    const got = [state().width, state().height];
    got.push(held.x - corner.x, held.y - corner.y);
    doc.scrollElementTo(s, { x: -1000, y: -1000 });
    got.push(state().x, state().y);
    doc.scrollElementTo(s, { x: 1000, y: 1000 });
    got.push(state().x, state().y);
    assert.deepEqual(
      got.map((n) => n + 0),
      want,
      `${direction}, ${inner} in ${outer}`,
    );
  }
});

test('a box fixed to the viewport reads where it is drawn under a scroll down the pane holds for its next pass', async () => {
  // WPT css-anchor-position/anchor-sticky-fixed-drift: a page's scrollTo
  // before the pane has the extent for it is held for the pane's next pass
  // (`oweScrollDown`), and the page reads `scrollY` there already; a box
  // fixed `bottom: 50px` read 300 higher than the viewport's foot, as
  // though the scroll had carried it off
  const { el: node } = await renderScrolled(
    '<!doctype html><style>body{margin:0;height:2000px}' +
      '#f{position:fixed;bottom:50px;left:0;width:100px;height:100px}' +
      '#s{position:relative;top:700px;height:10px}</style>' +
      '<div id="s"></div><div id="f"></div>',
    600,
    800,
  );
  assert.strictEqual(node.elementRect(el(node, 'f'))!.y, 450);
  node.oweScrollDown(300);
  assert.strictEqual(node.pageScrollY(), 300, 'held');
  // in the document, as a page reads it: 300 down, less the scroll, is 450
  assert.strictEqual(node.elementRect(el(node, 'f'))!.y, 750);
  // and what scrolls with the document is where it was
  assert.strictEqual(node.elementRect(el(node, 's'))!.y, 700);
});

test('a point a page asks about is of the document where a scroll down held for the pane has it', async () => {
  // WPT's testdriver, before each click: a button put in past the foot,
  // scrolled to, and looked for at the middle of the rect it reads
  const { el: node } = await renderScrolled(
    '<!doctype html><style>body{margin:0;height:2000px}' +
      'div{height:100px}#f{position:fixed;top:0;left:0;width:9px;height:9px}</style>' +
      '<div id="a"></div><div id="b"></div><div id="c"></div>' +
      '<div id="d"></div><div id="f"></div>',
    600,
    800,
  );
  const at = (x: number, y: number): unknown[] => [
    node.elementAtPoint(x, y)?.attribs.id,
    node.elementsAtPoint(x, y)[0]?.attribs.id,
  ];
  assert.deepEqual(at(50, 50), ['a', 'a']);
  node.oweScrollDown(300);
  assert.strictEqual(node.pageScrollY(), 300, 'held');
  assert.deepEqual(at(50, 50), ['d', 'd']);
  assert.deepEqual(at(4, 4), ['f', 'f'], 'fixed to the viewport');
});

test('the wheel does not scroll an `overflow: hidden` box, and the handle does', async () => {
  const { el: node } = await renderScrolled(
    LIST.replace('overflow-y:auto', 'overflow:hidden'),
    300,
  );
  const list = el(node, 's');
  await wheel(node, 50, 50);
  assert.equal(node.scrollStateOf(list)?.y, 0);
  assert.deepEqual(node.scrollElementTo(list, { y: 60 }), { x: 0, y: 60 });
  assert.equal(node.scrollStateOf(list)?.y, 60);
  assert.equal(
    node.scrollStateOf(el(node, 'head')),
    null,
    'no scroll container',
  );
});

test('overflow: overlay is auto, the legacy name every engine still reads', async () => {
  // CSS Overflow 3, 3.1: `overlay` is a legacy alias of `auto`. It was no
  // value here, so the declaration was dropped: the box did not clip, and
  // was no scroll container (css-overflow/overflow-overlay.html)
  const tall = '<div style="height:200px"></div>';
  const { el: node } = await renderScrolled(
    '<style>body{margin:0}div[id]{width:100px;height:50px}</style>' +
      `<div id="both" style="overflow:overlay">${tall}</div>` +
      `<div id="down" style="overflow-y:overlay">${tall}</div>` +
      `<div id="pair" style="overflow:hidden overlay">${tall}</div>`,
    300,
  );
  for (const id of ['both', 'down', 'pair']) {
    const state = node.scrollStateOf(el(node, id));
    assert.deepEqual([state?.height, state?.clientHeight], [200, 50], id);
    assert.equal(node.computedStyle(el(node, id))?.['overflow-y'], 'auto', id);
  }
  assert.equal(node.computedStyle(el(node, 'both'))?.['overflow-x'], 'auto');
  assert.equal(node.computedStyle(el(node, 'pair'))?.['overflow-x'], 'hidden');
  assert.deepEqual(node.scrollElementTo(el(node, 'both'), { y: 60 }), {
    x: 0,
    y: 60,
  });
});

test('overflow: clip beside an axis that scrolls clips as hidden does and computes to clip', async () => {
  // CSS Overflow 3, 3.1, as every engine reads it now (WPT's
  // css-overflow/parsing/overflow-computed): `auto clip` is `auto clip`,
  // where it read `auto hidden`; the box is still a scroll container
  const tall = '<div style="height:200px;width:200px"></div>';
  const { el: node } = await renderScrolled(
    '<style>body{margin:0}div[id]{width:100px;height:50px}</style>' +
      `<div id="a" style="overflow:auto clip">${tall}</div>` +
      `<div id="b" style="overflow:clip hidden">${tall}</div>` +
      `<div id="c" style="overflow:visible clip">${tall}</div>`,
    300,
  );
  const read = (id: string) => node.computedStyle(el(node, id))?.overflow;
  assert.equal(read('a'), 'auto clip');
  assert.equal(read('b'), 'clip hidden');
  assert.equal(read('c'), 'visible clip');
  const state = node.scrollStateOf(el(node, 'a'));
  assert.deepEqual([state?.height, state?.clientHeight], [200, 50]);
});

test('a scroll is told once it is drawn, by the element that scrolled', async () => {
  const told: string[] = [];
  await renderX11(
    h(
      'box',
      { style: { width: 400, height: 300, overflow: 'scroll' } },
      h(Html, {
        source: LIST,
        partial: false,
        'data-testname': 'doc',
        onElementScroll: (e: { attribs: Record<string, string> }) =>
          told.push(e.attribs.id),
      }),
    ),
    FONTS ? { width: 440, height: 340, fonts: FONTS } : { backend: 'mock' },
  );
  await act();
  const node = view(screen.getByTestName('doc') as DrawnNode);
  await wheel(node, 50, 50);
  node.scrollElementTo(el(node, 's'), { y: 48 });
  node.scrollElementTo(el(node, 's'), { y: 0 });
  assert.deepEqual(told, ['s', 's'], 'once for each move, none for no move');
});

test("a scroll container's sticky boxes keep to it where it is scrolled to, as Chrome places them", async () => {
  const { el: node } = await renderScrolled(
    '<style>body{margin:0}#s{height:100px;overflow:auto}' +
      '#h{position:sticky;top:0;height:20px}section{height:150px}' +
      '.t{position:sticky;top:5px;height:10px}#f{position:sticky;bottom:0;height:10px}</style>' +
      '<div id="s"><div id="h">head</div>' +
      '<section><div class="t" id="ta"></div></section>' +
      '<section><div class="t" id="tb"></div></section>' +
      '<div style="height:100px"></div><div id="f"></div></div>',
    300,
  );
  const tops = () =>
    ['h', 'ta', 'tb', 'f'].map(
      (id) => Math.round(node.elementRect(el(node, id))!.y * 10) / 10,
    );
  // Chrome 154: the header held at the top all the way, each section's
  // title at 5px until its section leaves, the footer at the bottom
  const chrome: [number, number[]][] = [
    [0, [0, 20, 170, 90]],
    [50, [0, 5, 120, 90]],
    [160, [0, 0, 10, 90]],
    [400, [0, -170, -20, 90]],
  ];
  for (const [y, want] of chrome) {
    node.scrollElementTo(el(node, 's'), { y });
    await act();
    assert.deepEqual(tops(), want, `scrolled to ${y}`);
  }
  // and as it was through a layout at another width
  node.scrollElementTo(el(node, 's'), { y: 50 });
  await act();
  await act(async () => node.touchDocument(null));
  await act();
  assert.deepEqual(tops(), [0, 5, 120, 90], 'laid out again');
});

test('a sticky box taller than what its top and bottom leave gives way at its bottom inset', async () => {
  // CSS Position 3, 3.4: where both insets leave the sticky view rectangle
  // shorter than the box, the end one is reduced until it is not; held to
  // both, the box stood where the flow put it (WPT's
  // position-sticky-top-and-bottom-overconstrained, its numbers)
  const { el: node } = await renderScrolled(
    '<style>body{margin:0}#s{height:100px;overflow:auto;position:relative}' +
      '.p{height:200px}#t{position:sticky;top:20px;bottom:0;height:200px}' +
      '</style><div id="s"><div class="p"></div><div id="t"></div>' +
      '<div class="p"></div></div>',
    300,
  );
  for (const [y, want] of [
    [0, 20],
    [160, 180],
    [220, 240],
    [500, 400],
  ]) {
    node.scrollElementTo(el(node, 's'), { y });
    await act();
    const top = node.elementRect(el(node, 't'))!.y + y;
    assert.equal(Math.round(top), want, `scrolled to ${y}`);
  }
});

test('a sticky box across a right-to-left containing block gives way at its left inset, the end there', async () => {
  // the inset at the end of the containing block's direction is reduced
  // (CSS Position 3, 3.4), and across a right-to-left one that is the left
  // (WPT's position-sticky-horizontal-rtl-overconstrained, its numbers)
  const { el: node } = await renderScrolled(
    '<style>body{margin:0}#s{width:100px;overflow:auto;position:relative}' +
      '.c{display:flex;position:relative;width:600px;direction:rtl}' +
      '.p{width:200px;height:100px;flex:none}#t{position:sticky;left:0;' +
      'right:0;width:200px;height:100px;flex:none;direction:ltr}</style>' +
      '<div id="s"><div class="c"><div class="p"></div><div id="t"></div>' +
      '<div class="p"></div></div></div>',
    300,
  );
  for (const [x, want] of [
    [0, 0],
    [180, 80],
    [220, 120],
    [500, 400],
  ]) {
    node.scrollElementTo(el(node, 's'), { x });
    await act();
    const left = node.elementRect(el(node, 't'))!.x + x;
    assert.equal(Math.round(left), want, `scrolled to ${x}`);
  }
});

test("a sticky box keeps inside its scroll container's padding", async () => {
  // The sticky view rectangle is the scrollport less the container's
  // padding (CSS Position 3, 3.4); taken as the scrollport, `top: 0` stuck
  // a header into the padding (WPT's position-sticky-overflow-padding)
  const { el: node } = await renderScrolled(
    '<style>body{margin:0}#s{position:relative;width:100px;height:200px;' +
      'overflow:hidden;padding:20px 0}#t{position:sticky;top:0;' +
      'height:100px}</style><div id="s"><div style="height:500px">' +
      '<div style="height:100px"></div><div style="height:300px">' +
      '<div style="height:100px"></div><div id="t"></div></div></div></div>',
    300,
  );
  for (const [y, want] of [
    [150, 220],
    [250, 270],
    [300, 320],
  ]) {
    node.scrollElementTo(el(node, 's'), { y });
    await act();
    const top = node.elementRect(el(node, 't'))!.y + y;
    assert.equal(Math.round(top), want, `scrolled to ${y}`);
  }
});

test("a sticky box in a vertical flow is held by the page's sides of what scrolls it", async () => {
  // The box is laid out in its flow's axes, a quarter turned from its
  // scroll container's: compared as they stood, `top: 50px` held it 50px
  // from the container's right (WPT's position-sticky-writing-modes)
  const { el: node } = await renderScrolled(
    '<style>body{margin:0}.s{width:130px;height:200px;overflow:hidden}' +
      '.c{width:200px;height:500px}.t{position:sticky;top:50px;width:30px;' +
      'height:90px}</style>' +
      '<div id="a" class="s" style="writing-mode:vertical-lr">' +
      '<div class="c"><div id="at" class="t" style="left:20px"></div></div></div>' +
      '<div id="b" class="s" style="writing-mode:vertical-rl">' +
      '<div class="c"><div id="bt" class="t" style="right:20px"></div></div></div>' +
      // straight in the scroll container, whose content is all it scrolls
      '<div id="d" class="s" style="writing-mode:vertical-rl">' +
      '<div id="dt" class="t"></div><div class="c"></div></div>',
    700,
  );
  node.scrollElementTo(el(node, 'a'), { x: 20, y: 50 });
  node.scrollElementTo(el(node, 'b'), { x: -25, y: 50 });
  node.scrollElementTo(el(node, 'd'), { y: 250 });
  await act();
  const at = (id: string): number[] => {
    const rect = node.elementRect(el(node, id))!;
    return [rect.x, rect.y].map(Math.round);
  };
  assert.deepEqual(at('at'), [20, 50], 'left and top of a vertical-lr one');
  assert.deepEqual(at('bt'), [80, 250], 'right and top of a vertical-rl one');
  assert.deepEqual(at('dt'), [100, 450], 'with all it scrolls to move in');
});

test("a sticky box in a vertical flow is held by the page's sides of the viewport", async () => {
  const { el: node } = await renderScrolled(
    '<style>body{margin:0}</style>' +
      '<div style="writing-mode:vertical-rl;width:200px;height:900px">' +
      '<div id="t" style="position:sticky;top:10px;width:30px;height:90px">' +
      '</div></div>',
    300,
  );
  const pane = paneOf(node) as unknown as { scrollTo(to: { y: number }): void };
  for (const y of [0, 100, 500]) {
    await act(() => pane.scrollTo({ y }));
    await act();
    const rect = node.elementRect(el(node, 't'))!;
    assert.deepEqual(
      [rect.x, rect.y].map(Math.round),
      [170, y + 10],
      `scrolled to ${y}`,
    );
  }
});

test('a sticky table cell keeps inside its table, not its row', async () => {
  // WPT's position-sticky-table-td-top: rows of 50px from 100px down, the
  // third row's cell sticky at 25px, its table ending at 300px
  const { el: node } = await renderScrolled(
    '<style>body{margin:0}#s{height:150px;overflow:auto}' +
      'table{border-collapse:collapse}td{padding:0}td>div{height:50px;width:50px}' +
      '#c{position:sticky;top:25px}</style>' +
      '<div id="s"><div style="height:100px"></div><table>' +
      '<tr><td><div></div></td></tr><tr><td><div></div></td></tr>' +
      '<tr><td id="c"><div></div></td></tr><tr><td><div></div></td></tr>' +
      '</table><div style="height:250px"></div></div>',
    300,
  );
  const top = () => Math.round(node.elementRect(el(node, 'c'))!.y);
  // in the flow at 200, stuck at 25 from 175 on, held at the table's end
  for (const [y, want] of [
    [150, 50],
    [225, 25],
    [250, 0],
  ]) {
    node.scrollElementTo(el(node, 's'), { y });
    await act();
    assert.equal(top(), want, `scrolled to ${y}`);
  }
});

test('a transform moves a sticky box from where it sticks, as all three engines place it, and takes nothing from where it sticks', async () => {
  // Stickiness is layout's and a transform moves what layout placed, so
  // stickiness was handed a place a transform had moved, and took the
  // transform back: `translateY(-100%)` on a stuck header left it in view.
  const { el: node } = await renderScrolled(
    '<style>body{margin:0}.s{height:100px;overflow:auto}.tall{height:400px}' +
      '.h{width:20px;height:20px}.st{position:sticky;top:10px}' +
      '#e{position:sticky;bottom:6px;transform:translateY(3px)}</style>' +
      '<div class="s" id="own"><div class="tall"><div class="h st" id="o" ' +
      'style="transform:translateY(-100%)"></div></div></div>' +
      '<div class="s" id="turn"><div class="tall"><div class="h st" id="t" ' +
      'style="transform:translateY(-100%) rotate(45deg)"></div></div></div>' +
      '<div class="s" id="around"><div class="tall" ' +
      'style="transform:translateY(30px)"><div class="h st" id="a"></div>' +
      '</div></div>' +
      '<div class="s" id="end"><div style="height:400px">' +
      '<div style="height:200px"></div><div style="height:20px">' +
      '<div class="h" id="e"></div></div></div></div>' +
      '<div class="tall"><div class="h st" id="v" ' +
      'style="transform:translateY(-100%)"></div></div>' +
      '<div class="s" id="limit"><div style="height:60px;' +
      'transform:translateY(30px)"><div class="h st" id="l"></div></div>' +
      '<div style="height:300px"></div></div>' +
      '<div class="s" id="wide"><div style="width:600px;height:20px">' +
      '<div style="width:60px;height:20px;transform:translateX(30px)">' +
      '<div class="h" id="w" style="position:sticky;left:10px;' +
      'transform:translateX(5px)"></div></div></div></div>' +
      '<div class="s" id="moved" style="transform:translateY(30px)">' +
      '<div class="tall"><div class="h st" id="m"></div></div></div>' +
      '<div class="tall"></div>',
    300,
    300,
  );
  const top = (id: string, scroller: string) =>
    Math.round(
      (node.elementRect(el(node, id))!.y -
        node.elementRect(el(node, scroller))!.y) *
        10,
    ) / 10;
  // Chromium, Firefox and WebKit alike: its own, turned as well, and one
  // around it that its scrollport is outside of; `#e` fills its containing
  // block, so it has no room to stick and is where the flow has it, moved
  const engines = [
    ['own', 'o', 150, -10],
    ['turn', 't', 150, -14.1],
    ['around', 'a', 150, 40],
    ['end', 'e', 0, 203],
    // and one on what scrolls it moves the scrollport with what it holds
    ['moved', 'm', 150, 10],
  ] as const;
  for (const [scroller, id, y, want] of engines) {
    node.scrollElementTo(el(node, scroller), { y });
    await act();
    assert.strictEqual(top(id, scroller), want, id);
  }
  // a change of it in place moves the box by the difference, and leaves
  // where it sticks: a layout and a build come to the same
  const box = boxOf(node, 'e');
  const e = el(node, 'e');
  e.attribs.style = 'transform:translateY(2px)';
  node.touchDocument([
    { type: 'attributes', target: e, attributeName: 'style', oldValue: null },
  ]);
  await act();
  assert.ok(boxOf(node, 'e') === box, 'restyled where it is');
  assert.strictEqual(top('e', 'end'), 202, 'in place');
  (node as unknown as { _invalidate(stale: number): void })._invalidate(2);
  await act();
  assert.strictEqual(top('e', 'end'), 202, 'built again');
  // a containing block a transform moved keeps it in where it would be with
  // none, down and across
  node.scrollElementTo(el(node, 'limit'), { y: 100 });
  node.scrollElementTo(el(node, 'wide'), { x: 100 });
  await act();
  assert.strictEqual(top('l', 'limit'), -30);
  assert.strictEqual(
    node.elementRect(el(node, 'w'))!.x - node.elementRect(el(node, 'wide'))!.x,
    -25,
  );
  // and one the viewport keeps
  const pane = paneOf(node) as unknown as {
    scrollY: number;
    scrollTo(y: number): void;
  };
  await act(async () => pane.scrollTo(500));
  await act();
  assert.strictEqual(node.elementRect(el(node, 'v'))!.y - pane.scrollY, -10);
});

test("a sticky block in a sticky inline box goes on from where the box sticks, and the box's rect is where it puts the block", async () => {
  // Chrome and Safari: the span has no fragment on the empty lines either
  // side of the block, and sticks the block 50 down; the block then sticks
  // 10 more. It took the face of the empty line before the block for its
  // top and stuck 13 further down, and took the block's own 10 for its
  // own (WPT's position-sticky-block-in-sticky-inline)
  const { el: node } = await renderScrolled(
    '<style>#s{width:200px;height:200px;overflow:hidden}' +
      '#c{height:500px}#b{height:100px}#k{height:300px}' +
      '#o{display:inline;position:sticky;top:50px}' +
      '#i{display:block;position:sticky;top:60px;width:100px;height:50px}' +
      '</style><div id="s"><div id="c"><div id="b"></div><div id="k">' +
      '<span id="o">\n  <span id="i"></span>\n</span></div></div></div>',
    400,
  );
  const top = (id: string) =>
    node.elementRect(el(node, id))!.y - node.elementRect(el(node, 's'))!.y;
  assert.deepEqual([top('o'), top('i')], [100, 100], 'where the flow has them');
  node.scrollElementTo(el(node, 's'), { y: 200 });
  await act();
  assert.deepEqual([top('o'), top('i')], [50, 60], 'stuck');
});

metric(
  'a sticky inline box keeps to its container as a block does, moved whole by what its lines come to, as Chrome and WebKit place it',
  async () => {
    const { el: node } = await renderScrolled(
      '<style>body{margin:0;font:16px/20px sans-serif}' +
        '#s{height:100px;overflow:auto;position:relative}' +
        'section{height:60px}.t{position:sticky;top:10px}</style><div id="s">' +
        '<section id="one">word <span id="a" class="t">word</span></section>' +
        '<section><span id="l" style="position:sticky;left:30px;' +
        'border-left:4px solid #000000;padding:0 3px">word</span></section>' +
        '<section id="pad" style="height:90px">word <span id="p" class="t" ' +
        'style="padding:3px 5px;border:2px solid #000000;margin:0 7px">word' +
        '</span></section>' +
        '<section id="two"><span id="m" class="t" style="margin-bottom:15px">' +
        'word</span></section>' +
        '<section id="three" style="width:60px;height:200px">' +
        '<span id="w" class="t">one two three four five six seven eight' +
        '</span></section>' +
        '<section id="four" style="height:120px">word <span id="n" class="t">' +
        'word</span><div style="height:20px"></div></section>' +
        '<section id="five" style="height:90px"><span id="c" class="t">word' +
        '<div id="in" style="height:20px"></div>word</span></section>' +
        '<div style="height:400px"></div></div>',
      300,
    );
    const rect = (id: string) => node.elementRect(el(node, id))!;
    const scroll = async (y: number) => {
      node.scrollElementTo(el(node, 's'), { y });
      await act();
    };
    // where each section ends in the list, at the top of it, and what is
    // read below is read at a place in the list
    const size = rect('a').height;
    const start = (id: string) => rect(id).y;
    const end = (id: string) => rect(id).y + rect(id).height;
    assert.ok(size > 0, 'as tall as its face');

    // held at its `top` until its containing block's end takes it away
    await scroll(30);
    assert.strictEqual(rect('a').y, 10);
    await scroll(55);
    assert.strictEqual(rect('a').y, end('one') - size, "at its section's end");

    // and it is its border box that is held, and that stays inside
    await scroll(0);
    assert.strictEqual(rect('l').x, 30, 'its border edge at its `left`');
    const padded = rect('p');
    assert.ok(padded.height > size, `${padded.height}: its padding and border`);
    await scroll(start('pad') + 40);
    assert.strictEqual(rect('p').y, 10, 'its border edge at its `top`');
    await scroll(0);
    await scroll(start('pad') + 75);
    assert.strictEqual(
      rect('p').y + padded.height,
      end('pad'),
      'and its border edge at the end of its section',
    );

    // its margin box is what stays inside, though a margin below takes no
    // room on a line
    await scroll(0);
    await scroll(start('two') + 55);
    assert.strictEqual(rect('m').y, end('two') - 15 - size, 'by its margin');

    // a box of eight lines is one box: as tall wherever it is held, and as
    // far as the room under its last line, and no further
    await scroll(0);
    const lines = rect('w');
    assert.ok(lines.height > 3 * size, `${lines.height}: on several lines`);
    await scroll(start('three') + 100);
    const held = rect('w');
    assert.strictEqual(held.height, lines.height, 'moved whole');
    assert.strictEqual(held.y + held.height, end('three'), 'to its end');

    // a box in an anonymous block keeps inside the block around that one:
    // the wrapper is a line tall, and left it no room to move in
    await scroll(0);
    await scroll(start('four') + 40);
    assert.strictEqual(rect('n').y, 10, 'past the anonymous block');

    // and what an inline box was broken around goes with it, by the room
    // all of it leaves in its section
    await scroll(0);
    const whole = rect('c');
    const inner = rect('in');
    const flow = whole.y - inner.y;
    await scroll(start('five') + 50);
    assert.strictEqual(rect('c').height, whole.height, 'moved whole');
    assert.strictEqual(
      rect('c').y + rect('c').height,
      end('five'),
      'to its end',
    );
    assert.strictEqual(
      rect('c').y - rect('in').y,
      flow,
      'and the block with it',
    );
  },
);

test('the scroll keys scroll the container the document was last pressed in, and the pane around it once that is at its end', async () => {
  const tall =
    LIST.replace('#foot{height:20px', '#foot{height:600px') + '<p>after</p>';
  const { el: node } = await renderScrolled(tall, 300, 400, { animate: false });
  const list = el(node, 's');
  const dx = 50 - node.abs.width / 2;
  const dy = 50 - node.abs.height / 2;
  await act(async () => {
    fireEvent.mouseDown(node as unknown as DrawnNode, { dx, dy });
    fireEvent.mouseUp(node as unknown as DrawnNode, { dx, dy });
  });
  await userEvent.key(XK_DOWN);
  assert.equal(node.scrollStateOf(list)?.y, 40, 'a line');
  await userEvent.key(XK_PAGE_DOWN);
  assert.equal(node.scrollStateOf(list)?.y, 40 + 87.5, 'seven eighths of it');
  await userEvent.key(XK_END);
  assert.equal(node.scrollStateOf(list)?.y, 300, 'its end');
  assert.equal(paneOf(node).scrollY, 0, 'and the pane stays');
  await userEvent.key(XK_SPACE);
  assert.equal(node.scrollStateOf(list)?.y, 300);
  assert.ok(paneOf(node).scrollY > 0, 'the pane takes the key it cannot');
  await userEvent.key(XK_HOME);
  assert.equal(node.scrollStateOf(list)?.y, 0, 'the list, from its end');
});

test('a scroll key eases a container to where it lands, frame by frame, and a key pressed on the way goes on from where that one is going', async (t) => {
  // browsers animate a key's scroll (WPT css-scroll-snap/input/keyboard): a
  // line in some 150ms, eased out, a scroll event at each frame
  const clock = holdClock(t, snapClock);
  const { el: node } = await renderScrolled(
    LIST.replace(
      '#s{height:100px;overflow-y:auto;',
      '#s{height:100px;overflow-y:auto;scroll-snap-type:y mandatory;',
    ).replace('.row{height:40px}', '.row{height:40px;scroll-snap-align:start}'),
    300,
  );
  const list = el(node, 's');
  const y = () => node.scrollStateOf(list)?.y ?? NaN;
  await act(async () => void node.scrollForKey('y', 'line', 1, list));
  assert.equal(y(), 0, 'not there at once');
  await clock.frame();
  const first = y();
  assert.ok(first > 0 && first < 40, `on its way: ${first}`);
  assert.ok(node.scrollGestureOwed(list), 'and its scrollend waits for it');
  // a second key on the way goes a line on from where the first is going,
  // as a held key's repeats add up (WPT's
  // scrollend-event-fires-for-repeat-key-ending-after-scroll-container-end)
  await act(async () => void node.scrollForKey('y', 'line', 1, list));
  await clock.finish();
  assert.equal(y(), 80, 'two lines, the next snap position after 40');
  assert.ok(!node.scrollGestureOwed(list), 'and is done');
  await act(async () => void node.scrollForKey('y', 'line', 1, list));
  assert.ok((await clock.finish()) > 3, 'over frames');
  assert.equal(y(), 120);
});

metric(
  "a scroll container draws core's thumb over what it scrolls, which a drag moves and a press on its track pages, and a page's rules hide",
  async () => {
    const { el: node, result } = await renderScrolled(LIST, 300);
    const list = el(node, 's');
    // 6px thick, 2px in from the right, as long as the scrollport is of the
    // content: 100 of 400 is 25px, over the first row's red
    await expectPixel(result.ctx, 395, 30, '#bf0000', { message: 'the thumb' });
    await expectPixel(result.ctx, 395, 52, '#ff0000', { message: 'its track' });
    const press = async (x: number, y: number, to?: [number, number]) => {
      const at = (px: number, py: number) => ({
        dx: px - node.abs.width / 2,
        dy: py - node.abs.height / 2,
      });
      const target = node as unknown as DrawnNode;
      await act(async () => fireEvent.mouseDown(target, at(x, y)));
      if (to) await act(async () => fireEvent.mouseMove(target, at(...to)));
      await act(async () => fireEvent.mouseUp(target, at(...(to ?? [x, y]))));
    };
    // dragged 25px down its 75px of travel: a third of 300
    await press(395, 30, [395, 55]);
    assert.equal(node.scrollStateOf(list)?.y, 100);
    await expectPixel(result.ctx, 395, 30, '#ff0000', {
      message: 'the thumb moved off the third row, red',
    });
    await expectPixel(result.ctx, 395, 50, '#0000bf', {
      message: 'and is a third of the way down',
    });
    // a press below the thumb pages down
    await press(395, 110);
    assert.equal(node.scrollStateOf(list)?.y, 200);
    // and the page may hide it, either way
    for (const rule of [
      '#s{scrollbar-width:none}',
      '#s::-webkit-scrollbar{display:none}',
    ]) {
      const { result: hid } = await renderScrolled(
        LIST.replace('</style>', `${rule}</style>`),
        300,
      );
      await expectPixel(hid.ctx, 395, 30, '#ff0000', { message: rule });
    }
  },
);

metric(
  "a scroll container's bars are over the positioned boxes it holds and under those painted after it",
  async () => {
    // at its place in the paint order, after the last of its stacking
    // context's layers it holds, as Chrome draws them: where the bars were
    // a pass of their own over the whole document, one showed through a
    // box laid over its container (WPT's CSS2 max-width-105)
    const { result } = await renderScrolled(
      '<style>body{margin:0}.s{overflow:auto;width:100px;height:100px}' +
        '.tall{height:400px}</style>' +
        '<div class="s" style="position:relative"><div class="tall"></div>' +
        '<div style="position:absolute;inset:0;background:#00ff00"></div>' +
        '</div><div class="s" style="margin-top:20px"><div class="tall">' +
        '</div></div><div style="position:absolute;left:0;top:120px;' +
        'width:100px;height:100px;background:#0000ff"></div>',
      300,
    );
    await expectPixel(result.ctx, 95, 10, '#00bf00', {
      message: 'the thumb over the box it holds',
    });
    await expectPixel(result.ctx, 95, 130, '#0000ff', {
      message: 'and under the box painted after it',
    });
  },
);

metric(
  "a scroll container's bars in a positioned box are over what it scrolls and under what that box's layers paint after it",
  async () => {
    // a positioned box of z-index auto paints what it holds, the container
    // among it, after its stacking context's flow, where the bars had
    // gone: what the container scrolls was painted over them (WPT's
    // anchor-scroll-chained-002, a scroller in a position: relative one)
    const { result } = await renderScrolled(
      '<style>body{margin:0}.s{overflow:auto;width:100px;height:100px}' +
        '.tall{height:400px;background:#ff0000}</style>' +
        '<div style="position:relative"><div class="s">' +
        '<div class="tall"></div></div>' +
        '<div style="position:absolute;left:0;top:0;width:100px;' +
        'height:8px;background:#0000ff"></div></div>',
      300,
    );
    await expectPixel(result.ctx, 95, 16, '#bf0000', {
      message: 'the thumb over what it scrolls',
    });
    await expectPixel(result.ctx, 95, 4, '#0000ff', {
      message: 'and under the box painted after it',
    });
  },
);

metric(
  'a scroll container that is a stacking context paints its bars in its group, faded with what it scrolls, and none at opacity 0',
  async () => {
    // under its opacity, as Chrome draws them: two scrollers at opacity 0
    // showed their thumbs (WPT's deferred-timeline-composited)
    const { result } = await renderScrolled(
      '<style>body{margin:0}.s{overflow:auto;width:100px;height:100px}' +
        '.tall{height:400px;background:#ff0000}</style>' +
        '<div class="s" style="opacity:0"><div class="tall"></div></div>' +
        '<div class="s" style="opacity:0.5;margin-top:20px">' +
        '<div class="tall"></div></div>',
      300,
    );
    await expectPixel(result.ctx, 95, 16, '#ffffff', {
      message: 'no thumb over the one faded to nothing',
    });
    // the thumb faded with the red under it: drawn after the group, at its
    // full shade over the faded red, it took the red to 191
    const [r, g, b] = await pixelAt(result.ctx, 95, 136);
    assert.ok(
      Math.abs(r - 223) <= 2 && g > 100 && g < 135 && Math.abs(g - b) <= 2,
      `faded with the group: ${[r, g, b]}`,
    );
  },
);

metric(
  "a page's rule hides a bar on the axis it names, and the other shows",
  async () => {
    const shown = async (rule: string) => {
      const { result } = await renderScrolled(
        LIST.replace('</style>', `${rule}</style>`),
        300,
      );
      return result.ctx;
    };
    await expectPixel(
      await shown('#s::-webkit-scrollbar{width:0}'),
      395,
      30,
      '#ff0000',
      { message: 'width: 0 is the vertical one' },
    );
    await expectPixel(
      await shown('#s::-webkit-scrollbar{height:0}'),
      395,
      30,
      '#bf0000',
      { message: 'and height: 0 is not' },
    );
  },
);

/** A list of `rows` rows 40px tall, its style `style`. */
const COUNTED = (style: string, rows: number) =>
  `<style>body{margin:0}#s{${style}}.row{height:40px}</style>` +
  `<div id="s">${'<div class="row"></div>'.repeat(rows)}</div>`;

/** What a layout at another width, and the paint after it, ask of a
 *  document's scroll containers: the boxes measured for how far each
 *  reaches, and the selectors a bar was asked about. */
async function barWork(t: TestContext, style: string, rows = 200) {
  let asked = 0;
  const hidden = Cascade.prototype.scrollbarHidden;
  Cascade.prototype.scrollbarHidden = function (el, computed) {
    asked += 1;
    return hidden.call(this, el, computed);
  };
  t.after(() => {
    Cascade.prototype.scrollbarHidden = hidden;
  });
  const doc = await renderScrolled(COUNTED(style, rows), 300);
  asked = 0;
  const walked = extentWalked();
  await doc.resize(300, 380);
  return { doc, asked, walked: extentWalked() - walked };
}

metric(
  'overflow: hidden draws no bar, so a paint neither measures what it holds nor asks what a rule hides, and a script still reads how far it reaches',
  async (t) => {
    const { doc, asked, walked } = await barWork(
      t,
      'height:100px;overflow:hidden',
    );
    assert.equal(walked, 0, 'what it holds was measured for no bar');
    assert.equal(asked, 0, 'and a selector asked about no bar');
    const before = extentWalked();
    assert.equal(doc.el.scrollStateOf(el(doc.el, 's'))?.height, 200 * 40);
    assert.ok(extentWalked() - before >= 200, 'measured for the one who asks');
  },
);

metric(
  'a scroll container with nothing to scroll is measured, as a bar needs, and asks no selector what it would hide',
  async (t) => {
    const { asked, walked } = await barWork(t, 'overflow:auto', 20);
    assert.ok(walked >= 20, `measured ${walked} boxes`);
    assert.equal(asked, 0);
  },
);

metric(
  'a scroll container that overflows is measured and asks what its rules hide, on either axis the wheel takes',
  async (t) => {
    for (const style of [
      'height:100px;overflow:auto',
      'height:100px;overflow-x:hidden;overflow-y:scroll',
    ]) {
      const { asked, walked } = await barWork(t, style);
      assert.ok(walked >= 200, `${style} measured ${walked} boxes`);
      assert.ok(asked > 0, style);
    }
  },
);

metric(
  'a repaint asks nothing of a scroll container it reaches only by what the container holds past its edge, which a bar is never drawn over',
  async () => {
    const { el: node } = await renderScrolled(
      COUNTED('height:100px;overflow:auto;margin-bottom:300px', 100),
      300,
    );
    let asked = 0;
    const scrollbarHidden = () => {
      asked += 1;
      return { x: false, y: false };
    };
    // its rows' ink reaches on down past its bottom edge, at 100px
    await fillsOf(node, [], {
      scrollbarHidden,
      damage: { x: 0, y: 200, width: 400, height: 20 },
    });
    assert.equal(asked, 0, 'below it');
    await fillsOf(node, [], {
      scrollbarHidden,
      damage: { x: 0, y: 40, width: 400, height: 20 },
    });
    assert.equal(asked, 1, 'and it, over it');
  },
);

metric(
  'a repaint finds a scroll container fixed to the viewport where the viewport has it, and not where it was laid out',
  async () => {
    const { el: node } = await renderScrolled(
      COUNTED(
        'position:fixed;top:0;left:0;width:100px;height:100px;overflow:auto',
        100,
      ).replace('</style>', 'body{height:2000px}</style>'),
      300,
    );
    let asked = 0;
    const scrollbarHidden = () => {
      asked += 1;
      return { x: false, y: false };
    };
    const viewport = { x: 0, y: 500, width: 400, height: 300 };
    await fillsOf(node, [], {
      scrollbarHidden,
      viewport,
      damage: { x: 0, y: 40, width: 400, height: 20 },
    });
    assert.equal(asked, 0, 'where it was laid out');
    await fillsOf(node, [], {
      scrollbarHidden,
      viewport,
      damage: { x: 0, y: 540, width: 400, height: 20 },
    });
    assert.equal(asked, 1, 'where it is drawn');
  },
);

metric(
  'a scroll container fixed to the viewport draws its thumb and its scroll where the viewport has it, on a page scrolled past the box around it',
  async () => {
    // the walks for the bars passed over a box whose ink the damage missed,
    // and a wrapper's takes the fixed box in where it was laid out, up with
    // the document: no thumb at any paint. Its own scroll claimed it there as
    // well, and nothing of it was painted again
    const { el: node, result } = await renderScrolled(
      '<style>body{margin:0;height:900px}#s{position:fixed;top:0;left:0;' +
        'width:100px;height:40px;overflow:auto}.a{height:20px;' +
        'background:#ff0000}.b{height:40px;background:#00ff00}' +
        '#mark{position:absolute;top:100px;left:200px;width:20px;' +
        'height:20px;background:#0000ff}</style>' +
        '<div><div id="s"><div class="a"></div><div class="b"></div></div>' +
        '</div><div id="mark"></div>',
      200,
    );
    const pane = paneOf(node) as unknown as {
      scrollTo(to: { y: number }): void;
    };
    await act(() => pane.scrollTo({ y: 100 }));
    await act();
    await expectPixel(result.ctx, 210, 10, '#0000ff', { message: 'scrolled' });
    // 27px of thumb in 40 of track, at its top: 40 of 60 shows
    await expectPixel(result.ctx, 95, 4, '#bf0000', { message: 'the thumb' });
    await expectPixel(result.ctx, 95, 35, '#00ff00', { message: 'its track' });
    node.scrollElementTo(el(node, 's'), { y: 20 });
    await act();
    await act();
    await expectPixel(result.ctx, 5, 5, '#00ff00', { message: 'scrolled it' });
    await expectPixel(result.ctx, 95, 4, '#00ff00', { message: 'thumb gone' });
    await expectPixel(result.ctx, 95, 35, '#00bf00', {
      message: 'thumb there',
    });
  },
);

test('a script focusing what is fixed to the viewport scrolls the pane for none of it, and for a fixed box anchored in the document as far as its anchor shows it', async () => {
  // WPT css-anchor-position/scroll-to-anchored-fixed-000 and -001: no
  // scroll moves a fixed box, so a link in one that hangs past the
  // viewport's edge is no reason to scroll; a fixed box anchored to
  // something the pane scrolls moves with it, and is scrolled to
  const page = (fixed: string) =>
    '<!doctype html><style>body{margin:0;height:100vh;width:100vw}' +
    '.anchor{position:absolute;top:100%;left:100%;width:100vw;' +
    'height:100vh;anchor-name:--foo}' +
    `.fixed{position:fixed;position-anchor:--foo;${fixed};padding:1em 2em;` +
    'border:10px solid}</style><div class="anchor"></div>' +
    '<div class="fixed"><p><a href="" id="test">One two three</a></div>' +
    '<script>requestAnimationFrame(() => {' +
    ' document.getElementById("test").focus();' +
    ' setTimeout(() => console.log("done"), 200); });</script>';
  for (const [fixed, scrolled] of [
    ['left:calc(100% - 3em);top:calc(100% - 9em)', false],
    ['left:anchor(left);top:anchor(top)', true],
  ] as const) {
    const logs: string[] = [];
    const { el: node } = await renderScrolled(page(fixed), 300, 400, {
      baseUrl: 'https://example.test/page.html',
      scripts: { log: (_level: string, text: string) => void logs.push(text) },
    });
    for (let i = 0; i < 100 && !logs.includes('done'); i++) {
      await act(() => new Promise((r) => setTimeout(r, 10)));
    }
    await act();
    const pane = paneOf(node) as { scrollX?: number; scrollY: number };
    if (scrolled) {
      // the box, at its anchor 300 down and 400 across, in view: core's
      // own scroll to where its stop was went 38 each way
      assert.ok(pane.scrollY > 100 && (pane.scrollX ?? 0) > 100, fixed);
    } else {
      assert.deepEqual([pane.scrollX ?? 0, pane.scrollY], [0, 0], fixed);
    }
  }
});

test('a page that focuses a link and scrolls on stays where it scrolled to, once the link has its box, and preventScroll scrolls nothing', async () => {
  // core brings what it focuses into view, and a link's box takes the focus
  // a render after the page's focus() (WPT css-anchor-position/
  // scroll-to-anchored-fixed-004, whose two pages were taken back as the
  // timing had it)
  for (const [run, y] of [
    ['a.focus({ preventScroll: true })', 0],
    ['a.focus(); at = scrollY; scrollTo(0, 40)', 40],
  ] as const) {
    const logs: string[] = [];
    const { el: node } = await renderScrolled(
      '<!doctype html><style>body{margin:0}</style><a href="">first</a>' +
        '<div style="height:900px"></div><a href="" id="a">middle</a>' +
        '<div style="height:900px"></div><a href="">last</a>' +
        '<script>requestAnimationFrame(() => {' +
        ` var a = document.getElementById("a"), at = 1; ${run};` +
        ' setTimeout(() => console.log("done", at > 0), 200); });</script>',
      300,
      400,
      {
        baseUrl: 'https://example.test/page.html',
        scripts: {
          log: (_level: string, text: string) => void logs.push(text),
        },
      },
    );
    for (let i = 0; i < 100 && !logs.length; i++) {
      await act(() => new Promise((r) => setTimeout(r, 10)));
    }
    await act();
    assert.deepEqual(logs, ['done true'], run);
    assert.equal(node.focusedElement?.attribs.id, 'a', run);
    assert.equal(paneOf(node).scrollY, y, run);
  }
});

test('a fixed box in a position-area that spans an axis whole follows its anchor along it only where it is centred on it', async () => {
  // CSS Anchor Positioning 1, 3.3: of an axis it spans whole, no edge of
  // its area is the anchor's (WPT css-anchor-position/
  // scroll-to-anchored-fixed-004 and -006)
  for (const [area, moves] of [
    ['center span-all;align-self:start', true],
    ['span-all center;align-self:start', false],
    ['span-all center;top:10px', false],
    ['span-all center', true],
  ] as const) {
    const { el: node } = await renderScrolled(
      '<!doctype html><style>body{margin:0}#k{margin:150px 0 1000px 50px;' +
        'width:60px;height:20px;anchor-name:--k}#f{position:fixed;' +
        `position-anchor:--k;width:10px;height:10px;position-area:${area}}` +
        '</style><div id="k"></div><div id="f"></div>',
      300,
    );
    // where it is on screen
    const top = () =>
      node.elementRect(el(node, 'f'))!.y - node.viewportScroll().y;
    const was = top();
    node.scrollViewport(0, 60);
    await act();
    assert.equal(top(), was - (moves ? 60 : 0), area);
  }
});

test("what overflows a box of layout containment is no one's to scroll", async () => {
  // it is ink (CSS Containment 2, 3.3); every size is Chromium's
  const box = (id: string, style: string, inner = '<i></i>') =>
    `<div id="${id}" class="s"><div class="k" style="${style}">${inner}</div></div>`;
  const { el: node } = await renderScrolled(
    '<style>body{margin:0}.s{overflow:auto;width:100px;height:100px}' +
      'i{display:block;width:200px;height:150px}.k{width:50px;height:50px}' +
      '</style>' +
      box('a', '') +
      box('b', 'contain:layout') +
      box('c', 'contain:layout;width:150px;height:120px') +
      box('d', 'contain:size') +
      box('e', 'contain:layout', '<i style="float:left"></i>') +
      box(
        'f',
        'contain:layout;position:relative',
        '<i style="position:absolute"></i>',
      ) +
      // and the document's own
      '<div class="k" style="contain:layout;position:relative">' +
      '<i style="height:900px"></i><i style="position:absolute;top:900px">' +
      '</i></div>',
    300,
  );
  const size = (id: string) => {
    const state = node.scrollStateOf(el(node, id))!;
    return [state.width, state.height];
  };
  assert.deepEqual(size('a'), [200, 150]);
  assert.deepEqual(size('b'), [100, 100]);
  assert.deepEqual(size('c'), [150, 120]);
  assert.deepEqual(size('d'), [200, 150]);
  assert.deepEqual(size('e'), [100, 100]);
  assert.deepEqual(size('f'), [100, 100]);
  assert.equal(
    (node as unknown as { abs: { height: number } }).abs.height,
    650,
  );
});

test('a fixed box in a fixed box anchored across a scroll follows its own anchor, and is not moved with the box it is in as well', async () => {
  // WPT css-anchor-position/anchor-scroll-fixedpos-nested-001 and -002: a
  // fixed box is the viewport's, so the scroll that moves the box it is in
  // leaves it where it is, and it is moved by its own anchor's alone. The
  // two anchors are 100 apart either way, and a scroll moves both alike
  const page = (scroller: boolean) =>
    '<!doctype html><style>body{margin:0;width:1000px;height:1000px} div{width:50px;height:50px}' +
    (scroller
      ? '#s{position:absolute;left:150px;top:150px;width:200px;height:200px;overflow:scroll}' +
        '#c{position:relative;width:400px;height:400px}'
      : '') +
    '#a1{position:absolute;left:150px;top:150px;anchor-name:--a1}' +
    '#a2{position:absolute;left:250px;top:250px;anchor-name:--a2}' +
    '#f1{position:fixed;position-anchor:--a1;position-area:bottom right}' +
    '#f2{position:fixed;position-anchor:--a2;position-area:bottom right}</style>' +
    (scroller
      ? '<div id="s"><div id="c"><div id="a1"></div><div id="a2"></div></div></div>'
      : '<div id="a1"></div><div id="a2"></div>') +
    '<div id="f1"><div><div id="f2"></div></div></div><script>' +
    (scroller
      ? 'var s = document.getElementById("s"); s.scrollLeft = 25; s.scrollTop = 50;'
      : 'document.documentElement.scrollLeft = 100; document.documentElement.scrollTop = 100;') +
    'requestAnimationFrame(() => requestAnimationFrame(() => console.log("done")));</script>';
  for (const scroller of [false, true]) {
    const logs: string[] = [];
    const { el } = await renderScrolled(page(scroller), 600, 800, {
      baseUrl: 'https://example.test/page.html',
      scripts: { log: (_level: string, text: string) => void logs.push(text) },
    });
    for (let i = 0; i < 100 && !logs.includes('done'); i++) {
      await act(() => new Promise((r) => setTimeout(r, 10)));
    }
    await act();
    const at = (id: string) => el.elementRect(findById(el.document, id)!)!;
    const [f, g] = [at('f1'), at('f2')];
    assert.deepStrictEqual(
      [g.x - f.x, g.y - f.y],
      [100, 100],
      scroller ? 'a container' : 'the pane',
    );
    cleanup();
  }
});

test("a grid's tracks are in what it scrolls, with its end padding past them, whatever is in them", async () => {
  // CSS Overflow 3, 2.2: the areas its content is aligned in. Every size is
  // Chromium's, from a grid with nothing in it on
  const grid = (id: string, style: string, item = '') =>
    `<div id="${id}" style="${style}">${item}</div>`;
  const item = '<i></i>';
  const { el: node } = await renderScrolled(
    '<style>body{margin:0}div{display:grid;overflow:auto;width:100px;' +
      'height:100px}i{width:20px;height:20px}</style>' +
      grid('a', 'grid:150px/150px') +
      grid('b', 'grid:150px/150px', item) +
      grid('c', 'grid:150px/150px;direction:rtl') +
      grid(
        'd',
        'grid:100px/100px;box-sizing:border-box;padding:0 50px 50px 0',
      ) +
      // past the end alone, where they are centred or ended
      grid('e', 'grid:150px/150px;place-content:center', item) +
      grid('f', 'grid:150px/150px;place-content:end', item) +
      // in a frame of a writing mode, and the tracks put back across
      grid('g', 'grid:150px/120px;writing-mode:vertical-rl') +
      grid('h', 'grid:150px/120px;writing-mode:vertical-lr;padding:5px') +
      // and not what one that does not scroll lets show
      '<div id="i" style="display:block"><div style="overflow:visible;' +
      'grid:150px/150px;width:50px;height:50px"></div></div>',
    600,
  );
  const size = (id: string) => {
    const state = node.scrollStateOf(el(node, id))!;
    return [state.width, state.height];
  };
  assert.deepEqual(size('a'), [150, 150]);
  assert.deepEqual(size('b'), [150, 150]);
  assert.deepEqual(size('c'), [150, 150]);
  assert.deepEqual(size('d'), [150, 150]);
  assert.deepEqual(size('e'), [125, 125]);
  assert.deepEqual(size('f'), [100, 100]);
  assert.deepEqual(size('g'), [150, 120]);
  assert.deepEqual(size('h'), [160, 130]);
  assert.deepEqual(size('i'), [100, 100]);
  // and they are where they were once it has been scrolled
  node.scrollElementTo(el(node, 'b'), { x: 30, y: 20 });
  assert.deepEqual(size('b'), [150, 150]);
});

metric(
  'a local background scrolls with what the container holds, and is cut to its padding box',
  async () => {
    const doc =
      '<style>body{margin:0}' +
      '#s{height:100px;overflow:hidden;border:10px solid transparent;' +
      'background:linear-gradient(#ff0000 0 60px,#0000ff 60px) local border-box}' +
      '#t{height:100px;overflow:hidden;margin-top:10px;' +
      'background:linear-gradient(#ff0000 0 60px,#0000ff 60px)}' +
      '.in{height:300px}</style>' +
      '<div id="s"><div class="in"></div></div>' +
      '<div id="t"><div class="in"></div></div>';
    const { el: node, result } = await renderScrolled(doc, 400);
    await expectPixel(result.ctx, 50, 25, '#ff0000', {
      message: 'the top of the local background at first',
    });
    node.scrollElementTo(el(node, 's'), { y: 50 });
    node.scrollElementTo(el(node, 't'), { y: 50 });
    await act();
    await expectPixel(result.ctx, 50, 25, '#0000ff', {
      message: 'the local background moved up with the content',
    });
    await expectPixel(result.ctx, 50, 5, '#ffffff', {
      message: 'and nothing of it under the border',
    });
    await expectPixel(result.ctx, 50, 135, '#ff0000', {
      message: 'a scroll background stays where the box is',
    });
  },
);

test("a relatively offset item adds no padding past where its offset moved it, either way from a scroll container's origin", async () => {
  // the padding is past where the flow has an item, and where an offset
  // moves it, it is overflow as any box is, its border box, with no padding
  // past it on either side (CSS Overflow 3, 2.2; WPT's flexbox
  // overflow-area-003): an item 60px square in 60px, moved 10px out, ends
  // at the padding box's edge, and a reversed box scrolls from its end
  const box = (id: string, direction: string, offset: string) =>
    `<div id="${id}" style="display:flex;flex-direction:${direction};overflow:auto;` +
    'padding:10px;width:60px;height:60px;position:relative">' +
    `<div style="position:relative;flex-shrink:0;width:60px;height:60px;${offset}"></div></div>`;
  const { el: node } = await renderScrolled(
    '<style>body{margin:0}</style>' +
      box('row', 'row', 'bottom:-10px;right:-10px') +
      box('column', 'column', 'bottom:-10px;right:-10px') +
      box('reversed', 'row-reverse', 'top:-10px;left:-10px') +
      box('up', 'column-reverse', 'top:-10px;left:-10px'),
    300,
  );
  for (const id of ['row', 'column', 'reversed', 'up']) {
    const state = node.scrollStateOf(el(node, id))!;
    assert.deepEqual([state.width, state.height], [80, 80], id);
  }
});

test('what is positioned against the scroll container inside a box that clips reaches the container past that box, which does not clip it', async () => {
  // an overflow clip is of what has the box in its containing block chain:
  // an absolute box in a block `height: 0; overflow: hidden` is the
  // scroll container's, and reaches it whole (WPT's
  // position-absolute-under-non-containing-stacking-context)
  const box = (id: string, clip: string) =>
    `<div id="${id}" style="width:200px;height:200px;overflow:auto;position:relative">` +
    `<div style="height:0;${clip};margin:250px">` +
    '<div style="width:100px;height:100px;position:absolute"></div>' +
    '</div></div>';
  const { el: node } = await renderScrolled(
    '<style>body{margin:0}</style>' +
      box('hidden', 'overflow:hidden') +
      box('clip', 'overflow:clip') +
      box('own', 'overflow:hidden;position:relative'),
    300,
  );
  // Chromium's, Firefox's and WebKit's: the box that clips has no area,
  // and its margin box counts all the same; one that does not make a
  // formatting context of its own has its margins collapse through it
  const sizes: Record<string, [number, number]> = {
    hidden: [500, 500],
    clip: [500, 350],
    // and one positioned against the box that clips is its own, which
    // reaches no further than its margin box
    own: [500, 500],
  };
  for (const [id, size] of Object.entries(sizes)) {
    const state = node.scrollStateOf(el(node, id))!;
    assert.deepEqual([state.width, state.height], size, id);
  }
});

test("a scroll container's own child with no area counts by its margin box, as one with an area does", async () => {
  // Chromium's and Firefox's (Blink's BoxFragmentBuilder::AddChild: "Even
  // an empty (0x0) fragment contributes to the inflow-bounds"), each case,
  // and WebKit's but for the float, which it leaves out (100x300)
  const cases: [string, number, number][] = [
    ['<div style="width:0;height:0;margin:150px 0 0 150px"></div>', 150, 150],
    // and two with no area have their margins collapse together
    [
      '<div style="width:0;height:0;margin-left:150px;margin-bottom:-50px">' +
        '</div><div style="width:0;height:0;margin-top:220px"></div>',
      150,
      170,
    ],
    [
      '<span style="display:inline-block;width:0;height:0;' +
        'margin-left:250px"></span>',
      250,
      100,
    ],
    [
      '<div style="float:left;width:0;height:0;margin:0 0 300px 300px">' +
        '</div>',
      300,
      300,
    ],
  ];
  const page =
    '<style>body{margin:0}.t{width:100px;height:100px;overflow:scroll}' +
    '</style>' +
    cases
      .map(([held], i) => `<div class="t" id="t${i}">${held}</div>`)
      .join('');
  const { el: node } = await renderScrolled(page, 500);
  cases.forEach(([, width, height], i) => {
    const state = node.scrollStateOf(el(node, `t${i}`))!;
    assert.deepEqual([state.width, state.height], [width, height], `${i}`);
  });
});

test('an anonymous block with no area reaches nowhere, and a box of an element 0px wide reaches as far as it is tall', async () => {
  // Chromium's scrollHeight: a relatively positioned block in an inline box
  // reaches as far as the same block beside the image does, 404, though
  // the fix-up leaves a 10×0 anonymous block after it where the flow had
  // the block before its offset, which Blink makes no box for (css-
  // overflow/scrollable-overflow-relative-positioned-block-in-inline); and
  // a box 0px wide and 2000px tall in an `overflow: visible` box reaches
  // 2000px down (cssom-view/scrollWidthHeight-contain-layout)
  const { el: node } = await renderScrolled(
    '<style>body{margin:0}.c{width:10px;height:10px}' +
      '.s{width:10px;height:500px;position:relative;bottom:300px}</style>' +
      '<div class="c" id="nested"><img style="width:10px;height:200px">' +
      '<span><div class="s"></div></span></div>' +
      '<div class="c" id="sibling"><img style="width:10px;height:200px">' +
      '<div class="s"></div></div>' +
      '<div id="thin" style="width:0;height:0"><div style="height:2000px">' +
      '</div></div>',
    300,
  );
  const inner = node as unknown as {
    clientBoxOf(e: unknown): { scrollHeight: number } | null;
  };
  const nested = inner.clientBoxOf(el(node, 'nested'))!.scrollHeight;
  const sibling = inner.clientBoxOf(el(node, 'sibling'))!.scrollHeight;
  assert.equal(nested, sibling);
  assert.ok(nested < 410, `${nested}`);
  assert.equal(inner.clientBoxOf(el(node, 'thin'))!.scrollHeight, 2000);
});

test('a scroll across held where the pane was short is handed over once the box marking how far the document reaches has mounted', async () => {
  // WPT css-view-transitions/massive-element-left-of-viewport-partially-
  // onscreen-ref, on a busy thread: the paint that hands the pane a scroll
  // held for it came before the box widening the pane had mounted, found
  // the pane short and gave up, and nothing painted the element again. The
  // box mounting asks for that paint (`reachMarked`)
  const { el: node } = await renderScrolled(
    '<style>body{margin:0}#w{width:3000px;height:10px;background:#00f}</style>' +
      '<div id="w"></div>',
    300,
  );
  await act();
  const inner = node as unknown as {
    _pane(): { scrollX: number; scale: number };
    _heldScrollX: number | null;
    _heldFrom: number;
  };
  const pane = inner._pane();
  assert.equal(pane.scrollX, 0);
  // what the race left: a scroll held, its one release given up
  inner._heldScrollX = 2400 / (pane.scale || 1);
  inner._heldFrom = pane.scrollX;
  await act();
  await act();
  assert.equal(pane.scrollX, 0, 'held, with nothing to paint the element');
  await act(() => node.reachMarked());
  await act();
  assert.equal(pane.scrollX, 2400, 'taken at the paint the box asked for');
});

test("the viewport's bar is drawn again where the pane is, once a page lets go of a scroll held for it", async () => {
  // drawn where the held scroll was about to be, and left there: the pane
  // never moved, so nothing was repainted (WPT css-anchor-position/
  // scroll-to-anchored-fixed-004-ref on a slow machine)
  const { el: node } = await renderScrolled(
    '<style>body{margin:0}#w{width:800px;height:600px}</style>' +
      '<div id="w"></div>',
    300,
    400,
    { scrollbars: 'classic' },
  );
  await act();
  const inner = node as unknown as {
    _heldScrollX: number | null;
    _heldFrom: number;
    _viewportBars(): { axis: string; thumbStart: number }[];
    invalidate(...args: unknown[]): void;
  };
  const thumb = () =>
    inner._viewportBars().find((bar) => bar.axis === 'x')!.thumbStart;
  inner._heldScrollX = 300;
  inner._heldFrom = 0;
  assert.ok(thumb() > 0, 'where the scroll is about to be');
  let claims = 0;
  const claim = inner.invalidate;
  inner.invalidate = function (...args) {
    claims++;
    claim.apply(this, args);
  };
  node.oweScrollReach(0);
  assert.equal(thumb(), 0);
  assert.equal(claims, 1, 'and drawn there');
});

test('a scroll container whose contents are skipped keeps its place for when they are back, and tells no scroll', async () => {
  // WPT's css-contain/content-visibility/content-visibility-081
  const told: string[] = [];
  const { el: node } = await renderScrolled(LIST, 300, 400, {
    onElementScroll: (element: El) => void told.push(element.attribs.id),
  });
  const list = el(node, 's');
  node.scrollElementTo(list, { y: 200 });
  told.length = 0;
  list.attribs.style = 'content-visibility:hidden';
  node.touchDocument(null);
  await act();
  assert.deepEqual(told, []);
  delete list.attribs.style;
  node.touchDocument(null);
  await act();
  assert.equal(node.scrollStateOf(list)?.y, 200);
});

test('a layout that leaves a scroll container less to scroll keeps it where that put it, and tells a scroll', async () => {
  // Chromium and Firefox clamp the scroll as the layout ends, and tell it
  // (dom/events/scrolling/scrollend-event-fired-after-layout-clamping)
  const told: string[] = [];
  // with no anchor to keep where it is, which would scroll it as well
  const { el: node } = await renderScrolled(
    LIST.replace('#s{', '#s{overflow-anchor:none;'),
    300,
    400,
    { onElementScroll: (element: El) => void told.push(element.attribs.id) },
  );
  const list = el(node, 's');
  node.scrollElementTo(list, { y: 200 });
  assert.equal(node.scrollStateOf(list)?.y, 200);
  told.length = 0;
  const rows = [...list.children] as El[];
  const heights = (px: number) => {
    for (const row of rows) row.attribs.style = `height:${px}px`;
    node.touchDocument(null);
  };
  heights(15);
  assert.equal(node.scrollStateOf(list)?.y, 50, 'as far as it goes');
  await act();
  assert.deepEqual(told, ['s']);
  heights(40);
  assert.equal(node.scrollStateOf(list)?.y, 50, 'and stays there');
  await act();
  assert.deepEqual(told, ['s'], 'nothing more to tell');
});

test('a scroll container snaps again where its anchor would take it back, and anchors where it has no area', async () => {
  // css-scroll-snap/snap-after-relayout/resnap-equidistant-snap-positions
  // and instant-resnap-to-target
  const { el: node } = await renderScrolled(
    '<style>body{margin:0}.s{height:100px;overflow:auto;position:relative}' +
      '.b{height:100px}.t{scroll-snap-align:start}' +
      '#n{scroll-snap-type:y mandatory}</style>' +
      '<div id="s" class="s"><div class="b t"></div><div class="b t"></div>' +
      '<div class="b t"></div></div>' +
      '<div id="n" class="s"><div id="grow" class="b"></div>' +
      '<div class="b"></div><div class="b"></div></div>',
    400,
  );
  const list = el(node, 's');
  assert.equal(node.scrollElementTo(list, { y: 50 })?.y, 50);
  const set = async (
    at: ReturnType<typeof el>,
    style: string,
  ): Promise<void> => {
    at.attribs.style = style;
    node.touchDocument([
      {
        type: 'attributes',
        target: at,
        attributeName: 'style',
        oldValue: null,
      },
    ]);
    await act();
  };
  await set(list, 'scroll-snap-type:y mandatory');
  assert.equal(node.scrollStateOf(list)?.y, 0, 'the earlier of two as near');
  const none = el(node, 'n');
  assert.equal(node.scrollElementTo(none, { y: 120 })?.y, 120);
  await set(el(node, 'grow'), 'height:130px');
  assert.equal(node.scrollStateOf(none)?.y, 150, 'no area: what it showed');
});
