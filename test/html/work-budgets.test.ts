// Work budgets: what `<Html>` may do for a small change, counted (`work.ts`).
//
// A slow page is mostly not a big page. It is one where a small change did
// work the size of the document: a `<script>` in the `<head>` that restyled
// every element, a shadow made again at every paint. The documents here are
// small and alike, so that work of the document's size stands out, and a
// budget is what each change may cost. Nothing here reads a clock.
//
// A budget is a ceiling, so a change that does less passes; a kind of work a
// scenario does not name is one it may not do at all. A change that has to
// raise one says why in its PR. `WORK=print` prints what each scenario
// measured, to set or tighten them by.
//
// A fix for a slowdown adds the change that was slow here, beside the ones it
// is like, with the selector or the style that made it slow in the sheet.
import { afterEach } from 'node:test';
import assert from 'node:assert';
import { act, cleanup, fireEvent, screen } from 'react-x11/test';
import type { DrawnNode } from 'react-x11';
import {
  appendChild,
  createHtmlElement,
  createText,
  removeNode,
} from '../../src/html/index.js';
import type {
  Element,
  HtmlChange,
  HtmlViewNode,
  ResourceResult,
} from '../../src/html/index.js';
import { animationClock } from '../../src/html/animation-clock.js';
import { resizeClock } from '../../src/html/node.js';
import { boxLayoutsMade } from '../../src/html/layout/block.js';
import { boxesMade } from '../../src/html/layout/boxes.js';
import { holdClock } from '../held-clock.js';
import {
  boxOf,
  findById,
  imagesIn,
  metric,
  paneOf,
  render,
  renderScrolled,
  solidPng,
  view,
} from './harness.js';
import { workOf } from './work.js';
import type { Work } from './work.js';

afterEach(cleanup);

/** The most each kind of work may come to; what is not named may not be done
 *  at all. */
type Budget = Partial<Work>;

/**
 * The stylesheet every document here has: shapes of selector that have made
 * a small change reach a whole page, in sites this renderer has shown.
 */
const SHEET = [
  'body{margin:0;font:12px sans-serif}',
  '.list{border-radius:8px;overflow:hidden}',
  '.row{display:flex;gap:4px;border:1px solid #ccc;padding:2px;position:relative}',
  '.row:hover{background:#eeeeff}',
  '.cell{flex:1;min-width:0}',
  // `:not(:empty) ~` made a `<script>` in the `<head>` restyle the `<body>`
  '.row>.cell:not(:empty)~.tail{color:#333}',
  // `:has()` above its subject
  '.card:has(a:hover) .label{color:red}',
  '.on{color:red}',
].join('\n');

/** Tests of where a child sits, which made a node put at the end of the body
 *  restyle all of it. */
const POSITIONAL = [
  '.list>:nth-child(2)>:first-child>*{color:#444}',
  '.list>:not(:last-child) .label{margin-right:1px}',
].join('\n');

/** A test of where a row sits before a sibling combinator, which made a row
 *  appended to the list restyle every row after the one it names. */
const POSITIONAL_SIBLING = [
  '.list>:first-child~.row .label{color:#555}',
  '.list>:nth-child(2)+.row .cell{margin-left:1px}',
].join('\n');

/** A `:has()` at the root, which any change may answer otherwise. */
const ROOT_HAS = 'html:has([data-lock]) body{overflow:hidden}';

const ALL = `${POSITIONAL}\n${ROOT_HAS}`;

const rows = (n: number) =>
  Array.from(
    { length: n },
    (_, i) =>
      `<div class="row card" id="r${i}"><span class="cell label">row ${i}</span>` +
      `<span class="cell"><a href="#x">link</a></span><span class="cell tail">end</span></div>`,
  ).join('');

const listPage = (n: number, css = '', first = '') =>
  `<!doctype html><html><head><style>${SHEET}\n${css}</style></head><body>` +
  `${first}<div id="list" class="list">${rows(n)}</div></body></html>`;

