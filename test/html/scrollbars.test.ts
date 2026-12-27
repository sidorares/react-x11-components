// Classic scrollbars, which take room beside what they scroll
// (`<Html scrollbars="classic">`, `layout/gutters.ts`; CSS Overflow 3, 3.2
// and 3.3, CSS Scrollbars 1). The overlay ones, the default, are drawn over
// it, and are `scroll.test.ts`'s.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, cleanup, fireEvent, screen, waitFor } from 'react-x11/test';
import type { DrawnNode } from 'react-x11';

import { Html } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import type { HtmlViewNode } from '../../src/html/index.js';
import { appendChild, createElement } from '../../src/html/dom.js';
import { parseColor } from '../../src/html/css/values.js';
import { snapClock } from '../../src/html/node.js';
import { holdClock } from '../held-clock.js';
import { scrollBarsOf, thumbRect } from '../../src/html/layout/scroll.js';
import type { Box } from '../../src/html/layout/boxes.js';
import { onPage } from '../../src/html/layout/writing.js';
import {
  boxOf,
  fillsOf,
  findById,
  h,
  paneOf,
  metric,
  pixelsIn,
  render,
  renderScrolled,
  view,
} from './harness.js';

afterEach(cleanup);

const CLASSIC = { scrollbars: 'classic' };
/** A bar's thickness, and a thin one's, in CSS pixels. */
const BAR = 15;
const THIN = 11;

/** A box, with the sizes of its content box. */
const laid = (el: HtmlViewNode, id: string) =>
  boxOf(el, id) as ReturnType<typeof boxOf> & {
    contentWidth: number;
    contentHeight: number;
  };

/** A box's border box's width and height, and its content box's. */
function sizes(el: HtmlViewNode, id: string): number[] {
  const box = laid(el, id);
  return [box.width, box.height, box.contentWidth, box.contentHeight];
}

test('a classic scrollbar takes its room out of the content, and an overlay one none', async () => {
  const source =
    '<style>body{margin:0}.s{width:200px;height:100px;padding:5px;' +
    'border:2px solid;overflow:scroll}.b{box-sizing:border-box}</style>' +
    '<div class="s" id="content"><div id="in">x</div></div>' +
    '<div class="s b" id="border"></div>';
  const classic = view((await render(source, 400, CLASSIC)).node);
  // the box is as wide and as tall as it says it is, and what it holds is in
  // what the bars leave
  assert.deepEqual(sizes(classic, 'content'), [214, 114, 185, 85]);
  assert.equal(boxOf(classic, 'in').width, 185);
  assert.deepEqual(sizes(classic, 'border'), [200, 100, 171, 71]);
  const state = classic.scrollStateOf(
    findById(classic.document, 'content') as never,
  )!;
  assert.deepEqual([state.clientWidth, state.clientHeight], [195, 95]);
  const read = classic.computedStyle(
    findById(classic.document, 'content') as never,
  )! as Record<string, string>;
  assert.deepEqual(
    [read.width, read.height, read['border-right-width']],
    ['200px', '100px', '2px'],
  );
  cleanup();
  const overlay = view((await render(source, 400)).node);
  assert.deepEqual(sizes(overlay, 'content'), [214, 114, 200, 100]);
});

test('an auto box has the bars what it holds overflows along, one where it brings the other, and neither once it fits', async () => {
  const doc = (height: number, width = '100%') =>
    '<style>body{margin:0}#s{width:200px;height:100px;overflow:auto}</style>' +
    `<div id="s"><div id="in" style="width:${width};height:${height}px"></div></div>`;
  const { node, result } = await render(doc(300), 400, CLASSIC);
  const el = view(node);
  const show = async (source: string) => {
    await act(() =>
      result.rerender(
        h(
          'box',
          { style: { width: 400, flexDirection: 'column' } },
          h(Html, {
            source,
            partial: false,
            'data-testname': 'doc',
            scrollbars: 'classic',
          }),
        ),
      ),
    );
    await act();
    return sizes(view(screen.getByTestName('doc') as DrawnNode), 's').slice(2);
  };
  assert.deepEqual(sizes(el, 's').slice(2), [200 - BAR, 100], 'down its side');
  assert.equal(boxOf(el, 'in').width, 200 - BAR);
  assert.deepEqual(await show(doc(50)), [200, 100], 'gone where it fits');
  assert.deepEqual(await show(doc(50, '300px')), [200, 100 - BAR], 'along it');
  // 195px fits across until the bar down the side is there
  assert.deepEqual(
    await show(doc(300, '195px')),
    [200 - BAR, 100 - BAR],
    'one brings the other',
  );
  // and with room for all of it but for the bars themselves, neither stays
  assert.deepEqual(await show(doc(95, '195px')), [200, 100], 'neither');
});

test("a box its content sizes has room for its bars as well, and a box's limits are the box's", async () => {
  const { node } = await render(
    '<style>body{margin:0}i{display:block;width:80px;height:40px}' +
      '.f{float:left;clear:both}</style>' +
      '<div class="f" id="wide" style="overflow-y:scroll"><i></i></div>' +
      '<div class="f" id="tall" style="overflow-x:scroll"><i></i></div>' +
      '<div class="f" id="max" style="overflow-y:auto;max-height:30px"><i></i></div>' +
      '<div class="f" id="most" style="overflow:scroll;max-width:60px;max-height:30px"><i></i></div>' +
      '<div style="display:flex;clear:both"><div id="item" ' +
      'style="overflow-y:scroll;flex:0 0 100px"><i></i></div></div>' +
      '<div style="display:grid;grid-template-columns:120px"><div id="cell" ' +
      'style="overflow-y:scroll;height:20px"><i></i></div></div>' +
      '<table style="border-spacing:0"><tr><td id="td" style="padding:0;' +
      'width:100px;height:60px;overflow:scroll"></td></tr></table>',
    400,
    CLASSIC,
  );
  const el = view(node);
  assert.deepEqual(sizes(el, 'wide'), [80 + BAR, 40, 80, 40]);
  assert.deepEqual(sizes(el, 'tall'), [80, 40 + BAR, 80, 40]);
  assert.deepEqual(sizes(el, 'max'), [80 + BAR, 30, 80, 30]);
  assert.deepEqual(sizes(el, 'most'), [60, 30, 60 - BAR, 30 - BAR]);
  assert.deepEqual(sizes(el, 'item'), [100, 40, 100 - BAR, 40]);
  assert.deepEqual(sizes(el, 'cell'), [120, 20, 120 - BAR, 20]);
  assert.deepEqual(sizes(el, 'td'), [100, 60, 100 - BAR, 60 - BAR]);
});

