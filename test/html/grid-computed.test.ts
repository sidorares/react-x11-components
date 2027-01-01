// <Html> — a grid's properties as `getComputedStyle` reads them: the track
// lists resolved to what a layout came to (CSS Grid 1, 7.2.6), and the rest
// as they compute.
import { afterEach } from 'node:test';
import assert from 'node:assert';
import { cleanup } from 'react-x11/test';
import { findById, metric, render, view } from './harness.js';

afterEach(cleanup);

/** `#t`'s computed style, in a document of `body`. */
async function computed(body: string): Promise<Record<string, string>> {
  const { node } = await render(
    '<style>body{margin:0;font:16px/20px sans-serif}</style>' + body,
    600,
  );
  const el = view(node);
  const style = el.computedStyle(findById(el.document, 't')!);
  assert.ok(style, '#t has a style');
  return style;
}

metric(
  "a grid's track lists read as its tracks laid out, with their lines' names",
  async () => {
    const style = await computed(
      '<div id="t" style="display:grid;width:400px;' +
        'grid-template-columns:[a] 100px repeat(2, [b] 1fr) [c]">' +
        '<div style="height:20px"></div><div style="height:30px"></div>' +
        '<div></div><div></div></div>',
    );
    // a repetition by a count is its tracks, each line with its names
    assert.strictEqual(
      style['grid-template-columns'],
      '[a] 100px [b] 150px [b] 150px [c]',
    );
    // and the implicit rows the items made, which have no names
    assert.strictEqual(style['grid-template-rows'], '30px 0px');
  },
);

metric('an auto-fit track no item is in reads as nought', async () => {
  const style = await computed(
    '<div id="t" style="display:grid;width:300px;' +
      'grid-template-columns:repeat(auto-fit, 100px)"><div></div></div>',
  );
  assert.strictEqual(style['grid-template-columns'], '100px 0px 0px');
});

metric(
  'an element that is no grid reads its track lists as written, lengths in pixels',
  async () => {
    const style = await computed(
      '<div id="t" style="font-size:10px;' +
        'grid-template-columns:[a] 2em repeat(2, [b] minmax(10px, 1fr)) [c];' +
        'grid-template-rows:repeat(auto-fill, fit-content(20%) 1fr)"></div>',
    );
    assert.strictEqual(
      style['grid-template-columns'],
      '[a] 20px repeat(2, [b] minmax(10px, 1fr)) [c]',
    );
    assert.strictEqual(
      style['grid-template-rows'],
      'none',
      'a repeat() its box counts has tracks of a fixed size',
    );
  },
);

metric(
  'the areas, the implicit tracks and the placement read as they compute',
  async () => {
    const style = await computed(
      "<div style=\"display:grid;grid-template-areas:'a a' 'b ...';" +
        'grid-auto-rows:minmax(calc(10px - 1em), auto) 20px">' +
        '<div id="t" style="grid-row:2 / span 3;grid-column:a"></div></div>',
    );
    assert.strictEqual(style['grid-row-start'], '2');
    assert.strictEqual(style['grid-row-end'], 'span 3');
    assert.strictEqual(style['grid-column-start'], 'a');
    assert.strictEqual(style['grid-column-end'], 'a');
    const grid = await computed(
      "<div id=\"t\" style=\"display:grid;grid-template-areas:'a a' 'b ...';" +
        'grid-auto-rows:minmax(calc(10px - 1em), auto) 20px"></div>',
    );
    assert.strictEqual(grid['grid-template-areas'], '"a a" "b ."');
    // a calculation below nought is nought
    assert.strictEqual(grid['grid-auto-rows'], 'minmax(0px, auto) 20px');
    assert.strictEqual(grid['grid-auto-columns'], 'auto');
  },
);

