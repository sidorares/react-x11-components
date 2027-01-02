// <Html> — form controls: the widgets mounted beside the document, and the
// ones it draws.
import { focusableElement } from '../../src/html/focus.js';
import { isPickerOpen } from '../../src/html/dom.js';
import { afterEach, test } from 'node:test';
import assert from 'node:assert';
import {
  act,
  cleanup,
  expectPixel,
  fireEvent,
  pixelAt,
  renderX11,
  screen,
  userEvent,
  waitFor,
} from 'react-x11/test';
import { ThemeProvider } from 'react-x11';
import type { DrawnNode } from 'react-x11';
import {
  XK_BACKSPACE,
  XK_DOWN,
  XK_END,
  XK_ESCAPE,
  XK_HOME,
  XK_LEFT,
  XK_PAGE_DOWN,
  XK_PAGE_UP,
  XK_RIGHT,
  XK_TAB,
  XK_UP,
} from 'react-x11/keysyms';
import {
  appendChild,
  getElementsByTagName,
  prependChild,
  removeElement,
} from 'domutils';
import type { Element } from 'domhandler';
import { rgbaOf } from '../../src/html/css/color.js';
import { controlRectsOf } from '../../src/html/controls.js';
import type { BoxTree } from '../../src/html/layout/boxes.js';
import {
  ATTRIBUTE_SPACES,
  HtmlSource,
  elementsIn,
} from '../../src/html/dom.js';
import { Html, useHtmlHandle } from '../../src/index.js';
import type { HtmlViewNode } from '../../src/html/index.js';
import {
  controlValue,
  optionShown,
  selectedOptions,
} from '../../src/html/form.js';
import { isTransparent, parseColor } from '../../src/html/css/values.js';
import type { ComputedStyle } from '../../src/html/css/style.js';
import { widgetLineHeight } from '../../src/html/layout/inline.js';
import type { FontsLike } from '../../src/html/layout/inline.js';
import {
  FONTS,
  boxOf,
  bytesApart,
  edgesOf,
  fillsOf,
  findById,
  drawnText,
  h,
  linesOf,
  metric,
  pixelsIn,
  pointIn,
  rebuilt,
  render,
  render2x,
  scriptedPage,
  snapshot,
  treeOf,
  view,
} from './harness.js';
import type { LaidBox } from './harness.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import {
  CHROME_CONTROL_STATES,
  CONTROL_STATE_PSEUDOS,
  CONTROL_STATE_SOURCE,
} from './control-states.js';

afterEach(cleanup);

/** A node's props, as core keeps them. */
type Props = { props: Record<string, unknown> };

metric(
  "form controls take Chrome's margins and sit on the baseline",
  async () => {
    // Chrome's UA sheet: no margin round a field, a select or a text area,
    // its own round the checkables and a range, and each on its line's
    // baseline — a field by the text it shows, a checkbox by its border
    // box's bottom, a meter a fifth of an em under it. This had its own
    // margins and set every control `middle`.
    const { node } = await render(
      '<style>body{margin:0}p{margin:0;font-size:16px}</style>' +
        '<p id="p">a <input id="f" size="4"> b <input id="c" type="checkbox">' +
        '<input id="r" type="radio"><input id="g" type="range">' +
        '<meter id="m" value="0.5"></meter></p>',
    );
    const el = view(node);
    const margins = (id: string) => {
      const box = boxOf(el, id) as unknown as {
        marginTop: number;
        marginRight: number;
        marginBottom: number;
        marginLeft: number;
      };
      return [box.marginTop, box.marginRight, box.marginBottom, box.marginLeft];
    };
    assert.deepStrictEqual(margins('f'), [0, 0, 0, 0], 'none round a field');
    assert.deepStrictEqual(margins('c'), [3, 3, 3, 4], "a checkbox's");
    assert.deepStrictEqual(margins('r'), [3, 3, 0, 5], "a radio button's");
    assert.deepStrictEqual(margins('g'), [2, 2, 2, 2], "a range's");
    const [line] = linesOf(el, 'p');
    const baseline = line.y + line.baseline;
    const bottom = (id: string) => boxOf(el, id).y + boxOf(el, id).height;
    const field = boxOf(el, 'f');
    assert.ok(
      field.y < baseline && bottom('f') > baseline + 2,
      `the field's text on the baseline: ${field.y}..${bottom('f')} by ${baseline}`,
    );
    assert.ok(
      Math.abs(bottom('c') - baseline) < 0.5,
      'a checkbox on its bottom',
    );
    assert.ok(Math.abs(bottom('r') - baseline) < 0.5, 'a radio button too');
    assert.ok(
      Math.abs(bottom('m') - (baseline + 3.2)) < 0.5,
      `a meter a fifth of an em under it: ${bottom('m')} by ${baseline}`,
    );
  },
);

metric(
  'a text field the author gave a box is drawn by the document',
  async () => {
    // a browser drops a field's native look for the author's border and
    // background (CSS UI 4 7.1); the widget was mounted over the whole
    // box, with the theme's frame and fill over the author's
    const { result, node } = await render(
      '<style>body{margin:0}</style><input id="f" placeholder="q" ' +
        'style="margin:0;border:10px solid #00ff00;background:#0000ff;' +
        'padding:5px;width:100px;height:20px">',
    );
    const field = await screen.findByPlaceholder('q');
    const at = (node as unknown as { abs: { x: number; y: number } }).abs;
    const inner = (field as unknown as { abs: Record<string, number> }).abs;
    assert.deepStrictEqual(
      [inner.x - at.x, inner.y - at.y, inner.width, inner.height],
      [15, 15, 100, 20],
      'bare in the content box',
    );
    await waitFor(async () => {
      const [r, g, b] = await pixelAt(result.ctx, at.x + 5, at.y + 5);
      assert.ok(g > 200 && r < 60 && b < 60, `a green edge: ${r},${g},${b}`);
      const [r2, g2, b2] = await pixelAt(result.ctx, at.x + 100, at.y + 25);
      assert.ok(
        b2 > 200 && r2 < 60 && g2 < 60,
        `a blue field: ${r2},${g2},${b2}`,
      );
    });
  },
);

metric(
  'a field shorter between its paddings than its line shows the whole line, over the padding, and no further than its border',
  async () => {
    // the widget was the content box, 8px of it here, and cut the letters
    // to that (WPT's css-overflow/input-scrollable-region-001). Every
    // engine draws the line over the padding
    const { node } = await render(
      '<style>body{margin:0}input{display:block;margin:0;height:30px;' +
        'width:100px;box-sizing:border-box;border:1px solid;' +
        'font-size:16px}</style>' +
        '<input placeholder="cut" style="padding:10px">' +
        '<input placeholder="tight" style="padding:12px 0 2px">' +
        '<input placeholder="room" style="padding:2px">',
    );
    const at = (node as unknown as { abs: { y: number } }).abs;
    const place = async (hint: string) => {
      const field = await screen.findByPlaceholder(hint);
      const { y, height } = (
        field as unknown as { abs: { y: number; height: number } }
      ).abs;
      return [y - at.y, height];
    };
    const [y, height] = await place('cut');
    assert.ok(height >= 16 && height <= 28, `a line and no more: ${height}`);
    assert.strictEqual(y + height / 2, 15, 'centred where its content box is');
    // as far either way, so as far as the smaller padding
    assert.deepStrictEqual(await place('tight'), [30 + 11, 18]);
    assert.deepStrictEqual(await place('room'), [60 + 3, 24]);
    // and its letters are drawn over the padding: taller than the 8px
    // between them
    await cleanup();
    const { result } = await render(
      '<style>body{margin:0}input{display:block;margin:0;height:30px;' +
        'width:100px;box-sizing:border-box;border:1px solid #0000ff;' +
        'background:#ffffff;color:#000000;font-size:20px;padding:10px}' +
        '</style><input value="MMM">',
    );
    await act();
    await waitFor(async () => {
      const data = await pixelsIn(result.ctx, {
        x: 12,
        y: 2,
        width: 40,
        height: 26,
      });
      const rows = new Set<number>();
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 2] < 100) rows.add(Math.floor(i / 4 / 40));
      }
      assert.ok(rows.size > 10, `rows of ink: ${[...rows]}`);
    });
  },
);

/** What a text field's widget was handed, found by its placeholder. */
const fieldProps = (placeholder: string) =>
  (
    screen.getByPlaceholder(placeholder) as unknown as {
      props: { placeholder?: string; placeholderColor?: string };
    }
  ).props;

/** The darkest pixel inside a widget: the stem of a glyph it drew. */
async function darkestIn(
  ctx: unknown,
  node: DrawnNode,
): Promise<[number, number, number]> {
  const { x, y, width, height } = (
    node as unknown as { abs: Record<string, number> }
  ).abs;
  const data = await new Promise<Uint8ClampedArray>((ok, fail) =>
    (
      ctx as {
        getImageData(
          x: number,
          y: number,
          w: number,
          h: number,
          cb: (e: unknown, d: { data: Uint8ClampedArray }) => void,
        ): void;
      }
    ).getImageData(x, y, width, height, (e, d) => (e ? fail(e) : ok(d.data))),
  );
  let best: [number, number, number] = [255, 255, 255];
  for (let i = 0; i < data.length; i += 4) {
    const px: [number, number, number] = [data[i], data[i + 1], data[i + 2]];
    if (px[0] + px[1] + px[2] < best[0] + best[1] + best[2]) best = px;
  }
  return best;
}

/** A document under a palette whose muted ink says where it came from. */
async function renderMuted(source: string) {
  const result = await renderX11(
    h(
      ThemeProvider,
      { value: { textMuted: '#654321' }, colorScheme: 'light' } as Record<
        string,
        unknown
      >,
      h(
        'box',
        { style: { width: 400, flexDirection: 'column' } },
        h(Html, { source, partial: false, 'data-testname': 'doc' }),
      ),
    ),
    FONTS
      ? { width: 440, height: 400, fonts: FONTS }
      : { backend: 'mock' as const },
  );
  return { result, node: screen.getByTestName('doc') as DrawnNode };
}

metric(
  "a field's ::placeholder is what its widget draws the hint in",
  async () => {
    // asteriskmag.com's newsletter field, in a nested sheet: `input.email {
    // &::placeholder { color: var(--c-text-dark) } }`. No `::placeholder`
    // was styled, and the widget drew the hint in the palette's muted ink —
    // black under the bench's palette — where Chrome draws it in the
    // rule's grey.
    const { result } = await render(
      '<style>body{margin:0;--c-text-dark:#4c4c4c}' +
        'input.email{margin:0;border:0;border-bottom:1px solid #000000;' +
        'background:#ffffff;color:#000000;font-size:24px;width:300px;' +
        '&::placeholder{color:var(--c-text-dark)}}' +
        '.half{border:0;background:#ffffff;font-size:24px;width:300px}' +
        '.half::placeholder{color:#0000ff;opacity:.5}</style>' +
        '<input class="email" placeholder="Your email address">' +
        '<p><input class="half" placeholder="Half"></p>',
    );
    const email = await screen.findByPlaceholder('Your email address');
    assert.strictEqual(
      fieldProps('Your email address').placeholderColor,
      '#4c4c4c',
    );
    await waitFor(async () => {
      const ink = await darkestIn(result.ctx, email as DrawnNode);
      assert.ok(
        ink.every((c) => Math.abs(c - 0x4c) <= 2),
        `drawn in it: ${ink}`,
      );
    });
    // its opacity fades the hint, and the field's text it leaves alone
    assert.strictEqual(
      fieldProps('Half').placeholderColor,
      'rgba(0, 0, 255, 0.5)',
    );
    const half = screen.getByPlaceholder('Half') as DrawnNode;
    await waitFor(async () => {
      const ink = await darkestIn(result.ctx, half);
      assert.ok(
        Math.abs(ink[0] - 128) <= 2 &&
          Math.abs(ink[1] - 128) <= 2 &&
          ink[2] === 255,
        `half blue over white: ${ink}`,
      );
    });
  },
);

test('a block-level list box is as wide as its own size, at any display', async () => {
  // A <select> that shows rows is as wide as its options, block-level or
  // not, as Chromium sizes it; at display: block or grid-lanes it filled
  // its line (WPT's grid-lanes-contain-intrinsic-size-009)
  const widths: number[] = [];
  for (const display of ['inline-block', 'block', 'grid-lanes']) {
    const { node } = await render(
      '<style>body{margin:0}</style><select id="s" multiple style="' +
        `display:${display};contain:size;contain-intrinsic-size:55px 66px;` +
        'padding:0"></select>',
      400,
    );
    widths.push(boxOf(view(node), 's').width);
  }
  assert.strictEqual(widths[0], 57);
  assert.deepStrictEqual(widths, [57, 57, 57]);
  // and a customizable one fills its line, as a box of its display does
  // (WPT's customizable-select-listbox-appearance-grid)
  const { node } = await render(
    '<style>body{margin:0}</style><select id="s" size="4" style="' +
      'appearance:base-select;display:grid;margin:0">' +
      '<option>a</option></select>',
    400,
  );
  assert.strictEqual(boxOf(view(node), 's').width, 400);
});

test("a list box's checked option takes the page's own colour while the list box has no focus", async () => {
  // WPT's option-checked-styling: the user agent's grey won over it, which
  // it does with its focused colours alone
  const { node } = await render(
    '<style>option{background-color:red}option:checked{background:lime}</style>' +
      '<select size="3" multiple><option id="a" selected>a</option>' +
      '<option id="b">b</option></select>',
  );
  const colour = (id: string) =>
    rgbaOf(
      (boxOf(view(node), id) as unknown as { style: ComputedStyle }).style
        .backgroundColor!,
    );
  assert.deepStrictEqual(colour('a'), rgbaOf('lime'));
  assert.deepStrictEqual(colour('b'), rgbaOf('red'));
});

test('an empty editing host is a line tall', async () => {
  // Blink and Gecko give an editing host a line for its caret where it
  // holds nothing (WPT's css-ui/caret-shape-underscore-empty-001)
  const { node } = await render(
    '<style>body{margin:0}div{font:20px/30px sans-serif;width:50px}</style>' +
      '<div id="e" contenteditable></div><div id="n"></div>' +
      '<div id="f" contenteditable="false"></div>',
  );
  const el = view(node);
  assert.strictEqual(boxOf(el, 'e').height, 30, 'an editing host');
  assert.strictEqual(boxOf(el, 'n').height, 0, 'a div');
  assert.strictEqual(boxOf(el, 'f').height, 0, 'one that is not editable');
});

test("a hint no rule colours is the palette's muted ink, and Chrome's in the other scheme", async () => {
  // The UA sheet's `::placeholder`, which is what core draws a field's hint
  // in anyway: a document's form and the window's agree. A page in the
  // scheme the palette is not is Chrome's grey, which it draws on a field
  // of either scheme. A rule that sets only an opacity — Tailwind's
  // preflight, putting back Firefox's old `opacity: 0.54` — keeps the
  // colour, and one that fades it fades the palette's.
  await renderMuted(
    '<style>.drawn{border:1px solid #808080}' +
      '.whole::placeholder{opacity:1} .faded::placeholder{opacity:.5}' +
      '.dark{color-scheme:dark}</style>' +
      '<input placeholder="palette">' +
      '<input class="drawn" placeholder="drawn">' +
      '<input class="whole" placeholder="whole">' +
      '<input class="faded" placeholder="faded">' +
      '<p class="dark"><input placeholder="dark"></p>' +
      '<textarea placeholder="area"></textarea>',
  );
  assert.strictEqual(fieldProps('palette').placeholderColor, '#654321');
  assert.strictEqual(
    fieldProps('drawn').placeholderColor,
    '#654321',
    'on a field the page drew too',
  );
  assert.strictEqual(fieldProps('whole').placeholderColor, '#654321');
  assert.strictEqual(
    fieldProps('faded').placeholderColor,
    'rgba(101, 67, 33, 0.5)',
  );
  assert.strictEqual(fieldProps('dark').placeholderColor, '#757575');
  assert.strictEqual(
    fieldProps('area').placeholderColor,
    '#654321',
    'and a text area has its hint',
  );
});

test("a file input's ::file-selector-button gives its button the background and the border the page set", async () => {
  // CSS Pseudo 4, 5.3: drawn in the palette's look whatever the page said
  // (WPT's file-selector-button-001 and -after-part)
  const { node } = await render(
    '<style>#a::file-selector-button { background: green; color: white }' +
      ' #b::file-selector-button { border: 2px solid green }</style>' +
      '<input id=a type=file><input id=b type=file><input type=file>',
  );
  const el = view(node);
  await waitFor(() =>
    assert.strictEqual(
      (el as unknown as { _controls: unknown[] })._controls.length,
      3,
    ),
  );
  const looks = (
    el as unknown as { _controls: { buttonLook?: unknown }[] }
  )._controls.map((r) => r.buttonLook);
  assert.deepStrictEqual(looks, [
    { backgroundColor: 'green', color: 'white' },
    { borderColor: 'green', borderWidth: 2 },
    undefined,
  ]);
});

test("a checkbox's accent-color is the accent its widget is drawn in, a translucent one over the canvas", async () => {
  // CSS UI 4, 6.1. Ignored, every checked box was the palette's accent,
  // whatever the page said (WPT's css-ui/accent-color-checkbox-checked-001)
  const { node } = await render(
    '<input type=checkbox checked style="accent-color: red">' +
      '<input type=checkbox checked style="accent-color: rgba(0, 0, 255, 0.5)">' +
      '<input type=checkbox checked>',
  );
  const el = view(node);
  await waitFor(() =>
    assert.strictEqual(
      (el as unknown as { _controls: unknown[] })._controls.length,
      3,
    ),
  );
  const accents = (
    el as unknown as { _controls: { accent?: string }[] }
  )._controls.map((r) => r.accent);
  assert.deepStrictEqual(accents, [
    'rgb(255, 0, 0)',
    'rgb(128, 128, 255)',
    undefined,
  ]);
  // and the checked well is filled with it
  const fills: string[] = [];
  const walk = (n: { props?: { style?: unknown }; children?: unknown[] }) => {
    const style = Object.assign(
      {},
      ...[n.props?.style].flat(Infinity).filter(Boolean),
    ) as Record<string, unknown>;
    if (typeof style.backgroundColor === 'string') {
      fills.push(style.backgroundColor);
    }
    for (const c of n.children ?? []) walk(c as typeof n);
  };
  walk(screen.getByTestName('doc') as never);
  assert.ok(fills.includes('rgb(255, 0, 0)'), 'red well');
  assert.ok(fills.includes('rgb(128, 128, 255)'), 'the blue over white');
});

test("a control in the scheme the palette is not is Chrome's control in that scheme", async () => {
  // Hacker News names no colour scheme, so Chrome draws its comment box
  // and its submit button light on a dark desktop: `normal` is the
  // browser's default, which is light, and a control's colours are the
  // system colours Blink's UA sheet names, in the element's scheme. The
  // browser example draws such a page light (`defaultColorScheme`), and
  // its controls were the dark palette's widgets on it: a black well and a
  // black button on HN's beige.
  const source =
    '<style>body{color:#828282} .own{border-radius:4px}</style>' +
    '<form><textarea placeholder="area"></textarea>' +
    '<input placeholder="plain"><input class="own" placeholder="own">' +
    '<input id="add" type="submit" value="add comment">' +
    '<button id="drawn" style="border-radius:0">b</button></form>' +
    '<p style="color-scheme:dark"><textarea placeholder="dark">' +
    '</textarea></p>';
  const doc = (light: boolean) =>
    h(
      'window',
      { width: 440, height: 400 } as Record<string, unknown>,
      h(
        ThemeProvider,
        { colorScheme: 'dark' },
        h(
          'box',
          { style: { width: 400, flexDirection: 'column' } },
          h(Html, {
            source,
            partial: false,
            ...(light && { defaultColorScheme: 'light' as const }),
            'data-testname': 'doc',
          }),
        ),
      ),
    );
  const result = await renderX11(
    doc(true),
    FONTS ? { fonts: FONTS, wrap: false } : { backend: 'mock', wrap: false },
  );
  type Styled = { props: { style?: unknown; theme?: Record<string, unknown> } };
  const styleOf = (node: unknown) =>
    Object.assign(
      {},
      ...[(node as Styled).props.style].flat(Infinity).filter(Boolean),
    ) as Record<string, unknown>;
  const field = (placeholder: string) => {
    const style = styleOf(screen.getByPlaceholder(placeholder));
    return [style.backgroundColor, style.color, style.borderColor];
  };
  await waitFor(() => screen.getByPlaceholder('area'));
  const el = view(screen.getByTestName('doc') as DrawnNode);
  const schemes = (
    el as unknown as { _controls: { colorScheme?: string }[] }
  )._controls.map((r) => r.colorScheme);
  assert.deepStrictEqual(
    schemes,
    ['light', 'light', 'light', 'dark'],
    "each control's rect says the scheme its element is in",
  );
  assert.deepStrictEqual(
    field('area'),
    ['#ffffff', '#000000', '#767676'],
    'Field, FieldText and the edge Blink gives a text area',
  );
  assert.deepStrictEqual(field('plain'), field('area'), 'and a field');
  // A field the page drew is the page's, with FieldText for its text
  // where the page set none, as Blink's sheet has it — not the grey the
  // page sets its prose in.
  assert.strictEqual(styleOf(screen.getByPlaceholder('own')).color, '#000000');
  for (const id of ['drawn', 'add']) {
    const { style } = boxOf(el, id) as unknown as {
      style: Record<string, string>;
    };
    assert.deepStrictEqual(
      [style.backgroundColor, style.color, style.borderTopColor],
      ['#efefef', '#000000', '#767676'],
      'a button, which the document draws, is in the system colours too',
    );
  }
  // in the palette's own scheme a control is the palette's widget
  const palette = field('dark');
  assert.notDeepStrictEqual(palette, field('area'));
  await act(async () => {
    result.root.render(doc(false));
  });
  for (let i = 0; i < 4; i += 1) await act();
  assert.deepStrictEqual(
    field('area'),
    palette,
    'a page in the palette’s scheme has the palette’s controls',
  );
  assert.deepStrictEqual(
    styleOf(screen.getByPlaceholder('own')).color,
    // DarkTheme's text
    '#e6e9ed',
  );
});

test("a page's padding on a field it left its look keeps its text clear of the frame", async () => {
  // padding takes no control's look off (CSS UI 4, 7.2), and moves what is
  // in it in every engine: the frame grew and the text stayed at its edge,
  // under the icon the padding was for (WPT's
  // textarea-padding-istart-moves-content-001)
  await render(
    '<input placeholder="plain">' +
      '<input placeholder="icon" style="padding-left:30px">' +
      '<textarea placeholder="area" style="padding:10px 0 20px 5px"></textarea>',
  );
  const pads = (placeholder: string) => {
    const { props } = screen.getByPlaceholder(placeholder) as unknown as {
      props: { style?: unknown };
    };
    const style = Object.assign({}, ...[props.style].flat(Infinity)) as Record<
      string,
      number
    >;
    return [
      style.paddingTop,
      style.paddingRight,
      style.paddingBottom,
      style.paddingLeft,
    ];
  };
  const [, right, , left] = pads('plain');
  assert.deepStrictEqual(pads('icon'), [0, right, 0, left + 30]);
  // but a text area's end, which its text runs on into
  assert.deepStrictEqual(pads('area'), [10, right, 0, left + 5]);
});

test('a text area of no width shows its text in the padding at the end of its lines', async () => {
  // the text runs past a content box with no room into the padding, in
  // every engine (WPT's textarea-padding-iend-overlaps-content-001): the
  // widget cut it there, and drew none of it
  await render(
    ['ltr', 'rtl']
      .map(
        (dir) =>
          `<textarea placeholder="${dir}" dir="${dir}" style="width:0;` +
          'padding:0;padding-inline-end:80px"></textarea>',
      )
      .join('') +
      '<textarea placeholder="wide" style="width:50px;padding:0 80px 0 0"></textarea>' +
      '<textarea placeholder="none" style="padding:0"></textarea>',
  );
  const pads = (placeholder: string) => {
    const { props } = screen.getByPlaceholder(placeholder) as unknown as {
      props: { style?: unknown };
    };
    const style = Object.assign({}, ...[props.style].flat(Infinity)) as Record<
      string,
      number
    >;
    return [style.paddingLeft, style.paddingRight];
  };
  const [left, right] = pads('none');
  assert.deepStrictEqual(pads('ltr'), [left, right]);
  assert.deepStrictEqual(pads('rtl'), [left, right]);
  // and one with room wraps in it, clear of its padding
  assert.deepStrictEqual(pads('wide'), [left, right + 80]);
});

test('an image button with no image is its alt text, in its line where its display puts it', async () => {
  // HTML 15.4.2 (WPT's input-image-inline-alt): it was the palette's
  // button widget with the text in it, whatever its `display`
  const { node } = await render(
    '<div style="width:200px"><input id="i" type="image" ' +
      'style="display:inline;font:inherit" alt="what it is for">' +
      ' and more</div><input id="n" type="image">',
  );
  const el = view(node);
  const tree = (el as unknown as { _tree: { controls: unknown[] } })._tree;
  assert.strictEqual(tree.controls.length, 0, 'no widget');
  assert.strictEqual(
    (boxOf(el, 'i') as unknown as { kind: string }).kind,
    'inline',
  );
  assert.match(el.textContent(), /what it is for and more\s*Submit/);
  // nor has it a field's rounded corners to cut its picture by
  assert.strictEqual(
    (boxOf(el, 'n') as unknown as { style: { borderRadius: number[] } }).style
      .borderRadius[0],
    0,
  );
});

test("a text area's hint keeps its line breaks, and a field's loses them", async () => {
  // HTML 4.10.11 and 4.10.5.3.10. A `<textarea>`'s placeholder was not
  // handed to its widget at all, which drew none.
  await render(
    '<textarea placeholder="one&#13;&#10;two"></textarea>' +
      '<input placeholder="th&#10;ree">',
  );
  assert.ok(screen.getByPlaceholder('one\ntwo'), 'the text area has its hint');
  assert.ok(
    screen.getByPlaceholder('three'),
    'the field has its own, on one line',
  );
});

test('a password field draws a bullet a character, and stops when a script makes it a text field', async () => {
  // HTML 4.10.5.1.3: a password field's value is obscured, which Chrome
  // draws as `-webkit-text-security: disc`, a U+2022 a character. The
  // widget was mounted `sensitive`, which keeps the text off the clipboard,
  // and drew it as typed. A page's "show password" button is a script
  // setting `type`, and what it shows is the same widget with what was
  // typed in it.
  let handle: ReturnType<typeof useHtmlHandle> | null = null;
  function Form() {
    handle = useHtmlHandle();
    return h(Html, {
      source: '<input id="p" type="password"><input id="t">',
      partial: false,
      ref: handle.ref,
    });
  }
  await renderX11(
    h('box', { style: { width: 300, flexDirection: 'column' } }, h(Form)),
    { width: 300, height: 200, ...(FONTS && { fonts: FONTS }) },
  );
  await act();
  type Field = DrawnNode & Props & { value: string };
  const fields = () => screen.all((n) => n.kind === 'textinput') as Field[];
  const [password, text] = fields();
  assert.strictEqual(password.props.mask, '•');
  assert.strictEqual(password.props.sensitive, true);
  assert.strictEqual(text.props.mask, undefined, 'a text field shows its text');

  await userEvent.type(password, 'hunter2');
  findById(handle!.document, 'p')!.attribs.type = 'text';
  await act(() => handle!.refresh());
  const [shown] = fields();
  assert.ok(shown === password, 'the same widget');
  assert.strictEqual(shown.props.mask, undefined);
  assert.strictEqual(shown.props.sensitive, false);
  assert.strictEqual(shown.value, 'hunter2');
});

test("::-webkit-input-placeholder is ::placeholder, and another engine's name is nothing", async () => {
  // Chrome and Safari take WebKit's name for it still, and a page written
  // before the standard's uses it alone. Gecko's and Edge's match nothing
  // in Chrome, and nothing here.
  await renderMuted(
    '<style>.wk::-webkit-input-placeholder{color:#00a000}' +
      '.moz::-moz-placeholder{color:#ff0000}' +
      '.ms:-ms-input-placeholder{color:#ff0000}</style>' +
      '<input class="wk" placeholder="wk">' +
      '<input class="moz" placeholder="moz">' +
      '<input class="ms" placeholder="ms">',
  );
  assert.strictEqual(fieldProps('wk').placeholderColor, '#00a000');
  assert.strictEqual(fieldProps('moz').placeholderColor, '#654321');
  assert.strictEqual(fieldProps('ms').placeholderColor, '#654321');
});

test("a field's hint follows the rules that test its focus and the pointer, with no build", async () => {
  // `input:focus::placeholder { color: transparent }` takes the hint away
  // as the field is typed into, and is the one rule of the kind pages
  // write. Where the field's own style does not change with it — the page
  // took its ring off — no box is restyled, and nothing told the widget.
  // The pointer the same, over the paragraph the field is in: one over the
  // field is its widget's, and the document hears nothing of it.
  const { node } = await renderMuted(
    '<style>body{margin:0} p{margin:0;padding-right:100px}' +
      'input{margin:0;outline:none;width:200px;height:30px}' +
      'input:focus::placeholder{color:transparent}' +
      'p:hover ::placeholder{color:#ff0000}</style>' +
      '<p id="p"><input id="q" placeholder="q"></p>',
  );
  const el = view(node);
  const built = (el as unknown as { _tree: unknown })._tree;
  const field = screen.getByPlaceholder('q') as DrawnNode;
  assert.strictEqual(fieldProps('q').placeholderColor, '#654321');
  await act(async () => {
    field.focus();
  });
  await waitFor(() =>
    assert.strictEqual(fieldProps('q').placeholderColor, 'transparent'),
  );
  await act(async () => {
    field.blur();
  });
  await waitFor(() =>
    assert.strictEqual(fieldProps('q').placeholderColor, '#654321'),
  );
  // in the paragraph's padding, beside the field
  const p = boxOf(el, 'p');
  const target = el as unknown as DrawnNode;
  await act(async () => {
    fireEvent.mouseMove(target, {
      dx: p.x + p.width - 50 - target.abs.width / 2,
      dy: p.y + p.height / 2 - target.abs.height / 2,
    });
  });
  await waitFor(() =>
    assert.strictEqual(fieldProps('q').placeholderColor, '#ff0000'),
  );
  assert.ok(
    (el as unknown as { _tree: unknown })._tree === built,
    'restyled where it is',
  );
});

metric(
  'a <button> is drawn with its content, and a press on it is reported',
  async () => {
    // A `<button>` was a mounted widget labelled with its text — or with
    // "Button", where its content was an icon or spans, as most buttons on the
    // web are — and the look the page gave it was lost. It is laid out and
    // drawn like any box, and pressing it is reported through
    // `onControlChange`, as pressing a widget is.
    const pressed: [string | undefined, unknown][] = [];
    await renderX11(
      h(
        'box',
        { style: { width: 400, flexDirection: 'column' } },
        h(Html, {
          source:
            '<button id="b" value="go"><span>Search</span></button> ' +
            '<button id="off" disabled><span>Off</span></button>',
          partial: false,
          onControlChange: (
            el: { attribs: Record<string, string> },
            v: unknown,
          ) => void pressed.push([el.attribs.id, v]),
          'data-testname': 'doc',
        }),
      ),
      { width: 440, height: 200, fonts: FONTS! },
    );
    const el = view(screen.getByTestName('doc') as DrawnNode);
    const tree = (el as unknown as { _tree: { controls: unknown[] } })._tree;
    assert.strictEqual(tree.controls.length, 0, 'no widget is mounted for it');
    assert.ok(
      el.textContent().includes('Search'),
      "its text is the document's",
    );
    const press = async (id: string) => {
      const box = boxOf(el, id);
      const target = el as unknown as DrawnNode;
      const dx = box.x + box.width / 2 - target.abs.width / 2;
      const dy = box.y + box.height / 2 - target.abs.height / 2;
      await act(async () => {
        fireEvent.mouseDown(target, { dx, dy });
        fireEvent.mouseUp(target, { dx, dy });
      });
    };
    await press('b');
    assert.deepStrictEqual(pressed, [['b', 'go']]);
    await press('off');
    assert.strictEqual(pressed.length, 1, 'a disabled one is not pressed');
  },
);

metric(
  'an input button is drawn as a <button> is, styled or not, and pressed as one',
  async () => {
    // A submit button styled as a black pill, `<input type=submit>`, was
    // the palette's widget whatever the page did: white, framed, and half
    // as wide again as its label and padding. It is drawn as a `<button>`
    // is, its label in its box, and one left alone as well: as the widget,
    // it was of another ground and size than the `<button>` beside it
    // (WPT's button-layout/centering-002 and input-type-button-clip).
    const pressed: [string | undefined, unknown][] = [];
    const result = await renderX11(
      h(
        'box',
        { style: { width: 400, flexDirection: 'column' } },
        h(Html, {
          source:
            '<style>body{margin:0;background:#ffffff}.go{background:#000000;' +
            'color:#ffffff;border:0;padding:6px 20px;border-radius:14px}' +
            '</style><input id="go" class="go" type="submit" value="Go">' +
            '<input id="off" class="go" type="submit" value="Off" disabled>' +
            '<input id="plain" type="submit" value="Plain">' +
            '<button id="same">Plain</button>',
          partial: false,
          onControlChange: (
            el: { attribs: Record<string, string> },
            v: unknown,
          ) => void pressed.push([el.attribs.id, v]),
          'data-testname': 'doc',
        }),
      ),
      { width: 440, height: 200, fonts: FONTS! },
    );
    const el = view(screen.getByTestName('doc') as DrawnNode);
    const tree = (
      el as unknown as {
        _tree: { controls: { el: { attribs: Record<string, string> } }[] };
      }
    )._tree;
    assert.strictEqual(tree.controls.length, 0, 'none is a widget');
    const looks = (id: string) => {
      const { width, height, style } = boxOf(el, id) as unknown as {
        width: number;
        height: number;
        style: Record<string, unknown>;
      };
      return [width, height, style.backgroundColor, style.borderTopColor];
    };
    assert.deepStrictEqual(looks('plain'), looks('same'), 'as a <button>');
    // and cut at its edge, where its `text-overflow` marks it
    const { style } = boxOf(el, 'plain') as unknown as {
      style: { overflowX: string };
    };
    assert.strictEqual(style.overflowX, 'clip');
    assert.ok(el.textContent().includes('Go'), "its label is the document's");
    const go = boxOf(el, 'go');
    assert.ok(go.width < 90, `its label and padding wide: ${go.width}`);
    const target = el as unknown as DrawnNode;
    await expectPixel(
      result.ctx,
      target.abs.x + go.x + 8,
      target.abs.y + go.y + go.height / 2,
      '#000000',
      { message: "the page's ground" },
    );
    const press = async (id: string) => {
      const box = boxOf(el, id);
      const dx = box.x + box.width / 2 - target.abs.width / 2;
      const dy = box.y + box.height / 2 - target.abs.height / 2;
      await act(async () => {
        fireEvent.mouseDown(target, { dx, dy });
        fireEvent.mouseUp(target, { dx, dy });
      });
    };
    await press('go');
    assert.deepStrictEqual(pressed, [['go', 'Go']]);
    await press('off');
    assert.strictEqual(pressed.length, 1, 'a disabled one is not pressed');
  },
);

test('a control at appearance: base is drawn by the document in its base look, its mark a ::checkmark', async () => {
  // CSS Forms 1; WPT's css/css-forms/. The palette's widgets were mounted
  // for a checkbox, and a meter kept Blink's gradients
  const result = await renderX11(
    h(Html, {
      source:
        '<style>body{margin:0;background:#ffffff;color:#0000ff;' +
        'cursor:pointer}' +
        'input,meter,progress,button{appearance:base;vertical-align:top}' +
        '#own::checkmark{background:#ff0000}</style>' +
        '<input id="r" type="radio"><input id="own" type="radio" checked>' +
        '<input id="off" disabled><button id="b">Go</button>' +
        '<input id="well" type="color" value="#00ff00">' +
        '<div style="width:100px;font-size:10px">' +
        '<meter id="m" value="20" low="25" high="50" max="100" optimum="75">' +
        '</meter><progress id="p" value="0.5"></progress></div>',
      partial: false,
      'data-testname': 'doc',
    }),
    { width: 400, height: 160 },
  );
  const el = view(screen.getByTestName('doc') as DrawnNode);
  const styleOf = (id: string) => el.computedStyle(findById(el.document, id)!)!;
  const target = el as unknown as DrawnNode;
  const at = (id: string) => pointIn(el, id);
  await expectPixel(result.ctx, ...at('r'), '#ffffff', { message: 'no mark' });
  await expectPixel(result.ctx, ...at('own'), '#ff0000', {
    message: "the page's own mark",
  });
  const [x, y] = at('r');
  const offset = {
    dx: x - target.abs.x - target.abs.width / 2,
    dy: y - target.abs.y - target.abs.height / 2,
  };
  await act(async () => {
    fireEvent.mouseDown(target, offset);
    fireEvent.mouseUp(target, offset);
  });
  await expectPixel(result.ctx, x, y, '#0000ff', {
    message: 'its mark, in its colour, once it is ticked',
  });
  await expectPixel(result.ctx, ...at('well'), '#00ff00', {
    message: 'a colour well is its colour, edge to edge',
  });
  // a meter's fill is its region's colour, and a progress bar's its own
  const [mx, my] = at('m');
  await expectPixel(result.ctx, mx - 40, my, '#ff0000', { message: 'meter' });
  await expectPixel(result.ctx, mx, my, '#ffffff', { message: 'no track' });
  const [px, py] = at('p');
  await expectPixel(result.ctx, px - 40, py, '#0000ff', { message: 'bar' });
  assert.deepEqual(
    ['r', 'b', 'off'].map((id) => styleOf(id).cursor),
    ['default', 'default', 'not-allowed'],
  );
  const button = styleOf('b');
  assert.deepEqual(
    [
      button['border-top-width'],
      button['border-top-color'],
      button['background-color'],
    ],
    ['1px', 'rgb(0, 0, 255)', 'rgba(0, 0, 0, 0)'],
    'a border of its ink, and no ground',
  );
  result.unmount();
});

