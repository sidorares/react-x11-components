// <Html> — the pointer: what is under it, the cursor, and a hover restyled in
// place.
import { afterEach, test } from 'node:test';
import assert from 'node:assert';
import React from 'react';
import {
  act,
  cleanup,
  expectPixel,
  fireEvent,
  isNear,
  pixelAt,
  renderX11,
  screen,
  waitFor,
} from 'react-x11/test';
import type { DrawnNode } from 'react-x11';
import { Html } from '../../src/index.js';
import {
  appendChild,
  createHtmlElement,
  createText,
  HtmlViewNode,
  removeNode,
} from '../../src/html/index.js';
import type { Element as DocElement } from '../../src/html/index.js';
import { hoverClock } from '../../src/html/node.js';
import type { ComputedStyle } from '../../src/html/css/style.js';
import { holdClock } from '../held-clock.js';
import { mulberry32 } from '../mulberry32.js';
import {
  FONTS,
  boxOf,
  bytesApart,
  findById,
  h,
  metric,
  pointIn,
  rebuilt,
  render,
  render2x,
  snapshot,
  treeOf,
  view,
} from './harness.js';
import type { LaidBox } from './harness.js';

afterEach(cleanup);

metric('a click on a link reports its href; a drag does not', async (t) => {
  // Twice: in a document that selects, where a drag leaves a selection behind
  // as well as having travelled, and in one that selects nothing, where how
  // far the pointer went is all that tells the two apart.
  for (const selectable of [true, false]) {
    const clicks: string[] = [];
    const result = await renderX11(
      h(
        'box',
        { style: { width: 400, flexDirection: 'column' } },
        h(Html, {
          source: '<p><a href="https://example.test/x">a link here</a></p>',
          partial: false,
          selectable,
          onLink: (href: string) => clicks.push(href),
          'data-testname': 'doc',
        }),
      ),
      { width: 440, height: 200, fonts: FONTS! },
    );
    const node = screen.getByTestName('doc') as DrawnNode;
    const el = view(node);

    // The press lands on the element, which is what a real pointer hits and
    // what `useLinkClicks` reads `hrefAtPoint` from. The harness places a
    // pointer by offset from the node's centre.
    const target = el as unknown as DrawnNode;
    const at = (index: number) => {
      const caret = el.textCaretRect(index);
      assert.ok(caret, 'the link text is laid out');
      const x = caret.x + 1;
      const y = caret.y + caret.height / 2;
      assert.strictEqual(el.hrefAtPoint(x, y), 'https://example.test/x');
      return {
        dx: x - (target.abs.x + target.abs.width / 2),
        dy: y - (target.abs.y + target.abs.height / 2),
      };
    };

    const click = at(2);
    await act(async () => {
      fireEvent.mouseDown(target, click);
      fireEvent.mouseUp(target, click);
    });
    assert.deepStrictEqual(clicks, ['https://example.test/x']);

    // A press that travelled is a selection gesture, not a click — and two
    // things about the harness decide whether this one travels. `mouseUp`
    // takes no offset: it releases wherever the pointer is, so the pointer
    // is moved first. And a second press within core's double-click
    // distance of the first (4px, with no settings daemon on the harness's
    // server) is a double click for 400ms of the wall clock, which selects
    // a word on the press. Written as a press and a release at one spot,
    // that word was all that kept this gesture from being a click, until a
    // runner slow enough to spend 400ms between the two presses followed
    // the link. So it presses farther away, and moves.
    const drag = at(7);
    assert.ok(
      Math.abs(drag.dx - click.dx) > 4,
      `the second press is not a double click: ${drag.dx - click.dx}px away`,
    );
    await act(async () => {
      fireEvent.mouseDown(target, drag);
    });
    fireEvent.mouseMove(target, { dx: drag.dx + 60, dy: drag.dy });
    await act();
    if (selectable) {
      await waitFor(() =>
        assert.strictEqual(
          node.selectedText(),
          'here',
          'the drag selected what it crossed',
        ),
      );
    }
    await act(async () => {
      fireEvent.mouseUp(target);
    });
    if (!selectable) {
      assert.strictEqual(
        node.selectedText(),
        '',
        'nothing was selected: the travel alone tells it from a click',
      );
    }
    assert.strictEqual(clicks.length, 1, 'the drag did not follow the link');

    if (selectable) {
      // A press that did not travel is not a click either when it selected
      // something, which is the check the travel cannot stand in for: a
      // double click's second press takes the word under it, so its first
      // press follows the link and its second does not. Core counts the
      // presses by `Date.now()`, so the time is held for the pair.
      const now = Date.now();
      const held = t.mock.method(Date, 'now', () => now);
      await act(async () => {
        fireEvent.doubleClick(target, click);
      });
      held.mock.restore();
      assert.strictEqual(
        node.selectedText(),
        'link',
        'the second press took the word',
      );
      assert.strictEqual(
        clicks.length,
        2,
        'the first press followed the link and the second did not',
      );
    }
    await result.unmount();
  }
});

metric(
  'at a display scale of 2 the pointer hovers the element under it',
  async () => {
    const { result, node } = await render2x(
      '<style>body{margin:0}p{margin:0;height:40px}p:hover{background:#ff0000}</style>' +
        '<p id="a">one</p><p id="b">two</p>',
    );
    const el = view(node);
    const { abs } = el as unknown as DrawnNode;
    const a = boxOf(el, 'a');
    const b = boxOf(el, 'b');
    // Sampled inside each paragraph's box, past the end of its text.
    const sample = (box: LaidBox): [number, number] => [
      abs.x + box.x + box.width - 8,
      abs.y + box.y + box.height / 2,
    ];
    await act();
    assert.ok(
      !isNear(await pixelAt(result.ctx, ...sample(b)), '#ff0000'),
      'nothing is hovered before the pointer arrives',
    );

    // The pointer to the centre of #b: a device offset from the element's
    // device centre. Read as a device point, the logical one core hands the
    // element lands on #a.
    fireEvent.mouseMove(el as unknown as DrawnNode, {
      dx: b.x + b.width / 2 - abs.width / 2,
      dy: b.y + b.height / 2 - abs.height / 2,
    });
    await waitFor(() =>
      expectPixel(result.ctx, ...sample(b), '#ff0000', {
        message: '#b lights up under the pointer',
      }),
    );
    assert.ok(
      !isNear(await pixelAt(result.ctx, ...sample(a)), '#ff0000'),
      'and #a does not',
    );
  },
);

metric('a click on a link being edited follows nothing', async () => {
  // as in every engine, where a document's own `contenteditable` link was
  // followed (WPT's anchor-contenteditable-navigate, with scripts on)
  const clicks: string[] = [];
  const { node } = await render(
    '<p><a href="https://example.test/x">a link</a> ' +
      '<span contenteditable><a href="https://example.test/y">an edited link</a></span></p>',
    400,
    { onLink: (href: string) => clicks.push(href) },
  );
  const el = view(node);
  const target = el as unknown as DrawnNode;
  const press = async (index: number) => {
    const caret = el.textCaretRect(index);
    assert.ok(caret, 'the link text is laid out');
    const x = caret.x + 1;
    const y = caret.y + caret.height / 2;
    const at = {
      dx: x - (target.abs.x + target.abs.width / 2),
      dy: y - (target.abs.y + target.abs.height / 2),
    };
    await act(async () => {
      fireEvent.mouseDown(target, at);
      fireEvent.mouseUp(target, at);
    });
  };
  await press(2);
  assert.deepStrictEqual(clicks, ['https://example.test/x']);
  await press('a link an '.length + 2);
  assert.deepStrictEqual(clicks, ['https://example.test/x'], 'nothing more');
});

metric(
  'at a display scale of 2 a click on a link reports its href',
  async () => {
    const clicks: string[] = [];
    const { node } = await render2x(
      '<p><a href="https://example.test/x">a link here</a></p>',
      400,
      { onLink: (href: string) => clicks.push(href) },
    );
    const el = view(node);
    // Core's caret rect is device pixels — the selection seam's contract.
    const caret = el.textCaretRect(2);
    assert.ok(caret, 'the link text is laid out');
    const x = caret.x + 1;
    const y = caret.y + caret.height / 2;
    assert.strictEqual(
      el.hrefAtPoint(x / 2, y / 2),
      'https://example.test/x',
      'hrefAtPoint takes the logical point a mouse event carries',
    );

    const target = el as unknown as DrawnNode;
    const dx = x - (target.abs.x + target.abs.width / 2);
    const dy = y - (target.abs.y + target.abs.height / 2);
    await act(async () => {
      fireEvent.mouseDown(target, { dx, dy });
      fireEvent.mouseUp(target, { dx, dy });
    });
    assert.deepStrictEqual(clicks, ['https://example.test/x']);
  },
);

metric(
  'the pointer passes through a box that is hidden, or takes no pointer events',
  async () => {
    // A box that is not visible is no target for the pointer, and neither
    // is one with `pointer-events: none` (CSS UI 4, 5.2): what is under it
    // is. Both are inherited, and what is in such a box may set them back.
    // The hit test named every box that was laid out: a site's closed menu
    // lies over its page, hidden until it is opened, and GitHub's covered
    // its repository's tabs — the pointer over a tab was over the menu, and
    // the tab neither lit up nor took the press.
    const { node } = await render(
      '<style>body{margin:0} .u{height:40px}' +
        '.o{position:absolute;left:0;width:200px;height:40px}</style>' +
        '<div class="u" id="a">under a menu that is closed</div>' +
        '<div class="o" id="h" style="top:0;visibility:hidden">' +
        '<span id="hs">hidden</span></div>' +
        '<div class="u" id="b">under a layer that takes no events</div>' +
        '<div class="o" id="n" style="top:40px;pointer-events:none">' +
        '<span id="ns">none</span><div id="na" style="pointer-events:auto;' +
        'margin-left:150px;width:50px;height:20px"></div></div>' +
        '<div class="u" id="c">under one with something to see in it</div>' +
        '<div class="o" id="v" style="top:80px;visibility:hidden">' +
        '<div id="vv" style="visibility:visible;width:50px;height:40px">' +
        '</div></div>' +
        '<div class="u" id="d">under a transparent one</div>' +
        '<div class="o" id="op" style="top:120px;opacity:0"></div>',
    );
    const el = view(node);
    const { abs } = el as unknown as DrawnNode;
    const at = (x: number, y: number) =>
      el.elementAtPoint(abs.x + x, abs.y + y)?.attribs.id;
    assert.strictEqual(at(100, 20), 'a', 'through a hidden box');
    assert.strictEqual(at(10, 12), 'a', 'and its text');
    assert.strictEqual(at(100, 60), 'b', 'through one with no events');
    assert.strictEqual(at(10, 52), 'b', 'and its text');
    assert.strictEqual(at(170, 70), 'na', 'a box in it that takes them');
    assert.strictEqual(at(100, 100), 'c');
    assert.strictEqual(at(20, 100), 'vv', 'a visible box in a hidden one');
    assert.strictEqual(at(100, 140), 'op', 'a transparent box is a target');
  },
);

metric(
  "an inline box is under the pointer over all of its fragment, its padding too, and not over its line's leading",
  async () => {
    // CSS 2.1 10.6.1 (WPT's css/cssom-view/elementFromPoint-mixed-font-sizes):
    // an inline box was found by its text alone, and by that over all of the
    // line. A link's padding above and below pressed what was behind it, and
    // over small text in a taller box the small one was found.
    const { node } = await render(
      '<style>body{margin:0;font-size:16px} p{margin:0}</style>' +
        '<p id="p" style="padding:20px 0">a <a id="a" style="padding:12px 30px">' +
        'link</a> b</p>' +
        '<p id="q" style="line-height:80px">c <a id="b">link</a> d</p>' +
        '<p id="r" style="font-size:40px"><span id="big">XX <b id="small" ' +
        'style="font-size:10px">small</b> YY</span></p>' +
        '<p id="s">e <i id="up" style="position:relative;top:-10px;' +
        'padding:4px 0">moved</i></p>',
    );
    const el = view(node);
    const { abs } = el as unknown as DrawnNode;
    const at = (id: string, x: number, y: number) => {
      const r = el.elementRect(findById(el.document, id)!)!;
      return el.elementAtPoint(
        abs.x + r.x + x * r.width,
        abs.y + r.y + y * r.height,
      )?.attribs.id;
    };
    assert.strictEqual(at('a', 0.5, 0.5), 'a');
    assert.strictEqual(at('a', 0.5, 0.05), 'a', 'the padding over its text');
    assert.strictEqual(at('a', 0.5, 0.95), 'a', 'and under it');
    assert.strictEqual(at('a', 0.02, 0.05), 'a', 'and at its corner');
    assert.strictEqual(at('a', 0.5, -0.1), 'p', 'and no further');
    assert.strictEqual(at('b', 0.5, 0.5), 'b');
    assert.strictEqual(at('b', 0.5, -0.5), 'q', "its line's leading");
    assert.strictEqual(at('small', 0.5, 0.5), 'small');
    assert.strictEqual(at('small', 0.5, -0.5), 'big', 'a taller one around it');
    assert.strictEqual(at('up', 0.5, 0.05), 'up', 'where an offset moved it');
  },
);

metric(
  'the pointer is over the text drawn over an inline-block, in the order the lines paint them',
  async () => {
    // What is under a point is what was painted there last, and a line
    // paints its atomics in their turn among its text, as it paints one
    // line before the next (CSS 2.1 Appendix E, 7.2.1) — as browsers find
    // them with elementFromPoint. Keyed in the lines' layer with nothing to
    // order them by, an inline-block, a layer longer than a word's, took
    // the pointer from every word after it in the document: of its line, of
    // the next, and of a block a negative margin drew up over it.
    const { node } = await render(
      '<style>body{margin:0;font:20px/20px monospace}section{height:60px}' +
        '.a{display:inline-block;vertical-align:top;width:100px;' +
        'height:20px}</style>' +
        // a block after it
        '<section><div class="a" id="a1" style="width:400px;height:40px">' +
        '</div><div style="margin-top:-20px"><span id="t1">text</span>' +
        '</div></section>' +
        // a word after it on its line, over its own text
        '<section><span class="a" id="a2" style="margin-right:-100px">' +
        '<span id="i2">xxxx</span></span><span id="t2">text</span>' +
        '</section>' +
        // the next line, which it hangs into
        '<section><span class="a" id="a3" style="height:40px;' +
        'margin-bottom:-20px"></span><br><span id="t3">text</span></section>' +
        // and a word before it, which it is over
        '<section><span id="t4">text</span><span class="a" id="a4" ' +
        'style="margin-left:-40px"></span></section>',
    );
    const el = view(node);
    const { abs } = el as unknown as DrawnNode;
    const at = (x: number, y: number) =>
      el.elementAtPoint(abs.x + x, abs.y + y)?.attribs.id;
    assert.strictEqual(at(10, 30), 't1', 'a block after it');
    assert.strictEqual(at(10, 70), 't2', 'a word after it');
    assert.strictEqual(at(10, 150), 't3', 'the next line');
    assert.strictEqual(at(20, 190), 'a4', 'a word before it');
    assert.strictEqual(at(80, 70), 'a2', 'and itself, past the word');
  },
);