/** Rows in a list: 5 elements each, so a thousand elements. */
const ROWS = 200;

const PRINT = !!process.env.WORK;

/** Hold each kind of work to its ceiling. */
function within(t: { name: string }, work: Work, budget: Budget): void {
  if (PRINT) {
    const done = Object.fromEntries(
      Object.entries(work).filter(([, value]) => value > 0),
    );
    console.log(`${t.name}: ${JSON.stringify(done)}`);
  }
  const over = Object.entries(work)
    .map(([kind, done]) => [kind, done, budget[kind as keyof Work] ?? 0])
    .filter(([, done, most]) => (done as number) > (most as number))
    .map(([kind, done, most]) => `${kind}: ${done} (budget ${most})`);
  assert.deepStrictEqual(over, [], `over budget\n${over.join('\n')}`);
}

async function open(source: string, width = 400) {
  const { node, result } = await render(source, width);
  await act();
  return { el: view(node), result };
}

const byId = (el: HtmlViewNode, id: string) =>
  findById(el.document, id) as unknown as Element;

const tag = (el: HtmlViewNode, name: string): Element => {
  const find = (node: unknown): Element | null => {
    const at = node as Element;
    if (at.name === name) return at;
    for (const child of at.children ?? []) {
      const found = find(child);
      if (found) return found;
    }
    return null;
  };
  return find(el.document)!;
};

const setAttribute = (
  target: Element,
  attributeName: string,
  value: string,
): HtmlChange => {
  const oldValue = target.attribs[attributeName] ?? null;
  target.attribs[attributeName] = value;
  return { type: 'attributes', target, attributeName, oldValue };
};

const append = (
  target: Element,
  node: ReturnType<typeof createHtmlElement>,
): HtmlChange => {
  appendChild(target, node);
  return {
    type: 'childList',
    target,
    addedNodes: [node],
    removedNodes: [],
    previousSibling: node.prev,
    nextSibling: node.next,
  } as HtmlChange;
};

const remove = (node: Element): HtmlChange => {
  const target = node.parent as unknown as Element;
  const { prev, next } = node;
  removeNode(node);
  return {
    type: 'childList',
    target,
    addedNodes: [],
    removedNodes: [node],
    previousSibling: prev,
    nextSibling: next,
  } as HtmlChange;
};

/** A change told to the element, as a page's script tells it. */
const told = (el: HtmlViewNode, change: () => HtmlChange[]) => () =>
  act(() => el.touchDocument(change()));

/**
 * A change to a list of rows as a page's script makes it, and the most it may
 * do. The document has a thousand elements, so a budget in the tens says the
 * change stayed where it was made.
 */
