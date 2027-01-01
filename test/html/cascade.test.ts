// <Html> — the cascade: inheritance, layers, nesting, logical properties, and
// what a restyle costs.
import { afterEach, test } from 'node:test';
import assert from 'node:assert';
import {
  act,
  cleanup,
  pixelAt,
  renderX11,
  screen,
  waitFor,
} from 'react-x11/test';
import type { DrawnNode } from 'react-x11';
import { Html } from '../../src/index.js';
import {
  HtmlViewNode,
  removeNode,
  shadowRootOf,
} from '../../src/html/index.js';
import type { Element } from '../../src/html/index.js';
import {
  parseStylesheet,
  parseUrl,
  supportsCondition,
} from '../../src/html/css/parse.js';
import {
  INHERITED,
  ROUND_CORNERS,
  animatedFields,
  applyDeclaration,
  inherit,
  initialStyle,
  isInherited,
} from '../../src/html/css/style.js';
import { BROWSER_PROPERTIES } from '../../src/html/css/property-names.js';
import type { ComputedStyle } from '../../src/html/css/style.js';
import { isTransparent, parseColor } from '../../src/html/css/values.js';
import type { Len } from '../../src/html/css/values.js';
import {
  boxOf,
  documentText,
  edgesOf,
  findById,
  h,
  HAS_ARGUMENTS,
  HAS_MATCHED,
  hasArgumentsDocument,
  metric,
  PAGE,
  render,
  renderWithBytes,
  scriptedPage,
  view,
} from './harness.js';
import type { LaidBox } from './harness.js';
import { placedStyleOf } from '../../src/html/layout/block.js';
import type { Box, BoxTree } from '../../src/html/layout/boxes.js';

afterEach(cleanup);

test('inherit reaches the box model', async () => {
  const { node } = await render(
    '<div style="margin:0 7px;padding:3px"><p id="p" style="margin:inherit;' +
      'padding:inherit">x</p></div>',
  );
  const p = boxOf(view(node), 'p') as LaidBox & {
    marginLeft: number;
    padLeft: number;
  };
  assert.strictEqual(p.marginLeft, 7);
  assert.strictEqual(p.padLeft, 3);
});

test('initial is where a property starts, inherited or not', async () => {
  // `line-height: initial` in a box inside 200px lines was 200px still,
  // which it inherits, and `margin: initial` after a margin was that
  // margin: the keyword is the property's initial value, whatever came
  // before it (CSS Cascade 4, 7.3.1)
  const { node } = await render(
    '<style>#a { margin: 9px } #a { margin: initial }</style>' +
      '<div style="line-height:200px"><p id="p" style="line-height:initial">' +
      'x</p></div><p id="a">x</p>',
  );
  const el = view(node);
  const style = (id: string) =>
    (
      boxOf(el, id) as unknown as {
        style: { lineHeight: unknown; marginTop: number };
      }
    ).style;
  assert.strictEqual(style('p').lineHeight, 'normal');
  assert.strictEqual(style('a').marginTop, 0);
});

metric(
  'the body inherits its colour and font from the root, an html rule too',
  async () => {
    const doc = await renderWithBytes(
      '<html><style>html { color: #00ff00; font-family: serif }</style>' +
        '<body><p id="p">x</p></body></html>',
      {},
    );
    const style = (el: HtmlViewNode) =>
      (boxOf(el, 'p') as unknown as { style: Record<string, unknown> }).style;
    assert.strictEqual(style(doc.el).color, '#00ff00');
    assert.strictEqual(style(doc.el).fontFamily, 'serif');
    cleanup();
    // a fragment's body inherits from the html a browser would imply
    const fragment = await renderWithBytes(
      '<style>html { color: #00ff00 }</style><p id="p">x</p>',
      {},
    );
    assert.strictEqual(style(fragment.el).color, '#00ff00');
    cleanup();
    // and so does a page with a <body> and no <html>, the usual shape of
    // one that starts `<!DOCTYPE html><title>`, where the rule matched
    // nothing and the page came out at the theme's size
    const page = await renderWithBytes(
      '<!DOCTYPE html><title>t</title><style>html { color: #00ff00; ' +
        'font-size: 10px }</style><body><p id="p">x</p></body>',
      {},
    );
    assert.strictEqual(style(page.el).color, '#00ff00');
    assert.strictEqual(style(page.el).fontSize, 10);
  },
);

metric(
  'a font-size a math function brings below zero is 0, and a negative length is dropped',
  async () => {
    // WPT's font-size-relative-across-calc-ff-bug-001: a calculation is
    // held to the range rather than refused by it
    const doc = await renderWithBytes(
      '<div style="font-size: 30px"><p id="a" style="font-size: calc(-100em + 1px)">x</p>' +
        '<p id="b" style="font-size: calc(1em - 100px)">x</p>' +
        '<p id="c" style="font-size: max(-5px, -1em)">x</p>' +
        '<p id="d" style="font-size: -5px">x</p></div>',
      {},
    );
    const size = (id: string) =>
      (boxOf(doc.el, id) as unknown as { style: ComputedStyle }).style.fontSize;
    assert.strictEqual(size('a'), 0);
    assert.strictEqual(size('b'), 0);
    assert.strictEqual(size('c'), 0);
    assert.strictEqual(size('d'), 30);
  },
);

metric(
  ':root is the html element, not every element at the top of a fragment',
  async () => {
    const { el } = await renderWithBytes(
      '<style>:root { --c: #00ff00; margin-left: 30px } p { color: var(--c) }</style>' +
        '<p id="p">x</p>',
      {},
    );
    const p = boxOf(el, 'p') as unknown as {
      x: number;
      style: Record<string, unknown>;
    };
    // the property reaches the paragraph through the html a browser implies
    assert.strictEqual(p.style.color, '#00ff00');
    // and the paragraph does not take the root's margin as its own
    assert.strictEqual(p.style.marginLeft, 0);
  },
);

test('a longhand that shares a field with its siblings takes only its own part of it, through a var(), inherit and initial', async () => {
  // A declaration with a `var()` is set back to its initial value first, in
  // case what it substitutes is no value, and `inherit` and `initial` copy
  // the property from another style. Taken whole, each undid the siblings
  // before it: GitHub's search box rounds its left side with
  // `border-top-left-radius: var(--borderRadius-medium)` and the same at the
  // bottom left, and its top corner was square. What each case comes to is
  // Chrome's
  const edge = { name: 'entry', offset: { pct: 10 } };
  const end = { name: null, offset: { pct: 100 } };
  const multicol = (s: ComputedStyle) => [
    s.columnCount,
    s.columnWidth,
    s.columns,
  ];
  const radii = (s: ComputedStyle) => s.borderRadius;
  const image = (s: ComputedStyle) => s.borderImage;
  const cases: [string, (s: ComputedStyle) => unknown, unknown][] = [
    [
      'border-top-left-radius:var(--r);border-bottom-left-radius:var(--r)',
      radii,
      [6, 0, 0, 6],
    ],
    ['border-radius:8px;border-top-left-radius:initial', radii, [0, 8, 8, 8]],
    ['border-radius:8px;border-top-left-radius:inherit', radii, [0, 8, 8, 8]],
    ['border-radius:8px;border-top-left-radius:unset', radii, [0, 8, 8, 8]],
    [
      'border-top-left-radius:6px;border-bottom-left-radius:var(--missing)',
      radii,
      [6, 0, 0, 0],
    ],
    // its own part goes back, as the var() that substitutes nothing says
    [
      'border-bottom-left-radius:6px;border-bottom-left-radius:var(--missing)',
      radii,
      [0, 0, 0, 0],
    ],
    // a corner is two radii, in two fields
    [
      'border-top-left-radius:6px 3px;border-bottom-left-radius:var(--r)',
      (s) => [s.borderRadius, s.borderRadiusY],
      [
        [6, 0, 0, 6],
        [3, 0, 0, 6],
      ],
    ],
    [
      'corner-top-left-shape:bevel;corner-bottom-left-shape:var(--bevel)',
      (s) => s.cornerShape,
      [0, 1, 1, 0],
    ],
    [
      'corner-shape:bevel;corner-top-shape:initial',
      (s) => s.cornerShape,
      [1, 1, 0, 0],
    ],
    // all of them round again is the style's one round value, which a
    // paint compares with
    [
      'corner-top-left-shape:bevel;corner-top-left-shape:var(--missing)',
      (s) => s.cornerShape === ROUND_CORNERS,
      true,
    ],
    [
      'border-image-source:var(--image);border-image-slice:var(--slice)',
      (s) => [image(s).source !== null, image(s).slice],
      [true, [10, 10, 10, 10]],
    ],
    [
      'border-image-slice:10 fill;border-image-source:var(--missing)',
      (s) => [image(s).source, image(s).slice, image(s).fill],
      [null, [10, 10, 10, 10], true],
    ],
    [
      'border-image-repeat:round;border-image-slice:10 fill;' +
        'border-image-slice:initial',
      (s) => [image(s).slice[0], image(s).fill, image(s).repeat],
      [{ pct: 100 }, false, ['round', 'round']],
    ],
    [
      'column-rule-width:var(--w);column-rule-style:var(--dashed);' +
        'column-rule-color:var(--c)',
      (s) => [s.columnRule.width, s.columnRule.style, s.columnRule.color],
      [5, 'dashed', '#ff0000'],
    ],
    // `rule-*` is both axes' rule, each keeping the rest of its own
    [
      'row-rule-style:dashed;column-rule-style:dotted;rule-width:var(--w)',
      (s) => [
        s.rowRule.width,
        s.rowRule.style,
        s.columnRule.width,
        s.columnRule.style,
      ],
      [5, 'dashed', 5, 'dotted'],
    ],
    [
      'row-rule-width:5px;row-rule-style:dashed;rule-width:var(--missing)',
      (s) => [s.rowRule.width, s.rowRule.style],
      [3, 'dashed'],
    ],
    [
      'timeline-trigger-name:var(--name);timeline-trigger-source:var(--source)',
      (s) => [s.timelineTriggers.names, s.timelineTriggers.sources[0].kind],
      [['--t'], 'view'],
    ],
    [
      'timeline-trigger-activation-range-start:entry 10%;' +
        'timeline-trigger-activation-range-end:var(--missing)',
      (s) => s.timelineTriggers.activation,
      [[edge, end]],
    ],
    [
      'white-space-collapse:var(--keep);text-wrap-mode:var(--flat)',
      (s) => s.whiteSpace,
      'pre',
    ],
    [
      'text-wrap-mode:nowrap;white-space-collapse:var(--keep)',
      (s) => s.whiteSpace,
      'pre',
    ],
    [
      'white-space-collapse:preserve;text-wrap-mode:inherit',
      (s) => s.whiteSpace,
      'pre-wrap',
    ],
    [
      'white-space-collapse:preserve;text-wrap:var(--missing)',
      (s) => s.whiteSpace,
      'pre-wrap',
    ],
    // `columns` says it is a multicol container, by what either of them says
    [
      'column-width:100px;column-count:var(--missing)',
      multicol,
      [null, 100, 2],
    ],
    ['column-count:3;column-width:initial', multicol, [3, null, 1]],
    // under the name WebKit had it by, a declaration of the same property
    [
      'column-width:100px;-webkit-column-count:3;' +
        '-webkit-column-count:var(--missing)',
      multicol,
      [null, 100, 2],
    ],
  ];
  const { node } = await render(
    '<style>:root{--r:6px;--bevel:bevel;--slice:10;' +
      '--image:linear-gradient(#ff0000,#0000ff);--w:5px;--dashed:dashed;' +
      '--c:#ff0000;--name:--t;--source:view();--keep:preserve;--flat:nowrap}' +
      '</style>' +
      cases.map(([css], i) => `<p id="c${i}" style="${css}">x</p>`).join(''),
  );
  const el = view(node);
  cases.forEach(([css, read, expected], i) => {
    const { style } = boxOf(el, `c${i}`) as unknown as { style: ComputedStyle };
    assert.deepStrictEqual(read(style), expected, css);
  });
});

const PHYSICAL_SIDES = ['top', 'right', 'bottom', 'left'];

/** A flow, and the sides its inline-start, inline-end, block-start and
 *  block-end are. */
const LOGICAL_FLOWS: [string, Record<string, string>][] = (
  [
    ['', 'left', 'right', 'top', 'bottom'],
    ['direction:rtl', 'right', 'left', 'top', 'bottom'],
    ['writing-mode:vertical-rl', 'top', 'bottom', 'right', 'left'],
    ['writing-mode:vertical-lr', 'top', 'bottom', 'left', 'right'],
    [
      'writing-mode:vertical-rl;direction:rtl',
      'bottom',
      'top',
      'right',
      'left',
    ],
    ['writing-mode:sideways-lr', 'bottom', 'top', 'left', 'right'],
  ] as const
).map(([flow, start, end, before, after]) => [
  flow,
  {
    'inline-start': start,
    'inline-end': end,
    'block-start': before,
    'block-end': after,
  },
]);

test('a logical property whose var() has no value goes back as though unset, in every flow', async () => {
  // A declaration with a `var()` goes back before what it substitutes is
  // read, and what took it back knew the physical names alone, so
  // `margin-inline-start: 4px; margin-inline-start: var(--missing)` kept its
  // 4px. Here is each of `LOGICAL`'s names in each flow, and what each case
  // comes to is Chrome's `getComputedStyle`
  const box = 'border:5px solid #ff0000;color:#0000ff';
  const sides = PHYSICAL_SIDES;
  const corners = [
    ['top', 'left'],
    ['top', 'right'],
    ['bottom', 'right'],
    ['bottom', 'left'],
  ];
  const flows = LOGICAL_FLOWS;
  // what sets all four sides, the family's logical name, a side's physical
  // names, and what they read as set and as gone back
  const families: [
    string,
    (part: string) => string,
    (side: string) => string[],
    string[],
    string[],
  ][] = [
    [
      'margin:4px',
      (part) => `margin-${part}`,
      (side) => [`margin-${side}`],
      ['4px'],
      ['0px'],
    ],
    [
      'padding:4px',
      (part) => `padding-${part}`,
      (side) => [`padding-${side}`],
      ['4px'],
      ['0px'],
    ],
    [
      'inset:4px',
      (part) => `inset-${part}`,
      (side) => [side],
      ['4px'],
      ['auto'],
    ],
    [
      box,
      (part) => `border-${part}-width`,
      (side) => [`border-${side}-width`],
      ['5px'],
      ['3px'],
    ],
    [
      box,
      (part) => `border-${part}-style`,
      (side) => [`border-${side}-style`],
      ['solid'],
      ['none'],
    ],
    [
      box,
      (part) => `border-${part}-color`,
      (side) => [`border-${side}-color`],
      ['rgb(255, 0, 0)'],
      ['rgb(0, 0, 255)'],
    ],
    [
      box,
      (part) => `border-${part}`,
      (side) => [
        `border-${side}-width`,
        `border-${side}-style`,
        `border-${side}-color`,
      ],
      ['5px', 'solid', 'rgb(255, 0, 0)'],
      ['0px', 'none', 'rgb(0, 0, 255)'],
    ],
  ];
  // a size's name, its physical name across and down the page, what it goes
  // back to, and what gets its computed value read: a box that shows answers
  // with its used size, and one that is no flex item reads `min-width:
  // auto` as 0
  const sizes = [
    ['inline-size', 'width', 'height', 'auto', 'display:none'],
    ['block-size', 'height', 'width', 'auto', 'display:none'],
    ['min-inline-size', 'min-width', 'min-height', 'auto', ''],
    ['min-block-size', 'min-height', 'min-width', 'auto', ''],
    ['max-inline-size', 'max-width', 'max-height', 'none', 'display:none'],
    ['max-block-size', 'max-height', 'max-width', 'none', 'display:none'],
  ];
  const css = (...parts: string[]) => parts.filter(Boolean).join(';');
  const computed: [string, string[], string[]][] = [
    // what it goes back from need not have been a logical declaration
    [
      'margin-left:4px;margin-inline-start:var(--missing)',
      ['margin-left'],
      ['0px'],
    ],
    // nor need the var() have no value, where what it comes to is none
    [
      'margin-inline:4px;margin-inline:var(--color)',
      ['margin-left', 'margin-right'],
      ['0px', '0px'],
    ],
    [
      'margin-inline:4px;margin-inline:1px var(--missing)',
      ['margin-left', 'margin-right'],
      ['0px', '0px'],
    ],
    [
      'padding-inline:4px;padding-inline:var(--negative)',
      ['padding-left', 'padding-right'],
      ['0px', '0px'],
    ],
    [
      'padding-block:4px;padding-block:var(--color) 1px',
      ['padding-top', 'padding-bottom'],
      ['0px', '0px'],
    ],
    [
      'inset-block:4px;inset-block:var(--color)',
      ['top', 'bottom'],
      ['auto', 'auto'],
    ],
    [
      'color:#0000ff;border-inline-color:#ff0000;border-inline-color:var(--r)',
      ['border-left-color', 'border-right-color'],
      ['rgb(0, 0, 255)', 'rgb(0, 0, 255)'],
    ],
    [
      'border-block:5px solid #ff0000;border-block:var(--r) var(--color) 1px',
      ['border-top-style', 'border-bottom-style'],
      ['none', 'none'],
    ],
    // and under the names WebKit had them by, the cause is the same: the
    // name was looked up as it was written
    [
      '-webkit-writing-mode:vertical-rl;-webkit-writing-mode:var(--missing)',
      ['writing-mode'],
      ['horizontal-tb'],
    ],
    [
      '-webkit-text-orientation:upright;-webkit-text-orientation:var(--missing)',
      ['text-orientation'],
      ['mixed'],
    ],
    [
      '-webkit-user-select:none;-webkit-user-select:var(--missing)',
      ['user-select'],
      ['auto'],
    ],
  ];
  // what the record has no answer for is read from the style: a corner, and
  // a size that is a keyword, which is kept beside its length
  const drawn: [string, (s: ComputedStyle) => unknown, unknown][] = [
    [
      'inline-size:fit-content;inline-size:var(--missing)',
      (s) => s.widthKeyword,
      null,
    ],
    [
      'min-inline-size:min-content;min-inline-size:var(--missing)',
      (s) => s.minWidthKeyword,
      null,
    ],
    [
      'max-block-size:max-content;max-block-size:var(--missing)',
      (s) => s.maxHeightKeyword,
      null,
    ],
  ];
  for (const [flow, of] of flows) {
    for (const [set, name, names, kept, gone] of families) {
      for (const part of ['inline', 'block']) {
        for (const reach of [part, `${part}-start`, `${part}-end`]) {
          const reached = Object.keys(of)
            .filter((logical) => logical.startsWith(reach))
            .map((logical) => of[logical]);
          computed.push([
            css(flow, set, `${name(reach)}:var(--missing)`),
            sides.flatMap(names),
            sides.flatMap((side) => (reached.includes(side) ? gone : kept)),
          ]);
        }
      }
    }
    for (const [name, across, down, gone, shown] of sizes) {
      const physical = flow.includes('writing-mode') ? down : across;
      computed.push([
        css(flow, shown, `${physical}:40px`, `${name}:var(--missing)`),
        [physical],
        [gone],
      ]);
    }
    for (const block of ['start', 'end']) {
      for (const inline of ['start', 'end']) {
        const at = [of[`block-${block}`], of[`inline-${inline}`]];
        const corner = corners.findIndex((c) => c.every((s) => at.includes(s)));
        drawn.push(
          [
            css(
              flow,
              'border-radius:8px',
              `border-${block}-${inline}-radius:var(--missing)`,
            ),
            (s) => s.borderRadius,
            corners.map((_, i) => (i === corner ? 0 : 8)),
          ],
          [
            css(
              flow,
              'corner-shape:bevel',
              `corner-${block}-${inline}-shape:var(--missing)`,
            ),
            (s) => s.cornerShape,
            corners.map((_, i) => (i === corner ? 1 : 0)),
          ],
        );
      }
    }
  }
  // each is a flex item, for its `min-width`
  const page = (
    [
      ...computed.map(([style], i) => [`c${i}`, style]),
      ...drawn.map(([style], i) => [`d${i}`, style]),
    ] as const
  )
    .map(
      ([id, style]) =>
        `<div style="display:flex"><div id="${id}" style="${style}">x</div></div>`,
    )
    .join('');
  const { node } = await render(
    `<style>:root{--r:6px;--color:red;--negative:-3px}</style>${page}`,
  );
  const el = view(node);
  computed.forEach(([style, names, expected], i) => {
    const own = el.computedStyle(findById(el.document, `c${i}`)!)!;
    assert.deepStrictEqual(
      names.map((name) => own[name]),
      expected,
      style,
    );
  });
  drawn.forEach(([style, read, expected], i) => {
    const box = boxOf(el, `d${i}`) as unknown as { style: ComputedStyle };
    assert.deepStrictEqual(read(box.style), expected, style);
  });
});

