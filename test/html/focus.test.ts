// <Html> — the keyboard's way through a document: Tab over its links,
// buttons, summaries and controls, the ring round what has the focus, and
// what Enter does there.
import { afterEach, test } from 'node:test';
import assert from 'node:assert';
import {
  act,
  cleanup,
  fireEvent,
  renderX11,
  screen,
  userEvent,
} from 'react-x11/test';
import { Button } from 'react-x11';
import type { DrawnNode, MouseEvent as X11MouseEvent, Rect } from 'react-x11';
import type { Context2D } from 'react-x11/node';
import {
  XK_DOWN,
  XK_END,
  XK_ESCAPE,
  XK_HOME,
  XK_LEFT,
  XK_PAGE_DOWN,
  XK_RETURN,
  XK_RIGHT,
  XK_SHIFT_L,
  XK_SPACE,
  XK_UP,
} from 'react-x11/keysyms';
import { Html } from '../../src/index.js';
import type { HtmlViewNode } from '../../src/html/index.js';
import {
  elementsIn,
  flatChildrenOf,
  matchesFocus,
  parseFragment,
  setPopoverOpen,
} from '../../src/html/dom.js';
import type { Element as DocElement } from '../../src/html/dom.js';
import {
  focusableElement,
  isTabbable,
  stepFrom,
} from '../../src/html/focus.js';
import type { FocusStop } from '../../src/html/focus.js';
import { markerPlace } from '../../src/html/marker-stand-ins.js';
import {
  arrowStep,
  focusGroupOf,
  noteFocusGroupFocus,
} from '../../src/html/focusgroup.js';
import {
  FONTS,
  boxOf,
  bytesApart,
  findById,
  h,
  metric,
  rebuilt,
  render,
  scriptedPage,
  snapshot,
  treeOf,
  view,
  solidPng,
} from './harness.js';
import type { LaidBox } from './harness.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';

afterEach(cleanup);

/** A document's elements by id, and its focusable ones as stops, in the
 *  order the markup has them — what the box tree collects, less the
 *  question of which are rendered. */
function stopsIn(html: string) {
  const [root] = parseFragment(`<div>${html}</div>`) as DocElement[];
  const byId = new Map<string, DocElement>();
  const stops: FocusStop[] = [];
  for (const el of elementsIn(root)) {
    if (el.attribs.id) byId.set(el.attribs.id, el);
    if (focusableElement(el)) {
      stops.push({ element: el, tabbable: isTabbable(el), widget: false });
    }
  }
  const id = (stop: FocusStop | null) => stop?.element.attribs.id ?? null;
  return { byId, stops, id };
}

test('what markup makes focusable, and what Tab reaches', () => {
  const { stops, id } = stopsIn(
    '<a id="a" href="#">a</a><a id="no-href">b</a>' +
      '<button id="b">b</button><button id="off" disabled>x</button>' +
      '<fieldset disabled><input id="in-off"><legend><input id="legend">' +
      '</legend></fieldset>' +
      '<input id="hidden" type="hidden"><input id="text">' +
      '<details><summary id="s">s</summary><summary id="s2">s2</summary>' +
      '</details><summary id="loose">x</summary>' +
      '<span id="t0" tabindex="0">x</span><span id="t-1" tabindex="-1">x' +
      '</span><span id="t-junk" tabindex="x">x</span>' +
      '<span id="t5" tabindex=" 5px">x</span>',
  );
  assert.deepStrictEqual(
    stops.map((s) => [id(s), s.tabbable]),
    [
      ['a', true],
      ['b', true],
      // a disabled fieldset's first legend is not disabled with it
      ['legend', true],
      ['text', true],
      ['s', true],
      ['t0', true],
      // focusable, and kept to a press
      ['t-1', false],
      // a positive one where it is, as a control's
      ['t5', true],
    ],
  );
});

test('Tab goes on from a stop, from no stop, and from a place in the document', () => {
  const { byId, stops, id } = stopsIn(
    '<p id="p1">x <a id="a" href="#">a <em id="in-a">b</em></a></p>' +
      '<p id="p2"><span id="skip" tabindex="-1">no</span> text</p>' +
      '<a id="b" href="#">b <span id="c" tabindex="0">c <i id="in-c">' +
      'd</i></span> <em id="after-c">e</em></a>' +
      '<p id="p3">end</p>',
  );
  const from = (el: string | null, back = false) =>
    id(stepFrom(stops, el === null ? null : byId.get(el)!, back));
  // from the document's edges
  assert.strictEqual(from(null), 'a');
  assert.strictEqual(from(null, true), 'c');
  // from a stop, and off either end
  assert.strictEqual(from('a'), 'b');
  assert.strictEqual(from('c'), null);
  assert.strictEqual(from('a', true), null);
  // from one Tab passes, focused some other way
  assert.strictEqual(from('skip'), 'b');
  assert.strictEqual(from('skip', true), 'a');
  // from a place: before the first, between, after the last
  assert.strictEqual(from('p1'), 'a');
  assert.strictEqual(from('p2'), 'b');
  assert.strictEqual(from('p2', true), 'a');
  assert.strictEqual(from('p3'), null);
  assert.strictEqual(from('p3', true), 'c');
  // from inside a stop, the nearest: on past what of it comes before the
  // place, and back to the last of that, never to the stop itself (WPT's
  // sequential-focus-navigation-starting-point)
  assert.strictEqual(from('in-a'), 'b');
  assert.strictEqual(from('in-a', true), null);
  assert.strictEqual(from('in-c', true), 'b');
  assert.strictEqual(from('after-c'), null);
  assert.strictEqual(from('after-c', true), 'c');
});

test("Tab reaches a showing popover's contents straight after what showed it, and what one in it showed after that", () => {
  // WPT popover-focus-2: a popover shown with an invoker is a scope of its
  // own after the invoker, wherever it is in the document
  const { byId, stops, id } = stopsIn(
    '<button id="b1">1</button>' +
      '<div id="p0" popover tabindex="0"></div>' +
      '<div id="p1" popover><button id="in1">in</button>' +
      '<button id="inv2">inv2</button><button id="in1b">in</button></div>' +
      '<button id="b2">2</button>' +
      '<div id="loose" popover tabindex="0"></div>' +
      '<button id="inv0">inv0</button><button id="inv1">inv1</button>' +
      '<button id="b3">3</button>' +
      '<div id="p2" popover><button id="in2">in</button></div>' +
      '<button id="b4">4</button>',
  );
  const tab = (from: string | null) => {
    const order: (string | null)[] = [];
    let at: string | null = from;
    for (let n = 0; n < 20; n += 1) {
      at = id(stepFrom(stops, at === null ? null : byId.get(at)!, false));
      if (at === null) break;
      order.push(at);
    }
    return order;
  };
  // every popover shown with none to show it is where it is
  setPopoverOpen(byId.get('loose')!, true);
  assert.deepStrictEqual(tab(null), [
    'b1',
    'p0',
    'in1',
    'inv2',
    'in1b',
    'b2',
    'loose',
    'inv0',
    'inv1',
    'b3',
    'in2',
    'b4',
  ]);
  setPopoverOpen(byId.get('p0')!, true, byId.get('inv0')!);
  setPopoverOpen(byId.get('p1')!, true, byId.get('inv1')!);
  setPopoverOpen(byId.get('p2')!, true, byId.get('inv2')!);
  assert.deepStrictEqual(tab(null), [
    'b1',
    'b2',
    'loose',
    'inv0',
    'p0',
    'inv1',
    'in1',
    'inv2',
    'in2',
    'in1b',
    'b3',
    'b4',
  ]);
  // and back out of them, Shift+Tab the same order the other way
  const back = (from: string) => id(stepFrom(stops, byId.get(from)!, true));
  assert.strictEqual(back('in1'), 'inv1');
  assert.strictEqual(back('b3'), 'in1b');
  assert.strictEqual(back('in1b'), 'in2');
  // from a place that is no stop, in Tab's order from the next stop: the
  // popover around the one it holds, back to what showed it
  assert.strictEqual(id(stepFrom(stops, byId.get('p2')!, true)), 'inv2');
  for (const p of ['loose', 'p0', 'p1', 'p2']) {
    setPopoverOpen(byId.get(p)!, false);
  }
});

test('Tab reaches a popover straight after its invoker, before what the invoker holds', () => {
  // whatwg/html#12871 (WPT's popover-focus-invoker-with-children): the
  // popover's contents come after the invoker itself, and its children
  // after them. They came after the invoker's children
  const { byId, stops, id } = stopsIn(
    '<div id="src" tabindex="0">src <span id="child" tabindex="0">c</span></div>' +
      '<button id="after">after</button>' +
      '<div id="pop" popover><button id="in">in</button></div>',
  );
  setPopoverOpen(byId.get('pop')!, true, byId.get('src')!);
  const order: (string | null)[] = [];
  let at: string | null = null;
  for (let n = 0; n < 10; n += 1) {
    at = id(stepFrom(stops, at === null ? null : byId.get(at)!, false));
    if (at === null) break;
    order.push(at);
  }
  assert.deepStrictEqual(order, ['src', 'in', 'child', 'after']);
});

test(':focus matches the hosts of the shadow trees that hold the focused element, and no host a slotted element is in', () => {
  const [root] = parseFragment(
    '<div><div id="outer"><span id="slotted">s</span>' +
      '<template shadowrootmode="open"><slot></slot>' +
      '<div id="inner"><template shadowrootmode="closed">' +
      '<input id="deep"></template></div></template></div></div>',
    true,
  ) as DocElement[];
  const byId = new Map<string, DocElement>();
  const visit = (el: DocElement): void => {
    if (el.attribs.id) byId.set(el.attribs.id, el);
    for (const child of flatChildrenOf(el)) {
      if (child.type === 'tag') visit(child as DocElement);
    }
  };
  visit(root);
  const at = (id: string) => byId.get(id)!;
  // the element, its host and the host around that
  assert.ok(matchesFocus(at('deep'), at('deep')));
  assert.ok(matchesFocus(at('inner'), at('deep')));
  assert.ok(matchesFocus(at('outer'), at('deep')));
  assert.ok(!matchesFocus(root, at('deep')));
  // a light child slotted into a host is the host's to hold, not its tree's
  assert.ok(matchesFocus(at('slotted'), at('slotted')));
  assert.ok(!matchesFocus(at('outer'), at('slotted')));
  assert.ok(!matchesFocus(at('outer'), null));
});

/** As `stopsIn`, over the flat tree: into each shadow tree, and through
 *  each slot to what it takes. */
function flatStopsIn(html: string) {
  const [root] = parseFragment(`<div>${html}</div>`, true) as DocElement[];
  const byId = new Map<string, DocElement>();
  const stops: FocusStop[] = [];
  const visit = (el: DocElement): void => {
    if (el.attribs.id) byId.set(el.attribs.id, el);
    // a slot is `display: contents`, with no box to take the focus
    if (el.name !== 'slot' && focusableElement(el)) {
      stops.push({ element: el, tabbable: isTabbable(el), widget: false });
    }
    for (const child of flatChildrenOf(el)) {
      if (child.type === 'tag') visit(child as DocElement);
    }
  };
  visit(root);
  const id = (stop: FocusStop | null) => stop?.element.attribs.id ?? null;
  /** Every stop Tab reaches from the start, one way. */
  const tour = (backwards = false): (string | null)[] => {
    const out: (string | null)[] = [];
    let at: DocElement | null = null;
    for (;;) {
      const next = stepFrom(stops, at, backwards);
      if (!next || out.length > stops.length) break;
      out.push(id(next));
      at = next.element;
    }
    return out;
  };
  return { byId, stops, id, tour };
}

test('Tab orders by a positive tabindex first, within each scope of a host and a slot (HTML 6.6.3)', () => {
  // WPT focus-navigation-slot-with-tabindex, flattened
  const { tour } = flatStopsIn(
    '<input id="i0" tabindex="0">' +
      '<div id="xfoo">' +
      '<input id="i2" slot="s1" tabindex="2"><input id="i1" slot="s1" tabindex="1">' +
      '<input id="i3" slot="s2" tabindex="3">' +
      '<template shadowrootmode="open">' +
      '<div id="xbar" tabindex="5">' +
      '<input id="l2" slot="s3" tabindex="2"><input id="l1" slot="s3" tabindex="1">' +
      '<template shadowrootmode="open">' +
      '<slot id="s3" name="s3" tabindex="1"></slot><input id="k1" tabindex="2">' +
      '</template></div>' +
      '<input id="j1" tabindex="1">' +
      '<slot id="s2" name="s2" tabindex="3"></slot>' +
      '<slot id="s1" name="s1" tabindex="2"></slot>' +
      '<input id="j2" tabindex="4">' +
      '</template></div>',
  );
  const forward = [
    'i0',
    'j1',
    'i1',
    'i2',
    'i3',
    'j2',
    'xbar',
    'l1',
    'l2',
    'k1',
  ];
  assert.deepStrictEqual(tour(), forward);
  assert.deepStrictEqual(tour(true), [...forward].reverse());
});