test('a bar a container query is answered by stays, where without it the content overflows', async () => {
  // WPT's container-queries/auto-scrollbars: with no bar the container is
  // 100px and what is in it overflows, and with one it is 85px and does not
  const { node } = await render(
    '<style>body{margin:0}#s{height:100px;width:100px;overflow-y:auto}' +
      '#c{container-type:inline-size}#in{height:110px}' +
      '@container (max-width:99px){#in{height:50px}}</style>' +
      '<div id="s"><div id="c"><div id="in"></div></div></div>',
    400,
    CLASSIC,
  );
  const el = view(node);
  const now = () => [laid(el, 's').contentWidth, boxOf(el, 'in').height];
  assert.deepEqual(now(), [100 - BAR, 50]);
  const target = findById(el.document, 'in')!;
  target.attribs.style = 'width:10px';
  el.touchDocument([
    { type: 'attributes', target, attributeName: 'style', oldValue: null },
  ]);
  await act();
  assert.deepEqual(now(), [100 - BAR, 50], 'and after a change');
});

test("a container's units are of it without the bars that come and go, and a bar shown before it had a size goes", async () => {
  // w3c/csswg-drafts#10043; WPT's container-queries/scrollbar-container-units-*
  // and container-units-sharing-via-rule-node, where the first layout, whose
  // unsized container handed out the viewport's size, left the page a bar
  const box = (id: string, css: string) =>
    `<div class="c" style="${css}"><div id="${id}"></div></div>`;
  const { el } = await renderScrolled(
    '<!doctype html><style>body{margin:0}.c{width:100px;height:40px;' +
      'container-type:size}.c>div{width:100cqw;height:80px}' +
      '#t{width:100cqw;height:100cqh}</style>' +
      box('auto', 'overflow-y:auto').replace('<div ', '<div id="holder" ') +
      box('scroll', 'overflow-y:scroll') +
      box('stable', 'overflow-y:auto;scrollbar-gutter:stable') +
      box('t', 'position:relative'),
    200,
    400,
    CLASSIC,
  );
  assert.deepEqual(
    ['auto', 'scroll', 'stable', 't'].map((id) => boxOf(el, id).width),
    [100, 100 - BAR, 100 - BAR, 100],
  );
  assert.equal(laid(el, 'holder').contentWidth, 100 - BAR, 'its bar');
  assert.equal(boxOf(el, 't').height, 40);
  const body = el.document.children.find((c) => 'attribs' in c) as never;
  assert.equal(el.elementRect(body)!.width, 400, 'the page has no bar');
});

test('what a container query answers once a bar has shown is no change to run a transition from', async () => {
  // WPT's container-queries/transition-scrollbars
  const { node } = await render(
    '<style>#s{overflow:auto;width:100px;height:50px}#c{container-type:' +
      'inline-size}#in{height:80px;background-color:#000}' +
      '@container (max-width:99px){#in{background-color:#008000;' +
      'transition:2s steps(2,start) background-color}}</style>' +
      '<div id="p"></div>',
    400,
    CLASSIC,
  );
  const el = view(node);
  // put in a document already drawn, so none of it had a style before
  const holder = findById(el.document, 'p')!;
  const made = createElement('div', { id: 's' }, [
    createElement('div', { id: 'c' }, [createElement('div', { id: 'in' })]),
  ]);
  appendChild(holder, made);
  el.touchDocument([
    { type: 'childList', target: holder, addedNodes: [made], removedNodes: [] },
  ]);
  const read = el.computedStyle(findById(el.document, 'in') as never)!;
  assert.equal(
    (read as Record<string, string>)['background-color'],
    'rgb(0, 128, 0)',
  );
});

test("a fixed box's insets are of what the viewport's bars leave, and a box says what room its own take", async () => {
  // WPT's position-fixed-at-bottom-right-on-viewport, resize-observer's
  // scrollbars-2
  const { el } = await renderScrolled(
    '<!doctype html><style>body{margin:0;width:800px;height:800px}' +
      '#f{position:fixed;right:0;bottom:0;width:50px;height:50px}' +
      '#s{width:100px;height:100px;overflow:scroll}</style>' +
      '<div id="f"></div><div id="s"></div>',
    200,
    400,
    CLASSIC,
  );
  const read = el.computedStyle(findById(el.document, 'f') as never)! as Record<
    string,
    string
  >;
  assert.deepEqual([read.right, read.bottom], ['0px', '0px']);
  assert.deepEqual(el.barRoomOf(findById(el.document, 's')!), [0, BAR, BAR, 0]);
  assert.equal(el.barRoomOf(findById(el.document, 'f')!), null);
});

test("a container's units count the bar of overflow: auto as its own, and leave out one that always shows", async () => {
  // WPT's scrollbar-container-units-inline and -block: what the units size
  // would decide whether an auto one shows
  const { node } = await render(
    '<style>body{margin:0}.c{width:100px;height:100px}' +
      '.i{container-type:inline-size}.i div{width:100cqw;height:200px}' +
      '.b{container-type:size}.b div{width:200px;height:100cqh}</style>' +
      '<div class="c i" style="overflow-y:scroll"><div id="a"></div></div>' +
      '<div class="c i" style="overflow-y:auto"><div id="b"></div></div>' +
      '<div class="c i" style="overflow-y:auto;scrollbar-gutter:stable">' +
      '<div id="c"></div></div>' +
      '<div class="c b" style="overflow-x:scroll"><div id="d"></div></div>' +
      '<div class="c b" style="overflow-x:auto"><div id="e"></div></div>',
    400,
    CLASSIC,
  );
  const el = view(node);
  assert.deepEqual(
    ['a', 'b', 'c'].map((id) => boxOf(el, id).width),
    [100 - BAR, 100, 100 - BAR],
  );
  assert.deepEqual(
    ['d', 'e'].map((id) => boxOf(el, id).height),
    [100 - BAR, 100],
  );
});