const CHANGES: {
  name: string;
  /** Rules beside the sheet's. */
  css?: string;
  change(el: HtmlViewNode): HtmlChange[];
  budget: Budget;
}[] = [
  {
    name: 'a class on one row that only changes its ink',
    css: ALL,
    change: (el) => [setAttribute(byId(el, 'r7'), 'class', 'row card on')],
    budget: { styles: 8, matches: 70, texts: 1, paints: 1, area: 12000 },
  },
  {
    // three in every five elements of the page: past what a restyle in place
    // once took, the list was built and laid out again for a colour
    name: 'a class on the list that recolours every row',
    css: '.all span{color:#993333}',
    change: (el) => [setAttribute(byId(el, 'list'), 'class', 'list all')],
    budget: {
      styles: 800,
      matches: 10000,
      texts: 200,
      paints: 1,
      area: 160000,
      pixmaps: 3,
      uploads: 3,
    },
  },
  {
    // a theme: every element inherits it, and a style is worked out for each
    // kind of element and not each element
    name: 'a property set on the root that recolours every row',
    css: ':root{--ink:#222222}.dark{--ink:#993333}.cell{color:var(--ink)}',
    change: (el) => [setAttribute(tag(el, 'html'), 'class', 'dark')],
    // a style an element here, since no two rows are alike, and no box
    budget: {
      styles: 1010,
      matches: 6500,
      texts: 200,
      paints: 1,
      area: 160000,
      pixmaps: 3,
      uploads: 3,
    },
  },
  {
    // the canvas's, which it had built the document for
    name: 'a class on the body that changes its background',
    css: 'body.dark{background:#111111}',
    change: (el) => [setAttribute(tag(el, 'body'), 'class', 'dark')],
    budget: {
      styles: 3,
      matches: 10,
      paints: 1,
      area: 250000,
      pixmaps: 3,
      uploads: 3,
    },
  },
  {
    name: 'a data attribute on the body that nothing tests',
    css: ALL,
    change: (el) => [setAttribute(tag(el, 'body'), 'data-state', 'open')],
    budget: {},
  },
  {
    name: 'the text of one cell',
    css: ALL,
    change(el) {
      const label = byId(el, 'r7').children[0] as Element;
      const text = label.children[0] as unknown as { data: string };
      text.data = 'row seven';
      return [{ type: 'characterData', target: text } as unknown as HtmlChange];
    },
    budget: {
      styles: 2,
      matches: 20,
      boxes: 5,
      laid: 8,
      ink: 10,
      texts: 1,
      paints: 1,
      area: 4000,
    },
  },
  {
    name: 'a script put in the head',
    css: ALL,
    change: (el) => [append(tag(el, 'head'), createHtmlElement('script'))],
    budget: { styles: 2, matches: 10 },
  },
  {
    name: 'an empty div put at the end of the body',
    css: POSITIONAL,
    change: (el) => [append(tag(el, 'body'), createHtmlElement('div'))],
    budget: { styles: 3, matches: 40, boxes: 4, laid: 4, ink: 7 },
  },
  {
    // the matcher looks through the whole document for `[data-lock]`: the
    // styles stay few, the steps do not
    name: 'an empty div put at the end of a body a :has() at the root tests',
    css: ROOT_HAS,
    change: (el) => [append(tag(el, 'body'), createHtmlElement('div'))],
    budget: { styles: 3, matches: 3600, boxes: 4, laid: 4, ink: 7 },
  },
  {
    name: 'a row appended to the list',
    change: (el) => [append(byId(el, 'list'), newRow())],
    budget: {
      styles: 8,
      // the `~` rule walks the list's children once
      matches: 700,
      boxes: 10,
      laid: 14,
      ink: 16,
      layers: 230,
      texts: 4,
      paints: 1,
      area: 260000,
      pixmaps: 3,
      uploads: 3,
    },
  },
  {
    // no row before it moved, so only the one that was last is asked again:
    // it had restyled all 200
    name: 'a row appended to a list whose rules ask where a row sits',
    css: POSITIONAL,
    change: (el) => [append(byId(el, 'list'), newRow())],
    budget: {
      styles: 12,
      matches: 150,
      boxes: 10,
      laid: 14,
      ink: 16,
      layers: 230,
      texts: 4,
      paints: 1,
      area: 260000,
      pixmaps: 3,
      uploads: 3,
    },
  },
  {
    // no row it names changed place, so no row after one is asked again: it
    // had restyled all 200
    name: 'a row appended to a list whose rules ask where a row before it sits',
    css: POSITIONAL_SIBLING,
    change: (el) => [append(byId(el, 'list'), newRow())],
    budget: {
      styles: 4,
      matches: 60,
      boxes: 10,
      laid: 14,
      ink: 16,
      layers: 230,
      texts: 4,
      paints: 1,
      area: 260000,
      pixmaps: 3,
      uploads: 3,
    },
  },
  {
    // the rows after it are built again, which a removal does by design
    name: 'a row taken out of the middle of the list',
    change: (el) => [remove(byId(el, 'r100'))],
    budget: {
      styles: 3,
      matches: 700,
      boxes: 850,
      laid: 450,
      ink: 560,
      layers: 230,
      paints: 1,
      area: 260000,
      pixmaps: 3,
      uploads: 3,
    },
  },
  {
    // the rows after it are restyled, since each moved up for a test
    // counted from the start, and none before it
    name: 'a row taken out of a list whose rules ask where a row sits',
    css: POSITIONAL,
    change: (el) => [remove(byId(el, 'r100'))],
    budget: {
      styles: 520,
      matches: 4800,
      boxes: 850,
      laid: 450,
      ink: 560,
      layers: 230,
      paints: 1,
      area: 260000,
      pixmaps: 3,
      uploads: 3,
    },
  },
  {
    name: 'one cell given a width by a style attribute',
    css: ALL,
    change: (el) => [
      setAttribute(
        byId(el, 'r7').children[0] as Element,
        'style',
        'flex-basis:50px',
      ),
    ],
    budget: {
      styles: 2,
      matches: 40,
      laid: 10,
      ink: 14,
      texts: 4,
      paints: 1,
      area: 8000,
    },
  },
];