metric(
  'a flex item is under the pointer in the order the lines paint it',
  async () => {
    // A flex box in the flow paints its items whole among the lines (CSS
    // Flexbox 5.4), in the document's order with their text and over every
    // block's background. Keyed with the blocks, an item went under the
    // background of a block after it that a negative margin drew up over
    // it, and under the text of a block before it it was drawn over; one
    // that clips its overflow is painted so all the same.
    const { node } = await render(
      '<style>body{margin:0;font:20px/20px monospace}section{height:60px}' +
        '.f{display:flex}.f>div{width:100px;height:40px}' +
        '.m{margin-top:-20px}</style>' +
        // the background of a block after it
        '<section><div class="f"><div id="a1"></div></div>' +
        '<div class="m" id="b1" style="height:40px;background:#0000ff">' +
        '</div></section>' +
        // in a flex box that clips
        '<section><div class="f" style="overflow:hidden;height:40px">' +
        '<div id="a2" style="width:200px"></div></div>' +
        '<div class="m" id="b2" style="height:40px"></div></section>' +
        // the text of a block after it, which is over it
        '<section><div class="f"><div id="a3"></div></div>' +
        '<div class="m"><span id="t3">text</span></div></section>' +
        // and the text of a block before it, which it is over
        '<section><div><span id="t4">text</span></div>' +
        '<div class="f m"><div id="a4"></div></div></section>',
    );
    const el = view(node);
    const { abs } = el as unknown as DrawnNode;
    const at = (x: number, y: number) =>
      el.elementAtPoint(abs.x + x, abs.y + y)?.attribs.id;
    assert.strictEqual(at(50, 30), 'a1', 'over a block’s background');
    assert.strictEqual(at(50, 90), 'a2', 'clipped or not');
    assert.strictEqual(at(10, 150), 't3', 'under the text after it');
    assert.strictEqual(at(10, 190), 'a4', 'over the text before it');
  },
);

const HOVER_PAGE =
  '<style>body{margin:0} a{color:#0000ee;text-decoration:none}' +
  ' a:hover{color:#ff0000;text-decoration:underline}' +
  ' .b{display:inline-block;padding:2px;border:2px solid #888888}' +
  ' .b:hover{background:#ffff00;border-color:#00aa00}' +
  ' li:hover{color:#008800}</style>' +
  '<p id="p">Some text with <a id="a" href="#x">a <span id="s">link</span>' +
  ' in it</a> and more text after it, long enough to wrap onto a second' +
  ' line in a paragraph this narrow.</p>' +
  '<p id="q">Another paragraph, with no link.</p>' +
  '<p><span class="b" id="b">button</span></p>' +
  '<ul><li id="li">an item</li></ul>';

metric(
  'a hovered link is restyled where it is, to the pixels a rebuild draws',
  async () => {
    const { result, node } = await render(HOVER_PAGE, 300);
    const el = view(node);
    const quiet = await snapshot(result, el);
    const tree = treeOf(el);

    el.setHover(...pointIn(el, 's'));
    const hovered = await snapshot(result, el);
    assert.strictEqual(treeOf(el), tree, 'the document was built again');
    assert.notDeepStrictEqual(hovered, quiet, 'the hover drew nothing');
    assert.deepStrictEqual(hovered, await rebuilt(result, el));

    // …and back off it, in place again
    const again = treeOf(el);
    el.setHover(...pointIn(el, 'q'));
    const left = await snapshot(result, el);
    assert.strictEqual(treeOf(el), again);
    assert.deepStrictEqual(left, quiet);
    assert.deepStrictEqual(left, await rebuilt(result, el));
  },
);

metric(
  'a hovered line through takes its thickness and its style in place',
  async () => {
    // a line through's thickness and style are ink, as an underline's are:
    // nothing moves for them, and the paragraph is not laid out again
    const { result, node } = await render(
      '<style>body{margin:0} del{text-decoration-color:#ff0000}' +
        ' del:hover{text-decoration-thickness:4px;' +
        'text-decoration-style:double}</style>' +
        '<p id="p">Some text with <del id="d">a few words</del> struck.</p>' +
        '<p id="q">Another paragraph.</p>',
      300,
    );
    const el = view(node);
    const quiet = await snapshot(result, el);
    const tree = treeOf(el);

    el.setHover(...pointIn(el, 'd'));
    const hovered = await snapshot(result, el);
    assert.strictEqual(treeOf(el), tree, 'the document was built again');
    assert.ok(bytesApart(hovered, quiet) > 0, 'the hover drew nothing');
    assert.strictEqual(
      bytesApart(hovered, await rebuilt(result, el)),
      0,
      'not the pixels a rebuild draws',
    );

    el.setHover(...pointIn(el, 'q'));
    const left = await snapshot(result, el);
    assert.strictEqual(bytesApart(left, quiet), 0, 'not as it was');
  },
);

metric(
  'a hovered box takes its background and border colour in place',
  async () => {
    const { result, node } = await render(HOVER_PAGE, 300);
    const el = view(node);
    const tree = treeOf(el);
    el.setHover(...pointIn(el, 'b'));
    const hovered = await snapshot(result, el);
    assert.strictEqual(treeOf(el), tree);
    assert.deepStrictEqual(hovered, await rebuilt(result, el));
  },
);

metric(
  'a hover that pauses an animation is restyled in place, and one that starts one takes the frame it ends on',
  async () => {
    // Zen Garden 219 pauses its marquees under the pointer: the lists of an
    // element's animations draw nothing, and what an animation leaves is in
    // the rest of its style. At rest, where the time is no part of it; the
    // same pause with the animations running is `animations.test.ts`'s
    const { node } = await render(
      '<style>body{margin:0} @keyframes in { to { opacity: .5 } }' +
        ' #m { animation: in 9s infinite linear }' +
        ' #m:hover { animation-play-state: paused }' +
        ' #f:hover { animation: in 1s forwards }</style>' +
        '<p id="m">marquee</p><p id="f">fade</p>',
      300,
      { animate: false },
    );
    const el = view(node);
    const style = (id: string) =>
      (boxOf(el, id) as unknown as { style: ComputedStyle }).style;
    const tree = treeOf(el);
    el.setHover(...pointIn(el, 'm'));
    await act();
    assert.strictEqual(treeOf(el), tree, 'the document was built again');
    assert.deepStrictEqual(style('m').animations.playStates, ['paused']);
    assert.strictEqual(style('m').opacity, 1);

    assert.strictEqual(style('f').opacity, 1);
    el.setHover(...pointIn(el, 'f'));
    await act();
    assert.strictEqual(style('f').opacity, 0.5);
  },
);

metric(
  'an inline box a hover gives a background paints it in place, and one it takes it from does not',
  async () => {
    // the text inside a link keeps the list of decorated boxes around it,
    // which a hover that gives the link its first background changes
    const { result, node } = await render(
      '<style>body{margin:0} a{color:#0000ee} a:hover{background:#ffff00}</style>' +
        '<p>Some text with <a href="#x">a <span id="s">link</span> in it that' +
        ' runs on long enough to wrap onto the next line</a> and more.</p>' +
        '<p id="q">Another paragraph.</p>',
      200,
    );
    const el = view(node);
    const quiet = await snapshot(result, el);
    const tree = treeOf(el);

    el.setHover(...pointIn(el, 's'));
    const hovered = await snapshot(result, el);
    assert.strictEqual(treeOf(el), tree, 'the document was built again');
    assert.notDeepStrictEqual(hovered, quiet, 'the hover drew nothing');
    assert.deepStrictEqual(hovered, await rebuilt(result, el));

    // …and off it, from the document built with the background
    const again = treeOf(el);
    el.setHover(...pointIn(el, 'q'));
    const left = await snapshot(result, el);
    assert.strictEqual(treeOf(el), again, 'the document was built again');
    assert.deepStrictEqual(left, quiet);
    assert.deepStrictEqual(left, await rebuilt(result, el));
  },
);

metric(
  'a move that touches no rule restyles nothing, and one that changes more than ink builds the document again',
  async () => {
    const { result, node } = await render(
      HOVER_PAGE.replace('</style>', ' #q:hover{font-weight:bold}</style>'),
      300,
    );
    const el = view(node);
    const tree = treeOf(el);
    // from nothing to the plain paragraph: no compound testing the pointer
    // matches a `<p>` but `#q`'s
    el.setHover(...pointIn(el, 'p'));
    await snapshot(result, el);
    assert.strictEqual(treeOf(el), tree, 'a move over nothing hovered');
    // bold text is another shape
    el.setHover(...pointIn(el, 'q'));
    const bold = await snapshot(result, el);
    assert.notStrictEqual(treeOf(el), tree, 'bold was restyled in place');
    assert.deepStrictEqual(bold, await rebuilt(result, el));
  },
);

metric(
  'a hover that builds the boxes builds those of the elements it reaches, and keeps the rest',
  async () => {
    // joshwcomeau.com's playground divider fades its `::after` in on
    // `:hover`, which no restyle in place takes: the press that puts
    // `pointer-events: none` on its panes moves the hover off it, and that
    // and the release each built every box of the article
    // in a `<div>`, as a page's body holds what it holds: a fragment's own
    // elements are the stand-in root's, which builds whole
    const { result, node } = await render(
      HOVER_PAGE.replace(
        '</style>',
        ' #q:hover{font-weight:bold} #q:hover::after{content:"!"}</style><div>',
      ) + '</div>',
      300,
    );
    const el = view(node);
    const before = {
      q: boxOf(el, 'q'),
      p: boxOf(el, 'p'),
      li: boxOf(el, 'li'),
    };
    el.setHover(...pointIn(el, 'q'));
    const bold = await snapshot(result, el);
    assert.ok(
      boxOf(el, 'q') !== before.q,
      'the hovered paragraph kept its box',
    );
    assert.ok(boxOf(el, 'p') === before.p, 'a paragraph above it was built');
    assert.ok(boxOf(el, 'li') === before.li, 'an item below it was built');
    assert.strictEqual(
      bytesApart(bold, await rebuilt(result, el)),
      0,
      'not as a rebuild draws it',
    );
    const kept = boxOf(el, 'p');
    el.setHover(...pointIn(el, 'li'));
    const left = await snapshot(result, el);
    assert.ok(boxOf(el, 'p') === kept, 'leaving it built the paragraph above');
    assert.strictEqual(
      bytesApart(left, await rebuilt(result, el)),
      0,
      'left, not as a rebuild draws it',
    );
  },
);

/** A card over which a hover casts a wide shadow, raises it over the box
 *  that overlaps it, and lifts it — the three things a card grid's hover
 *  does (Zen Garden's list of designs), none of which moves anything else. */
const CARD_PAGE =
  '<style>body{margin:0}' +
  ' .c{position:relative;z-index:1;width:120px;height:60px;margin:30px;' +
  'background:#ffffff;border:1px solid #888888;box-shadow:0 1px 2px #00000044}' +
  ' .c:hover{z-index:2;border-color:#ff0000;' +
  'box-shadow:0 0 24px 6px #0000ff;transform:translateY(-6px)}' +
  ' .o{position:relative;z-index:1;width:120px;height:40px;' +
  'margin:-60px 0 0 90px;background:#00aa00}' +
  ' .s{width:100px;height:20px;background:#cccccc}' +
  ' .s:hover{transform:translateY(-4px)}</style>' +
  '<div class="c" id="c"><span id="t">a card</span></div>' +
  '<div class="o" id="o"></div>' +
  '<div class="s" id="s"><span id="u">plain</span></div>' +
  '<p id="away">away from all of them</p>';

metric(
  'a hovered card takes its shadow, its z-index and its lift in place, to the pixels a rebuild draws',
  async () => {
    const { result, node } = await render(CARD_PAGE, 300);
    const el = view(node);
    const quiet = await snapshot(result, el);
    const tree = treeOf(el);

    const [, below] = pointIn(el, 't');
    el.setHover(...pointIn(el, 't'));
    const hovered = await snapshot(result, el);
    assert.ok(treeOf(el) === tree, 'the document was built again');
    assert.ok(bytesApart(hovered, quiet) > 0, 'the hover drew nothing');
    // the text went up with its card
    const [, lifted] = pointIn(el, 't');
    assert.ok(lifted < below, 'the text did not move with its card');
    const whole = await rebuilt(result, el);
    assert.strictEqual(
      bytesApart(hovered, whole),
      0,
      'not as a rebuild draws it',
    );

    // …and off it again, in place, to where it was
    const again = treeOf(el);
    el.setHover(...pointIn(el, 'away'));
    const left = await snapshot(result, el);
    assert.ok(treeOf(el) === again, 'built again to leave the card');
    assert.strictEqual(bytesApart(left, quiet), 0, 'not as it was');
  },
);

metric(
  'a link whose hover takes its shadow away is repainted where the shadow fell, in place',
  async () => {
    // joshwcomeau.com's links lose the shadow that underlines them under
    // the pointer. It falls past the link's line, which is no taller than
    // its text, and the repaint reaches it there; leaving puts it back.
    const { result, node } = await render(
      '<style>html{background:#ffffff}body{margin:0;font:20px/20px ' +
        'sans-serif}p{margin:0 0 20px}a{color:#000000;text-decoration:' +
        'none;box-shadow:0 6px 0 #ff0000}a:hover{box-shadow:none}</style>' +
        '<p>a <a id="a" href="#">link</a> here</p><p id="away">away</p>',
      300,
    );
    const el = view(node);
    const quiet = await snapshot(result, el);
    const tree = treeOf(el);
    el.setHover(...pointIn(el, 'a'));
    const hovered = await snapshot(result, el);
    assert.ok(treeOf(el) === tree, 'the document was built again');
    assert.ok(bytesApart(hovered, quiet) > 0, 'the hover drew nothing');
    assert.strictEqual(
      bytesApart(hovered, await rebuilt(result, el)),
      0,
      'not as a rebuild draws it',
    );
    const again = treeOf(el);
    el.setHover(...pointIn(el, 'away'));
    const left = await snapshot(result, el);
    assert.ok(treeOf(el) === again, 'built again to leave it');
    assert.strictEqual(bytesApart(left, quiet), 0, 'not as it was');
  },
);

metric(
  'a box in the flow a transform makes a stacking context and a containing block, holding nothing placed against it, is lifted in place, to the pixels a rebuild draws',
  async () => {
    // where it holds a box positioned against it, the boxes are built
    // (`containerMoves`, held in transitions.test.ts)
    const { result, node } = await render(CARD_PAGE, 300);
    const el = view(node);
    const tree = treeOf(el);
    const quiet = await snapshot(result, el);
    el.setHover(...pointIn(el, 'u'));
    const hovered = await snapshot(result, el);
    assert.ok(treeOf(el) === tree, 'built again');
    assert.ok(bytesApart(hovered, quiet) > 0, 'the hover drew nothing');
    const whole = await rebuilt(result, el);
    assert.strictEqual(
      bytesApart(hovered, whole),
      0,
      'not as a rebuild draws it',
    );
  },
);

metric(
  'a hover that turns a transformed box turns it in place, to the pixels a rebuild draws',
  async () => {
    // an accordion's chevron, a card that grows under the pointer: a
    // transform moves nothing but its box (CSS Transforms 1, 3), so a box
    // transformed before and after is turned where it is — and repainted
    // where it was drawn and where it is drawn now, which are not where it
    // was laid out
    const { result, node } = await render(
      '<style>html{background:#ffffff}body{margin:0}' +
        ' .k{margin:40px;width:60px;height:20px;background:#00aa00;' +
        'transform:rotate(10deg)}' +
        ' .k:hover{transform:rotate(90deg) scale(1.5)}</style>' +
        '<div class="k" id="k"></div><p id="away">away from it</p>',
      300,
    );
    const el = view(node);
    const quiet = await snapshot(result, el);
    const tree = treeOf(el);
    el.setHover(...pointIn(el, 'k'));
    const hovered = await snapshot(result, el);
    assert.ok(treeOf(el) === tree, 'the document was built again');
    assert.ok(bytesApart(hovered, quiet) > 0, 'the hover drew nothing');
    // on its side and half as large again: 30 by 90 about (70, 50)
    const k = el.elementRect(findById(el.document, 'k')!)!;
    assert.deepStrictEqual(
      [k.x, k.y, k.width, k.height].map(Math.round),
      [55, 5, 30, 90],
    );
    assert.strictEqual(
      bytesApart(hovered, await rebuilt(result, el)),
      0,
      'not as a rebuild draws it',
    );
    const again = treeOf(el);
    el.setHover(...pointIn(el, 'away'));
    const left = await snapshot(result, el);
    assert.ok(treeOf(el) === again, 'built again to leave it');
    assert.strictEqual(bytesApart(left, quiet), 0, 'not as it was');
  },
);