test('Tab passes over a host that delegates its focus, and over all a host with a negative tabindex holds', () => {
  const { tour, byId, stops, id } = flatStopsIn(
    '<div id="before" tabindex="0"></div>' +
      '<div id="host" tabindex="0">' +
      '<template shadowrootmode="open" shadowrootdelegatesfocus>' +
      '<div id="inner" tabindex="0"></div></template></div>' +
      '<div id="neg" tabindex="-1">' +
      '<template shadowrootmode="open">' +
      '<div id="hidden" tabindex="0"></div></template></div>' +
      '<div id="after" tabindex="0"></div>',
  );
  assert.deepStrictEqual(tour(), ['before', 'inner', 'after']);
  assert.deepStrictEqual(tour(true), ['after', 'inner', 'before']);
  // from inside a passed scope, on to what follows it
  assert.strictEqual(id(stepFrom(stops, byId.get('hidden')!, false)), 'after');
});

test('Tab from inside a host with a negative tabindex goes through what it holds, then to what follows it in tree order, a positive tabindex or not', () => {
  // Chromium: what is out of the order goes on by tree order to the next
  // that is in it, so a host of -1 among positive tabindexes is left for
  // what comes after it and not for its scope's end (WPT's
  // shadow-dom/focus-navigation/focus-with-negative-index)
  const { byId, stops, id } = flatStopsIn(
    '<div id="outer"><template shadowrootmode="open">' +
      '<div id="first" tabindex="2"></div>' +
      '<div id="neg" tabindex="-1">' +
      '<template shadowrootmode="open">' +
      '<div id="hidden2" tabindex="2"></div>' +
      '<div id="hidden" tabindex="1"></div></template></div>' +
      '<div id="next" tabindex="2"></div>' +
      '<div id="last" tabindex="1"></div>' +
      '</template></div>' +
      '<div id="after" tabindex="0"></div>',
  );
  // through what the host holds first, by its own order
  assert.strictEqual(
    id(stepFrom(stops, byId.get('hidden')!, false)),
    'hidden2',
  );
  assert.strictEqual(id(stepFrom(stops, byId.get('hidden2')!, false)), 'next');
});

test('Tab from a plain control with a negative tabindex goes on from where it is among what is not positive', () => {
  // only a scope's owner moves: a control of -1 a script focused stays
  // among the stops of no positive tabindex, so Tab from it is the next of
  // those, and not the positive one after it in tree order
  const { byId, stops, id } = flatStopsIn(
    '<div id="first" tabindex="0"></div>' +
      '<div id="skipped" tabindex="-1"></div>' +
      '<div id="late" tabindex="3"></div>' +
      '<div id="last" tabindex="0"></div>' +
      '<div id="h"><template shadowrootmode="open"><i tabindex="0"></i></template></div>',
  );
  assert.strictEqual(id(stepFrom(stops, byId.get('skipped')!, false)), 'last');
});

test('a radio button group is one stop: its checked button, else its first, whichever way Tab goes', () => {
  // WPT radio-focus-navigation-*: Chromium's and Gecko's order
  const { byId, stops, id } = stopsIn(
    '<input id="start">' +
      '<form id="f1"><input type="radio" name="g" id="a">' +
      '<button id="between">b</button>' +
      '<input type="radio" name="g" id="b"><input type="radio" name="g" id="c"></form>' +
      // the same name in no form is another group, and so is one whose
      // checked button is disabled
      '<input type="radio" name="g" id="d"><input type="radio" name="g" id="e" checked>' +
      '<form><input type="radio" name="h" id="x" disabled checked>' +
      '<input type="radio" name="h" id="y"><input type="radio" name="h" id="z"></form>' +
      '<input type="radio" id="lone1"><input type="radio" id="lone2">' +
      '<input id="end">',
  );
  const order = (backwards: boolean) => {
    const out: (string | null)[] = [];
    let at: string | null = null;
    for (let n = 0; n < 20; n += 1) {
      at = id(stepFrom(stops, at === null ? null : byId.get(at)!, backwards));
      if (at === null) break;
      out.push(at);
    }
    return out;
  };
  assert.deepStrictEqual(order(false), [
    'start',
    'a',
    'between',
    'e',
    'y',
    'lone1',
    'lone2',
    'end',
  ]);
  assert.deepStrictEqual(order(true), [
    'end',
    'lone2',
    'lone1',
    'y',
    'e',
    'between',
    'a',
    'start',
  ]);
  // one checked now is the group's stop, from wherever Tab was
  byId.get('c')!.attribs.checked = '';
  assert.strictEqual(id(stepFrom(stops, byId.get('a')!, false)), 'between');
  assert.strictEqual(id(stepFrom(stops, byId.get('between')!, false)), 'c');
  assert.strictEqual(id(stepFrom(stops, byId.get('d')!, true)), 'c');
});

test("a checkbox ticked lists the page's focus stops no again, and a radio ticked does, which moves its group's stop", async () => {
  const { node } = await render(
    '<a href="#x">x</a><input type="checkbox" id="c">' +
      '<input type="radio" name="g" id="a" checked><input type="radio" name="g" id="b">',
    400,
    { onDomEvent: () => true },
  );
  const doc = view(node);
  // every focusable of the page is walked again where its stops are listed
  // again: TodoMVC's "complete all" did that a hundred times over
  const listed = () =>
    (doc as unknown as { _candidates: object | null })._candidates;
  const tick = async (id: string) => {
    const el = findById(doc.document, id)!;
    el.attribs.checked = '';
    await act(async () => {
      doc.touchDocument([
        {
          type: 'attributes',
          target: el,
          attributeName: 'checked',
          oldValue: null,
        },
      ]);
    });
  };
  const before = listed();
  assert.ok(before, 'the stops have been listed');
  await tick('c');
  assert.ok(listed() === before, 'a checkbox lists no stops again');
  await tick('b');
  assert.ok(listed() !== before, 'a radio lists them again');
});

/** A node with the props it was mounted with, which core's type leaves to
 *  the element. */
type Mounted = DrawnNode & {
  props: Record<string, unknown>;
  focused: boolean;
};

/** Every node under `node`, depth first. */
function nodesUnder(node: Mounted): Mounted[] {
  const out: Mounted[] = [node];
  for (const child of node.children as Mounted[])
    out.push(...nodesUnder(child));
  return out;
}

/** Renders a document between two of the window's own buttons, with Tab
 *  — a key press — going through the in-process server. */
async function renderBetween(
  source: string,
  props: Record<string, unknown> = {},
  options: Record<string, unknown> = {},
) {
  const result = await renderX11(
    h(
      'box',
      { style: { width: 400, flexDirection: 'column' } },
      h(Button, { label: 'before' }),
      h(Html, { source, partial: false, 'data-testname': 'doc', ...props }),
      h(Button, { label: 'after' }),
    ),
    { width: 440, height: 600, fonts: FONTS!, ...options },
  );
  await act();
  const el = view(screen.getByTestName('doc') as DrawnNode);
  const windowNode = result.windowNode as unknown as Mounted;
  /** What holds the focus: the document's element by its id, or a
   *  widget by its placeholder or label, or one of the window's buttons. */
  const focused = (): string | undefined => {
    const node = nodesUnder(windowNode).find((n) => n.focused);
    if (!node) return undefined;
    const element = el.focusedElement;
    if (element) {
      return element.attribs.id ?? element.attribs.placeholder ?? element.name;
    }
    // a widget, or one of the window's buttons, by the text in it
    const text = nodesUnder(node)
      .map((n) => n.props.children)
      .filter((c) => typeof c === 'string')
      .join('');
    return String(node.props.placeholder ?? (text || node.props.role));
  };
  /** The stops mounted: the boxes that take the focus for what the
   *  document draws. */
  const stops = () =>
    nodesUnder(windowNode).filter(
      (n) =>
        n.props.tabIndex !== undefined &&
        (n.props.style as { pointerEvents?: string } | undefined)
          ?.pointerEvents === 'none',
    );
  /** One of the window's two buttons. */
  const button = (label: string) =>
    nodesUnder(windowNode).find(
      (n) =>
        n.props.role === 'button' &&
        nodesUnder(n).some((c) => c.props.children === label),
    )!;
  return { result, el, focused, stops, button, windowNode };
}

async function tabs(
  n: number,
  focused: () => string | undefined,
  shift = false,
) {
  const out: (string | undefined)[] = [];
  for (let i = 0; i < n; i += 1) {
    await userEvent.tab({ shift });
    out.push(focused());
  }
  return out;
}

metric(
  'Tab goes through the links, buttons and controls in the order the markup has them, and on out of the document',
  async () => {
    // The Zen Garden's list of designs: a preview that is a link round a
    // picture, a link in the credits under it, and the pages after. Tab
    // stopped on the document as one stop, and then left it.
    const { focused } = await renderBetween(
      '<p><a id="a" href="/221/">Mid Century Modern</a> by ' +
        '<a id="b" href="http://andrewlohman.com/">Andrew Lohman</a></p>' +
        '<input placeholder="field">' +
        '<p><button id="c">Press</button> <span id="x" tabindex="-1">no</span>' +
        ' <span id="d" tabindex="0">yes</span></p>' +
        '<details><summary id="e">More</summary><a id="hidden" href="#">' +
        'inside</a></details>' +
        '<a id="none" href="#" style="display:none">gone</a>' +
        '<a id="invisible" href="#" style="visibility:hidden">unseen</a>' +
        '<button id="off" disabled>Off</button>' +
        '<div inert><a id="inert" href="#">inert</a></div>' +
        '<a name="anchor">no href</a>' +
        '<p><a id="f" href="?pg=2">2</a></p>',
    );
    assert.deepStrictEqual(await tabs(10, focused), [
      'before',
      'a',
      'b',
      'field',
      'c',
      'd',
      'e',
      'f',
      'after',
      'before',
    ]);
    assert.deepStrictEqual(
      await tabs(9, focused, true),
      ['after', 'f', 'e', 'd', 'c', 'field', 'b', 'a', 'before'],
      'and Shift+Tab back the other way',
    );
  },
);

metric(
  "reading-flow is the order Tab reaches a container's items in, reading-order first",
  async () => {
    const { focused } = await renderBetween(
      // a row reversed, read as it is seen: c, b, a, and the field the
      // markup has first
      '<div style="display:flex;flex-direction:row-reverse;gap:8px;' +
        'reading-flow:flex-visual"><input placeholder="w" size="4">' +
        '<a id="a" href="#">a</a>' +
        '<a id="b" href="#">b</a><a id="c" href="#">c</a></div>' +
        // a grid placed out of the markup's order, read by its rows
        '<div style="display:grid;grid-template-columns:50px 50px;' +
        'reading-flow:grid-rows">' +
        '<a id="f" href="#" style="grid-row:2;grid-column:1">f</a>' +
        '<a id="e" href="#" style="grid-row:1;grid-column:2">e</a>' +
        '<a id="d" href="#" style="grid-row:1;grid-column:1">d</a></div>' +
        // and by its columns
        '<div style="display:grid;grid-template-columns:50px 50px;' +
        'reading-flow:grid-columns">' +
        '<a id="h" href="#">h</a><a id="i" href="#">i</a>' +
        '<a id="g2" href="#" style="grid-row:2;grid-column:1">g2</a></div>' +
        // a block's, in the markup's order but for reading-order; what an
        // item holds goes as the markup has it, inside where the item goes
        '<div style="reading-flow:source-order">' +
        '<p><a id="k" href="#">k</a><a id="l" href="#">l</a></p>' +
        '<p style="reading-order:calc(-.6)"><a id="j" href="#">j</a></p></div>' +
        // a flex flow's, by `order`
        '<div style="display:flex;reading-flow:flex-flow">' +
        '<a id="n" href="#" style="order:2">n</a>' +
        '<a id="m" href="#" style="order:1">m</a></div>' +
        // and `normal`, the markup's whatever is seen
        '<div style="display:flex;flex-direction:row-reverse">' +
        '<a id="o" href="#">o</a><a id="p" href="#">p</a></div>',
    );
    const order = ['c', 'b', 'a', 'w', 'd', 'e', 'f', 'h', 'g2', 'i'];
    order.push('j', 'k', 'l', 'm', 'n', 'o', 'p');
    assert.deepStrictEqual(await tabs(order.length + 3, focused), [
      'before',
      ...order,
      'after',
      'before',
    ]);
    assert.deepStrictEqual(
      await tabs(order.length + 2, focused, true),
      ['after', ...order.slice().reverse(), 'before'],
      'and Shift+Tab back the other way',
    );
  },
);

metric(
  "a slot a reading flow container holds is no scope of Tab's, and what it is assigned goes in the container's reading order",
  async () => {
    // HTML 6.6.3, with CSS Display 4, 4.1: the slotted links are items of
    // the grid as the shadow tree's own are, read by `order` among them, as
    // WPT's reading-flow/grid-order-with-slots has it
    const { focused } = await renderBetween(
      '<span id="host"><template shadowrootmode="open">' +
        '<div style="display:grid;reading-flow:grid-order">' +
        '<a id="o4" href="#" style="order:4">o4</a>' +
        '<slot style="order:10"></slot>' +
        '<a id="o2" href="#" style="order:2">o2</a></div></template>' +
        '<a id="o5" href="#" style="order:5">o5</a>' +
        '<a id="o1" href="#" style="order:1">o1</a>' +
        '<a id="o3" href="#" style="order:3">o3</a></span>',
    );
    assert.deepStrictEqual(await tabs(7, focused), [
      'before',
      'o1',
      'o2',
      'o3',
      'o4',
      'o5',
      'after',
    ]);
  },
);