test('scroll-margin and scroll-padding have logical names, which follow the flow and go back as any does', async () => {
  // Each name was a fixed side, as a left-to-right horizontal flow has it, so
  // `direction:rtl;scroll-margin-inline-start:4px` set the left, and no table
  // had them, so neither a keyword nor a `var()` took one back. The record has
  // none of these properties, so each is read from the style's fields, and
  // what each case comes to is Chrome's `getComputedStyle`
  const css = (...parts: string[]) => parts.filter(Boolean).join(';');
  const families = [
    ['scroll-margin', '0px'],
    ['scroll-padding', 'auto'],
  ] as const;
  const rows: [string, string[]][] = [];
  const row = (
    style: string,
    family: string,
    at: (side: string) => string,
  ): void => {
    rows.push([
      style,
      families.flatMap(([name, gone]) =>
        PHYSICAL_SIDES.map((side) => (name === family ? at(side) : gone)),
      ),
    ]);
  };
  // where the old fixed sides were
  const fixed = LOGICAL_FLOWS[0][1];
  const goneBack = [
    'var(--missing)',
    'var(--color)',
    '1px var(--missing)',
    'var(--missing, revert)',
    'unset',
    'initial',
    'revert',
  ];
  for (const [flow, of] of LOGICAL_FLOWS) {
    for (const [family, gone] of families) {
      for (const axis of ['inline', 'block']) {
        const start = of[`${axis}-start`];
        const end = of[`${axis}-end`];
        for (const reach of [axis, `${axis}-start`, `${axis}-end`]) {
          const reached = Object.keys(of)
            .filter((logical) => logical.startsWith(reach))
            .map((logical) => of[logical]);
          const set = css(flow, `${family}:4px`);
          for (const value of goneBack) {
            row(css(set, `${family}-${reach}:${value}`), family, (side) =>
              reached.includes(side) ? gone : '4px',
            );
          }
          // the parent's, which is 9px
          row(css(set, `${family}-${reach}:inherit`), family, (side) =>
            reached.includes(side) ? '9px' : '4px',
          );
        }
        // the fixed side was right where the flow has it there
        if (start === fixed[`${axis}-start`]) continue;
        const name = `${family}-${axis}`;
        row(css(flow, `${name}:1px 2px`), family, (side) =>
          side === start ? '1px' : side === end ? '2px' : gone,
        );
        row(css(flow, `${name}-start:7px`), family, (side) =>
          side === start ? '7px' : gone,
        );
        row(css(flow, `${name}-end:7px`), family, (side) =>
          side === end ? '7px' : gone,
        );
      }
    }
  }
  const asDeclared: [string, string, (side: string) => string][] = [
    // a physical name goes back by the logical one that stands for it
    [
      'scroll-margin:4px;scroll-margin-left:6px;scroll-margin-inline-start:var(--missing)',
      'scroll-margin',
      (side) => (side === 'left' ? '0px' : '4px'),
    ],
    // the flow is the element's, wherever it is declared
    [
      'scroll-margin-inline-start:7px;writing-mode:vertical-rl',
      'scroll-margin',
      (side) => (side === 'top' ? '7px' : '0px'),
    ],
    [
      'scroll-padding-block-start:7px;writing-mode:vertical-rl',
      'scroll-padding',
      (side) => (side === 'right' ? '7px' : 'auto'),
    ],
    // what scroll-padding takes that scroll-margin does not
    [
      'direction:rtl;scroll-padding-inline:auto 10%',
      'scroll-padding',
      (side) => (side === 'left' ? '10%' : 'auto'),
    ],
    // a calculation below nought is nought in a pair as it is in a side:
    // two sides of an axis are kept as the pair since #4596 (WPT's
    // scroll-padding-block-inline-computed)
    [
      'scroll-padding-block:calc(10px - 5em)',
      'scroll-padding',
      (side) => (side === 'top' || side === 'bottom' ? '0px' : 'auto'),
    ],
    [
      'scroll-padding-inline:calc(10px - 5em) 3px',
      'scroll-padding',
      (side) => (side === 'left' ? '0px' : side === 'right' ? '3px' : 'auto'),
    ],
  ];
  for (const [style, family, at] of asDeclared) row(style, family, at);
  // what is no value leaves what the cascade reached, all of it
  for (const [family, value] of [
    ['scroll-margin-inline', '1px 2px 3px'],
    ['scroll-margin-block', '1px 10%'],
    ['scroll-margin-inline', 'auto 1px'],
    ['scroll-padding-inline', '1px 2px 3px'],
    ['scroll-padding-block', '1px -2px'],
    ['scroll-padding-inline', '1px red'],
  ]) {
    const name = family.replace(/-(inline|block)$/, '');
    row(`${name}:4px;${family}:${value}`, name, () => '4px');
  }
  const page = rows
    .map(
      ([style], i) =>
        `<div style="scroll-margin:9px;scroll-padding:9px"><div id="c${i}" style="${style}">x</div></div>`,
    )
    .join('');
  const { node } = await render(`<style>:root{--color:red}</style>${page}`);
  const el = view(node);
  const read = (len: Len): string =>
    typeof len === 'number'
      ? `${len}px`
      : typeof len === 'string'
        ? len
        : `${len.pct}%`;
  rows.forEach(([style, expected], i) => {
    const { style: s } = boxOf(el, `c${i}`) as unknown as {
      style: ComputedStyle;
    };
    assert.deepStrictEqual(
      [
        s.scrollMarginTop,
        s.scrollMarginRight,
        s.scrollMarginBottom,
        s.scrollMarginLeft,
        s.scrollPaddingTop,
        s.scrollPaddingRight,
        s.scrollPaddingBottom,
        s.scrollPaddingLeft,
      ].map(read),
      expected,
      style,
    );
  });
});

test('place-content goes back with its two longhands', async () => {
  // No table had it, so `place-content:center` stayed centred under anything
  // that takes a declaration back. The record has neither longhand, so each
  // is read from the style's fields, and what each case comes to is Chrome's
  // `getComputedStyle`, `align-content`'s `normal` being `stretch` in its field
  const rows: [string, string, string][] = [
    ['place-content:center;place-content:unset', 'normal', 'normal'],
    ['place-content:center;place-content:initial', 'normal', 'normal'],
    ['place-content:center;place-content:revert', 'normal', 'normal'],
    ['place-content:center;place-content:var(--missing)', 'normal', 'normal'],
    ['place-content:center;place-content:var(--color)', 'normal', 'normal'],
    [
      'place-content:center;place-content:var(--missing, revert)',
      'normal',
      'normal',
    ],
    [
      'align-content:center;justify-content:end;place-content:var(--missing)',
      'normal',
      'normal',
    ],
    ['place-content:center;place-content:inherit', 'end', 'space-between'],
    [
      'display:grid;place-content:center;place-content:var(--missing)',
      'normal',
      'normal',
    ],
  ];
  const page = rows
    .map(
      ([style], i) =>
        `<div style="place-content:end space-between"><div id="c${i}" style="${style}">x</div></div>`,
    )
    .join('');
  const { node } = await render(`<style>:root{--color:red}</style>${page}`);
  const el = view(node);
  rows.forEach(([style, align, justify], i) => {
    const { style: s } = boxOf(el, `c${i}`) as unknown as {
      style: ComputedStyle;
    };
    assert.deepStrictEqual(
      [
        s.alignContent === 'stretch' ? 'normal' : s.alignContent,
        s.justifyContent,
      ],
      [align, justify],
      style,
    );
  });
});

test('all whose var() has no value goes back as though unset, and a var() that comes to revert leaves what the cascade reached', async () => {
  // `all` was no name a table had either, so it went back nowhere. And a
  // value that substitutes to `revert`, as a fallback can, is the one that
  // has to find the UA sheet's declarations still there: only a fallback
  // can, since `--x: revert` is about `--x`. What each case comes to is
  // Chrome's `getComputedStyle`
  const cases: [string, string, string[], string[]][] = [
    [
      'p',
      'color:#ff0000;margin:4px;all:var(--missing)',
      ['display', 'color', 'margin-top', 'margin-left', 'font-size'],
      ['inline', 'rgb(0, 255, 0)', '0px', '0px', '20px'],
    ],
    [
      'p',
      'all:var(--missing);margin:4px',
      ['display', 'color', 'margin-top', 'margin-left'],
      ['inline', 'rgb(0, 255, 0)', '4px', '4px'],
    ],
    [
      'ul',
      'all:var(--missing)',
      ['display', 'padding-left', 'margin-top', 'list-style-type'],
      ['inline', '0px', '0px', 'disc'],
    ],
    // the size a later `em` reads is the one it went back to
    [
      'p',
      'font-size:30px;all:var(--missing);padding-left:1em',
      ['font-size', 'padding-left'],
      ['20px', '20px'],
    ],
    // what `all` does not name stays: the direction, the custom properties
    [
      'p',
      'direction:rtl;all:var(--missing)',
      ['direction', 'display'],
      ['rtl', 'inline'],
    ],
    [
      'p',
      '--own:7px;all:var(--missing);margin-left:var(--own)',
      ['display', 'margin-left'],
      ['inline', '7px'],
    ],
    ['p', 'margin-top:var(--missing, revert)', ['margin-top'], ['20px']],
    [
      'p',
      'margin-block-start:var(--missing, revert)',
      ['margin-top'],
      ['20px'],
    ],
    [
      'ul',
      'padding-inline-start:var(--missing, revert)',
      ['padding-left'],
      ['40px'],
    ],
    [
      'ul',
      'padding-inline:var(--missing, revert)',
      ['padding-left', 'padding-right'],
      ['40px', '0px'],
    ],
    [
      'p',
      'all:var(--missing, revert)',
      ['display', 'margin-top'],
      ['block', '20px'],
    ],
    [
      'ul',
      'all:var(--missing, revert)',
      ['display', 'padding-left', 'list-style-type'],
      ['block', '40px', 'disc'],
    ],
  ];
  const { node } = await render(
    '<main style="color:#00ff00;font-size:20px">' +
      cases
        .map(([tag, css], i) => `<${tag} id="c${i}" style="${css}">x</${tag}>`)
        .join('') +
      '</main>',
  );
  const el = view(node);
  cases.forEach(([, css, names, expected], i) => {
    const own = el.computedStyle(findById(el.document, `c${i}`)!)!;
    assert.deepStrictEqual(
      names.map((name) => own[name]),
      expected,
      css,
    );
  });
});

test('a property @property registers has its initial value where nothing sets it, and one that does not inherit starts again under what sets it', async () => {
  // CSS Properties and Values 1, 2.4 and 3. A page draws the stops of a
  // gradient from `--blob-core`, registered at `0%` and set only on some
  // elements; unregistered, it was no value on the rest, and they drew no
  // gradient. A rule with no `inherits` inherits, and one with no initial
  // value has none.
  const { node } = await render(
    '<style>' +
      '@property --c { syntax: "<color>"; inherits: false; initial-value: #ff0000 }' +
      '@property --i { syntax: "<color>"; inherits: true; initial-value: #00ff00 }' +
      '@property --bad { syntax: "<shape>"; inherits: false; initial-value: #0000ff }' +
      '@property --none { syntax: "<color>"; inherits: false; initial-value: 1px }' +
      '@property --says { syntax: "<color>"; initial-value: #0000ff }' +
      '@property --typed { syntax: "<color>"; inherits: false }' +
      '@property --u { syntax: "*"; inherits: false }' +
      '.c { color: var(--c) } .i { color: var(--i) }' +
      '.bad { color: var(--bad, #123456) } .u { color: var(--u, #abcdef) }' +
      '.none { color: var(--none, #654321) } .says { color: var(--says) }' +
      '.typed { color: var(--typed, #fedcba) }' +
      '</style>' +
      '<p id="plain" class="c">x</p><p id="plain-i" class="i">x</p>' +
      '<p id="bad" class="bad">x</p><p id="u" class="u">x</p>' +
      '<p id="none" class="none">x</p><p id="says" class="says">x</p>' +
      '<p id="typed" class="typed">x</p>' +
      '<div style="--c: #0000ff; --i: #ffff00">' +
      '<p id="under" class="c">x</p><p id="under-i" class="i">x</p>' +
      '<p id="reset" class="c" style="--c: initial">x</p>' +
      '<p id="bogus" class="c" style="--c: var(--nothing)">x</p>' +
      '<p id="inherit" class="c" style="--c: inherit">x</p></div>',
  );
  const el = view(node);
  const color = (id: string) =>
    (boxOf(el, id) as unknown as { style: { color: string } }).style.color;
  assert.deepStrictEqual(
    [
      'plain',
      'plain-i',
      'bad',
      'u',
      'none',
      'says',
      'typed',
      'under',
      'under-i',
      'reset',
      'bogus',
      'inherit',
    ].map(color),
    [
      '#ff0000',
      '#00ff00',
      // an unknown type is no syntax, which is as though unsaid: the
      // universal one, whose initial value is the one it says
      '#0000ff',
      '#abcdef',
      // and an initial value of another type is no rule
      '#654321',
      '#0000ff',
      '#fedcba',
      // not its parent's: it does not inherit
      '#ff0000',
      '#ffff00',
      '#ff0000',
      // invalid where it is computed, and so as though unset: its initial
      // value, as it does not inherit
      '#ff0000',
      '#0000ff',
    ].map((c) => parseColor(c)),
  );
});

test('an @property and an @counter-style of a later layer win over an earlier layer, and one in no layer over every layer', async () => {
  // CSS Cascade 5, 6.4.3: WPT's layer-property-override and
  // layer-counter-style-override. The last rule of a name stood, whatever
  // its layer
  const prop = (name: string, colour: string) =>
    `@property ${name} { syntax: "<color>"; inherits: false; initial-value: ${colour} }`;
  const { node } = await render(
    '<style>@layer a, b;' +
      `${prop('--x', '#00ff00')}` +
      `@layer b { ${prop('--x', '#ff0000')} ${prop('--y', '#00ff00')} }` +
      `@layer a { ${prop('--x', '#0000ff')} ${prop('--y', '#ff0000')} }` +
      '#x { color: var(--x) } #y { color: var(--y) }' +
      '</style><p id="x">x</p><p id="y">y</p>',
  );
  const el = view(node);
  const color = (id: string) =>
    (boxOf(el, id) as unknown as { style: { color: string } }).style.color;
  assert.deepStrictEqual(
    [color('x'), color('y')],
    [parseColor('#00ff00'), parseColor('#00ff00')],
  );
  const style = (name: string, symbol: string) =>
    `@counter-style ${name} { system: cyclic; symbols: '${symbol}'; suffix: '' }`;
  const text = await documentText(
    '<style>@layer a, b;' +
      `${style('s', 'U')}` +
      `@layer b { ${style('s', 'B')} ${style('t', 'B')} }` +
      `@layer a { ${style('s', 'A')} ${style('t', 'A')} }` +
      '#s::before { content: counter(n, s) } #t::before { content: counter(n, t) }' +
      '</style><p id="s">s</p><p id="t">t</p>',
  );
  assert.deepStrictEqual(text.replace(/\s/g, ''), 'UsBt');
});

test("an @import's layer is ranked where the @import stands, and the sheet it brings in is in it", async () => {
  // CSS Cascade 5, 2.2: WPT's layer-import. An imported sheet's rules were
  // in no layer, whatever its `layer` said, and so over every layer's
  const sheets: Record<string, string> = {
    'red.css': 'p { color: #ff0000 }',
    'green.css': 'p { color: #00ff00 }',
    'layered-red.css': '@layer { p { color: #ff0000 } }',
    'a-red.css': '@layer a { p { color: #ff0000 } }',
  };
  const colours: string[] = [];
  for (const css of [
    // the import's anonymous layer is ahead of the sheet's own
    '@import "red.css" layer; @layer { p { color: #00ff00 } }',
    // a rule in no layer is over a layer an import is in
    '@import "red.css" layer(x); p { color: #00ff00 }',
    // two imports' layers, the later over the earlier
    '@import "red.css" layer(x); @import "green.css" layer(y);',
    // a layer named after the import's is over it
    '@import "red.css" layer(x); @layer y { p { color: #00ff00 } }',
    // the layers an imported sheet names are ranked where it is imported,
    // ahead of the importing sheet's
    '@import "layered-red.css"; @import "green.css" layer;',
    '@import "a-red.css"; @layer b { p { color: #00ff00 } } @layer a {}',
    // and a `layer()` whose name is none is a media query that never holds,
    // which leaves the sheet out
    '@import "green.css"; @import "red.css" layer() screen;',
  ]) {
    const { node } = await render(`<style>${css}</style><p id="p">p</p>`, 400, {
      onResource: (r: { kind: string; url: string }) =>
        r.kind === 'stylesheet'
          ? { kind: 'stylesheet' as const, text: sheets[r.url] }
          : null,
    });
    colours.push(
      (boxOf(view(node), 'p') as unknown as { style: { color: string } }).style
        .color,
    );
    cleanup();
  }
  assert.deepStrictEqual(
    colours,
    colours.map(() => parseColor('#00ff00')),
  );
});

test("an @import's scope() scopes the sheet it brings in, and one within it", async () => {
  // CSS Cascade 6, 2.1 (WPT's css-cascade/scope-import-*): a sheet under one
  // was taken for a media query that never holds, and left out
  const sheets: Record<string, string> = {
    'x.css': '.x { color: #00ff00 } :scope > .y { color: #0000ff }',
    'in.css': '@import "x.css" scope((.in));',
  };
  const page =
    '<div class="a"><p class="x" id="ax">x</p><p class="y" id="ay">y</p>' +
    '<div class="in"><p class="x" id="ix">x</p></div></div>' +
    '<div class="in"><p class="x" id="ox">x</p></div><div>STYLE<p class="x" id="sx">x</p></div>';
  const lit = async (css: string): Promise<string> => {
    const { node } = await render(
      page.replace('STYLE', `<style>${css}</style>`),
      400,
      {
        onResource: (r: { kind: string; url: string }) =>
          r.kind === 'stylesheet'
            ? { kind: 'stylesheet' as const, text: sheets[r.url] }
            : null,
      },
    );
    const at = ['ax', 'ay', 'ix', 'ox', 'sx'].filter((id) => {
      const box = boxOf(view(node), id) as unknown as {
        style: { color: string };
      };
      return ['#00ff00', '#0000ff'].some(
        (c) => box.style.color === parseColor(c),
      );
    });
    cleanup();
    return at.join(' ');
  };
  assert.equal(await lit('@import "x.css" scope((.a));'), 'ax ay ix');
  assert.equal(await lit('@import "x.css" scope(.a) screen;'), 'ax ay ix');
  assert.equal(await lit('@import "x.css" scope((.a) to (.in));'), 'ax ay');
  assert.equal(await lit('@import "x.css" layer(l) scope();'), 'sx');
  assert.equal(
    await lit('@import "x.css" supports(color: red) scope((.a)) print;'),
    '',
  );
  assert.equal(await lit('@import "in.css" scope((.a));'), 'ix');
  assert.equal(await lit('@import "x.css" scope(:::);'), '');
});

// Tailwind 4's rings are `calc(1px + var(--tw-ring-offset-width))`, of one
// registered at `0`. Every width is Chrome's.
test('a 0 of a property registered as a length is 0px', async () => {
  const registered = {
    a: '"<length>"; initial-value: 0',
    b: '"<length-percentage>"; initial-value: 0',
    n: '"<number>"; initial-value: 0',
    nl: '"<number> | <length>"; initial-value: 0',
    ln: '"<length> | <number>"; initial-value: 0',
    i: '"auto | <length>"; initial-value: auto',
    l: '"<length>#"; initial-value: 0',
    u: '"*"; initial-value: 0',
    s: '"<length>"; initial-value: 5px',
  };
  const rows: [id: string, sets: string, of: string, width: number][] = [
    ['a', '', 'a', 7],
    ['b', '', 'b', 7],
    ['n', '', 'n', 200],
    ['nl', '', 'nl', 200],
    ['ln', '', 'ln', 7],
    ['i', '--i: 0', 'i', 7],
    ['l', '', 'l', 7],
    ['u', '', 'u', 200],
    ['s', '--s: 0', 's', 7],
    ['v', '--z: 0; --s: var(--z)', 's', 7],
    ['m', '--s: -0.0', 's', 7],
    ['w', '--z: 0', 'z', 200],
    ['r', '--a: initial', 'a', 7],
  ];
  const { node } = await render(
    '<style>' +
      Object.entries(registered)
        .map(
          ([name, syntax]) =>
            `@property --${name} { inherits: false; syntax: ${syntax} }`,
        )
        .join('') +
      '</style><div style="width: 200px">' +
      rows
        .map(
          ([id, sets, of]) =>
            `<p id="${id}" style="${sets}; width: calc(7px + var(--${of}))"></p>`,
        )
        .join('') +
      '</div>',
  );
  const el = view(node);
  assert.deepStrictEqual(
    rows.map(([id]) => [id, boxOf(el, id).width]),
    rows.map(([id, , , width]) => [id, width]),
  );
});