metric(
  'a line a calculation comes to is that integer, and one past line 10000 is the last',
  async () => {
    // CSS Values 4, 10.9: an integer a math function comes to is rounded
    // half up, its lengths the element's. A grid line took none, and an
    // item at `calc(2 * sign(100em - 1px) - 1)` placed itself (WPT's
    // css-grid/computed-grid-column)
    const style = await computed(
      '<div style="display:grid"><div id="t" style="' +
        'grid-row:calc(2 * sign(100em - 1px) - 1);' +
        'grid-column:calc(3 - sign(100em - 1px)) / span calc(1.5)"></div></div>',
    );
    assert.strictEqual(style['grid-row'], '1');
    assert.strictEqual(style['grid-column'], '2 / span 2');
    // and a line past 10000 is in the last track (CSS Grid 2, 7.10): line
    // 2^31, which `calc(1e100)` comes to, was as many tracks, and the
    // document was left blank
    const grid = await computed(
      '<div id="t" style="display:grid;grid-auto-rows:1px">' +
        '<div style="grid-row:calc(1e100)"></div></div>',
    );
    assert.strictEqual(grid.height, '9999px');
    // counted from the explicit grid's first line, whatever tracks come
    // before it: two here, at line -3
    const led = await computed(
      '<div id="t" style="display:grid;grid-auto-rows:1px">' +
        '<div style="grid-row:-3"></div>' +
        '<div style="grid-row:calc(1e100)"></div></div>',
    );
    assert.strictEqual(led.height, '10001px');
  },
);

metric(
  'grid lanes read their lanes as laid out, and the shorthand as it computes',
  async () => {
    const lanes = await computed(
      '<div id="t" style="display:grid-lanes;width:300px;' +
        'grid-template-columns:repeat(3, 1fr)"><div></div></div>',
    );
    assert.strictEqual(lanes['grid-template-columns'], '100px 100px 100px');
    // the stacking axis has no tracks of its own
    assert.strictEqual(lanes['grid-template-rows'], 'none');
    assert.strictEqual(lanes['grid-lanes'], '100px 100px 100px normal');
    const block = await computed(
      '<div id="t" style="grid-lanes:\'a b\' 1fr 2fr row"></div>',
    );
    assert.strictEqual(block['grid-lanes'], '"a b" 1fr 2fr row');
    assert.strictEqual(block['grid-template-areas'], '"a" "b"');
  },
);

metric(
  "a subgrid's axis reads as its own names for each line it spans",
  async () => {
    // CSS Grid 2, 7.2.6: four tracks are five lines, an auto-fill repeated
    // into the room its other groups leave, the rest empty
    const style = await computed(
      '<div style="display:grid;grid-template-columns:repeat(6, 10px)">' +
        '<div id="t" style="display:grid;grid-column:2 / span 4;' +
        'grid-template-columns:subgrid [a] repeat(auto-fill, [b]) [c] [d]">' +
        '</div></div>',
    );
    assert.strictEqual(
      style['grid-template-columns'],
      'subgrid [a] [b] [b] [c] [d]',
    );
  },
);

metric(
  'subgrid is none on a grid with no grid around it, and as written on what is no grid',
  async () => {
    const grid = await computed(
      '<div id="t" style="display:grid;' +
        'grid-template-rows:subgrid repeat(2, [a] [b])"></div>',
    );
    assert.strictEqual(grid['grid-template-rows'], 'none');
    // and with nothing in it, its columns, whose template is none, have no
    // track, as the `none` read back sets them
    assert.strictEqual(grid['grid-template-columns'], 'none');
    // a box with layout containment keeps its layout apart from the grid
    // around it, and so subgrids nothing either
    const contained = await computed(
      '<div style="display:grid;grid-template-columns:10px 10px">' +
        '<div id="t" style="display:grid;contain:layout;grid-column:span 2;' +
        'grid-template-columns:subgrid"></div></div>',
    );
    assert.strictEqual(contained['grid-template-columns'], 'none');
    const block = await computed(
      '<div id="t" style="grid-template-rows:subgrid [a] repeat(2, [c] [d e])"></div>',
    );
    assert.strictEqual(
      block['grid-template-rows'],
      'subgrid [a] repeat(2, [c] [d e])',
    );
  },
);

/** `#t`'s track list `at` of the way through an animation from `from` to
 *  `to`, paused there, on an element whose own list is `own`, each
 *  keyframe composited onto it by `composition`, as WPT's keyframes are. */
async function animated(
  from: string,
  to: string,
  at: number,
  own = 'none',
  composition = 'replace',
): Promise<string> {
  const frame = (list: string) =>
    `{ grid-template-columns: ${list}; animation-composition: ${composition} }`;
  const style = await computed(
    `<style>@keyframes k { from ${frame(from)} to ${frame(to)} }</style>` +
      `<div id="t" style="grid-template-columns: ${own};` +
      `animation: k 100s linear ${-100 * at}s paused both"></div>`,
  );
  return style['grid-template-columns'];
}