const newRow = () => {
  const row = createHtmlElement('div', { class: 'row' });
  appendChild(row, createText('new'));
  return row;
};

for (const { name, css, change, budget } of CHANGES) {
  metric(`work budget: ${name}`, async (t) => {
    const { el, result } = await open(listPage(ROWS, css));
    const work = await workOf(
      el,
      result.app,
      told(el, () => change(el)),
    );
    within(t, work, budget);
  });
}

metric(
  'work budget: the pointer moving from one row to the next',
  async (t) => {
    const { el, result } = await open(listPage(ROWS, ALL));
    const target = el as unknown as DrawnNode;
    const move = async (id: string) => {
      const b = boxOf(el, id);
      const abs = target.abs;
      fireEvent.mouseMove(target, {
        dx: b.x + b.width / 2 - abs.width / 2,
        dy: b.y + b.height / 2 - abs.height / 2,
      });
      await act();
    };
    await move('r3');
    await act();
    const work = await workOf(el, result.app, () => move('r4'));
    within(t, work, { styles: 12, matches: 160, paints: 1, area: 22000 });
  },
);

// what a player or a progress bar writes at every frame: the first write
// makes a layer of the cell, and each after it moves that layer alone
metric('work budget: a transform written again on one cell', async (t) => {
  const { el, result } = await open(listPage(ROWS, ALL));
  const cell = byId(el, 'r7').children[0] as Element;
  const write = (value: string) =>
    told(el, () => [setAttribute(cell, 'style', value)]);
  await write('transform:translateX(1px)')();
  const work = await workOf(el, result.app, write('transform:translateX(2px)'));
  within(t, work, { styles: 2, matches: 40, ink: 3, paints: 1, area: 4000 });
});

// a rule of the subject's alone once rebuilt all a hovered box held
metric(
  'work budget: the pointer coming onto a list that lights up',
  async (t) => {
    const { el, result } = await open(
      listPage(ROWS, `${ALL}\n.list:hover{background:#fafafa}`),
    );
    const target = el as unknown as DrawnNode;
    const b = boxOf(el, 'r3');
    const work = await workOf(el, result.app, async () => {
      fireEvent.mouseMove(target, {
        dx: b.x + b.width / 2 - target.abs.width / 2,
        dy: b.y + b.height / 2 - target.abs.height / 2,
      });
      await act();
    });
    // a known gap: each row of the list is styled to see whether the list's
    // new background reaches it
    within(t, work, {
      styles: 240,
      matches: 1300,
      paints: 1,
      area: 260000,
      pixmaps: 3,
      uploads: 3,
    });
  },
);

metric('work budget: the list scrolled by a row', async (t) => {
  const { el, result } = await renderScrolled(
    // a shadow made again for each strip a scroll exposed cost a page its
    // frame rate
    listPage(ROWS, `${ALL}\n.row{box-shadow:0 1px 3px rgba(0,0,0,.2)}`),
    300,
  );
  const pane = paneOf(screen.getByTestName('doc') as DrawnNode);
  await act();
  // the steps after the first, as a wheel makes them
  await act(() => pane.scrollTo({ y: 20 }));
  const work = await workOf(el, result.app, () =>
    act(() => pane.scrollTo({ y: 40 })),
  );
  // the pane copies what it showed and paints the strip that came in: a
  // repaint of the pane is some 120,000. The surfaces and images are mostly
  // the shadows', which the X server is sent again at each step
  within(t, work, { paints: 3, area: 14000, pixmaps: 8, uploads: 9 });
});

