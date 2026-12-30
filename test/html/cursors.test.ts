// The `cursor` a control computes to, from the UA sheet csswg-drafts#14251
// settled for `appearance: auto` and the rules the engines add to it, and
// what the window shows over it: a widget mounted for a control is a node of
// core's, and core shows the deepest node's cursor.
import assert from 'node:assert/strict';
import test, { afterEach } from 'node:test';
import { act, cleanup, fireEvent, screen } from 'react-x11/test';
import type { DrawnNode } from 'react-x11';
import { Node } from 'react-x11/node';

import type { HtmlChange } from '../../src/html/index.js';
import {
  findById,
  metric,
  pointIn,
  render,
  scriptedPage,
  solidPng,
  view,
} from './harness.js';
import { CHROME_CURSORS, CURSOR_DOCUMENT } from './cursors.js';

const BUTTON = '::file-selector-button';

// a page left mounted keeps what it runs running: an indeterminate
// <progress> is core's bar, which slides on the window's clock until the
// window goes, and held every test after it, and the process, open
afterEach(cleanup);

test('what an element computes for `cursor` is what Chromium computes', async () => {
  const { node } = await render(CURSOR_DOCUMENT, 800);
  await act();
  const el = view(node);
  const differ: string[] = [];
  for (const [key, want] of Object.entries(CHROME_CURSORS)) {
    const pseudo = key.endsWith(BUTTON);
    const id = pseudo ? key.slice(0, -BUTTON.length) : key;
    const element = findById(el.document, id);
    assert.ok(element, id);
    const got = el.computedStyle(element, pseudo ? BUTTON.slice(2) : null);
    if (got?.cursor !== want) {
      differ.push(`${key}: ${got?.cursor}, where Chromium has ${want}`);
    }
  }
  assert.deepStrictEqual(differ, []);
});

test("a page reads a file input's button's cursor, and its own", async () => {
  const page = await scriptedPage(
    '<style>#f::file-selector-button{cursor:help} #f{cursor:move}</style>' +
      '<input id="f" type="file"><input id="t"><script>' +
      'var f = document.getElementById("f"), t = document.getElementById("t");' +
      'console.log("cursors " + [getComputedStyle(f, "::file-selector-button").cursor,' +
      '  getComputedStyle(f).cursor, getComputedStyle(t, "::file-selector-button").cursor].join(" "));' +
      '</script>',
  );
  assert.strictEqual(await page.until('cursors'), 'help move text');
  page.result.unmount();
});

/** What the window shows as the pointer goes over each of a document's
 *  elements, in turn, by id: over `ref` between two, whose cursor no
 *  control's is, so that every step is a change, which is when core sets
 *  one. */
async function shownOver(source: string, width = 300) {
  const { node } = await render(source, width);
  await act();
  const el = view(node);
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
  /** `left`: that far into the element from its left edge, where it is
   *  not its middle. */
  const move = async (id: string, left?: number) => {
    let [x, y] = pointIn(el, id);
    if (left !== undefined) {
      const rect = el.elementRect(findById(el.document, id)!)!;
      x = drawn.abs.x + rect.x + left;
    }
    const { abs } = drawn;
    fireEvent.mouseMove(drawn, {
      dx: x - (abs.x + abs.width / 2),
      dy: y - (abs.y + abs.height / 2),
    });
    await act();
    await act();
  };
  const over = async (id: string, left?: number) => {
    await move('ref');
    const before = shown.length;
    await move(id, left);
    return shown.length > before ? shown.at(-1) : 'unchanged';
  };
  return { el, over };
}

/** A column of controls, each its own line, under a page whose cursor is
 *  `wait`, and a reference element of a cursor none of them has. */
const COLUMN =
  '<style>body{margin:0;cursor:wait} input,select,textarea,button{display:block;width:120px;height:22px;margin:2px}' +
  '#ref{cursor:crosshair;height:20px} .na{cursor:not-allowed} .help{cursor:help}' +
  '#fp::file-selector-button{cursor:pointer}</style>' +
  '<div id="ref"></div>';