metric(
  'a link in a turned box is hovered where it is drawn, and repainted there',
  async () => {
    const { result, node } = await render(
      '<style>html{background:#ffffff}body{margin:0}' +
        ' a{color:#0000ee;text-decoration:none}' +
        ' a:hover{color:#ff0000;text-decoration:underline}' +
        ' .r{margin:60px 0 60px 40px;width:160px;transform:rotate(30deg)}' +
        '</style>' +
        '<div class="r">in a turned box, <a id="a" href="#x">a link</a></div>' +
        '<p id="away">away from it</p>',
      300,
    );
    const el = view(node);
    const quiet = await snapshot(result, el);
    const tree = treeOf(el);
    const a = findById(el.document, 'a');
    // the middle of where the link is drawn is the link's
    const [x, y] = pointIn(el, 'a');
    assert.strictEqual(el.elementAtPoint(x, y), a, 'under the pointer');
    assert.strictEqual(el.hrefAtPoint(x, y), '#x');
    el.setHover(x, y);
    const hovered = await snapshot(result, el);
    assert.ok(treeOf(el) === tree, 'the document was built again');
    assert.ok(bytesApart(hovered, quiet) > 0, 'the hover drew nothing');
    assert.strictEqual(
      bytesApart(hovered, await rebuilt(result, el)),
      0,
      'not as a rebuild draws it',
    );
    el.setHover(...pointIn(el, 'away'));
    assert.strictEqual(
      bytesApart(await snapshot(result, el), quiet),
      0,
      'not as it was',
    );
  },
);

metric(
  'a hover in place repaints what it restyled, not the document',
  async () => {
    const { node } = await render(HOVER_PAGE, 300);
    const el = view(node);
    await act();
    const damage: unknown[] = [];
    const invalidate = el.invalidate.bind(el);
    el.invalidate = ((
      layout?: boolean,
      rect?: unknown,
      reason?: Parameters<typeof el.invalidate>[2],
    ) => {
      damage.push(rect);
      return invalidate(layout, rect as never, reason);
    }) as typeof el.invalidate;
    el.setHover(...pointIn(el, 's'));
    assert.ok(damage.length > 0, 'something is repainted');
    assert.ok(!damage.includes(el), 'not the whole element');
    // the link's paragraph, where its text is drawn, and no further
    const p = el.elementRect(findById(el.document, 'p')!)!;
    const { abs } = el as unknown as DrawnNode;
    for (const r of damage as { y: number; height: number }[]) {
      assert.ok(
        r.y >= abs.y + p.y - 2,
        `a repaint above the paragraph, ${r.y}`,
      );
      assert.ok(
        r.y + r.height <= abs.y + p.y + p.height + 2,
        'a repaint below the paragraph',
      );
    }
  },
);

metric(
  'a list item, whose marker takes its colour, is built again',
  async () => {
    const { result, node } = await render(HOVER_PAGE, 300);
    const el = view(node);
    const tree = treeOf(el);
    el.setHover(...pointIn(el, 'li'));
    const hovered = await snapshot(result, el);
    assert.notStrictEqual(treeOf(el), tree);
    assert.deepStrictEqual(hovered, await rebuilt(result, el));
  },
);

metric(
  'the element at a point is of the document as it is now, before a frame paints it',
  async () => {
    // A host that changed the DOM and asks what is under a point — a
    // script's `elementFromPoint` — was answered from the tree the last
    // frame drew, with the element it had just taken out.
    const { node } = await render(
      '<style>body{margin:0} p{margin:0;height:20px}</style>' +
        '<p id="a">a</p><p id="b">b</p>',
      300,
    );
    const el = view(node);
    const [x, y] = pointIn(el, 'a');
    assert.strictEqual(el.elementAtPoint(x, y)?.attribs.id, 'a');
    removeNode(findById(el.document, 'a')!);
    el.touchDocument();
    // no frame between the two
    assert.strictEqual(
      el.elementAtPoint(x, y)?.attribs.id,
      'b',
      'the element taken out',
    );
  },
);

metric(
  'two hovers between two frames are one build, at the frame',
  async () => {
    // what the hover asks is the tree the last frame drew: laid out first,
    // the second move would build what the first restyled, before the frame
    // built it again for the second
    const { result, node } = await render(HOVER_PAGE, 300);
    const el = view(node);
    await snapshot(result, el);
    const li = pointIn(el, 'li');
    const q = pointIn(el, 'q');
    const tree = treeOf(el);
    el.setHover(...li);
    el.setHover(...q);
    // compared by hand: the assertion would print the cyclic tree it failed on
    assert.ok(treeOf(el) === tree, 'a move built the boxes');
    await snapshot(result, el);
    assert.ok(treeOf(el) !== tree, 'and the frame did not');
  },
);

metric('a hover in a long document builds and lays out nothing', async () => {
  // what took a Wikipedia article 270 ms a link on X11: every hover built
  // the boxes of the whole document again and laid it out
  const paragraphs = Array.from(
    { length: 400 },
    (_, i) =>
      `<p id="p${i}">Paragraph ${i} with <a id="a${i}" href="#${i}">a link</a> in the middle of enough text to wrap.</p>`,
  ).join('');
  const { result, node } = await render(
    `<style>body{margin:0} a{color:#0000ee} a:hover{color:#ff0000;text-decoration:underline}</style>${paragraphs}`,
    300,
  );
  const el = view(node);
  const updates = { n: 0 };
  const proto = el as unknown as { _update(width: number): void };
  const update = proto._update.bind(el);
  proto._update = (width: number) => {
    updates.n += 1;
    const tree = treeOf(el);
    update(width);
    if (treeOf(el) !== tree) updates.n += 1000;
  };
  await snapshot(result, el);
  const tree = treeOf(el);
  for (const id of ['a0', 'p1', 'a2', 'a3', 'p3']) {
    el.setHover(...pointIn(el, id));
    await snapshot(result, el);
  }
  assert.strictEqual(treeOf(el), tree);
  assert.ok(updates.n < 1000, 'a hover built the document again');
});

metric(
  "a :hover that is its rule's subject restyles its element, and what is in it only where that inherits",
  async () => {
    // A webmail page's banner is `:hover` a background and holds a hidden
    // strip of ten thousand elements: each move of the pointer across it
    // built them all again, 300 elements past what a hover restyles in
    // place, and the move between it and a message beside it took seconds
    const items = Array.from(
      { length: 600 },
      (_, i) => `<span class="item"><b>${i}</b></span>`,
    ).join('');
    const { result, node } = await render(
      `<style>body{margin:0} .banner{height:40px;overflow:hidden}
        .banner:hover{background:#eeeeee} .strip{display:flex;height:0}
        .row{color:#000000} .row:hover{color:#ff0000;cursor:pointer}</style>
       <div class="banner" id="banner"><div class="strip">${items}</div></div>
       <div class="row" id="row">a message <i id="from">from someone</i></div>`,
      300,
    );
    const el = view(node);
    const builds = { n: 0 };
    const proto = el as unknown as { _update(width: number): void };
    const update = proto._update.bind(el);
    proto._update = (width: number) => {
      const tree = treeOf(el);
      update(width);
      if (treeOf(el) !== tree) builds.n += 1;
    };
    await snapshot(result, el);
    const tree = treeOf(el);
    const style = (id: string) =>
      (boxOf(el, id) as unknown as { style: ComputedStyle }).style;
    const plain = style('banner').backgroundColor;
    el.setHover(...pointIn(el, 'banner'));
    await snapshot(result, el);
    assert.strictEqual(style('banner').backgroundColor, '#eeeeee');
    // and from it to the row, in one move, which a row's own rules reach
    // too: its colour handed down to what is in it
    el.setHover(...pointIn(el, 'from'));
    await snapshot(result, el);
    assert.strictEqual(style('banner').backgroundColor, plain);
    assert.strictEqual(style('row').color, '#ff0000');
    assert.strictEqual(style('from').color, '#ff0000');
    el.clearHover();
    await snapshot(result, el);
    assert.strictEqual(style('from').color, '#000000');
    assert.ok(treeOf(el) === tree, 'a move built the boxes');
    assert.strictEqual(builds.n, 0);
  },
);

test("a :hover in a :has() names the element that holds it, and is no rule's nested pointer", async () => {
  const { pointerCompounds } = await import('../../src/html/css/cascade.js');
  // what iana.org writes, which made every hover on the page build it again
  assert.deepStrictEqual(
    pointerCompounds('#rir-map:has(tr[data-rir]:hover) svg .rir'),
    {
      compounds: [],
      subjects: [],
      siblings: false,
      nested: false,
      has: [{ anchor: '#rir-map', siblings: false }],
      followed: [],
      later: [],
      below: [],
      host: false,
    },
  );
  // an argument that starts at a sibling reaches the siblings before
  assert.deepStrictEqual(pointerCompounds('h2:has(+ p a:hover)').has, [
    { anchor: 'h2', siblings: true },
  ]);
  // with a :hover of its own too, and whatever else is in the compound
  const both = pointerCompounds('li.x:hover:has(> a:hover)');
  assert.deepStrictEqual(both.compounds, ['li.x']);
  assert.deepStrictEqual(both.has, [{ anchor: 'li.x', siblings: false }]);
  // and one a sibling combinator follows reaches the siblings after
  const followed = pointerCompounds('.a:has(:hover) ~ .b');
  assert.deepStrictEqual(followed.followed, ['.a']);
  assert.strictEqual(followed.siblings, true);
  // a :has() inside another function is the compound's all the same
  assert.deepStrictEqual(pointerCompounds(':not(:has(a:hover))').has, [
    { anchor: '*', siblings: false },
  ]);
  // a function in the argument tests what the argument reaches, unless a
  // selector in it names an element that may be above the anchor
  assert.strictEqual(pointerCompounds('.p:has(+ :is(a:hover))').nested, false);
  assert.strictEqual(
    pointerCompounds('.p:has(.a:is(.x:hover .a))').nested,
    true,
  );
  assert.strictEqual(
    pointerCompounds('.p:has(.a:is(.x .a):is(a:hover))').nested,
    false,
  );
  // a sibling combinator stays inside an argument that goes down, and may
  // be before the element in one that starts at a sibling
  assert.strictEqual(
    pointerCompounds('.p:has(:is(a:hover ~ *))').nested,
    false,
  );
  assert.strictEqual(
    pointerCompounds('.p:has(+ :is(a:hover ~ *))').nested,
    true,
  );
});

test('a :hover inside :is(), :where() or :not() names the element it tests', async () => {
  const { pointerCompounds } = await import('../../src/html/css/cascade.js');
  const found = (selector: string) => {
    const { compounds, nested, followed } = pointerCompounds(selector);
    return { compounds, nested, followed };
  };
  // Tailwind 4's `group-hover:` and `peer-hover:`, which every hover on a
  // page written with them built the document again for
  assert.deepStrictEqual(
    found('.group-hover\\:underline:is(:where(.group):hover *)'),
    { compounds: [':where(.group)'], nested: false, followed: [] },
  );
  assert.deepStrictEqual(found('.n:is(:where(.peer):hover ~ *)'), {
    compounds: [':where(.peer)'],
    nested: false,
    followed: [':where(.peer)'],
  });
  // an entry of one compound tests the element it is written on, and is
  // kept as what it asks of it besides: its typography's links, which
  // without the `a` were a compound every element matched
  assert.deepStrictEqual(
    found(
      '.prose :where(a:not([data-card]):hover):not(:where(.not-prose,.not-prose *))',
    ).compounds,
    [':is(a:not([data-card])):not(:where(.not-prose,.not-prose *))'],
  );
  assert.deepStrictEqual(found('a:not(:hover)').compounds, ['a']);
  assert.deepStrictEqual(pointerCompounds('a:is(:hover, :focus) > b').below, [
    { compound: 'a', subject: 'b', child: true },
  ]);
  // what follows the element a nested selector names follows it
  assert.deepStrictEqual(found(':is(.x .a:hover) ~ .b'), {
    compounds: ['.a'],
    nested: false,
    followed: ['.a'],
  });
  // a `:has()` in one is an anchor, as it is outside
  assert.deepStrictEqual(
    pointerCompounds('.t:is(:where(.peer):has(:hover) ~ *)').has,
    [{ anchor: ':where(.peer)', siblings: false }],
  );
  // an escaped `:hover` in a class name is no pointer's
  assert.deepStrictEqual(
    found('.\\[\\&_a\\:hover\\]\\:underline a:hover').compounds,
    ['a'],
  );
  // and a function this reads no selector list in is left nested
  assert.strictEqual(found('li:nth-child(2 of :hover)').nested, true);
});

test('a :hover that leads below names the subject it reaches, not all that is in its element', async () => {
  const { pointerCompounds } = await import('../../src/html/css/cascade.js');
  // Bootstrap's docs, Sphinx and GitHub show a heading's anchor while the
  // heading, or anything, is hovered
  assert.deepStrictEqual(pointerCompounds(':hover > .anchor-link'), {
    compounds: [],
    subjects: [],
    siblings: false,
    nested: false,
    has: [],
    followed: [],
    later: [],
    below: [{ compound: '*', subject: '.anchor-link', child: true }],
    host: false,
  });
  // a descendant, past a pseudo-element and a state of its own
  assert.deepStrictEqual(
    pointerCompounds('.markdown-heading:hover .anchor:focus::before').below,
    [{ compound: '.markdown-heading', subject: '.anchor', child: false }],
  );
  assert.deepStrictEqual(pointerCompounds('p:hover > a.pilcrow:after').below, [
    { compound: 'p', subject: 'a.pilcrow', child: true },
  ]);
  // two steps down is anywhere under it
  assert.deepStrictEqual(pointerCompounds('li:hover > ul > li').below, [
    { compound: 'li', subject: 'li', child: false },
  ]);
  // a subject's functions only narrow what the rest of it names, so they
  // are left out: Angular's docs' `kbd` hint reached all of every hovered
  // element, `<body>` and all
  const fn = pointerCompounds('p:hover > a:not(.x)');
  assert.deepStrictEqual(fn.compounds, []);
  assert.deepStrictEqual(fn.below, [
    { compound: 'p', subject: 'a', child: true },
  ]);
  assert.deepStrictEqual(pointerCompounds('*:hover>kbd:not(:has(kbd))').below, [
    { compound: '*', subject: 'kbd', child: true },
  ]);
  assert.deepStrictEqual(pointerCompounds('.a:hover :is(.b, .c) i').below, [
    { compound: '.a', subject: 'i', child: false },
  ]);
  assert.deepStrictEqual(pointerCompounds('.a:hover :where(.b)').below, [
    { compound: '.a', subject: '*', child: false },
  ]);
  // and what is in brackets, quotes or an escape is not one
  assert.deepStrictEqual(
    pointerCompounds('.a:hover b[data-x="(:not)"]:not(.q)').below,
    [{ compound: '.a', subject: 'b[data-x="(:not)"]', child: false }],
  );
  // the subject testing the state is a compound of its own as well, which
  // reaches its element alone
  const both = pointerCompounds('a:hover > b:hover');
  assert.deepStrictEqual(both.compounds, ['b']);
  assert.deepStrictEqual(both.subjects, ['b']);
  assert.deepStrictEqual(pointerCompounds('.card:hover::before').subjects, [
    '.card::before',
  ]);
  assert.deepStrictEqual(both.below, [
    { compound: 'a', subject: 'b', child: true },
  ]);
  // a sibling after it reaches the siblings, and in them what the subject
  // names
  assert.deepStrictEqual(pointerCompounds('.a:hover + .b .c').followed, ['.a']);
  assert.deepStrictEqual(pointerCompounds('.a:hover + .b .c').later, [
    { compound: '.a', subject: '.c', alone: true },
  ]);
  assert.deepStrictEqual(pointerCompounds(':hover ~ .label::after').later, [
    { compound: '*', subject: '.label', alone: true },
  ]);
  // all of them where the subject names any element, or the compound is
  // nested in a function and its element may be another
  assert.deepStrictEqual(pointerCompounds('.a:hover ~ *').later, [
    { compound: '.a', subject: null, alone: true },
  ]);
  assert.deepStrictEqual(pointerCompounds(':is(.x .a:hover) ~ .b').later, [
    { compound: '.a', subject: null, alone: false },
  ]);
  // and one inside a function is not a rule's own subject
  assert.deepStrictEqual(pointerCompounds(':is(.x:hover .y) .z').below, []);
  // a host's own state is the edge's
  assert.strictEqual(pointerCompounds(':host(:hover) .x').host, true);
  assert.strictEqual(pointerCompounds(':host(:hover) .x').nested, false);
});