metric(
  'work budget: the list scrolled by a row, with layers fixed behind the page and in a footer below it',
  async (t) => {
    // river.ai keeps two patterns fixed to the viewport, one behind the body
    // and one clipped to its footer: each was drawn at every step, on
    // surfaces the window's size, and made each scroll a repaint
    const layers = [
      'html{background:#fff}body{background:#eee}',
      'html::before,footer::after{content:"";position:fixed;inset:0;',
      'background:repeating-linear-gradient(45deg,#f00 0 4px,#0000 4px 9px);',
      'mask:linear-gradient(#0000,#000)}',
      'html::before{z-index:-1}',
      'footer{clip-path:inset(0);height:80px}',
    ].join('');
    const { el, result } = await renderScrolled(
      `<!doctype html>${listPage(ROWS, `${ALL}\n${layers}`)}<footer>f</footer>`,
      300,
    );
    const pane = paneOf(screen.getByTestName('doc') as DrawnNode);
    await act();
    await act(() => pane.scrollTo({ y: 20 }));
    const work = await workOf(el, result.app, () =>
      act(() => pane.scrollTo({ y: 40 })),
    );
    // the strip that came in, and no surface made for either layer
    within(t, work, { paints: 3, area: 14000, uploads: 2 });
  },
);

metric('work budget: a window a few pixels narrower', async (t) => {
  // the whole layout a narrower window owes waits for the width to rest: held,
  // or a slow machine runs it in the middle of the step's count
  const clock = holdClock(t, resizeClock);
  const { el, result, resize } = await renderScrolled(
    listPage(ROWS, ALL),
    600,
    420,
  );
  await act();
  const step = await workOf(el, result.app, () => resize(600, 412));
  // no style and no box is made again, and only what can be seen is laid out
  within(t, step, {
    laid: 300,
    ink: 400,
    layers: 90,
    texts: 80,
    paints: 2,
    area: 520000,
    pixmaps: 4,
    uploads: 4,
  });
  const rest = await workOf(el, result.app, () => clock.finish());
  // and once it rests the document is laid out whole, once
  within({ name: `${t.name}, at rest` }, rest, {
    laid: 900,
    ink: 1100,
    layers: 230,
    texts: 160,
    paints: 1,
    area: 260000,
    pixmaps: 3,
    uploads: 3,
  });
});

const PICTURE = solidPng(64, 64, [200, 40, 40]);

/**
 * The looks that are dear to draw, twelve cards of each. A repaint of a page
 * that did not change may draw again, and may not make again: no surface and
 * no image for the server beyond what is named here.
 */
const LOOKS: {
  name: string;
  css: string;
  inner?: string;
  budget: Budget;
}[] = [
  {
    name: 'gradients',
    css: 'background:linear-gradient(90deg,#eef,#fee)',
    budget: {},
  },
  {
    name: 'outer shadows',
    css: 'box-shadow:0 2px 12px rgba(0,0,0,.3)',
    budget: {},
  },
  { name: 'images', css: '', inner: '<img src="p.png">', budget: {} },
  {
    name: 'inline drawings',
    css: '',
    inner:
      '<svg width="20" height="20"><circle cx="10" cy="10" r="8" fill="#369"/></svg>',
    budget: {},
  },
  // the next three make a surface and send an image a card at every paint,
  // on the X server: what a mask for a round clip comes to there
  {
    name: 'inset shadows',
    css: 'box-shadow:inset 0 0 16px rgba(0,0,0,.1)',
    budget: { pixmaps: 14, uploads: 14 },
  },
  {
    name: 'rounded boxes that clip',
    css: 'border-radius:8px;overflow:hidden',
    budget: { pixmaps: 14, uploads: 14 },
  },
  {
    name: 'round images',
    css: '',
    inner: '<img src="p.png" style="border-radius:20px">',
    budget: { pixmaps: 14, uploads: 14 },
  },
];