metric(
  'grid lanes are read a lane at a time or across them in rows, each item once, whichever way they were filled',
  async () => {
    const lanes = (flow: string, style: string, items: string[]): string =>
      `<div style="display:grid-lanes;grid-template-columns:repeat(3,60px);width:180px;reading-flow:${flow};${style}">` +
      items
        .map((item) => {
          const [id, height, more = ''] = item.split(' ');
          return `<div id="${id}" tabindex="0" style="height:${height}px;${more}"></div>`;
        })
        .join('') +
      '</div>';
    const order = async (html: string, n: number): Promise<string> => {
      const { focused } = await renderBetween(html);
      const got = (await tabs(n + 2, focused)).slice(1, -1).join();
      const back = (await tabs(n, focused, true)).slice(1).join();
      assert.equal(back, got.split(',').reverse().slice(1).join());
      cleanup();
      return got;
    };
    // a | b | c, with d and e under b
    const five = ['a 70', 'b 20', 'c 50', 'd 15', 'e 10'];
    assert.equal(
      await order(lanes('grid-lanes-track', '', five), 5),
      'a,b,d,e,c',
    );
    // s over two lanes, c and d under it; b ends far past the row s and a are
    const span = [
      's 60 grid-column:span/**/2',
      'a 20',
      'b 100',
      'c 20',
      'd 20',
    ];
    assert.equal(
      await order(lanes('grid-lanes-flow', '', span), 5),
      's,a,c,d,b',
    );
    // filled from the far end and from the right, read from the top left
    assert.equal(
      await order(
        lanes(
          'grid-lanes-flow',
          'grid-lanes-direction:column fill-reverse track-reverse',
          ['s 20 grid-column:span/**/2', ...span.slice(1)],
        ),
        5,
      ),
      'd,c,b,a,s',
    );
    // none of them is a plain grid's, which the markup's order is
    assert.equal(
      await order(
        lanes('grid-lanes-track', 'display:grid', ['a 9', 'b 9 order:-1']),
        2,
      ),
      'a,b',
    );
  },
);

metric(
  'a reading flow is read in a vertical flow, its display: contents elements each as one, and no positive tabindex moves its items',
  async () => {
    const { focused } = await renderBetween(
      '<div style="display:flex;flex-direction:row-reverse;writing-mode:vertical-lr;reading-flow:flex-visual">' +
        '<a id="b" href="#">b</a><a id="a" href="#">a</a></div>' +
        '<div style="display:grid;reading-flow:grid-order">' +
        '<div style="display:contents"><a id="f" href="#" style="order:3">f</a><a id="c" href="#" style="order:1">c</a>' +
        '<div style="display:contents"><a id="e" href="#" style="order:4">e</a><a id="d" href="#" style="order:2">d</a></div></div></div>' +
        '<div style="display:grid;reading-flow:grid-order">' +
        '<a id="h" href="#" tabindex="1" style="order:2">h</a><a id="g" href="#">g</a>' +
        '<div style="order:3"><a id="j" href="#">j</a><a id="i" href="#" tabindex="1">i</a></div></div>',
    );
    assert.deepStrictEqual(await tabs(12, focused), [
      'before',
      ...'abcdefghij',
      'after',
    ]);
  },
);

/** A laid-out box's outline, as the cascade left it. */
type Outlined = LaidBox & {
  style: {
    outlineStyle: string;
    outlineWidth: number;
    outlineColor: string;
    color: string;
  };
};

const outlineOf = (el: HtmlViewNode, id: string) => {
  const { style } = boxOf(el, id) as Outlined;
  return [style.outlineStyle, style.outlineWidth, style.outlineColor];
};

metric(
  'the link Tab reaches is the document’s :focus, ringed as the page says',
  async () => {
    // Chrome's `:focus-visible { outline: auto 1px -webkit-focus-ring-color
    // }`, the palette's ring here; and the Zen Garden's own `a:focus`,
    // which a page that styles its focus gets instead.
    const { el, focused } = await renderBetween(
      '<style>a.own:focus{outline:5px solid #ff0000;color:#00ff00}</style>' +
        '<p><a id="a" href="#a">plain</a> <a id="b" class="own" href="#b">' +
        'own</a> <button id="c">button</button></p>',
    );
    assert.strictEqual(outlineOf(el, 'a')[0], 'none');
    await tabs(2, focused);
    assert.strictEqual(focused(), 'a');
    assert.deepStrictEqual(
      outlineOf(el, 'a'),
      ['auto', 2, '#2980b9'],
      "the palette's ring",
    );
    await userEvent.tab();
    assert.strictEqual(focused(), 'b');
    assert.strictEqual(outlineOf(el, 'a')[0], 'none');
    assert.deepStrictEqual(outlineOf(el, 'b'), ['solid', 5, '#ff0000']);
    assert.strictEqual((boxOf(el, 'b') as Outlined).style.color, '#00ff00');
    await userEvent.tab();
    assert.deepStrictEqual(outlineOf(el, 'c'), ['auto', 2, '#2980b9']);
    // and the focus leaving the document takes the ring with it
    await userEvent.tab();
    assert.strictEqual(focused(), 'after');
    assert.strictEqual(outlineOf(el, 'c')[0], 'none');
    assert.strictEqual(el.focusedElement, null);
  },
);

metric(
  "Tab reaches a drawing's links and tabindex elements where it draws them, and none in a <defs> or that a style hides",
  async () => {
    // SVG 2, 15.6: none was a stop at all (WPT's
    // focus-inside-hidden-svg-containers-01 to -04)
    const { focused } = await renderBetween(
      '<style>.off{display:none}</style><p><a id="a" href="#a">a</a></p>' +
        '<svg width="100" height="20">' +
        '<a id="b" href="#b"><rect width="10" height="10"/></a>' +
        '<defs><rect id="defs" tabindex="0" width="10" height="10"/></defs>' +
        '<g display="none"><a id="none" href="#n"><rect width="5" height="5"/></a></g>' +
        '<g class="off"><rect id="ruled" tabindex="0" width="5" height="5"/></g>' +
        '<rect id="c" tabindex="0" x="20" width="10" height="10"/>' +
        '<rect id="d" tabindex="-1" x="40" width="10" height="10"/></svg>',
    );
    await tabs(2, focused);
    assert.strictEqual(focused(), 'a');
    for (const next of ['b', 'c', 'after']) {
      await userEvent.tab();
      assert.strictEqual(focused(), next);
    }
  },
);

metric(
  'a ring that stands past its line is drawn whole by a focus restyled in place',
  async () => {
    // The palette's ring stands two pixels round the link, past the line
    // a tight `line-height` gives it: a block's ink took in a box's
    // outline only where the box has a rect of its own, so the repaint of
    // a focus in place left the ring's top and bottom rows undrawn
    const { result, node } = await render(
      '<style>body{margin:0} p{margin:0;line-height:1}</style>' +
        '<p>one</p><p>before <a id="a" href="#a">the link</a> after</p>' +
        '<p>three</p>',
      300,
    );
    const el = view(node);
    const link = findById(el.document, 'a')!;
    const quiet = await snapshot(result, el);
    const tree = treeOf(el);
    el.setFocus(link as never);
    const ringed = await snapshot(result, el);
    assert.ok(treeOf(el) === tree, 'the focus built the document again');
    assert.deepStrictEqual(outlineOf(el, 'a').slice(0, 2), ['auto', 2]);
    assert.strictEqual(
      bytesApart(ringed, await rebuilt(result, el)),
      0,
      'the ring is drawn as a rebuild draws it',
    );
    // and taken away whole
    const again = treeOf(el);
    el.setFocus(null);
    const gone = await snapshot(result, el);
    assert.ok(treeOf(el) === again, 'the blur built the document again');
    assert.strictEqual(bytesApart(gone, quiet), 0, 'the ring is left behind');
  },
);

metric(
  "a script's focus is ringed unless the user's last focus was a press's on what takes the focus, as browsers decide it",
  async () => {
    // github.blog's header menus: a click on a menu's button opens it, and
    // its script focuses the menu's first link. Chrome, Firefox and WebKit
    // give that link `:focus` and not `:focus-visible`, and Primer draws no
    // ring round it, where the document ringed it as though Tab had. A
    // press on the page's text focuses nothing, and a script's focus after
    // it is ringed (WPT's focus-visible-script-focus tests)
    const { el } = await renderBetween(
      '<p id="p">text to press on</p><p><button id="menu">menu</button> ' +
        '<a id="a" href="#a">a</a> <a id="b" href="#b">b</a> ' +
        '<a id="c" href="#c">c</a> <a id="d" href="#d">d</a> ' +
        '<a id="e" href="#e">e</a></p>',
    );
    const byId = (id: string) =>
      [...elementsIn(el.document as unknown as DocElement)].find(
        (e) => e.attribs.id === id,
      )!;
    const focus = async (id: string) => {
      await act(async () => {
        // what `HtmlHandle.focus` asks, and a script's `focus()` through it
        assert.ok(el.interactive!.focus(byId(id)), `${id} takes the focus`);
      });
      await act();
      assert.strictEqual(el.focusedElement?.attribs.id, id);
      return outlineOf(el, id)[0];
    };
    const press = async (id: string) => {
      const p = boxOf(el, id);
      const at = {
        dx: p.x + 5 - el.abs.width / 2,
        dy: p.y + 5 - el.abs.height / 2,
      };
      await act(async () => {
        fireEvent.mouseDown(el as unknown as DrawnNode, at);
        fireEvent.mouseUp(el as unknown as DrawnNode, at);
      });
      await act();
    };
    // before any input, as a page that focuses something as it loads
    assert.strictEqual(await focus('a'), 'auto', 'no input yet: ringed');
    await press('menu');
    // a press focuses no button with no `tabindex` of its own, as WebKit
    // focuses none, and is a press on what takes the focus all the same
    assert.strictEqual(el.focusedElement, null, 'the press focused nothing');
    assert.strictEqual(await focus('b'), 'none', 'after a press on it: not');
    // a modifier alone is no keyboard input
    await userEvent.key(XK_SHIFT_L);
    assert.strictEqual(await focus('c'), 'none', 'after Shift alone: not');
    await userEvent.key(XK_RIGHT);
    assert.strictEqual(await focus('d'), 'auto', 'after a key: ringed');
    await press('p');
    assert.strictEqual(el.focusedElement, null, 'a press on text focuses none');
    assert.strictEqual(
      await focus('e'),
      'auto',
      'after a press on text: ringed',
    );
  },
);

metric(
  'a press focuses the focusable area it lands in, a tabindex element with no stop mounted among them, and a key typed then rings it',
  async () => {
    // WPT's focus-visible-003 and 013: a stop takes no press, and is
    // mounted for a few areas alone, so a click on the twentieth element
    // with a tabindex focused nothing and the page waited for its `focus`
    const spans = Array.from(
      { length: 20 },
      (_, i) => `<div id="s${i}" tabindex="0">area ${i}</div>`,
    ).join('');
    const { el } = await renderBetween(spans);
    const s = boxOf(el, 's15');
    const at = {
      dx: s.x + 3 - el.abs.width / 2,
      dy: s.y + 3 - el.abs.height / 2,
    };
    await act(async () => {
      fireEvent.mouseDown(el as unknown as DrawnNode, at);
      fireEvent.mouseUp(el as unknown as DrawnNode, at);
    });
    await act();
    assert.strictEqual(el.focusedElement?.attribs.id, 's15');
    assert.strictEqual(outlineOf(el, 's15')[0], 'none', 'a press rings none');
    // the keyboard used while it has the focus shows it (Selectors 4, 9.4)
    await userEvent.key(XK_RIGHT);
    assert.strictEqual(el.focusedElement?.attribs.id, 's15');
    assert.strictEqual(outlineOf(el, 's15')[0], 'auto', 'a key rings it');
    // and a press on it again keeps the ring
    await act(async () => {
      fireEvent.mouseDown(el as unknown as DrawnNode, at);
      fireEvent.mouseUp(el as unknown as DrawnNode, at);
    });
    await act();
    assert.strictEqual(el.focusedElement?.attribs.id, 's15');
    assert.strictEqual(outlineOf(el, 's15')[0], 'auto', 'kept by a press');
  },
);