test('a hover reaches what it did after a sheet came, and what the sheet adds', async () => {
  const { result, node } = await render(
    '<style>body{margin:0} .m:hover .i{color:#00aa00}</style>' +
      '<body><div class="m" id="m"><p class="i" id="i">i</p></div>' +
      '<div class="n" id="n"><p class="j" id="j">j</p></div></body>',
    300,
  );
  const el = view(node);
  await snapshot(result, el);
  const body = el.document.children.find(
    (n) => (n as { name?: string }).name === 'body',
  ) as DocElement;
  const style = createHtmlElement('style', {}, [
    createText('.n:hover .j { color: #0000ff }'),
  ]);
  appendChild(body, style);
  el.touchDocument([
    { type: 'childList', target: body, addedNodes: [style], removedNodes: [] },
  ]);
  await snapshot(result, el);
  el.setHover(...pointIn(el, 'i'));
  await snapshot(result, el);
  assert.strictEqual(colourOf(el, 'i'), '#00aa00');
  el.setHover(...pointIn(el, 'j'));
  await snapshot(result, el);
  assert.strictEqual(colourOf(el, 'j'), '#0000ff');
});

test(':active is what a press holds down, all around it and a label’s control, restyled in place and taken back as it comes up', async () => {
  const { node } = await render(
    '<style>p{margin:0}span:active{color:rgb(1,2,3)}' +
      'div:active>span{color:rgb(4,5,6)}input:active{color:rgb(7,8,9)}' +
      '.lab:active{color:rgb(10,11,12)}</style>' +
      '<div id="d"><span id="s">press</span></div>' +
      '<label class="lab" id="l">label <input id="i"></label><p id="away">away</p>',
    300,
  );
  const el = view(node);
  const color = (id: string) =>
    el.computedStyle(findById(el.document, id)!)?.color;
  const tree = treeOf(el);
  // the text's own colour, which none of the rules gives
  const plain = color('s');
  const field = color('i');
  assert.ok(plain && plain !== 'rgb(4, 5, 6)');
  // the element and every element around it: `div:active > span` is the
  // more specific of the two rules that hold
  el.setActive(findById(el.document, 's')!);
  await act();
  assert.ok(el.isActive(findById(el.document, 'd')!));
  assert.strictEqual(color('s'), 'rgb(4, 5, 6)');
  assert.ok(treeOf(el) === tree, 'restyled in place');
  // a label's control with it
  el.setActive(findById(el.document, 'l')!);
  await act();
  assert.strictEqual(color('s'), plain);
  assert.strictEqual(color('l'), 'rgb(10, 11, 12)');
  assert.strictEqual(color('i'), 'rgb(7, 8, 9)');
  el.setActive(null);
  await act();
  assert.strictEqual(color('i'), field);
  assert.ok(!el.isActive(findById(el.document, 'l')!));
  // a key's activation is the element's alone
  el.setActive(findById(el.document, 's')!, true);
  await act();
  assert.ok(!el.isActive(findById(el.document, 'd')!));
  assert.strictEqual(color('s'), 'rgb(1, 2, 3)');
  el.setActive(null);
  await act();
  // and a hover leaves it as it is
  el.setHover(...pointIn(el, 'away'));
  await act();
  assert.strictEqual(color('l'), plain);
});

metric(
  "a held Space makes a checkbox :active through the press it becomes, a cancelled one does not, and a Tab lets a pointer's go",
  async () => {
    // Chromium's (WPT's checkable-active-onblur.html and its kin): core makes
    // a held Space on a checkbox a press of the pointer, whose release took
    // the key's `:active` back as soon as it was set; a Space the page
    // cancelled set it all the same; and a Tab left a press's in place.
    const { XK_SPACE, XK_TAB } = await import('react-x11/keysyms');
    await renderX11(
      h(
        'box',
        { style: { width: 300, flexDirection: 'column' } },
        h(Html, {
          source:
            '<input type="checkbox" id="c"><input type="checkbox" id="k">' +
            '<input type="checkbox" id="d"><p id="p">press</p>',
          partial: false,
          'data-testname': 'doc',
          // the page cancels a key at #k
          onDomEvent: (ev: { type: string; target: DocElement }) => {
            if (ev.type !== 'keydown') return true;
            // and disables #d
            if (ev.target.attribs.id === 'd') ev.target.attribs.disabled = '';
            return ev.target.attribs.id !== 'k';
          },
        }),
      ),
      { width: 340, height: 200, fonts: FONTS! },
    );
    await act();
    const el = view(screen.getByTestName('doc') as DrawnNode);
    const by = (id: string) => findById(el.document, id)!;
    const [c, k, d] = screen.getAllByRole('checkbox') as DrawnNode[];
    await act(async () => {
      c.focus();
      fireEvent.key(XK_SPACE, { release: false });
    });
    assert.ok(el.isActive(by('c')), 'held');
    await act(async () => {
      fireEvent.key(XK_SPACE, { press: false });
    });
    assert.ok(!el.isActive(by('c')), 'let go');
    await act(async () => {
      k.focus();
      fireEvent.key(XK_SPACE, { release: false });
    });
    assert.ok(!el.isActive(by('k')), 'a cancelled Space activates nothing');
    await act(async () => {
      fireEvent.key(XK_SPACE, { press: false });
    });
    // WPT's checkable-active-space-key-being-disabled
    await act(async () => {
      d.focus();
      fireEvent.key(XK_SPACE, { release: false });
    });
    assert.ok(!el.isActive(by('d')), 'nor one a keydown listener disabled');
    await act(async () => {
      fireEvent.key(XK_SPACE, { press: false });
    });
    // a press of the pointer's, and a Tab
    el.setActive(by('p'));
    await act(async () => {
      fireEvent.key(XK_TAB, { release: false });
    });
    assert.ok(!el.isActive(by('p')), 'a Tab lets it go');
  },
);

test("a press on a label with no control in a summary is no press of the summary's", async () => {
  // a label is interactive content (WPT's the-summary-element/
  // interactive-content), and the rest of the summary opens its details
  const { node } = await render(
    '<style>body{margin:0}</style><details id="d"><summary id="s">' +
      '<label id="l" style="display:block;height:20px">a</label>' +
      '<div id="r" style="height:20px">b</div></summary>c</details>',
  );
  const el = view(node);
  const press = async (id: string): Promise<void> => {
    const rect = el.elementRect(findById(el.document, id)!)!;
    const { abs } = node;
    const at = {
      dx: rect.x + rect.width / 2 - abs.width / 2,
      dy: rect.y + rect.height / 2 - abs.height / 2,
    };
    await act(async () => {
      fireEvent.mouseDown(node, at);
      fireEvent.mouseUp(node, at);
    });
  };
  const opened = () => findById(el.document, 'd')!.attribs.open !== undefined;
  await press('l');
  assert.strictEqual(opened(), false);
  await press('r');
  assert.strictEqual(opened(), true);
});

test('the focus names the elements it can restyle the way the pointer does', async () => {
  const { FOCUS_STATE, pointerCompounds } =
    await import('../../src/html/css/cascade.js');
  const focus = (selector: string) => pointerCompounds(selector, FOCUS_STATE);
  // Primer's field, whose `:focus` and `:focus-visible` are one compound's
  assert.deepStrictEqual(
    focus('.form-control:focus:not(:focus-visible)').compounds,
    ['.form-control'],
  );
  // Wikipedia's skip link, shown while it has the focus
  assert.deepStrictEqual(focus('.mw-jump-link:not(:focus)').compounds, [
    '.mw-jump-link',
  ]);
  assert.deepStrictEqual(focus('.row:focus-within td').below, [
    { compound: '.row', subject: 'td', child: false },
  ]);
  assert.deepStrictEqual(focus('form:has(input:focus) label').has, [
    { anchor: 'form', siblings: false },
  ]);
  // either state's pseudo-classes leave a compound, so what is left
  // matches in any state — the hover's no longer asking for a focus it
  // could not see
  assert.deepStrictEqual(focus('a:focus:hover').compounds, ['a']);
  assert.deepStrictEqual(pointerCompounds('a:focus:hover').compounds, ['a']);
  // and neither state is the other's
  assert.deepStrictEqual(focus('a:hover').compounds, []);
  assert.deepStrictEqual(pointerCompounds('a:focus').compounds, []);
});

/** The colour an element's box has. */
const colourOf = (el: HtmlViewNode, id: string) =>
  (boxOf(el, id) as unknown as { style: { color: string } }).style.color;

/**
 * A hover over `id`, which has to be restyled where it is — the tree it had
 * kept — and come out to the pixels the document built again draws. The
 * rebuild leaves a tree of its own, which the next move is held to.
 */
async function hoverInPlace(
  result: Awaited<ReturnType<typeof render>>['result'],
  el: HtmlViewNode,
  id: string,
): Promise<Uint8ClampedArray> {
  const tree = treeOf(el);
  el.setHover(...pointIn(el, id));
  const drawn = await snapshot(result, el);
  assert.ok(treeOf(el) === tree, `the document was built again over #${id}`);
  assert.strictEqual(
    bytesApart(drawn, await rebuilt(result, el)),
    0,
    `#${id} hovered is not as a rebuild draws it`,
  );
  return drawn;
}

metric(
  "a move that flips a shadow tree's host, or what its slots show, restyles where it is",
  async () => {
    // A rule at a tree's edge — `:host(:hover)`, `::slotted(:hover)`, and
    // `:host(:hover) .x`'s test of the host — is in no index a restyle in
    // place asks, and MDN's custom elements built the boxes at every other
    // move: every element the move reaches is styled again instead
    const tree =
      '<template shadowrootmode="open"><style>' +
      ':host(:hover){color:#ff0000} ::slotted(:hover){color:#0000ff}' +
      ':host(:hover) p{background:#00ff00}' +
      ':host(:focus-within){background:#eeeeee}' +
      '::slotted(:focus){color:#aa00aa}</style>' +
      '<p>in the tree</p><slot></slot></template>';
    const { result, node } = await render(
      '<style>body{margin:0} p{margin:0}</style>' +
        `<div id="host">${tree}<span id="light" tabindex="0">slotted</span></div>` +
        '<p id="away">away</p>',
      300,
    );
    const el = view(node);
    const quiet = await snapshot(result, el);
    const drawn = await hoverInPlace(result, el, 'light');
    assert.ok(
      bytesApart(drawn, quiet) > 0,
      'the host and its slot drew nothing',
    );
    await hoverInPlace(result, el, 'away');
    // and the focus, the same way — not shown, so the ring the UA sheet
    // gives `:focus-visible` is out of it
    const tree2 = treeOf(el);
    el.setFocus(findById(el.document, 'light') as never, false);
    const focused = await snapshot(result, el);
    assert.ok(treeOf(el) === tree2, 'the focus built the document again');
    assert.strictEqual(bytesApart(focused, await rebuilt(result, el)), 0);
    await cleanup();

    // and one that gives a pseudo-element of them a style still builds
    const pseudo = await render(
      '<style>body{margin:0}</style><div id="host">' +
        '<template shadowrootmode="open"><style>' +
        ':host(:hover)::before{content:"» "}</style><slot></slot></template>' +
        '<span id="light">slotted</span></div>',
      300,
    );
    const built = view(pseudo.node);
    const before = treeOf(built);
    built.setHover(...pointIn(built, 'light'));
    await snapshot(pseudo.result, built);
    assert.ok(treeOf(built) !== before, 'built, as before');
  },
);

metric(
  'a :hover in :is() restyles where it is: a group, a peer and a link among prose',
  async () => {
    // Tailwind 4 writes `group-hover:`, `peer-hover:` and its typography's
    // links this way, and a page of them built its document again on every
    // move of the pointer: nextjs.org's blog, half a second a move
    const { result, node } = await render(
      '<style>body{margin:0} .t,.n{color:#000000} a{color:#0000ee}' +
        ' .t:is(:where(.group):hover *){color:#ff0000}' +
        ' .n:is(:where(.peer):hover ~ *){color:#00aa00}' +
        ' .prose :where(a:hover):not(:where(.not-prose,.not-prose *))' +
        '{color:#aa00aa}</style>' +
        '<div class="group" id="g"><p>in the group, <span class="t" id="t">' +
        'marked</span></p></div>' +
        '<p class="peer" id="peer">the peer</p><p class="n" id="n">after</p>' +
        '<div class="prose"><p>prose with <a id="a" href="#x">a link</a></p>' +
        '<p class="not-prose">and <a id="na" href="#y">one that is not</a>' +
        '</p></div><p id="away">away from all of them</p>',
      300,
    );
    const el = view(node);
    const quiet = await snapshot(result, el);

    let drawn = await hoverInPlace(result, el, 't');
    assert.ok(bytesApart(drawn, quiet) > 0, 'the group drew nothing');
    assert.strictEqual(colourOf(el, 't'), '#ff0000');

    drawn = await hoverInPlace(result, el, 'peer');
    assert.strictEqual(colourOf(el, 't'), '#000000', 'the group kept it');
    assert.strictEqual(colourOf(el, 'n'), '#00aa00');

    drawn = await hoverInPlace(result, el, 'a');
    assert.strictEqual(colourOf(el, 'n'), '#000000', 'the peer kept it');
    assert.strictEqual(colourOf(el, 'a'), '#aa00aa');

    drawn = await hoverInPlace(result, el, 'na');
    assert.strictEqual(colourOf(el, 'na'), '#0000ee', 'not prose');

    drawn = await hoverInPlace(result, el, 'away');
    assert.strictEqual(bytesApart(drawn, quiet), 0, 'not as it was');
  },
);

metric(
  'a sibling combinator after one compound does not make every hover reach the siblings after it',
  async () => {
    // one `.peer:hover ~ *` in a sheet, and a hover over a row of a long
    // list restyled every row after it — past what is restyled in place
    const rows = Array.from(
      { length: 400 },
      (_, i) => `<li id="r${i}">row ${i}</li>`,
    ).join('');
    const { result, node } = await render(
      '<style>body{margin:0} ul{margin:0;list-style:none}' +
        ' li:hover{background:#ffff00} .peer:hover ~ *{color:#00aa00}</style>' +
        `<ul>${rows}</ul>`,
      300,
    );
    const el = view(node);
    await snapshot(result, el);
    const tree = treeOf(el);
    el.setHover(...pointIn(el, 'r3'));
    await snapshot(result, el);
    assert.ok(treeOf(el) === tree, 'a row built the document again');
    const reach = (
      el as unknown as {
        _hoverReach(was: unknown[], now: unknown[]): { reach: Set<unknown> };
      }
    )._hoverReach([], [findById(el.document, 'r5')]).reach;
    assert.strictEqual(reach.size, 1, 'a row reaches itself');
  },
);