for (const { name, css, inner = 'Card', budget } of LOOKS) {
  metric(
    `work budget: a repaint of ${name} draws from what it kept`,
    async (t) => {
      const source =
        '<!doctype html><style>body{margin:0}img{width:40px;height:40px}' +
        `.card{width:90px;height:60px;margin:8px;float:left;background:#eef;${css}}</style>` +
        `<div class="card">${inner}</div>`.repeat(12);
      const { node, result } = await render(source, 400, {
        onResource: (r: { kind: string }) =>
          r.kind === 'image'
            ? { kind: 'image' as const, bytes: PICTURE }
            : null,
      });
      await act();
      const el = view(node);
      // the first repaints make the rasters that only a second drawing keeps
      for (let i = 0; i < 2; i += 1) await act(() => el.invalidate());
      const work = await workOf(el, result.app, () =>
        act(() => el.invalidate()),
      );
      within(t, work, { paints: 1, area: 260000, ...budget });
    },
  );
}

// a round clip pushed again around each positioned box made a mask of the
// whole pane each time
metric(
  'work budget: a repaint of a rounded list of positioned rows',
  async (t) => {
    const { el, result } = await open(listPage(ROWS, ALL));
    for (let i = 0; i < 2; i += 1) await act(() => el.invalidate());
    const work = await workOf(el, result.app, () => act(() => el.invalidate()));
    within(t, work, { paints: 1, area: 260000, pixmaps: 3, uploads: 3 });
  },
);

/** An image that comes once the page is up, as over a network. */
const LATE: { name: string; size: string; budget: Budget }[] = [
  {
    // the box's size does not move, so what it shows is all that is painted:
    // its twenty pixels and the one its edge is rounded out to
    name: 'an image the page gave a size',
    size: 'width="20" height="20"',
    budget: { paints: 1, area: 441, pixmaps: 1, uploads: 1 },
  },
  {
    name: 'an image the page gave no size',
    size: '',
    budget: {
      laid: 10,
      ink: 1200,
      layers: 230,
      texts: 4,
      paints: 2,
      area: 520000,
      pixmaps: 4,
      uploads: 4,
    },
  },
];

for (const { name, size, budget } of LATE) {
  metric(`work budget: ${name} arriving`, async (t) => {
    let answer!: (bytes: Uint8Array) => void;
    const arrives = new Promise<ResourceResult>((done) => {
      answer = (bytes) => done({ kind: 'image', bytes });
    });
    const source = listPage(ROWS, ALL, `<img src="late.png" ${size}>`);
    const { node, result } = await render(source, 400, {
      onResource: (r: { kind: string }) =>
        r.kind === 'image' ? arrives : null,
    });
    await act();
    const el = view(node);
    const work = await workOf(el, result.app, async () => {
      await act(async () => answer(PICTURE));
      await imagesIn(el);
    });
    within(t, work, budget);
  });
}

metric('work budget: one frame of one box turning', async (t) => {
  const clock = holdClock(t, animationClock);
  const source = listPage(
    ROWS,
    '@keyframes spin{from{transform:rotate(0)}to{transform:rotate(360deg)}}' +
      '.spin{width:12px;height:12px;background:#369;animation:spin 1s linear infinite}',
  ).replace('<div id="list"', '<div class="spin"></div><div id="list"');
  const { el, result } = await open(source);
  for (let i = 0; i < 3; i += 1) await clock.frame();
  await act();
  const work = await workOf(el, result.app, () => clock.frame());
  // one box restyled where it is: nothing built, nothing laid out
  within(t, work, {
    styles: 2,
    matches: 6,
    ink: 3,
    paints: 1,
    area: 500,
    pixmaps: 3,
    uploads: 5,
  });
});