metric(
  'a checkbox and a radio button at appearance: none are drawn by the document, and ticked by a press',
  async () => {
    // At `appearance: none` a checkbox has no look of its own in any
    // engine: it is the page's box, as large as its size says, with its
    // `::before` and `::after`. Bootstrap's, Tailwind's and Pico's are
    // drawn so, and a widget mounted for one drew the palette's tick over
    // the page's.
    const changes: [string | undefined, unknown][] = [];
    const result = await renderX11(
      h(
        'box',
        { style: { width: 400, flexDirection: 'column' } },
        h(Html, {
          source:
            '<style>body{margin:0;background:#ffffff}' +
            '.c{appearance:none;margin:0 4px 0 0;width:20px;height:20px;' +
            'border:2px solid #000000;background:#ff0000}' +
            '.c:checked{background:#00ff00}' +
            '.c::before{content:"";display:block;width:6px;height:6px;' +
            'background:#0000ff}</style>' +
            '<input id="box" class="c" type="checkbox">' +
            '<input id="r1" class="c" type="radio" name="g">' +
            '<input id="r2" class="c" type="radio" name="g" checked>' +
            '<input id="off" class="c" type="checkbox" disabled>' +
            '<input id="native" type="checkbox">',
          partial: false,
          onControlChange: (
            el: { attribs: Record<string, string> },
            v: unknown,
          ) => void changes.push([el.attribs.id, v]),
          'data-testname': 'doc',
        }),
      ),
      { width: 440, height: 120, fonts: FONTS! },
    );
    const el = view(screen.getByTestName('doc') as DrawnNode);
    const tree = (
      el as unknown as {
        _tree: { controls: { el: { attribs: Record<string, string> } }[] };
      }
    )._tree;
    assert.deepStrictEqual(
      tree.controls.map((b) => b.el.attribs.id),
      ['native'],
      'a widget for the one the page left alone',
    );
    const box = boxOf(el, 'box');
    assert.deepStrictEqual(
      [box.width, box.height],
      [20, 20],
      'its size, its border inside it as in Blink',
    );
    const target = el as unknown as DrawnNode;
    const at = (id: string, x: number, y: number) => {
      const b = boxOf(el, id);
      return [target.abs.x + b.x + x, target.abs.y + b.y + y] as const;
    };
    await expectPixel(result.ctx, ...at('box', 15, 15), '#ff0000', {
      message: "the page's ground",
    });
    await expectPixel(result.ctx, ...at('box', 4, 4), '#0000ff', {
      message: 'its ::before',
    });
    const press = async (id: string) => {
      const b = boxOf(el, id);
      const dx = b.x + b.width / 2 - target.abs.width / 2;
      const dy = b.y + b.height / 2 - target.abs.height / 2;
      await act(async () => {
        fireEvent.mouseDown(target, { dx, dy });
        fireEvent.mouseUp(target, { dx, dy });
      });
    };
    await press('box');
    assert.deepStrictEqual(changes, [['box', true]]);
    await expectPixel(result.ctx, ...at('box', 15, 15), '#00ff00', {
      message: ':checked restyles it',
    });
    await press('r1');
    const checked = (id: string) =>
      boxOf(el, id).el!.attribs.checked !== undefined;
    assert.deepStrictEqual(
      [checked('r1'), checked('r2')],
      [true, false],
      'a radio takes its group',
    );
    await press('off');
    assert.strictEqual(changes.length, 2, 'a disabled one is not ticked');
  },
);

test("a checkbox's native look takes none of the page's padding or border", async () => {
  // Blink's and WebKit's checkbox at `appearance: auto` resets both: it is
  // as large as its size, and a page that frames one frames nothing.
  const { node } = await render(
    '<input id="framed" type="checkbox" style="margin:0;border:5px solid red;' +
      'padding:5px;background:red">' +
      '<input id="plain" type="checkbox" style="margin:0">',
  );
  const el = view(node);
  const framed = boxOf(el, 'framed');
  const plain = boxOf(el, 'plain');
  assert.deepStrictEqual(
    [framed.width, framed.height],
    [plain.width, plain.height],
    'no larger for them',
  );
  const read = el.computedStyle(boxOf(el, 'framed').el as unknown as Element)!;
  assert.deepStrictEqual(
    [read['border-top-width'], read['padding-top']],
    ['0px', '0px'],
    'and reads none of them',
  );
});

test('maxlength holds a textual field and a text area, and never a number', async () => {
  // HTML 4.10.5: maxlength applies to text, search, url, tel, email and
  // password fields alone (WPT's maxlength-number)
  function Form() {
    return h(Html, {
      source:
        '<input maxlength="1"><input type="number" maxlength="1">' +
        '<input type="email" maxlength="3"><textarea maxlength="2"></textarea>',
      partial: false,
    });
  }
  await renderX11(
    h('box', { style: { width: 300, flexDirection: 'column' } }, h(Form)),
    { width: 300, height: 300, ...(FONTS && { fonts: FONTS }) },
  );
  await act();
  const fields = screen.all(
    (n) => n.kind === 'textinput' || n.kind === 'textarea',
  ) as (DrawnNode & Props)[];
  assert.deepEqual(
    fields.map((f) => f.props.maxLength),
    [1, undefined, 3, 2],
  );
});

test("a text field's text-indent starts its widget that far in, at its start side", async () => {
  // WPT's input-text-indent: the field set as one with that much padding
  // at its start, as the engines draw it
  const { node } = await render(
    '<style>input{box-sizing:border-box;width:150px;border:1px solid;' +
      'padding:0;margin:0}</style>' +
      '<div><input id="plain" value="XXX"></div>' +
      '<div><input id="on" value="XXX" style="text-indent:10px"></div>' +
      '<div><input id="pct" value="XXX" style="text-indent:10%"></div>' +
      '<div dir="rtl"><input id="rtl" value="XXX" style="text-indent:10px"></div>' +
      '<div dir="rtl"><input id="rtlPlain" value="XXX"></div>' +
      '<div><input id="out" value="XXX" style="text-indent:-99px"></div>',
  );
  const el = view(node);
  const rects = (
    el as unknown as {
      _controls: {
        element: { attribs: Record<string, string> };
        bare?: { x: number; width: number } | null;
      }[];
    }
  )._controls;
  const bare = (id: string) =>
    rects.find((r) => r.element.attribs.id === id)!.bare!;
  const plain = bare('plain');
  assert.deepEqual(
    [bare('on').x - plain.x, plain.width - bare('on').width],
    [10, 10],
    'in by its indent',
  );
  assert.ok(
    Math.abs(plain.width - bare('pct').width - plain.width / 10) < 1e-6,
    'a percentage of its width',
  );
  assert.deepEqual(
    [
      bare('rtl').x - bare('rtlPlain').x,
      bare('rtlPlain').width - bare('rtl').width,
    ],
    [0, 10],
    'from its right where it runs right to left',
  );
  assert.deepEqual(
    [bare('out').x, bare('out').width],
    [plain.x, plain.width],
    'and a negative one left as it is',
  );
});

test("a field set to appearance: none is the page's to draw", async () => {
  // `appearance: none` says a field's native look is off whether or not
  // the page gave it a border or a background — and it is how a design
  // system writes every field it has: meetup.com's search pill holds two
  // with no background, only one of them with a rule, and the other was
  // framed by the theme inside the pill.
  const { node } = await render(
    '<input id="own" style="appearance:none;margin:0;padding:2px 0;' +
      'border:0;background:transparent">' +
      '<input id="plain">',
  );
  const el = view(node);
  const rects = (
    el as unknown as {
      _controls: {
        element: { attribs: Record<string, string> };
        bare?: { height: number } | null;
      }[];
    }
  )._controls;
  const own = rects.find((r) => r.element.attribs.id === 'own')!;
  const plain = rects.find((r) => r.element.attribs.id === 'plain')!;
  assert.ok(own.bare, 'mounted bare');
  assert.strictEqual(
    own.bare.height,
    boxOf(el, 'own').height - 4,
    'inside its padding',
  );
  assert.ok(!plain.bare, "a field left alone keeps the theme's frame");
});

test("a field is the page's to draw once it sets its border or background, to anything", async () => {
  // A browser drops a field's native look where the page declares any of
  // its border or background properties, whatever the value (CSS UI 4
  // 7.2.1): Chrome, Firefox and Safari alike. joshwcomeau.com's newsletter
  // form is a white pill holding a field set to `border: none; background:
  // transparent` and a 36px button, and Chrome draws the field bare in the
  // pill, stretched to the button, the pill 44px tall. Those values read as
  // a field left alone, and the palette's framed field was mounted in the
  // pill, which stood 64px tall.
  const { node } = await render(
    '<style>body{margin:0}' +
      '.pill{display:flex;gap:8px;background:#fff;border-radius:8px;' +
      'padding:4px;width:344px}' +
      '.pill input{flex:1 1;background:transparent;border:none;' +
      'outline:none;font-size:16px;padding:4px 8px}' +
      '.pill button{width:36px;height:36px;padding:0;border:none}' +
      // Tailwind's preflight: every border 0 wide, a control's ground
      // transparent
      '.reset{border:0 solid;background-color:transparent}</style>' +
      '<div class="pill" id="pill"><input id="field" type="email">' +
      '<button>Go</button></div>' +
      '<input id="reset" class="reset"><input id="plain">',
  );
  const el = view(node);
  const rects = (
    el as unknown as {
      _controls: {
        element: { attribs: Record<string, string> };
        bare?: { height: number } | null;
      }[];
    }
  )._controls;
  const rectOf = (id: string) =>
    rects.find((r) => r.element.attribs.id === id)!;
  const field = rectOf('field');
  assert.ok(field.bare, 'mounted bare');
  assert.strictEqual(boxOf(el, 'field').height, 36, 'stretched to the button');
  assert.strictEqual(field.bare.height, 28, 'inside its padding');
  assert.strictEqual(boxOf(el, 'pill').height, 44, "the pill is Chrome's");
  assert.ok(rectOf('reset').bare, "a reset's edges and ground count too");
  assert.ok(
    !rectOf('plain').bare,
    "a field left alone keeps the theme's frame",
  );
});

metric(
  'a text area whose overflow-y is hidden, or whose scrollbar-width is none, draws no thumb',
  async () => {
    // core's <textarea> draws a thumb wherever its text is taller than it
    // is, and was drawn one under `overflow: hidden`, which a page writes
    // to hide it (WPT css-text's trailing-space-and-text-alignment-rtl-*)
    const lines = Array.from({ length: 12 }, (_, i) => `line ${i}`).join('\n');
    const { result, node } = await render(
      '<style>body{margin:0;background:#ffffff}' +
        ' textarea{display:block;margin:0 0 10px;border:0;padding:0;' +
        'background:#ffffff;color:#ffffff;width:120px;height:40px;resize:none}' +
        '</style>' +
        `<textarea id="shown">${lines}</textarea>` +
        `<textarea id="hidden" style="overflow-y:hidden">${lines}</textarea>` +
        `<textarea id="clip" style="overflow:clip">${lines}</textarea>` +
        `<textarea id="none" style="scrollbar-width:none">${lines}</textarea>`,
    );
    await act();
    const el = view(node);
    const at = (node as unknown as { abs: { x: number; y: number } }).abs;
    const inked = async (id: string) => {
      const box = boxOf(el, id);
      const px = await pixelsIn(result.ctx, {
        x: at.x + box.x,
        y: at.y + box.y,
        width: Math.round(box.width),
        height: Math.round(box.height),
      });
      let n = 0;
      for (let i = 0; i < px.length; i += 4) if (px[i] < 240) n += 1;
      return n;
    };
    assert.ok((await inked('shown')) > 0, 'a thumb where nothing hides it');
    for (const id of ['hidden', 'clip', 'none']) {
      assert.strictEqual(await inked(id), 0, `no thumb in #${id}`);
    }
  },
);

metric("a text field's caret is the colour its caret-color names", async () => {
  // it was the text's whatever the page said, so one a page made transparent
  // was drawn (CSS UI 4, 3.2; WPT's css-overflow/text-overflow-ellipsis-
  // editing-input)
  const { result, node } = await render(
    '<style>input,textarea{color:#ff0000}.bare{border:0;background:none}' +
      '.none{caret-color:transparent}.blue{caret-color:#0000ff}' +
      '.own{caret-color:currentColor}</style>' +
      '<input class="none"><input class="bare none">' +
      '<input id="blue" class="bare blue">' +
      '<input class="bare own"><input class="bare">' +
      '<textarea class="bare blue"></textarea><textarea class="none"></textarea>',
  );
  const carets = () =>
    ['textinput', 'textarea'].flatMap((kind) =>
      screen
        .all((n) => n.kind === kind)
        .map(
          (n) =>
            (n as unknown as { props: { caretColor?: string } }).props
              .caretColor,
        ),
    );
  const seen = carets();
  assert.strictEqual(seen.length, 7);
  for (const none of [seen[0], seen[1], seen[6]]) {
    assert.ok(none && isTransparent(none), `transparent: ${none}`);
  }
  assert.deepStrictEqual(
    [seen[2], seen[3], seen[4], seen[5]],
    ['#0000ff', '#ff0000', '#ff0000', '#0000ff'],
  );
  // and a change of it alone reaches the widget
  const el = view(node);
  findById(el.document, 'blue')!.attribs.class = 'bare none';
  await act(() => el.touchDocument());
  await act();
  assert.ok(isTransparent(carets()[2]!));
  result.unmount();
});

metric(
  "a styled field's text is filled with its -webkit-text-fill-color, and its caret keeps its color",
  async () => {
    // react-simple-code-editor lays a <textarea> over the <pre> it
    // highlights, `color: inherit` and `-webkit-text-fill-color:
    // transparent`: the <pre> shows the text, the field its caret and its
    // selection. joshwcomeau.com's playgrounds are one, and the field's text
    // was drawn in its colour, a second copy over the highlighted one.
    const { result, node } = await render(
      '<style>body{margin:0;background:#000000}' +
        ' .ed{position:relative;color:#ff0000;font:16px monospace}' +
        ' pre{margin:0;color:#00ff00;font:inherit}' +
        ' textarea{margin:0;border:0;padding:0;background:none;resize:none;' +
        'color:inherit;font:16px monospace}' +
        ' .ed textarea{position:absolute;top:0;left:0;width:100%;height:100%;' +
        '-webkit-text-fill-color:transparent}</style>' +
        '<div class="ed" id="ed"><pre>WWWW</pre><textarea id="over">WWWW' +
        '</textarea></div><div style="color:#ff0000">' +
        '<textarea id="shown">WWWW</textarea></div>',
    );
    const el = view(node);
    const rects = (
      el as unknown as {
        _controls: {
          element: { attribs: Record<string, string> };
          bare?: { color: string; fill?: string } | null;
        }[];
      }
    )._controls;
    const rectOf = (id: string) =>
      rects.find((r) => r.element.attribs.id === id)!;
    assert.strictEqual(rectOf('over').bare?.color, '#ff0000');
    assert.ok(
      isTransparent(rectOf('over').bare!.fill!),
      'its glyphs filled with nothing',
    );
    assert.strictEqual(rectOf('shown').bare?.fill, undefined, 'no fill set');
    // the caret is the field's colour, a browser's `caret-color: auto`
    const [over, shown] = screen.all((n) => n.kind === 'textarea');
    assert.strictEqual(
      (over as unknown as { props: { caretColor?: string } }).props.caretColor,
      '#ff0000',
    );
    assert.strictEqual(
      (shown as unknown as { props: { caretColor?: string } }).props.caretColor,
      '#ff0000',
    );
    // and what is drawn over the <pre> is its green text, none of it red
    const at = (node as unknown as { abs: { x: number; y: number } }).abs;
    const count = async (id: string) => {
      const box = boxOf(el, id);
      const px = await pixelsIn(result.ctx, {
        x: at.x + box.x,
        y: at.y + box.y,
        width: Math.round(box.width),
        height: Math.round(box.height),
      });
      let red = 0;
      let green = 0;
      for (let i = 0; i < px.length; i += 4) {
        if (px[i] > 160 && px[i + 1] < 80) red += 1;
        if (px[i + 1] > 160 && px[i] < 80) green += 1;
      }
      return { red, green };
    };
    await waitFor(async () => {
      const ed = await count('ed');
      assert.strictEqual(ed.red, 0, "the field's text is not drawn");
      assert.ok(ed.green > 20, "the <pre>'s is");
      assert.ok((await count('shown')).red > 20, 'a field with no fill is');
    });
  },
);

metric(
  "a styled text area hands its widget the multiple its line-height comes to, as the document's text is set at it",
  async () => {
    // a code editor's <textarea> lies over the <pre> it highlights, the two
    // in one `line-height`: its caret and selection are on the <pre>'s lines
    // only where its lines are as far apart (react-x11 spaces a field's
    // lines by its `lineHeight`)
    const { node } = await render(
      '<style>body{margin:0} textarea,input{margin:0;border:0;padding:0;' +
        'background:none;font:16px monospace}</style>' +
        '<textarea id="lined" style="line-height:23px">a\nb\nc</textarea>' +
        '<textarea id="plain">a</textarea>' +
        '<input id="field" style="line-height:23px">',
    );
    const el = view(node);
    const rects = (
      el as unknown as {
        _controls: {
          element: { attribs: Record<string, string> };
          bare?: { lineHeight?: number } | null;
        }[];
      }
    )._controls;
    const rectOf = (id: string) =>
      rects.find((r) => r.element.attribs.id === id)!;
    const box = boxOf(el, 'lined') as unknown as {
      style: Parameters<typeof widgetLineHeight>[1];
    };
    const fonts = (node as unknown as { app: { fonts: FontsLike } }).app.fonts;
    const multiple = widgetLineHeight(fonts, box.style)!;
    // its own lines are a whole number of pixels in the document, which the
    // widget's own are not
    const normal = widgetLineHeight(fonts, {
      ...box.style,
      lineHeight: 'normal',
      lineHeightIsLength: false,
    });
    assert.ok(multiple > 1, `23px is more than 16px monospace's own line`);
    assert.strictEqual(rectOf('lined').bare?.lineHeight, multiple);
    assert.strictEqual(rectOf('plain').bare?.lineHeight, normal, 'normal');
    assert.strictEqual(
      rectOf('field').bare?.lineHeight,
      undefined,
      "a one-line field's line is its widget's",
    );
    const [lined, plain] = screen.all((n) => n.kind === 'textarea');
    assert.strictEqual(
      (lined as unknown as { style: { lineHeight?: number } }).style.lineHeight,
      multiple,
    );
    assert.strictEqual(
      (plain as unknown as { style: { lineHeight?: number } }).style.lineHeight,
      normal,
    );
    // and the widget's lines are the page's 23px apart (react-x11 2.56.1)
    const lines = (
      lined as unknown as {
        _valueLayout(): { lines: { y: number }[] };
      }
    )._valueLayout().lines;
    assert.strictEqual(lines.length, 3);
    for (let i = 1; i < lines.length; i += 1) {
      const pitch = lines[i].y - lines[i - 1].y;
      assert.ok(Math.abs(pitch - 23) < 0.01, `line ${i} is ${pitch} below`);
    }
  },
);

test("a text field's widget is set in its element's text-align and direction", async () => {
  // A field or a text area the page aligned had its text at the start, and
  // one in a right-to-left page read left to right: neither was handed to
  // core's widget, which reads both (WPT's trailing-space-and-text-alignment).
  await render(
    '<style>textarea,input{margin:0}</style>' +
      '<input id="r" style="text-align:right">' +
      '<textarea id="c" style="text-align:center"></textarea>' +
      '<input id="s" dir="rtl" style="text-align:justify">',
  );
  await waitFor(() =>
    assert.strictEqual(screen.all((n) => n.kind === 'textarea').length, 1),
  );
  type Styled = { style: { textAlign?: string; direction?: string } };
  const [right, start] = screen.all(
    (n) => n.kind === 'textinput',
  ) as unknown as Styled[];
  const [centre] = screen.all(
    (n) => n.kind === 'textarea',
  ) as unknown as Styled[];
  assert.strictEqual(right.style.textAlign, 'right');
  assert.strictEqual(right.style.direction, 'ltr');
  assert.strictEqual(centre.style.textAlign, 'center');
  // `justify` fills no last line, so it is the widget's own start
  assert.strictEqual(start.style.textAlign, undefined);
  assert.strictEqual(start.style.direction, 'rtl');
});

metric(
  "a right-to-left field's lines are as wide as its box, and start at its right edge",
  async () => {
    // Core keeps two pixels at the right of such a field for its caret, and
    // the widget of one the page drew was its content box, so a text area
    // three letters wide held two a line (WPT's
    // trailing-space-and-text-alignment-rtl-001)
    const { node } = await render(
      '<style>textarea,input{border:1px solid;padding:0;margin:0;' +
        // a pixel past the letters, since core's box is whole pixels
        'direction:rtl;font:40px/1 sans-serif;width:calc(3ch + 1px)}</style>' +
        '<textarea id="a">000 0</textarea><input id="i" value="00">',
    );
    await waitFor(() =>
      assert.strictEqual(screen.all((n) => n.kind === 'textarea').length, 1),
    );
    type Rect = { x: number; y: number; width: number };
    type Field = { textRangeRects(from: number, to: number): Rect[] };
    const drawn = (kind: string, to: number) =>
      (
        screen.all((n) => n.kind === kind)[0] as unknown as Field
      ).textRangeRects(0, to);
    const right = (id: string) => {
      const box = boxOf(view(node), id);
      return box.x + box.width - 1;
    };
    const line = drawn('textarea', 3);
    assert.strictEqual(line.length, 1, 'three letters on one line');
    for (const [rect, id] of [
      [line[0], 'a'],
      [drawn('textinput', 2)[0], 'i'],
    ] as const) {
      const at = node.abs.x + right(id);
      assert.ok(
        Math.abs(rect.x + rect.width - at) < 1,
        `#${id}'s text ends at ${rect.x + rect.width}, its box at ${at}`,
      );
    }
  },
);

test("a text field's widget cuts its line in its element's text-overflow mark", async () => {
  // Core's field draws a value or a placeholder wider than it cut in a mark
  // while nobody edits it, from its `textOverflow`, which no field was
  // handed (WPT's input-text-overflow-ellipsis.html)
  await render(
    '<input id="e" style="text-overflow:ellipsis" value="a b c d">' +
      '<input id="s" style=\'text-overflow:"[..]"\' placeholder="a b">' +
      '<input id="c" value="a b c d">',
  );
  await waitFor(() =>
    assert.strictEqual(screen.all((n) => n.kind === 'textinput').length, 3),
  );
  type Styled = { style: { textOverflow?: string } };
  const [ellipsis, string, clip] = screen.all(
    (n) => n.kind === 'textinput',
  ) as unknown as Styled[];
  assert.strictEqual(ellipsis.style.textOverflow, 'ellipsis');
  assert.strictEqual(string.style.textOverflow, '"[..]"');
  assert.strictEqual(clip.style.textOverflow, undefined);
});

test("a text area's widget keeps its lines unwrapped where its white space says, and cuts them in its text-overflow mark", async () => {
  // A text area's widget wrapped every line whatever `white-space` said,
  // and core cuts a line in its mark only where it does not wrap (WPT's
  // text-overflow-string-in-textarea-*, text-overflow-in-textarea)
  await render(
    '<textarea style=\'text-overflow:"[..]"\' wrap="off">a b c d</textarea>' +
      '<textarea style="white-space:nowrap;text-overflow:ellipsis">a b</textarea>' +
      '<textarea>a b c d</textarea>',
  );
  await waitFor(() =>
    assert.strictEqual(screen.all((n) => n.kind === 'textarea').length, 3),
  );
  type Styled = { style: { textOverflow?: string; textWrap?: string } };
  const [off, nowrap, plain] = screen.all(
    (n) => n.kind === 'textarea',
  ) as unknown as Styled[];
  assert.deepStrictEqual(
    [off.style.textWrap, off.style.textOverflow],
    ['nowrap', '"[..]"'],
  );
  assert.deepStrictEqual(
    [nowrap.style.textWrap, nowrap.style.textOverflow],
    ['nowrap', 'ellipsis'],
  );
  assert.deepStrictEqual(
    [plain.style.textWrap, plain.style.textOverflow],
    [undefined, undefined],
  );
});

test("a text area's widget is handed its justify, its break-spaces and the bars it may draw", async () => {
  // It set a justified text area at the start, hung the spaces a line of
  // `break-spaces` ends on, and drew both its bars or neither (WPT's
  // textarea-break-spaces-001 and textarea-pre-wrap-014).
  await render(
    '<textarea style="text-align:justify;white-space:break-spaces;overflow-wrap:normal">a b</textarea>' +
      '<textarea style="overflow-y:hidden">a b</textarea>' +
      '<textarea style="overflow-x:clip;overflow-y:hidden">a b</textarea>' +
      '<textarea style="overflow-x:hidden">a b</textarea>' +
      '<textarea style="scrollbar-width:none">a b</textarea>' +
      '<textarea>a b</textarea><input style="text-align:justify">',
  );
  await waitFor(() =>
    assert.strictEqual(screen.all((n) => n.kind === 'textarea').length, 6),
  );
  type Handed = {
    props: { scrollbar?: unknown };
    style: {
      textAlign?: string;
      whiteSpaceCollapse?: string;
      overflowWrap?: string;
    };
  };
  const all = screen.all((n) => n.kind === 'textarea') as unknown as Handed[];
  assert.deepStrictEqual(
    all.map((n) => [
      n.style.textAlign,
      n.style.whiteSpaceCollapse,
      n.props.scrollbar,
    ]),
    [
      ['justify', 'break-spaces', undefined],
      [undefined, undefined, 'x'],
      [undefined, undefined, false],
      [undefined, undefined, 'y'],
      [undefined, undefined, false],
      [undefined, undefined, undefined],
    ],
  );
  assert.deepStrictEqual(
    [all[0].style.overflowWrap, all[1].style.overflowWrap],
    ['normal', undefined],
  );
  const [input] = screen.all(
    (n) => n.kind === 'textinput',
  ) as unknown as Handed[];
  assert.strictEqual(input.style.textAlign, undefined, 'one line fills none');
});

test("a page's scrollLeft scrolls a text area's widget, whose line scrolled to its end is cut by no mark", async () => {
  // WPT's text-overflow-string-in-textarea-scrolled and textarea-text-
  // overflow-ellipsis-scroll: a text area's box scrolls nothing, so the
  // page's scrollLeft reached no widget, and its line stayed cut in its
  // mark at the end the page had scrolled to
  const page = await scriptedPage(
    '<style>textarea { width: 100px; white-space: nowrap; text-overflow: ellipsis }</style>' +
      '<textarea id="s">0123456789012345678901234567890123456789</textarea>' +
      '<textarea id="k">0123456789012345678901234567890123456789</textarea><script>' +
      'requestAnimationFrame(() => {' +
      '  const s = document.getElementById("s");' +
      '  s.scrollLeft = s.scrollWidth;' +
      '  console.log("done");' +
      '});</script>',
  );
  await page.until('done');
  type Area = { _scrollX: number };
  const scrolled = () =>
    (screen.all((n) => n.kind === 'textarea') as unknown as Area[]).map(
      (n) => n._scrollX > 0,
    );
  await waitFor(() => assert.deepStrictEqual(scrolled(), [true, false]));
  page.result.unmount();
});

test("a text area's own scroll is told to the page, a script's once", async () => {
  // Its widget scrolled and the page heard nothing, so a code editor's
  // highlighted copy stayed where it was under the text being scrolled.
  const page = await scriptedPage(
    '<style>textarea { width: 120px; height: 40px }</style><textarea id="t">' +
      Array.from({ length: 40 }, (_, i) => `line ${i}`).join('\n') +
      '</textarea><script>' +
      'const t = document.getElementById("t");' +
      't.addEventListener("scroll", () => console.log("at " + Math.round(t.scrollTop)));' +
      'requestAnimationFrame(() => { t.scrollTop = 100; console.log("ready"); });' +
      '</script>',
  );
  await page.until('ready');
  assert.strictEqual(await page.until('at '), '100');
  const [area] = screen.all((n) => n.kind === 'textarea') as unknown as {
    scrollBy(by: number): void;
  }[];
  area.scrollBy(50);
  assert.strictEqual(await page.until('at 150'), '');
  page.result.unmount();
});

test('a focused text area stays where a page scrolls it, away from its caret', async () => {
  // the widget went back to its caret at every paint before react-x11 3.17.0
  // (react-x11#1146), so a page's scroll of a field being edited, and the
  // user's wheel, did nothing
  const page = await scriptedPage(
    '<style>textarea { width: 120px; height: 40px }</style><textarea id="t">' +
      Array.from({ length: 40 }, (_, i) => `line ${i}`).join('\n') +
      '</textarea><script>' +
      'const t = document.getElementById("t");' +
      'const frame = () => new Promise((go) => requestAnimationFrame(() => setTimeout(go)));' +
      '(async () => {' +
      '  await frame();' +
      '  t.focus(); t.setSelectionRange(0, 0);' +
      '  await frame(); await frame();' +
      '  const at = [];' +
      '  t.scrollTop = 100;' +
      // each paints the field again
      '  for (const color of ["red", "blue", "green"]) {' +
      '    t.style.color = color; await frame(); await frame();' +
      '    at.push(Math.round(t.scrollTop));' +
      '  }' +
      '  console.log("done " + at.join() + " " + (document.activeElement === t));' +
      '})();</script>',
  );
  assert.strictEqual(await page.until('done'), '100,100,100 true');
  page.result.unmount();
});

test("a page reads how far a field's widget has scrolled, from where its text starts", async () => {
  // its box scrolls nothing, so both read 0 however far the user or the page
  // had gone, and a page lays its highlights behind a field by them (WPT's
  // text-input-scroll-on-blur)
  const page = await scriptedPage(
    '<style>input, textarea { width: 80px; height: 40px }' +
      ' .r { direction: rtl } .v { writing-mode: vertical-rl }</style>' +
      ['', 'r', 'v'].map((c) => `<input class="${c}">`).join('') +
      `<textarea>${'one two three four '.repeat(9)}</textarea>` +
      '<input value="ab"><script>' +
      'const all = [...document.querySelectorAll("input,textarea")];' +
      'const turn = () => new Promise((go) => requestAnimationFrame(() => setTimeout(go)));' +
      'const say = (el) => [el.scrollLeft, el.scrollTop].map((n) => Math.sign(n)).join();' +
      '(async () => {' +
      '  await turn();' +
      '  const out = [];' +
      '  for (const el of all) {' +
      '    if (el.localName === "input" && !el.value) el.value = (el.className === "r" ? "\u05d0\u05d1\u05d2" : "very").repeat(12);' +
      '    el.focus();' +
      // the caret at the end, which a move of it scrolls the field to
      '    el.setSelectionRange(999, 999);' +
      '    if (el.localName !== "input") { el.scrollTop = 30; out.push("t" + Math.round(el.scrollTop)); }' +
      '    await turn(); await turn();' +
      '    out.push(say(el));' +
      '    el.blur(); await turn(); await turn();' +
      '    if (el.localName === "input") out.push(say(el));' +
      '  }' +
      '  console.log("done " + out.join(" "));' +
      '})();</script>',
  );
  assert.strictEqual(
    await page.until('done'),
    '1,0 0,0 -1,0 0,0 0,1 0,0 t30 0,1 0,0 0,0',
  );
  page.result.unmount();
});

metric(
  "a field the page only rounded or recoloured takes Chrome's edges",
  async () => {
    // What a browser draws a field in once its native look is off is its UA
    // sheet's edges, and a page that sets one border property builds on the
    // rest: Chrome's text field is a 2px inset border round 1px of padding
    // above and below and 2px beside, on the field's ground, 21px tall round
    // a 15px line of Arial at 13.33px; a text area's border is 1px and solid
    // round 2px, and a select's 1px with none. Those were the palette
    // frame's to draw, and a field with only a radius or only a border
    // colour was bare text on the page, with no frame at all. The checkables
    // have none of them, styled or not.
    const { result, node } = await render(
      '<style>html{background:#00ff00} body{margin:0} div{margin:0 0 4px}' +
        ' .f{font-family:sans-serif;font-size:16px}</style>' +
        '<div class="f" id="line">x</div><div id="ground" ' +
        'style="background-color:Field;height:4px"></div>' +
        '<div><input class="f" id="radius" style="border-radius:6px"></div>' +
        '<div><input class="f" id="red" style="border-color:#ff0000"></div>' +
        '<div><textarea class="f" id="area" style="border-radius:6px">' +
        '</textarea></div>' +
        '<div><select class="f" id="pick" style="border-radius:6px">' +
        '<option>One</option></select></div>' +
        '<div><input type="checkbox" id="check" style="border-radius:6px">' +
        '<input type="radio" id="radio" style="border-radius:6px">' +
        '<input type="checkbox" id="check0"><input type="radio" id="radio0">' +
        '</div>',
    );
    const el = view(node);
    const rects = (
      el as unknown as {
        _controls: {
          element: { attribs: Record<string, string> };
          bare?: { height: number } | null;
        }[];
      }
    )._controls;
    const rectOf = (id: string) =>
      rects.find((r) => r.element.attribs.id === id)!;
    type Edged = {
      padTop: number;
      padLeft: number;
      borderTop: number;
      borderLeft: number;
      style: {
        borderTopStyle: string;
        borderTopColor: string;
        backgroundColor: string;
        borderRadius: number[];
      };
    };
    const edges = (id: string) => {
      const box = boxOf(el, id) as unknown as Edged;
      return [
        box.borderTop,
        box.borderLeft,
        box.style.borderTopStyle,
        box.padTop,
        box.padLeft,
        box.style.backgroundColor,
        box.style.borderRadius[0],
      ];
    };
    const field = (boxOf(el, 'ground') as unknown as Edged).style
      .backgroundColor;
    for (const id of ['radius', 'red']) {
      assert.ok(rectOf(id).bare, `${id}: bare`);
    }
    assert.deepStrictEqual(edges('radius'), [2, 2, 'inset', 1, 2, field, 6]);
    assert.deepStrictEqual(edges('red'), [2, 2, 'inset', 1, 2, field, 0]);
    assert.strictEqual(
      (boxOf(el, 'red') as unknown as Edged).style.borderTopColor,
      '#ff0000',
    );
    // its line of text, as tall as the text's own line beside it
    const line = Math.round(boxOf(el, 'line').height);
    assert.strictEqual(
      boxOf(el, 'radius').height,
      line + 6,
      'a line and edges',
    );
    assert.strictEqual(rectOf('radius').bare!.height, line, 'and inside them');
    assert.ok(rectOf('area').bare, 'a text area: bare');
    assert.deepStrictEqual(edges('area'), [1, 1, 'solid', 2, 2, field, 6]);
    assert.ok(rectOf('pick').bare, 'a select: bare');
    assert.deepStrictEqual(edges('pick'), [1, 1, 'solid', 0, 0, field, 6]);
    for (const [id, plain] of [
      ['check', 'check0'],
      ['radio', 'radio0'],
    ]) {
      assert.ok(!rectOf(id).bare, `${id}: the widget's`);
      assert.deepStrictEqual(
        edges(id).slice(0, 2).concat(edges(id).slice(3, 5)),
        [0, 0, 0, 0],
        `${id}: no edges`,
      );
      assert.strictEqual(boxOf(el, id).width, boxOf(el, plain).width, id);
      assert.strictEqual(boxOf(el, id).height, boxOf(el, plain).height, id);
    }
    // the rounded field's corner is the page, past its border's curve, and
    // its sides are the border, the top and the left in the shadow of the
    // bottom and the right
    const at = (node as unknown as { abs: { x: number; y: number } }).abs;
    const box = boxOf(el, 'radius');
    const px = (x: number, y: number) =>
      pixelAt(result.ctx, at.x + box.x + x, at.y + box.y + y);
    await waitFor(async () => {
      const [r, g, b] = await px(0, 0);
      assert.ok(
        g > 200 && r < 60 && b < 60,
        `the page in the corner: ${r},${g},${b}`,
      );
      const left = await px(1, box.height / 2);
      const right = await px(box.width - 2, box.height / 2);
      const grey = (p: number[]) =>
        Math.abs(p[0] - p[1]) < 30 && Math.abs(p[1] - p[2]) < 30;
      assert.ok(grey(left) && grey(right), `the border: ${left}, ${right}`);
      assert.ok(left[1] < right[1], `in shadow: ${left} by ${right}`);
    });
  },
);

metric(
  'a field that takes a border colour on focus keeps a border, in it',
  async () => {
    // `input:focus { outline: none; border-color: … }` on a field the page
    // otherwise left alone is the commonest focus style there is. The
    // colour takes the native look off while the field is focused, and in
    // Chrome what shows is its 2px inset border in that colour. The
    // palette's frame went with the look and nothing came in its place, so
    // the field lost its frame as it took the focus.
    const { result, node } = await render(
      '<style>body{margin:0;background:#ffffff}' +
        ' .q:focus{outline:none;border-color:#0000ff}</style>' +
        '<input class="q" id="q" placeholder="q">',
    );
    const el = view(node);
    const rects = () =>
      (
        el as unknown as {
          _controls: {
            element: { attribs: Record<string, string> };
            bare?: object | null;
          }[];
        }
      )._controls;
    assert.ok(!rects()[0].bare, "the palette's field until it is focused");
    const input = screen.getByPlaceholder('q') as DrawnNode;
    await act(async () => {
      input.focus();
    });
    assert.strictEqual(el.focusedElement, findById(el.document, 'q'));
    assert.ok(rects()[0].bare, "the page's once it is");
    const at = (node as unknown as { abs: { x: number; y: number } }).abs;
    const box = boxOf(el, 'q');
    assert.strictEqual(
      (box as unknown as { borderLeft: number }).borderLeft,
      2,
      'a 2px border',
    );
    await waitFor(async () => {
      for (const [x, y] of [
        [0, box.height / 2],
        [box.width - 1, box.height / 2],
        [box.width / 2, 0],
        [box.width / 2, box.height - 1],
      ]) {
        const [r, g, b] = await pixelAt(
          result.ctx,
          at.x + box.x + x,
          at.y + box.y + y,
        );
        assert.ok(
          b > 120 && r < 60 && g < 60,
          `blue at ${x},${y}: ${r},${g},${b}`,
        );
      }
    });
    assert.strictEqual(el.focusedElement, findById(el.document, 'q'), 'kept');
  },
);