test('over each widget the window shows what its control computes to, and not what core names for it', async () => {
  const { over } = await shownOver(
    COLUMN +
      '<input id="text"><input id="text-d" disabled><input id="text-na" class="na">' +
      '<input id="check" type="checkbox"><input id="check-na" type="checkbox" class="na">' +
      '<input id="btn" type="button" value="b"><input id="btn-d" type="button" value="b" disabled>' +
      '<input id="btn-na" type="button" value="b" class="na">' +
      '<select id="sel"><option>a</option></select><select id="sel-d" disabled><option>a</option></select>' +
      '<textarea id="ta"></textarea><textarea id="ta-d" disabled></textarea><textarea id="ta-help" class="help"></textarea>' +
      '<input id="range" type="range"><input id="range-na" type="range" class="na">',
  );
  const want: Record<string, string> = {
    // an I-beam over what takes text, and the arrow once it is disabled
    text: 'text',
    'text-d': 'default',
    'text-na': 'not-allowed',
    // the arrow over what is clicked or dragged whole, where core names the
    // pointer, and none of the page's `wait` (csswg-drafts#14251)
    check: 'default',
    'check-na': 'not-allowed',
    btn: 'default',
    // a disabled widget names none, and the document's root, past it, is
    // the I-beam a selectable surface shows
    'btn-d': 'default',
    'btn-na': 'not-allowed',
    sel: 'default',
    'sel-d': 'default',
    ta: 'text',
    'ta-d': 'default',
    'ta-help': 'help',
    range: 'default',
    'range-na': 'not-allowed',
  };
  const got: Record<string, string | null | undefined> = {};
  for (const id of Object.keys(want)) got[id] = await over(id);
  assert.deepStrictEqual(got, want);
});

test("over a file input's button the window shows its ::file-selector-button's cursor, and its own beside it", async () => {
  const { over } = await shownOver(
    COLUMN +
      '<input id="f" type="file" style="width:240px"><input id="fp" type="file" style="width:240px">' +
      '<input id="fna" type="file" class="na" style="width:240px">',
  );
  // the button is the input's first few pixels, and the label of what was
  // chosen is the rest
  assert.strictEqual(await over('f', 8), 'default');
  assert.strictEqual(await over('fp', 8), 'pointer');
  assert.strictEqual(
    await over('fna', 8),
    'default',
    'the button’s, not its own',
  );
  assert.strictEqual(await over('fna', 220), 'not-allowed');
  assert.strictEqual(
    await over('fp', 220),
    'default',
    'its own, not the button’s',
  );
});

test("a restyle in place that changes a field's cursor reaches its widget", async () => {
  // Tailwind's `disabled:cursor-not-allowed` is a class or an attribute
  // the page sets, which restyles the field in place and builds nothing
  const { el, over } = await shownOver(COLUMN + '<input id="a">');
  assert.strictEqual(await over('a'), 'text');
  const a = findById(el.document, 'a')!;
  a.attribs.class = 'na';
  const change: HtmlChange = {
    type: 'attributes',
    target: a,
    attributeName: 'class',
    oldValue: null,
  };
  el.touchDocument([change]);
  await act();
  assert.strictEqual(await over('a'), 'not-allowed');
});

test('over what the document draws, the cursor is the computed one, and `auto` is an I-beam only over text a selection can start in', async () => {
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<p><span id="t">plain text here</span></p>' +
      '<p style="cursor:default"><span id="def">default text</span></p>' +
      '<p style="user-select:none"><span id="none">unselectable text</span></p>' +
      '<p id="none-text" style="user-select:none"><span id="in" style="user-select:text">taken</span></p>' +
      '<label id="label">a label</label>' +
      '<button id="button">a button</button>' +
      '<details><summary><span id="summary">a summary</span></summary></details>' +
      '<input id="image" type="image" alt="go" style="display:block;width:40px;height:20px">',
    300,
  );
  await act();
  const el = view(node);
  const at = (id: string) => el.cursorAt(...pointIn(el, id));
  assert.strictEqual(at('t'), 'text');
  // `cursor: default` over text stays the arrow
  assert.strictEqual(at('def'), 'default');
  // Blink's `ShouldShowIBeamForNode`: no I-beam where no selection starts
  assert.strictEqual(at('none'), 'default');
  assert.strictEqual(at('in'), 'text');
  // the UA sheet's arrow, where this sheet had the pointer: neither a label
  // nor a button is a link (csswg-drafts#14251)
  assert.strictEqual(at('label'), 'default');
  assert.strictEqual(at('button'), 'default');
  // and no rule for a summary, in any engine: its text's I-beam
  assert.strictEqual(at('summary'), 'text');
  assert.strictEqual(at('image'), 'pointer');
});

test("a cursor's images compute as background-image's do, a url() with nothing in it a string of nothing", async () => {
  // CSS Values 4, 4.5: a `url()` computes to a string, as an empty one
  // does too, and a fragment alone is kept as it is (WPT's
  // css-values/urls/empty and fragment-only)
  const { node } = await render(
    '<p id="a" style="cursor: url(), pointer">a</p>' +
      '<p id="b" style="cursor: url(#foo) 2 3, url(\'x.png\'), auto">b</p>' +
      '<p id="c" style="background-image: url()">c</p>',
  );
  const el = view(node);
  const style = (id: string) => el.computedStyle(findById(el.document, id)!)!;
  assert.strictEqual(style('a').cursor, 'url(""), pointer');
  assert.strictEqual(style('b').cursor, 'url("#foo") 2 3, url("x.png"), auto');
  assert.strictEqual(style('c')['background-image'], 'url("")');
});