test("the window's two bars go where each was there for the other alone", async () => {
  const { el, resize } = await renderScrolled(
    '<!DOCTYPE html><style>body{margin:0}div{width:390px;height:290px}' +
      '</style><div></div>',
    200,
    300,
    CLASSIC,
  );
  assert.deepEqual(el.viewportBarRoom(), { width: BAR, height: BAR });
  await resize(300, 400);
  assert.deepEqual(el.viewportBarRoom(), { width: 0, height: 0 });
});

test('a ::-webkit-scrollbar says how thick a classic bar is', async () => {
  const { node } = await render(
    '<style>body{margin:0}#s{width:100px;height:100px;overflow:scroll}' +
      '#s::-webkit-scrollbar{width:8px;height:5px}</style><div id="s"></div>',
    400,
    CLASSIC,
  );
  assert.deepEqual(sizes(view(node), 's'), [100, 100, 92, 95]);
});

test('scrollbar-gutter keeps the room of a bar that does not show, on both sides where it says so, and scrollbar-width and ::-webkit-scrollbar say how much', async () => {
  const boxes: [string, string, number, number][] = [
    // its width, and where what it holds starts across it
    ['auto', '', 200, 0],
    ['stable', 'scrollbar-gutter:stable', 200 - BAR, 0],
    ['both', 'scrollbar-gutter:stable both-edges', 200 - 2 * BAR, BAR],
    ['hidden', 'scrollbar-gutter:stable;overflow:hidden', 200 - BAR, 0],
    ['clip', 'scrollbar-gutter:stable;overflow:clip', 200, 0],
    ['rtl', 'overflow-y:scroll;direction:rtl', 200 - BAR, BAR],
    ['thin', 'overflow-y:scroll;scrollbar-width:thin', 200 - THIN, 0],
    ['none', 'overflow-y:scroll;scrollbar-width:none', 200, 0],
    ['webkit', 'overflow-y:scroll', 200, 0],
    // which the standard's own property overrides
    ['colored', 'overflow-y:scroll;scrollbar-color:red blue', 200 - BAR, 0],
  ];
  const { node } = await render(
    '<style>body{margin:0}.s{width:200px;height:20px;overflow:auto}' +
      '#webkit::-webkit-scrollbar,#colored::-webkit-scrollbar{display:none}' +
      '</style>' +
      boxes
        .map(
          ([id, style]) =>
            `<div class="s" id="${id}" style="${style}"><p id="${id}-in" ` +
            'style="margin:0;height:5px"></p></div>',
        )
        .join('') +
      // across a vertical box's lines is its bar along its bottom
      '<div class="s" id="vertical" style="writing-mode:vertical-rl;' +
      'height:100px;scrollbar-gutter:stable"></div>',
    400,
    CLASSIC,
  );
  const el = view(node);
  for (const [id, , width, left] of boxes) {
    const inner = boxOf(el, `${id}-in`);
    assert.deepEqual([inner.width, inner.x], [width, left], id);
  }
  assert.deepEqual(sizes(el, 'vertical'), [200, 100, 200, 100 - BAR]);
});

test('the viewport has classic bars where the document is taller than the pane that scrolls it, and its root is laid out beside them', async () => {
  const doc = (height: number, style = '') =>
    `<!doctype html><style>html{${style}}body{margin:0}</style>` +
    `<div id="tall" style="height:${height}px"></div>`;
  const props = { ...CLASSIC };
  const width = async (source: string) => {
    const { el } = await renderScrolled(source, 200, 400, props);
    const at = boxOf(el, 'tall').width;
    const room = el.viewportBarRoom();
    cleanup();
    return [at, room.width, room.height];
  };
  assert.deepEqual(await width(doc(500)), [400 - BAR, BAR, 0]);
  assert.deepEqual(await width(doc(100)), [400, 0, 0], 'none where it fits');
  assert.deepEqual(await width(doc(500, 'overflow:hidden')), [400, 0, 0]);
  assert.deepEqual(
    await width(doc(100, 'overflow:scroll')),
    [400 - BAR, BAR, BAR],
    'both where it says scroll',
  );
  assert.deepEqual(await width(doc(500, 'scrollbar-width:none')), [400, 0, 0]);
  assert.deepEqual(await width(doc(500, 'scrollbar-width:thin')), [
    400 - THIN,
    THIN,
    0,
  ]);
  // a gutter with no bar in it is no part of the scrollbars' room, which is
  // what the root's `clientWidth` leaves out
  assert.deepEqual(await width(doc(100, 'scrollbar-gutter:stable')), [
    400 - BAR,
    0,
    0,
  ]);
  // and overlay ones take none
  const { el } = await renderScrolled(doc(500), 200, 400);
  assert.equal(boxOf(el, 'tall').width, 400);
});

test('a fixed box anchored in a page that scrolls from its right is placed by where the anchor is, with a classic bar as with none', async () => {
  // the bar has the document laid out a second time, which took the pane to
  // be the page's width away, so the anchor was out of view and the box took
  // its fallback (WPT's anchor-scroll-position-try-002 and -005)
  for (const scrollbars of ['overlay', 'classic']) {
    const { el, result } = await renderScrolled(
      '<!doctype html><html dir="rtl"><style>body{margin:0}' +
        '#anchor{anchor-name:--a;width:50px;height:50px;margin-right:100px}' +
        '#wide{width:10px;height:1px}' +
        '#f{display:none;position:fixed;width:50px;height:50px;' +
        'position-anchor:--a;' +
        'top:anchor(top);left:anchor(right);position-try-fallbacks:--p}' +
        '@position-try --p{left:auto;right:anchor(left)}</style>' +
        '<div id="anchor"></div><div id="wide"></div><div id="f"></div>',
      200,
      400,
      { scrollbars },
    );
    await act();
    // shown as the page comes to need the bar, so placed for the first time
    // in the layout that has it
    const style = (id: string, text: string) => {
      const at = findById(el.document, id) as {
        attribs: Record<string, string>;
      };
      at.attribs.style = text;
    };
    style('wide', 'width:4000px');
    style('f', 'display:block');
    el.touchDocument(null);
    await act();
    const rect = (id: string) =>
      el.elementRect(findById(el.document, id) as never)!;
    const anchor = rect('anchor');
    assert.equal(rect('f').x, anchor.x + anchor.width, scrollbars);
    result.unmount();
  }
});