test("a registered property holds what it computes to by its syntax, against the element's units: what its children inherit and a var() of it substitutes", async () => {
  // CSS Properties and Values 1, 2.4; WPT css-properties-values-api/
  // registered-property-computation, -initial, registered-properties-inheritance
  const registered: [name: string, syntax: string, initial: string][] = [
    ['--len', '<length>', 'calc(10px + 15px)'],
    ['--lp', '<length-percentage>', '0px'],
    ['--n', '<integer>+', '0'],
    ['--a', '<angle>', '1turn'],
    ['--t', '<time>', '2000ms'],
    ['--c', '<color>', 'pink'],
    ['--tf', '<transform-list>', 'scale(1)'],
    ['--l', '<length>#', '1in'],
  ];
  const { node } = await render(
    '<style>' +
      registered
        .map(
          ([name, syntax, initial]) =>
            `@property ${name} { syntax: "${syntax}"; inherits: true;` +
            ` initial-value: ${initial} }`,
        )
        .join('') +
      '#p { font-size: 10px; --len: 14em; --lp: calc(19em - 2%);' +
      ' --n: calc(2.4) calc(2.6) 15; --l: 1em, 3em; --u: var(--len);' +
      ' --tf: translateX(calc(1em + 10%)) scale(calc(2 + 2)) }' +
      '#q { font-size: 20px }' +
      // what a var() brings that is no length is as though unset
      '#r { --bad: red; --len: var(--bad) }' +
      '</style><div id="p"><div id="q">x</div></div><div id="r">x</div>',
  );
  const el = view(node);
  const of = (id: string, name: string) =>
    (
      boxOf(el, id) as unknown as {
        style: { custom: { get(n: string): string | undefined } | null };
      }
    ).style.custom?.get(name);
  assert.deepStrictEqual(
    ['--len', '--lp', '--n', '--l', '--u', '--tf'].map((n) => of('p', n)),
    [
      '140px',
      'calc(-2% + 190px)',
      '2 3 15',
      '10px, 30px',
      // an unregistered property's var() of one takes what it computed to
      '140px',
      'translateX(calc(10% + 10px)) scale(4)',
    ],
  );
  // a child inherits the pixels, not the ems again at its own size
  assert.strictEqual(of('q', '--len'), '140px');
  // and the initial values are computed too, which `#r`'s unset --len
  // inherits
  assert.deepStrictEqual(
    ['--len', '--a', '--t', '--c', '--l'].map((n) => of('r', n)),
    ['25px', '360deg', '2s', 'rgb(255, 192, 203)', '96px'],
  );
});

test("a registered angle, number or integer computes a sign() of lengths in the element's units", async () => {
  // WPT css-variables/variables-animation-math-functions: an `<angle>` of
  // `calc(sign(20rem - 20px) * 180deg)` was kept as written, since the angle
  // was read with no units to read a `rem` in, and animated as nothing
  const registered: [name: string, syntax: string][] = [
    ['--a', '<angle>'],
    ['--n', '<number>'],
    ['--i', '<integer>'],
    ['--tf', '<transform-function>'],
  ];
  const { node } = await render(
    '<style>' +
      registered
        .map(
          ([name, syntax]) =>
            `@property ${name} { syntax: "${syntax}"; inherits: false;` +
            ` initial-value: ${syntax === '<angle>' ? '0deg' : syntax === '<transform-function>' ? 'scale(1)' : '0'} }`,
        )
        .join('') +
      ':root { font-size: 10px }' +
      '#p { --a: calc(sign(20rem - 20px) * 180deg);' +
      ' --n: calc(sign(1em - 20px) * 3); --i: calc(sign(2rem - 1px) * 2.6);' +
      ' --tf: rotate(calc(sign(1rem - 1px) * 90deg)) }' +
      '</style><div id="p">x</div>',
  );
  const el = view(node);
  const of = (name: string) =>
    (
      boxOf(el, 'p') as unknown as {
        style: { custom: { get(n: string): string | undefined } | null };
      }
    ).style.custom?.get(name);
  assert.deepStrictEqual(['--a', '--n', '--i', '--tf'].map(of), [
    '180deg',
    '-3',
    '3',
    'rotate(90deg)',
  ]);
});

test('a logical property maps by the writing mode the element comes to, a later !important one and an all among what decides it', async () => {
  // An author's `writing-mode` was applied again in its place after it was
  // read ahead, so a logical property after it mapped by it until a later
  // `!important` one took it back: MathML's user agent sheet holds `<math>`
  // to `horizontal-tb !important`, and WPT's reset-and-logicial-property
  // padded its block start on the left
  const cases: [string, string, string, string, string][] = [
    [
      'p{writing-mode:horizontal-tb!important}',
      'writing-mode:vertical-lr;padding-block-start:9px',
      'padding-top',
      'p',
      '9px',
    ],
    [
      'p{writing-mode:horizontal-tb!important}',
      'writing-mode:vertical-lr;padding-block-start:9px',
      'padding-left',
      'p',
      '0px',
    ],
    [
      'p{writing-mode:vertical-lr} p.r{all:unset}',
      'padding-block-start:9px',
      'padding-top',
      'p',
      '9px',
    ],
    [
      'p{all:unset} p.r{writing-mode:vertical-lr}',
      'padding-block-start:9px',
      'padding-left',
      'p',
      '9px',
    ],
    [
      '',
      'writing-mode:vertical-lr;padding-block-start:9px',
      'padding-top',
      'math',
      '9px',
    ],
    [
      '',
      'writing-mode:vertical-lr;padding-block-start:9px',
      'padding-left',
      'math',
      '0px',
    ],
  ];
  const got: string[] = [];
  for (const [css, style, prop, tag] of cases) {
    const { node } = await render(
      `<!doctype html><style>body{font-size:16px;color:#000}${css}</style><${tag} id=t class=r style="${style}">x</${tag}>`,
    );
    const el = view(node);
    got.push(
      `${tag} ${css} ${style} -> ${el.computedStyle(findById(el.document, 't')!)![prop]}`,
    );
    await cleanup();
  }
  assert.deepStrictEqual(
    got,
    cases.map(
      ([css, style, , tag, want]) => `${tag} ${css} ${style} -> ${want}`,
    ),
  );
});

test("logical properties are the physical ones of the element's direction", async () => {
  // CSS Logical Properties 1 in the horizontal writing mode: Tailwind 4
  // writes its spacing in them, `px-4` as `padding-inline` and `mx-auto`
  // as `margin-inline: auto`
  const { node } = await render(
    '<style>body{margin:0}.px-4{padding-inline:calc(4px * 4)}' +
      '.py-2{padding-block:8px}.mx-auto{margin-inline:auto}</style>' +
      '<div style="width:400px"><div id="a" class="px-4 py-2 mx-auto" ' +
      'style="inline-size:100px;border-inline-start:3px solid"></div>' +
      '<div id="r" dir="rtl" style="margin-inline-start:10px;' +
      'padding-inline:1px 2px;border-start-end-radius:6px"></div>' +
      '<div id="o" style="padding-left:5px;padding-inline-start:7px;' +
      'margin-inline-end:4px;margin-right:9px"></div>' +
      '<div id="x" style="padding-inline:10px -5px;padding-block:1px 2px 3px">' +
      '</div></div>',
  );
  const el = view(node);
  const a = boxOf(el, 'a');
  const ae = edgesOf(a);
  assert.deepStrictEqual(
    [ae.padLeft, ae.padRight, ae.padTop, ae.padBottom, ae.borderLeft, a.width],
    [16, 16, 8, 8, 3, 135],
  );
  assert.strictEqual(a.x, (400 - 135) / 2, 'centred by its auto margins');
  const r = edgesOf(boxOf(el, 'r'));
  assert.deepStrictEqual(
    [r.marginRight, r.marginLeft, r.padRight, r.padLeft],
    [10, 0, 1, 2],
    'the start is the right, right to left',
  );
  assert.deepStrictEqual(r.style.borderRadius, [6, 0, 0, 0], 'and the corner');
  const o = edgesOf(boxOf(el, 'o'));
  assert.deepStrictEqual(
    [o.padLeft, o.marginRight],
    [7, 9],
    'whichever of the two comes later',
  );
  const x = edgesOf(boxOf(el, 'x'));
  assert.deepStrictEqual(
    [x.padLeft, x.padRight, x.padTop, x.padBottom],
    [0, 0, 0, 0],
    'a part that is no value takes the declaration with it',
  );
});

test('a logical property maps by the direction the element comes to, wherever it is declared', async () => {
  // CSS Writing Modes 4, 6.4: a `direction` later in cascade order than the
  // property mapped nothing, `.rtl { direction: rtl }` under an earlier
  // `padding-inline-start`. Each row is Chrome's `getComputedStyle`: the
  // sheet, the element's `style`, the property, and the element of class
  // `r`, a `::before` where it says so.
  const cases: [string, string, string, string, string][] = [
    [
      'p{padding-inline-start:9px} .r{direction:rtl}',
      '',
      'padding-right',
      'p',
      '9px',
    ],
    [
      'p{padding-inline-start:9px} .r{direction:rtl}',
      '',
      'padding-left',
      'p',
      '0px',
    ],
    [
      '.r{direction:rtl} p{padding-inline-start:9px}',
      '',
      'padding-right',
      'p',
      '9px',
    ],
    [
      'p{direction:rtl;padding-inline-start:9px;direction:ltr}',
      '',
      'padding-left',
      'p',
      '9px',
    ],
    [
      'p{padding-inline-start:9px;direction:rtl}',
      '',
      'padding-right',
      'p',
      '9px',
    ],
    ['p{margin-inline:3px 5px}', 'direction:rtl', 'margin-left', 'p', '5px'],
    [
      'p{margin-inline:3px 5px} p{direction:rtl!important} p.r{direction:ltr}',
      '',
      'margin-left',
      'p',
      '5px',
    ],
    [
      'p{inset-inline-start:4px;position:relative} .r{direction:rtl}',
      '',
      'right',
      'p',
      '4px',
    ],
    [
      'p{border-inline-start:4px solid red} .r{direction:rtl}',
      '',
      'border-right-width',
      'p',
      '4px',
    ],
    [
      'p{border-start-start-radius:6px} .r{direction:rtl}',
      '',
      'border-top-right-radius',
      'p',
      '6px',
    ],
    [
      'body{direction:rtl} p{padding-inline-start:9px}',
      '',
      'padding-right',
      'p',
      '9px',
    ],
    [
      'body{direction:rtl} p{padding-inline-start:9px} .r{direction:ltr}',
      '',
      'padding-left',
      'p',
      '9px',
    ],
    ['ul{direction:rtl}', '', 'padding-right', 'ul', '40px'],
    ['ul{direction:rtl}', '', 'padding-left', 'ul', '0px'],
    [
      'p{padding-inline-start:9px} .r{direction:var(--d)} body{--d:rtl}',
      '',
      'padding-right',
      'p',
      '9px',
    ],
    [
      'p::before{content:"x";padding-inline-start:9px} .r::before{direction:rtl}',
      '',
      'padding-right',
      'p::before',
      '9px',
    ],
    [
      'p{padding-inline-start:9px} @layer{p{direction:rtl}}',
      '',
      'padding-right',
      'p',
      '9px',
    ],
    ['p{text-align:start} .r{direction:rtl}', '', 'text-align', 'p', 'start'],
    [
      'p{scroll-margin-inline-start:9px} .r{direction:rtl}',
      '',
      'scroll-margin-right',
      'p',
      '9px',
    ],
    [
      'p{padding-inline-start:9px} .r{all:unset;direction:rtl}',
      '',
      'padding-right',
      'p',
      '0px',
    ],
  ];
  const got: string[] = [];
  for (const [css, style, prop, what] of cases) {
    const [tag, pseudo] = what.split('::');
    const { node } = await render(
      `<!doctype html><style>body{font-size:16px;color:#000}${css}</style><${tag} id=t class=r style="${style}">x</${tag}>`,
    );
    const el = view(node);
    const own = el.computedStyle(
      findById(el.document, 't')!,
      pseudo === 'before' ? 'before' : undefined,
    )!;
    got.push(`${css} ${style} -> ${own[prop]}`);
    await cleanup();
  }
  assert.deepStrictEqual(
    got,
    cases.map(([css, style, , , want]) => `${css} ${style} -> ${want}`),
  );
});

test('inset sets all four offsets, and a corner its radius', async () => {
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="position:relative;width:200px;height:100px">' +
      '<div id="f" style="position:absolute;inset:0"></div>' +
      '<div id="g" style="position:absolute;inset:10px 20px"></div></div>' +
      '<div id="c" style="border-top-left-radius:8px;' +
      'border-bottom-right-radius:4px 2px"></div>',
  );
  const el = view(node);
  const [f, g] = [boxOf(el, 'f'), boxOf(el, 'g')];
  assert.deepStrictEqual([f.x, f.y, f.width, f.height], [0, 0, 200, 100]);
  assert.deepStrictEqual([g.x, g.y, g.width, g.height], [20, 10, 160, 80]);
  assert.deepStrictEqual(
    edgesOf(boxOf(el, 'c')).style.borderRadius,
    [8, 0, 4, 0],
  );
});

test('a later cascade layer wins over an earlier one, and no layer over any', async () => {
  // CSS Cascade 5: Tailwind 4 writes all of its CSS in `@layer theme,
  // base, components, utilities`, which was dropped whole
  const colorOf = async (css: string, markup = '<p id="p" class="x">x</p>') => {
    const { node } = await render(`<style>${css}</style>${markup}`);
    const style = (
      boxOf(view(node), 'p') as unknown as { style: { color: string } }
    ).style;
    cleanup();
    return style.color;
  };
  const red = '#ff0000';
  const blue = '#0000ff';
  // the order the layers are first named in, not their specificity
  assert.strictEqual(
    await colorOf(
      '@layer a, b; @layer b { .x { color: #0000ff } } ' +
        '@layer a { p#p.x { color: #ff0000 } }',
    ),
    blue,
  );
  assert.strictEqual(
    await colorOf(
      '.x { color: #0000ff } @layer a { p#p.x { color: #ff0000 } }',
    ),
    blue,
    'a rule in no layer over one in any',
  );
  assert.strictEqual(
    await colorOf(
      '@layer a { .x { color: #ff0000 !important } } ' +
        '@layer b { .x { color: #0000ff !important } } .x { color: #008000 !important }',
    ),
    red,
    'and the other way round for !important',
  );
  assert.strictEqual(
    await colorOf(
      '@layer a { .x { color: #ff0000 } @layer b { p#p.x { color: #0000ff } } }',
    ),
    red,
    "a layer's own rules over the layers in it",
  );
  assert.strictEqual(
    await colorOf(
      '',
      '<style>@layer b, a;</style><style>@layer a { .x { color: #ff0000 } } ' +
        '@layer b { .x { color: #0000ff } }</style><p id="p" class="x">x</p>',
    ),
    red,
    "the order is the document's, across its sheets",
  );
  assert.strictEqual(
    await colorOf(
      '@layer { .x { color: #ff0000 } } @layer { .x { color: #0000ff } }',
    ),
    blue,
    'a layer with no name is one of its own',
  );
  // over the named layer between the two sheets
  assert.strictEqual(
    await colorOf(
      '',
      '<style>@layer { .x { color: #ff0000 } }</style>' +
        '<style>@layer a { .x { color: #ff0000 } }</style>' +
        '<style>@layer { .x { color: #0000ff } }</style>' +
        '<p id="p" class="x">x</p>',
    ),
    blue,
    "a later sheet's is none of an earlier's",
  );
});

test('a nested rule is relative to its parent, and a nested @media holds for it', () => {
  // CSS Nesting 1, as Tailwind 4 writes its variants: `md:flex` is a
  // `@media` inside the rule, and `hover:` is `&:hover`
  const sheet = parseStylesheet(
    '.md\\:flex { @media (width >= 48rem) { display: flex } }\n' +
      '.hover\\:x { &:hover { @media (hover: hover) { color: red } } }\n' +
      '.space { :where(& > :not(:last-child)) { margin: 1px } }\n' +
      '.card { color: blue; .title { color: red } > p { margin: 0 }' +
      ' &.on, &:focus { color: green } }\n' +
      '.a, .b { & + & { margin: 2px } }\n' +
      '.x { --x: { a: b }; div& { color: red } &div { color: red } }',
  );
  assert.deepStrictEqual(
    sheet.rules.map((r) => [r.selector, JSON.stringify(r.media)]),
    [
      ['.md\\:flex', '[[{"min":768}]]'],
      ['.hover\\:x:hover', '[[{"staticPass":true}]]'],
      [':where(:is(.space) > :not(:last-child))', 'null'],
      ['.card', 'null'],
      ['.card .title', 'null'],
      ['.card > p', 'null'],
      ['.card.on', 'null'],
      ['.card:focus', 'null'],
      [':is(.a) + :is(.a)', 'null'],
      [':is(.b) + :is(.b)', 'null'],
      ['.x', 'null'],
      // `&div` has its type after the rest of its compound, which is no
      // selector, and goes; `div&` is the way to write it
      ['div:is(.x)', 'null'],
    ],
  );
  // in the order they are written, after the parent's own declarations
  const orders = sheet.rules.map((r) => r.order);
  assert.deepStrictEqual(
    orders,
    [...orders].sort((a, b) => a - b),
  );
});

test('declarations after a nested rule come after it, and & is the scope at the top and nothing under a pseudo-element', () => {
  // CSS Nesting 1: declarations after a nested rule are a rule of their own
  // in its place (`CSSNestedDeclarations`); a `&` nested in nothing is
  // `:scope` with no specificity (WPT's top-level-parent-pseudo-
  // specificity, w3c/csswg-drafts#10196); `&` stands for no pseudo-element;
  // and a `&` that puts a
  // `:has()` in another makes no selector (WPT's nesting-basic,
  // has-nesting)
  const sheet = parseStylesheet(
    '.a { & { color: red } color: green; @media all { x: 1 } y: 2 }\n' +
      '& .b { color: green }\n' +
      '.c::before { color: blue; & { color: red } }\n' +
      'li:has(b) { :has(> &) { color: red } }',
  );
  assert.deepStrictEqual(
    sheet.rules.map((r) => [
      r.selector,
      r.declarations.map((d) => `${d.prop}:${d.value}`).join(';'),
    ]),
    [
      ['.a', 'color:red'],
      ['.a', 'color:green'],
      ['.a', 'x:1'],
      ['.a', 'y:2'],
      [':where(:scope) .b', 'color:green'],
      ['.c::before', 'color:blue'],
    ],
  );
  const top = parseStylesheet('& { color: red } :where(&) { color: green }');
  assert.deepStrictEqual(
    top.rules.map((r) => r.specificity),
    [0, 0],
  );
});

test("a newline ends a url()'s string as a bad one, and an @namespace with one declares nothing", () => {
  // CSS Syntax 3, 4.3.5 (WPT's css-namespaces/syntax-013): the string read
  // on to its quote across lines, so `@namespace url('fail);` was a default
  // namespace, and no rule after it matched an element of HTML's
  const sheet = parseStylesheet(
    "@namespace url('fail);\n t4 { background: red !important }\n );\n" +
      't4 { background: lime }',
  );
  assert.deepStrictEqual(
    sheet.rules.map((r) => [r.selector, r.declarations[0].value]),
    [['t4', 'lime']],
  );
  assert.strictEqual(parseUrl('url("a\nb")'), undefined);
  assert.strictEqual(parseUrl('url("a\\\nb")'), 'ab');
});

test('an @layer with no name nested in a style rule is a layer of its own, as one at the top is', () => {
  // WPT's css-nesting/conditional-rules: it was dropped with what it held
  const sheet = parseStylesheet(
    '.a { color: red } .b { @layer { & { color: green !important } } }' +
      ' .c { @layer { & { color: blue } } } @layer { .d { color: blue } }',
  );
  assert.deepStrictEqual(
    sheet.rules.map((r) => [r.selector, r.layer, r.declarations[0].important]),
    [
      ['.a', null, false],
      ['.b', [0], true],
      ['.c', [1], false],
      ['.d', [2], false],
    ],
  );
});