test('the images a cursor names are asked for as the style applies, each value once down the subtree that inherits it, and a fragment alone never', async () => {
  // WPT's query-encoding `#<id> { cursor:<url>, pointer }`: a browser
  // fetches a cursor's image though it shows none of it here
  const asked: string[] = [];
  await render(
    '<div style="cursor: url(c.png) 2 3, url(\'d.png\'), url(#e), pointer">' +
      '<p>a</p><p>b</p></div>',
    400,
    {
      baseUrl: 'https://a.test/',
      onResource: (r: { url: string }) => {
        asked.push(r.url);
        return null;
      },
    },
  );
  await act();
  assert.deepStrictEqual(asked.sort(), [
    'https://a.test/c.png',
    'https://a.test/d.png',
  ]);
});

// Pictures are shown by a core that has `cursorChanged`; an older one is
// handed the keyword, and these have nothing to ask it.
const pictured =
  'cursorChanged' in (Node.prototype as object) ? metric : test.skip;

const dataUrl = (bytes: Uint8Array) =>
  `data:image/png;base64,${Buffer.from(bytes).toString('base64')}`;

/** Nothing is fetched but what the host answers, a `data:` URL included. */
const dataImage = ({ url }: { url: string }) =>
  url.startsWith('data:')
    ? {
        kind: 'image' as const,
        bytes: Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'),
      }
    : null;

type Shown = string | null | Record<string, unknown>;

/** What a document's window is handed, names and pictures in turn, and the
 *  pointer moved about it. */
function watch(node: DrawnNode) {
  const el = view(node);
  const drawn = el as unknown as DrawnNode;
  const wnd = (
    drawn as unknown as {
      root: {
        window: {
          setCursor(name: string | null): void;
          setCursorImage?(image: Record<string, unknown>): void;
        };
      };
    }
  ).root.window;
  const shown: Shown[] = [];
  const set = wnd.setCursor.bind(wnd);
  wnd.setCursor = (name) => {
    shown.push(name);
    set(name);
  };
  wnd.setCursorImage = (image) => void shown.push(image);
  const at = (id: string) => {
    const [x, y] = pointIn(el, id);
    const { abs } = drawn;
    return {
      dx: x - (abs.x + abs.width / 2),
      dy: y - (abs.y + abs.height / 2),
    };
  };
  const pointer = async (
    kind: 'mouseMove' | 'mouseDown' | 'mouseUp',
    id: string,
  ) => {
    fireEvent[kind](drawn, at(id));
    await act();
    await act();
    return shown.at(-1);
  };
  /** Wait for what the window is handed to be `want`, the pointer still. */
  const until = async (want: (last: Shown | undefined) => boolean) => {
    for (let i = 0; i < 200 && !want(shown.at(-1)); i += 1) {
      await act();
      await new Promise((done) => setTimeout(done, 5));
    }
    return shown.at(-1);
  };
  return { el, shown, pointer, until };
}

const isPicture = (s: Shown | undefined): s is Record<string, unknown> =>
  typeof s === 'object' && s !== null;

pictured(
  "a url() cursor is the image's picture, at its hot spot and density, and the keyword where it cannot be one",
  async () => {
    const red = dataUrl(solidPng(16, 16, [255, 0, 0]));
    const big = dataUrl(solidPng(129, 8, [255, 0, 0]));
    const { node } = await render(
      '<style>body{margin:0} div{height:20px}' +
        `#a{cursor:url(${red}) 4 6, crosshair}` +
        `#set{cursor:image-set(url(${red}) 2x) 3 3, help}` +
        `#big{cursor:url(${big}), move}` +
        `#next{cursor:url(missing.png), url(${red}), wait}` +
        '#grab{cursor:-webkit-grab}</style>' +
        '<div id="a"></div><div id="set"></div><div id="big"></div>' +
        '<div id="next"></div><div id="grab"></div>',
      300,
      { onResource: dataImage },
    );
    await act();
    const { pointer, until } = watch(node);
    const over = async (id: string) => {
      await pointer('mouseMove', id);
      return until((s) => s !== undefined);
    };
    await pointer('mouseMove', 'a');
    const a = await until(isPicture);
    assert.ok(isPicture(a));
    assert.deepStrictEqual(
      [a.width, a.height, a.hotX, a.hotY, a.scale, a.fallback],
      [16, 16, 4, 6, 1, 'crosshair'],
    );
    assert.deepStrictEqual(
      [...(a.data as Uint8Array).slice(0, 4)],
      [255, 0, 0, 255],
    );
    await pointer('mouseMove', 'set');
    const set = await until((s) => isPicture(s) && s !== a);
    assert.ok(isPicture(set));
    // the spot is in CSS pixels, and the picture's own are two to each
    assert.deepStrictEqual(
      [set.width, set.scale, set.hotX, set.hotY],
      [16, 2, 6, 6],
    );
    assert.strictEqual(await over('big'), 'move', 'larger than 128px');
    await pointer('mouseMove', 'next');
    const next = await until(isPicture);
    assert.ok(isPicture(next), 'the image after the one that failed');
    assert.strictEqual(next.fallback, 'wait');
    assert.strictEqual(await over('grab'), 'grab');
    assert.strictEqual(await over('a'), a, 'the same image, the same object');
  },
);