test('a box with no area brings up no bar of the viewport, and a vertical page scrolls to the end of its last margin', async () => {
  const across = async (source: string) => {
    const { el, result } = await renderScrolled(
      `<!doctype html>${source}`,
      200,
      400,
      CLASSIC,
    );
    const bar = el.viewportBarRoom().height;
    const width = (el as unknown as { _documentWidth: number })._documentWidth;
    result.unmount();
    return [bar, width];
  };
  // an empty block moved over by its offset, and an empty absolute one
  // (WPT's run-in-contains-relpos-block-001, top-layer-containing-block)
  const box = (style: string) => across(`<div style="${style}"></div>`);
  assert.deepEqual(await box('position:relative;left:48px'), [0, 400]);
  assert.deepEqual(
    await box('position:absolute;left:1000px;width:20px'),
    [0, 400],
  );
  assert.deepEqual(
    await box('position:absolute;left:1000px;width:20px;height:1px'),
    [BAR, 1020],
  );
  // a body 500px across the page, with its margins, in a root that is as
  // wide as the viewport and no wider (WPT's sizing-orthog-htb-in-vlr-001)
  for (const mode of ['vertical-lr', 'vertical-rl', 'sideways-lr']) {
    assert.deepEqual(
      await across(
        `<style>html{writing-mode:${mode}}body{margin:0 100px}` +
          'div{width:500px;height:50px}</style><div></div>',
      ),
      [BAR, 700],
      mode,
    );
  }
});

test('vw and vh leave out the bars the viewport always has, and count the ones that come and go, as media queries count both', async () => {
  // CSS Values 4, 6.1.2 (WPT's viewport-units-scrollbars-* and
  // viewport-units-gutter-*)
  const unit = async (style: string, height = 500) => {
    const { el } = await renderScrolled(
      `<!doctype html><style>html{${style}}body{margin:0}` +
        '#u{position:absolute;width:100vw;height:100vh}' +
        '#m{position:absolute;width:0;height:0}' +
        '@media(min-width:400px){#m{width:1px}}</style>' +
        '<div id="u"></div><div id="m"></div>' +
        `<div style="height:${height}px"></div>`,
      200,
      400,
      CLASSIC,
    );
    const rect = (id: string) =>
      el.elementRect(findById(el.document, id) as never)!;
    const { width, height: tall } = rect('u');
    const matched = rect('m').width;
    cleanup();
    return [width, tall, matched];
  };
  assert.deepEqual(await unit(''), [400, 200, 1], 'one that comes and goes');
  assert.deepEqual(
    await unit('overflow-y:scroll'),
    [400 - BAR, 200, 1],
    'one always there',
  );
  assert.deepEqual(await unit('overflow:scroll', 10), [
    400 - BAR,
    200 - BAR,
    1,
  ]);
  assert.deepEqual(await unit('scrollbar-gutter:stable', 10), [
    400 - BAR,
    200,
    1,
  ]);
  assert.deepEqual(
    await unit('overflow:scroll;scrollbar-width:none'),
    [400, 200, 1],
  );
  // the gutter of a document whose lines run down the page is along its
  // bottom, and a bar the page draws itself is counted
  assert.deepEqual(
    await unit('scrollbar-gutter:stable;writing-mode:vertical-rl', 10),
    [400, 200 - BAR, 1],
  );
  assert.deepEqual(
    await unit('overflow-y:scroll}html::-webkit-scrollbar{width:40px'),
    [400, 200, 1],
  );
});

test("a classic bar is a track beside the content with a thumb in it, in scrollbar-color's colours, and the box's border is its own", async () => {
  const { node } = await render(
    '<style>body{margin:0}#s{width:100px;height:100px;overflow:scroll;' +
      'border:4px solid #0000ff;background:#00ff00;' +
      'scrollbar-color:#ff0000 #ffff00}#s div{height:170px}</style>' +
      '<div id="s"><div></div></div>',
    400,
    CLASSIC,
  );
  const fills = await fillsOf(view(node));
  const of = (color: string) =>
    fills
      .filter((f) => f.style === parseColor(color))
      .map((f) => [f.x, f.y, f.w, f.h]);
  // down its right, along its bottom and the corner between
  assert.deepEqual(of('#ffff00'), [
    [89, 4, BAR, 85],
    [4, 89, 85, BAR],
    [89, 89, BAR, BAR],
  ]);
  // one thumb, half as long as the track, 3px inside it: nothing overflows
  // across
  assert.deepEqual(of('#ff0000'), [[92, 4, BAR - 6, 43]]);
  // its background is under the bars, to its border
  const [ground] = of('#00ff00');
  assert.deepEqual(ground.slice(2), [108, 108]);
});

test('a scroll container that is a stacking context draws its classic bars, beside the clip of what it scrolls, and one of no height has none along it', async () => {
  // WPT's scrollbar-gutter-003, whose containers are `will-change:
  // transform`: the bars went under the clip of the content beside them
  const { node } = await render(
    '<style>body{margin:0}.s{width:100px;height:100px;overflow-y:scroll;' +
      'scrollbar-color:#ff0000 #ffff00}.s div{height:200px}</style>' +
      '<div class="s" style="will-change:transform"><div></div></div>' +
      '<div class="s" style="will-change:transform"><div style="position:' +
      'relative"></div></div>' +
      // the bar down its side takes its width from under what it holds, and
      // a bar along nothing would be all there is of it (scrollbar-empty-002)
      '<div class="s" style="transform:translate(200px,0) scale(2);' +
      'transform-origin:0 0"><div></div></div>' +
      '<div style="width:300px"><div id="none" style="overflow:auto"><div ' +
      'style="height:0;position:relative"><div style="position:absolute;' +
      'width:300px;height:300px"></div></div></div></div>',
    400,
    CLASSIC,
  );
  const el = view(node);
  const tracks = (await fillsOf(el))
    .filter((f) => f.style === parseColor('#ffff00'))
    .map((f) => [f.x, f.y, f.w, f.h]);
  assert.deepEqual(tracks, [
    [100 - BAR, 0, BAR, 100],
    [100 - BAR, 100, BAR, 100],
    // in the coordinates it is laid out in, under its scale
    [300 - BAR, 200, BAR, 100],
  ]);
  assert.deepEqual(sizes(el, 'none').slice(0, 2), [300, 0]);
});