metric("a select the page styled is the page's to draw", async () => {
  // A `<select>` was the palette's framed dropdown whatever the page did to
  // it, inside the page's padding: melbcss.com's, a background and 8px of
  // padding, came out 64px tall and white-framed where Chrome draws a 34px
  // box in the page's card colour. It is a field like the others now: the
  // document draws its box, and core's `<Select>` goes bare in the content
  // box, restyled through its slots so its value and its arrow are in the
  // element's colour — the arrow left out at `appearance: none`, where the
  // page draws its own.
  const { countPixels } = await import('react-x11/test');
  const { result, node } = await render(
    '<style>body{margin:0}select{display:block;margin:0;width:200px}' +
      '.own{padding:5px;border:10px solid #00ff00;background:#0000ff;' +
      'color:#ff0000;font-size:20px}</style>' +
      '<select id="own" class="own"><option>Wide option</option></select>' +
      '<select id="none" class="own" style="appearance:none">' +
      '<option>x</option></select>' +
      '<select id="plain"><option>y</option></select>',
  );
  const el = view(node);
  const rects = (
    el as unknown as {
      _controls: {
        element: { attribs: Record<string, string> };
        bare?: { chevron?: boolean } | null;
      }[];
    }
  )._controls;
  const rectOf = (id: string) =>
    rects.find((r) => r.element.attribs.id === id)!;
  assert.strictEqual(rectOf('own').bare?.chevron, true, 'bare, with an arrow');
  assert.strictEqual(rectOf('none').bare?.chevron, false, 'bare, no arrow');
  assert.ok(!rectOf('plain').bare, 'a select left alone keeps the frame');

  const own = boxOf(el, 'own');
  assert.strictEqual(
    own.height,
    Math.round(20 * 1.35) + 2 * 5 + 2 * 10,
    'its line of text, and the padding and border around it: no chrome',
  );
  const at = (el as unknown as { abs: { x: number; y: number } }).abs;
  const [trigger] = screen.getAllByRole('combobox') as unknown as {
    abs: Record<string, number>;
  }[];
  assert.deepStrictEqual(
    [trigger.abs.x - at.x, trigger.abs.y - at.y, trigger.abs.width],
    [15, 15, 170],
    "bare in the content box, which a border box's width holds, as Blink's",
  );

  const content = (id: string, from: number, width: number) => {
    const box = boxOf(el, id);
    return {
      x: at.x + box.x + 15 + from,
      y: at.y + box.y + 15,
      width,
      height: box.height - 30,
    };
  };
  const red = (id: string, from: number, width: number) =>
    countPixels(result.ctx, content(id, from, width), '#ff0000', 60);
  await waitFor(async () => {
    assert.ok((await red('own', 0, 100)) > 20, "the value, in the page's ink");
    assert.ok((await red('own', 146, 24)) > 4, 'the arrow, in it too');
    const [r, g, b] = await pixelAt(
      result.ctx,
      at.x + own.x + 15 + 120,
      at.y + own.y + own.height / 2,
    );
    assert.ok(
      b > 200 && r < 60 && g < 60,
      `the page's fill, not the palette's, under the trigger: ${r},${g},${b}`,
    );
  });
  assert.strictEqual(await red('none', 146, 24), 0, 'no arrow');
});

metric(
  'a select the page styled is as wide as its widest option and the room its arrow takes',
  async () => {
    // Its text set in its font, and Blink's 1.6em for the arrow, which
    // holds core's chevron and the gaps beside the spacer before it. Read
    // as a count of letters, a drop-down cut its own label short.
    const { node } = await render(
      '<style>select{margin:0;border:1px solid;padding:0;font-size:20px}' +
        '</style><select id="s"><option>x</option><option>Drop-down</option>' +
        '</select><select id="n" style="appearance:none">' +
        '<option>Drop-down</option></select>',
    );
    const el = view(node);
    const fonts = (
      el as unknown as {
        _fonts(): {
          layout(runs: object[], style: object, o: object): { width: number };
        };
      }
    )._fonts();
    const style = edgesOf(boxOf(el, 's')).style as unknown as {
      fontFamily: string;
      fontWeight: number;
      fontStretch: number;
    };
    const run = {
      family: style.fontFamily,
      size: 20,
      weight: style.fontWeight,
      style: 'normal',
      stretch: style.fontStretch,
    };
    const text = fonts.layout([{ text: 'Drop-down', ...run }], run, {}).width;
    assert.strictEqual(boxOf(el, 's').width - 2, Math.ceil(text + 20 * 1.6));
    assert.strictEqual(boxOf(el, 'n').width - 2, Math.ceil(text), 'no arrow');
  },
);

metric(
  'a select the page left alone draws its text in the colour the page gave it',
  async () => {
    // A browser draws a select's text in its `color`, whatever its look:
    // WPT's select-sizing-001 hides it with `transparent`, and the palette's
    // widget drew it in the palette's ink all the same. One whose colour is
    // its field's text, as the UA sheet gives it, keeps the palette's ink
    const { countPixels } = await import('react-x11/test');
    const { result, node } = await render(
      '<style>body{margin:0}select{display:block;margin:0;width:200px}</style>' +
        '<select id="red" style="color:#ff0000"><option>WWWWWWWW</option></select>' +
        '<select id="clear" style="color:transparent"><option>WWWWWWWW</option>' +
        '</select><select id="plain"><option>WWWWWWWW</option></select>',
    );
    const el = view(node);
    const at = (el as unknown as { abs: { x: number; y: number } }).abs;
    const caption = (id: string) => {
      const box = boxOf(el, id);
      return {
        x: at.x + box.x + 4,
        y: at.y + box.y + 4,
        width: 120,
        height: box.height - 8,
      };
    };
    await waitFor(async () => {
      assert.ok(
        (await countPixels(result.ctx, caption('red'), '#ff0000', 60)) > 20,
        "its text in the page's red",
      );
    });
    // the palette's ink, the field text the UA sheet gives a select
    const text = rgbaOf(
      el.computedStyle(findById(el.document, 'plain')!)!.color,
    )!;
    const ink = text.slice(0, 3).map((c) => Math.round(c * 255)) as [
      number,
      number,
      number,
    ];
    assert.strictEqual(
      await countPixels(result.ctx, caption('clear'), ink, 60),
      0,
      'none of it, where it is transparent',
    );
    assert.ok(
      (await countPixels(result.ctx, caption('plain'), ink, 60)) > 20,
      "the palette's, where the page set none",
    );
  },
);

metric(
  "a select's list is the platform's menu where the backend has one, styled or not",
  async () => {
    // Safari and Chrome on macOS drop an NSMenu from every <select>: the
    // page's CSS restyles the box and not the list. Core's <Select> keeps a
    // drawn menu under a drawn trigger unless it is asked for the platform's
    // (`nativeMenu`), and a select the page styled gets the drawn trigger, so
    // the document asks: a styled select drops the platform's menu at the
    // size the page set, and a plain one drops it too. The seam is stubbed
    // here, since the harness's X server has no menu of its own to drop.
    const element = (source: string) =>
      h(
        'box',
        { style: { width: 400, flexDirection: 'column' } },
        h(Html, { source, partial: false, 'data-testname': 'doc' }),
      );
    const source =
      '<style>body{margin:0}select{display:block;width:200px}' +
      '.own{padding:5px;border:2px solid #000;background:#eee;font-size:20px}' +
      '</style>' +
      '<select id="plain"><option>one</option><option>two</option></select>' +
      '<select id="own" class="own"><option>alpha</option>' +
      '<option selected>beta</option><option>gamma</option></select>';
    const result = await renderX11(element(source), {
      width: 440,
      height: 300,
      fonts: FONTS!,
    });
    const menus: {
      spec: {
        items: { id: number; title: string }[];
        selected?: number;
        fontSize?: number;
      };
      answer: (id: number | null) => void;
    }[] = [];
    Object.assign(result.app, {
      nativePopUpMenus: true,
      popUpMenu: (
        _wnd: unknown,
        spec: (typeof menus)[number]['spec'],
        answer: (id: number | null) => void,
      ) => {
        menus.push({ spec, answer });
        return () => {};
      },
    });
    // the seam is read as a widget renders, so render with it in place
    await act(() => result.rerender(element(source)));
    const [plain, own] = screen.getAllByRole('combobox') as DrawnNode[];
    const open = async (trigger: DrawnNode) => {
      await act(async () => {
        fireEvent.mouseDown(trigger);
        fireEvent.mouseUp(trigger);
      });
      await act();
    };

    await open(own);
    assert.strictEqual(
      menus.length,
      1,
      "the styled select drops the platform's menu",
    );
    assert.deepStrictEqual(
      menus[0].spec.items.map((i) => i.title),
      ['alpha', 'beta', 'gamma'],
    );
    assert.strictEqual(
      menus[0].spec.selected,
      2,
      'the selected option over it',
    );
    assert.strictEqual(
      Math.round(menus[0].spec.fontSize ?? 0),
      20,
      "at the size the page set the select's text in",
    );
    await act(() => menus[0].answer(3));
    const el = view(screen.getByTestName('doc') as DrawnNode);
    const gamma = findById(el.document, 'own')?.children.filter(
      (c) => (c as { name?: string }).name === 'option',
    )[2] as { attribs: Record<string, string> } | undefined;
    assert.ok(gamma && 'selected' in gamma.attribs, "the pick is the select's");

    await open(plain);
    assert.strictEqual(
      menus.length,
      2,
      'and so does a select the page left alone',
    );
  },
);

test("a drop-down at its native look sets no line-height of the page's, and one the page draws is as tall as its line-height", async () => {
  // Blink's theme computes a native drop-down's `line-height` to
  // `normal` (WPT's select-1-line-height.html), and one at
  // `appearance: none` is as tall as the line it sets
  // (select-1-block-size-001.html): it was its font's line whatever
  const { node } = await render(
    '<style>select{line-height:100px}' +
      '.none{appearance:none;border:0;padding:0}</style>' +
      '<div><select id="native"><option>a</option></select></div>' +
      '<div><select id="plain" style="line-height:normal"><option>a</option>' +
      '</select></div>' +
      '<div><select id="drawn" class="none"><option>a</option></select></div>' +
      '<div><select id="empty" class="none"></select></div>',
  );
  const el = view(node);
  const line = (id: string) =>
    el.computedStyle(findById(el.document, id)!)?.['line-height'];
  assert.strictEqual(line('native'), 'normal');
  assert.strictEqual(boxOf(el, 'native').height, boxOf(el, 'plain').height);
  assert.strictEqual(line('drawn'), '100px', "the page's is its own");
  assert.strictEqual(boxOf(el, 'drawn').height, 100, 'a line tall');
  assert.strictEqual(boxOf(el, 'empty').height, 100, 'with no option too');
});

test("a select's menu is its :open, dropped by a press or a script, and restyled in place", async () => {
  // HTML's `:open` matches a drop-down `<select>` whose menu is down
  // (16.6.1), which a page styles its arrow by and a script drops with
  // `showPicker()`. The menu is core's `<Select>`'s, held as the document
  // says where core's select takes `open` and tells `onOpenChange`: on a
  // core before that, the widget keeps its menu to itself, `:open` says
  // nothing of it and a script drops none — which this holds it to there,
  // so the test runs on either.
  const { node } = await render(
    '<style>select:open{color:#ff0000}select:closed{color:#0000ff}</style>' +
      '<select id="s"><option>one</option><option>two</option></select>' +
      '<select id="m" multiple><option>one</option></select>',
  );
  const el = view(node);
  const [trigger] = screen.getAllByRole('combobox') as DrawnNode[];
  const holds = !('onOpenChange' in (trigger as unknown as Props).props);
  const select = findById(el.document, 's')!;
  const style = (id: string) =>
    (boxOf(el, id) as unknown as { style: { color: string } }).style;
  const menu = () =>
    (trigger.children as DrawnNode[]).find(
      (c) => (c as unknown as { isWindow?: boolean }).isWindow,
    ) ?? null;
  const [red, blue] = [parseColor('#ff0000'), parseColor('#0000ff')];
  const box = boxOf(el, 's');
  assert.strictEqual(style('s').color, blue, 'a drop-down shut is :closed');
  assert.ok(
    ![red, blue].includes(style('m').color),
    'a list box has no picker to open or shut',
  );

  await act(() => fireEvent.mouseDown(trigger));
  await act(() => fireEvent.mouseUp(trigger));
  await act();
  assert.ok(menu(), 'the press drops the menu');
  assert.strictEqual(
    style('s').color,
    holds ? red : blue,
    holds ? 'and the select is :open' : 'which an older core keeps to itself',
  );
  assert.strictEqual(boxOf(el, 's'), box, 'restyled in place, no build');

  await act(() => fireEvent.key(XK_ESCAPE));
  await act();
  assert.strictEqual(menu(), null, 'Escape takes it up');
  assert.strictEqual(style('s').color, blue, 'and it is shut');

  const forms = el.interactive!;
  assert.strictEqual(
    forms.showPicker(findById(el.document, 'm')!),
    false,
    'a list box drops nothing',
  );
  assert.strictEqual(forms.showPicker(select), holds, "a script's drops it");
  await act();
  assert.strictEqual(!!menu(), holds);
  assert.strictEqual(style('s').color, holds ? red : blue);
  assert.strictEqual(boxOf(el, 's'), box, 'in place again');
});

test('a form control or a frame keeps its height when only its width is set', async () => {
  // Only an image has an intrinsic ratio (CSS 2.1 10.3.2). A control's size
  // and a frame's 300 by 150 are defaults, and a text field set to
  // `width: 100%` came out twice its height.
  const { node } = await render(
    '<input id="a"><input id="b" style="width:300px">' +
      '<button id="c">Go</button><button id="d" style="width:200px">Go</button>' +
      '<iframe id="e"></iframe><iframe id="f" style="height:96px"></iframe>',
  );
  const el = view(node);
  const [a, b, c, d, e, f] = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) =>
    boxOf(el, id),
  );
  assert.strictEqual(b.height, a.height, 'a text field');
  assert.strictEqual(d.height, c.height, 'a button');
  assert.strictEqual(f.width, e.width, 'a frame 96px tall is as wide');
});

test('a text area with no cols or rows, or none above 0, is 20 columns of 2 rows', async () => {
  // HTML 4.10.11's defaults (WPT's textarea-cols-rows.html): it was 30
  // columns of 3 rows
  const { node } = await render(
    '<div><textarea id="none"></textarea></div>' +
      '<div><textarea id="zero" cols="0" rows="0"></textarea></div>' +
      '<div><textarea id="bad" cols="-1" rows="x"></textarea></div>' +
      '<div><textarea id="set" cols="20" rows="2"></textarea></div>' +
      '<div><textarea id="more" cols="21" rows="3"></textarea></div>',
  );
  const el = view(node);
  const size = (id: string) => [boxOf(el, id).width, boxOf(el, id).height];
  for (const id of ['none', 'zero', 'bad']) {
    assert.deepStrictEqual(size(id), size('set'), id);
  }
  assert.ok(size('more')[0] > size('set')[0], 'a column more is wider');
  assert.ok(size('more')[1] > size('set')[1], 'and a row more taller');
});

test('field-sizing: content makes a field, a text area and a drop-down as large as what they hold, and the rest as they were', async () => {
  // Chromium's (CSS Basic UI 4, 5.1): a field is its value's width, its
  // placeholder's where it holds none, and a caret's where it shows
  // nothing; its `size`, `cols` and `rows` say nothing, and its limits hold
  // it as any box's do. `.e` draws the box, so its content box is the text.
  const { node } = await render(
    '<style>.c{field-sizing:content} .e{border:0;padding:0;background:none;font-family:sans-serif;line-height:20px}</style>' +
      '<div><input id="a" class="c e" value="Type in me"></div>' +
      '<div><input id="b" class="c e" value="Type in me, and then more"></div>' +
      '<div><input id="c" class="c e" placeholder="Type in me"></div>' +
      '<div><input id="d" class="c e" size="3" value="Type in me"></div>' +
      '<div><input id="e" class="c e"></div>' +
      '<div><input id="f" class="c e" style="min-width:30px"></div>' +
      '<div><input id="g" class="c e" style="max-width:20px" value="Type in me"></div>' +
      '<div><input id="h" class="e" value="Type in me"></div>' +
      '<div><input id="i" class="c e" type="password" value="abc"></div>' +
      '<div><textarea id="j" class="c e" cols="2" rows="7">Type in me</textarea></div>' +
      '<div><textarea id="k" class="c e">Type in me\nand more</textarea></div>' +
      '<div><textarea id="l" class="c e"></textarea></div>' +
      '<div style="width:60px"><textarea id="m" class="c e" style="width:100%">Type in me, and then a lot more than fits</textarea></div>' +
      '<div><textarea id="n" class="c e" style="max-height:60px">1\n2\n3\n4\n5</textarea></div>' +
      '<div><select id="o" class="c"><option>a</option><option>Type in me, and then more</option></select></div>' +
      '<div><select id="p" class="c"><option>a</option><option selected>Type in me, and then more</option></select></div>' +
      '<div><select id="q"><option>a</option><option>Type in me, and then more</option></select></div>' +
      '<div><input id="r" type="checkbox" class="c"><input id="s" type="checkbox"></div>',
  );
  const el = view(node);
  const box = (id: string) => boxOf(el, id);
  const [a, b, c, d, e, f, g, h, i] = 'abcdefghi'.split('').map(box);
  assert.ok(a.width > 0 && a.width < b.width, 'as wide as its value');
  assert.strictEqual(c.width, a.width, 'its placeholder where it holds none');
  assert.strictEqual(d.width, a.width, 'whatever its size');
  assert.strictEqual(e.width, 1, 'a caret where it shows nothing');
  assert.strictEqual(f.width, 30, 'held to its least width');
  assert.strictEqual(g.width, 20, 'and to its greatest');
  assert.ok(h.width > a.width, 'and fixed, its size');
  assert.ok(i.width > 0 && i.width < a.width, "a password's bullets");
  assert.strictEqual(a.height, h.height, 'a field is a line tall either way');

  const [j, k, l, m, n] = 'jklmn'.split('').map(box);
  assert.strictEqual(j.width, a.width, "a text area's text, whatever its cols");
  assert.strictEqual(j.height, 20, 'and its rows');
  assert.strictEqual(k.height, 40, 'as tall as its lines');
  assert.strictEqual(l.width, 1, 'and a caret where it shows nothing');
  assert.strictEqual(l.height, 20, 'a line tall');
  assert.strictEqual(m.width, 60);
  assert.ok(
    m.height >= 40 && m.height % 20 === 0,
    `its lines wrapped where it is narrower than they are: ${m.height}`,
  );
  assert.strictEqual(n.height, 60, 'held to its greatest height');

  const [o, p, q] = 'opq'.split('').map(box);
  assert.ok(o.width < p.width, 'a drop-down is as wide as the option it shows');
  assert.ok(p.width <= q.width, 'and not its widest');
  assert.strictEqual(box('r').width, box('s').width, 'a box is its size');
});

test("field-sizing: content sets a placeholder in its ::placeholder's font, and shows a list box's every row", async () => {
  // Chromium's (WPT's field-sizing-input-text.html, field-sizing-select.html):
  // a field showing its placeholder is as wide as the placeholder set in
  // its own font, and as tall as a line of whichever font is the larger;
  // a list box sized by its content shows each of its rows, whatever its
  // `size`, and with none of them is no row tall.
  const { node } = await render(
    '<style>.c{field-sizing:content;border:0;padding:0;background:none;' +
      'font-family:sans-serif} .big{font-size:20px} ' +
      '.big::placeholder{font-size:40px} .small{font-size:32px} ' +
      '.small::placeholder{font-size:16px}</style>' +
      '<div><input id="big" class="c big" placeholder="foo bar"></div>' +
      '<div><input id="bigNone" class="c big"></div>' +
      '<div><input id="bigSame" class="c big" style="font-size:40px"></div>' +
      '<div><input id="small" class="c small" placeholder="foo bar"></div>' +
      '<div><input id="smallNone" class="c small"></div>' +
      '<div><input id="plain" class="c" style="font-size:16px" ' +
      'placeholder="foo bar"></div>' +
      '<div><textarea id="area" class="c big" placeholder="foo bar">' +
      '</textarea></div>' +
      '<div><select id="list" multiple style="field-sizing:content">' +
      '<option>a</option><option>b</option><option>c</option></select>' +
      '<select id="one" multiple style="field-sizing:content">' +
      '<option>a</option></select>' +
      '<select id="none" size="4" style="field-sizing:content"></select>' +
      '<select id="fixed" size="4"></select></div>',
  );
  const el = view(node);
  const box = (id: string) => boxOf(el, id);
  assert.ok(box('big').height > box('bigNone').height, 'a taller placeholder');
  assert.strictEqual(box('big').height, box('bigSame').height, 'its line');
  assert.strictEqual(box('small').height, box('smallNone').height);
  assert.ok(
    box('big').width > box('plain').width * 2,
    `wider in its larger font: ${box('big').width} and ${box('plain').width}`,
  );
  assert.ok(box('area').height > box('bigNone').height, 'a text area too');
  assert.ok(box('list').height > box('one').height, 'a list box its rows');
  assert.ok(box('none').height < box('fixed').height, 'and not its size');
});

test("a text area scrolls what it holds: a line where it is empty, its placeholder's lines, and a placeholder kept whole past its side", async () => {
  // WPT's textarea-scrollheight-empty.html, textarea-placeholder-scroll.html
  // and placeholder-scroll.html: its scrolling area is its editor's, which
  // its box, holding nothing the layout knows of, cannot say
  const tenLines = Array.from({ length: 10 }, (_, i) => `line${i}`).join(
    '&#10;',
  );
  const { node } = await render(
    '<style>.nw::placeholder{white-space:nowrap}</style>' +
      '<div><textarea id="flat" style="height:1px"></textarea>' +
      '<textarea id="one" rows="1"></textarea></div>' +
      `<div><textarea id="tall" rows="2" placeholder="${tenLines}"></textarea>` +
      '<textarea id="short" rows="2" placeholder="one line"></textarea></div>' +
      '<div><textarea id="kept" class="nw" ' +
      'placeholder="something very very very very long"></textarea>' +
      '<textarea id="wraps" ' +
      'placeholder="something very very very very long"></textarea>' +
      '<input id="field" class="nw" ' +
      'placeholder="something very very very very long"></div>',
  );
  const el = view(node);
  const box = (id: string) => el.clientBoxOf(findById(el.document, id)!)!;
  assert.strictEqual(box('flat').height, 1, 'a pixel tall');
  assert.strictEqual(
    box('flat').scrollHeight,
    box('one').scrollHeight,
    'and a line to scroll',
  );
  assert.strictEqual(box('one').scrollHeight, box('one').height, 'its line');
  assert.ok(
    box('tall').scrollHeight > box('tall').height,
    `ten lines in two: ${box('tall').scrollHeight} in ${box('tall').height}`,
  );
  assert.strictEqual(box('short').scrollHeight, box('short').height);
  assert.ok(
    box('kept').scrollWidth > box('kept').width,
    `kept whole: ${box('kept').scrollWidth} in ${box('kept').width}`,
  );
  assert.strictEqual(box('wraps').scrollWidth, box('wraps').width, 'wraps');
  assert.strictEqual(
    box('field').scrollWidth,
    box('field').width,
    'a field scrolls nothing for it',
  );
});

metric(
  'a field field-sizing: content sizes takes the size of what is typed in it, a script sets and the option chosen',
  async () => {
    type Internals = {
      setControlValue(el: unknown, value: string | boolean): boolean;
    };
    let handle: ReturnType<typeof useHtmlHandle> | null = null;
    function Form() {
      handle = useHtmlHandle();
      return h(Html, {
        source:
          '<style>.c{field-sizing:content} .e{border:0;padding:0;background:none;line-height:20px}</style>' +
          '<div id="far">far</div>' +
          '<div><input id="a" class="c e" placeholder="x"></div>' +
          '<div><textarea id="b" class="c e" placeholder="y" style="max-height:60px"></textarea></div>' +
          '<div><select id="s" class="c"><option value="a">a</option><option value="b">Type in me, and then more</option></select></div>',
        partial: false,
        ref: handle.ref,
      });
    }
    await renderX11(
      h('box', { style: { width: 400, flexDirection: 'column' } }, h(Form)),
      { width: 440, height: 300, fonts: FONTS! },
    );
    await act();
    const el = screen.all((n) => n.kind === 'htmlview')[0] as HtmlViewNode;
    const by = (id: string) => findById(handle!.document, id)!;
    const far = () =>
      (
        el as unknown as {
          _firstBoxesOf(t: unknown): Map<unknown, LaidBox>;
          _tree: unknown;
        }
      )
        ._firstBoxesOf((el as unknown as { _tree: unknown })._tree)
        .get(by('far'));
    const kept = far();
    const field = screen.getByPlaceholder('x') as DrawnNode;
    const was = boxOf(el, 'a').width;
    await userEvent.type(field, 'hello there');
    await act();
    const typed = boxOf(el, 'a').width;
    assert.ok(typed > was, `wider for what was typed: ${was} to ${typed}`);
    assert.ok(far() === kept, 'in place: no box was built for it');
    const widget = (field as unknown as { abs: { width: number } }).abs.width;
    assert.strictEqual(widget, typed, 'and its widget with it');

    const area = screen.all((n) => n.kind === 'textarea')[0] as DrawnNode;
    assert.strictEqual(boxOf(el, 'b').height, 20);
    await userEvent.type(area, 'one\ntwo');
    await act();
    assert.strictEqual(boxOf(el, 'b').height, 40, 'a line taller a line');
    await userEvent.type(area, '\nthree\nfour\nfive', { skipClick: true });
    await act();
    assert.strictEqual(boxOf(el, 'b').height, 60, 'up to its greatest height');

    await act(async () => {
      (handle as unknown as Internals).setControlValue(by('a'), 'x');
    });
    await act();
    assert.ok(boxOf(el, 'a').width < typed, "a script's value");

    const shown = boxOf(el, 's').width;
    await act(async () => {
      (handle as unknown as Internals).setControlValue(by('s'), 'b');
    });
    await act();
    assert.ok(boxOf(el, 's').width > shown, 'the option a drop-down shows');
  },
);

test("what styles a control is an author's value the cascade leaves it, by name, and appearance by the one that wins", async () => {
  // CSS UI 4's list (7.2.1), cascaded: a `revert` takes the author's value
  // back and a `revert-layer` its own layer's, and any value left counts,
  // whatever it is. `menulist-button` is a drop-down's look without its
  // native one, and `auto` to anything else.
  const { node } = await render(
    '<style>@layer a { #layered { background-color: red } }' +
      '@layer b { #layered { background-color: revert-layer } }' +
      '@layer a { #alone { border-top-color: revert-layer } }' +
      '@layer a { #back { border-top-color: red } }' +
      '#back { border-top-color: revert }</style>' +
      '<input id="plain">' +
      '<input id="reverted" style="background-color: revert">' +
      '<input id="layered"><input id="alone"><input id="back">' +
      '<input id="written" style="border-top-width: 2px">' +
      '<input id="logical" style="border-inline-start-color: currentcolor">' +
      '<input id="image" style="border-image-repeat: stretch">' +
      '<input id="corner" style="border-end-start-radius: 0px">' +
      '<input id="position" style="background-position-x: 0%">' +
      '<input id="repeat" style="background-repeat: repeat">' +
      '<select id="menulist" style="appearance: menulist-button">' +
      '<option>a</select>' +
      '<select id="dropdown"><option>a</select>' +
      '<input id="field" style="appearance: menulist-button">',
  );
  const el = view(node);
  const styled = (id: string) => edgesOf(boxOf(el, id)).style.styledControl;
  assert.deepStrictEqual(
    [
      'plain',
      'reverted',
      'layered',
      'alone',
      'back',
      'written',
      'logical',
      'image',
      'corner',
      'position',
      'repeat',
      'menulist',
      'dropdown',
      'field',
    ].filter(styled),
    [
      'layered',
      'written',
      'logical',
      'image',
      'corner',
      'position',
      'menulist',
    ],
  );
  const rects = (
    el as unknown as {
      _controls: {
        element: { attribs: Record<string, string> };
        bare?: { chevron?: boolean } | null;
      }[];
    }
  )._controls;
  const menulist = rects.find((r) => r.element.attribs.id === 'menulist');
  assert.strictEqual(menulist?.bare?.chevron, true, 'its arrow on a bare box');
});

test("a control the palette draws reads the web's border and ground, and the size its box has", async () => {
  // The palette's chrome takes a field's border and ground away, so the box
  // is the widget's size. A page reads the web's, which it writes back
  // where it copies a style and where a test of CSS UI 4's list does: read
  // as the palette's, a control written back drew neither look. Its padding,
  // width and height are what its box has, so a page that writes those back
  // keeps the control the size it is, as it would in a browser.
  const page = (style = (_: string) => '') =>
    `<input id="field" value="x" style="${style('field')}">` +
    `<textarea id="area" style="${style('area')}"></textarea>` +
    `<button id="go" style="${style('go')}">Go</button>`;
  const { node } = await render(page());
  const el = view(node);
  const read = (id: string) =>
    el.computedStyle(boxOf(el, id).el as unknown as Element)!;
  const edges = (id: string) =>
    ['border-top-width', 'border-top-style', 'border-top-left-radius'].map(
      (prop) => read(id)[prop],
    );
  assert.deepStrictEqual(edges('field'), ['2px', 'inset', '0px']);
  assert.deepStrictEqual(edges('area'), ['1px', 'solid', '0px']);
  assert.deepStrictEqual(edges('go'), ['2px', 'outset', '0px']);
  assert.notStrictEqual(read('field')['background-color'], 'rgba(0, 0, 0, 0)');
  assert.strictEqual(
    edgesOf(boxOf(el, 'field')).style.styledControl,
    false,
    'the palette draws it',
  );
  const kept = ['width', 'height', 'padding-top', 'padding-left'];
  const sizes = (of: typeof el) =>
    ['field', 'area', 'go'].map((id) => {
      // to a hundredth: a length reads to three places, as Chrome's does
      const box = boxOf(of, id);
      return [id, Math.round(box.width * 100), Math.round(box.height * 100)];
    });
  const before = sizes(el);
  const written = Object.fromEntries(
    ['field', 'area', 'go'].map((id) => [
      id,
      kept.map((prop) => `${prop}:${read(id)[prop]}`).join(';'),
    ]),
  );
  cleanup();
  const again = await render(page((id) => written[id]));
  assert.deepStrictEqual(
    sizes(view(again.node)),
    before,
    'its size and padding, written back, keep its box',
  );
});

test('an option shows its label, or its text where it has none, as one line whatever it holds', async () => {
  // HTML 4.10.10, an option's label, which a list box's row and a
  // drop-down box's menu show (15.5.15): an empty `label` is none, and one
  // in another namespace no `label` at all; a `<br>` in an option breaks
  // no line
  const { node } = await render(
    '<select id="s" size="5"><option id="a" label="Label">Text</option>' +
      '<option id="b" label="">Text</option>' +
      '<option id="c">a<br>b</option>' +
      '<optgroup label="g"><option id="d" label="In">Out</option></optgroup>' +
      '</select>',
  );
  const el = view(node);
  // the text it draws, which a list box's rows are, selectable or not
  const text = drawnText(el);
  const shown = (id: string) =>
    linesOf(el, id)
      .map((line) =>
        line.texts.map((t) => text.slice(t.textStart, t.textEnd)).join(''),
      )
      .join('|');
  assert.strictEqual(shown('a'), 'Label', 'its label');
  assert.strictEqual(shown('b'), 'Text', 'an empty one is its text');
  assert.strictEqual(shown('c'), 'ab', 'on one line');
  assert.strictEqual(shown('d'), 'In', 'and in an optgroup, its label');
  // what a drop-down box's menu shows
  const option = boxOf(el, 'a').el as unknown as Element;
  assert.strictEqual(optionShown(option), 'Label');
  ATTRIBUTE_SPACES.set(option, new Map([['label', 'http://example.com/']]));
  assert.strictEqual(optionShown(option), 'Text', 'one in a namespace is none');
});

test("a list box sits on the bottom of the text beside it unless the page's vertical-align says otherwise", async () => {
  // Blink's sheet gives a list box `vertical-align: text-bottom` as a user
  // agent's rule, which a page's own overrides. It was set over the
  // cascade, whatever the page said, so a list box under layout
  // containment, aligned `baseline` by the page, sat on the bottom of the
  // text and not on its own bottom margin edge
  // (css-contain/contain-layout-baseline-005.html)
  const { node } = await render(
    '<select id="multiple" multiple><option>a</select>' +
      '<select id="sized" size="3"><option>a</select>' +
      '<select id="one" size="1"><option>a</select>' +
      '<select id="page" multiple style="vertical-align:baseline">' +
      '<option>a</select>',
  );
  const el = view(node);
  const align = (id: string) =>
    el.computedStyle(findById(el.document, id)!)?.['vertical-align'];
  assert.strictEqual(align('multiple'), 'text-bottom');
  assert.strictEqual(align('sized'), 'text-bottom');
  assert.strictEqual(
    align('one'),
    'baseline',
    'a drop-down box is no list box',
  );
  assert.strictEqual(align('page'), 'baseline', "the page's own");
});

metric(
  'a select with multiple or a size is a list box the document draws, its options selected by a press',
  async () => {
    // HTML draws one as a box of rows (15.5.17): no widget, its options
    // the document's, as many rows tall as its size says, and none selected
    // until one is pressed. Drawn as a drop-down box, it showed nothing.
    const changes: [string | undefined, unknown][] = [];
    await renderX11(
      h(
        'box',
        { style: { width: 400, flexDirection: 'column' } },
        h(Html, {
          source:
            '<style>body{margin:0}select{font-size:16px;line-height:18px;' +
            'border:1px solid}</style>' +
            '<select id="few" size="3"><option id="one">one' +
            '<option id="two">two<option>three<option>four</select>' +
            '<select id="many" multiple><option id="a">a<option id="b">b' +
            '<option id="c">c<option id="d">d</select>',
          partial: false,
          onControlChange: (
            el: { attribs: Record<string, string> },
            v: unknown,
          ) => void changes.push([el.attribs.id, v]),
          'data-testname': 'doc',
        }),
      ),
      { width: 440, height: 200, fonts: FONTS! },
    );
    const el = view(screen.getByTestName('doc') as DrawnNode);
    const tree = (el as unknown as { _tree: { controls: unknown[] } })._tree;
    assert.strictEqual(tree.controls.length, 0, 'no widget');
    const row = Math.max(18, 16 * 1.2) + 1;
    assert.strictEqual(boxOf(el, 'few').height, 3 * row + 2, 'three rows');
    assert.strictEqual(boxOf(el, 'many').height, 4 * row + 2, 'four rows');
    const selected = (...ids: string[]) =>
      ids.filter((id) => boxOf(el, id).el!.attribs.selected !== undefined);
    assert.deepStrictEqual(selected('one', 'a'), [], 'none until pressed');
    assert.deepStrictEqual(
      selectedOptions(boxOf(el, 'few').el as unknown as Element),
      [],
      'and none by default, as a drop-down box has',
    );
    const target = el as unknown as DrawnNode;
    const press = async (
      id: string,
      modifiers: ('Control' | 'Shift')[] = [],
    ) => {
      const b = boxOf(el, id);
      const dx = b.x + b.width / 2 - target.abs.width / 2;
      const dy = b.y + b.height / 2 - target.abs.height / 2;
      await act(async () => {
        fireEvent.mouseDown(target, { dx, dy, modifiers });
        fireEvent.mouseUp(target, { dx, dy, modifiers });
      });
    };
    await press('two');
    assert.deepStrictEqual(changes, [['few', 'two']]);
    await press('one');
    assert.deepStrictEqual(selected('one', 'two'), ['one'], 'one at a time');
    await press('a');
    await press('c', ['Control']);
    assert.deepStrictEqual(selected('a', 'b', 'c', 'd'), ['a', 'c']);
    await press('c', ['Control']);
    assert.deepStrictEqual(selected('a', 'b', 'c', 'd'), ['a'], 'toggled');
    // from the one last pressed, as Chrome runs it: a Ctrl-press is one
    await press('d', ['Shift']);
    assert.deepStrictEqual(selected('a', 'b', 'c', 'd'), ['c', 'd']);
    await press('b');
    assert.deepStrictEqual(selected('a', 'b', 'c', 'd'), ['b'], 'and alone');
  },
);

metric(
  "a vertical list box's rows go across: as many wide as its size, and scrolled that way",
  async () => {
    // It was as many rows tall and scrolled down, whichever way its rows
    // went (WPT's select-size-scrolling-and-sizing, select-multiple-scrolling)
    const options = Array.from(
      { length: 9 },
      (_, i) => `<option>Option ${i + 1}`,
    ).join('');
    const { node } = await render(
      '<style>body{margin:0}select{font:16px/18px sans-serif;display:block;' +
        'border:1px solid;margin:0}</style>' +
        `<select id="down" size="3">${options}</select>` +
        '<select id="lr" size="3" style="writing-mode:vertical-lr">' +
        `${options}</select>` +
        '<select id="rl" size="5" style="writing-mode:vertical-rl">' +
        `${options}</select>`,
    );
    const el = view(node);
    const row = 16 * 1.2 + 1;
    const near = (a: number, b: number, what: string) =>
      assert.ok(Math.abs(a - b) < 0.6, `${what}: ${a} and ${b}`);
    const [down, lr, rl] = ['down', 'lr', 'rl'].map((id) => boxOf(el, id));
    near(down.height, 3 * row + 2, 'three rows tall');
    near(lr.width, 3 * row + 2, 'three rows wide');
    near(rl.width, 5 * row + 2, 'five rows wide');
    near(lr.height, rl.height, 'and as long as its longest option');
    const style = (id: string) => el.computedStyle(findById(el.document, id)!)!;
    assert.strictEqual(style('lr')['overflow-x'], 'auto');
    assert.strictEqual(style('lr')['overflow-y'], 'hidden');
  },
);

metric(
  'a meter and a progress bar take their size, and draw their bar where the page styled them',
  async () => {
    // HTML's 5em and 10em by 1em, which they had none of. Left alone, each
    // is core's progress bar; styled, the document draws Chrome's primitive
    // bar, a progress bar's grey and green and a meter's gradients.
    const result = await renderX11(
      h(
        'box',
        { style: { width: 400, flexDirection: 'column' } },
        h(Html, {
          source:
            '<style>body{margin:0;font-size:16px}</style>' +
            '<meter id="m" value="0.5"></meter>' +
            '<progress id="p" value="0.5"></progress><br>' +
            '<progress id="ps" value="0.25" style="appearance:none"></progress>' +
            '<meter id="ms" value="0.9" low="0.3" high="0.6" optimum="0.1"' +
            ' style="background:none"></meter><progress id="pi"></progress>',
          partial: false,
          'data-testname': 'doc',
        }),
      ),
      { width: 440, height: 200, fonts: FONTS! },
    );
    const el = view(screen.getByTestName('doc') as DrawnNode);
    const size = (id: string) => [boxOf(el, id).width, boxOf(el, id).height];
    assert.deepStrictEqual(size('m'), [80, 16]);
    assert.deepStrictEqual(size('p'), [160, 16]);
    const gauges = Object.fromEntries(
      (
        el as unknown as {
          _controls: {
            element: { attribs: Record<string, string> };
            gauge?: { share: number | null; region?: string };
            bare?: unknown;
          }[];
        }
      )._controls.map((r) => [r.element.attribs.id, r]),
    );
    assert.deepStrictEqual(gauges.m.gauge, { share: 0.5, region: 'optimum' });
    assert.deepStrictEqual(gauges.pi.gauge, { share: null });
    assert.ok(!gauges.m.bare && gauges.ps.bare, 'a widget for the plain ones');
    assert.strictEqual(gauges.ms.gauge?.region, 'even-less-good');
    const target = el as unknown as DrawnNode;
    const at = (id: string, x: number) => {
      const b = boxOf(el, id);
      return [target.abs.x + b.x + x, target.abs.y + b.y + 8] as const;
    };
    await expectPixel(result.ctx, ...at('ps', 20), '#008000', {
      message: 'its value',
    });
    await expectPixel(result.ctx, ...at('ps', 100), '#808080', {
      message: 'its bar',
    });
    await expectPixel(result.ctx, ...at('ms', 20), '#dd4444', {
      message: "a meter's region",
    });
  },
);