metric(
  "a list box's arrows, Page Up and Down, Home and End move its selection and show it, and Shift extends it",
  async () => {
    // Its keys did nothing (WPT's select-multiple-keyboard-selection)
    const changes: unknown[] = [];
    const options = Array.from(
      { length: 7 },
      (_, i) => `<option${i === 2 ? ' disabled' : ''}>${i + 1}`,
    ).join('');
    const { el } = await renderBetween(
      `<select id="one" size="3">${options}</select>` +
        `<select id="many" multiple>${options}</select>` +
        `<select id="rl" size="3" style="writing-mode:vertical-rl">${options}` +
        '</select>',
      { onControlChange: (_: unknown, value: unknown) => changes.push(value) },
    );
    const chosen = (id: string) =>
      (findById(el.document, id)!.children as DocElement[])
        .filter((option) => option.attribs?.selected !== undefined)
        .map(
          (option) => (option.children[0] as unknown as { data: string }).data,
        )
        .join(' ');
    const scrolled = (id: string) =>
      el.scrollStateOf(findById(el.document, id)!)!;
    const focus = (id: string) =>
      act(async () => {
        el.interactive!.focus(findById(el.document, id)!);
      });
    const key = (keysym: number, shift = false) =>
      userEvent.key(keysym, { modifiers: shift ? ['Shift'] : [] });
    await focus('one');
    await key(XK_DOWN);
    assert.strictEqual(chosen('one'), '1', 'the first, where none was');
    await key(XK_UP);
    assert.strictEqual(chosen('one'), '1', 'and no further');
    await key(XK_DOWN);
    await key(XK_DOWN);
    assert.strictEqual(chosen('one'), '4', 'past a disabled one');
    assert.ok(scrolled('one').y > 0, 'scrolled to show it');
    await key(XK_END);
    assert.strictEqual(chosen('one'), '7');
    await key(XK_HOME);
    assert.strictEqual(chosen('one'), '1');
    assert.strictEqual(scrolled('one').y, 0);
    await key(XK_PAGE_DOWN);
    assert.strictEqual(chosen('one'), '4', 'as many rows as show, less one');
    await key(XK_DOWN, true);
    assert.strictEqual(chosen('one'), '5', 'one at a time');
    assert.deepStrictEqual(changes, ['1', '2', '4', '7', '1', '4', '5']);

    await focus('many');
    await key(XK_DOWN);
    await key(XK_DOWN, true);
    await key(XK_DOWN, true);
    assert.strictEqual(chosen('many'), '1 2 4', 'from the first to it');
    await key(XK_UP, true);
    assert.strictEqual(chosen('many'), '1 2', 'and back');
    await key(XK_DOWN);
    assert.strictEqual(chosen('many'), '4', 'alone again');

    await focus('rl');
    await key(XK_LEFT);
    await key(XK_LEFT);
    assert.strictEqual(chosen('rl'), '2', 'its rows go to the left');
    await key(XK_RIGHT);
    assert.strictEqual(chosen('rl'), '1');
  },
);

metric(
  'a press in a host whose root delegates its focus focuses its focus delegate, or keeps the focus in it, whatever its own tabindex',
  async () => {
    // HTML 6.6.3, "get the focusable area"; WPT shadow-dom/focus
    // click-focus-delegatesFocus-*, focus-click-on-shadow-host
    const { el } = await renderBetween(
      '<div id="host" tabindex="0"><template shadowrootmode="open" ' +
        'shadowrootdelegatesfocus><div id="space" style="height:40px">space</div>' +
        '<div id="first" tabindex="2">first</div><input id="inner"><slot></slot>' +
        '</template><span id="slotted" tabindex="1">slotted</span></div>' +
        '<div id="plain"><template shadowrootmode="open"><div id="flat" ' +
        'style="height:40px">flat</div><input id="kept"></template></div>',
    );
    const pressOn = async (id: string) => {
      const b = boxOf(el, id);
      const at = {
        dx: b.x + 3 - el.abs.width / 2,
        dy: b.y + 3 - el.abs.height / 2,
      };
      await act(async () => {
        fireEvent.mouseDown(el as unknown as DrawnNode, at);
        fireEvent.mouseUp(el as unknown as DrawnNode, at);
      });
      await act();
    };
    await pressOn('space');
    assert.strictEqual(el.focusedElement?.attribs.id, 'first');
    // what in the host has the focus keeps it, as a press on the inner field
    // then on the space leaves the field
    await pressOn('inner');
    assert.strictEqual(el.focusedElement?.attribs.id, 'inner');
    await pressOn('space');
    assert.strictEqual(el.focusedElement?.attribs.id, 'inner');
    // a host that keeps its focus to itself takes none from a press
    await pressOn('flat');
    assert.strictEqual(el.focusedElement, null);
  },
);

(SCRIPTS_CONTAINED ? metric : test.skip)(
  'a label of a form-associated custom element that delegates its focus focuses its delegate, and blur() on the host blurs it',
  async () => {
    // HTML 4.10.4 and 6.6.4; WPT custom-elements/form-associated
    // label-delegatesFocus, shadow-dom/focus/blur-on-shadow-host-delegatesFocus
    let loaded = false;
    const { el } = await renderBetween(
      `<script>
       customElements.define('my-field', class extends HTMLElement {
         static formAssociated = true;
         constructor() {
           super();
           const root = this.attachShadow({ mode: 'open', delegatesFocus: true });
           const input = document.createElement('input');
           input.id = 'inner';
           root.append(input);
         }
       });
       </script>
       <label id="lab" for="f" style="display:block">a label</label>
       <my-field id="f"></my-field>`,
      { scripts: {}, onLoaded: () => void (loaded = true) },
    );
    // the parse waits at the script until the engine has loaded and run
    // it, which on a loaded runner took longer than five seconds: so wait
    // for the document's load, which comes once the parse has ended and
    // the document is laid out, and then for the label and the field's
    // input to have boxes, bounded only far past any runner's load
    const laidOut = (id: string): boolean => {
      try {
        boxOf(el, id);
        return true;
      } catch {
        return false;
      }
    };
    const end = Date.now() + 60_000;
    while (
      !(loaded && laidOut('lab') && laidOut('inner')) &&
      Date.now() < end
    ) {
      await act(() => new Promise((r) => setTimeout(r, 20)));
    }
    assert.ok(loaded, 'the document loads');
    await act(() => new Promise((r) => setTimeout(r, 50)));
    const pressOn = async (id: string) => {
      const b = boxOf(el, id);
      const at = {
        dx: b.x + 3 - el.abs.width / 2,
        dy: b.y + 3 - el.abs.height / 2,
      };
      await act(async () => {
        fireEvent.mouseDown(el as unknown as DrawnNode, at);
        fireEvent.mouseUp(el as unknown as DrawnNode, at);
      });
      await act(() => new Promise((r) => setTimeout(r, 50)));
    };
    await pressOn('lab');
    assert.strictEqual(el.focusedElement?.attribs.id, 'inner');
    // blur() on the host blurs what in its tree has the focus, and not a
    // slotted child of its own (HTML 6.6.4, the unfocusing steps)
    const page = await scriptedPage(
      `<div id="host"><input id="slotted"></div><script>
       var host = document.getElementById('host');
       var root = host.attachShadow({ mode: 'open', delegatesFocus: true });
       root.innerHTML = '<input><slot></slot>';
       host.focus();
       var steps = [document.activeElement === host, !!root.activeElement];
       host.blur();
       steps.push(document.activeElement === document.body, root.activeElement);
       var slotted = document.getElementById('slotted');
       slotted.focus();
       host.blur();
       steps.push(document.activeElement === slotted);
       console.log('out ' + JSON.stringify(steps));
       </script>`,
    );
    assert.deepStrictEqual(JSON.parse(await page.until('out')), [
      true,
      true,
      true,
      null,
      true,
    ]);
    page.result.unmount();
  },
);

metric(
  'Enter follows the link that has the focus, with a click on it',
  async () => {
    // A browser activates a link from the keyboard with a click (HTML
    // 6.5.6): `detail` 0, the key's modifiers, and here a point on the
    // link, which the example browser asks for its `target`.
    const followed: { href: string; ev: X11MouseEvent<DrawnNode> }[] = [];
    const { el, focused } = await renderBetween(
      '<p>Read <a id="a" href="/221/" target="_blank">the long name of a ' +
        'design that wraps onto a second line of the paragraph</a>.</p>',
      {
        baseUrl: 'https://www.csszengarden.com/pages/alldesigns/',
        onLink: (href: string, ev: X11MouseEvent<DrawnNode>) =>
          followed.push({ href, ev }),
      },
    );
    await tabs(2, focused);
    assert.strictEqual(focused(), 'a');
    await userEvent.key(XK_SPACE);
    assert.strictEqual(followed.length, 0, 'Space is the page’s');
    await userEvent.key(XK_RETURN);
    assert.strictEqual(followed.length, 1);
    const [{ href, ev }] = followed;
    assert.strictEqual(href, 'https://www.csszengarden.com/221/');
    assert.strictEqual(ev.detail, 0);
    assert.strictEqual(ev.ctrlKey, false);
    const at = el.elementAtPoint(ev.x, ev.y);
    assert.ok(
      at && (at.attribs.id === 'a' || at.parent === boxOf(el, 'a').el),
      'the click is on the link',
    );
    await act(() => fireEvent.key(XK_RETURN, { modifiers: ['Control'] }));
    assert.strictEqual(followed.length, 2);
    assert.strictEqual(followed[1].ev.ctrlKey, true, 'Ctrl+Enter, Ctrl+click');
  },
);

metric(
  'Enter and Space press a button the document draws, and open a summary',
  async () => {
    const changes: string[] = [];
    const { el, focused } = await renderBetween(
      '<button id="c" value="go">Go</button>' +
        '<details><summary id="s">More</summary>' +
        '<a id="in" href="#">inside</a></details>',
      {
        onControlChange: (element: { attribs: Record<string, string> }) =>
          changes.push(element.attribs.id),
      },
    );
    await tabs(2, focused);
    assert.strictEqual(focused(), 'c');
    await userEvent.key(XK_RETURN);
    await userEvent.key(XK_SPACE);
    assert.deepStrictEqual(changes, ['c', 'c']);
    await userEvent.tab();
    assert.strictEqual(focused(), 's');
    // closed, the link in the details has no box, and is no stop
    await userEvent.tab();
    assert.strictEqual(focused(), 'after');
    await userEvent.tab({ shift: true });
    assert.strictEqual(focused(), 's');
    await userEvent.key(XK_RETURN);
    const details = boxOf(el, 's').el as unknown as {
      parent: { attribs: Record<string, string> };
    };
    assert.strictEqual(details.parent.attribs.open, '', 'opened');
    await userEvent.tab();
    assert.strictEqual(focused(), 'in', 'and what it shows is reached');
  },
);

metric(
  'Space ticks a checkbox the document draws, and its click is told after',
  async () => {
    // At `appearance: none` the page draws the box and a stop takes the
    // focus for it. HTML ticks it before its click is told, and the click
    // is told once: the stop's own click and the tick's were two.
    const events: string[] = [];
    const { el, focused } = await renderBetween(
      '<input id="c" type="checkbox" style="appearance:none;width:12px;' +
        'height:12px;border:1px solid">',
      {
        onDomEvent: (ev: { type: string; target: DocElement }) => {
          if (ev.type === 'click' || ev.type === 'change') {
            events.push(
              `${ev.type}:${ev.target.attribs.checked !== undefined}`,
            );
          }
          return true;
        },
      },
    );
    await tabs(2, focused);
    assert.strictEqual(focused(), 'c');
    await userEvent.key(XK_SPACE);
    await userEvent.key(XK_RETURN);
    assert.deepStrictEqual(events, ['click:true', 'change:true']);
    assert.strictEqual(boxOf(el, 'c').el!.attribs.checked, '');
  },
);

metric(
  'a summary opened builds its details, and nothing around them',
  async () => {
    const { el, focused } = await renderBetween(
      '<style>details[open] .in { color: #00aa00 }</style><body>' +
        '<div id="far">far</div><div><p>a</p><p>b</p><p>c</p><p>d</p></div>' +
        '<details id="d"><summary id="s">More</summary>' +
        '<p class="in" id="in">inside</p></details></body>',
    );
    await tabs(2, focused);
    assert.strictEqual(focused(), 's');
    const far = boxOf(el, 'far');
    await userEvent.key(XK_RETURN);
    assert.ok(boxOf(el, 'far') === far, 'what is around it was built');
    const inner = (boxOf(el, 'in') as unknown as { el: unknown }).el;
    assert.strictEqual(
      el.computedStyle(inner as never)?.color,
      'rgb(0, 170, 0)',
    );
  },
);

metric(
  'a page of links mounts a stop for a few of them, and Tab still walks them all',
  async () => {
    // a box each would be a node core walks for every hit test and every
    // paint, on a page of thousands of links
    const links = Array.from(
      { length: 300 },
      (_, i) => `<li><a id="l${i}" href="#${i}">design ${i}</a></li>`,
    ).join('');
    const { focused, stops, button } = await renderBetween(`<ul>${links}</ul>`);
    assert.ok(stops().length <= 2, `${stops().length} mounted before Tab`);
    const walked = await tabs(40, focused);
    assert.deepStrictEqual(walked, [
      'before',
      ...Array.from({ length: 39 }, (_, i) => `l${i}`),
    ]);
    assert.ok(stops().length <= 5, `${stops().length} mounted while in it`);
    // in from the far side, at the last
    await userEvent.tab({ shift: true });
    assert.strictEqual(focused(), 'l37');
    await act(() => {
      button('after').focus();
    });
    assert.deepStrictEqual(await tabs(2, focused, true), ['l299', 'l298']);
  },
);

metric('the link Tab reaches is scrolled into view', async () => {
  const links = Array.from(
    { length: 60 },
    (_, i) =>
      `<p style="margin:0;height:30px"><a id="l${i}" href="#">${i}</a></p>`,
  ).join('');
  const result = await renderX11(
    h(
      'box',
      {
        'data-testname': 'pane',
        style: { width: 400, height: 200, overflow: 'scroll' },
      },
      h(Html, { source: links, partial: false, 'data-testname': 'doc' }),
    ),
    { width: 440, height: 300, fonts: FONTS! },
  );
  void result;
  await act();
  const el = view(screen.getByTestName('doc') as DrawnNode);
  const pane = screen.getByTestName('pane') as DrawnNode & {
    scrollY: number;
  };
  // the pane first, which core makes a stop for having something to
  // scroll, and then the links in it
  await userEvent.tab();
  assert.ok((pane as unknown as Mounted).focused);
  for (let i = 0; i < 30; i += 1) await userEvent.tab();
  assert.strictEqual(el.focusedElement?.attribs.id, 'l29');
  await act();
  const box = el.elementRect(el.focusedElement!)!;
  // core scrolls by whole pixels, and a link's rect has fractions: DejaVu's
  // line is 16.3 pixels tall, and the link scrolled to the bottom ends 0.3
  // of a pixel past it
  assert.ok(
    box.y >= pane.scrollY - 1 && box.y + box.height <= pane.scrollY + 201,
    `l29 at ${box.y}..${box.y + box.height} in ${pane.scrollY}..${pane.scrollY + 200}`,
  );
});