test("a classic bar is painted with its box's background, under what comes after the box and over nothing it holds", async () => {
  // WPT's CSS2 overflow-scroll-paint-order, overflow-scroll-float-paint-order
  // and css-position's position-fixed-scroll-nested-fixed
  const { node } = await render(
    '<style>body{margin:0}.s{width:100px;height:100px;overflow-y:scroll;' +
      'scrollbar-color:#ff0000 #ffff00}.s>div{height:200px}' +
      '.over{height:100px;margin-top:-100px;background:#008000}</style>' +
      '<div class="s"><div></div></div><div class="over"></div>' +
      '<div class="s" style="position:relative"><div></div>' +
      '<div style="position:absolute;inset:0;background:#0000ff"></div></div>',
    400,
    CLASSIC,
  );
  const order = (await fillsOf(view(node)))
    .filter((f) => f.w > 0 && f.h > 0)
    .map((f) => f.style);
  const at = (c: string) => order.indexOf(parseColor(c)!);
  const last = (c: string) => order.lastIndexOf(parseColor(c)!);
  assert.equal(order.filter((c) => c === parseColor('#ffff00')).length, 2);
  assert.ok(at('#ffff00') < at('#008000'), 'under the box after it');
  assert.ok(last('#ffff00') < at('#0000ff'), 'under a layer it holds');
});

test("a press on a classic bar's track pages what it scrolls and a drag of its thumb scrolls it, the viewport's as much as a box's", async () => {
  const { el } = await renderScrolled(
    '<!doctype html><style>body{margin:0}#s{height:100px;overflow-y:scroll}' +
      '#s div{height:400px}#after{height:500px}</style>' +
      '<div id="s"><div></div></div><div id="after"></div>',
    200,
    400,
    CLASSIC,
  );
  const target = el as unknown as DrawnNode;
  const box = findById(el.document, 's') as never;
  const pane = (): number => {
    type Pane = { scrollY: number; isScroller?(): boolean; parent: Pane };
    let at = target.parent as unknown as Pane;
    while (!at.isScroller?.()) at = at.parent;
    return at.scrollY;
  };
  const at = (x: number, y: number) => ({
    dx: x - (el.abs.x + el.abs.width / 2),
    dy: y - (el.abs.y + el.abs.height / 2),
  });
  const press = async (x: number, y: number, to?: number) => {
    await act(async () => fireEvent.mouseDown(target, at(x, y)));
    if (to !== undefined) {
      await act(async () => fireEvent.mouseMove(target, at(x, to)));
    }
    await act(async () => fireEvent.mouseUp(target, at(x, to ?? y)));
    await act();
  };
  // the box's bar is beside the viewport's: its track, below its thumb
  const inner = 400 - BAR - BAR / 2;
  await press(inner, 90);
  assert.equal(el.scrollStateOf(box)!.y, 100, 'a page');
  await press(inner, 40, 15);
  assert.equal(el.scrollStateOf(box)!.y, 0, 'its thumb dragged back');
  assert.equal(pane(), 0);
  const outer = 400 - BAR / 2;
  await press(outer, 190);
  assert.equal(pane(), 200, 'a page of the document');
  await press(outer, 75, 250);
  assert.equal(pane(), 400, 'its thumb dragged to the end');
});

test("a drag of the window's thumb is held till its release, where the page snaps, and goes to a place and no way", async (t) => {
  // WPT's scrollsnapchanging-on-user-root-scroll, by its scroll bar, and
  // scroll-state-scrolled-mouse-drag-scroll
  const clock = holdClock(t, snapClock);
  const { el } = await renderScrolled(
    '<!DOCTYPE html><style>html{scroll-snap-type:y mandatory;' +
      'container-type:scroll-state}body{margin:0}' +
      'section{height:200px;scroll-snap-align:start}#way{color:#000000}' +
      '@container scroll-state(scrolled: bottom){#way{color:#0000ff}}</style>' +
      '<section id="way"></section><section></section><section></section>',
    200,
    400,
    CLASSIC,
  );
  const node = el as unknown as DrawnNode;
  const pane = paneOf(el);
  const blue = () =>
    el.computedStyle(findById(el.document, 'way') as never)!.color ===
    'rgb(0, 0, 255)';
  const at = (y: number) => ({
    dx: 400 - BAR / 2 - el.abs.width / 2,
    dy: y - el.abs.height / 2,
  });
  // the thumb is a third of the 200px track, and 90px down it is 270px on
  await act(async () => fireEvent.mouseDown(node, at(10)));
  await act(async () => fireEvent.mouseMove(node, at(100)));
  await act();
  assert.equal(Math.round(pane.scrollY), 270, 'where the drag has it');
  assert.ok(el.scrollGestureOwed(null), 'and under way');
  assert.ok(!blue(), 'which is no way it was scrolled');
  await act(async () => fireEvent.mouseUp(node, at(100)));
  await clock.finish();
  await act();
  assert.ok(!el.scrollGestureOwed(null), 'at rest');
  assert.equal(Math.round(pane.scrollY), 200, 'the nearest section');
  assert.ok(!blue());
});