metric(
  'a meter and a progress bar fill from their inline start, down the page in a vertical writing mode',
  async () => {
    // Chrome, Firefox and Safari run a gauge of a vertical writing mode
    // down the page, from the top but up `sideways-lr`, and from the far
    // end where its direction is `rtl`, across as much as down.
    const result = await renderX11(
      h(
        'box',
        { style: { width: 400, flexDirection: 'column' } },
        h(Html, {
          source:
            '<style>body{margin:0;font-size:16px}' +
            'progress{appearance:none;margin-right:8px}</style>' +
            '<progress id="h" value="0.25"></progress>' +
            '<progress id="hr" value="0.25" style="direction:rtl"></progress><br>' +
            '<progress id="v" value="0.25" style="writing-mode:vertical-rl"></progress>' +
            '<progress id="vr" value="0.25" style="writing-mode:vertical-rl;direction:rtl"></progress>' +
            '<progress id="s" value="0.25" style="writing-mode:sideways-lr"></progress>' +
            '<meter id="m" value="0.5" style="writing-mode:vertical-lr"></meter>',
          partial: false,
          'data-testname': 'doc',
        }),
      ),
      { width: 440, height: 300, fonts: FONTS! },
    );
    const el = view(screen.getByTestName('doc') as DrawnNode);
    const gauges = Object.fromEntries(
      (
        el as unknown as {
          _controls: {
            element: { attribs: Record<string, string> };
            gauge?: { flow?: string };
          }[];
        }
      )._controls.map((r) => [r.element.attribs.id, r.gauge]),
    );
    assert.strictEqual(gauges.m?.flow, 'column', "a meter's widget runs down");
    const target = el as unknown as DrawnNode;
    // a point a tenth and nine tenths of the way along each bar
    const along = (id: string, share: number) => {
      const b = boxOf(el, id);
      const down = b.height > b.width;
      return [
        target.abs.x + b.x + (down ? b.width / 2 : b.width * share),
        target.abs.y + b.y + (down ? b.height * share : b.height / 2),
      ] as const;
    };
    const ends = async (id: string, first: string, last: string) => {
      await expectPixel(result.ctx, ...along(id, 0.1), first, {
        message: `${id} at its top or left`,
      });
      await expectPixel(result.ctx, ...along(id, 0.9), last, {
        message: `${id} at its bottom or right`,
      });
    };
    await ends('h', '#008000', '#808080');
    await ends('hr', '#808080', '#008000');
    await ends('v', '#008000', '#808080');
    await ends('vr', '#808080', '#008000');
    await ends('s', '#808080', '#008000');
  },
);

metric('a colour input is a well with its colour in it', async () => {
  // Blink's 50px by 27px, its value in a swatch, whether or not the page
  // styles it: it was a text field that showed nothing.
  const result = await renderX11(
    h(
      'box',
      { style: { width: 400, flexDirection: 'column' } },
      h(Html, {
        source:
          '<style>body{margin:0}</style>' +
          '<input id="c" type="color" value="#FF8000">' +
          '<input id="d" type="color" value="nope" style="border:3px solid #0000ff">',
        partial: false,
        'data-testname': 'doc',
      }),
    ),
    { width: 440, height: 100, fonts: FONTS! },
  );
  const el = view(screen.getByTestName('doc') as DrawnNode);
  const c = boxOf(el, 'c');
  assert.deepStrictEqual([c.width, c.height], [50, 27]);
  const tree = (el as unknown as { _tree: { controls: unknown[] } })._tree;
  assert.strictEqual(tree.controls.length, 0, 'no widget');
  const target = el as unknown as DrawnNode;
  const middle = (id: string) => {
    const b = boxOf(el, id);
    return [
      target.abs.x + b.x + b.width / 2,
      target.abs.y + b.y + b.height / 2,
    ] as const;
  };
  await expectPixel(result.ctx, ...middle('c'), '#ff8000', {
    message: 'its value',
  });
  await expectPixel(result.ctx, ...middle('d'), '#000000', {
    message: 'black where it holds no colour',
  });
});

test("a file input's widget is in its content box, inside the page's edges", async () => {
  // A file input has no look of its own to give way, in any engine: its
  // border and padding are the page's, and the widget was drawn over them.
  const { node } = await render(
    '<input id="f" type="file" style="margin:0;border:4px solid red;padding:6px">',
  );
  const rects = (
    view(node) as unknown as {
      _controls: {
        x: number;
        y: number;
        bare?: { x: number; y: number } | null;
      }[];
    }
  )._controls;
  assert.ok(rects[0].bare, 'bare');
  assert.deepStrictEqual(
    [rects[0].bare!.x - rects[0].x, rects[0].bare!.y - rects[0].y],
    [10, 10],
  );
});

test("a button the page styled takes the web's UA edges, not the palette's", async () => {
  // Codex gives Wikipedia's search button its side padding and a 32px
  // min-height, and leaves the padding above and below the label to the
  // browser: Chrome's 1px fits under the minimum, and the palette's did
  // not, so the button stood taller than the field beside it and the flex
  // row stretched the field's wrapper to match. The palette's chrome is for
  // a button the page left alone; a background or a border of the page's,
  // a radius among them, or `appearance: none`, drops it, as each drops a
  // control's native look in Blink.
  await renderX11(
    h(
      ThemeProvider,
      // the palette's side padding is 0.75em, and a control's text is at
      // the theme's size, not the document's
      {
        value: { paddingY: 7, borderWidth: 3, radius: 5, fontSize: 16 },
      } as Record<string, unknown>,
      h(
        'box',
        { style: { width: 600, flexDirection: 'column' } },
        h(Html, {
          source:
            '<button id="plain">Go</button>' +
            '<button id="colored" style="color:red;cursor:default">Go</button>' +
            '<button id="codex" style="border-width:1px;border-style:solid;' +
            'padding-left:11px;padding-right:11px;min-height:32px">Go</button>' +
            '<button id="filled" style="background:#eee">Go</button>' +
            '<button id="round" style="border-radius:0">Go</button>' +
            '<button id="bare" style="appearance:none">Go</button>' +
            // a reset the page takes back: the value that wins counts
            '<button id="back" style="appearance:none;appearance:auto">' +
            'Go</button>',
          partial: false,
          'data-testname': 'doc',
        }),
      ),
    ),
    FONTS
      ? { width: 640, height: 200, fonts: FONTS }
      : { backend: 'mock' as const },
  );
  const el = view(screen.getByTestName('doc') as DrawnNode);
  const edges = (id: string) => {
    const box = edgesOf(boxOf(el, id));
    return [box.padTop, box.padLeft, box.borderLeft, box.style.borderRadius[0]];
  };
  assert.deepStrictEqual(edges('plain'), [7, 12, 3, 5], "the palette's");
  assert.deepStrictEqual(
    edges('colored'),
    [7, 12, 3, 5],
    'its colour and cursor are not its chrome',
  );
  assert.deepStrictEqual(edges('codex'), [1, 11, 1, 0], "Chrome's above");
  assert.strictEqual(boxOf(el, 'codex').height, 32, 'its minimum holds it');
  assert.deepStrictEqual(edges('filled'), [1, 6, 2, 0], "Chrome's all round");
  assert.deepStrictEqual(edges('round'), [1, 6, 2, 0], 'a radius is a border');
  assert.deepStrictEqual(edges('bare'), [1, 6, 2, 0], 'and so is appearance');
  assert.deepStrictEqual(edges('back'), [7, 12, 3, 5], 'where it wins');
});

metric("a button's content is centred down a box taller than it", async () => {
  // HTML 15.5.5: a button's content is in an anonymous box of its own, a
  // formatting context, which is "centered vertically" where it "does not
  // overflow in the vertical axis". Blink moves the children down by half
  // the room left, and by none where there is less than none
  // (`AlignBlockContent`). nextjs.org's sidebar pickers are 60px buttons
  // around 36px of content, which sat at the top of the padding, 4px
  // higher than in a browser.
  const { node } = await render(
    '<style>body{margin:0;font:16px/20px sans-serif}' +
      'button{box-sizing:border-box;margin:0;padding:8px;border:1px solid;' +
      'font:16px/20px sans-serif} .c{width:36px;height:36px}</style>' +
      '<div><button id="tall" style="height:60px">' +
      '<span><div id="tall-c" class="c"></div></span></button></div>' +
      '<div><button id="least" style="min-height:60px">' +
      '<div id="least-c" class="c"></div></button></div>' +
      // safe: what overflows the box starts at its top, as in any box
      '<div><button id="short" style="height:30px">' +
      '<div id="short-c" class="c"></div></button></div>' +
      // margins are the content's, in the formatting context it is: they
      // are centred with it, and none collapses through the button
      '<div><button id="block" style="display:block;height:100px;padding:0;' +
      'border:0"><div id="block-c" class="c" style="margin:10px 0"></div>' +
      '</button></div>' +
      // a float is content too
      '<div><button id="float" style="width:100px;height:60px">' +
      '<div id="float-c" style="float:left;width:20px;height:20px"></div>' +
      '</button></div>' +
      // a line of text, as a label is
      '<div><button id="text" style="height:60px">Go</button></div>' +
      // an absolute box with no offsets is where the flow would have put
      // it: in a button with nothing else, at the middle
      '<div><button id="static" style="width:100px;height:60px;' +
      'position:relative"><div id="static-c" style="position:absolute;' +
      'width:10px;height:10px"></div></button></div>' +
      // a button that is a flex box has no such box: its content is
      // where its own alignment puts it
      '<div><button id="flex" style="display:flex;align-items:flex-start;' +
      'height:60px"><div id="flex-c" class="c"></div></button></div>',
    300,
  );
  const el = view(node);
  const down = (id: string) => boxOf(el, `${id}-c`).y - boxOf(el, id).y;
  // the content box is 42px of the 60: 3 above the 36 and 3 below
  assert.strictEqual(down('tall'), 9 + 3, 'in a height');
  assert.strictEqual(down('least'), 9 + 3, 'in a least height');
  assert.strictEqual(down('short'), 9, 'at the top of a box too short');
  assert.strictEqual(down('block'), 22 + 10, 'its margins with it');
  assert.strictEqual(down('float'), 9 + 11, 'a float');
  assert.strictEqual(down('static'), 9 + 21, 'a static position');
  assert.strictEqual(down('flex'), 9, 'not in a flex box');
  const [line] = linesOf(el, 'text');
  assert.strictEqual(line.height, 20, 'a line of its own line height');
  assert.strictEqual(line.y - boxOf(el, 'text').y, 9 + 11, 'a label');
});

test('a button stretched to a height centres its content in it', async () => {
  // The height a flex box or a grid stretches its item to, and the one
  // two offsets leave an absolute box, are given to the box after its
  // layout: the content is centred in the height the box came to, as in
  // one it set. A toolbar's button as tall as the field beside it kept
  // its icon at the top.
  const { node } = await render(
    '<style>body{margin:0}' +
      'button{box-sizing:border-box;margin:0;padding:8px;border:1px solid}' +
      '.c{width:36px;height:36px}</style>' +
      '<div style="display:flex;height:80px"><button id="flex">' +
      '<div id="flex-c" class="c"></div></button></div>' +
      '<div style="display:grid;height:80px"><button id="grid">' +
      '<div id="grid-c" class="c"></div></button></div>' +
      '<div style="position:relative;height:80px">' +
      '<button id="abs" style="position:absolute;top:0;bottom:0">' +
      '<div id="abs-c" class="c"></div></button></div>',
    300,
  );
  const el = view(node);
  for (const id of ['flex', 'grid', 'abs']) {
    const button = boxOf(el, id);
    assert.strictEqual(button.height, 80, `${id}: stretched`);
    // 62px of content box around 36
    assert.strictEqual(boxOf(el, `${id}-c`).y - button.y, 9 + 13, id);
  }
});

test("a control's text keeps none of the spacing, line height, case or indent around it", async () => {
  // HTML's rendering section, 15.3.10. melbcss.com's buttons sit in a body
  // of `line-height: 1.5`, and inherited it: each was half a line taller
  // than Chrome's.
  const { node } = await render(
    '<button id="c">Go</button>' +
      '<div style="line-height:3;letter-spacing:5px;word-spacing:9px;' +
      'text-transform:uppercase;text-indent:40px">' +
      '<button id="a">Go on</button>' +
      '<button id="b" style="line-height:3">Go on</button></div>' +
      '<button id="d">Go on</button>',
  );
  const el = view(node);
  const size = (id: string) => [boxOf(el, id).width, boxOf(el, id).height];
  assert.deepStrictEqual(size('a'), size('d'), 'as it would be anywhere');
  assert.ok(boxOf(el, 'c').width < boxOf(el, 'd').width, 'a wider label');
  assert.ok(
    boxOf(el, 'b').height > boxOf(el, 'a').height,
    'a line height of its own is still its own',
  );
});

test('a block-level button is as wide as its content, not as its containing block', async () => {
  // HTML's rendering section, button layout (15.5.3): "If the computed
  // value of 'inline-size' is 'auto', then the used value is the
  // fit-content inline size" — a button set `display: block`, to stand on
  // a line of its own, is no wider for it, where a block fills its
  // containing block. Blink leaves `<button>` out of the boxes whose
  // `auto` stretches (`ShouldBlockContainerChildStretchAutoInlineSize`),
  // whatever it is inside: a flex box and a grid too.
  const button = (id: string, style: string, width = 36) =>
    `<button id="${id}" style="${style}">` +
    `<div style="width:${width}px;height:36px"></div></button>`;
  const { node } = await render(
    '<style>body{margin:0}' +
      'button{box-sizing:border-box;margin:0;padding:8px;border:1px solid}' +
      '.cb{width:300px;position:relative}</style>' +
      '<div class="cb">' +
      button('block', 'display:block') +
      button('root', 'display:flow-root') +
      button('flex', 'display:flex') +
      button('grid', 'display:grid') +
      button('item', 'display:list-item') +
      // within its limits, and a width of its own is its own
      button('least', 'display:block;min-width:120px') +
      button('half', 'display:block;min-width:50%') +
      button('most', 'display:block;max-width:40px') +
      button('set', 'display:block;width:100%') +
      button('content', 'display:block;box-sizing:content-box') +
      // no wider than the room its margins leave, where its content can
      // be narrower: a label that wraps
      '<button id="long" style="display:block;margin:0 20px">' +
      '<span style="display:inline-block;width:100px;height:9px"></span> '.repeat(
        4,
      ) +
      '</button>' +
      // and `auto` margins have the room its content leaves to share
      button('middle', 'display:block;margin:0 auto') +
      button('end', 'display:block;margin-left:auto') +
      '</div>' +
      '<div class="cb" dir="rtl">' +
      button('rtl', 'display:block') +
      '</div>' +
      // HTML's `align` sets the blocks in it, as it sets a table
      '<div class="cb" align="center">' +
      button('aligned', 'display:block') +
      '</div>' +
      // nor beside a float, where it stands as a formatting context does
      '<div class="cb" style="overflow:hidden">' +
      '<div style="float:left;width:100px;height:60px"></div>' +
      button('beside', 'display:block') +
      '</div>' +
      // in a shrink-to-fit box it is no wider than its own content either
      '<div class="cb"><div id="float" style="float:left">' +
      button('floated', 'display:block') +
      '<div style="width:200px;height:9px"></div></div></div>' +
      // A flex box and a grid size their items, and stretch them; two
      // offsets stretch an absolute one between them, as Blink has it.
      '<div class="cb" style="display:flex;flex-direction:column">' +
      button('column', '') +
      '</div>' +
      '<div class="cb" style="display:grid">' +
      button('cell', '') +
      '</div>' +
      '<div class="cb" style="height:60px">' +
      button('between', 'position:absolute;left:10px;right:10px') +
      '</div>',
    300,
  );
  const el = view(node);
  const width = (id: string) => boxOf(el, id).width;
  // 36px of content, 8px of padding and 1px of border either side
  for (const id of ['block', 'root', 'flex', 'grid', 'item']) {
    assert.strictEqual(width(id), 54, `display of #${id}`);
    assert.strictEqual(boxOf(el, id).x, 0, `#${id} at the start`);
  }
  assert.strictEqual(width('least'), 120, 'a least width');
  assert.strictEqual(width('half'), 150, 'a least width of a percentage');
  assert.strictEqual(width('most'), 40, 'a greatest width');
  assert.strictEqual(width('set'), 300, 'a width of its own');
  assert.strictEqual(width('content'), 54, 'a content box');
  assert.strictEqual(width('long'), 260, 'the room its margins leave');
  assert.strictEqual(boxOf(el, 'long').x, 20, 'inside its margins');
  assert.strictEqual(boxOf(el, 'middle').x, 123, 'auto margins centre it');
  assert.strictEqual(boxOf(el, 'end').x, 246, 'and one puts it at the end');
  assert.strictEqual(boxOf(el, 'rtl').x, 246, 'the start of a line of rtl');
  assert.strictEqual(boxOf(el, 'aligned').x, 123, 'align="center"');
  assert.deepStrictEqual(
    [boxOf(el, 'beside').x, width('beside')],
    [100, 54],
    'beside a float',
  );
  assert.strictEqual(width('float'), 200, 'a float around it');
  assert.strictEqual(width('floated'), 54, 'and the button in it');
  assert.strictEqual(width('column'), 300, 'a flex item is stretched');
  assert.strictEqual(width('cell'), 300, 'a grid item is stretched');
  assert.strictEqual(width('between'), 280, 'and a box between two offsets');
});

metric(
  'a block-level button with a label is as wide as the label',
  async () => {
    const { node } = await render(
      '<style>body{margin:0}button{margin:0}</style>' +
        '<div style="width:300px">' +
        '<button id="line">Save changes</button>' +
        '<button id="block" style="display:block">Save changes</button>' +
        '<button id="table" style="display:table">Save changes</button>' +
        '<button id="bare" style="display:block;appearance:none">' +
        'Save changes</button>' +
        '<button id="empty" style="display:block"></button>' +
        '</div>',
      300,
    );
    const el = view(node);
    const line = boxOf(el, 'line');
    assert.ok(line.width > 40 && line.width < 200, `a label: ${line.width}`);
    assert.strictEqual(boxOf(el, 'block').width, line.width, 'a block');
    assert.strictEqual(boxOf(el, 'table').width, line.width, 'a table');
    // taking the palette's look off does not make it a block like any other
    const bare = boxOf(el, 'bare');
    assert.ok(bare.width > 40 && bare.width < 200, `bare: ${bare.width}`);
    const empty = boxOf(el, 'empty');
    const edges = edgesOf(empty);
    assert.strictEqual(
      empty.width,
      edges.padLeft + edges.padRight + 2 * edges.borderLeft,
      'its edges alone',
    );
  },
);

metric(
  'a button set display: inline is an inline-block, and a table or a list item a block',
  async () => {
    // Button layout again: a `display` "such that the outer display type is
    // 'inline'" behaves as `inline-block`, and anything else but a flex box
    // or a grid as `flow-root`. Chrome computes `inline-block` for `inline`
    // and `inline-table`, and `block` for `table` and `list-item`. Left an
    // inline box, a button around a block was broken in two around it: as
    // wide as the line, its height and its padding on nothing, and its
    // borders drawn above and below the line. A block, its content is
    // centred in it as any button's is.
    const { node } = await render(
      '<style>body{margin:0;font:16px/1 sans-serif}' +
        'button{box-sizing:border-box;margin:0;padding:8px;border:1px solid;' +
        'font:16px/1 sans-serif}' +
        'i{display:inline-block;width:10px;height:10px}</style>' +
        '<div id="a" style="width:300px">' +
        '<button id="g" style="display:inline;height:60px">' +
        '<div id="c" style="width:36px;height:36px"></div></button>' +
        '<i id="i"></i></div>' +
        // one of text is the box an inline-block of it is, its sizes its own
        '<div id="b">x <button id="t" style="display:inline">Go</button> ' +
        '<button id="u" style="display:inline-block">Go</button> ' +
        '<button id="v" style="display:inline-table">Go</button> ' +
        '<button id="w" style="display:inline;width:120px;height:40px">Go' +
        '</button></div>' +
        // and an underline of the text around it is not the button's
        '<div><u>x <button id="d" style="display:inline">Go</button></u>' +
        '</div>' +
        // a list item has no marker, and a table no cell
        '<button id="l" style="display:list-item">' +
        '<div style="width:36px;height:36px"></div></button>' +
        '<button id="m" style="display:table;height:60px">' +
        '<div id="n" style="width:36px;height:36px"></div></button>',
      300,
    );
    const el = view(node);
    const a = boxOf(el, 'a');
    const g = boxOf(el, 'g');
    assert.deepStrictEqual(
      [g.x, g.y - a.y, g.width, g.height],
      [0, 0, 54, 60],
      'its height and its edges are a box of its own',
    );
    assert.strictEqual(a.height, 60, 'and the line is as tall');
    // 42px of content box around 36
    const c = boxOf(el, 'c');
    assert.deepStrictEqual(
      [c.x - g.x, c.y - g.y],
      [9, 9 + 3],
      'its content inside its edges, centred',
    );
    // beside it on its line, on the bottom of the button's content box
    const i = boxOf(el, 'i');
    assert.deepStrictEqual([i.x, i.y - a.y], [54, 60 - 9 - 10], 'on its line');
    const size = (id: string) => [boxOf(el, id).width, boxOf(el, id).height];
    assert.deepStrictEqual(size('t'), size('u'), 'a label');
    assert.deepStrictEqual(size('v'), size('u'), 'an inline table');
    assert.deepStrictEqual(size('w'), [120, 40], 'a width and a height');
    assert.strictEqual(boxOf(el, 't').y, boxOf(el, 'u').y, 'on one baseline');
    const made = (id: string) =>
      boxOf(el, id) as unknown as {
        kind: string;
        marker?: object;
        style: { display: string; underline: string | null };
      };
    assert.strictEqual(made('t').style.display, 'inline-block');
    assert.strictEqual(made('d').style.underline, null, 'no line from above');
    const l = made('l');
    assert.deepStrictEqual(
      [l.kind, l.marker ?? null, l.style.display],
      ['block', null, 'block'],
      'a list item is a block',
    );
    const m = made('m');
    assert.deepStrictEqual(
      [m.kind, m.style.display, boxOf(el, 'n').y - boxOf(el, 'm').y],
      ['block', 'block', 9 + 3],
      'and so is a table, its content centred',
    );
  },
);

metric(
  'at a display scale of 2 a form control is mounted on the box the document reserved',
  async () => {
    const { node } = await render2x('<p>Agree <input type="checkbox"></p>');
    const el = view(node);
    await act();
    const { abs } = el as unknown as DrawnNode;
    const reserved = (el as unknown as { _tree: { controls: LaidBox[] } })._tree
      .controls[0];
    assert.ok(reserved, 'the document reserved a box');
    const widget = screen.getByRole('checkbox');
    // The rect is reported in logical pixels — it becomes the widget's style —
    // so the real widget lands on the device box. Reported in device pixels
    // it sat twice as far from the origin, and twice as big.
    assert.ok(
      Math.abs(widget.abs.x - (abs.x + reserved.x)) <= 2 &&
        Math.abs(widget.abs.y - (abs.y + reserved.y)) <= 2,
      `the widget at (${widget.abs.x}, ${widget.abs.y}) sits on the reserved box at (${
        abs.x + reserved.x
      }, ${abs.y + reserved.y})`,
    );
    assert.ok(
      Math.abs(widget.abs.width - reserved.width) <= 2,
      `and is its size: ${widget.abs.width} for a ${reserved.width} box`,
    );
  },
);

metric(
  "a form control is drawn at its element's opacity, and a hidden one is not mounted",
  async () => {
    // A CSS-only dropdown lays an invisible checkbox over its label —
    // Wikipedia's language button, `opacity: 0` and as big as the label —
    // and the widget was drawn over the label regardless. A browser draws
    // it at the opacity its element and every ancestor come to, and at 0
    // not at all, while its whole box still takes the press.
    const changes: [string | undefined, unknown][] = [];
    await renderX11(
      h(
        'box',
        { style: { width: 400, flexDirection: 'column' } },
        h(Html, {
          source:
            '<style>body{margin:0}.menu{position:relative;width:160px;' +
            'height:32px}.menu input{position:absolute;top:0;left:0;' +
            'width:100%;height:100%;margin:0;opacity:0}</style>' +
            '<div class="menu"><input type="checkbox" id="c">' +
            '<label for="c">52 languages</label></div>' +
            '<div style="opacity:.5"><p style="opacity:.5">' +
            '<input type="checkbox" id="half"></p></div>' +
            '<p style="visibility:hidden"><input type="checkbox" id="h"></p>',
          partial: false,
          onControlChange: (
            el: { attribs: Record<string, string> },
            v: unknown,
          ) => void changes.push([el.attribs.id, v]),
          'data-testname': 'doc',
        }),
      ),
      { width: 440, height: 200, fonts: FONTS! },
    );
    await act();
    const widgets = screen.getAllByRole('checkbox');
    assert.strictEqual(widgets.length, 2, 'the hidden one is not mounted');
    const opacityOf = (n: DrawnNode) =>
      (n.parent as unknown as { style: { opacity?: number } }).style.opacity;
    const [menu, half] = widgets as DrawnNode[];
    assert.strictEqual(opacityOf(menu), 0, 'the menu checkbox is not seen');
    assert.strictEqual(opacityOf(half), 0.25, 'a faded one is faded twice');
    assert.deepStrictEqual(
      [menu.abs.width, menu.abs.height],
      [160, 32],
      'and it takes the whole of its box',
    );
    // a press over the label's end toggles it, as a browser's does
    const at = { x: menu.abs.x + 150, y: menu.abs.y + 16 };
    await act(async () => {
      fireEvent.mouseDown(menu, {
        dx: at.x - (menu.abs.x + menu.abs.width / 2),
        dy: at.y - (menu.abs.y + menu.abs.height / 2),
      });
      fireEvent.mouseUp(menu, {
        dx: at.x - (menu.abs.x + menu.abs.width / 2),
        dy: at.y - (menu.abs.y + menu.abs.height / 2),
      });
    });
    assert.deepStrictEqual(changes, [['c', true]]);
  },
);

metric(
  'a switch is a track with its thumb at the start of its line where it is off, and each state is a look of its own',
  async () => {
    // A checkbox with a `switch` attribute (HTML 4.10.5.1.15), which was
    // drawn as a checkbox: one off in a right-to-left line was what one
    // off in a left-to-right line was, and WPT's
    // input-checkbox-switch-states-* hold each state to a look of its own.
    const states: [string, string][] = [
      ['off', ''],
      ['on', 'checked'],
      ['offDis', 'disabled'],
      ['onDis', 'checked disabled'],
      ['rtl', 'dir=rtl'],
      ['rtlOn', 'dir=rtl checked'],
      ['rtlDis', 'dir=rtl disabled'],
      ['rtlOnDis', 'dir=rtl checked disabled'],
    ];
    const { result, node } = await render(
      '<style>body{margin:0} div{height:30px}</style>' +
        states
          .map(
            ([id, attrs]) =>
              `<div><input type=checkbox switch id=${id} ${attrs}></div>`,
          )
          .join('') +
        '<div style="height:60px"><input type=checkbox switch id=down ' +
        'style="writing-mode:vertical-lr"> <input type=checkbox switch ' +
        'id=downRtl dir=rtl style="writing-mode:vertical-lr"></div>' +
        '<div><input type=checkbox id=box></div>',
    );
    await act();
    const el = view(node);
    const at = (node as unknown as { abs: { x: number; y: number } }).abs;
    const pixels = async (id: string) => {
      const box = boxOf(el, id);
      return pixelsIn(result.ctx, {
        x: at.x + Math.round(box.x),
        y: at.y + Math.round(box.y),
        width: Math.round(box.width),
        height: Math.round(box.height),
      });
    };
    const off = boxOf(el, 'off');
    const square = boxOf(el, 'box');
    assert.ok(
      off.width > off.height * 1.5 && off.height === square.height,
      `a track along its line, as thick as a checkbox: ${off.width}x${off.height}`,
    );
    const down = boxOf(el, 'down');
    assert.deepStrictEqual(
      [down.width, down.height],
      [off.height, off.width],
      'and down it in a vertical writing mode of its own',
    );
    // where the thumb is: the lighter end of the track, which is the
    // palette's surface over its border or accent
    const thumbAt = async (id: string) => {
      const box = boxOf(el, id);
      const px = await pixels(id);
      const w = Math.round(box.width);
      const h = Math.round(box.height);
      const sum = (x: number, y: number) => {
        const i = (y * w + x) * 4;
        return px[i] + px[i + 1] + px[i + 2];
      };
      const mid = (n: number) => Math.floor(n / 2);
      if (w > h) {
        const a = sum(Math.floor(h / 2), mid(h));
        const b = sum(w - 1 - Math.floor(h / 2), mid(h));
        return a > b ? 'left' : 'right';
      }
      const a = sum(mid(w), Math.floor(w / 2));
      const b = sum(mid(w), h - 1 - Math.floor(w / 2));
      return a > b ? 'top' : 'bottom';
    };
    const sides: Record<string, string> = {};
    for (const id of [...states.map(([id]) => id), 'down', 'downRtl']) {
      sides[id] = await thumbAt(id);
    }
    assert.deepStrictEqual(sides, {
      off: 'left',
      on: 'right',
      offDis: 'left',
      onDis: 'right',
      rtl: 'right',
      rtlOn: 'left',
      rtlDis: 'right',
      rtlOnDis: 'left',
      down: 'top',
      downRtl: 'bottom',
    });
    const looks = new Map<string, string>();
    for (const [id] of states) {
      const look = Array.from(await pixels(id)).join(',');
      const same = looks.get(look);
      assert.ok(!same, `#${id} looks as #${same} does`);
      looks.set(look, id);
    }
    // a press turns it on, and a script's change turns it back
    const [widget] = screen.getAllByRole('switch') as DrawnNode[];
    assert.strictEqual(
      (widget as DrawnNode & Props).props['aria-checked'],
      false,
    );
    await act(async () => {
      fireEvent.click(widget);
    });
    await act();
    assert.strictEqual(findById(el.document, 'off')!.attribs.checked, '');
    assert.strictEqual(
      (screen.getAllByRole('switch')[0] as DrawnNode & Props).props[
        'aria-checked'
      ],
      true,
      'and the widget shows it',
    );
    assert.strictEqual(await thumbAt('off'), 'right');
  },
);

metric(
  'a box ticked restyles what tests it, and builds what is around it no more',
  async () => {
    type Internals = {
      setControlValue(el: unknown, value: string | boolean): boolean;
    };
    let handle: ReturnType<typeof useHtmlHandle> | null = null;
    function Form() {
      handle = useHtmlHandle();
      return h(Html, {
        source:
          '<style>body{margin:0} #far{height:20px} input:checked ~ .on{color:#ff0000} ' +
          'details[open] .in{color:#00aa00} select:has(option[selected][value=b]) ~ .pick{color:#0000ff}</style>' +
          '<body><div id="far">far</div>' +
          '<div><input type="checkbox" id="c"><b class="on" id="on">on</b></div>' +
          '<div><input type="radio" name="r" id="r1" checked><input type="radio" name="r" id="r2"></div>' +
          '<div><select id="s"><option value="a">a</option><option value="b">b</option></select>' +
          '<i class="pick" id="pick">p</i></div>' +
          '<details id="d"><summary id="sum">s</summary><p class="in" id="in">i</p></details></body>',
        partial: false,
        ref: handle.ref,
      });
    }
    await renderX11(
      h('box', { style: { width: 400, flexDirection: 'column' } }, h(Form)),
      { width: 440, height: 300, fonts: FONTS! },
    );
    await act();
    const node = screen.all((n) => n.kind === 'htmlview')[0] as unknown as {
      _tree: unknown;
      _firstBoxesOf(t: unknown): Map<unknown, unknown>;
      computedStyle(e: unknown): { color: string } | null;
      activate(e: unknown): boolean;
    };
    const doc = () => handle!.document;
    const by = (id: string) => findById(doc(), id)!;
    const far = () => node._firstBoxesOf(node._tree).get(by('far'));
    const box = far();
    const widgets = screen.getAllByRole('checkbox') as DrawnNode[];
    await act(async () => {
      fireEvent.click(widgets[0]);
    });
    await act();
    assert.ok(far() === box, 'a tick built what is around it');
    assert.strictEqual(node.computedStyle(by('on'))?.color, 'rgb(255, 0, 0)');
    // a script's, through the document's own handle
    await act(async () => {
      (handle as unknown as Internals).setControlValue(by('c'), false);
    });
    await act();
    assert.ok(far() === box, "a script's built what is around it");
    assert.notStrictEqual(
      node.computedStyle(by('on'))?.color,
      'rgb(255, 0, 0)',
    );
    assert.strictEqual(
      (screen.getAllByRole('checkbox')[0] as DrawnNode & Props).props[
        'aria-checked'
      ],
      false,
      'the widget shows it',
    );
    await act(async () => {
      (handle as unknown as Internals).setControlValue(by('r2'), true);
    });
    await act();
    assert.ok(far() === box, "a radio's built what is around it");
    assert.strictEqual(by('r1').attribs.checked, undefined);
    await act(async () => {
      (handle as unknown as Internals).setControlValue(by('s'), 'b');
    });
    await act();
    assert.ok(far() === box, "a menu's built what is around it");
    assert.strictEqual(node.computedStyle(by('pick'))?.color, 'rgb(0, 0, 255)');
    // and its widget shows the option chosen, which it reads as it renders:
    // a script's change rendered nothing (WPT's select-setting-value-from-
    // js-updates-visible-state)
    type Shown = {
      kind: string;
      children?: Shown[];
      textContent(): string | null;
    };
    const shown = (n: Shown): string =>
      n.kind === 'text'
        ? (n.textContent() ?? '')
        : (n.children ?? []).map(shown).join('');
    const [menu] = screen.getAllByRole('combobox') as unknown as Shown[];
    assert.strictEqual(shown(menu), 'b', 'the widget shows it');
  },
);

/** The clip each control of a document was reported with, by its id. */
function clipsOf(node: DrawnNode): Record<string, unknown> {
  const rects = (
    view(node) as unknown as {
      _controls: {
        element: { attribs: Record<string, string> };
        clip?: { x: number; y: number; width: number; height: number };
      }[];
    }
  )._controls;
  return Object.fromEntries(
    rects.map((r) => [r.element.attribs.id, r.clip ?? null]),
  );
}

/** The box a control's widget shows through: around the widget's frame and
 *  the four boxes that cut it as a pane scrolls (`cutWindows`). */
function portOf(
  widget: DrawnNode,
): DrawnNode & { style: { overflow?: string } } {
  let at = widget;
  for (let i = 0; i < 6; i += 1) at = at.parent as DrawnNode;
  return at as DrawnNode & { style: { overflow?: string } };
}

metric(
  'a control a page hides under clip: rect(0, 0, 0, 0) draws nothing and takes no press',
  async () => {
    // Radix lays a native `<select>` beside each picker it draws, for a
    // form and a screen reader: a pixel square, `overflow: hidden`, `clip:
    // rect(0, 0, 0, 0)`. `clip` leaves none of an absolute box to see (CSS
    // 2.1 11.1.2), and the document drew none of it — but the widget is
    // not the document's to draw, and nothing cut it: nextjs.org's docs
    // had a dropdown reading "Select…" beside each of their two pickers.
    const result = await renderX11(
      h(
        'box',
        { style: { width: 400, flexDirection: 'column' } },
        h(Html, {
          source:
            '<style>body{margin:0;background:#fff}</style>' +
            '<div style="height:120px"></div>' +
            '<select id="sr" aria-hidden="true" tabindex="-1" style="' +
            'position:absolute;top:61px;left:21px;border:0;width:1px;' +
            'height:1px;padding:0;margin:-1px;overflow:hidden;' +
            'clip:rect(0, 0, 0, 0);white-space:nowrap"></select>',
          partial: false,
          'data-testname': 'doc',
        }),
      ),
      { width: 440, height: 200, fonts: FONTS! },
    );
    await act();
    const node = screen.getByTestName('doc') as DrawnNode;
    const el = view(node) as unknown as DrawnNode;
    assert.deepStrictEqual(
      clipsOf(node).sr,
      { x: 20, y: 60, width: 0, height: 0 },
      'none of it shows',
    );
    // mounted all the same: a control hidden this way is still the
    // keyboard's and a screen reader's, which is what it is hidden for
    const [trigger] = screen.getAllByRole('combobox') as DrawnNode[];
    assert.ok(trigger, 'the widget is mounted');
    const port = portOf(trigger);
    assert.deepStrictEqual(
      [port.abs.width, port.abs.height, port.style.overflow],
      [0, 0, 'hidden'],
      'in a box of no area that cuts it',
    );
    const { countPixels } = await import('react-x11/test');
    const around = { x: el.abs.x, y: el.abs.y + 40, width: 200, height: 60 };
    await waitFor(async () => {
      assert.strictEqual(
        await countPixels(result.ctx, around, '#ffffff', 2),
        around.width * around.height,
        'nothing is drawn where the dropdown was',
      );
    });
    const hit = (
      result.windowNode as unknown as {
        hitTest(x: number, y: number): DrawnNode | null;
      }
    ).hitTest(el.abs.x + 30, el.abs.y + 66);
    assert.ok(hit === el, 'and a press there is the document’s');
  },
);