for (const scale of [1, 2]) {
  metric(
    `a link in a box fixed to the viewport takes the focus where it is drawn, and the pane stays where it was scrolled to, at scale ${scale}`,
    async () => {
      // Its stop was placed where layout put the link, at the document's
      // top, and core scrolled the pane back up to it: Tab into a page's
      // fixed header half way down took the reader to the page's start,
      // where Chrome scrolls nothing
      const source =
        '<style>body{margin:0}#bar{position:fixed;top:10px;left:0;' +
        'height:20px}</style><div id="bar"><a id="head" href="#">top</a></div>' +
        '<div style="height:2000px"></div>';
      await renderX11(
        h(
          'box',
          {
            'data-testname': 'pane',
            style: { width: 400, height: 200, overflow: 'scroll' },
          },
          h(Html, { source, partial: false, 'data-testname': 'doc' }),
        ),
        { width: 440, height: 300, fonts: FONTS!, scale },
      );
      await act();
      const el = view(screen.getByTestName('doc') as DrawnNode);
      const pane = screen.getByTestName('pane') as DrawnNode & {
        scrollY: number;
        scrollTo(y: number): void;
      };
      await act(async () => pane.scrollTo(500));
      await userEvent.tab();
      await userEvent.tab();
      assert.strictEqual(el.focusedElement?.attribs.id, 'head');
      await act();
      // a pane's offsets are device pixels, as core keeps them
      assert.strictEqual(pane.scrollY, 500 * scale, 'the pane where it was');
      assert.strictEqual(
        el.elementRect(el.focusedElement!)!.y,
        510,
        'and the link where it is drawn',
      );
    },
  );
}

metric(
  "a Tab between two links in view repaints their rows, not the pane's viewport",
  async (t) => {
    const links = Array.from(
      { length: 60 },
      (_, i) =>
        `<p style="margin:0;height:30px"><a id="l${i}" href="#">${i}</a></p>`,
    ).join('');
    await renderX11(
      h(
        'box',
        { style: { width: 400, height: 200, overflow: 'scroll' } },
        h(Html, { source: links, partial: false, 'data-testname': 'doc' }),
      ),
      { width: 440, height: 300, fonts: FONTS! },
    );
    await act();
    const el = view(screen.getByTestName('doc') as DrawnNode);
    // the pane, then l0 and l1
    for (let i = 0; i < 3; i += 1) await userEvent.tab();
    await act();
    assert.strictEqual(el.focusedElement?.attribs.id, 'l1');
    const from = el.elementRect(el.focusedElement!)!;
    const damages: (Rect | null)[] = [];
    const paint = el.paint.bind(el);
    t.mock.method(el, 'paint', (ctx: Context2D) => {
      damages.push(el.paintDamage());
      paint(ctx);
    });
    await userEvent.tab();
    await act();
    assert.strictEqual(el.focusedElement?.attribs.id, 'l2');
    const to = el.elementRect(el.focusedElement!)!;
    // the rows the two rings are drawn in, each link at the top of its own
    // and its ring two pixels round it, which the damage rounds out a
    // pixel: core repainted the whole viewport of a pane a focus moved
    // inside until react-x11#813
    const top = (el as unknown as DrawnNode).abs.y;
    assert.ok(damages.length > 0, 'the rings repainted');
    for (const d of damages) {
      assert.ok(
        d && d.y >= top + from.y - 3 && d.y + d.height <= top + to.y + 31,
        `${JSON.stringify(d)} past the rows at ${from.y} and ${to.y}`,
      );
    }
  },
);

metric(
  'Tab after a press in the document goes on from where it landed',
  async () => {
    // HTML's sequential focus navigation starting point (6.6.4)
    const { el, focused } = await renderBetween(
      '<p><a id="a" href="#">a</a></p><p id="mid">some text to press on</p>' +
        '<p><a id="b" href="#">b</a> <a id="c" href="#">c</a></p>',
    );
    const mid = boxOf(el, 'mid');
    const at = (el as unknown as { abs: { x: number; y: number } }).abs;
    await userEvent.click(
      el as unknown as DrawnNode,
      {
        x: at.x + mid.x + 20,
        y: at.y + mid.y + mid.height / 2,
      } as never,
    );
    await userEvent.tab();
    assert.strictEqual(focused(), 'b');
    await userEvent.click(
      el as unknown as DrawnNode,
      {
        x: at.x + mid.x + 20,
        y: at.y + mid.y + mid.height / 2,
      } as never,
    );
    await userEvent.tab({ shift: true });
    assert.strictEqual(focused(), 'a');
  },
);

metric(
  'a stop is where its element is, in logical pixels, at scale 2',
  async () => {
    const { el, focused, stops } = await renderBetween(
      '<p style="margin:40px 0 0 30px"><a id="a" href="#">a link</a></p>',
      {},
      { scale: 2 },
    );
    await tabs(2, focused);
    assert.strictEqual(focused(), 'a');
    const stop = stops().find((n) => n.focused)!;
    const doc = el as unknown as { abs: { x: number; y: number } };
    const rect = el.elementRect(boxOf(el, 'a').el as never)!;
    const abs = (
      stop as unknown as {
        abs: { x: number; y: number; width: number; height: number };
      }
    ).abs;
    // the stop's box is device pixels, as every node's is, and the rect
    // the document measures logical ones
    assert.ok(Math.abs(abs.x - (doc.abs.x + rect.x * 2)) <= 1, `${abs.x}`);
    assert.ok(Math.abs(abs.y - (doc.abs.y + rect.y * 2)) <= 1, `${abs.y}`);
    assert.ok(Math.abs(abs.width - rect.width * 2) <= 1, `${abs.width}`);
    assert.ok(rect.y >= 40 && rect.x >= 30, `${rect.x},${rect.y}`);
  },
);

metric(
  'the selection’s keys still reach the document while a link has the focus',
  async () => {
    // core runs Ctrl+A on the surface that is focused, and a stop inside
    // it is focused instead
    const { focused } = await renderBetween(
      '<p>Some text and <a id="a" href="#">a link</a>.</p>',
    );
    await tabs(2, focused);
    assert.strictEqual(focused(), 'a');
    await act(() => fireEvent.key(0x61, { modifiers: ['Control'] }));
    const root = screen.getByTestName('doc') as DrawnNode & {
      textSelection: { isCollapsed: boolean; text: string } | null;
    };
    assert.ok(root.textSelection && !root.textSelection.isCollapsed);
    assert.match(root.textSelection.text, /Some text and a link/);
  },
);

metric(
  'a skip link hidden until it has the focus shows when Tab reaches it',
  async () => {
    // Wikipedia's "Jump to content": a pixel square, clipped and out of
    // the flow, while it is `:not(:focus)`. Its stop is where it moves to.
    const { el, focused, stops } = await renderBetween(
      '<style>body{margin:0} .skip:not(:focus){position:absolute;' +
        'width:1px;height:1px;overflow:hidden;clip:rect(1px,1px,1px,1px)}' +
        ' .skip{display:block} .skip:focus{padding:10px}</style>' +
        '<a id="skip" class="skip" href="#content">Jump to content</a>' +
        '<p id="content">The article.</p>',
    );
    const before = el.elementRect(boxOf(el, 'skip').el as never)!;
    assert.ok(before.width <= 1, `hidden: ${before.width}`);
    await tabs(2, focused);
    assert.strictEqual(focused(), 'skip');
    await act();
    const after = el.elementRect(boxOf(el, 'skip').el as never)!;
    assert.ok(after.width > 100, `shown: ${after.width}`);
    const stop = stops().find((n) => n.focused)!;
    const style = stop.props.style as { width: number; top: number };
    assert.strictEqual(style.width, after.width, 'the stop went with it');
    assert.strictEqual(style.top, after.y);
  },
);

test('the box a focus told to a page waits in draws nothing to the layers a window lifts', async () => {
  // A scroll container paints something to core's promotion whatever its
  // size, and one of no size at the window's corner was over every layer
  // that reached the corner — a slide's shadow — so with a page's scripts
  // on, a deck's slides never went on layers.
  const { node } = await render('<p>x</p>', 400, { onDomEvent: () => true });
  type Tree = { style?: Record<string, unknown>; children?: Tree[] };
  let root = node as unknown as Tree & { parent?: Tree };
  while (root.parent) root = root.parent as typeof root;
  const holders: Tree[] = [];
  const walk = (n: Tree): void => {
    if (n.style?.overflow === 'scroll' && n.style.width === 0) holders.push(n);
    for (const c of n.children ?? []) walk(c);
  };
  walk(root);
  assert.strictEqual(holders.length, 1, 'the key holder');
  assert.strictEqual(holders[0].style!.opacity, 0);
});

(SCRIPTS_CONTAINED ? test : test.skip)(
  'a focus whose element its own :focus hides is let go by the rendering update, and its blur reads the style without it',
  async () => {
    // HTML 8.1.7.3, the focus fixup; WPT
    // shadow-dom/focus/focus-shadowhost-display-none
    const page = await scriptedPage(
      `<style>#host:focus { display: none; }</style>
       <script>
       // made by the script, so no stop is there for it yet
       var host = document.body.appendChild(document.createElement('div'));
       host.id = 'host';
       host.attachShadow({ mode: 'open' }).innerHTML = '<input>';
       host.tabIndex = 0;
       host.focus();
       var steps = [getComputedStyle(host).display, document.activeElement === host];
       host.addEventListener('blur', function () {
         steps.push(getComputedStyle(host).display,
           document.activeElement === document.body);
         console.log('out ' + JSON.stringify(steps));
       });
       </script>`,
    );
    assert.deepStrictEqual(JSON.parse(await page.until('out')), [
      'none',
      true,
      'block',
      true,
    ]);
    page.result.unmount();
  },
);

test(
  'what takes the focus with no stop mounted yet is the activeElement its focus listener finds, and may let it go there',
  { skip: !SCRIPTS_CONTAINED },
  async () => {
    // WPT's svg/interact/scripted focus-events and composed.window: a link of
    // an SVG document found the root focused, and its blur() did nothing
    const page = await scriptedPage(
      '',
      5000,
      {},
      1,
      '',
      {},
      {
        contentType: 'image/svg+xml',
        source:
          '<svg xmlns="http://www.w3.org/2000/svg" xmlns:h="http://www.w3.org/1999/xhtml">' +
          '<a id="a" href="#"></a><a id="b" href="#"></a><h:script><![CDATA[' +
          'var a = document.getElementById("a"), b = document.getElementById("b");' +
          'var seen = [document.activeElement === document.documentElement];' +
          'a.onblur = function () { seen.push("a blurred"); };' +
          'b.onfocus = function () { seen.push(document.activeElement === b); b.blur(); };' +
          'b.onblur = function () { seen.push("b blurred"); };' +
          'a.focus(); b.focus();' +
          'seen.push(document.activeElement === document.documentElement);' +
          'setTimeout(function () {' +
          '  seen.push(document.activeElement === document.documentElement);' +
          '  console.log("seen " + seen.join()); }, 60);' +
          ']]></h:script></svg>',
      },
    );
    assert.strictEqual(
      await page.until('seen'),
      'true,a blurred,true,b blurred,true,true',
    );
    page.result.unmount();
  },
);

test(
  'a focus in a frame just made is told at once, before a view draws the frame',
  { skip: !SCRIPTS_CONTAINED },
  async () => {
    // WPT's shadow-dom/untriaged/events: no event came, since the view a
    // read of such a frame is answered by tells no one
    const page = await scriptedPage(
      '<script>var seen = [document.head && document.activeElement === document.body];' +
        'var f = document.body.appendChild(document.createElement("iframe"));' +
        'var d = f.contentDocument;' +
        'd.body.innerHTML = "<input id=i><div id=t tabindex=0>t</div>";' +
        'var i = d.getElementById("i"), t = d.getElementById("t");' +
        'i.onfocus = function () { seen.push("i"); };' +
        'i.onblur = function () { seen.push("i blurred"); };' +
        't.onfocus = function () { seen.push(d.activeElement === t); };' +
        'i.getBoundingClientRect(); i.focus(); t.focus();' +
        'console.log("seen " + seen.join());</script>',
    );
    assert.strictEqual(await page.until('seen'), 'true,i,i blurred,true');
    page.result.unmount();
  },
);

test(
  'a script in the head finds no activeElement, as there is no body yet',
  { skip: !SCRIPTS_CONTAINED },
  async () => {
    const page = await scriptedPage(
      '',
      5000,
      {},
      1,
      '',
      {},
      {
        source:
          '<!doctype html><html><head><script>console.log("seen " + document.activeElement)</script></head><body></body></html>',
      },
    );
    assert.strictEqual(await page.until('seen'), 'null');
    page.result.unmount();
  },
);