test('a thumb in a vertical flow is where what it shows is, and a press finds it', async () => {
  // it was drawn from the other end of its track, and looked for where the
  // frame of the flow has it and not where the page does
  for (const bars of ['classic', 'overlay']) {
    for (const outer of [
      'vertical-rl',
      'vertical-lr',
      'sideways-rl',
      'sideways-lr',
    ]) {
      for (const inner of [outer, 'horizontal-tb']) {
        const { el } = await renderScrolled(
          '<!doctype html><style>body{margin:0}</style>' +
            `<div style="position:absolute;left:20px;top:10px;writing-mode:${outer}">` +
            `<div id="s" style="writing-mode:${inner};width:200px;height:120px;` +
            'overflow:scroll"><div id="c" style="width:400px;height:300px"></div>' +
            '</div></div>',
          300,
          400,
          { scrollbars: bars },
        );
        const name = `${bars}, ${inner} in ${outer}`;
        const target = el as unknown as DrawnNode;
        const box = boxOf(el, 's') as unknown as Box;
        const s = findById(el.document, 's')!;
        const c = findById(el.document, 'c')!;
        // each bar as the page has it: across or down, its track and thumb
        const drawn = () =>
          scrollBarsOf(box, 1, undefined, bars === 'classic').map((bar) => {
            const thumb = onPage(box, thumbRect(bar));
            const across = thumb.width > thumb.height;
            return { bar, thumb, across };
          });
        const start = (across: boolean): number => {
          const corner = el.elementRect(s)!;
          const held = el.elementRect(c)!;
          return across ? corner.x - held.x : corner.y - held.y;
        };
        const place = (across: boolean) => {
          const { bar, thumb } = drawn().find((b) => b.across === across)!;
          const from = across ? thumb.x - 20 : thumb.y - 10;
          return (from / bar.travel) * bar.range;
        };
        const at = (x: number, y: number) => ({
          dx: x - (el.abs.x + el.abs.width / 2),
          dy: y - (el.abs.y + el.abs.height / 2),
        });
        for (const across of [true, false]) {
          near(place(across), start(across), 2, `${name}: at first`);
          // dragged to the middle of its track
          const { thumb, bar } = drawn().find((b) => b.across === across)!;
          const x = thumb.x + thumb.width / 2;
          const y = thumb.y + thumb.height / 2;
          const by = start(across) > 0 ? -bar.travel / 2 : bar.travel / 2;
          const to = across ? at(x + by, y) : at(x, y + by);
          await act(async () => fireEvent.mouseDown(target, at(x, y)));
          await act(async () => fireEvent.mouseMove(target, to));
          await act(async () => fireEvent.mouseUp(target, to));
          await act();
          near(start(across), bar.range / 2, 4, `${name}: dragged`);
          near(place(across), start(across), 2, `${name}: after it`);
        }
        cleanup();
      }
    }
  }
});

/** Two numbers within `by` of each other. */
function near(got: number, want: number, by: number, what: string): void {
  assert.ok(Math.abs(got - want) <= by, `${what}: ${got}, not ${want}`);
}

test('a press on the bar of a box that is scaled, turned, fixed or in a vertical flow is found where the bar is drawn', async () => {
  const source =
    '<!doctype html><style>body{margin:0;height:900px}' +
    '.s{position:absolute;width:100px;height:100px;overflow-y:scroll}' +
    '.s div{height:400px;width:20px}</style>' +
    '<div class="s" id="scaled" style="left:0;top:0;transform:scale(2);' +
    'transform-origin:0 0"><div></div></div>' +
    '<div class="s" id="turned" style="left:250px;top:0;' +
    'transform:rotate(90deg)"><div></div></div>' +
    '<div class="s" id="fixed" style="position:fixed;left:250px;top:150px">' +
    '<div></div></div>' +
    '<div style="position:absolute;left:0;top:250px;width:100px;' +
    'height:100px;writing-mode:vertical-rl"><div class="s" id="flow" ' +
    'style="position:static"><div></div></div></div>';
  for (const props of [CLASSIC, {}]) {
    const { el } = await renderScrolled(source, 400, 400, props);
    const target = el as unknown as DrawnNode;
    const press = async (id: string, x: number, y: number) => {
      const at = {
        dx: x - (el.abs.x + el.abs.width / 2),
        dy: y - (el.abs.y + el.abs.height / 2),
      };
      await act(async () => fireEvent.mouseDown(target, at));
      await act(async () => fireEvent.mouseUp(target, at));
      await act();
      const state = el.scrollStateOf(findById(el.document, id) as never)!;
      return state.y;
    };
    const classic = props === CLASSIC;
    // nine tenths of the way down each bar, past its thumb, as it is drawn
    const across = classic ? BAR / 2 : 4;
    const drawn = classic ? 100 : 0;
    assert.equal(await press('scaled', 200 - 2 * across, 180), drawn);
    assert.equal(await press('turned', 260, 100 - across), drawn);
    // an overlay bar is drawn in no box under a matrix, and pressed in none
    assert.equal(await press('scaled', 100 - across, 90), drawn);
    assert.equal(await press('fixed', 350 - across, 240), 100);
    assert.equal(await press('flow', 100 - across, 340), 100);
    cleanup();
  }
});

test('a text area wraps its lines whatever the white space of the text around it, and has no bar along them', async () => {
  // HTML's 15.3.10, as every browser's sheet has it
  const { node } = await render(
    '<style>div{white-space:nowrap}</style>' +
      '<textarea id="out" cols="3" rows="1"></textarea>' +
      '<div><textarea id="in" cols="3" rows="1"></textarea>' +
      '<textarea id="off" wrap="off" cols="3" rows="1"></textarea></div>',
    600,
    CLASSIC,
  );
  const el = view(node);
  const style = (id: string) =>
    el.computedStyle(findById(el.document, id) as never)!['white-space'];
  assert.equal(style('in'), 'pre-wrap');
  assert.equal(style('off'), 'pre');
  const [out, inside, off] = ['out', 'in', 'off'].map((id) => boxOf(el, id));
  assert.equal(inside.height, out.height);
  assert.equal(off.height, out.height + BAR);
});

test("a text area's cols and rows leave room for its classic bars, along its lines and down them", async () => {
  // WPT's textarea-scrollbar-sizing-001 and -002, and css-text's
  // textarea-always-preserves-spaces-001 for a `white-space` of the page's
  const areas = (css: string) =>
    [
      ['', ''],
      ['hidden', 'overflow:hidden'],
      ['down', 'overflow-block:hidden'],
      ['along', 'overflow-inline:scroll'],
      ['thin', 'scrollbar-width:thin'],
      ['none', 'scrollbar-width:none'],
      ['pre', 'white-space:pre'],
      ['nowrap', 'white-space:nowrap'],
      ['long', 'overflow-wrap:normal'],
    ]
      .map(
        ([id, own]) =>
          `<textarea id="${id || 'plain'}" cols="3" rows="1" style="${css}${own}"></textarea>`,
      )
      .join('');
  for (const [css, along, down] of [
    ['', 'width', 'height'],
    ['writing-mode:vertical-lr;', 'height', 'width'],
  ] as const) {
    const { node } = await render(areas(css), 600, CLASSIC);
    const el = view(node);
    const base = boxOf(el, 'hidden');
    const over = (id: string) => {
      const box = boxOf(el, id);
      return [box[along] - base[along], box[down] - base[down]];
    };
    assert.deepEqual(over('plain'), [BAR, 0], css);
    assert.deepEqual(over('down'), [0, 0], css);
    assert.deepEqual(over('along'), [BAR, BAR], css);
    assert.deepEqual(over('thin'), [THIN, 0], css);
    assert.deepEqual(over('none'), [0, 0], css);
    assert.deepEqual(over('pre'), [BAR, 0], css);
    assert.deepEqual(over('nowrap'), [BAR, 0], css);
    assert.deepEqual(over('long'), [BAR, BAR], css);
    cleanup();
  }
});