metric(
  'a hover a sibling combinator follows reaches, among what comes after, what its rule styles',
  async () => {
    // A webmail page styles `.list :hover ~ .tag`: a compound of nothing
    // but `:hover`, followed. Every element is one, and each row the pointer
    // crossed restyled and built every row after it, with all each holds
    const rows = Array.from(
      { length: 400 },
      (_, i) =>
        `<li id="r${i}"${i === 9 ? ' class="tag"' : ''}>` +
        `<b id="b${i}">row ${i}</b> <i class="${i === 7 ? 'tag' : 'x'}">` +
        `note</i></li>`,
    ).join('');
    const { result, node } = await render(
      '<style>body{margin:0} ul{margin:0;list-style:none}' +
        ' li:hover{background:#ffff00} ul :hover ~ .tag{color:#00aa00}' +
        ' li:hover + li > .tag{color:#0000ff}</style>' +
        `<ul>${rows}</ul>`,
      300,
    );
    const el = view(node);
    await snapshot(result, el);
    const reach = (
      el as unknown as {
        _hoverReach(was: unknown[], now: unknown[]): { reach: Set<unknown> };
      }
    )._hoverReach([], [findById(el.document, 'r5')]).reach;
    const at = (id: string) => findById(el.document, id);
    assert.ok(reach.has(at('r9')), 'the tag after it was not reached');
    assert.ok(
      !reach.has(at('r8')),
      'a row after it that is no tag was reached',
    );
    assert.ok(
      !reach.has(at('b8')),
      'what a row that is no tag holds was reached',
    );
    assert.ok(reach.size < 20, `${reach.size} elements reached`);
    // and drawn as a rebuild draws it, the tag in a row after another's
    // hover as well as one beside a hovered row's own
    await hoverInPlace(result, el, 'r5');
    assert.strictEqual(colourOf(el, 'r9'), '#00aa00');
    await hoverInPlace(result, el, 'r6');
    await hoverInPlace(result, el, 'b8');
    await hoverInPlace(result, el, 'r9');
  },
);

test('a hover a sibling combinator follows restyles in place what a rebuild draws, over generated documents and rules', async () => {
  const seeds = Number(process.env.HOVER_SIBLING_SEEDS ?? 24);
  const from = Number(process.env.HOVER_SIBLING_FROM ?? 1);
  const classes = ['a', 'b', 'c', 'tag'];
  const colours = ['#ff0000', '#00aa00', '#0000ff', '#aa00aa', '#ffaa00'];
  for (let seed = from; seed < from + seeds; seed += 1) {
    const next = mulberry32(seed);
    const pick = <T>(list: readonly T[]): T =>
      list[Math.floor(next() * list.length)];
    const c = () => pick(classes);
    const colour = () => pick(colours);
    const ids: string[] = [];
    let n = 0;
    const kid = (depth: number): string => {
      const id = `e${n++}`;
      ids.push(id);
      const inner =
        depth < 2 && next() < 0.5
          ? Array.from({ length: 1 + Math.floor(next() * 2) }, () =>
              kid(depth + 1),
            ).join(' ')
          : `w${n}`;
      return `<span id="${id}" class="${c()}">${inner}</span>`;
    };
    const items = Array.from({ length: 6 + Math.floor(next() * 6) }, () => {
      const id = `e${n++}`;
      ids.push(id);
      const kids = Array.from({ length: 1 + Math.floor(next() * 3) }, () =>
        kid(1),
      ).join(' ');
      return `<li id="${id}" class="${c()}">${kids}</li>`;
    }).join('');
    const rules = [
      () => `.${c()}:hover ~ .${c()} { color: ${colour()} }`,
      () => `.${c()}:hover + .${c()} { color: ${colour()} }`,
      () => `ul :hover ~ .${c()} { color: ${colour()} }`,
      () => `.${c()}:hover ~ .${c()} .${c()} { color: ${colour()} }`,
      () => `.${c()}:hover + * .${c()} { background: ${colour()} }`,
      () => `.${c()}:hover ~ * { color: ${colour()} }`,
      () =>
        `.${c()}:hover ~ .${c()}::after { content: "*"; color: ${colour()} }`,
      () => `li:hover ~ li > .${c()} { color: ${colour()} }`,
      () => `.${c()}:hover > .${c()} ~ .${c()} { color: ${colour()} }`,
      () => `:is(.${c()}:hover) ~ .${c()} { color: ${colour()} }`,
      () => `.${c()}:hover + .${c()} + .${c()} { color: ${colour()} }`,
      () => `li:hover { background: #ffffaa }`,
      // and what restyles in the hovered element, beside a sibling
      // combinator that follows the same compound
      () => `.${c()}:hover { color: ${colour()} }`,
      () => `.${c()}:hover .${c()} { color: ${colour()} }`,
      () => `:is(.${c()}:hover) .${c()} { color: ${colour()} }`,
      () => `.${c()}:has(+ .${c()}:hover) { color: ${colour()} }`,
    ];
    const sheet = Array.from({ length: 3 + Math.floor(next() * 4) }, () =>
      pick(rules)(),
    ).join('\n');
    const { result, node } = await render(
      '<style>body{margin:0} ul{margin:0;list-style:none}' +
        ` span{padding:0 2px}\n${sheet}</style><ul>${items}</ul>`,
      300,
    );
    const el = view(node);
    await snapshot(result, el);
    for (let step = 0; step < 5; step += 1) {
      const id = pick(ids);
      el.setHover(...pointIn(el, id));
      const drawn = await snapshot(result, el);
      const told = ids.map((one) => colourOf(el, one));
      const whole = await rebuilt(result, el);
      const where = `seed ${seed}, step ${step}, #${id}\n${sheet}`;
      assert.deepStrictEqual(
        told,
        ids.map((one) => colourOf(el, one)),
        `styles: ${where}`,
      );
      assert.strictEqual(bytesApart(drawn, whole), 0, `pixels: ${where}`);
    }
    await cleanup();
  }
});

metric(
  "a container's hover restyles in place the anchors it shows, however much is in it",
  async () => {
    // Bootstrap's docs write `:hover > .anchor-link`, and every element the
    // pointer crossed reached all that was in it: a move over its 7,800
    // elements built the page again, 180 ms a move
    const sections = Array.from(
      { length: 120 },
      (_, i) =>
        `<section id="s${i}"><h2 id="h${i}">Part ${i} <a class="anchor-link"` +
        ` href="#s${i}">#</a></h2><p id="p${i}">Text of part ${i} with ` +
        `<b>more</b> in it.</p><p>And a second paragraph.</p></section>`,
    ).join('');
    const { result, node } = await render(
      '<style>body{margin:0} .anchor-link{color:#ffffff}' +
        ' :hover > .anchor-link{color:#0000ee}' +
        ' .x:hover .y{color:#ff0000}</style>' +
        `<main id="main">${sections}</main>`,
      300,
    );
    const el = view(node);
    const quiet = await snapshot(result, el);
    const drawn = await hoverInPlace(result, el, 'h3');
    assert.ok(bytesApart(drawn, quiet) > 0, 'the anchor did not show');
    const reach = (
      el as unknown as {
        _hoverReach(was: unknown[], now: unknown[]): { reach: Set<unknown> };
      }
    )._hoverReach(
      [],
      [findById(el.document, 'h3'), findById(el.document, 's3')],
    ).reach;
    assert.deepStrictEqual(
      [...reach].map(
        (e) => (e as { attribs: { class?: string } }).attribs.class,
      ),
      ['anchor-link'],
      'a hover reaches the anchors it shows and nothing else',
    );
    await hoverInPlace(result, el, 'p7');
    assert.strictEqual(
      bytesApart(await hoverInPlace(result, el, 'main'), quiet),
      0,
      'not as it was',
    );
  },
);

metric(
  "a hover's subject with a function in it reaches what the rest of it names",
  async () => {
    // Angular's docs write `*:hover > kbd:not(:has(kbd))`, and a subject
    // with a function in it reached all that every hovered element held,
    // the page's `<body>` among them: every move built the boxes
    const sections = Array.from(
      { length: 120 },
      (_, i) =>
        `<section id="s${i}"><p id="p${i}">Press <kbd id="k${i}">` +
        `<kbd>Ctrl</kbd>+<kbd id="j${i}">K</kbd></kbd> in part ${i}, ` +
        `or <b>more</b>.</p><p>A second paragraph.</p></section>`,
    ).join('');
    const { result, node } = await render(
      '<style>body{margin:0} kbd{color:#000000}' +
        ' *:hover>kbd:not(:has(kbd)){color:#0000ee}</style>' +
        `<main id="main">${sections}</main>`,
      300,
    );
    const el = view(node);
    const quiet = await snapshot(result, el);
    // the keys in the hovered combination turn, and the combination,
    // which holds keys, does not
    const drawn = await hoverInPlace(result, el, 'j2');
    assert.ok(bytesApart(drawn, quiet) > 0, 'the keys did not turn');
    const reach = (
      el as unknown as {
        _hoverReach(was: unknown[], now: unknown[]): { reach: Set<unknown> };
      }
    )._hoverReach(
      [],
      ['j2', 'k2', 'p2', 's2', 'main'].map((id) => findById(el.document, id)),
    ).reach;
    assert.ok(
      [...reach].every((e) => (e as { name: string }).name === 'kbd'),
      'a hover reaches the keys it can turn and nothing else',
    );
    assert.ok(reach.size < 20, `${reach.size} elements reached`);
    await hoverInPlace(result, el, 'p7');
    assert.strictEqual(
      bytesApart(await hoverInPlace(result, el, 'main'), quiet),
      0,
      'not as it was',
    );
  },
);

metric(
  "a ::part()'s hover builds again for the parts, and leaves every other hover in place",
  async () => {
    // MDN's `.button::part(button):hover`, which made every move over the
    // page restyle all of it from the sheets, 140 ms a move
    const { result, node } = await render(
      '<style>body{margin:0} a{color:#0000ee} a:hover{color:#ff0000}' +
        ' .btn::part(face){display:block;color:#000000}' +
        ' .btn::part(face):hover' +
        '{color:#00aa00}</style>' +
        '<div class="btn" id="host"><template shadowrootmode="open">' +
        '<span part="face" id="face">a part</span></template></div>' +
        '<p id="p">a <a id="a" href="#x">link</a> in the light tree</p>',
      300,
    );
    const el = view(node);
    const quiet = await snapshot(result, el);
    // in the light tree, a move costs what it changed
    const drawn = await hoverInPlace(result, el, 'a');
    assert.ok(bytesApart(drawn, quiet) > 0, 'the link did not change');
    assert.strictEqual(
      bytesApart(await hoverInPlace(result, el, 'p'), quiet),
      0,
      'not as it was',
    );
    // over the part and off it again, the boxes are built again, and draw
    // the part hovered, then as it was
    el.setHover(...pointIn(el, 'host'));
    const part = await snapshot(result, el);
    assert.ok(bytesApart(part, quiet) > 0, 'the part did not change');
    assert.strictEqual(bytesApart(part, await rebuilt(result, el)), 0);
    el.setHover(...pointIn(el, 'p'));
    assert.strictEqual(bytesApart(await snapshot(result, el), quiet), 0);
  },
);

metric(
  'a hover that fades a box restyles in place, its layers stacked again',
  async () => {
    // BBC's and Bootstrap's `a:hover{opacity:.8}`: a group made and taken
    // away, which only changes the order layers paint in
    const { result, node } = await render(
      '<style>body{margin:0} .card{background:#3366cc;height:40px;' +
        'margin-bottom:-20px} .card:hover{opacity:.5}' +
        ' .pin{position:relative;background:#ff0000;width:20px;height:20px}' +
        ' .over{position:relative;background:#00aa00;height:30px;' +
        'margin-left:10px}</style>' +
        '<div class="card" id="c"><div class="pin" id="pin">p</div></div>' +
        '<div class="over" id="o">over</div><p id="away">away</p>',
      300,
    );
    const el = view(node);
    const quiet = await snapshot(result, el);
    // over its pin: the box laid over the card's middle is over the card
    const drawn = await hoverInPlace(result, el, 'pin');
    assert.ok(bytesApart(drawn, quiet) > 0, 'the fade drew nothing');
    assert.strictEqual(
      bytesApart(await hoverInPlace(result, el, 'away'), quiet),
      0,
      'not as it was',
    );
  },
);

metric(
  'a link made a flex row, its text in an anonymous box, takes its colour in place',
  async () => {
    // nextjs.org's "read more": the text of a flex container is in a box
    // the fix-up made, which takes what the link's style passes on
    const { result, node } = await render(
      '<style>body{margin:0} a{display:flex;justify-content:center;' +
        'color:#666666;background:#eeeeee} a:hover{color:#000000;' +
        'background:#dddddd}</style>' +
        '<a id="a" href="#x">Read more</a><p id="away">away</p>',
      300,
    );
    const el = view(node);
    const quiet = await snapshot(result, el);
    const drawn = await hoverInPlace(result, el, 'a');
    assert.ok(bytesApart(drawn, quiet) > 0, 'the hover drew nothing');
    assert.strictEqual(
      bytesApart(await hoverInPlace(result, el, 'away'), quiet),
      0,
      'not as it was',
    );
  },
);

metric(
  "a ::before and an ::after take their element's hover in place, and their own",
  async () => {
    const { result, node } = await render(
      '<style>body{margin:0} a{color:#0000ee} a:hover{color:#ff0000}' +
        ' a::after{content:" \\2192"}' +
        ' b::before{content:"* ";color:#888888} b:hover::before{color:#00aa00}' +
        ' i:hover::after{content:" !"}</style>' +
        '<p><a id="a" href="#x">a link</a></p>' +
        '<p><b id="b">bold</b></p><p><i id="i">italic</i></p>' +
        '<p id="away">away</p>',
      300,
    );
    const el = view(node);
    const quiet = await snapshot(result, el);
    // the arrow is the link's colour, which it inherits
    const link = await hoverInPlace(result, el, 'a');
    assert.ok(bytesApart(link, quiet) > 0, 'the link drew nothing');
    // the star is its own rule's, which tests its element's hover: the
    // element's style is what it was, and its `::before`'s is not
    const star = await hoverInPlace(result, el, 'b');
    assert.ok(bytesApart(star, quiet) > 0, 'the star drew nothing');
    assert.ok(bytesApart(star, link) > 0, 'the link kept its hover');
    // content a hover gives an element is a box to build
    const tree = treeOf(el);
    el.setHover(...pointIn(el, 'i'));
    const mark = await snapshot(result, el);
    assert.ok(treeOf(el) !== tree, 'a new box was restyled in place');
    assert.strictEqual(bytesApart(mark, await rebuilt(result, el)), 0);
  },
);

metric(
  'a custom property a hover sets is what the elements under it are styled with afterwards',
  async () => {
    // the card's hover changes nothing the card draws, only what `var()`
    // reads under it; a later move inside the card styles a link from its
    // parent's style, which has to be the one with the hovered value in it
    const { result, node } = await render(
      '<style>body{margin:0} .card{--c:#000000} .card:hover{--c:#ff0000}' +
        ' .x{color:var(--c)} a{color:var(--c);text-decoration:none}' +
        ' a:hover{text-decoration:underline}</style>' +
        '<div class="card" id="card"><p class="x" id="x">text, and ' +
        '<span id="s">a span with <a id="a" href="#x">a link</a></span></p>' +
        '</div><p id="away">away</p>',
      300,
    );
    const el = view(node);
    const quiet = await snapshot(result, el);
    await hoverInPlace(result, el, 'x');
    assert.strictEqual(colourOf(el, 'a'), '#ff0000');
    // without the rebuild between: the styles the first move left
    const tree = treeOf(el);
    el.setHover(...pointIn(el, 'away'));
    el.setHover(...pointIn(el, 'x'));
    el.setHover(...pointIn(el, 'a'));
    const drawn = await snapshot(result, el);
    assert.ok(treeOf(el) === tree, 'the document was built again');
    assert.strictEqual(colourOf(el, 'a'), '#ff0000', 'the link lost it');
    assert.strictEqual(bytesApart(drawn, await rebuilt(result, el)), 0);
    assert.strictEqual(
      bytesApart(await hoverInPlace(result, el, 'away'), quiet),
      0,
      'not as it was',
    );
  },
);