metric(
  'a customizable drop-down takes the focus, and its keys open and shut its picker',
  async () => {
    // A base-select drop-down is drawn by the document, so a stop takes
    // the focus for it; Enter and Space turn its picker over, an arrow
    // opens it and Escape shuts it, as Chrome 158's keys do
    const { el, focused } = await renderBetween(
      '<style>.b,.b::picker(select){appearance:base-select}</style>' +
        '<select class="b" id="d"><option id="oa">Apple</option>' +
        '<option>Banana</option></select>',
    );
    const open = () => {
      try {
        return !!boxOf(el, 'oa');
      } catch {
        return false;
      }
    };
    await tabs(2, focused);
    assert.strictEqual(focused(), 'd');
    await userEvent.key(XK_RETURN);
    assert.ok(open(), 'Enter opens it');
    await userEvent.key(XK_SPACE);
    assert.ok(!open(), 'Space shuts it');
    await userEvent.key(XK_DOWN);
    assert.ok(open(), 'an arrow opens it');
    await userEvent.key(XK_DOWN);
    assert.ok(open(), 'and keeps it open');
    await userEvent.key(XK_ESCAPE);
    assert.ok(!open(), 'Escape shuts it');
    assert.strictEqual(focused(), 'd', 'and the focus stays');
  },
);

metric(
  'a customizable drop-down’s picker takes the focus to its selected option, the arrows walk it, and Enter chooses and gives the focus back',
  async () => {
    // HTML 4.10.7, customizable select, as Chrome's keys have it: the
    // option selected takes the focus as the picker opens, past what is
    // disabled the arrows, Home and End move it, Enter chooses the option
    // and shuts the picker, and the select has the focus again
    const { el, focused } = await renderBetween(
      '<style>.b,.b::picker(select){appearance:base-select}</style>' +
        '<select class="b" id="d"><option id="oa">Apple</option>' +
        '<option id="ob" selected>Banana</option>' +
        '<option id="oc" disabled>Cherry</option>' +
        '<option id="od">Damson</option></select>',
    );
    const open = () => {
      try {
        return !!boxOf(el, 'oa');
      } catch {
        return false;
      }
    };
    const settle = async () => {
      for (let i = 0; i < 5; i++) await act();
    };
    await tabs(2, focused);
    assert.strictEqual(focused(), 'd');
    await userEvent.key(XK_RETURN);
    await settle();
    assert.ok(open(), 'Enter opens it');
    assert.strictEqual(focused(), 'ob', 'the selected option has the focus');
    await userEvent.key(XK_DOWN);
    await settle();
    assert.strictEqual(focused(), 'od', 'past the disabled one');
    await userEvent.key(XK_HOME);
    await settle();
    assert.strictEqual(focused(), 'oa');
    await userEvent.key(XK_RETURN);
    await settle();
    assert.ok(!open(), 'Enter shuts it');
    assert.strictEqual(focused(), 'd', 'and the select has the focus');
    const chosen = el.document?.children
      ? JSON.stringify(
          ['oa', 'ob'].map((id) => {
            const find = (n: {
              attribs?: Record<string, string>;
              children?: unknown[];
            }): boolean | null => {
              if (n.attribs?.id === id) return n.attribs.selected !== undefined;
              for (const c of (n.children ?? []) as (typeof n)[]) {
                const r = find(c);
                if (r !== null) return r;
              }
              return null;
            };
            return find(el.document as never);
          }),
        )
      : '';
    assert.strictEqual(chosen, '[true,false]', 'Apple is chosen');
  },
);

metric(
  'the option a customizable drop-down’s picker focuses as it opens is ringed where the keyboard opened it and not where a script did',
  async () => {
    // WPT's select-appearance-fallback-*: a script's showPicker() after a
    // press opens the picker with its selected option focused and no ring
    // round it, as Chrome draws it; Enter on the select rings it
    const { el, focused } = await renderBetween(
      '<style>.b,.b::picker(select){appearance:base-select}</style>' +
        '<select class="b" id="d"><option id="oa" selected>Apple</option>' +
        '<option id="ob">Banana</option></select>',
    );
    const settle = async () => {
      for (let i = 0; i < 5; i++) await act();
    };
    const select = [...elementsIn(el.document as unknown as DocElement)].find(
      (e) => e.attribs.id === 'd',
    )!;
    await act(async () => {
      assert.ok(el.interactive!.showPicker(select), 'a script opens it');
    });
    await settle();
    assert.strictEqual(focused(), 'oa', 'the selected option has the focus');
    assert.strictEqual(outlineOf(el, 'oa')[0], 'none', 'and no ring');
    await userEvent.key(XK_ESCAPE);
    await settle();
    assert.strictEqual(focused(), 'd');
    await userEvent.key(XK_RETURN);
    await settle();
    assert.strictEqual(focused(), 'oa', 'Enter opens it, the option focused');
    assert.strictEqual(outlineOf(el, 'oa')[0], 'auto', 'and ringed');
  },
);

/** A carousel of three slides between two links, its markers in a group
 *  after it, or before it, in a mode. */
function markerCarousel(group: string): string {
  return (
    '<style>#c{display:flex;overflow-x:auto;width:100px;height:40px;' +
    `scroll-marker-group:${group}}#c>div{flex:0 0 100%}` +
    '#c::scroll-marker-group{display:flex}' +
    '#c>div::scroll-marker{content:"";width:8px;height:8px;' +
    'background-color:rgb(0,0,0)}' +
    '#c>div::scroll-marker:target-current{background-color:rgb(0,0,255)}' +
    '#c>div::scroll-marker:focus{outline:2px solid rgb(255,0,0)}' +
    '</style><a id="a" href="#">a</a>' +
    '<div id="c"><div>1</div><div><a id="in" href="#">in</a></div>' +
    '<div>3</div></div><a id="b" href="#">b</a>'
  );
}

/** What holds the focus, a scroll marker by its place in its group. */
function markerAware(
  el: HtmlViewNode,
  focused: () => string | undefined,
): () => string | undefined {
  return () => {
    const place = markerPlace(el.focusedElement);
    return place ? `m${place.index}` : focused();
  };
}

metric(
  'in links mode Tab reaches every ::scroll-marker, after what the scroller holds where the group is after it',
  async () => {
    // CSS Overflow 5, 3.1.4 and 7.3
    const { el, focused } = await renderBetween(markerCarousel('after'));
    const at = markerAware(el, focused);
    assert.deepStrictEqual(await tabs(7, at), [
      'before',
      'a',
      'in',
      'm0',
      'm1',
      'm2',
      'b',
    ]);
    assert.deepStrictEqual(
      await tabs(4, at, true),
      ['m2', 'm1', 'm0', 'in'],
      'and back',
    );
  },
);

/** How far the carousel is scrolled across, in CSS pixels. */
function carouselScroll(el: HtmlViewNode): number {
  return el.scrollElementTo(findById(el.document, 'c')!, {}, true)?.x ?? NaN;
}

/** The outline width of each `::scroll-marker`, in the group's order. */
function markerOutlines(el: HtmlViewNode): number[] {
  type Laid = {
    pseudo?: string;
    style: { outlineWidth: number; outlineStyle: string };
    children: Laid[];
  };
  const out: number[] = [];
  const walk = (box: Laid): void => {
    if (box.pseudo === 'scroll-marker') {
      out.push(box.style.outlineStyle === 'none' ? 0 : box.style.outlineWidth);
    }
    for (const child of box.children) walk(child);
  };
  walk((el as unknown as { _tree: { root: Laid } })._tree.root);
  return out;
}

metric(
  'in tabs mode Tab reaches the active ::scroll-marker alone, and an arrow key moves the focus to the next and scrolls to its slide',
  async () => {
    // CSS Overflow 5, 3.1.4: a group in tabs mode is one stop, its active
    // marker, the others reached by the arrow keys, which activate them
    const { el, focused } = await renderBetween(markerCarousel('after tabs'), {
      animate: false,
    });
    const at = markerAware(el, focused);
    // the link in the second slide, which is not active, is passed over
    assert.deepStrictEqual(await tabs(5, at), [
      'before',
      'a',
      'm0',
      'b',
      'after',
    ]);
    await tabs(1, at, true);
    await tabs(1, at, true);
    assert.strictEqual(at(), 'm0');
    await act(async () => {
      await userEvent.key(XK_RIGHT);
    });
    await act();
    await act();
    assert.strictEqual(at(), 'm1', 'the arrow moved the focus');
    assert.strictEqual(carouselScroll(el), 100, 'and scrolled to the slide');
    await act(async () => {
      await userEvent.key(XK_LEFT);
    });
    await act();
    await act();
    assert.strictEqual(at(), 'm0');
    assert.strictEqual(carouselScroll(el), 0);
    // and the stop Tab reaches moves with the active marker, and Tab goes
    // from it into its slide, the scope it owns (3.1.4)
    await act(async () => {
      await userEvent.key(XK_RIGHT);
    });
    await act();
    await act();
    assert.deepStrictEqual(await tabs(2, at), ['in', 'b']);
    assert.deepStrictEqual(await tabs(3, at, true), ['in', 'm1', 'a']);
  },
);

metric(
  'Enter on a focused ::scroll-marker scrolls to its slide, the marker matches :focus, and the page has the scroller for its active element',
  async () => {
    const events: string[] = [];
    const { el, focused } = await renderBetween(markerCarousel('after'), {
      animate: false,
      onDomEvent: (e: { type: string; target: DocElement }) => {
        if (e.type === 'focusin' || e.type === 'focusout') {
          events.push(`${e.type}:${e.target.attribs.id ?? e.target.name}`);
        }
      },
    });
    const at = markerAware(el, focused);
    await tabs(5, at);
    assert.strictEqual(at(), 'm1');
    await act();
    await act();
    assert.deepStrictEqual(
      markerOutlines(el),
      [0, 2, 0],
      'the focused marker has its :focus outline',
    );
    await act(async () => {
      await userEvent.key(XK_RETURN);
    });
    await act();
    assert.strictEqual(carouselScroll(el), 100);
    // each focus the page heard of is the scroller's, and a move from one
    // marker to the next is none it hears
    await tabs(1, at);
    assert.strictEqual(at(), 'm2');
    assert.deepStrictEqual(events.slice(events.indexOf('focusin:in')), [
      'focusin:in',
      'focusout:in',
      'focusin:c',
    ]);
  },
);

metric(
  'a click on a ::scroll-marker in tabs mode gives it the focus, after it scrolls to its slide',
  async () => {
    const { el, focused } = await renderBetween(markerCarousel('after tabs'), {
      animate: false,
    });
    const at = markerAware(el, focused);
    type Laid = {
      pseudo?: string;
      x: number;
      y: number;
      width: number;
      height: number;
      children: Laid[];
    };
    const markers: Laid[] = [];
    const walk = (box: Laid): void => {
      if (box.pseudo === 'scroll-marker') markers.push(box);
      for (const child of box.children) walk(child);
    };
    walk((el as unknown as { _tree: { root: Laid } })._tree.root);
    const box = markers[2];
    const t = el as unknown as DrawnNode;
    const dx = box.x + box.width / 2 - t.abs.width / 2;
    const dy = box.y + box.height / 2 - t.abs.height / 2;
    await act(async () => {
      fireEvent.mouseDown(t, { dx, dy });
      fireEvent.mouseUp(t, { dx, dy });
    });
    await act();
    await act();
    assert.strictEqual(carouselScroll(el), 200);
    assert.strictEqual(at(), 'm2');
  },
);

/** The style of each box made for `pseudo`, in the tree's order. */
function pseudoStyles(
  el: HtmlViewNode,
  pseudo: string,
): { backgroundColor: string; outlineWidth: number; outlineStyle: string }[] {
  type Laid = {
    pseudo?: string;
    style: {
      backgroundColor: string;
      outlineWidth: number;
      outlineStyle: string;
    };
    children: Laid[];
  };
  const out: Laid['style'][] = [];
  const walk = (box: Laid): void => {
    if (box.pseudo === pseudo) out.push(box.style);
    for (const child of box.children) walk(child);
  };
  walk((el as unknown as { _tree: { root: Laid } })._tree.root);
  return out;
}

metric(
  'a slide of a group in tabs mode is a tabpanel, and the group is :focus-within while one of its markers has the focus',
  async () => {
    // CSS Overflow 5, 3.1.4 and 7.2
    const { el, focused } = await renderBetween(
      markerCarousel('after tabs').replace(
        '</style>',
        '#c::scroll-marker-group:focus-within{background-color:rgb(0,128,0)}</style>',
      ),
      { animate: false },
    );
    const slide = findById(el.document, 'c')!.children.find(
      (c) => (c as DocElement).name === 'div',
    ) as DocElement;
    assert.strictEqual(el.accessibility(slide)?.role, 'tabpanel');
    const at = markerAware(el, focused);
    const group = () => pseudoStyles(el, 'scroll-marker-group')[0];
    assert.notStrictEqual(group().backgroundColor, '#008000');
    await tabs(3, at);
    assert.strictEqual(at(), 'm0');
    await act();
    await act();
    assert.strictEqual(group().backgroundColor, '#008000');
    await tabs(1, at);
    await act();
    await act();
    assert.notStrictEqual(group().backgroundColor, '#008000');
  },
);