test("a scroller's bars take their room in what content-visibility: hidden has it skip, as a page reads it", async () => {
  // WPT's css-sizing/contain-intrinsic-size/auto-007
  const { node } = await render(
    '<style>div{overflow:scroll;width:100px;height:80px}' +
      '.h{content-visibility:hidden}</style>' +
      '<div id="shown"><p>Text</p></div>' +
      '<div id="hidden" class="h"><p>Text</p></div>' +
      '<section class="h"><div id="inside"><p>Text</p></div></section>' +
      // and one that shows a bar only for what it holds shows none
      '<div id="auto" class="h" style="overflow:auto">' +
      '<p style="height:300px">Text</p></div>',
    400,
    CLASSIC,
  );
  const el = view(node);
  for (const id of ['shown', 'hidden', 'inside']) {
    const state = el.scrollStateOf(findById(el.document, id) as never)!;
    assert.deepEqual(
      [state.clientWidth, state.clientHeight],
      [100 - BAR, 80 - BAR],
      id,
    );
  }
  const auto = el.scrollStateOf(findById(el.document, 'auto') as never)!;
  assert.deepEqual([auto.clientWidth, auto.clientHeight], [100, 80]);
  assert.ok(auto.height >= 300, `what it skips is reached: ${auto.height}`);
});

test('a box of no height has no room for a classic bar along its bottom', async () => {
  const { node } = await render(
    '<style>body{margin:0}div{overflow:scroll;width:100px}</style>' +
      '<div id="none" style="height:0"></div>' +
      '<div id="some" style="height:6px"></div>' +
      '<div id="least" style="height:0;min-height:20px"></div>',
    400,
    CLASSIC,
  );
  const el = view(node);
  assert.deepEqual(sizes(el, 'none'), [100, 0, 100 - BAR, 0]);
  assert.deepEqual(sizes(el, 'some'), [100, 6, 100 - BAR, 0]);
  assert.deepEqual(sizes(el, 'least'), [100, 20, 100 - BAR, 20 - BAR]);
});

test('a page that fits its window has no classic bar for a margin that collapsed with its body, nor for what overflows across a box that clips', async () => {
  // WPT's css-sizing intrinsic-percent-replaced-*, in quirks mode, where
  // the body fills the window less the margin it came to
  const bars = async (source: string) => {
    const { el } = await renderScrolled(source, 200, 400, CLASSIC);
    const { width, height } = el.viewportBarRoom();
    cleanup();
    return [width, height];
  };
  const text = '<p style="margin-top:1em">Text</p>';
  assert.deepEqual(await bars(text), [0, 0]);
  assert.deepEqual(await bars(`${text}<div style="height:300px"></div>`), [
    BAR,
    0,
  ]);
  // nor for the last one's, which a float after it is no part of
  assert.deepEqual(
    await bars(`${text}<div style="float:left;height:50px"></div>`),
    [0, 0],
  );
  // WPT's contain-size-multicol-002: as tall as nothing, whatever it holds
  for (const css of ['', 'width:20px', 'max-width:20px', 'float:left']) {
    assert.deepEqual(
      await bars(
        '<!doctype html><style>#c{contain:size;column-count:3;' +
          `border:1em solid;${css}}#c div{width:50px;height:50px}</style>` +
          '<div id="c"><div>inner</div></div>',
      ),
      [0, 0],
      css,
    );
  }
});

test('what a box that clips across alone holds overflows its scroll container down', async () => {
  // WPT's clip-003
  const { node } = await render(
    '<style>body{margin:0}.s{width:50px;height:50px;overflow:auto}' +
      '.s div{height:50px}.s div div{width:100px;height:100px}</style>' +
      '<div class="s" id="x"><div style="overflow-x:clip"><div></div></div></div>' +
      '<div class="s" id="y"><div style="overflow-y:clip"><div></div></div></div>' +
      '<div class="s" id="both"><div style="overflow:clip"><div></div></div></div>',
    400,
    CLASSIC,
  );
  const el = view(node);
  assert.deepEqual(sizes(el, 'x').slice(2), [50 - BAR, 50]);
  // whose bar leaves the box shorter than what clips in it
  assert.deepEqual(sizes(el, 'y').slice(2), [50 - BAR, 50 - BAR]);
  assert.deepEqual(sizes(el, 'both').slice(2), [50, 50]);
});

test("the viewport's classic bars cover nothing it shows: a sticky box, what is scrolled to and an observer's root stop beside them", async () => {
  // WPT's scrollIntoView-smooth, which came to rest a bar's width short
  const { el } = await renderScrolled(
    '<!doctype html><style>body{margin:0;width:1000px;height:1000px}' +
      '#foot{position:sticky;bottom:0;height:10px}' +
      '#far{position:absolute;left:600px;top:700px;width:50px;height:50px}' +
      '</style><div style="height:900px"></div><div id="foot"></div>' +
      '<div id="far"></div>',
    200,
    400,
    CLASSIC,
  );
  const rect = (id: string) =>
    el.elementRect(findById(el.document, id) as never)!;
  const foot = rect('foot');
  assert.equal(foot.y + foot.height, 200 - BAR);
});