test("a {} block that is a declaration's whole value is its value, and no nested rule", async () => {
  // CSS Syntax 3, 5.5.6: a block is a property's value only as all of it,
  // and with anything beside it what holds it is a rule. Any `{` before a
  // `;` was read as a rule's, so `color: { [ var(--a) ] }` was a rule with
  // the selector `color:`, which is none, and the declaration was lost
  // where it stands until its `var()` is substituted
  // (variable-reference-18.html)
  const sheet = parseStylesheet(
    'p { color: red; color: { [ var(--a) ] }; top: 1px }\n' +
      'q { color: {x} !important; a:hover { top: 2px } left : { } }\n' +
      'r { b: {} c; top: 3px; d:e {} --f: { g } h; }',
  );
  assert.deepStrictEqual(
    sheet.rules.map((r) => [
      r.selector,
      r.declarations
        .map((d) => `${d.prop}:${d.value}${d.important ? '!' : ''}`)
        .join(';'),
    ]),
    [
      ['p', 'color:red;color:{ [ var(--a) ] };top:1px'],
      ['q', 'color:{x}!'],
      ['q a:hover', 'top:2px'],
      ['q', 'left:{ }'],
      // a block with something after it is a rule's, of a selector that is
      // none, and what follows it is read again
      ['r', 'top:3px'],
      ['r', '--f:{ g } h'],
    ],
  );

  // the declaration stands, and with no value at computed-value time it is
  // as though unset: the parent's green, not the red before it
  const { node } = await render(
    '<style>body { color: #00ff00 } p { color: #ff0000; color: { [ var(--a) ] }; }' +
      ' span { color: #ff0000; color: { red }; }</style>' +
      '<p id="p">x</p><span id="s">y</span>',
  );
  const el = view(node);
  const color = (id: string) =>
    el.computedStyle(findById(el.document, id)!)!.color;
  assert.strictEqual(color('p'), 'rgb(0, 255, 0)');
  // with no var() it is no colour, and the declaration before it stands
  assert.strictEqual(color('s'), 'rgb(255, 0, 0)');
});

test('a nested rule and a media range reach the document', async () => {
  const { node } = await render(
    '<style>body{margin:0}.p { padding-left: 1px; & { padding-top: 2px }' +
      ' @media (width >= 300px) { padding-right: 3px }' +
      ' @media (width < 300px) { padding-bottom: 4px }' +
      ' .c { margin-left: 5px } }</style>' +
      '<div id="p" class="p"><div id="c" class="c"></div></div>',
  );
  const el = view(node);
  const p = edgesOf(boxOf(el, 'p'));
  assert.deepStrictEqual(
    [p.padLeft, p.padTop, p.padRight, p.padBottom],
    [1, 2, 3, 0],
  );
  assert.strictEqual(edgesOf(boxOf(el, 'c')).marginLeft, 5);
});

test('a style takes from its parent the fields INHERITED names, and no others', () => {
  // `inherit` writes them out one by one, where a loop over the list was
  // three quarters of each element's style: the list and the function
  // have to stay the same set
  const look = {
    color: '#010101',
    fontFamily: 'sans-serif',
    fontSize: 14,
    monoFamily: 'monospace',
    linkColor: '#020202',
    borderColor: '#030303',
    mutedColor: '#040404',
    background: '#050505',
    colorScheme: 'light' as const,
    surface: '#060606',
    controlPadY: 4,
    controlBorder: 1,
    controlRadius: 4,
  };
  const initial = initialStyle(look, 1);
  // a parent every field of which differs from the initial style's
  const parent = { ...initial } as Record<string, unknown>;
  for (const key of Object.keys(parent)) parent[key] = { marker: key };
  const out = inherit(
    parent as unknown as ComputedStyle,
    initial,
  ) as unknown as Record<string, unknown>;
  const taken = Object.keys(out)
    .filter((key) => out[key] === parent[key])
    .sort();
  const expected = [
    ...INHERITED,
    'underline',
    'underlineStyle',
    'underlineThickness',
    'underlineOffset',
    'lineThrough',
    'lineThroughStyle',
    'lineThroughThickness',
    'overline',
    'overlineStyle',
    'overlineThickness',
  ].sort();
  assert.deepStrictEqual(taken, expected);
});

test('all sets every field a property does, and not direction, unicode-bidi or a custom one', () => {
  // CSS Cascade 4, 3.2.1. A field at a time, so this holds it to the whole
  // style: a field added to it is one `all` sets unless it is said not to be
  const look = {
    color: '#010101',
    fontFamily: 'sans-serif',
    fontSize: 14,
    monoFamily: 'monospace',
    linkColor: '#020202',
    borderColor: '#030303',
    mutedColor: '#040404',
    background: '#050505',
    colorScheme: 'light' as const,
    surface: '#060606',
    controlPadY: 4,
    controlBorder: 1,
    controlRadius: 4,
  };
  const initial = initialStyle(look, 1);
  const marked = (tag: string) => {
    const out = { ...initial } as Record<string, unknown>;
    for (const key of Object.keys(out)) out[key] = { [tag]: key };
    return out as unknown as ComputedStyle;
  };
  const parent = marked('parent');
  const ctx = { em: 14, rem: 14, vw: 0, vh: 0, scale: 1, initial };
  const kept = [
    'custom',
    'direction',
    // no property: the zooms from the root down, which `all` cannot undo
    'effectiveZoom',
    // no property: worked out after the declarations, from the parent
    'itemsThrough',
    'lineThrough',
    'lineThroughStyle',
    'lineThroughThickness',
    'overlay',
    'overline',
    'overlineStyle',
    'overlineThickness',
    'styledControl',
    'underline',
    'underlineOffset',
    'underlineStyle',
    'underlineThickness',
    'unicodeBidi',
  ];
  const from = (value: string) => {
    const style = marked('own');
    applyDeclaration(style, parent, 'all', value, ctx);
    const out = style as unknown as Record<string, unknown>;
    const own = Object.keys(out).filter(
      (key) => (out[key] as { own?: string })?.own === key,
    );
    return { out, own: own.sort() };
  };
  const inherited = from('inherit');
  assert.deepStrictEqual(inherited.own, kept, 'inherit');
  for (const key of Object.keys(initial)) {
    if (kept.includes(key)) continue;
    assert.strictEqual(inherited.out[key], (parent as never)[key], key);
  }
  const initialised = from('INITIAL');
  assert.deepStrictEqual(initialised.own, kept, 'initial');
  for (const key of Object.keys(initial)) {
    if (kept.includes(key)) continue;
    assert.strictEqual(initialised.out[key], (initial as never)[key], key);
  }
  // unset: what a child starts from, an inherited field its parent's and
  // the rest initial
  const unset = from('unset');
  assert.deepStrictEqual(unset.own, kept, 'unset');
  assert.strictEqual(unset.out.color, parent.color);
  assert.strictEqual(unset.out.backgroundColor, initial.backgroundColor);
  // and nothing else is a value of it
  assert.strictEqual(from('red').own.length, Object.keys(initial).length);
  assert.strictEqual(from('revert').own.length, Object.keys(initial).length);
});

test('unset is inherit for every property whose fields a child inherits, and for no other', () => {
  // `tab-size`, `caption-side`, `text-shadow` and `text-underline-offset`
  // were on the list of what a child starts from and not on the list
  // `unset` reads, so it was `initial` for them (WPT's css-text
  // tab-size-interpolation, css-text-decor inheritance)
  const inherits = new Set<string>(INHERITED);
  const wrong: string[] = [];
  for (const name of BROWSER_PROPERTIES) {
    const fields = animatedFields(name);
    if (!fields?.length) continue;
    if (fields.every((f) => inherits.has(f)) && !isInherited(name)) {
      wrong.push(name);
    }
    if (!fields.some((f) => inherits.has(f)) && isInherited(name)) {
      if (!fields.includes('passiveInherited')) wrong.push(name);
    }
  }
  assert.deepStrictEqual(wrong, []);
});

metric('a button reset with all: unset draws none of its control', async () => {
  // `button { all: unset }` is the first line of many a reset, and it was
  // no declaration at all: the UA sheet's background stayed on the button,
  // and asteriskmag.com's menu button, three 2px lines down a box 24px
  // tall, was a box filled with the palette's surface round them
  const { result, node } = await render(
    '<style>body { margin: 0; background: #ffffff }' +
      'button, input { all: unset; border: solid 1px #000000 }' +
      '.menu { width: 32px; height: 24px; padding: 0; border: none;' +
      ' display: flex; flex-direction: column; justify-content: space-between }' +
      '.line { display: block; height: 2px; background: #000000 }' +
      '#late { margin-top: 5px; all: unset } #early { all: unset; margin-top: 5px }' +
      '#rtl { all: unset; color: var(--c) }</style>' +
      '<div style="font-size: 20px; color: #00ff00; --c: #0000ff">' +
      '<button id="menu" class="menu"><span class="line"></span>' +
      '<span class="line"></span><span class="line"></span></button>' +
      '<button id="label">Go</button><input id="field">' +
      '<p id="late">x</p><p id="early">x</p><p id="rtl" dir="rtl">x</p></div>',
  );
  const el = view(node);
  await waitFor(() => assert.ok(boxOf(el, 'menu').height > 0));
  const style = (id: string) =>
    (boxOf(el, id) as unknown as { style: ComputedStyle }).style;
  for (const id of ['menu', 'label', 'field']) {
    assert.ok(isTransparent(style(id).backgroundColor), `${id}'s ground`);
  }
  // the parent's size, not a control's
  assert.strictEqual(style('label').fontSize, 20);
  assert.strictEqual(style('label').color, '#00ff00');
  assert.strictEqual(edgesOf(boxOf(el, 'label')).borderLeft, 1);
  // in its place in the cascade
  assert.strictEqual(style('late').marginTop, 0);
  assert.strictEqual(style('early').marginTop, 5);
  // with the direction the element had, and the custom properties it had
  assert.strictEqual(style('rtl').direction, 'rtl');
  assert.strictEqual(style('rtl').color, '#0000ff');
  // the lines with the page's ground between them
  const menu = boxOf(el, 'menu');
  const rows: number[][] = [];
  for (const y of [0, 5, 11, 17, 22]) {
    const [r, g, b] = await pixelAt(result.ctx, menu.x + 16, menu.y + y);
    rows.push([r, g, b]);
  }
  assert.deepStrictEqual(rows, [
    [0, 0, 0],
    [255, 255, 255],
    [0, 0, 0],
    [255, 255, 255],
    [0, 0, 0],
  ]);
});

test('an append to a streamed document keeps its stylesheet parsed', async () => {
  // a framework's stylesheet was parsed and its rules indexed again on
  // every append, and every width across a breakpoint
  const doc = (source: string) =>
    h(
      'box',
      { style: { width: 300 } },
      h(Html, { source, 'data-testname': 'doc' }),
    );
  const head = '<style>p { color: #0b0b0b }</style><p>one</p>';
  const result = await renderX11(doc(head), { backend: 'mock' });
  const el = () => view(screen.getByTestName('doc') as DrawnNode);
  const cascadeOf = () => (el() as unknown as { _cascade: unknown })._cascade;
  el().textContent();
  const before = cascadeOf();
  assert.ok(before, 'a cascade');
  await act(() => result.rerender(doc(head + '<p>two</p>')));
  assert.strictEqual(el().textContent(), 'onetwo');
  assert.strictEqual(cascadeOf(), before, 'the same cascade');
  // and the paragraph that arrived is styled by it
  const tree = (
    el() as unknown as {
      _tree: {
        root: { children: { children: { style: { color: string } }[] }[] };
      };
    }
  )._tree;
  const colors: string[] = [];
  const walk = (b: {
    style?: { color: string };
    children?: unknown[];
  }): void => {
    if (b.style && (b as { el?: { name: string } }).el?.name === 'p') {
      colors.push(b.style.color);
    }
    for (const c of (b.children ?? []) as (typeof b)[]) walk(c);
  };
  walk(tree.root as never);
  // each paragraph's box and its text's, the new one's among them
  assert.deepStrictEqual(colors, ['#0b0b0b', '#0b0b0b', '#0b0b0b', '#0b0b0b']);
  // a change to the sheet is a new cascade
  await act(() =>
    result.rerender(
      doc('<style>p { color: #0c0c0c }</style><p>one</p><p>two</p>'),
    ),
  );
  el().textContent();
  assert.notStrictEqual(cascadeOf(), before);
});

test('a cascade made again takes the sheets it parsed, and parses again one whose layers rank otherwise', async () => {
  // GitHub's scripts put in three sheets as its repository page loads, and
  // each made the cascade again from all 3.7 MB of its CSS, parsed again
  const layered =
    '<style>@layer base { p { color: #010101 } } ' +
    '@layer top { p { color: #020202 } }</style>';
  const plain = '<style>p.x { color: #030303 }</style>';
  const body = '<p id="x" class="x">x</p><p id="y">y</p>';
  const doc = (source: string) =>
    h(
      'box',
      { style: { width: 300 } },
      h(Html, { source, 'data-testname': 'doc' }),
    );
  const result = await renderX11(doc(layered + plain + body), {
    backend: 'mock',
  });
  const el = () => view(screen.getByTestName('doc') as DrawnNode);
  type Parsed = Map<string, { sheet: object }[]>;
  const parsed = () => (el() as unknown as { _parsed: Parsed })._parsed;
  const cascadeOf = () => (el() as unknown as { _cascade: unknown })._cascade;
  const color = (id: string): string => {
    el().textContent();
    return (boxOf(el(), id) as LaidBox & { style: { color: string } }).style
      .color;
  };
  assert.strictEqual(color('x'), '#030303');
  assert.strictEqual(color('y'), '#020202');
  const sheetOf = (text: string) => {
    const kept = parsed().get(text);
    assert.strictEqual(kept?.length, 1, `one sheet kept for ${text}`);
    return kept[0].sheet;
  };
  const textOf = (style: string) => style.slice(7, -8);
  const first = cascadeOf();
  const layeredSheet = sheetOf(textOf(layered));
  const plainSheet = sheetOf(textOf(plain));

  // a sheet more, after them: a new cascade, made of the same two
  const after = '<style>p { margin: 1px }</style>';
  await act(() => result.rerender(doc(layered + plain + after + body)));
  assert.strictEqual(color('y'), '#020202');
  assert.notStrictEqual(cascadeOf(), first, 'a new cascade');
  assert.strictEqual(sheetOf(textOf(layered)), layeredSheet);
  assert.strictEqual(sheetOf(textOf(plain)), plainSheet);

  // the same sheet twice: two parses, since a rule's order is its place
  await act(() => result.rerender(doc(layered + plain + after + plain + body)));
  assert.strictEqual(parsed().get(textOf(plain))?.length, 2);
  assert.strictEqual(color('x'), '#030303');

  // one before them that ranks the layers the other way round: the layered
  // sheet is parsed again, under the new ranks, and the plain one is not
  const order = '<style>@layer top, base;</style>';
  await act(() => result.rerender(doc(order + layered + plain + body)));
  assert.strictEqual(color('y'), '#010101', 'base ranks over top');
  assert.strictEqual(color('x'), '#030303');
  assert.notStrictEqual(sheetOf(textOf(layered)), layeredSheet);
  assert.strictEqual(sheetOf(textOf(plain)), plainSheet);
  // and back: the ranks the first parse had are not the ones now kept
  await act(() => result.rerender(doc(layered + plain + body)));
  assert.strictEqual(color('y'), '#020202');
});

test(":target is the element the fragment of the document's URL names, and moves with it", async () => {
  const source =
    '<style>p { color: #000000 } :target { color: #00ff00 } ' +
    'section:not(:target) b { color: #0000ff }</style>' +
    '<p id="a">a</p><p><a id="n" name="b">b</a></p>' +
    '<p id="caf\u00e9">c</p><p id="\ufffd">r</p>' +
    '<section id="s"><b id="x">x</b></section>' +
    '<img src="i.png" alt="i">';
  const asked: string[] = [];
  const doc = (baseUrl: string | null) =>
    h(
      'box',
      { style: { width: 300 } },
      h(Html, {
        source,
        baseUrl,
        onResource: (request: { url: string }) => {
          asked.push(request.url);
          return null;
        },
        'data-testname': 'doc',
      }),
    );
  const result = await renderX11(doc('https://x.test/page'), {
    backend: 'mock',
  });
  const el = () => view(screen.getByTestName('doc') as DrawnNode);
  const color = (id: string): string => {
    el().textContent();
    return (boxOf(el(), id) as LaidBox & { style: { color: string } }).style
      .color;
  };
  const green = (): string[] =>
    ['a', 'n', 'caf\u00e9', '\ufffd', 's'].filter(
      (id) => color(id) === '#00ff00',
    );
  assert.deepStrictEqual(green(), []);
  assert.strictEqual(color('x'), '#0000ff');
  const cascade = (el() as unknown as { _cascade: unknown })._cascade;
  const resources = asked.length;
  // a link the host follows to `#a`: the same document at another fragment
  await act(() => result.rerender(doc('https://x.test/page#a')));
  assert.deepStrictEqual(green(), ['a']);
  // which resolves nothing differently: the same cascade, nothing asked
  assert.strictEqual(
    (el() as unknown as { _cascade: unknown })._cascade,
    cascade,
  );
  assert.strictEqual(asked.length, resources);
  // an id first, and then the `<a>` the fragment is the name of
  await act(() => result.rerender(doc('https://x.test/page#b')));
  assert.deepStrictEqual(green(), ['n']);
  // percent-decoded where it names nothing as written
  await act(() => result.rerender(doc('https://x.test/page#caf%C3%A9')));
  assert.deepStrictEqual(green(), ['caf\u00e9']);
  // and bytes that are no UTF-8 come to U+FFFD (HTML 7.4.6.3, step 2)
  await act(() => result.rerender(doc('https://x.test/page#%C2')));
  assert.deepStrictEqual(green(), ['\ufffd']);
  await act(() => result.rerender(doc('https://x.test/page#s')));
  assert.deepStrictEqual(green(), ['s']);
  assert.notStrictEqual(color('x'), '#0000ff');
  // and a fragment of a document with no URL of its own
  await act(() => result.rerender(doc('#a')));
  assert.deepStrictEqual(green(), ['a']);
  await act(() => result.rerender(doc(null)));
  assert.deepStrictEqual(green(), []);
});

test("a :has() answers the tree as it is now, after a stream's next chunk and after refresh()", async () => {
  // css-select keeps what a :has() answered for an element for as long as
  // the matcher lives, and a tree that changed under the same sheets keeps
  // the cascade and its matchers: the image the next chunk brought in, and
  // the one an application took out, were not seen
  const sheet =
    '<style>div:has(img) { color: #00ff00 } ' +
    'section:has(b) p { color: #0000ff }</style>';
  const doc = (source: string) =>
    h(
      'box',
      { style: { width: 300 } },
      h(Html, { source, partial: true, 'data-testname': 'doc' }),
    );
  const head = sheet + '<div id="d"><span>x</span>';
  const result = await renderX11(doc(head), { backend: 'mock' });
  const el = () => view(screen.getByTestName('doc') as DrawnNode);
  const color = (id: string): string => {
    el().textContent();
    return (boxOf(el(), id) as LaidBox & { style: { color: string } }).style
      .color;
  };
  const cascade = (el() as unknown as { _cascade: unknown })._cascade;
  assert.notStrictEqual(color('d'), '#00ff00');
  const more = head + '<img alt="i"></div><section><p id="p">t</p>';
  await act(() => result.rerender(doc(more)));
  assert.strictEqual(color('d'), '#00ff00', 'the image the chunk brought');
  // a descendant combinator under one kept what it found above `p` too
  assert.notStrictEqual(color('p'), '#0000ff');
  await act(() => result.rerender(doc(more + '<b>b</b></section>')));
  assert.strictEqual(color('p'), '#0000ff', 'the <b> after it');
  assert.strictEqual(
    (el() as unknown as { _cascade: unknown })._cascade,
    cascade,
    'all under the one cascade',
  );
  // an application's change, and the refresh it asks for
  const d = boxOf(el(), 'd').el as unknown as Element;
  const img = d.children.find((n) => (n as Element).name === 'img')!;
  removeNode(img);
  el().touchDocument();
  await act();
  assert.notStrictEqual(color('d'), '#00ff00', 'the image taken out');
});