/** How many styles the cascade computes while `run` runs. */
async function stylesComputed(
  el: HtmlViewNode,
  run: () => Promise<unknown>,
): Promise<number> {
  const cascade = (el as unknown as { _cascade: Record<string, unknown> })
    ._cascade;
  const compute = cascade._computeStyle as (...args: unknown[]) => unknown;
  let n = 0;
  cascade._computeStyle = function (this: unknown, ...args: unknown[]) {
    n += 1;
    return compute.apply(this, args);
  };
  try {
    await run();
  } finally {
    delete cascade._computeStyle;
  }
  return n;
}

metric(
  'a hover that moves something builds the boxes again with the styles it did not reach kept',
  async () => {
    // bold text is another shape, so the document is built and laid out
    // again — but only the hovered paragraph's style is one to work out:
    // matching every element again was most of such a build
    const paragraphs = Array.from(
      { length: 200 },
      (_, i) =>
        `<div class="c"><p id="p${i}">Paragraph ${i} with <b id="b${i}">` +
        `bold</b> and <a id="a${i}" href="#${i}">a link</a>.</p></div>`,
    ).join('');
    const { result, node } = await render(
      '<style>body{margin:0} p{margin:0} a{color:#0000ee}' +
        ' .c:hover a{color:#ff0000} b{font-weight:normal}' +
        ' b:hover{font-weight:bold}</style>' +
        paragraphs,
      300,
    );
    const el = view(node);
    await snapshot(result, el);

    // onto a paragraph's link, in place: the card's link takes its colour
    await hoverInPlace(result, el, 'a3');
    // then onto the bold in the same card, which is built again, under a
    // card whose hover the styles kept around it still carry
    const tree = treeOf(el);
    let drawn: Uint8ClampedArray = new Uint8ClampedArray();
    const computed = await stylesComputed(el, async () => {
      el.setHover(...pointIn(el, 'b3'));
      drawn = await snapshot(result, el);
    });
    assert.ok(treeOf(el) !== tree, 'bold was restyled in place');
    assert.ok(
      computed > 0 && computed < 10,
      `${computed} styles were worked out for one hovered element`,
    );
    assert.strictEqual(colourOf(el, 'a3'), '#ff0000', 'the card lost it');
    assert.strictEqual(colourOf(el, 'a4'), '#0000ee');
    assert.strictEqual(
      bytesApart(drawn, await rebuilt(result, el)),
      0,
      'not as a build of every style draws it',
    );

    // and to another card's bold: both are styled again, and nothing else
    const again = treeOf(el);
    const next = await stylesComputed(el, async () => {
      el.setHover(...pointIn(el, 'b7'));
      drawn = await snapshot(result, el);
    });
    assert.ok(treeOf(el) !== again, 'bold was restyled in place');
    assert.ok(next < 20, `${next} styles were worked out for two cards`);
    assert.strictEqual(colourOf(el, 'a3'), '#0000ee');
    assert.strictEqual(colourOf(el, 'a7'), '#ff0000');
    assert.strictEqual(bytesApart(drawn, await rebuilt(result, el)), 0);
  },
);

metric(
  'a build that keeps styles does not keep them past a new cascade or a viewport they read',
  async () => {
    const { result, node } = await render(
      '<style>body{margin:0} p{margin:0;width:50vw;background:#cccccc}' +
        ' b{font-weight:normal} b:hover{font-weight:bold}</style>' +
        '<p id="p">Some <b id="b">bold</b> text</p><p id="q">more</p>',
      300,
    );
    const el = view(node);
    await snapshot(result, el);
    const width = () => (boxOf(el, 'q') as unknown as LaidBox).width;
    assert.strictEqual(width(), 150);
    // a hover asks for a build that keeps styles, and before it runs the
    // viewport narrows: `50vw` is a number in the style that was kept
    el.setHover(...pointIn(el, 'b'));
    await result.rerender(
      h(
        'box',
        { style: { width: 200, flexDirection: 'column' } },
        h(Html, {
          source: (el as unknown as { props: { source: string } }).props.source,
          partial: false,
          'data-testname': 'doc',
        }),
      ),
    );
    await snapshot(result, el);
    assert.strictEqual(width(), 100, 'a style kept from another viewport');
  },
);

metric(
  'a :hover in a :has() restyles where it is: the element that holds it, and its siblings',
  async () => {
    const { result, node } = await render(
      '<style>body{margin:0} a{color:#0000ee} .m{color:#000000}' +
        ' #box:has(a:hover) .m{color:#00aa00}' +
        ' #t:has(+ p a:hover){color:#aa0000}</style>' +
        '<div id="box"><p><a id="a" href="#x">a link</a></p>' +
        '<p class="m" id="m">marked</p></div>' +
        '<p id="t">title</p><p><a id="b" href="#y">another link</a></p>',
      300,
    );
    const el = view(node);
    const quiet = await snapshot(result, el);
    const tree = treeOf(el);
    const colour = (id: string) =>
      (boxOf(el, id) as unknown as { style: { color: string } }).style.color;

    el.setHover(...pointIn(el, 'a'));
    const inBox = await snapshot(result, el);
    assert.strictEqual(treeOf(el), tree, 'the document was built again');
    assert.notDeepStrictEqual(inBox, quiet, 'the hover drew nothing');
    assert.strictEqual(colour('m'), '#00aa00');
    assert.deepStrictEqual(inBox, await rebuilt(result, el));

    // to the link after the title: the box's mark back, the title marked
    const again = treeOf(el);
    el.setHover(...pointIn(el, 'b'));
    const after = await snapshot(result, el);
    assert.strictEqual(treeOf(el), again, 'the document was built again');
    assert.strictEqual(colour('m'), '#000000');
    assert.strictEqual(colour('t'), '#aa0000');
    assert.deepStrictEqual(after, await rebuilt(result, el));
  },
);

metric(
  'a :hover in a function in a :has() restyles what it can change, from a sibling and from above',
  async () => {
    const { result, node } = await render(
      '<style>body{margin:0} .p{color:#000000} .q{color:#000000}' +
        ' .p:has(+ .a:is(:hover)){color:#aa0000}' +
        ' .q:has(.b:is(.x:hover .b)){color:#00aa00}</style>' +
        '<p class="p" id="p">title</p><p class="a" id="a">next</p>' +
        '<section class="x" id="x" style="padding:24px 0">' +
        '<p class="q" id="q"><b class="b">held</b></p></section>' +
        '<p id="away">away</p>',
      300,
    );
    const el = view(node);
    await snapshot(result, el);
    const colour = (id: string) =>
      (boxOf(el, id) as unknown as { style: { color: string } }).style.color;
    el.setHover(...pointIn(el, 'a'));
    await snapshot(result, el);
    assert.strictEqual(colour('p'), '#aa0000', 'the sibling hovered');
    // on the section's own padding, so that the `.q` is no ancestor of
    // what the pointer is over
    const section = boxOf(el, 'x');
    el.setHover(section.x + 2, section.y + 2);
    await snapshot(result, el);
    assert.strictEqual(colour('p'), '#000000', 'the sibling left');
    assert.strictEqual(colour('q'), '#00aa00', 'what is above it hovered');
    el.setHover(...pointIn(el, 'away'));
    await snapshot(result, el);
    assert.strictEqual(colour('q'), '#000000', 'what is above it left');
  },
);

metric('a shape a <use> copies is hovered while its <use> is', async () => {
  // SVG 2, 5.5.3 (WPT's svg/interact/use-instance-hover): each copy on its
  // own, and none of the other copies of the shape
  const { result, node } = await render(
    '<style>body{margin:0} svg{display:block}' +
      ' rect{fill:#ff0000;width:20px;height:20px}' +
      ' rect:hover{fill:#00aa00}</style>' +
      '<svg width="100" height="30"><defs><rect id="r"/></defs>' +
      '<use href="#r"/><use href="#r" x="40"/></svg>',
    200,
  );
  const el = view(node);
  await snapshot(result, el);
  const { abs } = el as unknown as DrawnNode;
  const both = async (one: string, two: string, message: string) => {
    await snapshot(result, el);
    for (const [x, colour] of [
      [10, one],
      [50, two],
    ] as const) {
      await expectPixel(result.ctx, abs.x + x, abs.y + 10, colour, { message });
    }
  };
  await both('#ff0000', '#ff0000', 'at rest');
  el.setHover(abs.x + 10, abs.y + 10);
  await both('#00aa00', '#ff0000', 'the first hovered');
  el.setHover(abs.x + 50, abs.y + 10);
  await both('#ff0000', '#00aa00', 'the second hovered');
  el.clearHover();
  await both('#ff0000', '#ff0000', 'the pointer gone');
});

metric(
  'a hover that repaints a shape in a drawing restyles it where it is',
  async () => {
    // `a:hover svg path { fill }`: the rule's subject is in an inline
    // `<svg>`, which has one box for all of it, so no style of the link's or
    // of the drawing's changes with the pointer — what the rules give its
    // shapes does (`Cascade.shapeStyles`), and the drawing is painted again.
    const icon = (id: string) =>
      `<svg id="${id}" width="20" height="20"><rect width="10" height="20"/>` +
      '<rect class="d" x="10" width="10" height="20" fill="#0000ff"/></svg>';
    const { result, node } = await render(
      '<style>body{margin:0} svg{display:block} a{display:block;width:60px}' +
        ' a:hover svg rect{fill:#ff0000} a:hover .d{fill:#00aa00}' +
        ' .t{color:#ff00ff} .t:hover{color:#00aa00}' +
        ' .t rect{fill:color-mix(in srgb, currentColor, currentColor)}' +
        ' b{font-weight:normal} b:hover{font-weight:bold}</style>' +
        `<a id="a" href="#x">${icon('i')}</a>` +
        `<a id="o" href="#y">${icon('j')}</a>` +
        `<div class="t" id="t">${icon('k')}</div>` +
        // the pointer leaves for `#w`: the paragraph's middle is `<b>` in
        // some faces, and a bold `<b>` builds the document again
        '<p id="q"><span id="w">A paragraph with</span> <b id="b">bold</b>' +
        ' in it.</p>',
      300,
    );
    const el = view(node);
    const quiet = await snapshot(result, el);
    const { abs } = el as unknown as DrawnNode;
    const pixel = (x: number, y: number, colour: string, message: string) =>
      expectPixel(result.ctx, abs.x + x, abs.y + y, colour, { message });
    await pixel(5, 10, '#000000', 'no rule yet');
    await pixel(15, 10, '#0000ff', 'its own attribute');
    await pixel(5, 50, '#ff00ff', "the drawing's colour");

    const hovered = await hoverInPlace(result, el, 'i');
    assert.ok(bytesApart(hovered, quiet) > 0, 'the hover drew nothing');
    await pixel(5, 10, '#ff0000', 'the hovered link, any shape');
    await pixel(15, 10, '#00aa00', 'and the one a closer rule names');
    await pixel(5, 30, '#000000', 'the other link is as it was');

    // to the other link, and off both
    await hoverInPlace(result, el, 'j');
    await pixel(5, 10, '#000000', 'the link the pointer left');
    await pixel(15, 10, '#0000ff', 'and its other shape');
    await pixel(5, 30, '#ff0000', 'the one it went to');
    // a drawing whose own colour the hover changes, which its shapes read
    await hoverInPlace(result, el, 'k');
    await pixel(5, 30, '#000000', 'the second link, left');
    await pixel(5, 50, '#00aa00', 'currentColor, hovered');
    const left = await hoverInPlace(result, el, 'w');
    assert.strictEqual(bytesApart(left, quiet), 0, 'not as it was before');

    // A hover that moves something builds the boxes again, and each
    // drawing's shapes are asked for again as its new box is painted.
    await hoverInPlace(result, el, 'i');
    const tree = treeOf(el);
    el.setHover(...pointIn(el, 'b'));
    const bold = await snapshot(result, el);
    assert.ok(treeOf(el) !== tree, 'bold was restyled in place');
    await pixel(5, 10, '#000000', 'the link the pointer left, built again');
    await pixel(5, 50, '#ff00ff', 'a drawing the move did not reach');
    assert.strictEqual(bytesApart(bold, await rebuilt(result, el)), 0);
  },
);

metric(
  "a hover reaches a sprite's icon through what its <use> hands the copy",
  async () => {
    // A copy's tree has nothing above what the `<use>` names (SVG 2,
    // 5.5.3), so `a:hover .p` never reaches a sprite's shape, hovered or
    // not, as in Chrome. What the copy inherits from the `<use>` does, and
    // the `<use>` is in the drawing the hovered link holds.
    const { result, node } = await render(
      '<style>body{margin:0} svg{display:block} a{display:block;width:60px}' +
        ' a:hover .p{fill:#ff0000} .q{fill:inherit} a:hover use{fill:#00aa00}' +
        '</style><svg style="display:none"><symbol id="s" viewBox="0 0 20 20">' +
        '<rect class="p" width="10" height="20" fill="#000000"/>' +
        '<rect class="q" x="10" width="10" height="20"/></symbol></svg>' +
        '<a id="a" href="#x"><svg width="20" height="20"><use href="#s"/></svg></a>' +
        '<p id="w">elsewhere</p>',
      300,
    );
    const el = view(node);
    const quiet = await snapshot(result, el);
    const { abs } = el as unknown as DrawnNode;
    const pixel = (x: number, y: number, colour: string, message: string) =>
      expectPixel(result.ctx, abs.x + x, abs.y + y, colour, { message });
    await pixel(5, 10, '#000000', 'not hovered');
    await pixel(15, 10, '#000000', 'nothing to inherit yet');

    const hovered = await hoverInPlace(result, el, 'a');
    assert.ok(bytesApart(hovered, quiet) > 0, 'the hover drew nothing');
    await pixel(
      5,
      10,
      '#000000',
      "a rule of the link's for the sprite's shape",
    );
    await pixel(15, 10, '#00aa00', 'what the copy inherits from the <use>');
    const left = await hoverInPlace(result, el, 'w');
    assert.strictEqual(bytesApart(left, quiet), 0, 'not as it was before');
  },
);