(SCRIPTS_CONTAINED ? test : test.skip)(
  "a page scrolls to an element, and observes one, in what the viewport's classic bars leave of it",
  async () => {
    const { result, el } = await renderScrolled(
      '<!doctype html><style>body{margin:0;width:1000px;height:1000px}' +
        '#far{position:absolute;left:600px;top:700px;width:50px;height:50px}' +
        '</style><div id="far"></div><p id="out"></p><script>' +
        'var far = document.getElementById("far"), out = [];' +
        'addEventListener("load", function () {' +
        '  far.scrollIntoView({ block: "end", inline: "end" });' +
        '  out.push(scrollX, scrollY);' +
        '  far.scrollIntoView({ block: "center", inline: "center" });' +
        '  out.push(scrollX, scrollY);' +
        '  new IntersectionObserver(function (es) {' +
        '    out.push(es[0].rootBounds.width, es[0].rootBounds.height);' +
        '    document.getElementById("out").textContent = out.join(" ");' +
        '  }).observe(far);' +
        '});</script>',
      200,
      400,
      { ...CLASSIC, scripts: true },
    );
    assert.ok(result);
    const text = () =>
      (findById(el.document, 'out')?.children[0] as { data?: string })?.data;
    await waitFor(async () => {
      await act();
      assert.ok(text(), 'the observer has answered');
    });
    const [width, height] = [400 - BAR, 200 - BAR];
    assert.equal(
      text(),
      [
        650 - width,
        750 - height,
        625 - width / 2,
        725 - height / 2,
        width,
        height,
      ].join(' '),
    );
  },
);

(SCRIPTS_CONTAINED ? test : test.skip)(
  'visualViewport leaves out the classic bars, and hears a resize as one comes',
  async () => {
    // WPT's visual-viewport/viewport-scrollbars-cause-resize and
    // -unscaled-size-iframe
    const { el } = await renderScrolled(
      '<!doctype html><style>body{margin:0}iframe{display:block;border:0;' +
        'width:200px;height:100px}</style><iframe></iframe>' +
        '<p id="out"></p><script>' +
        'var out = [], v = visualViewport, body = document.body;' +
        'function size(v) { out.push(v.width + "x" + v.height); }' +
        'addEventListener("load", function () {' +
        '  size(v); var heard = 0;' +
        '  v.addEventListener("resize", function () { heard++; });' +
        '  body.style.height = "1000px"; size(v); body.style.height = "";' +
        '  var f = frames[0]; size(f.visualViewport);' +
        '  f.document.body.style.height = "1000px"; size(f.visualViewport);' +
        '  requestAnimationFrame(function () {' +
        '    out.push(heard);' +
        '    document.getElementById("out").textContent = out.join(" ");' +
        '  });' +
        '});</script>',
      200,
      400,
      { ...CLASSIC, scripts: true },
    );
    const text = () =>
      (findById(el.document, 'out')?.children[0] as { data?: string })?.data;
    await waitFor(async () => {
      await act();
      assert.ok(text(), 'the frame has run');
    });
    assert.equal(text(), `400x200 ${400 - BAR}x200 200x100 ${200 - BAR}x100 1`);
  },
);

(SCRIPTS_CONTAINED ? test : test.skip)(
  "a frame's bars go and come with its scrolling attribute, and an observer reads a content box without its own",
  async () => {
    // WPT's iframe-modify-scrolling-attr-to-no and -yes, and
    // resize-observer/scrollbars-2
    const { el } = await renderScrolled(
      '<!doctype html><style>body{margin:0}#s{width:100px;height:100px;' +
        'padding:3px;overflow:scroll}</style>' +
        '<iframe srcdoc="&lt;div style=height:400px>" width="200" height="100">' +
        '</iframe><div id="s"></div><p id="out"></p><script>' +
        'var f = document.querySelector("iframe"), out = [];' +
        'function wide() { return f.contentDocument.documentElement.clientWidth; }' +
        'function later(go) { requestAnimationFrame(function () { setTimeout(go, 50); }); }' +
        'addEventListener("load", function () { later(function () {' +
        '  out.push(wide()); f.scrolling = "no"; later(function () {' +
        '    out.push(wide()); f.scrolling = "yes"; later(function () {' +
        '      out.push(wide()); new ResizeObserver(function (es) {' +
        '        var size = es[0].contentBoxSize[0];' +
        '        out.push(size.inlineSize, size.blockSize);' +
        '        document.getElementById("out").textContent = out.join(" ");' +
        '      }).observe(document.getElementById("s"));' +
        '    }); }); }); });</script>',
      400,
      400,
      { ...CLASSIC, scripts: true },
    );
    const text = () =>
      (findById(el.document, 'out')?.children[0] as { data?: string })?.data;
    await waitFor(async () => {
      await act();
      assert.ok(text(), 'the observer has answered');
    });
    const [frame, own] = [200 - BAR, 100 - BAR];
    assert.equal(text(), [frame, 200, frame, own, own].join(' '));
  },
);

metric(
  'a bar in a vertical flow a fraction of a pixel down the page is drawn on whole pixels, its thumb as well',
  async () => {
    // WPT's css-flexbox/cross-axis-scrollbar: turned with the fraction left
    // in the turn, every edge of a bar was half covered
    for (const mode of ['vertical-lr', 'vertical-rl', 'horizontal-tb']) {
      const { result } = await render(
        '<body style="margin:0">' +
          `<div style="writing-mode:${mode};position:absolute;left:10.3px;top:10.4px">` +
          '<div style="width:80px;height:60px;overflow:scroll;background:#008000;' +
          'scrollbar-color:#000080 #c0c0c0"><div style="width:171px;height:133px">' +
          '</div></div></div>',
        120,
        CLASSIC,
      );
      const W = 120;
      const data = await pixelsIn(result.ctx, {
        x: 0,
        y: 0,
        width: W,
        height: 90,
      });
      const at = (x: number, y: number): string =>
        [0, 1, 2].map((i) => data[(y * W + x) * 4 + i]).join(' ');
      // each pixel is the page, the box, a track or a thumb, across the bar
      // at the side and the one below: through a thumb, clear of its round
      // ends, and past it
      const flat = new Set([
        '255 255 255',
        '0 128 0',
        '192 192 192',
        '0 0 128',
      ]);
      const seen = new Set<string>();
      for (const y of [20, 34, 48])
        for (let x = 0; x < W; x += 1) seen.add(at(x, y));
      for (const x of [25, 42, 60])
        for (let y = 26; y < 90; y += 1) seen.add(at(x, y));
      assert.equal(seen.has('0 0 128') && seen.has('192 192 192'), true, mode);
      assert.deepEqual(
        [...seen].filter((c) => !flat.has(c)),
        [],
        mode,
      );
      result.unmount();
    }
  },
);