// Zen Garden 219's marquees: a name out of the flow run across its box by
// `text-indent`, which built its box again at every frame
metric('work budget: one frame of a marquee', async (t) => {
  const clock = holdClock(t, animationClock);
  const source = listPage(
    ROWS,
    '@keyframes m{from{text-indent:100%}to{text-indent:-100%}}' +
      '.name{position:absolute;width:80px;height:14px;white-space:nowrap;' +
      'overflow:hidden;background:#333;color:#fff;' +
      'animation:m 1s linear infinite}',
  ).replace(
    '<div id="list"',
    '<div style="position:relative;height:14px">' +
      '<div class="name">a marquee</div></div><div id="list"',
  );
  const { el, result } = await open(source);
  for (let i = 0; i < 3; i += 1) await clock.frame();
  await act();
  const work = await workOf(el, result.app, () => clock.frame());
  // the name is styled and laid out again where it is, and no box is built
  within(t, work, {
    styles: 1,
    matches: 6,
    laid: 1,
    ink: 3,
    paints: 1,
    area: 2500,
    pixmaps: 3,
    uploads: 5,
  });
});

/** Animations a page runs all the time, which the compositor can run. */
const LIFTABLE: Record<string, string> = {
  'a fade':
    '@keyframes a{from{opacity:0}to{opacity:1}}#a{animation:a 1s infinite}',
  'a turn':
    '@keyframes a{to{transform:rotate(360deg)}}#a{animation:a 1s linear infinite}',
  'a slide inside a clipping box':
    '#c{overflow:hidden;width:60px}@keyframes a{from{transform:translateX(0)}to{transform:translateX(30px)}}#a{animation:a 1s infinite}',
  'a pulse on a ::before':
    '@keyframes a{from{opacity:0}to{opacity:1}}#a::before{content:"";display:block;width:8px;height:8px;background:#333;animation:a 1s infinite}',
};

for (const [name, css] of Object.entries(LIFTABLE)) {
  metric(`work budget: ${name} is offered to the compositor`, async (t) => {
    const clock = holdClock(t, animationClock);
    const { el } = await open(
      `<style>#a{width:20px;height:20px;background:#369}${css}</style>` +
        '<div id="c"><div id="a"></div></div>',
    );
    for (let i = 0; i < 3; i += 1) await clock.frame();
    await act();
    assert.ok(
      (el.sprites()?.length ?? 0) > 0,
      'kept on the document: every frame of it is painted',
    );
  });
}

/** Restyling all of a document, in work an element of it. */
async function restyle(n: number) {
  const { el, result } = await open(listPage(n));
  const work = await workOf(el, result.app, () =>
    act(() => el.touchDocument()),
  );
  cleanup();
  return { work, elements: n * 5 };
}

metric(
  'work budget: restyling a document costs each element the same however many there are',
  async (t) => {
    const small = await restyle(50);
    const large = await restyle(400);
    if (PRINT) {
      console.log(`${t.name}: ${JSON.stringify([small.work, large.work])}`);
    }
    for (const kind of ['styles', 'matches', 'boxes', 'laid'] as const) {
      const each = small.work[kind] / small.elements;
      const then = large.work[kind] / large.elements;
      assert.ok(
        then <= each * 1.2 + 0.5,
        `${kind} an element went from ${each.toFixed(1)} to ${then.toFixed(1)}`,
      );
    }
  },
);

metric('work budget: a first load builds and lays out once', async (t) => {
  const boxes = boxesMade();
  const laid = boxLayoutsMade();
  await open(listPage(ROWS, ALL));
  const made = boxesMade() - boxes;
  const layouts = boxLayoutsMade() - laid;
  if (PRINT) console.log(`${t.name}: ${made} boxes, ${layouts} layouts`);
  // some eight boxes a row, and half of them laid out as boxes of their own
  assert.ok(made <= 9 * ROWS, `${made} boxes built`);
  assert.ok(layouts <= 5 * ROWS, `${layouts} boxes laid out`);
});