metric(
  'a box the document paints over a control cuts its widget to what shows, or hides it',
  async () => {
    // A menu opened over a form is painted over its fields, and a widget is
    // a node of its own over the document: drawn whole, the field and its
    // button came out over the open menu. An opaque box across the field
    // from a side takes that band off it, and one that leaves no rectangle
    // of it hides it. What is translucent, or wholly inside the field — an
    // icon a page sets in it — leaves it as it was.
    const { node } = await render(
      '<style>body{margin:0;background:#fff}' +
        'input{display:block;margin:0 0 20px;width:200px;height:40px;' +
        'box-sizing:border-box}' +
        '.over{position:absolute;left:0;width:300px;background:#fff}</style>' +
        '<input id="cut"><input id="under"><input id="tinted">' +
        '<div style="position:relative"><input id="icon">' +
        '<b style="position:absolute;top:10px;left:170px;width:20px;' +
        'height:20px;background:#000"></b></div><input id="clear">' +
        // a menu's panel over the top 30px of the first field, a card over
        // all of the second, a translucent veil over the third
        '<div class="over" style="top:0;height:30px"></div>' +
        '<div class="over" style="top:55px;height:60px"></div>' +
        '<div class="over" style="top:120px;height:40px;' +
        'background:rgba(0,0,0,.1)"></div>',
    );
    await act();
    const clips = clipsOf(node);
    assert.deepStrictEqual(clips.cut, { x: 0, y: 30, width: 200, height: 10 });
    assert.deepStrictEqual(clips.under, { x: 0, y: 60, width: 0, height: 0 });
    assert.strictEqual(clips.tinted, null, 'seen through the veil');
    assert.strictEqual(clips.icon, null, 'under its own icon');
    assert.strictEqual(clips.clear, null);
  },
);

metric(
  'a widget in a vertical flow is placed and cut where the page draws it',
  async () => {
    // its box is laid out across the page, 300px along a line that runs
    // down it: compared as laid out, it was hidden by a box 290px to the
    // right of it, and by no box over it
    const placed = async (html: string) => {
      const { node } = await render(
        '<style>body{margin:0;font:16px/20px sans-serif}' +
          'input{margin:0;vertical-align:top}' +
          'i{display:inline-block;height:300px}' +
          '.v{writing-mode:vertical-rl;height:400px}' +
          '.over{position:absolute;width:60px;height:60px;background:#fff}' +
          `</style>${html}`,
      );
      await act();
      const rect = (
        view(node) as unknown as { _controls: { x: number; y: number }[] }
      )._controls[0];
      const { c } = clipsOf(node);
      cleanup();
      return { x: Math.round(rect.x), y: Math.round(rect.y), clip: c };
    };
    const line = '<i></i><input id=c type=checkbox>';
    const free = { x: 7, y: 300, clip: null };
    const hidden = { ...free, clip: { x: 7, y: 300, width: 0, height: 0 } };
    const over = (style: string) => `<b class=over style="${style}"></b>`;
    assert.deepEqual(
      await placed(`<div class=v>${line}</div>${over('left:290px;top:0')}`),
      free,
    );
    assert.deepEqual(
      await placed(`<div class=v>${line}</div>${over('left:0;top:290px')}`),
      hidden,
    );
    // and one laid out in the flow with it
    assert.deepEqual(
      await placed(
        `<div class=v style="position:relative">${line}${over('left:0;top:290px')}</div>`,
      ),
      hidden,
    );
    // a box that clips it, narrower than the line is long
    assert.deepEqual(
      await placed(
        `<div style="overflow:hidden;width:100px"><div class=v>${line}</div></div>`,
      ),
      free,
    );
    // a horizontal block in the flow, whose turn is undone
    assert.deepEqual(
      await placed(
        '<div class=v style="width:300px"><div style="writing-mode:horizontal-tb;width:100px">' +
          '<input id=c type=checkbox></div></div>',
      ),
      { x: 200, y: 0, clip: null },
    );
  },
);

metric(
  'an inline box a negative margin pulls over the control before it hides its widget',
  async () => {
    // WPT's css-writing-modes/forms/checkbox-appearance-native-vertical-lr-
    // baseline.optional, whose label is drawn over its checkbox
    const clipWith = async (html: string, mode = 'horizontal-tb') => {
      const { node } = await render(
        '<style>body{margin:0;font:16px/20px sans-serif}input{margin:0}' +
          `div{writing-mode:${mode}}span{margin-inline-start:-30px}</style><div>${html}</div>`,
      );
      await act();
      const { c } = clipsOf(node);
      cleanup();
      return c as { width: number } | null;
    };
    const box = '<input id=c type=checkbox>';
    for (const mode of ['horizontal-tb', 'vertical-rl', 'vertical-lr']) {
      assert.equal(
        (
          await clipWith(
            `${box}<span style="background:red">Label</span>`,
            mode,
          )
        )?.width,
        0,
        mode,
      );
    }
    // not what shows it through, what is beside it, nor what it is over
    for (const html of [
      `${box}<span>Label</span>`,
      `${box}<span style="background:rgba(255,0,0,.5)">Label</span>`,
      `${box}<span style="background:red;margin:0">Label</span>`,
      `<span style="background:red;margin:0 -30px 0 0">Label</span>${box}`,
    ]) {
      assert.equal(await clipWith(html), null, html);
    }
  },
);

metric(
  'a box fixed to the viewport cuts a field’s widget where the scroll brings it over',
  async () => {
    // a scroll lays nothing out, so where the header is is asked as the
    // document is painted, as it is for a player
    const pane = { current: null as null | { scrollTo(y: number): void } };
    await renderX11(
      h(
        'box',
        { style: { width: 400, height: 200, flexDirection: 'column' } },
        h(
          'box',
          {
            style: { flexGrow: 1, overflow: 'scroll' },
            ref: (n: unknown) => {
              pane.current = n as typeof pane.current;
            },
          },
          h(Html, {
            source:
              '<style>body{margin:0;background:#fff}</style>' +
              '<div style="position:fixed;top:0;left:0;right:0;height:30px;' +
              'background:#00f"></div><div style="height:60px"></div>' +
              '<input id="f" style="display:block;margin:0;width:200px;' +
              'height:40px;box-sizing:border-box">' +
              '<div style="height:600px"></div>',
            partial: false,
            'data-testname': 'doc',
          }),
        ),
      ),
      { width: 440, height: 300, fonts: FONTS! },
    );
    await act();
    const node = screen.getByTestName('doc') as DrawnNode;
    assert.strictEqual(clipsOf(node).f, null, 'clear of the header');
    // the header's 30px over the field's top 10
    await act(async () => pane.current!.scrollTo(40));
    await act();
    await waitFor(() =>
      assert.deepStrictEqual(clipsOf(node).f, {
        x: 0,
        y: 70,
        width: 200,
        height: 30,
      }),
    );
  },
);

metric(
  'a box over a control cuts its widget in logical pixels on a display of scale 2',
  async () => {
    // the boxes and the clip are device pixels until the widgets are told,
    // in logical ones: the band the panel leaves is 10px of the field at
    // either scale
    const { node } = await render2x(
      '<style>body{margin:0;background:#fff}' +
        'input{display:block;margin:0;width:200px;height:40px;' +
        'box-sizing:border-box}' +
        '.over{position:absolute;left:0;top:0;width:300px;height:30px;' +
        'background:#fff}</style><input id="cut"><div class="over"></div>',
    );
    await act();
    assert.deepStrictEqual(clipsOf(node).cut, {
      x: 0,
      y: 30,
      width: 200,
      height: 10,
    });
  },
);

metric(
  'a menu a restyle shows over a field hides its widget, and gives it back as it goes',
  async () => {
    // shown by a class, as a hover menu is: a restyle in place, which
    // tells the widgets only where a box moved — and the menu moves nothing
    const { node } = await render(
      '<style>body{margin:0;background:#fff}' +
        'input{display:block;margin:20px 0 0;width:200px;height:40px}' +
        '.menu{position:absolute;top:0;left:0;width:300px;height:100px;' +
        'background:#fff;visibility:hidden} .menu.open{visibility:visible}' +
        '</style><div class="menu" id="m"></div><input id="f">',
    );
    await act();
    const el = view(node);
    assert.strictEqual(clipsOf(node).f, null);
    const menu = findById(el.document, 'm')!;
    const toggle = async (value: string) => {
      const oldValue = menu.attribs.class;
      menu.attribs.class = value;
      await act(async () =>
        el.touchDocument([
          {
            type: 'attributes',
            target: menu,
            attributeName: 'class',
            oldValue,
          },
        ]),
      );
      await act();
    };
    await toggle('menu open');
    assert.deepStrictEqual(clipsOf(node).f, {
      x: 0,
      y: 20,
      width: 0,
      height: 0,
    });
    await toggle('menu');
    assert.strictEqual(clipsOf(node).f, null);
  },
);

metric(
  'a box a filter leaves opaque cuts a field’s widget, as a bubble with a drop shadow does',
  async () => {
    // joshwcomeau.com's speech bubble casts `drop-shadow()`s and covers the
    // newsletter field in the footer: the field's placeholder was drawn
    // over it. A filter that leaves the alpha alone keeps the box as opaque
    // as it was; one that fades or blurs it lets the field show through
    const field = (id: string) => `<input id="${id}">`;
    const over = (top: number, filter: string) =>
      `<div class="over" style="top:${top}px;filter:${filter}"></div>`;
    const { node } = await render(
      '<style>body{margin:0;background:#fff}' +
        'input{display:block;margin:0 0 10px;width:200px;height:40px;' +
        'box-sizing:border-box}' +
        '.over{position:absolute;left:0;width:300px;height:30px;' +
        'background:#fff}</style>' +
        ['shadow', 'colour', 'around', 'faded', 'blurred'].map(field).join('') +
        // the field and what covers it in one filtered card
        `<div style="filter:drop-shadow(0 1px 2px #000);height:50px">` +
        `${field('within')}<div class="over" style="top:0"></div></div>` +
        over(
          0,
          'drop-shadow(0 1px 4px rgba(0,0,0,.12)) ' +
            'drop-shadow(0 8px 32px rgba(0,0,0,.12))',
        ) +
        over(50, 'brightness(.9) grayscale(1) opacity(1)') +
        // a filtered box around what covers
        '<div style="position:absolute;left:0;top:100px;' +
        'filter:drop-shadow(0 1px 2px #000)">' +
        '<div style="width:300px;height:30px;background:#fff"></div></div>' +
        over(150, 'opacity(.5)') +
        over(200, 'blur(2px)'),
    );
    await act();
    const cut = (y: number) => ({ x: 0, y: y + 30, width: 200, height: 10 });
    assert.deepStrictEqual(clipsOf(node), {
      shadow: cut(0),
      colour: cut(50),
      around: cut(100),
      faded: null,
      blurred: null,
      within: cut(250),
    });
  },
);

metric(
  'a filter a restyle turns from one that fades to one that does not cuts the widget',
  async () => {
    const { node } = await render(
      '<style>body{margin:0;background:#fff}' +
        'input{display:block;margin:20px 0 0;width:200px;height:40px}' +
        '.menu{position:absolute;top:0;left:0;width:300px;height:100px;' +
        'background:#fff;filter:opacity(.5)}' +
        '.menu.open{filter:drop-shadow(0 1px 2px #000)}' +
        '</style><div class="menu" id="m"></div><input id="f">',
    );
    await act();
    const el = view(node);
    assert.strictEqual(clipsOf(node).f, null);
    const menu = findById(el.document, 'm')!;
    const toggle = async (value: string) => {
      const oldValue = menu.attribs.class;
      menu.attribs.class = value;
      await act(async () =>
        el.touchDocument([
          {
            type: 'attributes',
            target: menu,
            attributeName: 'class',
            oldValue,
          },
        ]),
      );
      await act();
    };
    await toggle('menu open');
    assert.deepStrictEqual(clipsOf(node).f, {
      x: 0,
      y: 20,
      width: 0,
      height: 0,
    });
    await toggle('menu');
    assert.strictEqual(clipsOf(node).f, null);
  },
);

metric(
  'a control with a negative tabindex takes the focus and is no Tab stop',
  async () => {
    // HTML 6.6.3: a negative `tabindex` is focusable and not reached by
    // sequential navigation. None was read, so the native `<select
    // tabindex="-1" aria-hidden="true">` Radix keeps beside the picker it
    // draws — cut to nothing — was a stop the eye could not find, and Space
    // on it opened an empty menu. A positive one orders the document's
    // own controls, and is not handed over: it would put a page's control
    // ahead of the application's own.
    const result = await renderX11(
      h(
        'box',
        { style: { width: 400, flexDirection: 'column' } },
        h(Html, {
          source:
            '<input placeholder="first">' +
            '<input placeholder="skipped" tabindex="-1" autofocus>' +
            '<select tabindex="-1" aria-hidden="true"><option>x</option>' +
            '</select>' +
            '<div aria-hidden="TRUE"><input type="checkbox" tabindex=" -1 ">' +
            '</div>' +
            '<input type="submit" value="Go" tabindex="-2px">' +
            '<textarea tabindex="-1"></textarea>' +
            '<input placeholder="late" tabindex="3">' +
            '<input placeholder="last" tabindex="x" aria-hidden="false">',
          partial: false,
          selectable: false,
        }),
      ),
      // Tab is a key press, which only the in-process server takes
      { width: 440, height: 400, fonts: FONTS! },
    );
    await act();
    // a node with the props it was mounted with, which core's type leaves
    // to the element
    type Mounted = DrawnNode & {
      props: { placeholder?: string; role?: string; 'aria-hidden'?: boolean };
    };
    const focused = (): string | undefined => {
      const find = (node: Mounted): Mounted | null => {
        if (node.focused) return node;
        for (const child of node.children as Mounted[]) {
          const hit = find(child);
          if (hit) return hit;
        }
        return null;
      };
      const props = find(result.windowNode as unknown as Mounted)?.props;
      return props && (props.placeholder ?? props.role ?? 'unnamed');
    };
    assert.strictEqual(focused(), 'skipped', 'autofocus reaches it');
    const stops: (string | undefined)[] = [];
    for (let i = 0; i < 4; i += 1) {
      await userEvent.tab();
      stops.push(focused());
    }
    // From the field `autofocus` took, which is no stop, Tab goes on from
    // where it is, as a browser's does; past the last, the window's order
    // brings it round to the first in Tab's order, the positive one, since
    // the widgets are mounted in that order (HTML 6.6.3).
    assert.deepStrictEqual(
      stops,
      ['last', 'late', 'first', 'last'],
      'Tab passes the negative ones, and a positive one goes first',
    );
    // `aria-hidden` on the element or around it keeps the widget from an
    // assistive technology: on the box it is mounted in, which core leaves
    // out of the accessibility tree with all it holds
    const hidden = (node: DrawnNode): boolean => {
      let at = node as Mounted | null;
      for (; at; at = at.parent as Mounted | null) {
        if (at.props['aria-hidden'] === true) return true;
      }
      return false;
    };
    assert.deepStrictEqual(
      [
        hidden(screen.getByRole('combobox') as DrawnNode),
        hidden(screen.getByRole('checkbox') as DrawnNode),
        hidden(screen.getByPlaceholder('first') as DrawnNode),
        hidden(screen.getByPlaceholder('last') as DrawnNode),
      ],
      [true, true, false, false],
    );
  },
);

/** A laid-out box's computed outline, border colour and shadows. */
type FocusStyled = LaidBox & {
  style: {
    outlineStyle: string;
    outlineWidth: number;
    outlineOffset: number;
    outlineColor: string;
    borderTopColor: string;
    boxShadow: unknown;
    backgroundColor: string;
  };
};

const styleOf = (el: HtmlViewNode, id: string) =>
  (boxOf(el, id) as FocusStyled).style;

metric(
  "a text field's widget holding the focus is its element's :focus, ringed as the page says",
  async () => {
    // github.com/login: Primer's `.form-control:focus` gives the field an
    // accent border and an inset shadow, and takes the outline away.
    // Nothing matched `:focus`, so the border stayed grey — and core drew
    // its own ring round the widget, which is the content box of a field
    // the page draws: a thinner frame inside the page's border.
    const { result, node } = await render(
      '<style>body{margin:0} form{margin:0}' +
        ' input{margin:0 0 10px;padding:5px;width:100px;height:20px;' +
        'border:2px solid #808080;background:#000000;color:#ffffff}' +
        ' input:focus{border-color:#0000ff;' +
        'box-shadow:inset 0 0 0 2px #0000ff;outline:none}' +
        ' form:focus-within{background:#00ff00}</style>' +
        '<form id="form"><input id="a" placeholder="a"></form>' +
        '<input id="b" placeholder="b">',
    );
    const el = view(node);
    const at = (node as unknown as { abs: { x: number; y: number } }).abs;
    const rgb = (id: string, x: number, y: number) => {
      const box = boxOf(el, id);
      return pixelAt(result.ctx, at.x + box.x + x, at.y + box.y + y);
    };
    const is = (want: [number, number, number]) => (got: number[]) =>
      got.slice(0, 3).every((c, i) => Math.abs(c - want[i]) < 40);
    const blue = is([0, 0, 255]);
    const grey = is([128, 128, 128]);
    const black = is([0, 0, 0]);
    const green = is([0, 255, 0]);
    const a = screen.getByPlaceholder('a') as DrawnNode;
    const b = screen.getByPlaceholder('b') as DrawnNode;
    const expect = async (
      what: string,
      checks: [string, number, number, (px: number[]) => boolean][],
    ) => {
      await waitFor(async () => {
        for (const [id, x, y, ok] of checks) {
          const px = await rgb(id, x, y);
          assert.ok(ok(px), `${what}: ${id} at ${x},${y} is ${px}`);
        }
      });
    };

    await expect('nothing focused', [
      ['a', 1, 17, grey],
      ['form', 300, 10, (px) => !green(px)],
    ]);
    await act(async () => {
      a.focus();
    });
    assert.strictEqual(el.focusedElement, findById(el.document, 'a'));
    // and its caret is the text's colour, a browser's `caret-color: auto`
    assert.strictEqual(
      (a as unknown as { props: { caretColor?: string } }).props.caretColor,
      '#ffffff',
    );
    await expect('the first field focused', [
      // the page's border and the shadow inside it
      ['a', 1, 17, blue],
      ['a', 3, 17, blue],
      // where core's ring stood, round the content box: the field's ground
      ['a', 5, 17, black],
      ['a', 20, 5, black],
      ['b', 1, 17, grey],
      ['form', 300, 10, green],
    ]);
    // from one field to the next: the form it leaves loses its
    // `:focus-within`, and the field its `:focus`
    await act(async () => {
      b.focus();
    });
    await expect('the second field focused', [
      ['a', 1, 17, grey],
      ['b', 1, 17, blue],
      ['form', 300, 10, (px) => !green(px)],
    ]);
    await act(async () => {
      b.blur();
    });
    await expect('nothing focused again', [['b', 1, 17, grey]]);
    assert.strictEqual(el.focusedElement, null);
  },
);

metric(
  "a field's focus ring is its element's outline, the palette's where the page says nothing",
  async () => {
    // Chrome's `:focus-visible { outline: auto 1px -webkit-focus-ring-color }`
    // and `auto` the platform's ring, which is the palette's: its colour,
    // its width and its gap. A page's `outline: none` takes it away, as it
    // does in a browser, and the widget draws none of its own either way.
    const { node } = await render(
      '<input id="a" placeholder="a">' +
        '<input id="b" placeholder="b" style="outline:none">' +
        '<textarea id="c" placeholder="c" ' +
        'style="outline:3px auto -webkit-focus-ring-color"></textarea>',
    );
    const el = view(node);
    for (const id of ['a', 'b']) {
      assert.strictEqual(styleOf(el, id).outlineStyle, 'none', id);
    }
    const field = screen.getByPlaceholder('a') as DrawnNode;
    const own = (field as unknown as { props: { style: unknown } }).props.style;
    assert.ok(
      [own]
        .flat(Infinity)
        .some(
          (s) => (s as { outlineWidth?: number } | null)?.outlineWidth === 0,
        ),
      'the widget draws no ring',
    );
    await act(async () => {
      field.focus();
    });
    const a = styleOf(el, 'a');
    assert.deepStrictEqual(
      [a.outlineStyle, a.outlineWidth, a.outlineOffset, a.outlineColor],
      ['auto', 2, 1, '#2980b9'],
      "the palette's ring",
    );
    // drawn round the field's frame, whose corners the palette's are
    const fills = await fillsOf(el);
    assert.ok(
      fills.some((f) => f.style === '#2980b9'),
      'the document draws it',
    );
    await act(async () => {
      (screen.getByPlaceholder('b') as DrawnNode).focus();
    });
    assert.strictEqual(styleOf(el, 'a').outlineStyle, 'none');
    assert.strictEqual(styleOf(el, 'b').outlineStyle, 'none', 'outline: none');
    // a page's own `auto`, and the keyword, are the palette's too
    const c = styleOf(el, 'c');
    assert.deepStrictEqual(
      [c.outlineStyle, c.outlineWidth, c.outlineColor],
      ['auto', 2, '#2980b9'],
    );
  },
);

metric(
  'a field taking the focus is restyled where it is, not built again',
  async () => {
    // a click into a search field is not a restyle of the article around it
    const paragraphs = Array.from(
      { length: 200 },
      (_, i) => `<p>Paragraph ${i} with enough text in it to wrap once.</p>`,
    ).join('');
    const { node } = await render(
      '<style>body{margin:0} .f{border:1px solid #808080;padding:4px}' +
        ' .f:focus{border-color:#0000ff;outline:none}' +
        ' .box:focus-within{background:#eeeeee}</style>' +
        `<div class="box"><input id="q" class="f" placeholder="q"></div>${paragraphs}`,
      300,
    );
    const el = view(node);
    await act();
    const treeOf = () => (el as unknown as { _tree: unknown })._tree;
    const tree = treeOf();
    await act(async () => {
      (screen.getByPlaceholder('q') as DrawnNode).focus();
    });
    assert.strictEqual(styleOf(el, 'q').borderTopColor, '#0000ff');
    assert.ok(treeOf() === tree, 'the document was built again');
    await act(async () => {
      (screen.getByPlaceholder('q') as DrawnNode).blur();
    });
    assert.strictEqual(styleOf(el, 'q').borderTopColor, '#808080');
    assert.ok(treeOf() === tree, 'the document was built again');
  },
);

metric(
  'a field whose widget goes with the focus in it takes its :focus away',
  async () => {
    // core forgets a node that unmounts while focused rather than blurring
    // it, so no blur says the element lost it
    const { node } = await render(
      '<style>input:focus{border:1px solid #0000ff}</style>' +
        '<input id="a" placeholder="a">',
    );
    const el = view(node);
    await act(async () => {
      (screen.getByPlaceholder('a') as DrawnNode).focus();
    });
    const input = findById(el.document, 'a')!;
    assert.strictEqual(el.focusedElement, input);
    await act(async () => {
      input.attribs.style = 'display:none';
      el.touchDocument();
    });
    await waitFor(() =>
      assert.strictEqual(el.focusedElement, null, 'still focused'),
    );
  },
);

test('a control is cut by its own clip and by the boxes that clip it, from its containing block up', async () => {
  // A widget is mounted beside the document, so nothing the document
  // clips with reached it (CSS 2.1 11.1.1): the field of a panel folded
  // to `height: 0; overflow: hidden` — the feedback form at the foot of
  // nextjs.org's docs — was drawn over the page all the same.
  const { node } = await render(
    '<style>body{margin:0}input{margin:0}</style>' +
      '<div style="height:0;overflow:hidden"><input id="folded"></div>' +
      '<div style="width:60px;height:30px;overflow:hidden">' +
      '<input id="half" style="width:150px"></div>' +
      '<div style="width:200px;overflow:hidden">' +
      '<input id="whole" style="width:150px"></div>' +
      // an absolute box is outside a box that clips where its containing
      // block is
      '<div style="position:relative;height:30px">' +
      '<div style="height:0;overflow:hidden">' +
      '<input id="out" style="position:absolute;top:0;left:0"></div></div>' +
      '<div style="position:absolute;top:200px;left:0;' +
      'clip:rect(0,40px,10px,0)"><input id="under"></div>' +
      // a control's own `overflow` cuts a widget that has a size of its
      // own, and not a field, which cuts its own text
      '<input type="checkbox" id="own" style="position:absolute;top:300px;' +
      'left:10px;width:1px;height:1px;overflow:hidden">' +
      '<textarea id="area" style="overflow:auto"></textarea>',
  );
  assert.deepStrictEqual(clipsOf(node), {
    folded: { x: 0, y: 0, width: 400, height: 0 },
    half: { x: 0, y: 0, width: 60, height: 30 },
    whole: null,
    out: null,
    under: { x: 0, y: 200, width: 40, height: 10 },
    own: { x: 10, y: 300, width: 1, height: 1 },
    area: null,
  });
});

test('a control is cut by a clip-path, its own and every one around it', async () => {
  // CSS Masking 1, 5.1. Tailwind 4's `.sr-only` — nextjs.org's sheet has
  // it — hides with `clip-path: inset(50%)` where the older one had
  // `clip: rect(0, 0, 0, 0)`: a control under it was cut to the pixel its
  // own `overflow: hidden` left, which showed, and with no `overflow` was
  // not cut at all. A path cuts all its element holds, a box positioned
  // from outside it too, which a box that clips its overflow lets out.
  const { node } = await render(
    '<style>body{margin:0}input{margin:0}</style>' +
      '<input type="checkbox" id="sr" style="position:absolute;top:50px;' +
      'left:10px;width:1px;height:1px;padding:0;margin:-1px;' +
      'overflow:hidden;clip-path:inset(50%);white-space:nowrap;' +
      'border-width:0">' +
      '<input id="own" style="position:absolute;top:100px;left:0;' +
      'width:100px;clip-path:inset(0 60px 0 0)">' +
      '<div style="height:30px;clip-path:inset(0 0 0 20px)">' +
      '<input id="in" style="width:150px"></div>' +
      '<div style="clip-path:inset(50%)">' +
      '<input id="out" style="position:absolute;top:150px;left:0">' +
      '<input id="fixed" style="position:fixed;top:200px;left:0"></div>' +
      '<div style="width:200px;clip-path:inset(-4px)">' +
      '<input id="whole" style="width:150px"></div>',
  );
  const clips = clipsOf(node) as Record<
    string,
    { x: number; y: number; width: number; height: number } | null
  >;
  assert.deepStrictEqual(
    [clips.sr?.width, clips.sr?.height],
    [0, 0],
    'none of a control hidden for a screen reader alone shows',
  );
  const own = boxOf(view(node), 'own');
  assert.deepStrictEqual(
    clips.own,
    { x: 0, y: 100, width: 40, height: own.height },
    'its own path',
  );
  assert.deepStrictEqual(
    clips.in,
    { x: 20, y: 0, width: 380, height: 30 },
    'the path of a box it is in',
  );
  for (const id of ['out', 'fixed']) {
    assert.deepStrictEqual(
      [clips[id]?.width, clips[id]?.height],
      [0, 0],
      `and of one it is positioned out of (${id})`,
    );
  }
  assert.strictEqual(
    clips.whole,
    null,
    'a path that leaves it whole cuts none',
  );
});

metric(
  'a widget the document cuts is cut on the pixels it is cut at, at a display scale of 2',
  async () => {
    const { node } = await render2x(
      '<style>body{margin:0}input{margin:0}</style>' +
        '<div style="height:12px"></div>' +
        '<div id="cut" style="width:60px;height:20px;overflow:hidden">' +
        '<input id="half" style="width:150px" value="a long value"></div>' +
        '<div style="width:200px;overflow:hidden">' +
        '<input id="whole" style="width:150px"></div>',
    );
    await act();
    const el = view(node);
    const { abs } = el as unknown as DrawnNode;
    const [half, whole] = screen.getAllByRole('textbox') as DrawnNode[];
    const cut = boxOf(el, 'cut');
    const port = portOf(half);
    // The clip is reported in logical pixels, as the rect is: it becomes
    // a style. In device pixels the box sat twice as far from the origin.
    assert.deepStrictEqual(
      [port.abs.x, port.abs.y, port.abs.width, port.abs.height],
      [abs.x + cut.x, abs.y + cut.y, cut.width, cut.height],
      'the box it shows through is the one that clips it',
    );
    assert.strictEqual(port.style.overflow, 'hidden');
    assert.deepStrictEqual(
      [half.abs.x, half.abs.y, half.abs.width],
      [abs.x + cut.x, abs.y + cut.y, 300],
      'and the field in it is where it was, as wide as it was',
    );
    // a widget nothing cuts shows through its own rectangle, uncut: its
    // focus ring is drawn outside it
    const open = portOf(whole);
    assert.deepStrictEqual(
      [open.abs.x, open.abs.y, open.abs.width, open.abs.height],
      [whole.abs.x, whole.abs.y, whole.abs.width, whole.abs.height],
    );
    assert.notStrictEqual(open.style.overflow, 'hidden');
  },
);

test('a widget in a box fixed to the viewport stays where the viewport is as the pane scrolls, at a display scale of 1 and of 2', async () => {
  // Paint and the hit test draw a fixed box where the viewport is
  // (`atViewport`), and its control's widget is mounted beside the
  // document, which the pane scrolls: at the place layout gave the box, the
  // document's top, the search field of a fixed header scrolled away with
  // the text while the header stayed. Core keeps the widget at the viewport
  // in the frame the pane scrolls (`AT_VIEWPORT`), and the document tells
  // its widgets nothing as it scrolls.
  const source =
    '<style>body{margin:0}#bar{position:fixed;top:10px;left:0}</style>' +
    '<div id="bar"><input id="q" placeholder="q"></div>' +
    '<div style="height:100px"></div><input placeholder="r">' +
    '<div style="height:2000px"></div>';
  for (const scale of [1, 2] as const) {
    let pane: (DrawnNode & { scrollTo(y: number): void }) | null = null;
    const result = await renderX11(
      h(
        'box',
        {
          ref: (node: typeof pane) => {
            pane = node;
          },
          style: { width: 400, height: 200, overflow: 'scroll' },
        },
        h(Html, { source, partial: false, 'data-testname': 'doc' }),
      ),
      {
        ...(FONTS ? { fonts: FONTS } : { backend: 'mock' as const }),
        width: 440,
        height: 240,
        ...(scale === 2 && { scale: 2 }),
      },
    );
    await act();
    const el = view(screen.getByTestName('doc') as DrawnNode);
    const told = (el as unknown as { _controls: { y: number }[] })._controls;
    assert.strictEqual(
      told[0].y,
      10,
      `laid out at the document's top, ${scale}x`,
    );
    const fixed = (await screen.findByPlaceholder('q')) as DrawnNode;
    const flowing = screen.getByPlaceholder('r') as DrawnNode;
    // where a widget is on screen, from the pane's top, in CSS pixels
    const onScreen = (field: DrawnNode) => (field.abs.y - pane!.abs.y) / scale;
    const top = onScreen(fixed);
    const flowTop = onScreen(flowing);
    // and the pane reaches the document's foot and no further: the box the
    // widget is kept in is laid out at the element's corner
    assert.strictEqual(
      (pane! as unknown as { contentHeight: number }).contentHeight,
      (el as unknown as DrawnNode).abs.height,
      `the pane scrolls the document and no more, ${scale}x`,
    );
    assert.ok(top >= 10, `under the viewport's top: ${top}`);
    for (const y of [500, 120, 0, 60]) {
      // one frame: the widget lands with the header in the one that scrolled
      await act(async () => pane!.scrollTo(y));
      assert.strictEqual(
        onScreen(fixed),
        top,
        `scrolled to ${y}, the field is where the header is, ${scale}x`,
      );
      assert.strictEqual(
        onScreen(flowing),
        flowTop - y,
        `and one in the flow scrolls with the text, ${scale}x`,
      );
    }
    assert.strictEqual(
      (el as unknown as { _controls: unknown })._controls,
      told,
      `a scroll tells the widgets nothing, ${scale}x`,
    );
    // and a press where it is drawn reaches it
    await userEvent.click(fixed);
    assert.strictEqual(
      el.focusedElement,
      findById(el.document, 'q'),
      `a press focuses it, ${scale}x`,
    );
    await result.unmount();
    // where nothing scrolls the element, the viewport is its own corner,
    // and the widget is where layout put it
    const bare = await renderX11(
      h(
        'box',
        { style: { width: 400, flexDirection: 'column' } },
        h(Html, { source, partial: false, 'data-testname': 'doc' }),
      ),
      {
        ...(FONTS ? { fonts: FONTS } : { backend: 'mock' as const }),
        width: 440,
        height: 240,
        ...(scale === 2 && { scale: 2 }),
      },
    );
    await act();
    const doc = screen.getByTestName('doc') as DrawnNode;
    const unscrolled = (await screen.findByPlaceholder('q')) as DrawnNode;
    assert.strictEqual(
      (unscrolled.abs.y - doc.abs.y) / scale,
      top,
      `with no pane, at the element's corner, ${scale}x`,
    );
    await bare.unmount();
  }
});

test('a widget in a sticky box the viewport keeps stays with the box in every frame the pane scrolls, at a display scale of 1 and of 2', async () => {
  // MDN's sidebar, sticky, holds a filter whose border the document draws
  // and whose text a widget mounted beside the document does. The pane's
  // scroll moved the widget with the text, and the sticky box stayed: the
  // field's text left its frame by a step of the scroll at every frame, and
  // was told where it belonged as that frame was painted. Core moves the
  // widget with the box in the pass a scroll runs (`HELD_AT_VIEWPORT`), and
  // the document tells its widgets nothing as it scrolls.
  const source =
    '<style>body{margin:0}#wrap{height:700px}' +
    '#side{position:sticky;top:10px;height:60px}' +
    '#cut{overflow:hidden;height:10px;width:60px}</style>' +
    '<div style="height:40px"></div><div id="wrap"><div id="side">' +
    '<input placeholder="framed" style="border:2px solid #000">' +
    '<input placeholder="plain">' +
    '<div id="cut"><input placeholder="cut"></div>' +
    '</div></div><input placeholder="flowing">' +
    '<div style="height:2000px"></div>';
  for (const scale of [1, 2] as const) {
    let pane: (DrawnNode & { scrollTo(y: number): void }) | null = null;
    const result = await renderX11(
      h(
        'box',
        {
          ref: (node: typeof pane) => {
            pane = node;
          },
          style: { width: 400, height: 200, overflow: 'scroll' },
        },
        h(Html, { source, partial: false, 'data-testname': 'doc' }),
      ),
      {
        ...(FONTS ? { fonts: FONTS } : { backend: 'mock' as const }),
        width: 440,
        height: 240,
        ...(scale === 2 && { scale: 2 }),
      },
    );
    await act();
    const el = view(screen.getByTestName('doc') as DrawnNode);
    const held = [
      await screen.findByPlaceholder('framed'),
      await screen.findByPlaceholder('plain'),
      await screen.findByPlaceholder('cut'),
    ] as DrawnNode[];
    const flowing = screen.getByPlaceholder('flowing') as DrawnNode;
    // where a widget is on screen, from the pane's top, in CSS pixels
    const onScreen = (field: DrawnNode) => (field.abs.y - pane!.abs.y) / scale;
    const tops = held.map(onScreen);
    const flowTop = onScreen(flowing);
    const told = (el as unknown as { _controls: { held?: true }[] })._controls;
    assert.deepStrictEqual(
      told.map((rect) => rect.held),
      [true, true, true, undefined],
      `the ones in the sticky box, ${scale}x`,
    );
    // every paint of the scroll, the frame that scrolled the first of them
    const paint = el.paint;
    let painted = 0;
    let expected: number[] = [];
    el.paint = function (this: HtmlViewNode, ctx) {
      painted += 1;
      assert.deepStrictEqual(
        held.map(onScreen),
        expected,
        `a paint sees the widgets where the box is, ${scale}x`,
      );
      return paint.call(this, ctx);
    };
    // the box starts 40px down, stops 10px down, and leaves with the end of
    // the box around it, 680px down the page
    const boxAt = (y: number) => Math.min(Math.max(40 - y, 10), 680 - y);
    for (const y of [20, 30, 45, 60, 500, 660, 670, 690, 600, 0]) {
      expected = tops.map((top) => top - 40 + boxAt(y));
      await act(async () => pane!.scrollTo(y));
      assert.deepStrictEqual(
        held.map(onScreen),
        expected,
        `scrolled to ${y}, the fields are where the box is, ${scale}x`,
      );
      assert.strictEqual(
        onScreen(flowing),
        flowTop - y,
        `and one in the flow scrolls with the text, ${scale}x`,
      );
    }
    assert.ok(painted > 0, `the document was painted, ${scale}x`);
    el.paint = paint;
    assert.strictEqual(
      (el as unknown as { _controls: unknown })._controls,
      told,
      `a scroll tells the widgets nothing, ${scale}x`,
    );
    // and a press where it is drawn reaches it
    await act(async () => pane!.scrollTo(300));
    await userEvent.click(held[1]);
    assert.strictEqual(
      (el.focusedElement as Element | null)?.attribs.placeholder,
      'plain',
      `a press focuses it, ${scale}x`,
    );
    await result.unmount();
  }
});

test('a widget in a sticky box under a scale goes where the box is laid out, which no scale moves', async () => {
  // A widget is a node of its own that no matrix reaches, mounted where
  // layout put its box (`controlRectsOf`), so the box's offset is its own
  // size for it, where a frame or a player, placed where the box is drawn,
  // takes it at the scale
  const source =
    '<style>body{margin:0}</style><div style="height:800px;' +
    'transform-origin:0 0;transform:scale(0.5)">' +
    '<div style="height:40px"></div><div style="height:700px">' +
    '<div style="position:sticky;top:10px;height:60px">' +
    '<input placeholder="q"></div></div></div>' +
    '<div style="height:2000px"></div>';
  let pane: (DrawnNode & { scrollTo(y: number): void }) | null = null;
  await renderX11(
    h(
      'box',
      {
        ref: (node: typeof pane) => {
          pane = node;
        },
        style: { width: 400, height: 200, overflow: 'scroll' },
      },
      h(Html, { source, partial: false, 'data-testname': 'doc' }),
    ),
    {
      ...(FONTS ? { fonts: FONTS } : { backend: 'mock' as const }),
      width: 440,
      height: 240,
    },
  );
  await act();
  const el = view(screen.getByTestName('doc') as DrawnNode);
  const field = (await screen.findByPlaceholder('q')) as DrawnNode;
  const onScreen = () => field.abs.y - pane!.abs.y;
  const top = onScreen();
  const told = (el as unknown as { _controls: unknown })._controls;
  const paint = el.paint;
  const held = top - 40 + 10;
  let expected = top;
  el.paint = function (this: HtmlViewNode, ctx) {
    assert.strictEqual(onScreen(), expected, 'a paint sees it where it goes');
    return paint.call(this, ctx);
  };
  for (const y of [100, 300]) {
    expected = held;
    await act(async () => pane!.scrollTo(y));
    assert.strictEqual(onScreen(), held, `scrolled to ${y}`);
  }
  el.paint = paint;
  assert.strictEqual(
    (el as unknown as { _controls: unknown })._controls,
    told,
    'a scroll tells the widget nothing',
  );
});