test('a :has() answers the fragment as it is now, as :target itself does: Chrome’s answers', async () => {
  // the element a fragment names is in no tree, and a `:has()`'s answer was
  // dropped only when a tree changed, so `d` kept what it first answered
  // through every fragment after it. Each step is what Chrome 151, Firefox
  // 153 and WebKit 26.5 draw
  const source =
    '<style>div:has(:target) { color: #00ff00 } ' +
    'section:has(:target) p { color: #0000ff } ' +
    '.before:has(+ :target) { color: #ff0000 } ' +
    '.within:has(+ :is(:target)) { color: #ff00ff }</style>' +
    '<div id="d"><span id="a">a</span></div>' +
    '<section id="s"><b id="b">b</b><p id="p">p</p></section>' +
    '<i class="before" id="i">x</i><u id="u">y</u>' +
    '<i class="within" id="j">x</i><u id="v">y</u>';
  const doc = (baseUrl: string | null) =>
    h(
      'box',
      { style: { width: 300 } },
      h(Html, { source, baseUrl, 'data-testname': 'doc' }),
    );
  const at = (hash: string) => `https://x.test/page${hash}`;
  const result = await renderX11(doc(at('')), { backend: 'mock' });
  const el = () => view(screen.getByTestName('doc') as DrawnNode);
  const color = (id: string): string => {
    el().textContent();
    return (boxOf(el(), id) as LaidBox & { style: { color: string } }).style
      .color;
  };
  const lit = (): string[] => {
    const on: string[] = [];
    if (color('d') === '#00ff00') on.push('d');
    if (color('p') === '#0000ff') on.push('p');
    if (color('i') === '#ff0000') on.push('i');
    if (color('j') === '#ff00ff') on.push('j');
    return on;
  };
  const cascade = (el() as unknown as { _cascade: unknown })._cascade;
  assert.deepStrictEqual(lit(), []);
  for (const [hash, expected] of [
    ['#a', ['d']],
    ['#zz', []],
    ['#b', ['p']],
    ['#a', ['d']],
    ['#u', ['i']],
    ['#v', ['j']],
    ['', []],
  ] as const) {
    await act(() => result.rerender(doc(at(hash))));
    assert.deepStrictEqual(lit(), expected, hash);
  }
  assert.strictEqual(
    (el() as unknown as { _cascade: unknown })._cascade,
    cascade,
    'all under the one cascade',
  );
});

test('a :has() a first render answered at a fragment lets it go at the next', async () => {
  const source =
    '<style>div:has(:target) { color: #00ff00 }</style>' +
    '<div id="d"><span id="a">a</span></div><span id="b">b</span>';
  const doc = (baseUrl: string) =>
    h(
      'box',
      { style: { width: 300 } },
      h(Html, { source, baseUrl, 'data-testname': 'doc' }),
    );
  const result = await renderX11(doc('https://x.test/page#a'), {
    backend: 'mock',
  });
  const el = () => view(screen.getByTestName('doc') as DrawnNode);
  const color = (id: string): string => {
    el().textContent();
    return (boxOf(el(), id) as LaidBox & { style: { color: string } }).style
      .color;
  };
  assert.strictEqual(color('d'), '#00ff00');
  await act(() => result.rerender(doc('https://x.test/page#b')));
  assert.notStrictEqual(color('d'), '#00ff00');
});

test('a rule at a shadow tree’s edge, and :target in any case, follow the fragment: Chrome’s answers', async () => {
  // a fragment restyles only where a rule tests `:target`, and what said so
  // saw neither the rules a tree's edge files outside the indexes nor a
  // name that was not in lower case, so these kept the fragment they were
  // first styled at
  const source =
    '<style>x-p:target::part(p) { color: #0000ff } ' +
    'x-q:has(:target)::part(p) { color: #0000ff } ' +
    'div:has(:TARGET) { color: #00ff00 } u:Target { color: #ff0000 }</style>' +
    '<x-h id="h"><template shadowrootmode="open"><style>' +
    ':host(:target) { color: #ff0000 } ' +
    ':host(:target) .y { color: #00ff00 }</style>' +
    '<i id="hy" class="y">y</i></template></x-h>' +
    '<x-s id="s"><template shadowrootmode="open"><style>' +
    '::slotted(:target) { color: #ff0000 }</style><slot></slot></template>' +
    '<b id="sb">b</b></x-s>' +
    '<x-p id="p"><template shadowrootmode="open">' +
    '<i id="pp" part="p">p</i></template></x-p>' +
    '<x-q id="q"><template shadowrootmode="open"><i id="qp" part="p">p</i>' +
    '<slot></slot></template><b id="qb">b</b></x-q>' +
    '<div id="d"><u id="k">k</u></div><i id="o">o</i>';
  const doc = (baseUrl: string) =>
    h(
      'box',
      { style: { width: 300 } },
      h(Html, { source, baseUrl, 'data-testname': 'doc' }),
    );
  const at = (hash: string) => `https://x.test/page${hash}`;
  const result = await renderX11(doc(at('')), { backend: 'mock' });
  const el = () => view(screen.getByTestName('doc') as DrawnNode);
  const WANTS: Record<string, string> = {
    h: '#ff0000',
    hy: '#00ff00',
    sb: '#ff0000',
    pp: '#0000ff',
    qp: '#0000ff',
    d: '#00ff00',
    k: '#ff0000',
  };
  const lit = (): string[] => {
    el().textContent();
    return Object.keys(WANTS).filter(
      (id) =>
        (boxOf(el(), id) as LaidBox & { style: { color: string } }).style
          .color === WANTS[id],
    );
  };
  assert.deepStrictEqual(lit(), []);
  for (const [hash, expected] of [
    ['#h', ['h', 'hy']],
    ['#sb', ['sb']],
    ['#p', ['pp']],
    ['#qb', ['qp']],
    ['#k', ['d', 'k']],
    ['#o', []],
    ['#h', ['h', 'hy']],
    ['', []],
  ] as const) {
    await act(() => result.rerender(doc(at(hash))));
    assert.deepStrictEqual(lit(), expected, hash);
  }
});

test('a function with a combinator in it answers the tree as it is now, wherever a descendant combinator follows it: Chrome’s answers', async () => {
  // css-select rates `:is(.x .a)` as it rates a `:has()`, and a descendant
  // combinator after one keeps what it found above an element for as long
  // as the matcher lives. No `:has()` in the selector said so, and the
  // cascade, with its matchers, outlives a change under the same sheets, so
  // the first answer stood. `>` keeps nothing, and always answered.
  const rows: [string, boolean, boolean][] = [
    [':is(.x .a) .t0', false, true],
    [':where(.x .a) .t1', false, true],
    [':is(.q, .x > .a) .t2', false, true],
    [':is(.x .a) i .t3', false, true],
    ['.a:not(.x .a) .t4', true, false],
    [':not(.x .a) > .t5', true, false],
  ];
  const source =
    `<style>${rows
      .map(([selector]) => `${selector} { color: ${HAS_MATCHED} }`)
      .join(' ')}</style><div id="o"><div class="a">` +
    '<b id="t0" class="t0">0</b><b id="t1" class="t1">1</b>' +
    '<b id="t2" class="t2">2</b><i><b id="t3" class="t3">3</b></i>' +
    '<b id="t4" class="t4">4</b><b id="t5" class="t5">5</b></div></div>';
  await renderX11(
    h(
      'box',
      { style: { width: 300 } },
      h(Html, { source, 'data-testname': 'doc' }),
    ),
    { backend: 'mock' },
  );
  const el = view(screen.getByTestName('doc') as DrawnNode);
  const element = (id: string) => boxOf(el, id).el as unknown as Element;
  const answers = () =>
    rows.map(
      (_, i) => el.computedStyle(element(`t${i}`))?.color === HAS_MATCHED,
    );
  const o = element('o');
  assert.deepStrictEqual(
    answers(),
    rows.map(([, before]) => before),
    'as it was first styled',
  );
  o.attribs.class = 'x';
  el.touchDocument([
    { type: 'attributes', target: o, attributeName: 'class', oldValue: null },
  ]);
  await act();
  assert.deepStrictEqual(
    answers(),
    rows.map(([, , after]) => after),
    'a refresh told of the class',
  );
  delete o.attribs.class;
  el.touchDocument();
  await act();
  assert.deepStrictEqual(
    answers(),
    rows.map(([, before]) => before),
    'a refresh of everything, with the class taken off',
  );
});

test('what a :has() holds is matched as the document’s, wherever its argument starts: Chrome’s answers', async () => {
  // css-select read an `:is()`, a `:where()` or a `:not()` in an argument
  // with a combinator as relative to the `:has()`'s element, so a sibling
  // was never in one, and what such a selector reads above the element was
  // never found; and it took the element for what an entry with a combinator
  // in it starts at, which is inside it
  const { node } = await render(hasArgumentsDocument());
  const el = view(node);
  const colour = (id: string) => el.computedStyle(findById(el.document, id)!);
  HAS_ARGUMENTS.forEach(([selector], i) => {
    assert.strictEqual(colour(`y${i}t`)?.color, HAS_MATCHED, selector);
    assert.notStrictEqual(colour(`n${i}t`)?.color, HAS_MATCHED, selector);
  });
});

test('a sheet that writes the name a :has()’s function is compiled under matches nothing by it', async () => {
  const { node } = await render(
    `<style>.p:has(+ :not(.b)):-rx-hoisted(99) { color: ${HAS_MATCHED} }</style>` +
      '<div class="p" id="t">p</div><div>next</div>',
  );
  const el = view(node);
  assert.notStrictEqual(
    el.computedStyle(findById(el.document, 't')!)?.color,
    HAS_MATCHED,
  );
});

test('two elements alike are styled by what each :has() finds after it, and share no style', async () => {
  const { node } = await render(
    `<style>.p:has(+ .a:not(.b)) { color: ${HAS_MATCHED} }</style><section>` +
      '<p class="p" id="one">1</p><p class="a">a</p>' +
      '<p class="p" id="two">2</p><p class="a b">b</p></section>',
  );
  const el = view(node);
  const colour = (id: string) =>
    el.computedStyle(findById(el.document, id)!)?.color;
  assert.strictEqual(colour('one'), HAS_MATCHED);
  assert.notStrictEqual(colour('two'), HAS_MATCHED);
});

test("an attr()'s fallback in a {} block is what the block holds, and a block beside anything else is invalid", async () => {
  // CSS Values 5, component function commas: `{Arial, sans-serif}` is one
  // argument with a comma in it (WPT's attr-fallback-braces)
  const { node } = await render(
    `<style>
       #one { color: attr(data-missing type(<color>), { rgb(1, 2, 3) }) }
       #two { color: rgb(0, 128, 0);
              color: attr(data-missing type(<color>), {rgb(1, 2, 3)} rgb(4, 5, 6)) }
       #three { font-family: attr(data-missing, {Arial, sans-serif}) }
     </style><p id="one">1</p><p id="two">2</p><p id="three">3</p>`,
  );
  const el = view(node);
  const style = (id: string) => el.computedStyle(findById(el.document, id)!)!;
  assert.strictEqual(style('one').color, 'rgb(1, 2, 3)');
  // the declaration was dropped, and the one before it stands
  assert.strictEqual(style('two').color, 'rgb(0, 128, 0)');
  assert.strictEqual(style('three')['font-family'], 'Arial, sans-serif');
});

test('an attr() on an HTML element reads its name lowercased, and no attribute a script kept in capitals', async () => {
  // CSS Values 5, 7.7: in an HTML document an HTML element's attribute
  // names are lowercase, so `attr(RESULT)` reads `result` alone, and an
  // attribute `setAttributeNS` kept as `RESULT` is none (WPT's
  // attr-case-sensitivity-002)
  const { node } = await render(
    `<style>p { color: attr(RESULT type(<color>), rgb(0, 128, 0)) }</style>` +
      '<p id="caps">1</p><p id="lower">2</p>',
  );
  const el = view(node);
  const caps = findById(el.document, 'caps')!;
  const lower = findById(el.document, 'lower')!;
  caps.attribs.RESULT = 'rgb(255, 0, 0)';
  lower.attribs.result = 'rgb(0, 0, 255)';
  el.touchDocument([
    {
      type: 'attributes',
      target: caps,
      attributeName: 'RESULT',
      oldValue: null,
    },
    {
      type: 'attributes',
      target: lower,
      attributeName: 'result',
      oldValue: null,
    },
  ] as never);
  await act();
  assert.strictEqual(el.computedStyle(caps)!.color, 'rgb(0, 128, 0)');
  assert.strictEqual(el.computedStyle(lower)!.color, 'rgb(0, 0, 255)');
});

test("a font-relative length in a weight or a width is the parent's font's, as one in a font-size is", async () => {
  // CSS Properties and Values 1, 6.1 and w3c/csswg-drafts#8169: read as
  // the element's own, the face would be measured in itself (WPT's
  // font-property-unit-cycles)
  const { node } = await render(
    '<div style="font-size: 30px"><p id="t" style="font-size: 10px;' +
      ' font-weight: calc(1 * tan(atan2(1em, 1px)));' +
      ' font-stretch: calc(1% * tan(atan2(1em, 1px)))">t</p></div>',
  );
  const el = view(node);
  const style = el.computedStyle(findById(el.document, 't')!)!;
  assert.strictEqual(Math.round(Number(style['font-weight'])), 30);
  assert.strictEqual(style['font-width'], '30%');
});

test("a font-relative length in what names a palette or an alternate is the parent's font's too", async () => {
  // WPT's using-font-relative-units-in-font-properties: an ident() in a
  // font-palette or a font-variant-alternates read the element's own em
  const { node } = await render(
    '<div style="font-size: 10px"><p id="t" style="font-size: 100px;' +
      " font-palette: ident('--test-' calc(1em / 1px))\">t</p></div>",
  );
  const el = view(node);
  const style = el.computedStyle(findById(el.document, 't')!)!;
  assert.strictEqual(style['font-palette'], '--test-10');
});

test("a data-* attribute and an input's value no rule reads share a style, and one a rule reads does not", async () => {
  // TodoMVC's rows each have a `data-id` and an `<input value=title>`:
  // kept in the key, no row shared a style, and Speedometer's jQuery steps
  // ran into the task's ceiling styling 500 elements a render
  const { node } = await render(
    `<style>
       [data-p="2"] { color: rgb(255, 0, 0) }
       li[data-k="b"] span { color: rgb(0, 0, 255) }
       .w { width: attr(data-w px) }
     </style><ul>` +
      '<li data-id="1"><span>a</span><input value="one"></li>' +
      '<li data-id="2"><span>b</span><input value="two"></li>' +
      '<li data-p="1">c</li><li data-p="2">d</li>' +
      '<li data-k="a"><span>e</span></li><li data-k="b"><span>f</span></li>' +
      '<li class="w" data-w="20">g</li><li class="w" data-w="30">h</li>' +
      '</ul>',
  );
  const el = view(node);
  const styles = (el as unknown as { _tree: { styles: Map<Element, unknown> } })
    ._tree.styles;
  const find = (name: string, value: string, child?: string): Element => {
    const walk = (n: Element): Element | null => {
      if (n.attribs?.[name] === value) {
        return child
          ? (n.children.find((c) => (c as Element).name === child) as Element)
          : n;
      }
      for (const c of n.children ?? []) {
        const f = walk(c as Element);
        if (f) return f;
      }
      return null;
    };
    return walk(el.document as unknown as Element)!;
  };
  const style = (name: string, value: string, child?: string) =>
    (styles.get(find(name, value, child)) as { style: ComputedStyle }).style;
  assert.ok(
    style('data-id', '1') === style('data-id', '2'),
    'an unread data-id',
  );
  assert.ok(
    style('data-id', '1', 'span') === style('data-id', '2', 'span'),
    'and what it holds',
  );
  assert.ok(
    style('value', 'one') === style('value', 'two'),
    "and an input's unread value",
  );
  assert.notStrictEqual(style('data-p', '1').color, style('data-p', '2').color);
  assert.notStrictEqual(
    style('data-k', 'a', 'span').color,
    style('data-k', 'b', 'span').color,
  );
  assert.notDeepStrictEqual(
    style('data-w', '20').width,
    style('data-w', '30').width,
  );
  const read = await render(
    '<style>input[value="x"] { color: rgb(0, 128, 0) }</style>' +
      '<input value="x"><input value="y">',
  );
  const page = view(read.node);
  const inputs = (
    page as unknown as {
      _tree: { styles: Map<Element, { style: ComputedStyle }> };
    }
  )._tree.styles;
  const colours = [...inputs]
    .filter(([e]) => e.name === 'input')
    .map(([, s]) => s.style.color);
  assert.notStrictEqual(colours[0], colours[1]);
});

test('a pseudo-element no rule gives a content to is none, whatever reaches it', async () => {
  // Tailwind's `*, ::before, ::after` reaches both of every element's
  const count = async (css: string) => {
    const { node } = await render(
      `<style>${css}</style><p>a</p><p class="x">b</p>`,
    );
    let n = 0;
    const walk = (b: { children?: unknown[] }): void => {
      n += 1;
      for (const c of (b.children ?? []) as (typeof b)[]) walk(c);
    };
    walk((view(node) as unknown as { _tree: { root: object } })._tree.root);
    return n;
  };
  const bare = await count('');
  assert.strictEqual(
    await count('*, ::before, ::after { box-sizing: border-box; --x: 1 }'),
    bare,
  );
  assert.strictEqual(
    await count('.x::before { content: var(--label, "*") }'),
    bare + 2,
    'a ::before box and its text',
  );
});

test('an element of white space is not :empty, and a class name is split at ASCII white space alone', async () => {
  // css-select 7 takes white space for empty, the Selectors 4 draft's
  // reading, which no engine ships; and an em space is part of a class
  // name, which the index split it at (Acid3's tests 38 and 33)
  const { node } = await render(
    '<style>p{margin:0;height:5px}p:empty{height:20px}' +
      '.f\\2003g{height:30px}.a.f\\2003g{height:40px}</style>' +
      '<p id="none"></p><p id="comment"><!-- c --></p><p id="space"> </p>' +
      '<p id="em" class="f\u2003g">x</p><p id="both" class="a f\u2003g">x</p>' +
      '<p id="split" class="a f g">x</p>',
  );
  const el = view(node);
  const height = (id: string): number => boxOf(el, id).height;
  assert.deepStrictEqual(
    ['none', 'comment', 'space'].map(height),
    [20, 20, 5],
    'only no children but comments is empty',
  );
  assert.strictEqual(height('em'), 30, 'the name with an em space in it');
  // a compound goes to css-select, which refuses a `~=` word with `\s`
  // in it, an em space included
  assert.strictEqual(height('both'), 40, 'and with another class beside it');
  assert.strictEqual(height('split'), 5, 'and not two names split at it');
});

test('`:focus` matches no element, and a rule that names it stays in the cascade', async () => {
  // css-select has no `:focus`, and threw on one: every rule naming it was
  // dropped, `:not(:focus)` among them, and Wikipedia's skip link stood in
  // the flow at the top of every page
  const { node } = await render(
    '<style>body,p{margin:0}' +
      '.skip:not(:focus){position:absolute;width:1px;height:1px;' +
      'overflow:hidden}' +
      'a:focus,p:focus-within,p:focus-visible{margin-left:50px}</style>' +
      '<a id="skip" class="skip" href="#p">Jump to content</a>' +
      '<p id="p"><a id="a" href="#">text</a></p>',
  );
  const el = view(node);
  const skip = boxOf(el, 'skip');
  assert.deepStrictEqual([skip.width, skip.height], [1, 1]);
  assert.strictEqual(boxOf(el, 'p').y, 0, 'and takes no room in the flow');
  assert.strictEqual(boxOf(el, 'p').x, 0, 'nothing is focused');
});

test('no pseudo-class follows a highlight pseudo-element, where a user action’s follows a ::before', () => {
  // WPT's css-pseudo/parsing/highlight-pseudos, for `::selection` and its kin
  const rules = (selector: string) =>
    parseStylesheet(`${selector} { color: red }`).rules.length;
  for (const name of [
    'selection',
    'target-text',
    'spelling-error',
    'grammar-error',
  ]) {
    assert.strictEqual(rules(`p::${name}`), 1, name);
    assert.strictEqual(rules(`p::${name}:hover`), 0, `${name}:hover`);
  }
  assert.strictEqual(rules('p::before:hover'), 1);
});