metric(
  'a hover waits for a scroll to stop, and follows a move of the pointer at once',
  async (t) => {
    // Core asks what is under a still pointer after every frame that moved
    // the content (react-x11#793), which while a document scrolls is every
    // frame: a restyle a frame, and on a page whose hover moves something,
    // the boxes built again a frame — 4 frames a second where 52 were drawn
    // with the pointer off the page. The hover is held until the content
    // has been still a tenth of a second, as a browser holds its own.
    const clock = holdClock(t, hoverClock);
    const rows = Array.from(
      { length: 40 },
      (_, i) => `<p id="r${i}">row ${i}</p>`,
    ).join('');
    const pane = React.createRef<
      DrawnNode & { scrollTo(to: { y: number }): void }
    >();
    await renderX11(
      h(
        'box',
        { ref: pane, style: { width: 400, height: 200, overflow: 'scroll' } },
        h(Html, {
          source:
            '<style>body{margin:0} p{margin:0;height:40px}' +
            ` p:hover{background:#ffff00}</style>${rows}`,
          partial: false,
          'data-testname': 'doc',
        }),
      ),
      { width: 440, height: 240, fonts: FONTS! },
    );
    await act();
    const el = view(screen.getByTestName('doc') as DrawnNode);
    const hovered = () =>
      (el as unknown as { _hovered: { attribs: { id?: string } }[] })
        ._hovered[0]?.attribs.id;
    const under = () => {
      const { abs } = pane.current!;
      return el.elementAtPoint(abs.x + abs.width / 2, abs.y + abs.height / 2)
        ?.attribs.id;
    };
    const frames = async (n: number) => {
      for (let i = 0; i < n; i += 1) await clock.frame();
    };

    // the pointer to the middle of the pane, over the third row
    fireEvent.mouseMove(pane.current!, { dx: 0, dy: 0 });
    await waitFor(() => assert.strictEqual(hovered(), 'r2'));
    assert.ok(!clock.pending, 'a move of the pointer waited');

    // two rows scroll by under it: it is over the fifth, which is not
    // hovered until the scroll has stopped
    await act(async () => pane.current!.scrollTo({ y: 80 }));
    assert.strictEqual(under(), 'r4');
    assert.strictEqual(hovered(), 'r2', 'the hover followed the scroll');
    assert.ok(clock.pending, 'nothing waits to ask again');

    // and two more before the tenth of a second is up, which puts it off
    await frames(3);
    await act(async () => pane.current!.scrollTo({ y: 160 }));
    await frames(4);
    assert.strictEqual(hovered(), 'r2', 'asked while the content moved');
    await frames(3);
    assert.strictEqual(hovered(), 'r6', 'not asked once it had stopped');
    assert.ok(!clock.pending, 'a timer left running');

    // held again by another scroll, a move of the pointer is answered
    await act(async () => pane.current!.scrollTo({ y: 240 }));
    assert.strictEqual(hovered(), 'r6');
    fireEvent.mouseMove(pane.current!, { dx: 0, dy: 40 });
    await waitFor(() => assert.strictEqual(hovered(), 'r9'));
    assert.ok(!clock.pending, 'the held hover outlived the move');

    // and one that leaves takes what it held with it
    await act(async () => pane.current!.scrollTo({ y: 320 }));
    assert.ok(clock.pending);
    fireEvent.mouseMove(pane.current!, { dx: 210, dy: 0 });
    await waitFor(() => assert.strictEqual(hovered(), undefined));
    assert.ok(!clock.pending, 'a hover held for a pointer that left');
  },
);

metric(
  'a pseudo-element is its element to the pointer, so a box its hover slides down the cable it hangs from keeps the hover',
  async (t) => {
    // The Zen Garden's "Steel" (219) hangs each panel from a cable, a
    // `::before` 600px tall above it, and slides the panel down the cable
    // on `:hover`. A browser hits a pseudo-element as its element (CSSOM
    // View 5, `elementFromPoint`), so the pointer stays over the panel's
    // cable and the panel stays hovered. Here the cable named nothing: a
    // tenth of a second after the panel left the pointer, core asked again
    // what was under it, the hover went, the panel slid back under the
    // pointer, and round again.
    const clock = holdClock(t, hoverClock);
    const { node } = await render(
      '<style>body{margin:0} #h{position:absolute;top:160px;left:40px;' +
        'width:200px;height:40px;background:#c33;transform:scale(.8)}' +
        '#h::before{content:"";position:absolute;left:0;top:-150px;' +
        'width:200px;height:150px;z-index:-1;background:#33c}' +
        '#h:hover{top:260px}</style><div id="h"></div>',
      300,
    );
    const el = view(node);
    const abs = (node as unknown as DrawnNode).abs;
    const id = (x: number, y: number) =>
      el.elementAtPoint(abs.x + x, abs.y + y)?.attribs.id;
    assert.strictEqual(id(140, 180), 'h', 'its own box');
    assert.strictEqual(id(140, 100), 'h', 'its ::before, above it');
    assert.strictEqual(id(140, 5), undefined, 'and nothing past that');

    const hovered = () =>
      (el as unknown as { _hovered: { attribs: { id?: string } }[] })
        ._hovered[0]?.attribs.id;
    const top = () =>
      (boxOf(el, 'h') as unknown as { style: ComputedStyle }).style.top;
    await act(async () => {
      fireEvent.mouseMove(node, {
        dx: 140 - abs.width / 2,
        dy: 180 - abs.height / 2,
      });
    });
    await waitFor(() => assert.strictEqual(hovered(), 'h'));
    assert.strictEqual(top(), 260, 'it slid down, off the pointer');
    // core asks again at the point the pointer stayed at, the content
    // having moved under it (react-x11#793) — a move to that same point —
    // and the document answers once it has been still a tenth of a second
    const doc = el as unknown as {
      _pointerAt: { x: number; y: number };
      defaultMouseMove(ev: { x: number; y: number }): void;
    };
    await act(async () => doc.defaultMouseMove({ ...doc._pointerAt }));
    assert.ok(clock.pending, 'asked again');
    for (let i = 0; i < 10; i += 1) await clock.frame();
    assert.strictEqual(hovered(), 'h', 'over its cable, it is still hovered');
    assert.strictEqual(top(), 260, 'and it stays down');
  },
);

/** Moves the pointer to a logical window point over `node`'s window. */
function movePointer(node: DrawnNode, x: number, y: number): void {
  const { abs } = node;
  fireEvent.mouseMove(node, {
    dx: x - (abs.x + abs.width / 2),
    dy: y - (abs.y + abs.height / 2),
  });
}

/** The ids of what the document hovers, and of each hover the cascade is
 *  told of from here on. */
function watchHover(el: HtmlViewNode) {
  const ids = (list: Iterable<DocElement>) =>
    [...list].map((e) => e.attribs.id).filter(Boolean);
  const cascade = (
    el as unknown as {
      _cascade: { setPointer(p: { hovered: Set<DocElement> }): void };
    }
  )._cascade;
  const told: string[][] = [];
  const setPointer = cascade.setPointer.bind(cascade);
  cascade.setPointer = (p) => {
    told.push(ids(p.hovered));
    setPointer(p);
  };
  return {
    told,
    hovered: () => ids((el as unknown as { _hovered: DocElement[] })._hovered),
  };
}

metric(
  "the pointer over a field's widget hovers the field and all around it, until it leaves the <Html>",
  async () => {
    // A field is a widget of core's mounted beside the document, so core
    // told the document the pointer had left it as the pointer went onto
    // one, and the widget's moves were none of the document's:
    // `input:hover` never matched, and a card's `:hover` went off as the
    // pointer went from the card onto its field. A browser hovers both.
    const { node } = await render(
      '<style>body{margin:0} #card{padding:20px} #card:hover{color:blue}' +
        ' input:hover{color:red}</style>' +
        '<div id="card"><p id="p">a card</p><input id="f"></div>' +
        '<p id="out">after it</p>',
      300,
    );
    const el = view(node);
    await act();
    const drawn = el as unknown as DrawnNode;
    const field = screen.all((n) => n.kind === 'textinput')[0] as DrawnNode;
    assert.ok(field, 'the field has a widget');
    const colour = (id: string) =>
      el.computedStyle(findById(el.document, id)!)?.color;
    const { told, hovered } = watchHover(el);
    const unhovered = colour('f');

    movePointer(drawn, ...pointIn(el, 'p'));
    await act();
    await waitFor(() =>
      assert.ok(hovered().includes('card'), 'the card, over its text'),
    );
    assert.strictEqual(colour('card'), 'rgb(0, 0, 255)');
    assert.strictEqual(colour('f'), unhovered, 'and not its field');

    told.length = 0;
    fireEvent.mouseMove(field);
    await act();
    await waitFor(() =>
      assert.ok(hovered().includes('f'), 'the field, over its widget'),
    );
    assert.deepStrictEqual(hovered(), ['f', 'card'], 'and all around it');
    assert.strictEqual(colour('f'), 'rgb(255, 0, 0)');
    assert.strictEqual(colour('card'), 'rgb(0, 0, 255)');
    assert.ok(
      told.length && told.every((ids) => ids.includes('card')),
      `the card stayed hovered on the way: ${JSON.stringify(told)}`,
    );

    // back onto what the document draws, past the card
    movePointer(drawn, ...pointIn(el, 'out'));
    await act();
    await waitFor(() => assert.deepStrictEqual(hovered(), ['out']));
    assert.strictEqual(colour('f'), unhovered, 'the field, left');

    fireEvent.mouseMove(field);
    await act();
    await waitFor(() =>
      assert.ok(hovered().includes('f'), 'the field, over its widget again'),
    );
    // and off the `<Html>` altogether, beside it in the window
    movePointer(drawn, drawn.abs.x + drawn.abs.width + 20, drawn.abs.y + 10);
    await act();
    await waitFor(() =>
      assert.deepStrictEqual(hovered(), [], 'nothing, once it has left'),
    );
    assert.strictEqual(colour('f'), unhovered);
    assert.notStrictEqual(colour('card'), 'rgb(0, 0, 255)');
  },
);

metric(
  'a field a scroll brings under a still pointer is hovered once the scroll stops',
  async (t) => {
    // Core asks what is under the pointer again after a frame that moved
    // the content (react-x11#793). Where a scroll brings a field's widget
    // under it, the document hears only that the pointer left what it
    // draws, with no move after it, and asks again once the content has
    // been still, as for any other element a scroll brings there.
    const clock = holdClock(t, hoverClock);
    const rows = (from: number, n: number) =>
      Array.from(
        { length: n },
        (_, i) => `<p id="r${from + i}">row ${from + i}</p>`,
      ).join('');
    const pane = React.createRef<
      DrawnNode & { scrollTo(to: { y: number }): void }
    >();
    await renderX11(
      h(
        'box',
        { ref: pane, style: { width: 400, height: 200, overflow: 'scroll' } },
        h(Html, {
          source:
            '<style>body{margin:0} p{margin:0;height:40px}' +
            ' p:hover{background:#ffff00} input{display:block;margin:0;' +
            'box-sizing:border-box;width:100%;height:40px}' +
            ' input:hover{color:red}' +
            `</style>${rows(0, 12)}<input id="f">${rows(12, 10)}`,
          partial: false,
          'data-testname': 'doc',
        }),
      ),
      { width: 440, height: 240, fonts: FONTS! },
    );
    await act();
    const el = view(screen.getByTestName('doc') as DrawnNode);
    const { hovered } = watchHover(el);

    // the middle of the pane, over the third row
    fireEvent.mouseMove(pane.current!, { dx: 0, dy: 0 });
    await waitFor(() => assert.deepStrictEqual(hovered(), ['r2']));
    // the field, 480px down, scrolled under it
    await act(async () => pane.current!.scrollTo({ y: 400 }));
    const field = screen.all((n) => n.kind === 'textinput')[0] as DrawnNode;
    const { abs } = pane.current!;
    const middle = abs.y + abs.height / 2;
    const centre = abs.x + abs.width / 2;
    assert.ok(
      field.abs.y <= middle &&
        middle < field.abs.y + field.abs.height &&
        field.abs.x <= centre &&
        centre < field.abs.x + field.abs.width,
      'the widget is under the pointer',
    );
    assert.ok(clock.pending, 'asked again once still');
    for (let i = 0; i < 10; i += 1) await clock.frame();
    assert.deepStrictEqual(hovered(), ['f'], 'the field, under its widget');
    assert.ok(!clock.pending, 'a timer left running');
  },
);

metric(
  "the pointer in a frame's mount hovers the <iframe> and all around it",
  async () => {
    // what the host mounts for a frame is beside the document as a widget
    // is, and a browser hovers the `<iframe>` while the pointer is in it
    const { node } = await render(
      '<style>body{margin:0} #wrap{padding:20px} #wrap:hover{color:blue}' +
        ' iframe:hover{color:red}</style>' +
        '<div id="wrap"><p id="p">a frame</p>' +
        '<iframe id="fr" width="120" height="60"></iframe></div>',
      300,
      {
        renderEmbedded: () =>
          h('box', {
            'data-testname': 'in-fr',
            style: { flexGrow: 1, backgroundColor: '#ff0000' },
          }),
      },
    );
    const el = view(node);
    await act();
    const drawn = el as unknown as DrawnNode;
    const { told, hovered } = watchHover(el);

    movePointer(drawn, ...pointIn(el, 'p'));
    await act();
    await waitFor(() =>
      assert.ok(hovered().includes('wrap'), 'the wrapper, over its text'),
    );
    told.length = 0;
    fireEvent.mouseMove(screen.getByTestName('in-fr') as DrawnNode);
    await act();
    await waitFor(() =>
      assert.ok(hovered().includes('fr'), 'the frame, over its mount'),
    );
    assert.deepStrictEqual(hovered(), ['fr', 'wrap']);
    assert.ok(
      told.length && told.every((ids) => ids.includes('wrap')),
      `the wrapper stayed hovered on the way: ${JSON.stringify(told)}`,
    );
    movePointer(drawn, drawn.abs.x + drawn.abs.width + 20, drawn.abs.y + 10);
    await act();
    await waitFor(() =>
      assert.deepStrictEqual(hovered(), [], 'nothing, once it has left'),
    );
  },
);

metric(
  "the cursor under the pointer is the document's: a link's pointer, text's I-beam",
  async () => {
    // what core asks a drawn element for as the pointer moves (`cursorAt`,
    // react-x11#757), in device pixels — at a scale of 1, the window's
    const { node } = await render(
      '<style>body{margin:0} .m{cursor:move} .u{cursor:url(x.cur)}' +
        '.f{cursor:url(x.cur) 2 3, -webkit-image-set(url(y.png) 1x), grab}' +
        '.b{cursor:help} .b{cursor:bogus}</style>' +
        '<p><span id="t">plain text here</span></p>' +
        '<p><a id="a" href="#x">a <b id="ab">link</b></a></p>' +
        '<p><span class="m" id="m">moving</span></p>' +
        '<p><span class="u" id="u">unloaded</span></p>' +
        '<p><span class="f" id="f">falling back</span></p>' +
        '<p><span class="b" id="b">bogus</span></p>' +
        '<div id="e" style="height:40px"></div>',
      300,
    );
    const el = view(node);
    const at = (id: string) => el.cursorAt(...pointIn(el, id));
    assert.strictEqual(at('a'), 'pointer');
    assert.strictEqual(at('ab'), 'pointer', "and the link's own elements");
    assert.strictEqual(at('t'), 'text');
    assert.strictEqual(at('m'), 'move');
    // an image with no keyword after it is no cursor, and the declaration
    // is dropped (CSS UI 4, 5.1), as is a keyword there is none of
    assert.strictEqual(at('u'), 'text', 'a cursor it cannot load');
    assert.strictEqual(at('f'), 'grab', 'the keyword images fall back on');
    assert.strictEqual(at('b'), 'help', 'the cursor before one it has not');
    assert.strictEqual(at('e'), 'default', 'and over nothing, the arrow');
  },
);