test('a sticky box a layout moves with no scroll takes its widget with it', async () => {
  // Where the flow has the field is where it was, so the report says
  // nothing and core has no reason to run a pass: the box the widget is
  // kept in has to ask for one (`_followHeld`)
  const source =
    '<style>body{margin:0}#wrap{height:700px}' +
    '#side{position:sticky;top:10px;height:60px}</style>' +
    '<div style="height:40px"></div><div id="wrap">' +
    '<div id="side" style=""><input placeholder="q"></div></div>' +
    '<div style="height:2000px"></div>';
  let pane: (DrawnNode & { scrollTo(y: number): void }) | null = null;
  let handle: ReturnType<typeof useHtmlHandle> | null = null;
  function Doc() {
    handle = useHtmlHandle();
    return h(Html, {
      source,
      partial: false,
      ref: handle.ref,
      'data-testname': 'doc',
    });
  }
  await renderX11(
    h(
      'box',
      {
        ref: (node: typeof pane) => {
          pane = node;
        },
        style: { width: 400, height: 200, overflow: 'scroll' },
      },
      h(Doc),
    ),
    {
      ...(FONTS ? { fonts: FONTS } : { backend: 'mock' as const }),
      width: 440,
      height: 240,
    },
  );
  await act();
  const field = (await screen.findByPlaceholder('q')) as DrawnNode;
  const onScreen = () => field.abs.y - pane!.abs.y;
  await act(async () => pane!.scrollTo(200));
  const top = onScreen();
  const side = findById(handle!.document!, 'side')!;
  side.attribs.style = 'top:50px';
  await act(() =>
    handle!.refresh([
      { type: 'attributes', target: side, attributeName: 'style' },
    ]),
  );
  assert.strictEqual(onScreen(), top + 40, 'with the box, 40px down');
});

metric(
  "a pane scrolled a step at a time draws a fixed header's widget where a repaint of all of it does",
  async () => {
    // Core moves the box the widget is kept in after the pass a scroll runs
    // and claims where it was shown and where it goes, so the scroll's copy
    // of what the pane shows leaves no trace of it under the header
    const W = 400;
    const H = 200;
    const source =
      '<style>body{margin:0;background:#ffffff}#bar{position:fixed;' +
      'top:10px;left:0;width:100%;background:#cccccc}p{height:40px;' +
      'margin:0;border-bottom:1px solid #000000}</style>' +
      '<div id="bar"><input placeholder="q"></div>' +
      '<p></p>'.repeat(60);
    for (const scale of [1, 2] as const) {
      const mount = async () => {
        let pane: (DrawnNode & { scrollTo(y: number): void }) | null = null;
        const result = await renderX11(
          h(
            'box',
            {
              ref: (node: typeof pane) => {
                pane = node;
              },
              style: { width: W, height: H, overflow: 'scroll' },
            },
            h(Html, { source, partial: false }),
          ),
          { width: W, height: H, fonts: FONTS!, ...(scale === 2 && { scale }) },
        );
        await act();
        return { result, pane: pane! };
      };
      // left of the bar, whose thumb fades on a clock of its own
      const region = { x: 0, y: 0, width: (W - 20) * scale, height: H * scale };
      const stepped = await mount();
      for (let y = 10; y <= 300; y += 10) {
        await act(async () => stepped.pane.scrollTo(y));
      }
      const after = await pixelsIn(stepped.result.ctx, region);
      await stepped.result.unmount();
      const whole = await mount();
      await act(async () => whole.pane.scrollTo(300));
      const want = await pixelsIn(whole.result.ctx, region);
      await whole.result.unmount();
      // the field is drawn on the header, which is the header's grey alone
      // where it is not
      const row = (10 + 4) * scale * region.width;
      let field = 0;
      for (let x = 0; x < 100 * scale; x += 1) {
        const i = (row + x) * 4;
        if (want[i] !== 0xcc || want[i + 1] !== 0xcc || want[i + 2] !== 0xcc) {
          field += 1;
        }
      }
      assert.ok(field > 0, `${scale}x: the field is under the header`);
      let wrong = 0;
      let first = -1;
      for (let i = 0; i < want.length; i += 4) {
        if (
          after[i] !== want[i] ||
          after[i + 1] !== want[i + 1] ||
          after[i + 2] !== want[i + 2]
        ) {
          wrong += 1;
          if (first < 0) first = i / 4;
        }
      }
      assert.strictEqual(
        wrong,
        0,
        `${scale}x: ${wrong} pixels off, the first at ` +
          `${first % region.width},${Math.floor(first / region.width)}`,
      );
    }
  },
);

metric('a <select> with no options shows nothing', async () => {
  // HTML's `<select>` shows the option it has selected, its first where
  // none is marked, and nothing where it has none. Core's `<Select>` says
  // "Select…" with no value: an application's prompt, not a page's.
  await render(
    '<select id="none"></select><select><option>One</option></select>',
  );
  await act();
  assert.strictEqual(screen.getAllByRole('combobox').length, 2);
  assert.ok(screen.queryByText('One') !== null, 'an option is shown');
  assert.ok(screen.queryByText('Select…') === null, 'and no prompt');
});

test("a control's text is the palette's size, not its parent's", async () => {
  // Chrome gives input, select, button and textarea `font:
  // -webkit-small-control`: the default size less 2pt, 13.33px under any
  // body (Blink's html.css, `LayoutThemeFontProvider::SystemFontSize`). The
  // system here is the palette, whose size core's widgets draw at; at
  // `1em` a control took its parent's, so melbcss.com's select was set at
  // the page's 16px where Chrome's is 13.33, and a select under a 20px
  // body was measured for text the widget in it did not draw. The sheet's
  // pixels are CSS pixels, so a button's palette chrome is too: written from
  // the device look and scaled again by the cascade, it came out doubled.
  // And a text field's widget writes at the size its box was measured for
  const source =
    '<body style="font-size:20px"><span id="t">x</span>' +
    '<input id="i" placeholder="field"><select id="s"><option>a</option></select>' +
    '<button id="b">Go</button><textarea id="a"></textarea>' +
    '<meter id="m"></meter>' +
    '<select id="own" style="font-size:inherit"></select></body>';
  const sizes = async (scale: 1 | 2): Promise<number[][]> => {
    const result = await renderX11(
      h(
        'window',
        { width: 400, height: 200 } as Record<string, unknown>,
        h(
          ThemeProvider,
          { value: { fontSize: 12 } } as Record<string, unknown>,
          h(
            'box',
            { style: { width: 360, flexDirection: 'column' } },
            h(Html, {
              source,
              partial: false,
              fontSize: 16,
              'data-testname': 'doc',
            }),
          ),
        ),
      ),
      {
        ...(FONTS ? { fonts: FONTS } : { backend: 'mock' as const }),
        wrap: false,
        ...(scale === 2 && { scale: 2 }),
      },
    );
    const el = view(screen.getByTestName('doc') as DrawnNode);
    const out = ['t', 'i', 's', 'b', 'a', 'm', 'own'].map(
      (id) =>
        (boxOf(el, id) as unknown as { style: { fontSize: number } }).style
          .fontSize / scale,
    );
    const button = boxOf(el, 'b') as unknown as {
      padTop: number;
      borderTop: number;
    };
    const field = (await screen.findByPlaceholder('field')) as unknown as {
      resolvedTextStyle(): { size: number };
    };
    const written = field.resolvedTextStyle().size / scale;
    await result.unmount();
    return [out, [button.padTop / scale, button.borderTop / scale, written]];
  };
  const [text, chrome] = await sizes(1);
  assert.deepStrictEqual(
    text,
    [20, 12, 12, 12, 12, 20, 20],
    'text, the four controls at the palette size, a meter and a select ' +
      'told to inherit at their parent size',
  );
  assert.deepStrictEqual(
    chrome,
    [12, 1, 12],
    "a button in the palette's chrome, and a field's text at the palette size",
  );
  assert.deepStrictEqual(
    await sizes(2),
    [text, chrome],
    'the same in CSS px at 2x',
  );
});

test("a control's text is the palette's face, not the page's", async () => {
  // Chrome's `-webkit-small-control` is Arial whatever the page is set in
  // (`LayoutThemeFontProvider::DefaultGUIFont`), and a textarea is then
  // `monospace` (Blink's html.css). The system here is the palette, whose
  // face core's widgets draw in: in the document's, the Zen Garden's serif
  // page set its fields in Times where Chrome's are Arial, and a `<Select>`
  // the box was measured for in Times drew its caption in another. A
  // textarea is the code face, as `monospace` is everywhere in the sheet.
  // And a widget draws in the face and at the size its box was measured
  // for, though the provider that names them is inside the window, where
  // the text cascade does not see it
  const faces = FONTS
    ? {
        ...FONTS,
        'Page Face': FONTS.monospace,
        'Palette Face': FONTS['sans-serif'],
        'Code Face': FONTS.monospace,
      }
    : null;
  const source =
    '<body><span id="t">x</span>' +
    '<input id="i" placeholder="field"><select id="s"><option>Opt</option></select>' +
    '<button id="b">Go</button><input id="u" type="submit" value="Send">' +
    '<textarea id="a"></textarea><meter id="m"></meter>' +
    '<select id="own" style="font-family:inherit"></select></body>';
  const families = async (scale: 1 | 2): Promise<string[][]> => {
    const result = await renderX11(
      h(
        'window',
        { width: 500, height: 200 } as Record<string, unknown>,
        h(
          ThemeProvider,
          { value: { fontFamily: 'Palette Face', fontSize: 12 } } as Record<
            string,
            unknown
          >,
          h(
            'box',
            { style: { width: 460, flexDirection: 'column' } },
            h(Html, {
              source,
              partial: false,
              fontFamily: 'Page Face',
              monoFamily: 'Code Face',
              'data-testname': 'doc',
            }),
          ),
        ),
      ),
      {
        ...(faces ? { fonts: faces } : { backend: 'mock' as const }),
        wrap: false,
        ...(scale === 2 && { scale: 2 }),
      },
    );
    const el = view(screen.getByTestName('doc') as DrawnNode);
    const boxes = ['t', 'i', 's', 'b', 'u', 'a', 'm', 'own'].map(
      (id) =>
        (boxOf(el, id) as unknown as { style: { fontFamily: string } }).style
          .fontFamily,
    );
    // what the mounted widgets draw in: the field and the area their own
    // style, the select caption what it inherits
    const drawn = (node: DrawnNode) => {
      const text = (
        node as unknown as {
          resolvedTextStyle(): { family: string; size: number };
        }
      ).resolvedTextStyle();
      return `${text.family} ${text.size / scale}`;
    };
    const widgets = [
      await screen.findByPlaceholder('field'),
      screen.all((n) => n.kind === 'textarea')[0],
      screen.getByText('Opt', { selector: 'text', exact: true }),
    ].map(drawn);
    await result.unmount();
    return [boxes, widgets];
  };
  const [boxes, widgets] = await families(1);
  assert.deepStrictEqual(
    boxes,
    [
      'Page Face',
      'Palette Face',
      'Palette Face',
      'Palette Face',
      'Palette Face',
      'Code Face',
      'Page Face',
      'Page Face',
    ],
    "text, four controls in the palette's face, a textarea in the code " +
      'face, a meter and a select told to inherit in the page face',
  );
  assert.deepStrictEqual(
    widgets,
    ['Palette Face 12', 'Code Face 12', 'Palette Face 12'],
    'each widget draws in the face and at the size its box was measured for',
  );
  assert.deepStrictEqual(await families(2), [boxes, widgets], 'the same at 2x');
});

test('a control the page set in its own font draws in it', async () => {
  // `font` applies to every element (CSS Fonts 4), and the UA sheet only
  // sets a control's default: a reset's `input, select, button, textarea {
  // font: inherit }` puts them in the page's face and size, in Chrome as
  // here. The box was measured in that font, and the widget in it drew in
  // the palette's, which the frame named whatever the element's was: a
  // field's text, a submit button's label and a select's caption at 12px
  // in a hole cut for 20
  const faces = FONTS
    ? {
        ...FONTS,
        'Page Face': FONTS.monospace,
        'Palette Face': FONTS['sans-serif'],
      }
    : null;
  const source =
    '<style>input, select, button, textarea { font: inherit }</style>' +
    '<body style="font-size:20px">' +
    '<input id="i" placeholder="field"><textarea id="a"></textarea>' +
    '<input id="u" type="submit" value="Send">' +
    '<select id="s"><option>Opt</option></select></body>';
  const fonts = async (scale: 1 | 2): Promise<string[][]> => {
    const result = await renderX11(
      h(
        'window',
        { width: 600, height: 200 } as Record<string, unknown>,
        h(
          ThemeProvider,
          { value: { fontFamily: 'Palette Face', fontSize: 12 } } as Record<
            string,
            unknown
          >,
          h(
            'box',
            { style: { width: 560, flexDirection: 'column' } },
            h(Html, {
              source,
              partial: false,
              fontFamily: 'Page Face',
              'data-testname': 'doc',
            }),
          ),
        ),
      ),
      {
        ...(faces ? { fonts: faces } : { backend: 'mock' as const }),
        wrap: false,
        ...(scale === 2 && { scale: 2 }),
      },
    );
    const el = view(screen.getByTestName('doc') as DrawnNode);
    const boxes = ['i', 'a', 'u', 's'].map((id) => {
      const { style } = boxOf(el, id) as unknown as {
        style: { fontFamily: string; fontSize: number };
      };
      return `${style.fontFamily} ${style.fontSize / scale}`;
    });
    // what the widgets draw in: a field's and an area's own text, and the
    // text of a select's caption
    const drawn = (node: DrawnNode) => {
      const text = (
        node as unknown as {
          resolvedTextStyle(): { family: string; size: number };
        }
      ).resolvedTextStyle();
      return `${text.family} ${text.size / scale}`;
    };
    const widgets = [
      await screen.findByPlaceholder('field'),
      screen.all((n) => n.kind === 'textarea')[0],
      screen.getByText('Opt', { selector: 'text', exact: true }),
    ].map(drawn);
    await result.unmount();
    return [boxes, widgets];
  };
  const [boxes, widgets] = await fonts(1);
  assert.deepStrictEqual(
    boxes,
    ['Page Face 20', 'Page Face 20', 'Page Face 20', 'Page Face 20'],
    "each control's box in the page's face and size",
  );
  assert.deepStrictEqual(
    widgets,
    boxes.slice(1),
    'each widget draws in the face and at the size its box was measured in',
  );
  assert.deepStrictEqual(await fonts(2), [boxes, widgets], 'the same at 2x');
});

/** A document's ranges, through the server's own pointer and keys: a drag is
 *  a press core captures and what comes after it, which `fireEvent` starts
 *  past. It is away from the window's corner, or a press measured from the
 *  wrong origin lands right. `told` is each `input` and `change` the page
 *  hears, with what the range held. */
async function rangesIn(
  source: string,
  options: { scale?: number; cancels?: string } = {},
) {
  const scale = options.scale ?? 1;
  const told: string[] = [];
  let handle: ReturnType<typeof useHtmlHandle> | null = null;
  function Page() {
    handle = useHtmlHandle();
    return h(Html, {
      source: `<!DOCTYPE html><body style="margin:0">${source}`,
      partial: false,
      ref: handle.ref,
      'data-testname': 'doc',
      onDomEvent: (ev: { type: string; target: Element }) => {
        if (ev.type === 'input' || ev.type === 'change') {
          told.push(`${ev.type} ${handle!.controlValue(ev.target)}`);
        }
        return ev.type !== options.cancels;
      },
    });
  }
  const result = await renderX11(
    h(
      'box',
      {
        style: {
          width: 400,
          height: 300,
          padding: 20,
          flexDirection: 'column',
        },
      },
      h(Page),
    ),
    { width: 440, height: 340, fonts: FONTS!, ...(scale !== 1 && { scale }) },
  );
  await act();
  const server = (
    result as unknown as {
      server: {
        injectPointerMove(x: number, y: number): void;
        injectButton(button: number, down: boolean): void;
        injectKey(code: number, down: boolean): void;
        keymap: { keycodeForKeysym(sym: number): number };
      };
    }
  ).server;
  const step = async () => {
    await act(async () => {
      await new Promise((go) => setTimeout(go, 20));
    });
  };
  const el = view(screen.getByTestName('doc') as DrawnNode);
  const element = (id: string) => findById(el.document, id) as Element;
  return {
    el,
    told,
    result,
    element,
    value: (id: string) => handle!.controlValue(element(id)),
    /** The pointer to a share of the way across and down an element. */
    move: async (id: string, across: number, down: number) => {
      const origin = el.getClientRects()[0];
      const box = el.elementRect(element(id))!;
      server.injectPointerMove(
        Math.round((origin.x + box.x + box.width * across) * scale),
        Math.round((origin.y + box.y + box.height * down) * scale),
      );
      await step();
    },
    press: async (button = 1) => {
      server.injectButton(button, true);
      await step();
    },
    release: async (button = 1) => {
      server.injectButton(button, false);
      await step();
    },
    key: async (sym: number) => {
      const code = server.keymap.keycodeForKeysym(sym);
      server.injectKey(code, true);
      await step();
      server.injectKey(code, false);
      await step();
    },
    /** Set a range as a script does, and see it show. */
    set: async (id: string, value: string) => {
      handle!.setControlValue(element(id), value);
      await step();
    },
  };
}

const sliders = () => screen.getAllByRole('slider') as (DrawnNode & Props)[];

/** What Chromium answers for a range's size, and for what it holds. */
const RANGE_RULES = `<style>
.n{appearance:none}
.a::-webkit-slider-thumb{appearance:none;width:30px;height:24px}
.b::-webkit-slider-thumb{appearance:none;width:30px;height:24px;margin:3px 0 5px}
.i{font-size:40px}.i::-webkit-slider-thumb{appearance:none;width:1em;height:1em}
.t::-webkit-slider-runnable-track{height:7px}
.u::-webkit-slider-runnable-track{height:7px;padding:2px;border:1px solid}
.v::-webkit-slider-runnable-track{background:red}
.g{writing-mode:vertical-lr}
.s{height:3px}
.m::-moz-range-thumb{appearance:none;width:30px;height:24px}
</style>`;

const RANGE_SIZES: readonly [string, string, number, number][] = [
  ['', '', 129, 16],
  ['', 'style="font-size:40px"', 129, 16],
  ['', 'style="writing-mode:vertical-lr"', 16, 129],
  ['', 'style="writing-mode:sideways-lr;direction:rtl"', 16, 129],
  ['', 'style="border:3px solid red;padding:5px"', 145, 32],
  ['', 'style="width:300px;height:40px"', 300, 40],
  ['n', '', 129, 16],
  ['n a', '', 129, 24],
  ['n b', '', 129, 32],
  ['n i', '', 129, 40],
  ['n a t', '', 129, 7],
  ['n t', 'style="padding:0"', 129, 7],
  ['n v', '', 129, 16],
  ['n a s', '', 129, 3],
  ['n a g', '', 30, 129],
  ['n g', '', 16, 129],
  ['a g', '', 16, 129],
  ['a t', '', 129, 7],
  ['m', '', 129, 16],
];

metric(
  'a field, a button and a gauge in a vertical writing mode run along their own lines',
  async () => {
    // A control is as tall in a vertical writing mode of its own as it is
    // wide in a horizontal one, as a range is, and a meter's and a progress
    // bar's sizes are logical (WPT's
    // css-writing-modes/forms/text-input-block-size)
    const v = 'style="writing-mode:vertical-lr"';
    const { node } = await render(
      '<style>body{font:16px serif}</style>' +
        '<div><input id="h"></div><div><input id="v" ' +
        v +
        '></div>' +
        '<div><textarea id="th"></textarea></div><div><textarea id="tv" ' +
        v +
        '></textarea></div>' +
        '<div><input type="submit" id="bh"></div><div><input type="submit" id="bv" ' +
        v +
        '></div>' +
        '<div><meter id="mh"></meter></div><div><meter id="mv" ' +
        v +
        '></meter></div>' +
        '<div><progress id="ph"></progress></div><div><progress id="pv" ' +
        v +
        '></progress></div>',
      600,
    );
    await act();
    const el = view(node);
    await waitFor(() => assert.ok(el.document));
    const size = (id: string) => {
      const box = el.elementRect(findById(el.document, id)!)!;
      return [box.width, box.height];
    };
    for (const [h, v] of [
      ['h', 'v'],
      ['th', 'tv'],
      ['bh', 'bv'],
      ['mh', 'mv'],
      ['ph', 'pv'],
    ]) {
      const [w, t] = size(h);
      assert.ok(w > t, `${h} is wider than tall: ${w} ${t}`);
      assert.deepStrictEqual(size(v), [t, w], `${v} turns ${h}`);
    }
  },
);

metric(
  "a range is the size Chromium's is, which way round it runs",
  async () => {
    const { result, node } = await render(
      RANGE_RULES +
        RANGE_SIZES.map(
          ([classes, more], i) =>
            `<div><input id="r${i}" type="range" class="${classes}" ${more}></div>`,
        ).join('') +
        '<div style="writing-mode:vertical-rl"><input id="f" type="range"></div>',
      600,
    );
    await act();
    void result;
    const el = view(node);
    await waitFor(() => assert.ok(el.document));
    const size = (id: string) => {
      const box = el.elementRect(findById(el.document, id)!)!;
      return [box.width, box.height];
    };
    RANGE_SIZES.forEach(([classes, more, width, height], i) => {
      assert.deepStrictEqual(
        size(`r${i}`),
        [width, height],
        `${classes} ${more}`,
      );
    });
    assert.deepStrictEqual(size('f'), [16, 129], 'in a vertical flow');
    assert.strictEqual(
      edgesOf(boxOf(el, 'r0')).marginLeft,
      2,
      "with Chrome's margin",
    );
  },
);

test('a range holds what Chromium makes of its attributes', async () => {
  // HTML 4.10.5.1.13's sanitization, with Blink's arithmetic: half way along
  // what is no number, the nearest step counted from `min` or else from the
  // value it was written with, the upper of two as near, and no step past
  // `max`. Each row is what an `<input type=range>` reads as there, and in
  // Firefox and Safari, but for how they write a fraction or a `.`.
  const rows: readonly [string, string][] = [
    ['', '50'],
    ['min=0 max=100 step=10', '50'],
    ['value=abc min=10 max=20', '15'],
    ['value=" 5"', '50'],
    ['value=7 step=3', '7'],
    ['value=5 step=2', '5'],
    ['min=20 max=10', '20'],
    ['min=0 max=100 step=40 value=100', '80'],
    ['min=0 max=1 step=any value=.333', '0.333'],
    ['min=0 max=1 step=.1 value=.35', '0.4'],
    ['min=0 max=1 step=.1 value=.3', '0.3'],
    ['value=2.5 step=5', '2.5'],
    ['value=150', '100'],
    ['value=-5', '0'],
    ['step=0 value=2.5', '2.5'],
    ['step=abc value=2.5', '2.5'],
    ['step=-1 value=2.5', '2.5'],
    ['min=5 max=6 step=10', '5'],
    ['max=3 value=2 step=5', '2'],
    ['min=-10 max=10 step=3 value=0', '-1'],
    ['min=0 max=10 step=3 value=10', '9'],
    ['value=+5', '50'],
    ['value=5.', '50'],
    ['step=any value=33.3', '33.3'],
  ];
  const { node } = await render(
    rows
      .map(([attrs], i) => `<input id="r${i}" type="range" ${attrs}>`)
      .join(''),
  );
  await act();
  const { document } = view(node);
  rows.forEach(([attrs, value], i) => {
    assert.strictEqual(
      controlValue(findById(document, `r${i}`)!),
      value,
      attrs,
    );
  });
});

metric(
  "a range with a list draws a tick at each of its suggestions, where the thumb's centre is for that value",
  async () => {
    // html/semantics/forms/the-input-element/range-tick-marks-0*: each
    // enabled option of the datalist `list` names whose value is a number
    // between min and max, and nothing for a range with no list
    await rangesIn(
      '<input id="a" type="range" min="-100" max="100" list="p">' +
        '<input id="b" type="range" min="-40" max="40" list="p">' +
        '<input id="c" type="range">' +
        '<datalist id="p"><option value="0"><option value="-30">' +
        '<option value="30"><option value="50"><option value="x">' +
        '<option value="20" disabled></datalist>',
    );
    const ticks = (slider: DrawnNode) => {
      const box = slider.getClientRects()[0];
      return slider
        .parent!.children.filter((n) => n !== slider)
        .map((n) => (n as DrawnNode).getClientRects()[0])
        .map((r) => {
          assert.strictEqual(r.width, 1);
          assert.ok(r.y >= box.y + box.height / 2, 'under the track');
          return r.x + 0.5 - box.x;
        })
        .sort((x, y) => x - y);
    };
    /** Where the thumb's centre is at each share of the way, within the
     *  half pixel the layout's grid takes. */
    const at = (slider: DrawnNode, ...shares: number[]) => {
      const width = slider.getClientRects()[0].width;
      const got = ticks(slider);
      assert.strictEqual(got.length, shares.length, `ticks at ${got}`);
      shares.forEach((share, i) => {
        const want = 8 + share * (width - 16);
        assert.ok(Math.abs(got[i] - want) <= 0.5, `${got[i]} for ${want}`);
      });
    };
    const [a, b, c] = sliders();
    at(a, 0.35, 0.5, 0.65, 0.75);
    at(b, 0.125, 0.5, 0.875); // 50 is past max
    assert.ok(
      !c.parent!.children.some((n) => n !== c && !n.children.length),
      'a range with no list is the slider alone',
    );
  },
);

metric(
  'a drag moves a range as a browser does, an input as it goes and a change where it ended somewhere else',
  async () => {
    const r = await rangesIn(
      '<input id="a" type="range" min="0" max="100" step="10">',
    );
    const [slider] = sliders();
    assert.strictEqual(slider.props['aria-valuenow'], 50);

    // on the thumb a press moves nothing, whatever it is off its centre
    await r.move('a', 0.55, 0.5);
    await r.press();
    assert.deepStrictEqual(r.told, []);
    assert.strictEqual(r.value('a'), '50');
    // and from there the pointer is where the thumb is
    await r.move('a', 0.2, 0.5);
    assert.deepStrictEqual(r.told, ['input 20']);
    assert.strictEqual(slider.props['aria-valuenow'], 20, 'the thumb follows');
    // however far it wanders down
    await r.move('a', 0.5, 9);
    assert.deepStrictEqual(r.told, ['input 20', 'input 50']);
    // back where it started there is nothing to tell of
    await r.release();
    assert.deepStrictEqual(r.told, ['input 20', 'input 50']);

    r.told.length = 0;
    // beside the thumb a press takes it there
    await r.move('a', 0.2, 0.5);
    await r.press();
    assert.deepStrictEqual(r.told, ['input 20']);
    await r.release();
    assert.deepStrictEqual(r.told, ['input 20', 'change 20']);

    r.told.length = 0;
    // and out of the box it holds on to the pointer
    await r.press();
    await r.move('a', 3, 0.5);
    assert.deepStrictEqual(r.told, ['input 100']);
    await r.release();
    assert.deepStrictEqual(r.told, ['input 100', 'change 100']);
    assert.strictEqual(r.value('a'), '100');
  },
);

metric(
  'at a display scale of 2 a press lands where the pointer is',
  async () => {
    const r = await rangesIn(
      '<input id="a" type="range" min="0" max="100" step="10">' +
        '<input id="b" type="range" min="0" max="100" step="10" ' +
        'style="writing-mode:vertical-lr;direction:rtl">',
      { scale: 2 },
    );
    await r.move('a', 0.2, 0.5);
    await r.press();
    await r.release();
    assert.strictEqual(r.value('a'), '20');
    await r.move('b', 0.5, 0.8);
    await r.press();
    await r.release();
    assert.strictEqual(r.value('b'), '20');
  },
);

metric(
  'a press a page cancelled, or of another button, or on a disabled range, moves nothing',
  async () => {
    const r = await rangesIn(
      '<input id="a" type="range" min="0" max="100" step="10">',
      { cancels: 'mousedown' },
    );
    await r.move('a', 0.1, 0.5);
    await r.press();
    await r.move('a', 0.9, 0.5);
    await r.release();
    assert.strictEqual(r.value('a'), '50', 'cancelled');
    assert.strictEqual(r.el.focusedElement, null, 'and not focused');
    cleanup();

    const other = await rangesIn('<input id="a" type="range">');
    await other.move('a', 0.1, 0.5);
    await other.press(3);
    await other.release(3);
    assert.strictEqual(other.value('a'), '50', 'a secondary press');
    cleanup();

    const off = await rangesIn('<input id="a" type="range" disabled>');
    await off.move('a', 0.1, 0.5);
    await off.press();
    await off.release();
    assert.strictEqual(off.value('a'), '50', 'disabled');
    assert.deepStrictEqual(off.told, []);
  },
);

metric(
  "a range's keys and its ends are Chromium's in each writing mode",
  async () => {
    // From 50 with a step of 10, for each of up, down, left, right, Page Up,
    // Page Down, Home and End, then what a press near its start and near its
    // end along the page comes to.
    const rows: readonly [string, string, number[]][] = [
      ['', '', [60, 40, 40, 60, 60, 40, 0, 100, 0, 100]],
      ['', 'direction:rtl', [60, 40, 60, 40, 60, 40, 0, 100, 100, 0]],
      [
        '',
        'writing-mode:vertical-lr',
        [40, 60, 40, 60, 60, 40, 0, 100, 0, 100],
      ],
      [
        '',
        'writing-mode:vertical-rl',
        [40, 60, 40, 60, 60, 40, 0, 100, 0, 100],
      ],
      [
        '',
        'writing-mode:vertical-lr;direction:rtl',
        [60, 40, 40, 60, 60, 40, 0, 100, 100, 0],
      ],
      [
        '',
        'writing-mode:sideways-lr',
        [60, 40, 60, 40, 60, 40, 0, 100, 100, 0],
      ],
      [
        '',
        'writing-mode:sideways-lr;direction:rtl',
        [40, 60, 60, 40, 60, 40, 0, 100, 0, 100],
      ],
      [
        '',
        'writing-mode:sideways-rl',
        [40, 60, 40, 60, 60, 40, 0, 100, 0, 100],
      ],
      [
        '',
        'writing-mode:sideways-rl;direction:rtl',
        [60, 40, 40, 60, 60, 40, 0, 100, 100, 0],
      ],
      [
        'writing-mode:vertical-rl',
        '',
        [40, 60, 40, 60, 60, 40, 0, 100, 0, 100],
      ],
    ];
    const keys = [
      XK_UP,
      XK_DOWN,
      XK_LEFT,
      XK_RIGHT,
      XK_PAGE_UP,
      XK_PAGE_DOWN,
      XK_HOME,
      XK_END,
    ];
    for (const [around, style, answers] of rows) {
      const r = await rangesIn(
        `<div style="${around}"><input id="a" type="range" min="0" max="100" step="10" style="${style}"></div>`,
      );
      const [slider] = sliders();
      const vertical = /vertical|sideways/.test(style + around);
      const got: number[] = [];
      await act(() => slider.focus());
      for (const key of keys) {
        await r.set('a', '50');
        await r.key(key);
        got.push(Number(r.value('a')));
      }
      for (const share of [0.02, 0.98]) {
        await r.set('a', '50');
        await r.move('a', vertical ? 0.5 : share, vertical ? share : 0.5);
        await r.press();
        await r.release();
        got.push(Number(r.value('a')));
      }
      assert.deepStrictEqual(got, answers, `${around} ${style}`);
      cleanup();
    }
  },
);

metric(
  'a key on a range is its input and its change at once, from its own steps, and a page can keep it',
  async () => {
    const r = await rangesIn(
      '<input id="big" type="range" min="0" max="1000" value="500">' +
        '<input id="any" type="range" min="0" max="10" step="any" value="5">' +
        '<input id="base" type="range" value="5" step="2">',
    );
    const [big, any, base] = sliders();
    await act(() => big.focus());
    await r.key(XK_RIGHT);
    assert.deepStrictEqual(r.told, ['input 501', 'change 501']);
    await r.key(XK_PAGE_UP);
    assert.strictEqual(r.value('big'), '601', 'a tenth of the way');

    await act(() => any.focus());
    await r.key(XK_UP);
    assert.strictEqual(r.value('any'), '5.1', 'a hundredth of the way');
    await r.key(XK_PAGE_DOWN);
    assert.strictEqual(r.value('any'), '4.1');

    // counted from its value, which no `min` says otherwise of
    await act(() => base.focus());
    await r.key(XK_UP);
    assert.strictEqual(r.value('base'), '7');
    await r.key(XK_HOME);
    assert.strictEqual(r.value('base'), '1');
    await r.key(XK_END);
    assert.strictEqual(r.value('base'), '99');
    cleanup();

    const kept = await rangesIn('<input id="a" type="range">', {
      cancels: 'keydown',
    });
    await act(() => sliders()[0].focus());
    await kept.key(XK_RIGHT);
    assert.strictEqual(kept.value('a'), '50', 'a cancelled key moves nothing');
  },
);

metric(
  'a press focuses a range with no ring, and Tab reaches it with one',
  async () => {
    const r = await rangesIn('<input id="a" type="range">');
    const ring = () => styleOf(r.el, 'a').outlineStyle;
    await r.move('a', 0.2, 0.5);
    await r.press();
    await r.release();
    assert.strictEqual(r.el.focusedElement, r.element('a'));
    assert.strictEqual(ring(), 'none');
    cleanup();

    const tabbed = await rangesIn('<input id="a" type="range">');
    await tabbed.key(XK_TAB);
    assert.strictEqual(tabbed.el.focusedElement, tabbed.element('a'));
    assert.notStrictEqual(
      styleOf(tabbed.el, 'a').outlineStyle,
      'none',
      "the document draws the element's own outline",
    );
  },
);

metric('a script moves a range, and a reset puts it back', async () => {
  const r = await rangesIn(
    '<form id="f"><input id="a" type="range" value="10">' +
      '<button id="b" type="reset">x</button></form>',
  );
  const [slider] = sliders();
  await r.set('a', '70');
  assert.strictEqual(slider.props['aria-valuenow'], 70);
  assert.deepStrictEqual(r.told, [], 'a script is told nothing of its own');
  await r.set('a', '150');
  assert.strictEqual(r.value('a'), '100', 'kept to the line');
  assert.strictEqual(slider.props['aria-valuenow'], 100);

  await r.move('a', 0.2, 0.5);
  await r.press();
  await r.release();
  assert.notStrictEqual(r.value('a'), '100');
  await r.move('b', 0.5, 0.5);
  await r.press();
  await r.release();
  assert.strictEqual(r.value('a'), '10');
  assert.strictEqual(sliders()[0].props['aria-valuenow'], 10);
});

metric('a page hears a range as it moves, and moves it', async () => {
  const log: string[] = [];
  const result = await renderX11(
    h(
      'box',
      { style: { width: 400, height: 300 } },
      h(Html, {
        source:
          '<!DOCTYPE html><body style="margin:0">' +
          '<input id="a" type="range" min="0" max="100" step="10">' +
          '<script>' +
          'for (const type of ["input", "change"]) a.addEventListener(type, ' +
          '(e) => console.log(type, a.value, a.valueAsNumber + 1));' +
          'a.value = 30; console.log("set", a.value);' +
          'a.step = 5; a.max = 25; console.log("max", a.value, typeof a.value);' +
          'a.max = 100; console.log("kept", a.value);' +
          'a.addEventListener("change", () => { a.value = 40; console.log("again", a.value); });' +
          '</script>',
        baseUrl: 'https://example.test/',
        partial: false,
        scripts: { log: (_: string, text: string) => log.push(text) },
      } as never),
    ),
    { width: 400, height: 300, fonts: FONTS! },
  );
  const server = (
    result as unknown as {
      server: {
        injectPointerMove(x: number, y: number): void;
        injectButton(button: number, down: boolean): void;
      };
    }
  ).server;
  const step = () =>
    act(async () => {
      await new Promise((go) => setTimeout(go, 30));
    });
  await waitFor(() => assert.ok(log.includes('kept 25'), log.join()));
  assert.deepStrictEqual(log, ['set 30', 'max 25 string', 'kept 25']);
  await waitFor(() =>
    assert.strictEqual(sliders()[0].props['aria-valuenow'], 25),
  );

  server.injectPointerMove(120, 10);
  await step();
  server.injectButton(1, true);
  await step();
  server.injectButton(1, false);
  await step();
  assert.deepStrictEqual(log.slice(-3), [
    'input 95 96',
    'change 95 96',
    'again 40',
  ]);
  await waitFor(() =>
    assert.strictEqual(sliders()[0].props['aria-valuenow'], 40),
  );
});

metric(
  "a range draws what a page's rules draw of it, and takes its look back where they do not",
  async () => {
    const { result, node } = await render(
      `<style>
      body { margin: 0 }
      div { height: 40px }
      .fancy { appearance: none; width: 200px; height: 8px; background: #0000ff }
      .fancy::-webkit-slider-thumb {
        appearance: none; width: 20px; height: 20px; border-radius: 50%;
        background: #00ff00;
      }
      .track { appearance: none; width: 200px; background: transparent }
      .track::-webkit-slider-runnable-track {
        height: 6px; background: #ff00ff; border-radius: 3px;
      }
      .track::-webkit-slider-thumb {
        appearance: none; width: 14px; height: 14px; margin-top: -4px;
        background: #ff8000;
      }
      .plain { width: 200px; background: #0000ff; border: 3px solid #ff0000 }
      .auto::-webkit-slider-thumb { background: #00ff00 }
      </style>
      <div><input id="f" class="fancy" type="range" value="0"></div>
      <div><input id="t" class="track" type="range" value="0"></div>
      <div><input id="p" class="plain" type="range"></div>
      <div><input id="a" class="auto" type="range" value="0"></div>`,
      300,
    );
    await act();
    const el = view(node);
    const at = async (id: string, x: number, y: number) => {
      const box = el.elementRect(findById(el.document, id)!)!;
      const origin = el.getClientRects()[0];
      return pixelAt(result.ctx, origin.x + box.x + x, origin.y + box.y + y);
    };
    // the thumb, centred in the box and hanging out of it, and the box's own
    // ground past it
    assert.deepStrictEqual((await at('f', 10, 4)).slice(0, 3), [0, 255, 0]);
    assert.deepStrictEqual((await at('f', 100, 4)).slice(0, 3), [0, 0, 255]);
    // on a track of its own, brought back to it by its margin
    assert.strictEqual(boxOf(el, 't').height, 6, 'as thick as the track');
    assert.deepStrictEqual((await at('t', 7, 3)).slice(0, 3), [255, 128, 0]);
    assert.deepStrictEqual((await at('t', 100, 3)).slice(0, 3), [255, 0, 255]);
    // a range the page left alone draws neither its border nor its ground
    const plain = (await at('p', 1, 1)).slice(0, 3);
    assert.notDeepStrictEqual(plain, [255, 0, 0], 'no border');
    assert.notDeepStrictEqual((await at('p', 100, 1)).slice(0, 3), [0, 0, 255]);
    // and a thumb rule that keeps its `appearance` changes nothing
    assert.notDeepStrictEqual((await at('a', 8, 8)).slice(0, 3), [0, 255, 0]);
  },
);