pictured(
  'a picture that arrives under a still pointer is shown as it does',
  async () => {
    let arrive: (value: unknown) => void = () => {};
    const { node } = await render(
      '<style>body{margin:0} div{height:20px} #a{cursor:url(c.png), crosshair}</style>' +
        '<div id="a"></div><div id="b"></div>',
      300,
      {
        baseUrl: 'https://a.test/',
        onResource: () => new Promise((done) => (arrive = done)),
      },
    );
    await act();
    const { pointer, until } = watch(node);
    await pointer('mouseMove', 'b');
    assert.strictEqual(await pointer('mouseMove', 'a'), 'crosshair');
    arrive({ kind: 'image', bytes: solidPng(8, 8, [0, 0, 255]) });
    const got = await until(isPicture);
    assert.ok(isPicture(got));
    assert.strictEqual(got.width, 8);
  },
);

pictured(
  'with a press held on a document a page listens to, the cursor follows what is under the pointer',
  async () => {
    const { node } = await render(
      '<style>body{margin:0} div{height:30px}' +
        '#a{cursor:crosshair} #a:active{cursor:wait} #b{cursor:move}</style>' +
        '<div id="a"></div><div id="b"></div>',
      300,
      { onDomEvent: () => true },
    );
    await act();
    const { pointer } = watch(node);
    await pointer('mouseMove', 'b');
    await pointer('mouseMove', 'a');
    await pointer('mouseDown', 'a');
    assert.strictEqual(await pointer('mouseMove', 'a'), 'wait');
    assert.strictEqual(await pointer('mouseMove', 'b'), 'move');
    await pointer('mouseUp', 'b');
  },
);

pictured(
  'a press that selects text keeps the I-beam as it is dragged off it',
  async () => {
    const { node } = await render(
      '<style>body{margin:0} div{height:40px}</style>' +
        '<div id="t">some words to select here</div><div id="e"></div>',
      300,
      { onDomEvent: () => true },
    );
    await act();
    const { pointer } = watch(node);
    await pointer('mouseMove', 'e');
    await pointer('mouseMove', 't');
    await pointer('mouseDown', 't');
    assert.strictEqual(await pointer('mouseMove', 'e'), 'text');
    await pointer('mouseUp', 'e');
  },
);

pictured(
  "a page's script changes the cursor under a still pointer, and keeps the capture's",
  async () => {
    const { logs, until } = await scriptedPage(
      '<div id="a" style="cursor:crosshair;height:40px"></div>' +
        '<div id="b" style="cursor:move;height:40px"></div>' +
        '<script>' +
        'var a = document.getElementById("a");' +
        'a.addEventListener("pointerdown", function (e) {' +
        '  a.setPointerCapture(e.pointerId); console.log("down"); });' +
        'a.addEventListener("pointerup", function () {' +
        '  setTimeout(function () { a.style.cursor = "help"; console.log("changed"); }, 20); });' +
        'console.log("ready");' +
        '</script>',
      5000,
      {},
      1,
      '<!doctype html>',
      {},
      { 'data-testname': 'doc' },
    );
    await until('ready');
    await act();
    const page = watch(screen.getByTestName('doc') as DrawnNode);
    await page.pointer('mouseMove', 'b');
    assert.strictEqual(await page.pointer('mouseMove', 'a'), 'crosshair');
    await page.pointer('mouseDown', 'a');
    await until('down');
    assert.strictEqual(
      await page.pointer('mouseMove', 'b'),
      'crosshair',
      "the captured element's, wherever the pointer is",
    );
    await page.pointer('mouseMove', 'a');
    await page.pointer('mouseUp', 'a');
    await until('changed');
    assert.strictEqual(await page.until((s) => s === 'help'), 'help');
    assert.ok(logs.length);
  },
);