metric(
  'over a link the window shows the pointer, and over text the I-beam',
  async () => {
    // end to end: core asks the element as the pointer moves over it, and
    // puts what it names on the window
    const { node } = await render(
      '<style>body{margin:0}</style>' +
        '<p><span id="t">plain text here</span></p>' +
        '<p><a id="a" href="#x">a link</a></p>' +
        '<div id="e" style="height:40px"></div>',
      300,
    );
    const el = view(node);
    await act();
    const drawn = el as unknown as DrawnNode;
    const wnd = (
      drawn as unknown as {
        root: { window: { setCursor(name: string | null): void } };
      }
    ).root.window;
    const shown: (string | null)[] = [];
    const set = wnd.setCursor.bind(wnd);
    wnd.setCursor = (name) => {
      shown.push(name);
      set(name);
    };
    // each step changes the cursor, which is when core sets one
    const over = async (id: string) => {
      const before = shown.length;
      const [x, y] = pointIn(el, id);
      const { abs } = drawn;
      fireEvent.mouseMove(drawn, {
        dx: x - (abs.x + abs.width / 2),
        dy: y - (abs.y + abs.height / 2),
      });
      await act();
      // with a message: without one, a failed `assert.ok` on Node 20 parses
      // its file again to quote the expression — seconds a try in one
      // this long, so the first try (the motion lands an `act()` later) ran the
      // wait past its deadline
      await waitFor(() => assert.ok(shown.length > before, 'a new cursor'));
      return shown.at(-1);
    };
    assert.strictEqual(await over('a'), 'pointer');
    assert.strictEqual(await over('t'), 'text');
    // not the I-beam a selectable surface defaults to, which is where a
    // null from the element falls through to
    assert.strictEqual(await over('e'), 'default');
    assert.strictEqual(await over('a'), 'pointer');
  },
);

metric(
  'a link past the box its page overflows is found, and one a box clips away is not',
  async () => {
    // `html, body { height: 100% }` makes both one viewport tall and the
    // page overflow them: a hit test that went into a box only where its
    // own rectangle was found nothing below the first screen — a scrolled
    // Wikipedia article lit no link at all
    const { node } = await render(
      '<html><head><style>html, body { height: 100%; margin: 0 }' +
        ' .clip { height: 20px; overflow: hidden }</style></head><body>' +
        '<div style="height:700px">tall</div>' +
        '<p><a id="below" href="#b">below the first screen</a></p>' +
        '<div class="clip"><div style="height:20px">top</div>' +
        '<a id="hidden" href="#h">clipped away</a></div></body></html>',
      300,
    );
    const el = view(node);
    await act();
    assert.strictEqual(el.hrefAtPoint(...pointIn(el, 'below')), '#b');
    assert.strictEqual(el.hrefAtPoint(...pointIn(el, 'hidden')), null);
  },
);

metric(
  'a float hanging over the next block is what is under the pointer there',
  async () => {
    // a float is painted after the in-flow blocks around it (CSS 2.1
    // Appendix E): an infobox floated out of a short section, over the
    // next one, keeps its links — and a `position: relative` article
    // around both puts them in one context rather than one layer
    const { node } = await render(
      '<div style="position:relative">' +
        '<div><div style="float:right;width:120px;height:200px">' +
        '<p style="margin:150px 0 0"><a id="f" href="#f">in the float</a></p>' +
        '</div>short</div>' +
        '<div id="next" style="height:300px">the next section</div></div>',
      300,
    );
    const el = view(node);
    await act();
    const link = el.elementRect(findById(el.document, 'f')!)!;
    const next = el.elementRect(findById(el.document, 'next')!)!;
    assert.ok(link.y > next.y, 'the link hangs over the next section');
    assert.strictEqual(el.hrefAtPoint(...pointIn(el, 'f')), '#f');
  },
);

metric(
  'a positioned link escapes the clip of a box its containing block is outside of',
  async () => {
    // the Zen Garden's archive links: absolute `<li>`s in an `overflow:
    // hidden` list with no height of its own, positioned in the box around
    // it — which the list's clip does not reach (CSS 2.1 11.1.1)
    const { node } = await render(
      '<style>body{margin:0}</style>' +
        '<div style="position:relative;height:100px">' +
        '<ul style="overflow:hidden;margin:0;padding:0">' +
        '<li style="position:absolute;top:20px;left:0;list-style:none">' +
        '<a id="out" href="#out">escapes</a></li></ul>' +
        '<div style="position:relative;height:10px;overflow:hidden">' +
        '<a id="in" href="#in" style="position:absolute;top:40px">clipped</a>' +
        '</div></div>',
      300,
    );
    const el = view(node);
    await act();
    assert.strictEqual(el.hrefAtPoint(...pointIn(el, 'out')), '#out');
    assert.strictEqual(
      el.cursorAt(...pointIn(el, 'out')),
      'pointer',
      'and shows the pointer',
    );
    // positioned in the box that clips it: gone past its edge
    assert.strictEqual(el.hrefAtPoint(...pointIn(el, 'in')), null);

    // and one positioned inside the clip stays clipped where an escaping
    // one takes the clip's reach over it
    const { node: second } = await render(
      '<style>body{margin:0}</style>' +
        '<div style="position:relative;height:100px">' +
        '<div style="overflow:hidden;height:10px">' +
        '<div style="position:relative">' +
        '<a id="under" href="#under" style="position:absolute;top:40px">' +
        'clipped</a></div>' +
        '<a id="over" href="#over" style="position:absolute;top:30px;' +
        'left:0;width:200px;height:50px"></a>' +
        '</div></div>',
      300,
    );
    const el2 = view(second);
    await act();
    assert.strictEqual(
      el2.hrefAtPoint(...pointIn(el2, 'under')),
      '#over',
      'the escaping link over it, not it',
    );
  },
);

metric(
  'of two positioned boxes over a point, the one with the higher z-index is under the pointer',
  async () => {
    // the Zen Garden's `›`, `z-index: 3`, over the bar the "View All
    // Designs" link fills, which comes after it in the document
    const { node } = await render(
      '<style>body{margin:0}</style>' +
        '<div style="position:relative;height:60px">' +
        '<a id="top" href="#top" style="position:absolute;left:0;top:0;' +
        'width:100px;height:40px;z-index:3"></a>' +
        '<div style="position:absolute;left:0;top:0;width:200px;height:40px">' +
        '</div></div>',
      300,
    );
    const el = view(node);
    await act();
    assert.strictEqual(el.hrefAtPoint(...pointIn(el, 'top')), '#top');
  },
);

test('a block an inline box broke around, painted in a layer under its flow, is the inline box under the pointer', async () => {
  // The inline box's fragment around the block is painted in the flow it
  // is in, over a block `z-index: -1` painted under that flow: the point
  // is the link's, as Blink's block-in-inline has it, where it was the
  // section's, with the layer's order (WPT's
  // css/CSS2/normal-flow/block-in-inline-hittest-relpos-zindex)
  const { node } = await render(
    '<style>body{margin:0}.t{width:100px;height:10px;background:blue}</style>' +
      '<section id="s1"><a id="a1" href="#"><div id="t1" class="t" ' +
      'style="position:relative;z-index:-1"></div></a></section>' +
      '<section id="s2"><a id="a2" href="#"><div id="t2" class="t" ' +
      'style="position:relative;z-index:1"></div></a></section>',
  );
  const el = view(node);
  const { abs } = el as unknown as DrawnNode;
  const at = (x: number, y: number) =>
    el.elementAtPoint(abs.x + x, abs.y + y)?.attribs.id;
  assert.strictEqual(at(50, 5), 'a1', 'the link, over the layer under it');
  assert.strictEqual(at(50, 15), 't2', 'and a layer over it itself');
});

test('a point in the margin of a block an inline box broke around is the inline box', async () => {
  // The block is in the inline box, which has a fragment around it across
  // the box it is in (CSS 2.1 9.2.1.1, as Blink and Gecko hit it); the
  // point was the `<body>`'s (WPT's
  // css/CSS2/normal-flow/block-in-inline-hittest-margin)
  const { node } = await render(
    '<style>body{margin:0}#t{width:100px;height:100px;margin:100px}</style>' +
      '<a id="a" href="#"><div id="t"></div></a><p id="p">after</p>',
  );
  const el = view(node);
  const { abs } = el as unknown as DrawnNode;
  const at = (x: number, y: number) =>
    el.elementAtPoint(abs.x + x, abs.y + y)?.attribs.id;
  assert.strictEqual(at(80, 150), 'a', 'in its left margin');
  assert.strictEqual(at(350, 150), 'a', 'across from it');
  assert.strictEqual(at(150, 150), 't', 'and the block itself');
});

test('what a box clips is under no point past the curve of its corners', async () => {
  // CSS Backgrounds 3, 5.3: `overflow` clips to the padding edge's curve, so
  // neither the child there nor the text in it is drawn (WPT's css-overflow
  // hit-test-stacking-context-parent-border-radius), and what the clip cuts
  // under the border is the border's. The clip was a rectangle
  const { node } = await render(
    '<style>body{margin:0}#p{width:100px;height:100px;overflow:hidden}' +
      '#c{height:100px}</style>' +
      '<div id="w"><div id="p" style="border-radius:50%">' +
      '<div id="c"></div></div></div>' +
      '<div id="q" style="width:80px;height:80px;overflow:hidden;' +
      'border:10px solid"><div id="d" style="margin:-10px;height:100px">' +
      '</div></div>',
  );
  const el = view(node);
  const { abs } = el as unknown as DrawnNode;
  const at = (x: number, y: number) =>
    el.elementAtPoint(abs.x + x, abs.y + y)?.attribs.id ?? null;
  assert.strictEqual(at(5, 5), 'w', 'off the top left of the circle');
  assert.strictEqual(at(27, 95), 'w', 'and off its bottom left');
  assert.strictEqual(at(32, 90), 'c', 'inside the curve');
  assert.strictEqual(at(50, 150), 'd', 'in the padding box');
  assert.strictEqual(at(5, 150), 'q', 'on the border over what is cut');
});

test("a button's corners are its own to the pointer in its native look, and rounded off where the page styles it", async () => {
  // a browser's native button is a rectangle to the pointer, where the
  // palette rounds one's corners (WPT's video-stacking-hit-test)
  const size = 'position:absolute;top:0;width:60px;height:40px';
  const { node } = await render(
    `<style>body{margin:0}</style><button id="n" style="${size};left:0">a</button>` +
      `<button id="s" style="${size};left:80px;background:lime;border-radius:20px">b</button>`,
  );
  const el = view(node);
  const { abs } = el as unknown as DrawnNode;
  const at = (x: number, y: number) =>
    el.elementAtPoint(abs.x + x, abs.y + y)?.attribs.id ?? null;
  assert.strictEqual(at(0, 0), 'n');
  assert.strictEqual(at(81, 1), null);
  assert.strictEqual(at(110, 20), 's');
});

test("a point in an inline box's padding is its own, but where a corner rounds off", async () => {
  // WPT's css-break hit-test-inline-fragmentation-with-border-radius: a
  // fragment is a border box on each line, its corners rounded where the
  // box starts and ends. Only the words were the inline box's
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div id="d" style="font-size:20px;line-height:80px">' +
      '<a id="a" style="padding:20px;border-radius:20px">one<br>two</a>' +
      '</div>',
  );
  const el = view(node);
  const { abs } = el as unknown as DrawnNode;
  const at = (x: number, y: number) =>
    el.elementAtPoint(abs.x + x, abs.y + y)?.attribs.id ?? null;
  const rects = el.elementRects(boxOf(el, 'a').el as DocElement)!;
  assert.strictEqual(rects.length, 2, 'a fragment on each line');
  const [one, two] = rects.map((r) => ({
    left: r.x - abs.x,
    top: r.y - abs.y,
    right: r.x - abs.x + r.width,
    bottom: r.y - abs.y + r.height,
  }));
  assert.strictEqual(at(one.left + 10, one.top + 30), 'a', 'its left padding');
  assert.strictEqual(at(one.left + 30, one.top + 4), 'a', 'over its words');
  assert.strictEqual(at(one.left + 2, one.top + 2), 'd', 'off its start');
  assert.strictEqual(at(one.right - 2, one.top + 2), 'a', 'it goes on there');
  assert.strictEqual(at(two.left + 2, two.bottom - 2), 'a', 'from the first');
  assert.strictEqual(at(two.right - 2, two.bottom - 2), 'd', 'off its end');
  assert.strictEqual(at(two.right + 5, two.top + 30), 'd', 'and past it');
});

test('a point in an anonymous table cell is the element the cell is made in', async () => {
  // Chrome's answers, which Firefox and Safari share
  const inner = '<div id="i" style="width:20px;height:20px"></div>';
  const row = `<div id="r" style="display:table-row">${inner}</div>`;
  const group = (html: string) =>
    `<div id="g" style="display:table-row-group">${html}</div>`;
  for (const [html, spacing, points] of [
    [row, 0, { '10,10': 'i', '50,10': 'r' }],
    [group(inner), 0, { '10,10': 'i', '50,10': 'g' }],
    [group(row), 0, { '10,10': 'i', '50,10': 'r' }],
    [inner, 0, { '10,10': 'i', '50,10': 't' }],
    // and the room between cells is the table's
    [row, 10, { '5,5': 't', '15,15': 'i', '50,15': 'r', '50,5': 't' }],
  ] as const) {
    const { node } = await render(
      '<style>body{margin:0}</style><div id="t" style="display:table;' +
        `width:100px;border-spacing:${spacing}px">${html}</div>`,
    );
    const el = view(node);
    for (const [at, id] of Object.entries(points)) {
      const [x, y] = at.split(',').map(Number);
      const found = el.elementAtPoint(x, y);
      assert.strictEqual(found?.attribs.id, id, `${html} at ${at}`);
    }
  }
});

test('a table header repeated at the head of a column is under the pointer there', async () => {
  // WPT's css-break/table/repeated-section/hit-test-relative-in-transform
  for (const [transform, by] of [
    ['', 0],
    ['transform:translateX(30px)', 30],
    ['transform:translateX(30px) scale(1)', 30],
  ] as const) {
    const { node } = await render(
      '<style>body{margin:0}</style><div style="columns:2;width:200px;' +
        `gap:0;column-fill:auto;height:100px"><div style="${transform}">` +
        '<div style="display:table;width:100%"><div id="h" style="display:' +
        'table-header-group;break-inside:avoid"><div id="i" style="position:' +
        'relative;left:30px;width:20px;height:20px"></div></div>' +
        '<div style="display:table-row;break-inside:avoid"><div id="a" ' +
        'style="height:60px"></div></div><div style="display:table-row;' +
        'break-inside:avoid"><div id="b" style="height:60px"></div></div>' +
        '</div></div></div>',
    );
    const el = view(node);
    for (const [x, y, id] of [
      [29, 10, 'h'],
      [40, 10, 'i'],
      [61, 10, 'h'],
      [40, 30, 'a'],
      [129, 10, 'h'],
      [140, 10, 'i'],
      [151, 10, 'h'],
      [140, 30, 'b'],
    ] as const) {
      const found = el.elementAtPoint(x + by, y);
      assert.strictEqual(found?.attribs.id, id, `${transform} at ${x},${y}`);
    }
  }
});

test('a point in a corner a box rounds off is no point of the box', async () => {
  // CSS Backgrounds 3, 5.3: neither the background nor the border is drawn
  // there, and the point is what is under it, the body here (WPT's
  // fieldset-border-radius-hittest). The box's rectangle took it
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div id="r" style="width:100px;height:100px;border-radius:50px;' +
      'background:lime"></div>' +
      '<fieldset id="f" style="margin:0;width:80px;height:80px;' +
      'border:10px solid;border-radius:100px"></fieldset>',
  );
  const el = view(node);
  const { abs } = el as unknown as DrawnNode;
  const at = (x: number, y: number) =>
    el.elementAtPoint(abs.x + x, abs.y + y)?.attribs.id ?? null;
  assert.strictEqual(at(5, 5), null, 'off the top left of a circle');
  assert.strictEqual(at(95, 95), null, 'and off the bottom right');
  assert.strictEqual(at(50, 50), 'r', 'its middle');
  assert.strictEqual(at(50, 2), 'r', 'its top edge, inside the curve');
  assert.strictEqual(at(10, 110), null, 'off a rounded fieldset');
  assert.strictEqual(at(50, 150), 'f', 'and in it');
});