metric(
  "a range whose thumb is centred by a transform stands on its track, in a box that holds the track's margins",
  async () => {
    // joshwcomeau.com/shadow-palette/: Chromium makes this 27px thick (a 3px
    // track and 12px above and below) with the thumb's centre on the track's
    const { result, node } = await render(
      `<style>
      body { margin: 0 }
      #r { display: block; width: 200px; appearance: none; background: transparent;
        --handle: 24px; --track: 3px }
      #r::-webkit-slider-thumb { appearance: none; width: var(--handle);
        height: var(--handle); border-radius: 50px; background: #00ff00;
        transform: translateY(calc(-50% + (var(--track) / 2))) }
      #r::-webkit-slider-runnable-track { width: calc(100% - var(--handle));
        height: var(--track); background: #ff00ff;
        margin: calc(var(--handle) / 2); margin-left: 0; margin-right: 0 }
      </style><input id="r" type="range" value="0">`,
      300,
    );
    await act();
    const el = view(node);
    assert.strictEqual(boxOf(el, 'r').height, 27, 'track and its margins');
    const box = el.elementRect(findById(el.document, 'r')!)!;
    const origin = el.getClientRects()[0];
    const at = (x: number, y: number) =>
      pixelAt(result.ctx, origin.x + box.x + x, origin.y + box.y + y);
    assert.deepStrictEqual((await at(12, 13)).slice(0, 3), [0, 255, 0]);
    // the top of the thumb is 1.5px down, not 12
    assert.deepStrictEqual((await at(12, 3)).slice(0, 3), [0, 255, 0]);
  },
);

metric(
  'a range whose thumb is drawn in a gradient still has a thumb',
  async () => {
    // joshwcomeau.com/shadow-palette/: the thumb's `:focus` background is a
    // radial gradient over a conic one, and a thumb with no flat colour was
    // transparent, so a focused slider showed no handle at all
    const { result, node } = await render(
      `<style>
      body { margin: 0 }
      #r { display: block; width: 200px; height: 24px; appearance: none;
        background: transparent }
      #r::-webkit-slider-thumb { appearance: none; width: 24px; height: 24px;
        border-radius: 50px;
        background: radial-gradient(#00ff0000, #00ff0000 40%),
          conic-gradient(#00ff00, #00ff00) }
      #r::-webkit-slider-runnable-track { height: 24px; background: transparent }
      </style><input id="r" type="range" value="0">`,
      300,
    );
    await act();
    const el = view(node);
    const box = el.elementRect(findById(el.document, 'r')!)!;
    const origin = el.getClientRects()[0];
    const pixel = await pixelAt(
      result.ctx,
      origin.x + box.x + 12,
      origin.y + box.y + 12,
    );
    assert.deepStrictEqual(pixel.slice(0, 3), [0, 255, 0]);
  },
);

test("a stylesheet's pseudo-classes of a control's state answer as Chromium's do", async () => {
  const { node } = await render(CONTROL_STATE_SOURCE, 800);
  await act();
  const el = view(node);
  const matchers = CONTROL_STATE_PSEUDOS.map((pseudo) => ({
    pseudo,
    match: (
      el as unknown as {
        _cascade: {
          _compile(selector: string): ((el: unknown) => boolean) | null;
        };
      }
    )._cascade._compile(pseudo),
  }));
  for (const { pseudo, match } of matchers) {
    assert.ok(match, `${pseudo} is refused`);
  }
  const differ: string[] = [];
  for (const [id, want] of Object.entries(CHROME_CONTROL_STATES)) {
    const element = findById(el.document, id);
    assert.ok(element, id);
    const got = matchers
      .filter(({ match }) => match!(element))
      .map(({ pseudo }) => pseudo)
      .join(' ');
    if (got !== want) differ.push(`${id}: ${got}, where Chromium has ${want}`);
  }
  assert.deepStrictEqual(differ, []);
});

test("the UA sheet's :disabled turns on nothing a document that reads no control's state would pay for", async () => {
  // `readsControls` is what has every change asked what it moved of a
  // control's state, and a keystroke tell the cascade: `:disabled` reads a
  // fieldset's first legend apart from it (`legendMovedIn`)
  const { node } = await render('<p>text</p><input id="i">', 300);
  await act();
  const el = view(node) as HtmlViewNode & { readsControls: boolean };
  assert.strictEqual(el.readsControls, false);
});

test('a legend put first in a disabled fieldset turns :disabled for what each legend holds, in a rule and in what it styles', async () => {
  // WPT's `disabled-nested-legend.html`, as a rule reads it
  const { node } = await render(
    '<style>input:disabled{color:#ff0000} input:enabled{color:#008000}</style>' +
      '<fieldset disabled id="c"><legend><fieldset id="d"><input id="i3"></fieldset></legend>' +
      '<legend><input id="i4"></legend></fieldset>',
    300,
  );
  await act();
  const el = view(node);
  const colour = (id: string) =>
    el.computedStyle(findById(el.document, id)!)?.color;
  assert.strictEqual(colour('i3'), 'rgb(0, 128, 0)', 'in the first legend');
  assert.strictEqual(colour('i4'), 'rgb(255, 0, 0)', 'in the second');
  const fieldset = findById(el.document, 'c')!;
  const doc = new HtmlSource();
  doc.setSource('<legend></legend>', true);
  const legend = doc.document.children.find((n) => n.type === 'tag') as Element;
  removeElement(legend);
  prependChild(fieldset, legend);
  el.touchDocument([
    {
      type: 'childList',
      target: fieldset,
      addedNodes: [legend],
      removedNodes: [],
    },
  ]);
  await act();
  assert.strictEqual(colour('i3'), 'rgb(255, 0, 0)', 'no longer the first');
  assert.strictEqual(colour('i4'), 'rgb(255, 0, 0)');
  // and taken out again
  removeElement(legend);
  el.touchDocument([
    {
      type: 'childList',
      target: fieldset,
      addedNodes: [],
      removedNodes: [legend],
    },
  ]);
  await act();
  assert.strictEqual(colour('i3'), 'rgb(0, 128, 0)');
});

test("two controls alike in every attribute, in a disabled fieldset's first legend and its second, share no style", async () => {
  // the sharing key is an element's ancestors' tags and attributes, which
  // are the same for both: it says which legend is the first
  const { node } = await render(
    '<style>input:disabled{color:#ff0000} input:enabled{color:#008000}</style>' +
      '<fieldset disabled><legend><input class="x"></legend>' +
      '<legend><input class="x"></legend><input class="x"></fieldset>',
    300,
  );
  await act();
  const el = view(node);
  const inputs = getElementsByTagName('input', el.document);
  assert.deepStrictEqual(
    inputs.map((input) => el.computedStyle(input)?.color),
    ['rgb(0, 128, 0)', 'rgb(255, 0, 0)', 'rgb(255, 0, 0)'],
  );
});

/** A rule's ink on an element: which of a test's rules is in force. */
const inkOf = (el: HtmlViewNode, id: string): string | undefined =>
  el.computedStyle(findById(el.document, id)!)?.color;

const RED = 'rgb(255, 0, 0)';
const GREEN = 'rgb(0, 128, 0)';
const BLACK = 'rgb(0, 0, 0)';

/** A document that is black where no test's rule says otherwise. */
const renderInk = (
  source: string,
  ...rest: [number?, Record<string, unknown>?]
) =>
  render(`<style>html, input, button{color:#000000}</style>${source}`, ...rest);

test('what a user types turns the rules on its state, and a :has() around them, as it types', async () => {
  // Typed text is in no attribute, and a rule on `:invalid` had to follow it
  // from `FormState`, and `:has(:invalid)` to keep none of what it answered
  const { node } = await renderInk(
    '<style>body{margin:0}' +
      'input:invalid{color:#ff0000} input:valid{color:#008000}' +
      '#n:out-of-range{color:#ff0000} #n:in-range{color:#008000}' +
      '#p:placeholder-shown{color:#ff0000}' +
      '.w:has(input:invalid) b{color:#ff0000}' +
      '.x:has(#n:out-of-range) b{color:#ff0000}' +
      '.y:has(:placeholder-shown) b{color:#ff0000}' +
      'form:invalid i{color:#ff0000}</style>' +
      '<form><div class="w"><input id="r" required placeholder="r">' +
      '<b id="rb">b</b></div>' +
      '<div class="x"><input id="n" type="number" min="5" placeholder="n">' +
      '<b id="nb">b</b></div>' +
      '<div class="y"><input id="p" placeholder="p"><b id="pb">b</b></div>' +
      '<i id="f">f</i></form>',
  );
  await act();
  const el = view(node);
  const field = (hint: string) => screen.getByPlaceholder(hint) as DrawnNode;

  assert.strictEqual(inkOf(el, 'r'), RED);
  assert.strictEqual(inkOf(el, 'rb'), RED);
  assert.strictEqual(inkOf(el, 'f'), RED);
  await userEvent.type(field('r'), 'x');
  await act();
  assert.strictEqual(inkOf(el, 'r'), GREEN);
  assert.strictEqual(inkOf(el, 'rb'), BLACK, 'the :has() came off');
  assert.strictEqual(inkOf(el, 'f'), BLACK, 'and so did the form');
  await userEvent.key(XK_BACKSPACE);
  await act();
  assert.strictEqual(inkOf(el, 'r'), RED);
  assert.strictEqual(inkOf(el, 'rb'), RED, 'and went on again');
  assert.strictEqual(inkOf(el, 'f'), RED);

  assert.strictEqual(inkOf(el, 'n'), GREEN, 'an empty field is in range');
  await userEvent.type(field('n'), '1');
  await act();
  assert.strictEqual(inkOf(el, 'n'), RED);
  assert.strictEqual(inkOf(el, 'nb'), RED);
  await userEvent.type(field('n'), '0', { skipClick: true });
  await act();
  assert.strictEqual(inkOf(el, 'n'), GREEN);
  assert.strictEqual(inkOf(el, 'nb'), BLACK);

  assert.strictEqual(inkOf(el, 'p'), RED);
  assert.strictEqual(inkOf(el, 'pb'), RED);
  await userEvent.type(field('p'), 'x');
  await act();
  assert.notStrictEqual(inkOf(el, 'p'), RED);
  // the other two fields still show theirs: the first is empty again
  await userEvent.key(XK_BACKSPACE);
  await act();
  assert.strictEqual(inkOf(el, 'p'), RED);
});

test('a keystroke that moves no answer is told to no rule, and a document with none hears nothing', async () => {
  // A restyle per keystroke would run the cascade and lay the document out
  // for each: `typed` compares what a rule can read of the field
  const count = async (rules: string) => {
    const { node, result } = await renderInk(
      `<style>${rules}</style><input placeholder="a">`,
    );
    await act();
    const el = view(node);
    const touchDocument = el.touchDocument;
    let told = 0;
    el.touchDocument = function (this: HtmlViewNode, ...a) {
      told += 1;
      touchDocument.apply(this, a);
    };
    await userEvent.type(screen.getByPlaceholder('a') as DrawnNode, 'abc');
    await act();
    result.unmount();
    return told;
  };
  assert.strictEqual(await count('p{color:#ff0000}'), 0);
  assert.strictEqual(
    await count('input:placeholder-shown{color:#ff0000}'),
    1,
    'the first letter takes the placeholder away, and the rest move nothing',
  );
});

test('two forms alike but for what is typed in them take the rules on their state apart', async () => {
  // Alike in every attribute, down to no `id`, they are a style shared,
  // which only `UNSHAREABLE` keeps apart, however the rule is spelt. A field
  // would not show it: the UA sheet's rules keep an `<input>` to its own.
  const { node } = await renderInk(
    '<style>FORM:INVALID{color:#ff0000}</style>' +
      '<form><input required placeholder="a"></form>' +
      '<form><input required placeholder="a"></form>',
  );
  await act();
  const el = view(node);
  const [one, other] = [...elementsIn(el.document)].filter(
    (e) => e.name === 'form',
  );
  const ink = (e: Element) => el.computedStyle(e)?.color;
  assert.strictEqual(ink(one), RED);
  assert.strictEqual(ink(other), RED);
  await userEvent.type(
    screen.all((n) => n.kind === 'textinput')[0] as DrawnNode,
    'x',
  );
  await act();
  assert.strictEqual(ink(one), BLACK);
  assert.strictEqual(ink(other), RED);
  el.touchDocument();
  await act();
  assert.strictEqual(ink(one), BLACK, 'and a whole restyle agrees');
  assert.strictEqual(ink(other), RED);
});

test('a field shows the user its validity once they leave it, a form once they try to send it, and a reset takes both back', async () => {
  // Chromium's order: nothing while they type, and an edit that came back
  // to where it began counts all the same
  const { node } = await renderInk(
    '<style>input:user-invalid{color:#ff0000} input:user-valid{color:#008000}' +
      '.w:has(:user-invalid) b{color:#ff0000}</style>' +
      '<form id="f"><div class="w"><input id="a" required placeholder="a">' +
      '<b id="ab">b</b></div>' +
      '<input id="b" required placeholder="b">' +
      '<input id="c" placeholder="c"><button id="go">go</button>' +
      '<button id="again" type="reset">again</button></form>',
    400,
    { onSubmit: () => {} },
  );
  await act();
  const el = view(node);
  const field = (hint: string) => screen.getByPlaceholder(hint) as DrawnNode;

  assert.strictEqual(inkOf(el, 'a'), BLACK);
  await userEvent.type(field('a'), 'x');
  await act();
  assert.strictEqual(inkOf(el, 'a'), BLACK, 'not as they type');
  await userEvent.key(XK_BACKSPACE);
  await act();
  await act(async () => field('a').blur());
  await act();
  assert.strictEqual(inkOf(el, 'a'), RED, 'an edit, undone, is one');
  assert.strictEqual(inkOf(el, 'ab'), RED, 'and a :has() hears of it');
  await act(async () => field('b').focus());
  await act(async () => field('b').blur());
  await act();
  assert.strictEqual(inkOf(el, 'b'), BLACK, 'passing through is no edit');
  assert.strictEqual(inkOf(el, 'c'), BLACK);

  // a press on the form's button, which is refused and shows all of it
  const go = el.elementRect(findById(el.document, 'go')!)!;
  const target = el as unknown as DrawnNode;
  await act(async () => {
    const at = {
      dx: go.x + go.width / 2 - target.abs.width / 2,
      dy: go.y + go.height / 2 - target.abs.height / 2,
    };
    fireEvent.mouseDown(target, at);
    fireEvent.mouseUp(target, at);
  });
  await act();
  assert.strictEqual(inkOf(el, 'b'), RED);
  assert.strictEqual(inkOf(el, 'c'), GREEN);

  await act(async () => el.interactive!.reset(findById(el.document, 'f')!));
  await act();
  assert.strictEqual(inkOf(el, 'a'), BLACK);
  assert.strictEqual(inkOf(el, 'ab'), BLACK);
  assert.strictEqual(inkOf(el, 'b'), BLACK);
  assert.strictEqual(inkOf(el, 'c'), BLACK);
});

test('an attempt to send a form from a script shows what is wrong, and asking what is wrong does not', async () => {
  const { node } = await renderInk(
    '<style>input:user-invalid{color:#ff0000}</style>' +
      '<form id="f"><input id="a" required></form>',
  );
  await act();
  const el = view(node);
  const form = findById(el.document, 'f')!;
  assert.strictEqual(el.interactive!.reportValidity(form, null), false);
  await act();
  assert.strictEqual(inkOf(el, 'a'), BLACK, '`reportValidity()` asks');
  assert.strictEqual(el.interactive!.reportValidity(form, null, true), false);
  await act();
  assert.strictEqual(inkOf(el, 'a'), RED, '`requestSubmit()` tries');
});

test('a radio ticked takes :indeterminate off the rest of its group, and a :has() around one it was not', async () => {
  const { node } = await renderInk(
    '<style>input:indeterminate{outline-color:#ff0000}' +
      '.w:has(:indeterminate) b{color:#ff0000}</style>' +
      '<div class="w"><input type="radio" name="g" id="a"><b id="ab">b</b></div>' +
      '<div class="w"><input type="radio" name="g" id="c"><b id="cb">b</b></div>',
  );
  await act();
  const el = view(node);
  assert.strictEqual(inkOf(el, 'ab'), RED);
  assert.strictEqual(inkOf(el, 'cb'), RED);
  await act(async () => {
    el.interactive!.setControlValue(findById(el.document, 'a')!, true);
  });
  await act();
  assert.strictEqual(inkOf(el, 'ab'), BLACK);
  assert.strictEqual(inkOf(el, 'cb'), BLACK, 'the one not ticked went too');
});

test('a box the user unticks is still :default, and a form’s first button follows the buttons', async () => {
  const { node } = await renderInk(
    '<style>:default{color:#ff0000}form:has(button:default) > b{color:#ff0000}</style>' +
      '<input id="c" type="checkbox" checked>' +
      '<form id="f"><button id="a">a</button><button id="z">z</button>' +
      '<b id="b">b</b></form>',
  );
  await act();
  const el = view(node);
  const byId = (id: string) => findById(el.document, id)!;
  assert.strictEqual(inkOf(el, 'c'), RED);
  await act(async () => {
    el.interactive!.setControlValue(byId('c'), false);
  });
  await act();
  assert.strictEqual(inkOf(el, 'c'), RED);
  assert.strictEqual(inkOf(el, 'a'), RED);
  assert.strictEqual(inkOf(el, 'z'), BLACK);
  assert.strictEqual(inkOf(el, 'b'), RED);
  const form = byId('f');
  const take = async (button: Element) => {
    removeElement(button);
    await act(async () => {
      el.touchDocument([
        {
          type: 'childList',
          target: form,
          addedNodes: [],
          removedNodes: [button],
        },
      ]);
    });
    await act();
  };
  const last = byId('z');
  await take(byId('a'));
  assert.strictEqual(inkOf(el, 'z'), RED, 'what was second is first now');
  assert.strictEqual(inkOf(el, 'b'), RED);
  await take(last);
  assert.strictEqual(inkOf(el, 'b'), BLACK, 'and with none the :has() is off');
  appendChild(form, last);
  await act(async () => {
    el.touchDocument([
      {
        type: 'childList',
        target: form,
        addedNodes: [last],
        removedNodes: [],
      },
    ]);
  });
  await act();
  assert.strictEqual(inkOf(el, 'b'), RED, 'and on again');
});

test('a fieldset and a form answer for what they hold, and a script that changes one control reaches them', async () => {
  const { node } = await renderInk(
    '<style>fieldset:invalid > b, form:invalid > b{color:#ff0000}' +
      '.w:has(fieldset:invalid) > i{color:#ff0000}</style>' +
      '<form id="f"><div class="w"><fieldset id="s">' +
      '<div><input id="a"></div><b id="fb">b</b></fieldset><i id="wi">i</i></div>' +
      '<b id="b">b</b></form><input id="out" form="f">',
  );
  await act();
  const el = view(node);
  const byId = (id: string) => findById(el.document, id)!;
  const required = async (id: string, on: boolean) => {
    const target = byId(id);
    if (on) target.attribs.required = '';
    else delete target.attribs.required;
    await act(async () => {
      el.touchDocument([
        {
          type: 'attributes',
          target,
          attributeName: 'required',
          oldValue: on ? null : '',
        },
      ]);
    });
    await act();
  };
  assert.strictEqual(inkOf(el, 'fb'), BLACK);
  await required('a', true);
  assert.strictEqual(inkOf(el, 'fb'), RED);
  assert.strictEqual(inkOf(el, 'b'), RED);
  assert.strictEqual(inkOf(el, 'wi'), RED);
  await required('a', false);
  assert.strictEqual(inkOf(el, 'fb'), BLACK);
  assert.strictEqual(inkOf(el, 'b'), BLACK);
  assert.strictEqual(inkOf(el, 'wi'), BLACK);
  // what a form owns by its `form` attribute, from outside it
  await required('out', true);
  assert.strictEqual(inkOf(el, 'b'), RED);
  assert.strictEqual(inkOf(el, 'fb'), BLACK, 'and no fieldset holds it');
});

test(':read-write and :read-only are every field and element, and a contenteditable’s', async () => {
  // css-select's aliases asked for a `type` written out, and of a text
  // field alone: a bare `<input>` was neither
  const { node } = await renderInk(
    '<style>:read-write{color:#008000} p:read-only, i:read-only{color:#ff0000}</style>' +
      '<input id="i"><i id="n">n</i>' +
      '<div contenteditable><p id="e">e</p></div><p id="o">o</p>',
  );
  await act();
  const el = view(node);
  assert.strictEqual(inkOf(el, 'i'), GREEN);
  assert.strictEqual(inkOf(el, 'n'), RED);
  assert.strictEqual(inkOf(el, 'e'), GREEN);
  assert.strictEqual(inkOf(el, 'o'), RED);
});

test('a :has() of :read-write or :read-only follows the attributes they read', async () => {
  const { node } = await renderInk(
    '<style>.w:has(input:read-write) > b{color:#008000}' +
      '.w:has(input:read-only) > b{color:#ff0000}</style>' +
      '<div class="w"><input id="i"><b id="b">b</b></div>',
  );
  await act();
  const el = view(node);
  const target = findById(el.document, 'i')!;
  assert.strictEqual(inkOf(el, 'b'), GREEN);
  const readonly = async (on: boolean) => {
    const oldValue = on ? null : '';
    if (on) target.attribs.readonly = '';
    else delete target.attribs.readonly;
    await act(async () => {
      el.touchDocument([
        { type: 'attributes', target, attributeName: 'readonly', oldValue },
      ]);
    });
    await act();
  };
  await readonly(true);
  assert.strictEqual(inkOf(el, 'b'), RED);
  await readonly(false);
  assert.strictEqual(inkOf(el, 'b'), GREEN);
});

test(':dir() is the nearest dir’s, or the first strong letter’s, and a text that turns reaches what it holds', async () => {
  const { node } = await renderInk(
    '<style>:dir(rtl) > b{color:#ff0000}.w:has(p:dir(rtl)) > i{color:#ff0000}</style>' +
      '<div dir="rtl"><section><b id="in">b</b></section></div>' +
      '<div dir="auto" id="auto"><span id="s">hello</span><b id="t">b</b></div>' +
      '<div class="w"><p dir="auto" id="w">hello</p><i id="wi">i</i></div>',
  );
  await act();
  const el = view(node);
  assert.strictEqual(inkOf(el, 'in'), RED);
  assert.strictEqual(inkOf(el, 't'), BLACK);
  assert.strictEqual(inkOf(el, 'wi'), BLACK);
  const write = async (holder: Element, words = 'مرحبا') => {
    const text = holder.children[0] as unknown as { data: string };
    text.data = words;
    await act(async () => {
      el.touchDocument([{ type: 'characterData', target: text as never }]);
    });
    await act();
  };
  await write(findById(el.document, 's')!);
  assert.strictEqual(inkOf(el, 't'), RED, 'all it holds turns with it');
  await write(findById(el.document, 'w')!);
  assert.strictEqual(inkOf(el, 'wi'), RED, 'and a :has() around it hears');
  await write(findById(el.document, 'w')!, 'hello');
  assert.strictEqual(inkOf(el, 'wi'), BLACK, 'and turns off with it');
  // what took its text out of the first letter's way
  const s = findById(el.document, 's')!;
  s.attribs.dir = 'ltr';
  await act(async () => {
    el.touchDocument([
      {
        type: 'attributes',
        target: s,
        attributeName: 'dir',
        oldValue: null,
      },
    ]);
  });
  await act();
  assert.strictEqual(inkOf(el, 't'), BLACK, 'a `dir` in it is passed over');
});

test('an element whose direction is its text’s is set in it, and turns with it', async () => {
  // HTML 15.3.5: `[dir=auto]` and a <bdi> are `direction: ltr` or `rtl` by
  // `:dir()`, so their `start` is their text's side. A `dir=auto` box of
  // right-to-left text was set in its parent's direction, and `text-align:
  // start` put it at the left (WPT's text-align-start-009).
  const { node } = await renderInk(
    '<p dir="auto" id="a">&rlm;abc</p><p dir="auto" id="b">abc</p>' +
      '<div dir="rtl"><bdi id="c">abc</bdi></div>',
  );
  await act();
  const el = view(node);
  const direction = (id: string) =>
    el.computedStyle(findById(el.document, id)!)?.direction;
  assert.strictEqual(direction('a'), 'rtl');
  assert.strictEqual(direction('b'), 'ltr');
  assert.strictEqual(direction('c'), 'ltr', 'its own, not its parent’s');
  const holder = findById(el.document, 'b')!;
  const text = holder.children[0] as unknown as { data: string };
  text.data = 'مرحبا';
  await act(async () => {
    el.touchDocument([{ type: 'characterData', target: text as never }]);
  });
  await act();
  assert.strictEqual(direction('b'), 'rtl');
});

test('a dir=auto field takes its direction from the text a script gives it', async () => {
  // HTML 3.2.6.4: a `dir=auto` input's direction is its value's first
  // strong letter's, and so its style's (`autoDirected`). A value a script
  // set left the field in the direction of the value it had, and its widget
  // read left to right (WPT's dir_auto-input-script-*)
  type Internals = {
    setControlValue(el: unknown, value: string | boolean): boolean;
  };
  let handle: ReturnType<typeof useHtmlHandle> | null = null;
  function Form() {
    handle = useHtmlHandle();
    return h(Html, {
      source: '<input id="i" dir="auto" value="abc">',
      partial: false,
      ref: handle.ref,
    });
  }
  await renderX11(
    h('box', { style: { width: 400, flexDirection: 'column' } }, h(Form)),
    FONTS
      ? { width: 440, height: 200, fonts: FONTS }
      : { backend: 'mock', width: 440, height: 200 },
  );
  await act();
  const node = screen.all((n) => n.kind === 'htmlview')[0] as unknown as {
    computedStyle(e: unknown): { direction: string } | null;
  };
  const input = findById(handle!.document, 'i')!;
  assert.strictEqual(node.computedStyle(input)?.direction, 'ltr');
  await act(async () => {
    (handle as unknown as Internals).setControlValue(input, 'אבג abc');
  });
  await act();
  assert.strictEqual(node.computedStyle(input)?.direction, 'rtl');
  await waitFor(() => {
    const [field] = screen.all((n) => n.kind === 'textinput') as unknown as {
      style: { direction?: string };
    }[];
    assert.strictEqual(field.style.direction, 'rtl');
  });
});

metric(
  'a label that ticks a radio shows what its :checked shows, restyled in place and drawn as a build draws it',
  async () => {
    // A slide deck of radio buttons, each `:checked` showing the slide after
    // it and every other slide `visibility: hidden` and faded out, a stacking
    // context either way: a tick is a restyle,
    // which no box reads, where it built and laid out the whole deck at
    // every change of slide. The text of the slide shown was set hidden, and
    // is drawn in its colour.
    const { result, node } = await render(
      '<style>body{margin:0;background:#fff}form{position:relative;height:80px}' +
        '.t{position:absolute;opacity:0;width:1px;height:1px}' +
        '.s{position:absolute;top:0;left:0;width:300px;height:80px;' +
        'visibility:hidden;opacity:0;background:#eef;color:#000;font-size:20px}' +
        '.t:checked + .s{visibility:visible;opacity:1;z-index:1}</style>' +
        '<form><input class="t" type="radio" name="g" id="a" checked>' +
        '<div class="s"><label id="next" for="b">first, then next</label></div>' +
        '<input class="t" type="radio" name="g" id="b">' +
        '<div class="s"><label for="a">second page</label></div></form>',
    );
    await act();
    const el = view(node);
    const before = treeOf(el);
    const server = (
      result as unknown as {
        server: {
          injectPointerMove(x: number, y: number): void;
          injectButton(button: number, down: boolean): void;
        };
      }
    ).server;
    const [x, y] = pointIn(el, 'next');
    await act(async () => {
      server.injectPointerMove(Math.round(x), Math.round(y));
      server.injectButton(1, true);
      server.injectButton(1, false);
      await new Promise((go) => setTimeout(go, 20));
    });
    await act();
    assert.ok(
      findById(el.document, 'b')!.attribs.checked !== undefined,
      'the label ticked the second radio',
    );
    assert.strictEqual(treeOf(el), before, 'not built again');
    const drawn = await snapshot(result, el);
    assert.strictEqual(bytesApart(drawn, await rebuilt(result, el)), 0);
  },
);

metric(
  "a button's padding runs along its text, in a vertical writing mode too",
  async () => {
    // Chrome's sheet gives a button `padding-block: 1px; padding-inline:
    // 6px`, so a vertical one is a horizontal one turned (WPT's
    // forms/button-appearance-none-vertical, which an empty button drew as
    // wide as a horizontal one)
    const { node } = await render(
      '<style>body{margin:0}button{appearance:none}</style>' +
        '<button id="h"></button><br>' +
        '<button id="v" style="writing-mode:vertical-lr"></button>',
    );
    const el = view(node);
    const h = boxOf(el, 'h') as LaidBox & { padTop: number; padLeft: number };
    const v = boxOf(el, 'v') as LaidBox & { padTop: number; padLeft: number };
    assert.deepStrictEqual([h.padTop, h.padLeft], [1, 6], 'across');
    assert.deepStrictEqual([v.padTop, v.padLeft], [6, 1], 'and turned');
    assert.strictEqual(v.width, h.height);
    assert.strictEqual(v.height, h.width);
  },
);

metric(
  'a list box at appearance: base-select draws its options as the page styles them, a checkmark before each, and still takes a press',
  async () => {
    // CSS UI 4's customizable select, as Chrome 158 draws one: its base
    // look — a border of its colour, no fill, `max(24px, 1lh)` a row and its
    // `size` rows tall — its options flex rows showing the markup they hold
    // with a `::checkmark` first, hidden where the option is not checked.
    // Shown as the palette's list box, each option was its label's text.
    const changes: [string | undefined, unknown][] = [];
    await renderX11(
      h(
        'box',
        { style: { width: 400, flexDirection: 'column' } },
        h(Html, {
          source:
            '<style>body{margin:0;color:#000}' +
            '.b{appearance:base-select;font-size:16px}</style>' +
            '<select class="b" id="l" size="4"><option id="one">One</option>' +
            '<option id="two" selected><b id="bold">Two</b> <i>2</i></option>' +
            '<option id="three">Three</option></select>' +
            '<select id="plain" size="4"><option id="p"><b id="pb">P</b></option></select>',
          partial: false,
          onControlChange: (
            el: { attribs: Record<string, string> },
            v: unknown,
          ) => void changes.push([el.attribs.id, v]),
          'data-testname': 'doc',
        }),
      ),
      { width: 440, height: 200, fonts: FONTS! },
    );
    const el = view(screen.getByTestName('doc') as DrawnNode);
    const style = (id: string) => el.computedStyle(findById(el.document, id)!)!;
    assert.strictEqual(style('l').appearance, 'base-select');
    assert.strictEqual(style('plain').appearance, 'auto');
    // Chrome's: four rows of 24px and its border, which is its colour's
    const box = boxOf(el, 'l');
    assert.strictEqual(box.height, 4 * 24 + 2);
    assert.strictEqual(style('l')['border-top-color'], 'rgb(0, 0, 0)');
    assert.strictEqual(style('l')['background-color'], 'rgba(0, 0, 0, 0)');
    const option = style('two');
    assert.strictEqual(option.display, 'flex');
    assert.strictEqual(option['padding-left'], '8px');
    assert.strictEqual(option['column-gap'], '8px');
    assert.strictEqual(boxOf(el, 'two').height, 24);
    // what an option holds is drawn, where a plain list box shows its text
    assert.ok(boxOf(el, 'bold'), "an option's <b> has a box");
    assert.throws(() => boxOf(el, 'pb'), 'and not in a plain list box');
    // a checkmark first in each option, shown on the checked one alone
    type Styled = LaidBox & { style: { visibility: string } };
    const marks = (id: string) =>
      (boxOf(el, id).children as Styled[]).filter(
        (b) => b.pseudo === 'checkmark',
      );
    for (const [id, shown] of [
      ['one', 'hidden'],
      ['two', 'visible'],
      ['three', 'hidden'],
    ] as const) {
      assert.strictEqual(marks(id).length, 1, `${id}: one checkmark`);
      assert.strictEqual(boxOf(el, id).children[0].pseudo, 'checkmark');
      assert.strictEqual(marks(id)[0].style.visibility, shown, id);
    }
    // and a press on what an option holds selects the option
    const target = el as unknown as DrawnNode;
    const b = boxOf(el, 'one');
    await act(async () => {
      const dx = b.x + b.width / 2 - target.abs.width / 2;
      const dy = b.y + b.height / 2 - target.abs.height / 2;
      fireEvent.mouseDown(target, { dx, dy });
      fireEvent.mouseUp(target, { dx, dy });
    });
    assert.deepStrictEqual(changes, [['l', 'One']]);
    await act(async () => {});
    assert.strictEqual(
      marks('one')[0].style.visibility,
      'visible',
      'the checkmark follows the selection',
    );
  },
);

test('a switch at appearance: none has its initial display, and a checkbox is an inline block still', async () => {
  // WPT's input-checkbox-switch.window
  const page = await scriptedPage(
    '<input type="checkbox" switch id="s"><input type="checkbox" id="c" style="appearance:none"><script>' +
      'const r = [], d = (e) => r.push(getComputedStyle(e).display);' +
      'd(s); s.style.appearance = "none"; d(s); d(c); s.style.display = "block"; d(s);' +
      'console.log("R " + r.join(" "));</script>',
  );
  assert.strictEqual(
    await page.until('R'),
    'inline-block inline inline-block block',
  );
});

test('a customizable drop-down’s own styles read as Chromium’s do, and a disabled one’s button takes no focus', async () => {
  // WPT's select-base-appearance-computed-style and select-disabled
  const page = await scriptedPage(
    `<style>select, ::picker(select) { appearance: base-select }
       #p { line-height: 13px; font-weight: 500 }</style>
     <div id="p"><select id="s"><button id="b">b</button><optgroup><legend id="l">l</legend>
       <option>one</option></optgroup></select></div><script>
       const r = [], cs = (id, p) => getComputedStyle(document.getElementById(id), p);
       r.push(cs('s').lineHeight, cs('b').lineHeight, cs('l').fontWeight, cs('s').cursor,
         cs('s', '::picker(select)').positionTryFallbacks);
       s.disabled = true;
       r.push(cs('s').cursor);
       b.focus();
       r.push(document.activeElement.nodeName);
       console.log('R ' + r.join(' | '));
     </script>`,
  );
  assert.equal(
    await page.until('R'),
    '13px | 13px | 700 | default | self-start span-self-end, self-end span-self-start, self-start span-self-start | not-allowed | BODY',
  );
});

test("a customizable select's ::checkmark and ::picker-icon read as their own styles, a script's animation of them in it", async () => {
  // WPT's customizable-select/checkmark-animation: getComputedStyle with
  // either answered the element's own style, and an effect of either was
  // handed to nothing
  const page = await scriptedPage(
    '<style>select,::picker(select){appearance:base-select}</style>' +
      '<select id="s"><option id="o" selected>option</option></select>' +
      '<script>' +
      'const k = [{color: "rgb(0, 100, 200)"}, {color: "rgb(200, 0, 100)"}];' +
      'const cs = (e, p) => getComputedStyle(e, p);' +
      'const r = [cs(o, "::checkmark").content, cs(s, "::picker-icon").display];' +
      'o.animate(k, {pseudoElement: "::checkmark", duration: 2, delay: -1});' +
      's.animate(k, {pseudoElement: "::picker-icon", duration: 2, delay: -1});' +
      'r.push(cs(o, "::checkmark").color, cs(s, "::picker-icon").color, cs(o).color);' +
      'console.log("R " + r.join(" | "));' +
      '</script>',
  );
  const [content, display, mark, icon, own] = (await page.until('R')).split(
    ' | ',
  );
  assert.strictEqual(content, '"\u2713" / ""');
  assert.strictEqual(display, 'block');
  assert.strictEqual(mark, 'rgb(100, 50, 150)');
  assert.strictEqual(icon, 'rgb(100, 50, 150)');
  assert.notStrictEqual(own, 'rgb(100, 50, 150)', 'the option is not animated');
});

metric(
  "a press on a customizable drop-down's picker, and not on an option in it, leaves it open",
  async () => {
    // WPT's customizable-select/select-click-picker-light-dismiss: the
    // picker is the select's, so a press on it was a press on its button,
    // which shut it
    await renderX11(
      h(
        'box',
        { style: { width: 400, flexDirection: 'column' } },
        h(Html, {
          source:
            '<style>body{margin:8px;min-height:300px;font-size:16px}' +
            '.b,.b::picker(select){appearance:base-select}' +
            '.b::picker(select){padding:30px}</style>' +
            '<select class="b" id="d"><option id="oa">Apple</option></select>',
          partial: false,
          'data-testname': 'doc',
        }),
      ),
      { width: 440, height: 360, fonts: FONTS! },
    );
    const el = view(screen.getByTestName('doc') as DrawnNode);
    const target = el as unknown as DrawnNode;
    const pressAt = async (x: number, y: number) => {
      const dx = x - target.abs.width / 2;
      const dy = y - target.abs.height / 2;
      await act(async () => {
        fireEvent.mouseDown(target, { dx, dy });
        fireEvent.mouseUp(target, { dx, dy });
      });
      await act(async () => {});
    };
    const select = boxOf(el, 'd');
    await pressAt(select.x + 5, select.y + 5);
    const picker = (
      boxOf(el, 'd').children as (LaidBox & { pseudo?: string })[]
    ).find((b) => b.pseudo === 'picker');
    assert.ok(picker, 'open');
    // in its padding, beside its option
    await pressAt(picker.x + 10, picker.y + 10);
    assert.ok(boxOf(el, 'oa'), 'still open');
    // and the select's own button still shuts it
    await pressAt(select.x + 5, select.y + 5);
    assert.throws(() => boxOf(el, 'oa'), 'shut by its button');
  },
);