test('a @supports test is answered by what is drawn, and what only a browser draws is left open', () => {
  // A page keeps a background image under `not` for an engine without
  // masks. Entered as every `@supports` block was, Wikipedia's chevron was
  // that image in black under its mask, over its blue
  assert.strictEqual(
    supportsCondition('not ((-webkit-mask-image:none) or (mask-image:none))'),
    false,
  );
  assert.strictEqual(supportsCondition('(mask-image: none)'), true);
  assert.strictEqual(
    supportsCondition('(mask-image: none) and (-webkit-mask-size: 1px)'),
    true,
  );
  // what the cascade takes it answers for, with the value, and a property
  // no browser has is none: each of these is Chrome's, and what real pages
  // ask (Tailwind 4's first, which keeps its variables' starting values
  // under it for engines without `@property`)
  for (const [condition, answer] of [
    [
      '(((-webkit-hyphens: none)) and (not (margin-trim: inline))) or ' +
        '((-moz-orient: inline) and (not (color:rgb(from red r g b))))',
      false,
    ],
    ['(display: grid)', true],
    ['not (display: grid)', false],
    ['(mask-image: none) and (display: grid)', true],
    ['(color:color-mix(in lab, red, red))', true],
    ['(background-image:linear-gradient(in lab, red, red))', true],
    ['not (color:light-dark(tan,tan))', false],
    ['not (backdrop-filter:blur(12px))', false],
    ['not (interpolate-size:allow-keywords)', false],
    ['not (aspect-ratio:9/16)', false],
    ['(width:round(1.5px,1px))', true],
    ['(-webkit-backdrop-filter:var(--tw))', true],
    ['(animation-timeline:scroll())', true],
    ['(font:-apple-system-body)', false],
    ['(display: rainbow)', false],
    ['not (display: rainbow)', true],
    ['(width: 12elephants)', false],
    ['(-webkit-touch-callout:none)', false],
    ['(-webkit-overflow-scrolling:touch)', false],
    ['(-moz-orient: inline)', false],
    ['(-moz-appearance: none)', false],
    ['(-webkit-appearance: none) and (not (-moz-appearance: none))', true],
    ['(-ms-ime-align:auto)', false],
    ['(unknown: green)', false],
    ['not (unknown: green)', true],
    // a property a browser has and nothing here draws is left open, under
    // `not` as without it
    ['(stroke-color: red)', null],
    ['not (stroke-color: red)', null],
    ['(display: grid) and (stroke-color: red)', null],
    ['(display: rainbow) and (stroke-color: red)', false],
  ] as const) {
    assert.strictEqual(supportsCondition(condition), answer, condition);
  }
  // a selector by whether it is one, `&` the scope and a relative one none
  assert.strictEqual(supportsCondition('selector(:focus-visible)'), true);
  assert.strictEqual(supportsCondition('selector(&)'), true);
  for (const [condition, answer] of [
    ['selector(:nth-child(2n 4))', false],
    ['selector(:nth-child(2n + 4 of .a))', true],
    ['selector(::search-text:not(:current))', true],
    ['selector(::search-text:hover)', false],
    ['selector(::slotted(*)::checkmark)', true],
    ['selector(::file-selector-button:is(:hover))', true],
    ['at-rule( @media )', true],
    ['at-rule(@swash)', true],
  ] as const) {
    assert.strictEqual(supportsCondition(condition), answer, condition);
  }
  assert.strictEqual(supportsCondition('not selector(> .a)'), true);
  // and by what a browser has of pseudo-elements, which a rule does not
  // take: the form controls' and scrolling's, a `::marker` of a
  // `::before`, what a `::details-content` holds, a vendor's only where a
  // browser has it, and a class prefix (CSS Conditional 4, 3.1)
  for (const [selector, answer] of [
    ['select::picker(select)', true],
    ['::picker-icon', true],
    ['select::picker', false],
    ['select::picker()', false],
    ['::scroll-button(inline-start):focus', true],
    ['::before::marker', true],
    ['::part(a)::spelling-error', true],
    ['::details-content::before', true],
    ['::details-content:lang(en)', true],
    ['::details-content:nth-of-type(2)', false],
    ['::details-content:has(a)', false],
    ['::details-content::part(a)', false],
    ['::-webkit-unknown-pseudo', false],
    ['::-webkit-scrollbar', true],
    ['.foo-*', true],
    ['.foo-*:has(.a)', true],
  ] as const) {
    assert.strictEqual(
      supportsCondition(`selector(${selector})`),
      answer,
      selector,
    );
  }
  // `font-synthesis` by its grammar: a test page keeps a red rule under
  // `not (font-synthesis: none)`
  assert.strictEqual(supportsCondition('not (font-synthesis: none)'), false);
  assert.strictEqual(
    supportsCondition('(font-synthesis: small-caps weight)'),
    true,
  );
  assert.strictEqual(
    supportsCondition('(font-synthesis: weight weight)'),
    false,
  );
  const sheet = parseStylesheet(
    '@supports not (mask-image: none) { .a { color: red } }' +
      '@supports (mask-image: none) { .b { color: red } }' +
      '@supports (display: grid) { .c { color: red } }' +
      '.d { @supports not (mask: none) { color: red } }',
  );
  assert.deepStrictEqual(
    sheet.rules.map((r) => r.selector),
    ['.b', '.c'],
  );
});

test('a @supports selector() reads the selectors a pseudo-class takes with none forgiven', () => {
  // CSS Conditional 4, 3.1: the lists of `:is()` and `:where()` forgive an
  // entry that is no selector in a rule, and not in `selector()`, which
  // asks whether each is one. Nothing in a list was read at all, so
  // `selector(:is(:foo, .a))` held and the red rule under it applied
  // (at-supports-selector-detecting-invalid-in-logical-combinations.html).
  // The answers are WPT's
  // CSS-supports-selector-detecting-invalid-in-logical-combinations.html
  // and a few more of the same kinds
  const none = [
    ':has(:foo)',
    ':has(.a, :foo)',
    ':has(:foo, .a)',
    ':not(:foo)',
    ':not(.a, :foo)',
    ':not(:foo, .a)',
    ':is(:foo)',
    ':is(.a, :foo)',
    ':is(:foo, .a)',
    ':is(:has(:foo, a), .b)',
    ':where(:foo)',
    ':where(.a, :foo)',
    ':where(:foo, .a)',
    ':where(:is(:foo, a), .b)',
    ':has(:where(:foo, a), .b)',
    // a list with nothing in it, or with an entry that is nothing
    ':is()',
    ':where()',
    ':has()',
    ':not()',
    ':is(.a,)',
    ':is(,.a)',
    // a `:has()` in a `:has()`, at any depth
    ':has(:has(.a))',
    ':has(:has(.a), b)',
    '.a, :has(:has(.b))',
    ':has(:is(:has(.a)))',
    ':has(:is(:has(.a), .b))',
    ':has(:is(.a, :has(.b)))',
    // only a `:has()`'s selectors are relative, and each has one combinator
    ':is(> .a)',
    ':not(> .a)',
    ':has(> > .a)',
    ':not(.a > )',
    // what follows an `of`, and what is one compound
    ':nth-child(2n of :foo)',
    ':nth-child(2n of .a, :is(:foo))',
    ':host(:foo)',
    ':host(:is(:foo))',
    ':host(.a .b)',
    '::slotted(:foo)',
    '::slotted(.a > .b)',
    // and a vendor's pseudo-class no browser has, which is no selector in a
    // list or out of one (WPT's invalid-pseudos)
    ':is(:-webkit-foo)',
    ':-khtml-drag',
  ];
  const selectors = [
    ':is(.a)',
    ':where(.a)',
    ':has(.a)',
    ':not(.a)',
    ':is(.a, .b > c)',
    ':has(> .a, + .b, ~ c d)',
    ':not(.a .b, :is(c, d:hover))',
    ':is(:not(:has(.a)))',
    ':has(:not(.a))',
    'a:is(.b):where(.c):not(.d):has(.e)',
    ':nth-child(2n of .a, :is(b))',
    ':nth-child(2n)',
    ':host(:is(.a))',
    '::slotted(.a:is(b))',
    // a vendor's own that a browser has, in a list as out of one
    ':is(:-webkit-autofill)',
  ];
  for (const selector of none) {
    assert.strictEqual(
      supportsCondition(`selector(${selector})`),
      false,
      selector,
    );
  }
  for (const selector of selectors) {
    assert.strictEqual(
      supportsCondition(`selector(${selector})`),
      true,
      selector,
    );
  }
  // and a rule's own lists forgive as they did
  const sheet = parseStylesheet(
    '@supports selector(:is(:foo, .a)) { .a { color: red } }' +
      '@supports not selector(:where(:foo, .a)) { .b { color: green } }' +
      ':is(:foo, .c) { color: green }',
  );
  assert.deepStrictEqual(
    sheet.rules.map((r) => r.selector),
    ['.b', ':is(:foo, .c)'],
  );
});

test('a @supports condition that is none holds nowhere, and neither does a test nothing knows', () => {
  // CSS Conditional 3, 6: the block was entered wherever the condition was
  // not one it could answer, so `and` beside `or`, a bare declaration and
  // an unknown function applied what they guard. Each is Chrome's answer.
  const entered = (condition: string) =>
    parseStylesheet(
      `@supports ${condition} {#t{z-index:7}}\n#u{z-index:3}`,
    ).rules.some((rule) => rule.selector === '#t');
  for (const condition of [
    '(margin:0)',
    '((margin:0))',
    '( (margin: 0) )',
    'not (not (margin:0))',
    '(margin:0) and (color:red)',
    '(margin:0)and (color:red)',
    '(margin:0) AND (color:red)',
    '(margin:0) and (color:red) and (width:1px)',
    '((margin:0) and (color:red)) or (width:1px)',
    '(color:red) and (not (color:nope))',
    '(--x:)',
    '(--x: )',
    '(--x:y)',
    '(--x: a !important)',
    '(--x: {a:b})',
    '(margin:0 !important)',
    '(margin:0!important)',
    '(margin:0 ! important)',
    'not unknown()',
    '(not unknown(a))',
    'unknown() or (margin:0)',
    'not (a)',
    'not ()',
    'selector(a)',
    'selector(a > b)',
    '(selector(a))',
    'selector(a) and (margin:0)',
    'at-rule(@media)',
    'font-format(woff2)',
    'font-tech(variations)',
    '(MARGIN:0)',
    '(margin/**/:/**/0)',
    '/**/(margin:0)/**/',
    '(color:var(--x))',
    '(color:var(--x) nope)',
    '(width:calc(1px + 2px))',
    '(color: rgb(0 0 0 / .5))',
    '(content: ")")',
    '(content: "a\\"b)")',
    '(background: url(a;b))',
    '(m\\61rgin:0)',
    '(color: var(--a) <!--)',
    '(--a: b <!--)',
    '(--0: a)',
  ]) {
    assert.strictEqual(entered(condition), true, condition);
  }
  for (const condition of [
    'not (margin:0)',
    'not ((margin:0))',
    'not not (margin:0)',
    'not(margin:0)',
    '(not(margin:0))',
    '(margin:0) and(color:red)',
    '(margin:0) and (color:red) or (width:1px)',
    '(margin:0) or (color:red) and (width:1px)',
    '((margin: 0) and (color:red) or (width:1px))',
    'not (color:nope) and (color:red)',
    '(color:red) and not (color:nope)',
    '(margin:0) (color:red)',
    '(margin:0) xor (color:red)',
    '(margin:0) or',
    'or (margin:0)',
    'margin:0',
    'color:red',
    '(margin:)',
    '(margin: )',
    '(--x: a !nope)',
    '(--x: a;b)',
    '(margin:0 !important !important)',
    '(margin:0 !nope)',
    '(margin:0;)',
    '(margin:0;color:red)',
    '(margin:0))',
    '((margin:0)',
    '[margin:0]',
    '((margin:0) and [color:red])',
    '(margin:0]',
    'unknown()',
    'unknown(a b)',
    '(unknown(a b))',
    '(a)',
    '(a b c)',
    '()',
    '("a")',
    '(1px)',
    '(@page)',
    'selector(> b)',
    'selector()',
    'not selector(a)',
    'selector(:nope)',
    'at-rule(media)',
    'font-format("woff2")',
    'font-format(woff2, woff)',
    'font-format(nope)',
    'font-tech(nope)',
    '(color:var(x))',
    '(margin: 0 and color: red)',
    '(width:calc(1px+2px))',
    '(--: a)',
    '(color: <!--)',
  ]) {
    assert.strictEqual(entered(condition), false, condition);
  }
});

test('a @supports test of subgrid is answered', () => {
  // Primer keeps `grid-template-rows: auto` under `not` for an engine
  // without subgrids; entered, it undid the subgrid of every pricing card
  for (const axis of ['rows', 'columns']) {
    assert.strictEqual(
      supportsCondition(`(grid-template-${axis}: subgrid)`),
      true,
    );
    assert.strictEqual(
      supportsCondition(`not (grid-template-${axis}:subgrid [a] [b])`),
      false,
    );
  }
  // and one the grammar refuses is not, as in Chrome: `masonry` is grid
  // lanes' old name, which no track list takes
  assert.strictEqual(supportsCondition('(grid-template-rows: masonry)'), false);
});

test("an :nth-child()'s of needs no space after it", async () => {
  // WPT nth-child-of-no-space-after-of: a delimiter ends it, and so does a
  // comment, as in Chrome
  const { node } = await render(
    '<style>' +
      'p:nth-child(2 of/* c */p) { color: #00ff00 }' +
      '.a:nth-child(2 of.a) { color: #00ff01 }' +
      '[b]:nth-last-child(1 of[b]) { color: #00ff02 }' +
      'i:nth-child(2 of:is(i)) { color: #00ff03 }' +
      'b:nth-child(2 of#b1,#b2) { color: #00ff04 }' +
      's:nth-child(2 of*) { color: #00ff05 }' +
      'u:nth-child(2of.u) { color: #ff0000 }' +
      'ul { & li:nth-child(2 of.l) { color: #00ff06 } }' +
      'q:nth-child(1 of.q) { color: #00ff07 } .q.q { color: #ff0000 }' +
      '</style>' +
      '<div><p></p><p id="p"></p></div>' +
      '<div><em class="a"></em><em></em><em id="a" class="a"></em></div>' +
      '<div><em b></em><em id="lb" b></em><em></em></div>' +
      '<div><i></i><em></em><i id="i"></i></div>' +
      '<div><b id="b1"></b><em></em><b id="b2"></b></div>' +
      '<div><s></s><s id="s"></s></div>' +
      '<div><u class="u"></u><u id="u" class="u"></u></div>' +
      '<ul><li class="l"></li><li></li><li id="l" class="l"></li></ul>' +
      '<div><q id="q" class="q"></q></div>',
  );
  const el = view(node);
  const color = (id: string) =>
    el.computedStyle(findById(el.document, id)!)!.color;
  assert.deepStrictEqual(
    ['p', 'a', 'lb', 'i', 'b2', 's', 'l'].map(color),
    [0, 1, 2, 3, 4, 5, 6].map((n) => `rgb(0, 255, ${n})`),
  );
  assert.notStrictEqual(color('u'), 'rgb(255, 0, 0)');
  // and its specificity is the class's with the pseudo-class's
  assert.strictEqual(color('q'), 'rgb(0, 255, 7)');
});