metric(
  'a track list runs between two of its kind track by track, the rest over at the middle',
  async () => {
    // CSS Grid 1, 7.2: lists of the same tracks interpolate each pair, a
    // pair of other kinds going over on its own, and the names all at once
    assert.strictEqual(
      await animated('1fr [a b] 1fr [d] 1fr', '2fr [c] auto 2fr', 0.4),
      '1.4fr [a b] 1fr [d] 1.4fr',
    );
    assert.strictEqual(
      await animated('1fr [a b] 1fr [d] 1fr', '2fr [c] auto 2fr', 0.6),
      '1.6fr [c] auto 1.6fr',
    );
    // `minmax()`'s sides each on their own, inside a `repeat()` too
    assert.strictEqual(
      await animated(
        'repeat(2, minmax(10px, 1fr))',
        'repeat(2, minmax(20px, auto))',
        0.6,
      ),
      'repeat(2, minmax(16px, auto))',
    );
    // and lists of other shapes go over whole
    assert.strictEqual(
      await animated('repeat(2, 10px)', 'repeat(3, 20px)', 0.4),
      'repeat(2, 10px)',
    );
    // and so does a `repeat(auto-fill)` with a track in it that only goes
    // over, whose count turns on its tracks' sizes (WPT's css-grid/
    // animation/grid-template-columns-interpolation), where one whose
    // tracks all run runs
    assert.strictEqual(
      await animated(
        '10px repeat(auto-fill, minmax(25px, 1fr)) 10px',
        '20px repeat(auto-fill, minmax(35px, auto)) 20px',
        0.3,
      ),
      '10px repeat(auto-fill, minmax(25px, 1fr)) 10px',
    );
    assert.strictEqual(
      await animated(
        'repeat(auto-fill, minmax(10px, 1fr))',
        'repeat(auto-fill, minmax(20px, 2fr))',
        0.5,
      ),
      'repeat(auto-fill, minmax(15px, 1.5fr))',
    );
  },
);

metric('a track list added onto another adds track by track', async () => {
  // a length onto a length, an `fr` onto an `fr`, and the one on top where
  // a pair does not add
  assert.strictEqual(
    await animated('1fr 1fr', '3fr auto', 0.5, '1fr 1fr', 'add'),
    '3fr auto',
  );
  assert.strictEqual(
    await animated('100px 100px', '200px 20%', 0, '50px 10%', 'add'),
    '150px calc(10% + 100px)',
  );
});

metric(
  "a repetition's names after an auto repetition are on the line after it",
  async () => {
    // CSS Grid 1, 7.2.3: `repeat(2, [z] 10px)` after `repeat(auto-fit, …)`
    // names the line after the auto repetition, as `[z] 10px` written out
    // does. Its first `[z]` went on the line before it, the first auto-fit
    // track's (WPT's subgrid/parent-repeat-auto-fit-001 and -002), and an
    // item placed at `z` went in before the auto-fit tracks
    const style = await computed(
      '<div id="t" style="display:inline-grid;width:50px;' +
        'grid-template-columns:repeat(auto-fit,[y] 10px) repeat(2,[z] 10px)">' +
        '<div id="i" style="grid-column:z;height:5px"></div></div>',
    );
    // the item at the first `z`, past the auto-fit tracks, which it
    // leaves empty
    assert.strictEqual(
      style['grid-template-columns'],
      '[y] 0px [y] 0px [y] 0px [z] 10px [z] 10px',
    );
  },
);

metric(
  "an absolute grid item's auto insets read against its grid area, its containing block",
  async () => {
    // CSS Grid 1, 9.1, and CSSOM 9's resolved values (WPT's
    // css/cssom/getComputedStyle-insets-grid): they read against the
    // grid's padding box, where a browser reads them against the area
    const style = await computed(
      '<div style="position:absolute;display:grid;' +
        'grid-template-columns:100px 100px;grid-template-rows:100px 100px">' +
        '<span></span><span id="t" style="position:absolute;grid-column:2;' +
        'grid-row:2;width:60px;height:30px"></span></div>',
    );
    assert.deepStrictEqual(
      [style.left, style.right, style.top, style.bottom],
      ['0px', '40px', '0px', '70px'],
    );
  },
);