metric(
  'an enabled ::scroll-button() is a Tab stop before its scroller, Enter scrolls a page its way, and a disabled one takes no focus',
  async () => {
    // CSS Overflow 5, 4 and 7.3: the buttons come before the scroller
    // itself, a disabled one is no focusable area (WPT's
    // scroll-button-disabled-no-focus)
    const { el, focused } = await renderBetween(
      markerCarousel('after').replace(
        '</style>',
        '#c::scroll-button(*){content:"";display:block;width:10px;height:10px}' +
          '#c::scroll-button(*):focus{outline:3px solid rgb(0,0,255)}</style>',
      ),
      { animate: false },
    );
    const at = (): string | undefined => {
      const place = markerPlace(el.focusedElement);
      if (place?.kind === 'button') return place.direction;
      return markerAware(el, focused)();
    };
    // at the start, only inline-end can scroll
    assert.deepStrictEqual(await tabs(4, at), [
      'before',
      'a',
      'inline-end',
      'in',
    ]);
    await tabs(1, at, true);
    assert.strictEqual(at(), 'inline-end');
    await act();
    await act();
    assert.deepStrictEqual(
      pseudoStyles(el, 'scroll-button').map((s) =>
        s.outlineStyle === 'none' ? 0 : s.outlineWidth,
      ),
      [0, 0, 3, 0],
      'the focused button has its :focus outline',
    );
    await act(async () => {
      await userEvent.key(XK_RETURN);
    });
    await act();
    await act();
    assert.strictEqual(carouselScroll(el), 85);
    // and now inline-start can scroll back, and is a stop before it
    assert.deepStrictEqual(await tabs(1, at, true), ['inline-start']);
  },
);

test('a focusgroup attribute: its behavior wherever it stands, the axes and wrapping it implies, and none opts out', () => {
  const [root] = parseFragment(
    '<div><div id="t" focusgroup="toolbar"></div>' +
      '<div id="tl" focusgroup="tablist"></div>' +
      '<div id="tb" focusgroup="tablist block nowrap"></div>' +
      '<div id="r" focusgroup="radiogroup"></div>' +
      '<div id="l" focusgroup="listbox wrap"></div>' +
      '<div id="m" focusgroup="wrap menu nomemory"></div>' +
      '<div id="f" focusgroup="feed wrap"></div>' +
      '<div id="x" focusgroup="invalid toolbar"></div>' +
      '<div id="w" focusgroup="wrap block"></div>' +
      '<div id="n" focusgroup="toolbar none"></div>' +
      '<div id="e" focusgroup=""></div></div>',
  ) as DocElement[];
  const by = (id: string) =>
    focusGroupOf([...elementsIn(root)].find((e) => e.attribs.id === id)!);
  const axes = (id: string) => {
    const g = by(id);
    return g && [g.behavior, g.inline, g.block, g.wrap, g.memory];
  };
  assert.deepStrictEqual(axes('t'), ['toolbar', true, false, false, true]);
  assert.deepStrictEqual(axes('tl'), ['tablist', true, false, true, true]);
  assert.deepStrictEqual(axes('tb'), ['tablist', false, true, false, true]);
  assert.deepStrictEqual(axes('r'), ['radiogroup', true, true, true, true]);
  assert.deepStrictEqual(axes('l'), ['listbox', false, true, true, true]);
  assert.deepStrictEqual(axes('m'), ['menu', false, true, true, false]);
  // a feed's edges are hard
  assert.deepStrictEqual(axes('f'), ['feed', false, true, false, true]);
  assert.deepStrictEqual(axes('x'), ['toolbar', true, false, false, true]);
  for (const id of ['w', 'n', 'e']) assert.strictEqual(by(id), null, id);
  // an arrow key's axis turns with the writing mode and the direction
  const flow = { vertical: false, lr: false, rtl: true };
  assert.deepStrictEqual(arrowStep('left', flow), {
    axis: 'inline',
    forward: true,
  });
  assert.deepStrictEqual(
    arrowStep('left', { vertical: true, lr: false, rtl: false }),
    { axis: 'block', forward: true },
  );
  assert.deepStrictEqual(
    arrowStep('down', { vertical: true, lr: false, rtl: false }),
    { axis: 'inline', forward: true },
  );
});

test('Tab reaches one item of each focusgroup segment: the focused one, the one it last left, the focusgroupstart, else the first', () => {
  // the scoped focusgroup explainer, and WPT's sequential-navigation tests:
  // what opts out and a nested focusgroup's items cut segments
  const { byId, stops, id } = stopsIn(
    '<button id="before">b</button>' +
      '<div focusgroup="toolbar">' +
      '<button id="a1">1</button><button id="a2" focusgroupstart>2</button>' +
      '<span focusgroup="none"><button id="out">o</button></span>' +
      '<button id="a3">3</button><input id="field">' +
      '<button id="a4">4</button><span id="neg" tabindex="-1">n</span>' +
      '<div focusgroup="menu nomemory">' +
      '<button id="i1">i1</button><button id="i2" focusgroupstart>i2</button>' +
      '</div>' +
      '<button id="a5">5</button></div>' +
      '<button id="after">a</button>',
  );
  const step = (from: string | null, back = false) =>
    id(stepFrom(stops, from === null ? null : byId.get(from)!, back));
  const walk = (from: string, back = false) => {
    const out: (string | null)[] = [];
    let at: string | null = from;
    for (let n = 0; n < 12 && at; n += 1) {
      at = step(at, back);
      if (at) out.push(at);
    }
    return out;
  };
  assert.deepStrictEqual(walk('before'), [
    'a2',
    'out',
    'a3',
    'i2',
    'a5',
    'after',
  ]);
  // and back, entering each segment where it enters it going forward
  assert.deepStrictEqual(walk('after', true), [
    'a5',
    'i2',
    'a3',
    'out',
    'a2',
    'before',
  ]);
  // from an item that is no entry, Tab leaves its segment
  assert.strictEqual(step('a1'), 'out');
  assert.strictEqual(step('a1', true), 'before');
  // and so it does from one a negative tabindex keeps from Tab
  assert.strictEqual(step('neg'), 'i2');
  assert.strictEqual(step('neg', true), 'out');
  // a field keeps the arrow keys, so Tab goes to the items beside it
  assert.strictEqual(step('field'), 'a4');
  assert.strictEqual(step('field', true), 'a3');
  // an owner with memory comes back to the item that last had the focus;
  // one without, to its focusgroupstart
  noteFocusGroupFocus(byId.get('a1')!);
  noteFocusGroupFocus(byId.get('i1')!);
  assert.strictEqual(step('before'), 'a1');
  assert.strictEqual(step('a4'), 'i2');
});

metric(
  'the arrow keys move the focus through a focusgroup along its axes, wrapping where it wraps, past what is not one of its items',
  async () => {
    const { focused } = await renderBetween(
      '<div focusgroup="toolbar">' +
        '<button id="t1">1</button><span id="t2" tabindex="-1">2</span>' +
        '<span focusgroup="none"><button id="out">o</button></span>' +
        '<button id="t3">3</button>' +
        '<div id="inner" focusgroup="toolbar" tabindex="0">' +
        '<button id="i1">i1</button><button id="i2">i2</button></div>' +
        '<input id="field" placeholder="field"><button id="t4">4</button></div>' +
        '<div focusgroup="menu" dir="rtl">' +
        '<button id="m1">m1</button><button id="m2">m2</button></div>' +
        '<div focusgroup="tablist" dir="rtl">' +
        '<button id="r1">r1</button><button id="r2">r2</button></div>',
    );
    const key = async (keysym: number) => {
      await act(async () => {
        await userEvent.key(keysym);
      });
      await act();
      return focused();
    };
    await tabs(2, focused);
    assert.strictEqual(focused(), 't1');
    // past the item a negative tabindex keeps, and what opts out
    assert.strictEqual(await key(XK_RIGHT), 't3');
    // the nested owner is an item, and what it holds is not
    assert.strictEqual(await key(XK_RIGHT), 'inner');
    assert.strictEqual(await key(XK_RIGHT), 'field');
    // a field keeps its arrow keys
    assert.strictEqual(await key(XK_RIGHT), 'field');
    assert.strictEqual(await key(XK_LEFT), 'field');
    assert.strictEqual(await key(XK_HOME), 'field');
    // a toolbar does not wrap, nor move down
    assert.strictEqual(await key(XK_UP), 'field');
    await tabs(1, focused);
    assert.strictEqual(focused(), 't4');
    assert.strictEqual(await key(XK_RIGHT), 't4');
    assert.strictEqual(await key(XK_DOWN), 't4');
    assert.strictEqual(await key(XK_HOME), 't1');
    assert.strictEqual(await key(XK_END), 't4');
    // a menu moves down and up and wraps, whatever its direction
    await tabs(1, focused);
    assert.strictEqual(focused(), 'm1');
    assert.strictEqual(await key(XK_RIGHT), 'm1');
    assert.strictEqual(await key(XK_DOWN), 'm2');
    assert.strictEqual(await key(XK_DOWN), 'm1');
    assert.strictEqual(await key(XK_UP), 'm2');
    // in a right-to-left tablist, Left is forward
    await tabs(1, focused);
    assert.strictEqual(focused(), 'r1');
    assert.strictEqual(await key(XK_LEFT), 'r2');
    assert.strictEqual(await key(XK_LEFT), 'r1');
  },
);

metric(
  'the arrow keys go along the rows and columns of a grid focusgroup, over spans and gaps, and past its edges by its modifiers',
  async () => {
    // WPT's focusgroup/tentative/grid-navigation
    const grid = (id: string, words: string) =>
      `<table id="${id}" focusgroup="grid ${words}"><tr><td id="${id}1" tabindex="0">1</td>` +
      `<td id="${id}2" tabindex="0" rowspan="2">2</td><td id="${id}3">3</td>` +
      `<td id="${id}4" tabindex="0">4</td></tr>` +
      `<tr><td id="${id}5"><button id="${id}6">6</button></td>` +
      `<td id="${id}7" tabindex="0" colspan="2">7</td></tr></table>`;
    const { focused, el } = await renderBetween(
      grid('h', '') +
        grid('f', 'flow') +
        grid('w', 'wrap nowrap colwrap') +
        '<div id="no" focusgroup="grid"><button id="n1">1</button>' +
        '<button id="n2">2</button></div>',
    );
    const from = async (id: string, keysym: number) => {
      await act(async () => {
        el.interactive!.focus(findById(el.document, id)!);
      });
      await act(async () => {
        await userEvent.key(keysym);
      });
      await act();
      return focused();
    };
    assert.strictEqual(await from('h1', XK_RIGHT), 'h2');
    assert.strictEqual(await from('h2', XK_RIGHT), 'h4', 'past no item');
    assert.strictEqual(await from('h4', XK_DOWN), 'h7', 'into a span');
    assert.strictEqual(await from('h7', XK_LEFT), 'h2', 'a span back');
    assert.strictEqual(await from('h1', XK_DOWN), 'h6', "a cell's button");
    assert.strictEqual(await from('h4', XK_RIGHT), 'h4', 'a hard edge');
    assert.strictEqual(await from('f4', XK_RIGHT), 'f6', 'the next row');
    assert.strictEqual(await from('f6', XK_DOWN), 'f2', 'the next column');
    assert.strictEqual(await from('w4', XK_RIGHT), 'w4', 'two that disagree');
    assert.strictEqual(await from('n1', XK_RIGHT), 'n1', 'no table, no grid');
  },
);

metric(
  "a focusgroup's owner and items take its behavior's roles where they have none of their own",
  async () => {
    const { el } = await renderBetween(
      '<div id="tl" focusgroup="tablist"><span id="tab" tabindex="0">t</span>' +
        '<button id="btn">b</button><a id="link" href="#">l</a></div>' +
        '<ul id="list" focusgroup="menu"><li id="li" tabindex="0">i</li></ul>' +
        '<div id="feed" focusgroup="feed"><div id="art" tabindex="0">a</div>' +
        '<button id="fb">b</button></div>' +
        '<div id="tb" focusgroup="toolbar"><button id="tbb">b</button></div>',
    );
    const role = (id: string) =>
      el.accessibleNow(findById(el.document, id) as unknown as DocElement)
        ?.role;
    assert.strictEqual(role('tl'), 'tablist');
    assert.strictEqual(role('tab'), 'tab');
    assert.strictEqual(role('btn'), 'tab');
    assert.strictEqual(role('link'), 'link');
    // a list stays a list, and its items take no menu's role
    assert.strictEqual(role('list'), 'list');
    assert.strictEqual(role('li'), 'listitem');
    assert.strictEqual(role('feed'), 'feed');
    assert.strictEqual(role('art'), 'article');
    assert.strictEqual(role('fb'), 'button');
    assert.strictEqual(role('tb'), 'toolbar');
    assert.strictEqual(role('tbb'), 'button');
  },
);