metric(
  'a drop-down at appearance: base-select is its button and its picker, which a press opens, an option picks and a press elsewhere shuts',
  async () => {
    // CSS UI 4's customizable select, the drop-down, as Chrome 158 draws
    // it, where the select and its `::picker(select)` are both at
    // `base-select`: an inline flex box of the selected option's label, or
    // the page's own `<button>`, and a `::picker-icon`; open, a picker in
    // the top layer under it, its options the document's boxes.
    const changes: [string | undefined, unknown][] = [];
    await renderX11(
      h(
        'box',
        { style: { width: 400, flexDirection: 'column' } },
        h(Html, {
          source:
            '<style>body{margin:8px;min-height:300px;color:#000;font-size:16px}' +
            '.b,.b::picker(select){appearance:base-select}</style>' +
            '<select class="b" id="d"><option id="oa">Apple</option>' +
            '<option id="ob" selected><b id="bb">Banana</b></option>' +
            '<option id="oc">Cherry</option></select>' +
            '<select class="b" id="bt"><button id="btn"><span id="pick">Pick</span>' +
            '<selectedcontent></selectedcontent></button><option>X1</option>' +
            '<option selected>X2</option></select>' +
            '<select id="half" class="b-only"><option>Plain</option></select>' +
            '<style>.b-only{appearance:base-select}</style>' +
            '<p id="away">away</p>',
          partial: false,
          onControlChange: (
            el: { attribs: Record<string, string> },
            v: unknown,
          ) => void changes.push([el.attribs.id, v]),
          'data-testname': 'doc',
        }),
      ),
      { width: 440, height: 360, fonts: FONTS! },
    );
    const el = view(screen.getByTestName('doc') as DrawnNode);
    const tree = (
      el as unknown as {
        _tree: { controls: { el: { attribs: Record<string, string> } }[] };
      }
    )._tree;
    const widgets = () => tree.controls.map((b) => b.el.attribs.id);
    // drawn by the document, one whose picker is not at base-select among
    // them, as Chrome draws its button over a menu of its own (WPT's
    // select-single-base-appearance-rendering)
    assert.deepStrictEqual(widgets(), []);
    const style = (id: string) => el.computedStyle(findById(el.document, id)!)!;
    assert.strictEqual(style('d').display, 'inline-flex');
    assert.strictEqual(style('d')['border-top-left-radius'], '8px');
    assert.strictEqual(style('d')['padding-left'], '8px');
    type Styled = LaidBox & { text?: string; topLayer?: boolean };
    const parts = (id: string) => boxOf(el, id).children as Styled[];
    const text = (b: Styled): string =>
      b.text || b.children.map((c) => text(c as Styled)).join('');
    // closed: the selected option's label and the icon, and no options
    assert.deepStrictEqual(
      parts('d').map((b) => b.pseudo ?? text(b)),
      ['Banana', 'picker-icon'],
    );
    assert.throws(() => boxOf(el, 'oa'), 'a closed picker has no options');
    // the page's button is its content, and nothing of a button's
    assert.strictEqual(style('btn').display, 'contents');
    assert.ok(boxOf(el, 'pick'), "the button's span is drawn");
    const target = el as unknown as DrawnNode;
    const press = async (id: string) => {
      const b = boxOf(el, id);
      const dx = b.x + b.width / 2 - target.abs.width / 2;
      const dy = b.y + b.height / 2 - target.abs.height / 2;
      await act(async () => {
        fireEvent.mouseDown(target, { dx, dy });
        fireEvent.mouseUp(target, { dx, dy });
      });
      await act(async () => {});
    };
    await press('d');
    const select = boxOf(el, 'd');
    const picker = parts('d').find((b) => b.pseudo === 'picker')!;
    assert.ok(picker?.topLayer, 'open, a picker in the top layer');
    // under the select, from its left, as wide at least, each option one
    // border in, as Chrome places it
    assert.strictEqual(picker.y, select.y + select.height);
    assert.strictEqual(picker.x, select.x);
    assert.ok(picker.width >= select.width);
    assert.strictEqual(boxOf(el, 'oa').y, picker.y + 1);
    assert.ok(boxOf(el, 'bb'), "an option's markup is drawn in the picker");
    // an option picks, and shuts it
    await press('oc');
    assert.deepStrictEqual(changes, [['d', 'Cherry']]);
    assert.throws(() => boxOf(el, 'oc'), 'shut');
    assert.deepStrictEqual(
      parts('d').map((b) => b.pseudo ?? text(b)),
      ['Cherry', 'picker-icon'],
      'and shows what was picked',
    );
    // a press elsewhere shuts it with nothing picked
    await press('d');
    assert.ok(boxOf(el, 'oa'), 'open again');
    await press('away');
    assert.throws(() => boxOf(el, 'oa'), 'shut by a press elsewhere');
    assert.strictEqual(changes.length, 1);
    // and a press on the select itself shuts it as it opened it
    await press('d');
    await press('d');
    assert.throws(() => boxOf(el, 'oa'), 'shut by a second press');
    // and a press on its own <button>'s content opens it, a button that is
    // the select's content and pressed as the select
    const opened = () => parts('bt').some((b) => b.pseudo === 'picker');
    await press('pick');
    assert.ok(opened(), "a press on the page's button opens its picker");
  },
);

(SCRIPTS_CONTAINED ? test : test.skip)(
  'a select a script gives appearance: base-select in its style attribute is a customizable select, as CSS Wrapped 2026 tests for one',
  async () => {
    // chrome.dev/css-wrapped-2026's listbox demo turns its styles off
    // unless a select made by script, at `base-select` through
    // `style.cssText`, lays its options out side by side and draws the
    // markup in them; the base look was read from the rules alone, so a
    // style attribute's `appearance` was never seen
    const page = await scriptedPage(
      `<script>
       const select = document.createElement('select');
       select.multiple = true;
       select.size = 2;
       select.style.cssText =
         'appearance: base-select; display: flex; flex-direction: row;' +
         'position: fixed; inset-block-start: -9999px; visibility: hidden';
       const options = ['a', 'b'].map((t) => {
         const o = document.createElement('option');
         const s = document.createElement('span');
         s.textContent = t;
         o.append(s);
         return o;
       });
       select.append(...options);
       document.body.append(select);
       const [r1, r2] = options.map((o) => o.getBoundingClientRect());
       const span = options[0].firstChild.getBoundingClientRect();
       console.log('out ' + JSON.stringify({
         row: r2.left >= r1.right - 1 && Math.abs(r1.top - r2.top) < 1,
         span: span.width > 0 && span.height > 0,
         display: getComputedStyle(options[0]).display,
       }));
       </script>`,
    );
    const out = JSON.parse(await page.until('out'));
    page.result.unmount();
    assert.deepStrictEqual(out, { row: true, span: true, display: 'flex' });
  },
);

test("a field the page left its look draws no background an animation gives it, under its widget's corners", async (t) => {
  if (!FONTS) return t.skip('no font files for the in-process server');
  // an animation is no author's style, so the field stays the palette's
  // widget, and nothing draws its animated ground (WPT's appearance-
  // animation-002 and appearance-transition-003)
  const result = await renderX11(
    h(
      ThemeProvider,
      { value: { radius: 6 }, colorScheme: 'light' } as Record<string, unknown>,
      h(
        'box',
        { style: { width: 400, flexDirection: 'column' } },
        h(Html, {
          source:
            '<style>body{margin:0;background:#ffffff}' +
            '.a{animation:1e10s steps(2,start) bg}' +
            '@keyframes bg{to{background-color:#ff0000}}</style>' +
            '<input id="f" class="a" value="text">',
          partial: false,
          'data-testname': 'doc',
        }),
      ),
    ),
    { width: 440, height: 120, fonts: FONTS! },
  );
  const el = view(screen.getByTestName('doc') as DrawnNode);
  const target = el as unknown as DrawnNode;
  // the paint that starts the animation, and the frame after it
  await act(() => new Promise((go) => setTimeout(go, 200)));
  const b = boxOf(el, 'f');
  const x = target.abs.x + b.x;
  const y = target.abs.y + b.y;
  // the pixels the widget's rounded corner leaves to what is under it
  for (const [dx, dy] of [
    [1, 0],
    [2, 0],
    [0, 1],
    [0, 2],
  ]) {
    const [r, g, bl] = await pixelAt(result.ctx, x + dx, y + dy);
    assert.ok(
      !(r > 200 && g < 200 && bl < 200),
      `no red at ${dx},${dy}: ${r} ${g} ${bl}`,
    );
  }
});

test("new FormData takes a form of a same-origin frame's own realm", async () => {
  // a frame whose document runs scripts has a realm of its own, whose
  // HTMLFormElement no class of the page's knows; the frame's realm makes
  // the list. It threw a TypeError (WPT's form-data-set-usv)
  const page = await scriptedPage(
    '<iframe id="f" srcdoc="<form><input name=a value=1><input name=b value=two></form><script>window.ready = 1</script>"></iframe>' +
      '<script>f.onload = () => {' +
      '  let r;' +
      '  try {' +
      '    const data = new FormData(f.contentWindow.document.querySelector("form"));' +
      '    r = [...data].map(([n, v]) => n + "=" + v).join("&");' +
      '  } catch (e) { r = "threw " + e.name; }' +
      '  console.log("R " + r);' +
      '};</script>',
  );
  assert.strictEqual(await page.until('R'), 'a=1&b=two');
});

test("a select's and a details' children inherit from the slot they are in, as `all: inherit` reads it", async () => {
  // HTML 15.5.15 and 15.3.13 (WPT's rendering/widgets/shadow-dom): a
  // select's slot is `display: contents`, and a shut details' content slot
  // is a block whose content is hidden. They read the select's inline-block
  // and the details' visible, its own
  const page = await scriptedPage(
    '<select id="s"></select><select id="m" multiple></select>' +
      '<details id="d"></details><details id="o" open></details><script>' +
      'const read = (id) => {' +
      '  const c = document.getElementById(id).appendChild(document.createElement("span"));' +
      '  c.style.all = "inherit";' +
      '  const cs = getComputedStyle(c);' +
      '  return id + " " + cs.display + " " + cs.contentVisibility;' +
      '};' +
      'console.log("R " + ["s", "m", "d", "o"].map(read).join(", "));' +
      '</script>',
  );
  assert.strictEqual(
    await page.until('R'),
    's contents visible, m contents visible, d block hidden, o block visible',
  );
  page.result.unmount();
});

test("showPicker() in a frame of another origin is refused, but for a file's and a colour's", async () => {
  // HTML 4.10.5.4 and 4.10.7 (WPT's show-picker-cross-origin-iframe): before
  // the gesture is asked about. Every one of them asked for the gesture
  const page = await scriptedPage(
    '<iframe sandbox="allow-scripts" srcdoc="<script>' +
      'const r = [];' +
      "for (const t of ['text', 'date', 'file', 'color']) {" +
      "  const i = document.createElement('input'); i.type = t;" +
      "  try { i.showPicker(); } catch (e) { r.push(t + ':' + e.name); }" +
      '}' +
      "try { document.createElement('select').showPicker(); } catch (e) { r.push('select:' + e.name); }" +
      "parent.postMessage(r.join(','), '*');" +
      '</script>"></iframe>' +
      '<script>onmessage = (e) => console.log("R " + e.data);</script>',
  );
  assert.strictEqual(
    await page.until('R'),
    'text:SecurityError,date:SecurityError,file:NotAllowedError,color:NotAllowedError,select:SecurityError',
  );
});

test("an option is :checked by its selectedness: a list box's first is not, and a drop-down's first in a <div> is", async () => {
  // WPT's customizable-select/select-size-multiple-new-content: css-select
  // took the first of a select's own children wherever it has no
  // `multiple`, so a list box drew its first row selected, which it does
  // not hold, and an option a <div> wraps was never the default
  const page = await scriptedPage(
    '<select id="list" size="5"><option>a</option><option>b</option></select>' +
      '<select id="drop"><div><option disabled>a</option><option>b</option>' +
      '<option>c</option></div></select>' +
      '<select id="marked"><option>a</option><option selected>b</option></select>' +
      '<select id="many" multiple><option>a</option></select>' +
      '<input id="box" type="checkbox" checked>' +
      '<script>' +
      'const all = [...document.querySelectorAll("option, input")];' +
      'console.log("R " + all.filter((e) => e.matches(":checked"))' +
      '  .map((e) => e.closest("select")?.id + ":" + (e.text ?? e.id)).join(" ")' +
      '  + " | " + getComputedStyle(list.options[0]).backgroundColor);' +
      '</script>',
  );
  assert.strictEqual(
    await page.until('R'),
    'drop:b marked:b undefined:box | rgba(0, 0, 0, 0)',
  );
});

metric("a select's text-transform sizes it and is what it shows", async () => {
  // WPT's html/select/select-capitalize-sizing: a select capitalized was
  // as wide as its option in lower case, and showed it so
  const { node } = await render(
    '<style>body{margin:0}select{display:block}' +
      '.cap{text-transform:capitalize}</style>' +
      '<select id="cap" class="cap"><option>x x x x x</option></select>' +
      '<select id="upper"><option>X X X X X</option></select>',
  );
  const el = view(node);
  assert.strictEqual(boxOf(el, 'cap').width, boxOf(el, 'upper').width);
  const rects = (
    el as unknown as {
      _controls: {
        element: { attribs: Record<string, string> };
        textTransform?: string;
      }[];
    }
  )._controls;
  const cap = rects.find((r) => r.element.attribs.id === 'cap')!;
  assert.strictEqual(cap.textTransform, 'capitalize');
});

test("a list box's rows are its options, and text it or an optgroup holds outside one is no row", async () => {
  // HTML 15.5.15 (WPT's css-display/select-4-option-optgroup-display-none)
  const { node } = await render(
    '<select size="4">loose<optgroup label="g">stray<option>kept</option></optgroup></select>',
  );
  const text = drawnText(view(node));
  assert.ok(text.includes('kept'), text);
  assert.ok(!text.includes('loose'), text);
  assert.ok(!text.includes('stray'), text);
});

test("a text field's line-height below normal is used as normal", async () => {
  // HTML's text entry widgets (WPT's input-line-height): a field the page
  // drew set its text in a line 40px tall under a 60px font
  const { node } = await render(
    '<style>input{font-size:60px;width:240px;appearance:none}</style>' +
      '<input id="small" value="text" style="line-height:40px">' +
      '<input id="normal" value="text">' +
      '<input id="large" value="text" style="line-height:120px">',
  );
  const el = view(node);
  const h = (id: string) => boxOf(el, id).height;
  assert.strictEqual(h('small'), h('normal'), 'no shorter than normal');
  assert.ok(h('large') > h('normal'), 'and a larger one is its own');
});

test('a radio button takes a press anywhere in the box the page gives it', async () => {
  // aurora-feed lays a transparent radio over each label of its toggle,
  // `height: 100%`: core's circle is 16px high, and a press below it — on
  // the label's own text — reached nothing
  const source =
    '<style>body { margin: 0 } label { position: relative; display: block;' +
    ' width: 80px; height: 40px }' +
    'input { position: absolute; inset: 0; width: 100%; height: 100%;' +
    ' margin: 0; opacity: 0 }</style>' +
    '<label><input type="radio" name="r" checked>a</label>' +
    '<label><input type="radio" name="r" id="second">b</label>';
  const { node } = await render(source);
  const radios = screen.getAllByRole('radio') as DrawnNode[];
  assert.strictEqual(radios.length, 2);
  assert.strictEqual(radios[1].abs.height, 40);
  // the middle of it, below where the circle is
  await userEvent.click(radios[1]);
  await act();
  const second = findById(view(node).document, 'second')!;
  assert.strictEqual(second.attribs.checked, '');
});

test('a field under a fixed header, a held one or a fixed foot is cut in the frame that scrolls it there, at 1x and 2x', async () => {
  // the frames' cut, for a control's widget: it was told to React after the
  // paint, so the frame a scroll drew had the field over the header
  const fixed = 'header{position:fixed;top:0;';
  const held = 'header{position:sticky;top:0;';
  const cases = [
    ['a fixed header', fixed, 'top', 100, [50, 70, 90, 120, 80, 40, 0]],
    ['a sticky header', held, 'top', 100, [50, 70, 90, 120, 80, 40, 0]],
    [
      'a fixed foot',
      'header{position:fixed;bottom:0;',
      'bottom',
      100,
      [0, 10, 40, 60, 20, 0],
    ],
    // one far below what the pane shows, reached a step at a time, alone
    // and in a form long enough that only what a scroll can reach cuts
    // itself
    ['a field far down', fixed, 'top', 900, [190, 380, 570, 750, 850, 880]],
    ['in a long form', fixed, 'top', 900, [190, 380, 570, 750, 850, 880], 70],
    ['under a held header', held, 'top', 900, [190, 380, 570, 910], 70],
  ] as const;
  for (const [name, place, side, down, scrolls, more = 0] of cases) {
    for (const scale of [1, 2]) {
      let pane: (DrawnNode & { scrollTo(y: number): void }) | null = null;
      const result = await renderX11(
        h(
          'box',
          {
            ref: (node: typeof pane) => {
              pane = node;
            },
            style: { width: 300, height: 200, overflow: 'scroll' },
          },
          h(Html, {
            partial: false,
            'data-testname': 'doc',
            source:
              `<style>body{margin:0}${place}left:0;right:0;height:40px;` +
              'background:#00f}input{display:block;width:120px;height:30px;' +
              'box-sizing:border-box;margin:0}</style>' +
              `<header></header><div style="height:${down}px"></div>` +
              '<input id="f" value="a"><div style="height:2000px"></div>' +
              '<input>'.repeat(more),
          }),
        ),
        { width: 340, height: 240, scale, ...(FONTS && { fonts: FONTS }) },
      );
      await act();
      const el = view(screen.getByTestName('doc') as DrawnNode);
      const [field] = screen.getAllByRole('textbox') as DrawnNode[];
      // where the field shows: what every box around it that clips leaves
      const shown = (): [number, number] => {
        let top = field!.abs.y;
        let bottom = field!.abs.y + field!.abs.height;
        let left = field!.abs.x;
        let right = field!.abs.x + field!.abs.width;
        for (let at = field!.parent; at; at = at.parent) {
          const overflow = (at as unknown as { style?: { overflow?: string } })
            .style?.overflow;
          if (overflow !== 'hidden' && overflow !== 'scroll') continue;
          top = Math.max(top, at.abs.y);
          bottom = Math.min(bottom, at.abs.y + at.abs.height);
          left = Math.max(left, at.abs.x);
          right = Math.min(right, at.abs.x + at.abs.width);
        }
        // a field none of which shows is moved aside, not down
        const tall = right > left ? Math.max(0, bottom - top) : 0;
        return [top / scale, tall / scale];
      };
      // where the document leaves it showing, the field 30px tall and, with
      // a sticky header in the flow, 40px further down
      const expected = (y: number): [number, number] => {
        // a sticky header is in the flow, over what follows it
        const at = down + (place === held ? 40 : 0) - y;
        const from = Math.max(at, side === 'top' ? 40 : 0);
        const to = Math.min(at + 30, side === 'bottom' ? 160 : 200);
        return [from, Math.max(0, to - from)];
      };
      // the first paint of each scroll, before anything is told of it
      const paint = el.paint;
      let drawn: [number, number][] = [];
      el.paint = function (this: HtmlViewNode, ctx) {
        drawn.push(shown());
        return paint.call(this, ctx);
      };
      let last = 0;
      for (const y of scrolls) {
        if (y === last) continue;
        last = y;
        drawn = [];
        await act(async () => pane!.scrollTo(y));
        const [from, height] = expected(y);
        assert.ok(drawn.length > 0, `${name}: painted at ${y}, ${scale}x`);
        const [top, tall] = drawn[0]!;
        assert.strictEqual(tall, height, `${name}: height at ${y}, ${scale}x`);
        if (height) {
          assert.strictEqual(top, from, `${name}: top at ${y}, ${scale}x`);
        }
      }
      el.paint = paint;
      // past the reach of a scroll, a long form's widgets cut nothing, as of
      // the report a scroll made
      const told = (el as unknown as { _controls: { cuts?: object }[] })
        ._controls;
      assert.strictEqual(!!told.at(-1)!.cuts, !more, `${name}, ${scale}x`);
      // and it is still the field there: a press takes the focus
      const back = side === 'top' ? down - 80 : 0;
      await act(async () => pane!.scrollTo(back));
      await act();
      await userEvent.type(field!, 'b');
      assert.ok(
        String((field as unknown as { value: string }).value).includes('b'),
        `${name}: typed into, ${scale}x`,
      );
      await result.unmount();
    }
  }
});

test(
  'the boxes a script ticks in one task are told to the document together, and each shows it',
  { skip: !SCRIPTS_CONTAINED },
  async () => {
    // TodoMVC's "complete all": a restyle a tick, a hundred times
    const page = await scriptedPage(
      '<style>.t{appearance:none;display:block;width:10px;height:10px;margin:0;' +
        'background:#ff0000} .t:checked{background:#0000ff}</style>' +
        '<input type="checkbox" class="t"><input type="checkbox" class="t">' +
        '<input type="checkbox" class="t"><input type="radio" name="r" checked>' +
        '<input type="radio" name="r" id="other">' +
        '<form><input type="checkbox" id="w" aria-label="plain">' +
        '<button type="reset" id="reset">reset</button></form>' +
        '<div id="go"></div><script>(function wait() {' +
        '  if (!go.dataset.go) return setTimeout(wait, 10);' +
        "  for (const box of document.querySelectorAll('input[type=checkbox]'))" +
        '    box.checked = true;' +
        "  document.getElementById('other').checked = true;" +
        "  console.log('ticked ' + document.querySelectorAll(':checked').length);" +
        '})();</script>',
    );
    const el = screen.all(
      (n) => n.kind === 'htmlview',
    )[0] as unknown as HtmlViewNode;
    const told: number[] = [];
    const touch = el.touchDocument.bind(el);
    el.touchDocument = (changes) => {
      const ticks = changes?.filter(
        (c) => c.type === 'attributes' && c.attributeName === 'checked',
      );
      if (ticks?.length) told.push(ticks.length);
      return touch(changes);
    };
    await expectPixel(page.result.ctx, 5, 5, '#ff0000');
    await act(async () => {
      findById(el.document, 'go')!.attribs['data-go'] = '1';
    });
    assert.strictEqual(await page.until('ticked'), '5');
    await act();
    // four boxes and the two radios of a group, in one telling
    assert.deepStrictEqual(told, [6]);
    await expectPixel(page.result.ctx, 5, 5, '#0000ff');
    await expectPixel(page.result.ctx, 5, 25, '#0000ff');
    const widget = () =>
      (
        screen.getAllByRole('checkbox') as (DrawnNode & {
          props: Record<string, unknown>;
        })[]
      ).find((n) => n.props['aria-label'] === 'plain')!;
    assert.strictEqual(widget().props['aria-checked'], true);
    // and a reset still knows what the markup said
    const { server } = page.result as unknown as {
      server: {
        injectPointerMove(x: number, y: number): void;
        injectButton(button: number, down: boolean): void;
      };
    };
    const [x, y] = pointIn(el, 'reset');
    await act(async () => {
      server.injectPointerMove(Math.round(x), Math.round(y));
      server.injectButton(1, true);
      server.injectButton(1, false);
      await new Promise((go) => setTimeout(go, 20));
    });
    await act();
    assert.strictEqual(widget().props['aria-checked'], false);
    page.result.unmount();
  },
);

test('a form of a document sandboxed from forms is not submitted at all: no formdata, and no dialog closed', async () => {
  // HTML 4.10.21.3, step 3 (WPT's sandbox-disallow-forms)
  for (const allowed of [false, true]) {
    const page = await scriptedPage(
      `<iframe sandbox="allow-scripts${allowed ? ' allow-forms' : ''}" srcdoc="<body><script>` +
        'const told = [];' +
        "for (const method of ['get', 'post']) {" +
        "  const f = document.body.appendChild(document.createElement('form'));" +
        "  f.method = method; f.target = 'nowhere';" +
        '  f.onformdata = () => told.push(method); f.submit();' +
        '}' +
        "const d = document.body.appendChild(document.createElement('dialog'));" +
        "d.append(document.createElement('form')); d.firstChild.method = 'dialog';" +
        'd.show(); d.firstChild.submit();' +
        "parent.postMessage(told.join(',') + ' ' + d.open, '*');" +
        '</script>"></iframe>' +
        '<script>onmessage = (e) => console.log("R [" + e.data + "]");</script>',
    );
    assert.strictEqual(
      await page.until('R'),
      allowed ? '[get,post false]' : '[ true]',
    );
    page.result.unmount();
  }
});

test('a control under a mask is mounted only where the mask shows it', async () => {
  // WPT mask-image-on-themed-element: a transparent layer intersected with
  // the rest hides all of it, its widget as much as what the document draws
  const { node } = await render(
    '<style>body{margin:0}input{display:block;margin:0;width:200px;' +
      'height:40px}</style>' +
      '<input id="a" style="mask:linear-gradient(#000,#000),' +
      'linear-gradient(transparent,transparent);mask-composite:intersect">' +
      '<div style="mask:linear-gradient(90deg,#000 100px,transparent 0)">' +
      '<input id="b"></div><input id="c">',
  );
  const rects = controlRectsOf(
    (view(node) as unknown as { _tree: BoxTree })._tree,
    1,
  );
  const clip = (id: string) =>
    rects.find((r) => r.element.attribs.id === id)?.clip;
  const a = clip('a');
  assert.ok(a && a.width * a.height === 0, 'none of the first');
  assert.strictEqual(clip('b')?.width, 100, 'half of the second');
  assert.strictEqual(clip('c'), undefined);
});

(SCRIPTS_CONTAINED ? test : test.skip)(
  'a drop-down goes on showing its option as others are put in ahead of it',
  async () => {
    // HTML 4.10.7: an insertion sets no option's selectedness where one is
    // selected, the first a box shows with none marked among them
    const page = await scriptedPage(
      `<select id="s"><option>One<option>Two</select><select id="m" size="3"><option>One</select><form id="f"><select id="g"><optgroup><option>One</optgroup></select></form><script>
       var el = function (id) { return document.getElementById(id); }, out = [];
       var put = function (at, more) { var o = new Option('Zero'); if (more) o.selected = true; at.prepend(o); return o; };
       put(el('s')); out.push(el('s').value, el('s').options[1].hasAttribute('selected'));
       put(el('s'), true); out.push(el('s').selectedIndex);
       put(el('m')); out.push(el('m').value === '');
       put(el('g').firstElementChild); out.push(el('g').value); el('f').reset(); out.push(el('g').value);
       // and the padding of a select's option is no other's
       var alone = document.body.appendChild(new Option('x'));
       out.push(getComputedStyle(alone).paddingLeft, getComputedStyle(el('m').options[0]).paddingLeft);
       console.log('out ' + out.join(' '));
       </script>`,
    );
    assert.strictEqual(
      await page.until('out'),
      'One false 0 true One Zero 0px 2px',
    );
    page.result.unmount();
  },
);

test("a drop-down the page draws is as wide as an option's label of spaces alone", async () => {
  // WPT's option-label-whitespace-2
  const { result, node } = await render(
    `<select id="styled" style="border:0"><option></option></select>
     <select id="both" style="border:0"><option label="    "></option></select>`,
  );
  const widthOf = (id: string) => boxOf(view(node), id).width;
  assert.ok(widthOf('both') > widthOf('styled'));
  result.unmount();
});

test('an option shows its images by their alt, an optgroup in a list box its legend, and an option in no select its text', async () => {
  // WPT's option-image-alt, select-optgroup-legend-label and
  // standalone-option-no-shadow-tree
  const { result, node } = await render(
    `<select id="s" size="4"><optgroup label="Label"><legend>Le<b>gend</b></legend><option>A<img alt="lt"></option></optgroup><optgroup label="Other"><option label="Shown">text</option></optgroup></select>
     <option id="o" label="label">child</option>`,
  );
  const el = view(node);
  const textOf = (box: unknown): string => {
    const at = box as { text?: string; children: unknown[] };
    return [at.text ?? '', ...at.children.map(textOf)]
      .filter(Boolean)
      .join('|');
  };
  assert.strictEqual(textOf(boxOf(el, 's')), 'Legend|Alt|Other|Shown');
  assert.strictEqual(textOf(boxOf(el, 'o')), 'child');
  result.unmount();
});

(SCRIPTS_CONTAINED ? test : test.skip)(
  'a list box whose optgroup loses its legend shows its label',
  async () => {
    // WPT's select-optgroup-legend-label-mutation
    const page = await scriptedPage(
      `<select id="l" size="3"><optgroup label="A label much longer than its legend"><legend>L</legend><option>o</option></optgroup></select><script>
       var l = document.getElementById('l'), was = l.offsetWidth;
       l.querySelector('legend').remove();
       console.log('out ' + (l.offsetWidth > was + 20));
       </script>`,
    );
    assert.strictEqual(await page.until('out'), 'true');
    page.result.unmount();
  },
);

(SCRIPTS_CONTAINED ? test : test.skip)(
  "defaultindeterminate is a box's indeterminate until something sets it, and after a reset",
  async () => {
    const page = await scriptedPage(
      `<form id="f"><input id="b" type="checkbox" defaultindeterminate></form><script>
       var b = document.getElementById('b'), f = document.getElementById('f'), out = [];
       var say = function () { out.push(+b.indeterminate + '' + +b.matches(':indeterminate')); };
       say();
       b.defaultIndeterminate = false; say();
       b.defaultIndeterminate = true; say();
       b.click(); say();
       b.defaultIndeterminate = false; b.defaultIndeterminate = true; say();
       f.reset(); say();
       console.log('out ' + out.join(' '));
       </script>`,
    );
    assert.strictEqual(await page.until('out'), '11 00 11 00 00 11');
    page.result.unmount();
  },
);

(SCRIPTS_CONTAINED ? test : test.skip)(
  'a text area a page scrolls before it is drawn is scrolled there, and one with no room is no wider than its box',
  async () => {
    // WPT's textarea-scroll-restoration and textarea-padding-istart-moves-content
    const page = await scriptedPage(
      `<textarea id="t" rows="3">A\nB\nC\nD\nE\nF\nG\nH\nI</textarea><script>
       var t = document.getElementById('t');
       t.scrollTop = 10000;
       requestAnimationFrame(function () { requestAnimationFrame(function () {
         console.log('out ' + (t.scrollTop > 0));
       }); });
       </script>`,
    );
    assert.strictEqual(await page.until('out'), 'true');
    page.result.unmount();
    await render(
      '<textarea placeholder="area" style="width:0;height:60px;padding:0 0 0 80px"></textarea>',
    );
    const area = screen.getByPlaceholder('area') as unknown as DrawnNode;
    assert.ok(area.abs.width <= 83, `${area.abs.width} wide`);
  },
);

test("a select's open picker has a backdrop, a first letter and a first line of its own", async () => {
  // WPT's select-picker-pseudo-backdrop and -first-letter-first-line
  const { node } = await render(
    '<style>body{margin:0}select,select::picker(select){appearance:base-select}' +
      'select::picker(select)::backdrop{background:#008000}' +
      'select::picker(select)::first-letter{color:#ff0000}' +
      'select::picker(select)::first-line{color:#000080}</style>' +
      '<select id="s"><div>Hello</div><option>one</option></select>',
  );
  const el = view(node);
  const parts = () => {
    const out: string[] = [];
    const walk = (box: PartBox): void => {
      if (box.pseudo === 'backdrop') {
        out.push(`backdrop ${box.style.backgroundColor}`);
      }
      if (box.pseudo === 'first-letter') out.push(`letter ${box.style.color}`);
      for (const child of box.children) walk(child);
    };
    walk((treeOf(el) as { root: PartBox }).root);
    return out;
  };
  assert.deepStrictEqual(parts(), [], 'shut, it has none');
  const shown = el.interactive!.showPicker(findById(el.document, 's')!);
  await act();
  assert.ok(shown);
  assert.deepStrictEqual(parts(), ['backdrop #008000', 'letter #ff0000']);
});

interface PartBox {
  pseudo?: string;
  style: { color: string; backgroundColor: string };
  children: PartBox[];
}

test('a picker its own :open rule turns into the other kind is shut as showPicker() returns', async () => {
  // WPT's switch-picker-appearance
  const { node } = await render(
    '<style>select, ::picker(select) { appearance: base-select }' +
      ' #s:open::picker(select) { appearance: auto }</style>' +
      '<select id="s"><option>a</option></select><select id="k"><option>b</option></select>',
  );
  const el = view(node);
  const open = (id: string) => {
    const select = findById(el.document, id)!;
    el.interactive!.showPicker(select);
    return isPickerOpen(select);
  };
  await act(() => {
    assert.deepStrictEqual([open('s'), open('k')], [false, true]);
  });
});

test("a customizable select's own button takes no focus, and a contained drop-down of many is as wide as its label", async () => {
  // WPT's select-disabled and contain-size-select-elem-005
  const { node } = await render(
    '<style>.b{appearance:base-select}.c{contain:size}</style>' +
      '<select class="b"><button id="own">b</button><option>a</option></select>' +
      '<button id="free">c</button><select id="k" multiple size="1"></select>' +
      '<select id="c" class="c" multiple size="1"><option>X</option></select>',
  );
  const el = view(node);
  assert.ok(!focusableElement(findById(el.document, 'own')!));
  assert.ok(focusableElement(findById(el.document, 'free')!));
  const size = (id: string) => {
    const r = el.elementRect(findById(el.document, id)!)!;
    return [r.width, r.height];
  };
  assert.deepStrictEqual(size('c'), size('k'));
});

test("a ::checkmark whose content is one image is that image, at the box's own size and place", async () => {
  // WPT's pseudo-element-replaced-checkmark
  const { node } = await render(
    '<style>input{appearance:base;width:100px;height:100px;margin:0;border:0;padding:0}' +
      'input:checked::checkmark{content:linear-gradient(green,green);display:block;width:40px;height:20px}</style>' +
      '<input type="checkbox" checked>',
  );
  interface Placed extends PartBox {
    kind: string;
    x: number;
    y: number;
    width: number;
    height: number;
    children: Placed[];
  }
  const found: Placed[] = [];
  const walk = (box: Placed): void => {
    if (box.pseudo === 'checkmark' || box.kind === 'replaced') found.push(box);
    box.children.forEach(walk);
  };
  walk((treeOf(view(node)) as { root: Placed }).root);
  const rect = (b: Placed) => [b.x, b.y, b.width, b.height];
  assert.strictEqual(found.length, 2);
  assert.deepStrictEqual(rect(found[1]), rect(found[0]));
});

/** Press a number field's spin button, up or down, through the pointer. */
async function spin(
  box: { x: number; y: number; width: number; height: number },
  up: boolean,
): Promise<void> {
  const doc = screen.all((n) => n.kind === 'htmlview')[0] as DrawnNode;
  const at = {
    dx: box.x + box.width - 9 - doc.abs.width / 2,
    dy: box.y + (box.height * (up ? 1 : 3)) / 4 - doc.abs.height / 2,
  };
  // the buttons come as the pointer is over the field
  await userEvent.hover(doc, { ...at, dx: at.dx - 30 });
  await act();
  await userEvent.click(doc, at);
  await act();
}

test('a number field’s spin buttons step it as they are pressed, and a page hears beforeinput, input and change', async () => {
  // WPT's input-events-spin-button-click-on-number-input and its kin
  const page = await scriptedPage(
    `<style>input{display:block;margin:0;box-sizing:border-box;width:100px;height:24px}</style>
     <input id=a type=number value=5 max=6><input id=b type=number value=1>
     <script>
       for (const el of [a, b])
         for (const n of ['beforeinput', 'input', 'change'])
           el.addEventListener(n, () => console.log(el.id, n, el.value));
       b.addEventListener('beforeinput', (e) => e.preventDefault());
       onmouseup = () => console.log('up', document.activeElement.id);
     </script>`,
  );
  const a = { x: 0, y: 0, width: 100, height: 24 };
  const said = () => page.logs.splice(0).map((l) => l.replace('log: ', ''));
  await spin(a, true);
  assert.deepEqual(said(), [
    'a beforeinput 5',
    'a input 6',
    'a change 6',
    'up a',
  ]);
  // no further than its max, and nothing told
  await spin(a, true);
  assert.deepEqual(said(), ['up a']);
  await spin(a, false);
  assert.deepEqual(said(), [
    'a beforeinput 6',
    'a input 5',
    'a change 5',
    'up a',
  ]);
  await spin({ ...a, y: 24 }, true);
  assert.deepEqual(said(), ['b beforeinput 1', 'up b']);
  page.result.unmount();
});

test('with no scripts a number field’s spin buttons step it by its attributes, and a page’s sheet or a field nobody can change takes them away', async () => {
  const changed: string[] = [];
  const source =
    '<style>input{display:block;margin:0;box-sizing:border-box;width:100px;height:24px}' +
    '#rule::-webkit-inner-spin-button{-webkit-appearance:none}' +
    '#look{appearance:textfield}</style>' +
    '<input id=s type=number value=0.1 step=0.1 min=0 max=0.35>' +
    '<input id=rule type=number value=1><input id=look type=number value=1>' +
    '<input id=ro type=number value=1 readonly><input id=text value=1>';
  await renderX11(
    h(Html, {
      source: `<body style="margin:0">${source}</body>`,
      partial: false,
      onControlChange: (el: Element, value: string | boolean) =>
        void changed.push(`${el.attribs.id} ${value}`),
    }),
    { width: 200, height: 160, ...(FONTS && { fonts: FONTS }) },
  );
  await act();
  const at = (row: number) => ({ x: 0, y: row * 24, width: 100, height: 24 });
  for (const up of [true, true, true, false, false, false, false]) {
    await spin(at(0), up);
  }
  // to 0.3, past which its step has no value under 0.35, and down to 0
  assert.deepEqual(changed.splice(0), [
    's 0.2',
    's 0.3',
    's 0.2',
    's 0.1',
    's 0',
  ]);
  for (const row of [1, 2, 3, 4]) await spin(at(row), true);
  assert.deepEqual(changed, []);
});