test('an element with no element for a parent has a place among its siblings', async () => {
  // Selectors 4, 13.3; WPT child-indexed-no-parent: `n` asked for one, and
  // `1` did not
  const tests = ['child', 'last-child', 'of-type', 'last-of-type'].flatMap(
    (kind) =>
      ['n', '1', 'n-2', 'odd', '1n+0'].map((arg) => `nth-${kind}(${arg})`),
  );
  const { node } = await render(
    '<!doctype html><html><head><style>' +
      tests
        .map((t, i) => `:root:${t} { --r${i}: yes } b:${t} { --b${i}: yes }`)
        .join('') +
      ':root:nth-child(2) { --r0: no }' +
      '</style></head><body><div><template shadowrootmode="open">' +
      `<style>${tests.map((t, i) => `b:${t} { --s${i}: yes }`).join('')}</style>` +
      '<b id="s"></b></template></div></body></html>',
  );
  const el = view(node);
  const root = el.document.children.find((c) => c.type === 'tag') as Element;
  const body = root.children.at(-1) as Element;
  const host = body.children[0] as Element;
  const top = shadowRootOf(host)!.children.at(-1) as Element;
  tests.forEach((t, i) => {
    assert.strictEqual(el.customProperty(root, `--r${i}`), 'yes', `:root:${t}`);
    // after its tree's <style>
    if (/\(1?n/.test(t)) {
      assert.strictEqual(el.customProperty(top, `--s${i}`), 'yes', `b:${t}`);
    }
  });
});

test('the names that would style an element are the ones some rule would match it with', async () => {
  const { node } = await render(
    '<style>' +
      '.card { color: red } .card.wide { width: 10px }' +
      '.nav .link { color: blue } .menu > .item { color: green }' +
      'li.only-li { color: red } p.on-p { color: red }' +
      '.hover\\:bold:hover { font-weight: bold }' +
      '@media (max-width: 10px) { .tiny { color: red } }' +
      '.box:not(.skipped) { color: red }' +
      '#main { color: red } div#side { color: red } #other p { color: red }' +
      '</style>' +
      '<div class="nav"><p id="t" class="card">text</p></div>',
  );
  const el = view(node);
  const p = findById(el.document, 't')!;
  // a class its own rule asks for alone; one that needs another it has; one
  // whose ancestor it has; one asked only of another tag, or under another
  // parent, or in media that do not hold, is not
  assert.deepStrictEqual(el.namesThatStyle(p, 'class'), [
    'box',
    'hover:bold',
    'link',
    'on-p',
    'wide',
  ]);
  // what it has is not offered again, and nothing about it changed
  assert.strictEqual(p.attribs.class, 'card');
  // an id is in place of its own: one a rule asks of a `<p>`, not a `<div>`
  assert.deepStrictEqual(el.namesThatStyle(p, 'id'), ['main']);
  // the element styles as it did
  assert.strictEqual(el.computedStyle(p)?.color, 'rgb(255, 0, 0)');
});

test('the rules that match an element are listed in the order they win, with their declarations as written', async () => {
  const { node } = await render(
    '<style>' +
      'p { color: blue; margin: 0 }' +
      '#t { color: green }' +
      '.a { color: red !important }' +
      '.b { padding: 2px } .a { padding: 3px }' +
      '@media (min-width: 100px) { .a { font-weight: bold } }' +
      '@media (max-width: 10px) { .a { font-style: italic } }' +
      '.nope { color: black }' +
      '</style>' +
      '<p id="t" class="a b" style="border: 1px solid" align="center">x</p>',
  );
  const el = view(node);
  const p = findById(el.document, 't')!;
  const rules = el.matchedRules(p);
  const shown = rules.map((r) => r.selector ?? r.origin);
  // its own style first; then the author's, the most specific first and, of
  // two alike, the later; the hints; the user agent's last. A rule that
  // does not match, or whose media do not hold, is not there.
  assert.deepStrictEqual(shown.slice(0, 6), [
    'inline',
    '#t',
    '.a',
    '.a',
    '.b',
    '.a',
  ]);
  // of the three `.a`, the one in media came last in the sheet, so first
  assert.strictEqual(rules[2].media, '(min-width: 100px)');
  assert.ok(!shown.includes('.nope'));
  assert.ok(shown.indexOf('p') > shown.indexOf('.b'));
  assert.ok(shown.indexOf('presentation') > shown.indexOf('p'));
  assert.strictEqual(rules[rules.length - 1].origin, 'user-agent');
  assert.deepStrictEqual(rules[0].declarations, [
    { property: 'border', value: '1px solid', important: false },
  ]);
  const media = rules.find((r) => r.media !== null)!;
  assert.strictEqual(media.media, '(min-width: 100px)');
  assert.deepStrictEqual(media.declarations, [
    { property: 'font-weight', value: 'bold', important: false },
  ]);
  const important = rules.find((r) => r.declarations.some((d) => d.important))!;
  assert.strictEqual(important.selector, '.a');
  assert.deepStrictEqual(important.specificity, [0, 1, 0]);
  assert.deepStrictEqual(rules[1].specificity, [1, 0, 0]);
});

test('a rule says where in its sheet it was written, comments and all', () => {
  const text = [
    '/* a { first } */',
    '.a { color: red }',
    '',
    '/* between, with a { brace } */',
    '.b,',
    '  .c /* in a list */ ,',
    '  .d:is(.e, .f) { color: red }',
    '@media (min-width: 1px) {',
    '  /* in a block */',
    '  .g { color: red }',
    '  @supports (display: grid) {',
    '    .h { color: red }',
    '  }',
    '}',
    '@layer one { .i { color: red } }',
    '@container (min-width: 1px) { .j { color: red } }',
    '.k {',
    '  color: red; /* before what is nested */',
    '  .l & { color: red }',
    '  &:hover,',
    '  &:focus { color: red }',
    '  @media (min-width: 1px) { color: blue }',
    '}',
    '.m { color: red } /* unterminated',
  ].join('\n');
  const sheet = parseStylesheet(text);
  const at = (needle: string, from = 0): number => {
    const found = text.indexOf(needle, from);
    assert.ok(found >= 0, needle);
    return found;
  };
  // the first of a selector's rules: `.k` has a second, for its `@media`
  const seen = new Map(
    [...sheet.rules].reverse().map((r) => [r.selector, r.at]),
  );
  for (const selector of ['.a', '.b', '.c', '.g', '.h', '.i', '.j', '.k']) {
    assert.strictEqual(seen.get(selector), at(`${selector}`, 18), selector);
  }
  assert.strictEqual(seen.get('.d:is(.e, .f)'), at('.d:is'));
  assert.strictEqual(seen.get('.l :is(.k)'), at('.l &'));
  // a list of nested selectors, and declarations under a nested `@media`,
  // are where their block is
  assert.strictEqual(seen.get('.k:hover'), at('&:hover'));
  assert.strictEqual(seen.get('.k:focus'), at('&:hover'));
  assert.strictEqual(
    sheet.rules.filter((r) => r.selector === '.k').pop()!.at,
    at('@media (min-width: 1px) { color'),
  );
  // the last one is after a comment the end of the sheet closes
  assert.strictEqual(seen.get('.m'), at('.m'));
});

test('a matched rule points at where it came from, an import among them', async () => {
  const main = 'body { margin: 0 }\n\n#t {\n  color: red;\n}\n';
  const imported = '@import "deep.css";\n/* a comment\n*/\n.a { color: red }\n';
  const deep = '.b { color: red }';
  const sheets: Record<string, string> = {
    'http://x/main.css': main,
    'http://x/imported.css': imported,
    'http://x/deep.css': deep,
  };
  const { node } = await render(
    '<link rel="stylesheet" href="main.css">' +
      '<style>\n  @import "imported.css";\n  .c { color: red }\n</style>' +
      '<p id="t" class="a b c">x</p>',
    400,
    {
      baseUrl: 'http://x/page.html',
      onResource: (r: { url: string; kind: string }) =>
        r.kind === 'stylesheet' && sheets[r.url]
          ? { kind: 'stylesheet' as const, text: sheets[r.url] }
          : null,
    },
  );
  const el = view(node);
  const p = findById(el.document, 't')!;
  const by = (selector: string) =>
    el.matchedRules(p).find((r) => r.selector === selector)!.source!;

  const t = by('#t');
  assert.strictEqual(t.sheet.url, 'http://x/main.css');
  assert.strictEqual(t.sheet.text, main);
  assert.strictEqual(t.offset, main.indexOf('#t'));
  assert.deepStrictEqual([t.line, t.column], [3, 1]);

  const a = by('.a');
  assert.strictEqual(a.sheet.url, 'http://x/imported.css');
  assert.strictEqual(a.sheet.element, null);
  assert.deepStrictEqual([a.line, a.column], [4, 1]);

  const b = by('.b');
  assert.strictEqual(b.sheet.url, 'http://x/deep.css');

  const c = by('.c');
  assert.strictEqual(c.sheet.url, null);
  assert.strictEqual(c.sheet.element?.name, 'style');
  assert.deepStrictEqual([c.line, c.column], [3, 3]);

  // what the document lists is what a rule names, imports before their
  // importers; the user agent's has no place, and neither has a hint
  const listed = el.styleSheets();
  assert.deepStrictEqual(
    listed.map((s) => s.url),
    ['http://x/main.css', 'http://x/deep.css', 'http://x/imported.css', null],
  );
  for (const sheet of [t.sheet, a.sheet, b.sheet, c.sheet]) {
    assert.ok(listed.includes(sheet));
  }
  const ua = el.matchedRules(p).filter((r) => r.origin === 'user-agent');
  assert.ok(ua.length > 0);
  assert.ok(ua.every((r) => r.source === null));
});

test('anchor() is no value of a property registered with a syntax, which is as though unset, and anchor-size() is its fallback', async () => {
  // WPT css-anchor-position/registered-custom-property-anchor: an anchor()
  // is only an inset's (CSS Anchor Positioning 1, 3.2)
  const { node } = await render(
    '<style>' +
      '@property --l { syntax: "<length>"; inherits: false; initial-value: 3px }' +
      '@property --any { syntax: "*"; inherits: false }' +
      '#a { --l: anchor(--foo bottom, 5px); --any: anchor(--foo bottom, 5px);' +
      ' width: var(--l) }' +
      '#s { --l: anchor-size(--foo block, 7px); width: var(--l) }' +
      '</style><div id="a">x</div><div id="s">x</div>',
  );
  const el = view(node);
  assert.strictEqual(boxOf(el, 'a').width, 3);
  assert.strictEqual(
    (
      boxOf(el, 'a') as unknown as {
        style: { custom: { get(n: string): string } | null };
      }
    ).style.custom?.get('--any'),
    'anchor(--foo bottom, 5px)',
  );
  assert.strictEqual(boxOf(el, 's').width, 7);
});

test("an author's revert rolls a property back to what the user agent's rules give it, in a @position-try rule as in a style sheet", async () => {
  // CSS Cascade 5, 7.3.3: the author origin rolls back to the user's, which
  // is the user agent's here; WPT css-anchor-position/position-try-cascade
  const { node } = await render(
    '<style>body{margin:0;font-size:16px} p{margin:0} #p{margin-top:revert}' +
      ' #r{all:revert}' +
      ' .cb{position:relative;width:100px;height:100px}' +
      ' #a{position:absolute;top:20px;left:20px;width:200px;height:200px;' +
      'position-try-fallbacks:--f}' +
      ' @position-try --f{left:revert;width:30px;height:30px}</style>' +
      '<p id="p">a</p><p id="q">b</p><p id="r">c</p>' +
      '<div class="cb" id="cb"><div id="a"></div></div>',
  );
  const el = view(node);
  const margin = (id: string) =>
    el.computedStyle(findById(el.document, id)!)!['margin-top'];
  assert.deepStrictEqual(
    [margin('p'), margin('q'), margin('r')],
    ['16px', '0px', '16px'],
  );
  // the option's `left` goes back to the user agent's `auto`, the static
  // position, where the author's `20px` was kept
  const a = boxOf(el, 'a');
  const cb = boxOf(el, 'cb');
  assert.deepStrictEqual([a.x - cb.x, a.width], [0, 30]);
});

test('a @position-try option sets its text at the size its font-size computes to', async () => {
  // the option's style is cascaded apart from the element's, and kept the
  // parent's text size, so a 20px/1 line under a 16px body came out at the
  // body's size; WPT css-anchor-position/position-anchor-001
  const { node } = await render(
    '<style>body{margin:0;font-size:16px}' +
      ' #an{anchor-name:--a;width:100px;height:100px;margin-left:100px}' +
      ' #t{position:fixed;position-anchor:--a;left:999999px;' +
      'position-try-fallbacks:--f;font-size:20px;line-height:1}' +
      ' @position-try --f{top:anchor(bottom,0px);left:anchor(left,0px)}</style>' +
      '<div id="an"></div><div id="t">a<br>b<br>c</div>',
  );
  const el = view(node);
  const t = boxOf(el, 't');
  // placed by the option, and three lines of 20px
  assert.deepStrictEqual([t.x, t.y, t.height], [100, 100, 60]);
  const tried = placedStyleOf(t as unknown as Box)!;
  assert.ok(tried, 'placed by the option');
  assert.strictEqual(tried.textSize, tried.fontSize);
});

test("an author's revert-layer rolls a property back to what the layers under its own make of it", async () => {
  // CSS Cascade 5, 7.3.6. It was no value of any property, so the property
  // kept what the same layer had declared before it. Each row's answer is
  // Chrome's `getComputedStyle`: the sheet, the element's `style`, the
  // property, and the element, a `::before` where it says so.
  const cases: [string, string, string, string, string][] = [
    // and one a `var()` falls back to, beside a registered property, which
    // has every element's custom properties computed a second time
    [
      '@property --n{syntax:"<color>";inherits:false;initial-value:tan} @layer{#t{--x:green}} @layer{#t{--x:var(--none,revert-layer)}} #t{color:var(--x)}',
      '',
      'color',
      'div',
      'rgb(0, 128, 0)',
    ],
    [
      '@layer{#t{color:green}} @layer{#t{color:red;color:revert-layer}}',
      '',
      'color',
      'div',
      'rgb(0, 128, 0)',
    ],
    [
      '@layer{#t{color:green}} #t{color:red;color:revert-layer}',
      '',
      'color',
      'div',
      'rgb(0, 128, 0)',
    ],
    [
      '@layer{#t{color:green}} @layer{#t{color:red;color:revert-layer}} @layer{#t{color:red;color:revert-layer}} @layer{#t{color:red;color:revert-layer}}',
      '',
      'color',
      'div',
      'rgb(0, 128, 0)',
    ],
    [
      '@layer{#t{color:green}} @layer{#t{color:red;color:red!important;color:revert-layer!important}} @layer{#t{color:red;color:red!important}}',
      '',
      'color',
      'div',
      'rgb(0, 128, 0)',
    ],
    [
      '@layer{#t{color:green!important}} @layer{#t{color:revert-layer!important}}',
      '',
      'color',
      'div',
      'rgb(0, 128, 0)',
    ],
    [
      '#t{color:green}',
      'color:red;color:revert-layer',
      'color',
      'div',
      'rgb(0, 128, 0)',
    ],
    [
      '#t{color:green!important}',
      'color:red!important;color:revert-layer!important',
      'color',
      'div',
      'rgb(0, 128, 0)',
    ],
    [
      '#t{color:green}',
      'color:revert-layer!important',
      'color',
      'div',
      'rgb(0, 128, 0)',
    ],
    ['#t{display:inline;display:revert-layer}', '', 'display', 'div', 'block'],
    [
      '#t{margin-top:40px;margin-top:revert-layer}',
      '',
      'margin-top',
      'p',
      '16px',
    ],
    [
      '#t{margin:40px;margin-block:revert-layer}',
      '',
      'margin-top',
      'p',
      '16px',
    ],
    [
      '@layer{#t{padding:7px}} #t{padding-inline:revert-layer 3px}',
      '',
      'padding-left',
      'div',
      '7px',
    ],
    [
      '@layer{#t{padding:7px}} #t{padding:1px;padding-inline:revert-layer}',
      '',
      'padding-left',
      'div',
      '7px',
    ],
    [
      '@layer a{#t{width:30px} @layer b{#t{width:20px}}} @layer a{#t{width:9px;width:revert-layer}}',
      '',
      'width',
      'div',
      '20px',
    ],
    [
      '@layer a{@layer b{#t{width:20px}} #t{width:30px;width:revert-layer}}',
      '',
      'width',
      'div',
      '20px',
    ],
    [
      '@layer{#t{font-size:30px}} #t{font-size:10px;font-size:revert-layer;width:2em}',
      '',
      'width',
      'div',
      '60px',
    ],
    [
      '@layer{#t{--x:20px}} #t{--x:30px;--x:revert-layer;width:var(--x)}',
      '',
      'width',
      'div',
      '20px',
    ],
    [
      '@layer{#t{--x:20px}} @layer{#t{--x:revert-layer}} #t{--x:30px;--x:revert-layer;width:var(--x)}',
      '',
      'width',
      'div',
      '20px',
    ],
    [
      '#t{--x:30px;--x:revert-layer;width:var(--x,11px)}',
      '',
      'width',
      'div',
      '11px',
    ],
    [
      'body{--x:12px} #t{--x:30px;--x:revert-layer;width:var(--x,11px)}',
      '',
      'width',
      'div',
      '12px',
    ],
    ['#t{--x:30px;width:var(--x)}', '--x:revert-layer', 'width', 'div', '30px'],
    [
      '@property --x{syntax:"<length>";initial-value:5px;inherits:false} body{--x:40px} #t{--x:30px;--x:revert-layer;width:var(--x)}',
      '',
      'width',
      'div',
      '5px',
    ],
    [
      '@layer{#t{color:green}} #t{color:red;color:var(--none,revert-layer)}',
      '',
      'color',
      'div',
      'rgb(0, 128, 0)',
    ],
    [
      '@layer{#t{color:green;width:33px}} #t{color:red;width:44px;all:revert-layer}',
      '',
      'color',
      'div',
      'rgb(0, 128, 0)',
    ],
    [
      '@layer{#t{color:green;width:33px}} #t{color:red;width:44px;all:revert-layer}',
      '',
      'width',
      'div',
      '33px',
    ],
    [
      '@layer{#t{color:green;width:33px}} #t{color:red;all:revert-layer;width:44px}',
      '',
      'width',
      'div',
      '44px',
    ],
    [
      '@layer{#t{color:green}} @layer{#t{color:red;color:revert-layer}} #t{color:revert}',
      '',
      'color',
      'div',
      'rgb(0, 0, 0)',
    ],
    [
      '@layer{#t{color:green;color:revert}} @layer{#t{color:red;color:revert-layer}}',
      '',
      'color',
      'div',
      'rgb(0, 0, 0)',
    ],
    [
      '@layer{#t{color:inherit}} @layer{#t{color:red;color:revert-layer}} body{color:blue}',
      '',
      'color',
      'div',
      'rgb(0, 0, 255)',
    ],
    [
      '@layer{#t{background:green}} @layer{#t{background:red;background-color:revert-layer}}',
      '',
      'background-color',
      'div',
      'rgb(0, 128, 0)',
    ],
    [
      '#t{width:30px;animation:a 2s -1s paused linear} @keyframes a{from{width:50px}to{width:revert-layer}}',
      '',
      'width',
      'div',
      '40px',
    ],
    [
      '#t{width:30px;animation:a 2s -1s paused linear} @keyframes a{from{width:50px}to{width:revert-layer}}',
      'width:70px',
      'width',
      'div',
      '60px',
    ],
    [
      '@property --x{syntax:"<length>";initial-value:0px;inherits:false} #t{width:var(--x);--x:150px;animation:a 2s -1s paused linear} @keyframes a{from{--x:50px}to{--x:revert-layer}}',
      '',
      'width',
      'div',
      '100px',
    ],
    [
      '@layer{#t::before{content:"x";width:13px}} #t::before{display:block;width:40px;width:revert-layer}',
      '',
      'width',
      'div::before',
      '13px',
    ],
    [
      '@layer{#t{font:italic 20px/3 serif}} #t{font:10px/1 serif;font:revert-layer}',
      '',
      'font-style',
      'div',
      'italic',
    ],
    [
      '@layer{#t{font:italic 20px/3 serif}} #t{font:10px/1 serif;font:revert-layer}',
      '',
      'font-size',
      'div',
      '20px',
    ],
    [
      '@layer{#t{border-left:4px solid green}} #t{border:1px solid red;border-left:revert-layer}',
      '',
      'border-left-width',
      'div',
      '4px',
    ],
    [
      '@layer{#t{direction:rtl;writing-mode:vertical-rl;margin-block-start:9px}} #t{writing-mode:horizontal-tb;margin-block-start:1px;writing-mode:revert-layer;margin-block-start:revert-layer}',
      '',
      'margin-right',
      'div',
      '9px',
    ],
    [
      '@layer{html{font-size:30px}} html{font-size:10px;margin:1px;font-size:revert-layer;margin:revert-layer} #t{width:2rem}',
      '',
      'width',
      'div',
      '60px',
    ],
    [
      'html{font-size:10px;margin-top:revert-layer;line-height:revert} #t{width:2rem}',
      '',
      'width',
      'div',
      '20px',
    ],
    [
      '@layer{#t{width:calc(10px + 2em)}} #t{font-size:20px;width:revert-layer}',
      '',
      'width',
      'div',
      '50px',
    ],
    [
      '@layer{#t{width:2em}} #t{font-size:20px;width:revert-layer}',
      '',
      'width',
      'div',
      '40px',
    ],
    [
      '@layer{#t{font-size:30px}} @layer{#t{font-size:20px;font-size:revert-layer}} @layer{#t{width:2em}} #t{font-size:10px;font-size:revert-layer;width:revert-layer}',
      '',
      'width',
      'div',
      '60px',
    ],
    [
      '#t{font-size:50px;margin-top:3px;margin-top:revert-layer}',
      '',
      'margin-top',
      'h1',
      '33.5px',
    ],
    [
      '#t{font-size:50px;margin-top:3px;margin-top:revert}',
      '',
      'margin-top',
      'h1',
      '33.5px',
    ],
    [
      '@layer{#t{color:var(--c)}} #t{--c:green;color:red;color:revert-layer}',
      '',
      'color',
      'div',
      'rgb(0, 128, 0)',
    ],
    [
      '@layer{#t{--c:red;color:var(--c)}} #t{--c:green;color:red;color:revert-layer}',
      '',
      'color',
      'div',
      'rgb(0, 128, 0)',
    ],
    [
      '@layer{#t{width:20px}} #t{zoom:2;width:50px;width:revert-layer}',
      '',
      'width',
      'div',
      '20px',
    ],
    [
      '@layer{#t{width:2lh}} #t{line-height:30px;width:50px;width:revert-layer}',
      '',
      'width',
      'div',
      '60px',
    ],
    [
      '@layer{#t{width:20px}} @layer{#t{width:30px;width:revert-layer!important}}',
      '',
      'width',
      'div',
      '20px',
    ],
    [
      '#t{margin-top:3px}',
      'margin-top:9px;margin-top:revert',
      'margin-top',
      'p',
      '16px',
    ],
  ];
  const got: string[] = [];
  for (const [css, style, prop, what] of cases) {
    const [tag, pseudo] = what.split('::');
    const { node } = await render(
      `<!doctype html><style>body{font-size:16px;color:#000}${css}</style><${tag} id=t style="${style}">x</${tag}>`,
    );
    const el = view(node);
    const own = el.computedStyle(
      findById(el.document, 't')!,
      pseudo === 'before' ? 'before' : undefined,
    )!;
    got.push(`${css} ${style} -> ${own[prop]}`);
    await cleanup();
  }
  assert.deepStrictEqual(
    got,
    cases.map(([css, style, , , want]) => `${css} ${style} -> ${want}`),
  );
});

test('a revert-rule rolls a property back to what the rules before its own in cascade order make of it', async () => {
  // CSS Cascade 6, 7.4: as though its rule were not there. Cascade order
  // and not the sheet's, so a rule of more specificity reverts to one of
  // less written after it, an `!important` one to a normal one written
  // after it, and one in the `style` attribute to the sheets' rules. It was
  // no value of any property, and the property kept what the rule had
  // declared before it. Each answer is Chrome's.
  const cases: [string, string, string, string][] = [
    [
      '#t{color:green} #t{color:red;color:revert-rule}',
      '',
      'color',
      'rgb(0, 128, 0)',
    ],
    [
      '#t{color:red} #t#t#t{color:red;color:revert-rule} #t#t{color:green}',
      '',
      'color',
      'rgb(0, 128, 0)',
    ],
    [
      '#t{color:red} #t{color:green}',
      'color:red;color:revert-rule',
      'color',
      'rgb(0, 128, 0)',
    ],
    [
      '#t{z-index:1} #t{z-index:2} #t{z-index:-1;z-index:revert-rule} #t{z-index:-1;z-index:revert-rule}',
      '',
      'z-index',
      '2',
    ],
    [
      '#t{color:revert-rule!important} #t{color:green}',
      '',
      'color',
      'rgb(0, 128, 0)',
    ],
    [
      '@layer{#t{color:revert-rule!important}} #t{color:green}',
      '',
      'color',
      'rgb(0, 128, 0)',
    ],
    [
      '@layer{#t{color:green}} @layer{#t{color:red;color:revert-rule}}',
      '',
      'color',
      'rgb(0, 128, 0)',
    ],
    [
      '#t{color:green;width:33px} #t{color:red;width:44px;all:revert-rule}',
      '',
      'width',
      '33px',
    ],
    [
      '#t{--a:red;--b:20px} #t{--a:20px;--b:revert-rule} #t{--a:revert-rule;--b:revert-rule;width:var(--a);height:var(--b)}',
      '',
      'width',
      '20px',
    ],
    [
      '#t{--a:red;--b:20px} #t{--a:20px;--b:revert-rule} #t{--a:revert-rule;--b:revert-rule;width:var(--a);height:var(--b)}',
      '',
      'height',
      '20px',
    ],
    ['#t{--a:30px;--a:revert-rule;width:var(--a,11px)}', '', 'width', '11px'],
  ];
  const got: string[] = [];
  for (const [css, style, prop] of cases) {
    const { node } = await render(
      `<!doctype html><style>body{font-size:16px;color:#000}${css}</style><div id=t style="${style}">x</div>`,
    );
    const el = view(node);
    const own = el.computedStyle(
      findById(el.document, 't')!,
    )! as unknown as Record<string, unknown>;
    got.push(`${css} ${style} -> ${own[prop]}`);
    await cleanup();
  }
  assert.deepStrictEqual(
    got,
    cases.map(([css, style, , want]) => `${css} ${style} -> ${want}`),
  );
});

test('an @scope rule matches from its roots, stops at its limits and wins by proximity after specificity', async () => {
  // CSS Cascade 6, 2.5 and 6.2: `@scope` was an at-rule nobody knew, and
  // every rule in it was dropped
  const markup =
    '<div id="main"><div id="a" class="a"><div id="b" class="b">' +
    '<span id="s">x</span></div><div id="c" class="c"><span id="t">x</span>' +
    '</div></div></div>';
  const zOf = async (css: string, ids: string[], more = '') => {
    const { node } = await render(`<style>${css}</style>${markup}${more}`);
    const out = ids.map((id) => {
      const box = boxOf(view(node), id) as unknown as {
        style: { zIndex: number | 'auto' };
      };
      return String(box.style.zIndex);
    });
    cleanup();
    return out;
  };
  assert.deepStrictEqual(
    await zOf('@scope (.a) { span { z-index: 1 } }', ['s', 't', 'a']),
    ['1', '1', 'auto'],
    'what is under the root, and not the root',
  );
  assert.deepStrictEqual(
    await zOf('@scope (.a) to (.c) { span { z-index: 1 } }', ['s', 't']),
    ['1', 'auto'],
    'a limit and what it holds are out of the scope',
  );
  assert.deepStrictEqual(
    await zOf('@scope (.a) { :scope { z-index: 1 } > .b { z-index: 2 } }', [
      'a',
      'b',
      'c',
    ]),
    ['1', '2', 'auto'],
    '`:scope` is the root, and a relative selector is from it',
  );
  assert.deepStrictEqual(
    await zOf('@scope (.a) { z-index: 3 }', ['a', 'b']),
    ['3', 'auto'],
    'its own declarations are its root’s',
  );
  assert.deepStrictEqual(
    await zOf('@scope (.a) { @scope (.b) { span { z-index: 5 } } }', [
      's',
      't',
    ]),
    ['5', 'auto'],
    'a scope in a scope',
  );
  assert.deepStrictEqual(
    await zOf('.a { @scope (.b) { span { z-index: 6 } } }', ['s', 't']),
    ['6', 'auto'],
    'a scope nested in a style rule is under what the rule matches',
  );
  // the nearer root wins whatever the order, and specificity before it
  assert.deepStrictEqual(
    await zOf(
      '@scope (.a) { span { z-index: 1 } } @scope (.b) { span { z-index: 2 } }',
      ['s'],
    ),
    ['2'],
  );
  assert.deepStrictEqual(
    await zOf(
      '@scope (.b) { span { z-index: 2 } } @scope (.a) { span { z-index: 1 } }',
      ['s'],
    ),
    ['2'],
  );
  assert.deepStrictEqual(
    await zOf('@scope (#main) { .b { z-index: 1 } } :is(.b) { z-index: 2 }', [
      'b',
    ]),
    ['1'],
    'a scoped rule over an unscoped one of the same specificity',
  );
  assert.deepStrictEqual(
    await zOf('div.b { z-index: 2 } @scope (#main) { .b { z-index: 1 } }', [
      'b',
    ]),
    ['2'],
    'and specificity over proximity',
  );
  assert.deepStrictEqual(
    await zOf('@scope (#main) { & .b { z-index: 1 } } .b { z-index: 2 }', [
      'b',
    ]),
    ['1'],
    '`&` is `:where(:scope)`, and adds nothing',
  );
});

test('an implicit @scope is rooted at the parent of the sheet’s element', async () => {
  const { node } = await render(
    '<div id="one"><style>@scope { p { z-index: 1 } }</style><p id="in">x</p></div>' +
      '<p id="out">x</p>',
  );
  const z = (id: string) =>
    String(
      (boxOf(view(node), id) as unknown as { style: { zIndex: unknown } }).style
        .zIndex,
    );
  assert.strictEqual(z('in'), '1');
  assert.strictEqual(z('out'), 'auto');
});

test('a heading a headingoffset moves is drawn as its level is', async () => {
  // HTML 15.3.7 (WPT's headingoffset-and-headingreset)
  const { node } = await render(
    '<h3 id="h3">a</h3><h6 id="h6">a</h6><section headingoffset="2">' +
      '<h1 id="one">a</h1><h5 id="five">a</h5>' +
      '<div headingreset><h3 id="reset">a</h3></div></section>',
  );
  const look = (id: string) => {
    const { style } = boxOf(view(node), id) as unknown as {
      style: { fontSize: number; marginTop: number };
    };
    return [style.fontSize, style.marginTop];
  };
  assert.deepStrictEqual(look('one'), look('h3'));
  assert.deepStrictEqual(look('five'), look('h6'));
  assert.deepStrictEqual(look('reset'), look('h3'));
});

test(':heading matches the six headings, :heading() their level, which headingoffset moves and headingreset stops', async () => {
  // Selectors 5, 14.3, and HTML's heading level: css-select had neither, and
  // every rule that named one was dropped
  const css =
    ':heading{z-index:1} :heading(2){z-index:2} :heading(3, 9){z-index:39} ' +
    ':heading(4){z-index:44} ' +
    'p:has(+ div :heading(4)){z-index:4}';
  const source =
    `<style>${css}</style>` +
    '<h1 id="h1">a</h1><h2 id="h2">a</h2><h3 id="h3">a</h3>' +
    '<h7 id="h7">a</h7><hgroup id="hg">a</hgroup><p id="p">a</p>' +
    '<div id="o" headingoffset="1"><h1 id="i1">a</h1>' +
    '<div headingreset><h2 id="r2">a</h2></div>' +
    '<h6 id="i6" headingoffset="9">a</h6></div>';
  await renderX11(
    h(
      'box',
      { style: { width: 300 } },
      h(Html, { source, 'data-testname': 'doc' }),
    ),
    { backend: 'mock' },
  );
  const el = view(screen.getByTestName('doc') as DrawnNode);
  const z = (id: string) =>
    String(
      (boxOf(el, id) as unknown as { style: { zIndex: number | 'auto' } }).style
        .zIndex,
    );
  const ids = ['h1', 'h2', 'h3', 'h7', 'hg', 'p', 'i1', 'r2', 'i6'];
  assert.deepStrictEqual(
    ids.map(z),
    ['1', '2', '39', 'auto', 'auto', 'auto', '2', '2', '39'],
    'as first styled',
  );
  const o = boxOf(el, 'o').el as unknown as Element;
  o.attribs.headingoffset = '3';
  el.touchDocument([
    {
      type: 'attributes',
      target: o,
      attributeName: 'headingoffset',
      oldValue: '1',
    },
  ]);
  await act();
  assert.deepStrictEqual(
    ['i1', 'r2', 'i6', 'p'].map(z),
    ['44', '2', '39', '4'],
    'a refresh told of the offset, a :has() of it among them',
  );
});

test("an implicit @scope no element holds is the document's, and an imported sheet's is its importer's", async () => {
  // CSS Cascade 6, 2.5: the root of an implicit scope in a sheet the
  // document adopted is the document — no element, which :scope matches
  // nothing of and a combinator climbs to from the root element — and an
  // imported sheet's is the parent of the <style> that imported it. Both
  // found no root, and every rule in them matched nothing.
  const markup =
    '<!DOCTYPE html><div id="outer" class="b"><div id="inner" class="a">x</div>' +
    '<div class="limit"><div id="limited" class="a">y</div></div></div>';
  const zOf = async (stylesheet: string, ids: string[]) => {
    const { node } = await render(markup, 400, { stylesheet });
    const el = view(node);
    const out = ids.map((id) =>
      String(
        id === 'html'
          ? el.computedStyle(
              el.document.children.find(
                (n) => (n as Element).name === 'html',
              ) as Element,
            )!['z-index']
          : (boxOf(el, id) as unknown as { style: { zIndex: number | 'auto' } })
              .style.zIndex,
      ),
    );
    cleanup();
    return out;
  };
  assert.deepStrictEqual(await zOf('@scope { .a { z-index: 1 } }', ['inner']), [
    '1',
  ]);
  assert.deepStrictEqual(
    await zOf('@scope { :scope { z-index: 1 } }', ['outer', 'inner']),
    ['auto', 'auto'],
  );
  assert.deepStrictEqual(
    await zOf('@scope { > html { z-index: 1 } > body .a { z-index: 2 } }', [
      'html',
      'inner',
    ]),
    ['1', 'auto'],
  );
  assert.deepStrictEqual(
    await zOf('@scope to (.limit) { .a { z-index: 1 } }', ['inner', 'limited']),
    ['1', 'auto'],
  );
  // a nearer root wins by proximity, and any root over none
  assert.deepStrictEqual(
    await zOf(
      '@scope (#outer) { .a { z-index: 2 } } @scope { .a { z-index: 1 } } .a { z-index: 3 }',
      ['inner'],
    ),
    ['2'],
  );
  const { node } = await render(
    '<div id="scope"><style>@import "imported.css";</style>' +
      '<b id="in" class="x">in</b></div><b id="out" class="x">out</b>',
    400,
    {
      baseUrl: 'http://x/page.html',
      onResource: (r: { url: string; kind: string }) =>
        r.kind === 'stylesheet' && r.url === 'http://x/imported.css'
          ? {
              kind: 'stylesheet' as const,
              text: '@scope { .x { z-index: 1 } }',
            }
          : null,
    },
  );
  const z = (id: string) =>
    String(
      (
        boxOf(view(node), id) as unknown as {
          style: { zIndex: number | 'auto' };
        }
      ).style.zIndex,
    );
  assert.deepStrictEqual([z('in'), z('out')], ['1', 'auto']);
});

test("an implicit @scope moves with its sheet's element, though the sheets read as they did", async () => {
  // CSS Cascade 6, 2.5: an implicit scope's root is its <style>'s parent.
  // A <style> moved back to where it was left the sheets reading as they
  // did, so the cascade was kept, and the change reached no element the
  // rule styles: the parent it left kept the rule, and the one it came to
  // did not take it.
  const { appendChild, removeNode } = await import('../../src/html/dom.js');
  const { node } = await render(
    '<div id="left"><style id="sheet">@scope { :scope, b { z-index: 1 } }' +
      '</style><b id="lb">l</b></div><div id="right"><b id="rb">r</b></div>',
  );
  const el = view(node);
  const z = (id: string) =>
    String(
      (boxOf(el, id) as unknown as { style: { zIndex: number | 'auto' } }).style
        .zIndex,
    );
  const sheet = findById(el.document, 'sheet') as unknown as Element;
  const left = findById(el.document, 'left') as unknown as Element;
  const right = findById(el.document, 'right') as unknown as Element;
  const move = async (to: Element) => {
    const from = sheet.parent as Element;
    removeNode(sheet as never);
    appendChild(to as never, sheet as never);
    el.touchDocument([
      {
        type: 'childList',
        target: from,
        addedNodes: [],
        removedNodes: [sheet],
      },
      { type: 'childList', target: to, addedNodes: [sheet], removedNodes: [] },
    ]);
    await act();
  };
  assert.deepStrictEqual(['left', 'lb', 'right', 'rb'].map(z), [
    '1',
    '1',
    'auto',
    'auto',
  ]);
  await move(right);
  assert.deepStrictEqual(['left', 'lb', 'right', 'rb'].map(z), [
    'auto',
    'auto',
    '1',
    '1',
  ]);
  await move(left);
  assert.deepStrictEqual(['left', 'lb', 'right', 'rb'].map(z), [
    '1',
    '1',
    'auto',
    'auto',
  ]);
});

test('an element’s language is its lang on an HTML, SVG or MathML element, and its xml:lang only in the XML namespace', async () => {
  const { languageOf } = await import('../../src/html/css/cascade.js');
  const { HtmlSource } = await import('../../src/html/dom.js');
  const { DomUtils } = await import('htmlparser2');
  const { Element: Made } = await import('domhandler');
  const source = new HtmlSource();
  source.setDocument(true);
  source.setSource(
    '<html xml:lang="ko"><body lang="nl"><p id=a xml:lang="en">a</p>' +
      '<svg><g id=b xml:lang="en"></g></svg><p id=c>c</p></body></html>',
    true,
  );
  const find = (id: string): Element =>
    DomUtils.getElementById(id, source.document.children) as unknown as Element;
  // what the HTML parser reads as `xml:lang` on an HTML element is a name
  assert.strictEqual(languageOf(find('a')), 'nl');
  // and on an SVG element, an attribute in the XML namespace
  assert.strictEqual(languageOf(find('b')), 'en');
  assert.strictEqual(languageOf(find('c')), 'nl');
  // a `lang` on an element in no language of these says nothing
  const other = new Made('test', { lang: 'en-NZ' });
  other.namespace = 'div';
  DomUtils.appendChild(find('c') as never, other);
  assert.strictEqual(languageOf(other as unknown as Element), 'nl');
});

test('display: contents on a MathML element computes to none, as on what is replaced', async () => {
  // a MathML element's children are placed by its own layout, and have no
  // box around them to be handed to (MathML Core, 2.1.1; WPT's MathML
  // display-contents): it had kept `contents`, its children drawn in the
  // row around it
  const { node } = await render(
    '<!doctype html><math id=m style="display:contents"><mi>x</mi></math>' +
      '<math><mrow id=r style="display:contents"><mi>y</mi></mrow>' +
      '<mi id=i style="display:contents">z</mi></math>' +
      '<div id=d style="display:contents">w</div>',
  );
  const el = view(node);
  const display = (id: string) =>
    el.computedStyle(findById(el.document, id)!)!.display;
  assert.deepStrictEqual(['m', 'r', 'i', 'd'].map(display), [
    'none',
    'none',
    'none',
    'contents',
  ]);
});

test('named-feature() is true for what this does of the features CSS Conditional 5 names, in any case', async () => {
  // Chrome 158 answers true for the first two and false for gamut-mapping;
  // this follows an anchor's transforms, has single-axis scroll containers
  // and maps colours into the gamut
  const cases: [string, boolean][] = [
    ['named-feature(anchor-position-follows-transforms)', true],
    ['named-feature(ANCHOR-POSITION-FOLLOWS-TRANSFORMS)', true],
    ['named-feature( anchor-position-follows-transforms )', true],
    ['named-feature(single-axis-scroll-container)', true],
    ['named-feature(gamut-mapping)', true],
    ['named-feature(bogus)', false],
    ['not named-feature(bogus)', true],
    ['named-feature(a b)', false],
    ['named-feature()', false],
    ['named-feature(1)', false],
    ['named-feature("anchor-position-follows-transforms")', false],
    [
      '(color: red) and named-feature(anchor-position-follows-transforms)',
      true,
    ],
  ];
  for (const [condition, want] of cases) {
    assert.strictEqual(supportsCondition(condition), want, condition);
  }
  // and a sheet's `@supports` enters on it
  const { node } = await render(
    '<style>#a{color:#ff0000}' +
      '@supports named-feature(anchor-position-follows-transforms){#a{color:#008000}}' +
      '</style><p id="a">a</p>',
  );
  const el = view(node);
  assert.strictEqual(
    el.computedStyle(findById(el.document, 'a')!)?.color,
    'rgb(0, 128, 0)',
  );
});

/** A visited link, its `:visited` rules setting its colours and a width,
 *  beside an unvisited one: what `:visited` tests are written over. */
const VISITED_DOCUMENT =
  '<style>body{margin:0}a{display:block;width:60px;height:30px;' +
  'text-decoration:none}a:link{background:#ff0000;color:#ff0000}' +
  'a:visited{background:#00ff00;color:#00ff00;width:0}</style>' +
  '<a id=v href="">x</a><a id=u href="elsewhere">x</a>';

metric(
  'a visited link is drawn in its :visited colours, and only its colours',
  async () => {
    // the host says which links are visited, and with no answer none is
    const { result, node } = await render(VISITED_DOCUMENT, 400, {
      baseUrl: PAGE,
      visitedLinks: (url: string) => url === PAGE,
    });
    await act();
    const abs = (node as unknown as DrawnNode).abs;
    const [r, g] = await pixelAt(result.ctx, abs.x + 50, abs.y + 10);
    assert.ok(g > 200 && r < 50, `visited link drawn ${r},${g}`);
    // its width is the unvisited one's: a visited rule sets colours alone
    const [r2, g2] = await pixelAt(result.ctx, abs.x + 50, abs.y + 40);
    assert.ok(r2 > 200 && g2 < 50, `unvisited link drawn ${r2},${g2}`);
    const el = view(node);
    const visited = el.computedStyle(findById(el.document, 'v')!)!;
    assert.strictEqual(visited['background-color'], 'rgb(255, 0, 0)');
    assert.strictEqual(visited.color, 'rgb(255, 0, 0)');
  },
);

test("a visited link's ::selection is styled with :visited matching, and an unvisited one's is not", async () => {
  // as its text is painted (WPT's css-pseudo/selection-link-001)
  const { node } = await render(
    '<style>a:visited::selection{color:#00ff00}</style>' +
      '<a id=v href="">x</a><a id=u href="elsewhere">x</a>',
    400,
    { baseUrl: PAGE, visitedLinks: (url: string) => url === PAGE },
  );
  const tree = (view(node) as unknown as { _tree: BoxTree })._tree;
  const colours: Record<string, string | null | undefined> = {};
  const walk = (box: Box): void => {
    if (box.el?.attribs.id) {
      colours[box.el.attribs.id] = tree.selectionStyler?.(box)?.color;
    }
    for (const child of box.children) walk(child);
  };
  walk(tree.root);
  assert.deepStrictEqual(colours, { v: '#00ff00', u: undefined });
});

metric(
  "a page's script cannot tell a visited link from an unvisited one",
  async () => {
    // everything a script reads of the two links, which differ only in
    // whether the user has been where they go
    const page = await scriptedPage(
      VISITED_DOCUMENT.replace('<style>body{margin:0}', '<style>') +
        `<script>
        const read = (a) => {
          const s = getComputedStyle(a);
          return [s.color, s.backgroundColor, s.width, s.textDecorationColor,
            s.outlineColor, a.matches(':visited'), a.matches(':link'),
            a.matches(':any-link'), a.getBoundingClientRect().width,
            a.offsetWidth].join('|');
        };
        onload = () => console.log('reads', JSON.stringify({
          v: read(document.getElementById('v')),
          u: read(document.getElementById('u')),
          visited: document.querySelectorAll(':visited').length,
          link: document.querySelectorAll(':link').length,
        }));
      </script>`,
      5000,
      {},
      1,
      '<!doctype html>',
      {},
      { visitedLinks: (url: string) => url === PAGE },
    );
    const reads = JSON.parse(await page.until('reads'));
    assert.strictEqual(reads.v, reads.u, 'the two links read alike');
    assert.strictEqual(reads.visited, 0);
    assert.strictEqual(reads.link, 2);
    // and the visited one is drawn as visited all the same
    const [r, g] = await pixelAt(page.result.ctx, 30, 10);
    assert.ok(g > 200 && r < 50, `visited link drawn ${r},${g}`);
  },
);

test("a body's link, vlink and alink are the system colours of their names, and a change of one styles the page again", async () => {
  // WPT's body-link-attributes-system-colors
  const { node } = await render(
    '<!doctype html><html><head></head><body link="#010203" vlink="#040506">' +
      '<i id="l" style="color:LinkText"></i><i id="v" style="color:VisitedText"></i>' +
      '<i id="a" style="color:ActiveText"></i></body></html>',
  );
  const el = view(node);
  const colors = () =>
    ['l', 'v', 'a'].map(
      (id) => el.computedStyle(findById(el.document, id) as never)!.color,
    );
  const before = colors();
  assert.deepStrictEqual(before.slice(0, 2), ['rgb(1, 2, 3)', 'rgb(4, 5, 6)']);
  const body = (
    el.document.children.at(-1) as never as { children: never[] }
  ).children.at(-1) as unknown as { attribs: Record<string, string> };
  body.attribs.alink = 'chucknorris';
  el.touchDocument([
    { type: 'attributes', target: body, attributeName: 'alink' },
  ] as never);
  assert.deepStrictEqual(colors(), [
    'rgb(1, 2, 3)',
    'rgb(4, 5, 6)',
    'rgb(192, 0, 0)',
  ]);
});