(SCRIPTS_CONTAINED ? test : test.skip)(
  'interactivity: inert keeps the focus and the pointer from an element and what it holds, but for what says auto, under the inert attribute and a modal dialog',
  async () => {
    // WPT's css-ui/interactivity-inert-*
    const page = await scriptedPage(
      `<div id="i" style="interactivity: inert; width: 50px; height: 20px"></div>
       <input id="out"><div style="interactivity: inert"><input id="in"><div style="interactivity: auto"><input id="auto"></div></div>
       <div inert id="a"><b id="b">b</b><b id="c" style="interactivity: auto">c</b><input id="e" style="interactivity: auto"><dialog id="d">d</dialog></div>
       <script>
       var out = [], of = function (id) { return getComputedStyle(document.getElementById(id)).interactivity; };
       var active = function () { return document.activeElement.id; };
       document.getElementById('out').focus();
       document.getElementById('in').focus(); out.push(active());
       document.getElementById('auto').focus(); out.push(active());
       // the attribute's inertness is no style's to take back (WPT's
       // inert-node-is-uneditable)
       document.getElementById('e').focus(); out.push(active());
       var i = document.getElementById('i'), r = i.getBoundingClientRect();
       var at = function () { return document.elementFromPoint(r.left + 9, r.top + 9) === i; };
       out.push(at()); i.style.interactivity = 'auto'; out.push(at());
       out.push(of('a'), of('b'), of('c'), of('d'));
       document.getElementById('d').showModal(); out.push(of('d'));
       console.log('out ' + out.join(' '));
       </script>`,
    );
    assert.strictEqual(
      await page.until('out'),
      'out auto auto false true inert inert auto inert auto',
    );
    page.result.unmount();
  },
);

(SCRIPTS_CONTAINED ? test : test.skip)(
  'a document hears focusreset in the observers’ microtask after its focused element is taken out, unless something is focused first',
  async () => {
    // WPT's focus/focusreset
    const page = await scriptedPage(
      `<button id="a">a</button><button id="b">b</button><button id="c">c</button><div id="to"></div><script>
       var out = [], el = function (id) { return document.getElementById(id); };
       document.onfocusreset = function (e) { out.push('reset:' + e.isTrusted + e.bubbles); };
       var step = function (s) { return new Promise(function (r) { setTimeout(r, 0); }).then(function () { out.push(s); }); };
       (async function () {
         el('a').focus(); el('to').moveBefore(el('a'), null); await step('moved');
         new MutationObserver(function (l, o) { out.push('seen'); o.disconnect(); }).observe(el('to'), { childList: true });
         el('a').remove(); out.push('sync'); await step('removed');
         el('b').focus(); el('b').remove(); el('c').focus(); await step('focused');
         el('c').blur(); el('c').remove(); await step('blurred');
         console.log('out ' + out.join(' '));
       })();
       </script>`,
    );
    assert.strictEqual(
      await page.until('out'),
      'moved sync seen reset:truefalse removed focused blurred',
    );
    page.result.unmount();
  },
);

(SCRIPTS_CONTAINED ? test : test.skip)(
  'a page reads focusGroup as a token list over the attribute, and focusGroupStart as a flag, on HTML, SVG and MathML elements',
  async () => {
    // WPT's focusgroup/tentative/idl-reflection
    const page = await scriptedPage(
      `<div id="g" focusgroup="toolbar"></div><script>
       var g = document.getElementById('g');
       var list = g.focusGroup;
       var steps = [list instanceof DOMTokenList, list === g.focusGroup,
         list.value, list.contains('toolbar')];
       g.focusGroup = 'tablist wrap';
       steps.push(g.getAttribute('focusgroup'), list === g.focusGroup,
         list.contains('wrap'), list.supports('nomemory'),
         list.supports('horizontal'), g.focusGroupStart);
       g.focusGroupStart = true;
       steps.push(g.hasAttribute('focusgroupstart'));
       var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
       svg.focusGroup.value = 'menu';
       var math = document.createElementNS(
         'http://www.w3.org/1998/Math/MathML', 'math');
       math.focusGroupStart = true;
       steps.push(svg.getAttribute('focusgroup'),
         math.hasAttribute('focusgroupstart'));
       console.log('out ' + JSON.stringify(steps));
       </script>`,
    );
    assert.deepStrictEqual(JSON.parse(await page.until('out')), [
      true,
      true,
      'toolbar',
      true,
      'tablist wrap',
      true,
      true,
      true,
      false,
      false,
      true,
      'menu',
      true,
    ]);
    page.result.unmount();
  },
);

test('an element of display: contents takes a script’s focus where what it is in is drawn', async () => {
  // WPT's css-display/focus/display-contents-focus
  const page = await scriptedPage(
    '<style>.c{display:contents}</style><button id="a" class="c">x</button>' +
      '<div class="c"><div id="b" class="c" tabindex="-1"></div></div>' +
      '<div hidden><button id="d" class="c">x</button></div><script>' +
      'var out=[a,b,d].map(function(e){document.activeElement.blur();' +
      'e.focus();return document.activeElement===e});' +
      'requestAnimationFrame(function(){requestAnimationFrame(function(){' +
      'b.focus();setTimeout(function(){console.log("out "+out+","+' +
      '(document.activeElement===b))},100)})})</script>',
  );
  assert.strictEqual(await page.until('out'), 'true,true,false,true');
});

test("an SVG document's root is focusable, and no svg in it or in HTML is", async () => {
  // SVG 2, 15.6, and WPT's embedded-document-root-focus
  const focusable = async (source: string, contentType: string) => {
    const result = await renderX11(
      h(Html, { source, contentType, partial: false, 'data-testname': 'doc' }),
      { backend: 'mock' },
    );
    const { document } = view(screen.getByTestName('doc') as DrawnNode);
    const found = [...elementsIn(document as unknown as DocElement)].filter(
      (el) => el.name === 'svg',
    );
    const out = found.map((el) => focusableElement(el));
    result.unmount();
    return out;
  };
  const inner = '<svg xmlns="http://www.w3.org/2000/svg"><svg/></svg>';
  assert.deepStrictEqual(await focusable(inner, 'image/svg+xml'), [
    true,
    false,
  ]);
  assert.deepStrictEqual(
    await focusable(`<!doctype html><body>${inner}`, 'text/html'),
    [false, false],
  );
});

(SCRIPTS_CONTAINED ? test : test.skip)(
  'an open attribute taken away closes its dialog, with close told and the focus given back to nothing',
  async () => {
    // WPT's dialog-close-via-attribute
    const page = await scriptedPage(
      `<button id="b">b</button><dialog id="d"><button id="in">in</button></dialog><dialog id="n">n</dialog><dialog id="o" open>o</dialog><script>
       var out = [], el = function (id) { return document.getElementById(id); };
       ['d', 'n', 'o'].forEach(function (id) { ['close', 'cancel'].forEach(function (t) { el(id).addEventListener(t, function () { out.push(id + ':' + t); }); }); });
       el('b').focus(); el('d').showModal(); el('n').show();
       el('d').removeAttribute('open'); out.push(el('d').matches(':modal'));
       el('n').open = false;
       // one only its attribute had open hears nothing (WPT's dialog-open)
       el('o').open = false; el('o').open = true; el('o').open = false;
       setTimeout(function () {
         out.push(document.activeElement.id || document.activeElement.localName);
         el('d').showModal(); el('d').close();
         setTimeout(function () { console.log('out ' + out.join(' ')); }, 0);
       }, 0);
       </script>`,
    );
    const out = (await page.until('out')) as string;
    assert.match(out, /^false d:close n:close (body|in) d:close$/);
    page.result.unmount();
  },
);

(SCRIPTS_CONTAINED ? test : test.skip)(
  'a form the parser gave controls it does not hold leaves them as it goes, and keeps them as all move together',
  async () => {
    // WPT's form-removal-resets-form-owner
    const page = await scriptedPage(
      `<div><table id="t"><form id="f"><tr><td><input id="i"></td></tr></table></form></div>
       <div><table><form id="g"><tr><td><input id="j"></td></tr></table></form></div>
       <form id="o"></form><script>
       var el = function (id) { return document.getElementById(id); };
       var of = function (id) { var f = el(id).form; return f ? f.id : f; };
       var out = [of('i'), of('j')];
       el('o').append(el('t')); out.push(of('i'), new FormData(el('f')).has('x'));
       var f = el('f'); f.remove(); out.push(of('i'));
       var g = el('g'); g.remove(); out.push(of('j'));
       document.body.append(g); out.push(of('j'), g.elements.length);
       console.log('out ' + out.join(' '));
       </script>`,
    );
    assert.strictEqual(await page.until('out'), 'f g f false o   0');
    page.result.unmount();
  },
);

(SCRIPTS_CONTAINED ? test : test.skip)(
  'the small answers of a page’s elements: a switch is never indeterminate, a template’s htmlFor, a text track taken out, a canvas reset clean',
  async () => {
    const page = await scriptedPage(
      `<input id="s" type="checkbox" switch><template id="t" for="x"></template><video id="v"><track></video><script>
       var el = function (id) { return document.getElementById(id); }, out = [];
       el('s').indeterminate = true; out.push(el('s').matches(':indeterminate'));
       el('s').removeAttribute('switch'); out.push(el('s').matches(':indeterminate'));
       out.push(el('t').htmlFor);
       var v = el('v'), made = v.addTextTrack('captions'), refused = function (f) { try { f(); return 'no'; } catch (e) { return e.name; } };
       out.push(v.textTracks.length); v.removeTextTrack(made);
       out.push(v.textTracks.length, refused(function () { v.removeTextTrack(made); }), refused(function () { v.removeTextTrack(v.textTracks[0]); }), refused(function () { v.removeTextTrack({}); }));
       v.textTracks.onremovetrack = function (e) { out.push(e.track === made); console.log('out ' + out.join(' ')); };
       </script>`,
    );
    assert.strictEqual(
      await page.until('out'),
      'false true x 2 1 NotFoundError NotFoundError TypeError true',
    );
    page.result.unmount();
  },
);

(SCRIPTS_CONTAINED ? test : test.skip)(
  'a popover attribute taken away as its popover shows tells both toggles, and a popover moved to another document as it hides stays shown there',
  async () => {
    // WPT's popover-events and popover-move-documents-during-hide
    const page = await scriptedPage(
      `<div id="p" popover><input id="i" autofocus></div><div id="m" popover>m</div><iframe id="f"></iframe><script>
       var out = [], el = function (id) { return document.getElementById(id); };
       el('p').addEventListener('toggle', function (e) { out.push(e.oldState + '>' + e.newState); });
       el('i').addEventListener('focus', function () { el('p').removeAttribute('popover'); }, { once: true });
       el('p').showPopover();
       setTimeout(function () {
         var m = el('m'), other = el('f').contentDocument;
         m.showPopover();
         m.addEventListener('beforetoggle', function () { other.body.append(m); m.showPopover(); }, { once: true });
         try { m.hidePopover(); } catch (e) { out.push(e.name); }
         out.push(m.ownerDocument === other, m.matches(':popover-open'));
         console.log('out ' + out.join(' '));
       }, 0);
       </script>`,
    );
    assert.strictEqual(
      await page.until('out'),
      'open>closed closed>open InvalidStateError true true',
    );
    page.result.unmount();
  },
);

(SCRIPTS_CONTAINED ? test : test.skip)(
  'Tab goes on from where setSequentialFocusStartingPoint() says, and Enter on a box submits its form and ticks nothing',
  async () => {
    // WPT's setSequentialFocusStartingPoint and implicit-submission
    const page = await scriptedPage(
      `<button id="a">a</button><div id="d">d</div><form id="f"><input id="c" type="checkbox"><button id="s">s</button></form><p id="p" style="position:absolute;top:0;left:150px;margin:0;width:40px;height:20px"></p><script>
       var el = function (id) { return document.getElementById(id); };
       el('p').onclick = function () { document.setSequentialFocusStartingPoint(el('d').firstChild); console.log('clicked'); };
       var refused; try { document.setSequentialFocusStartingPoint(null); } catch (e) { refused = e.name; }
       el('f').onsubmit = function (e) { e.preventDefault(); console.log('submit ' + (e.submitter && e.submitter.id) + el('c').checked); };
       el('c').onfocus = function () { console.log('focus c'); };
       console.log('out ' + refused + (document.activeElement === document.body));
       </script>`,
    );
    assert.strictEqual(await page.until('out'), 'TypeErrortrue');
    const [node] = screen.all((n) => n.kind === 'htmlview') as DrawnNode[];
    const at = boxOf(node as unknown as HtmlViewNode, 'p');
    const from = {
      dx: at.x + 20 - node.abs.width / 2,
      dy: at.y + 10 - node.abs.height / 2,
    };
    await act(async () => {
      fireEvent.mouseDown(node, from);
      fireEvent.mouseUp(node, from);
    });
    await page.until('clicked');
    await userEvent.tab();
    await page.until('focus');
    await userEvent.key(XK_RETURN);
    assert.strictEqual(await page.until('submit'), 'sfalse');
    page.result.unmount();
  },
);

(SCRIPTS_CONTAINED ? test : test.skip)(
  'a canvas reset after another origin’s image was drawn on it is read again',
  async () => {
    // WPT's security.reset.cross
    const url = 'https://elsewhere.example/a.png';
    const page = await scriptedPage(
      `<img id="i" src="${url}"><canvas id="c" width="4" height="4"></canvas><script>
       onload = function () {
         var c = document.getElementById('c'), x = c.getContext('2d'), out = [];
         var read = function () { try { c.toDataURL(); return 'read'; } catch (e) { return e.name; } };
         x.drawImage(document.getElementById('i'), 0, 0); out.push(read());
         x.reset(); out.push(read());
         console.log('out ' + out.join(' '));
       };
       </script>`,
      5000,
      { [url]: solidPng(2, 2, [0, 0, 0]) },
    );
    assert.strictEqual(await page.until('out'), 'SecurityError read');
    page.result.unmount();
  },
);
