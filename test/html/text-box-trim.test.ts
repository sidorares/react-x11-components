// <Html> — `text-box-trim`, `text-box-edge` and `text-box` (CSS Inline 3,
// 5): a block container's first and last formatted lines trimmed to their
// text, a capital or an x, or the baseline. WPT's
// `css/css-inline/text-box-trim/` holds the rest.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { act, cleanup } from 'react-x11/test';

import {
  baselinesOf,
  boxOf,
  fillsOf,
  findById,
  linesOf,
  metric,
  render,
  view,
} from './harness.js';
import {
  composeShorthand,
  expandShorthand,
} from '../../src/html/css/specified.js';

afterEach(cleanup);

test('text-box-trim, text-box-edge and text-box read back as they compute', async () => {
  const { node } = await render(
    '<div id="a" style="text-box:trim-start cap alphabetic"><p id="b"></p></div>' +
      '<div id="c" style="text-box:ex"></div>' +
      '<div id="d" style="text-box:normal"></div>' +
      '<div id="e" style="text-box-trim:trim-end;text-box-edge:text text"></div>' +
      '<div id="f" style="text-box:trim-both;text-box:cap trim-end trim-end"></div>',
  );
  const el = view(node);
  const read = (id: string, name: string) =>
    el.computedStyle(findById(el.document, id)!)![name];
  assert.equal(read('a', 'text-box-trim'), 'trim-start');
  assert.equal(read('a', 'text-box-edge'), 'cap alphabetic');
  assert.equal(read('a', 'text-box'), 'trim-start cap alphabetic');
  assert.equal(read('b', 'text-box-trim'), 'none', 'no trim inherited');
  assert.equal(read('b', 'text-box-edge'), 'cap alphabetic', 'an edge is');
  assert.equal(read('c', 'text-box'), 'ex', 'trim-both, left out');
  assert.equal(read('c', 'text-box-trim'), 'trim-both');
  assert.equal(read('d', 'text-box'), 'normal');
  assert.equal(read('e', 'text-box-edge'), 'text', 'one where one says both');
  assert.equal(read('e', 'text-box'), 'trim-end text', 'text is no auto');
  assert.equal(read('f', 'text-box'), 'trim-both', 'a trim twice is no value');
});

test('el.style keeps text-box as its two longhands', () => {
  // CSSOM 6.7: a shorthand set on a declaration block sets its longhands,
  // each as it computes, and reads back from them (WPT's text-box-shorthand)
  const kept = (value: string) => new Map(expandShorthand('text-box', value));
  const back = (map: Map<string, string>) =>
    composeShorthand('text-box', (n) => map.get(n) ?? null);
  for (const [value, trim, edge, shorthand] of [
    ['normal', 'none', 'auto', 'normal'],
    ['none', 'none', 'auto', 'normal'],
    ['trim-start', 'trim-start', 'auto', 'trim-start'],
    ['cap alphabetic', 'trim-both', 'cap alphabetic', 'cap alphabetic'],
    ['text text trim-end', 'trim-end', 'text', 'trim-end text'],
    ['inherit', 'inherit', 'inherit', 'inherit'],
  ]) {
    const map = kept(value);
    assert.deepEqual([...map.keys()], ['text-box-trim', 'text-box-edge']);
    assert.equal(map.get('text-box-trim'), trim, value);
    assert.equal(map.get('text-box-edge'), edge, value);
    assert.equal(back(map), shorthand, value);
  }
  // longhands that do not come to one shorthand read back as none
  assert.equal(
    back(
      new Map([
        ['text-box-trim', 'inherit'],
        ['text-box-edge', 'cap'],
      ]),
    ),
    '',
  );
});

metric(
  'a block is trimmed to its text at the sides it names, and what follows it moves up',
  async () => {
    const { node } = await render(
      '<style>body{margin:0} div,p{font:20px/2 monospace;margin:0}</style>' +
        '<div id="plain">x</div>' +
        '<div id="both" style="text-box-trim:trim-both">x</div>' +
        '<div id="start" style="text-box-trim:trim-start">x</div>' +
        '<div id="end" style="text-box-trim:trim-end">x</div>' +
        '<div id="nested" style="text-box-trim:trim-both"><p>x</p></div>' +
        '<div id="held" style="text-box-trim:trim-both"><p style="padding:1px 0">x</p></div>' +
        '<div id="spaced" style="text-box-trim:trim-both">\n  <p>x</p>\n</div>' +
        '<div id="blocked" style="text-box-trim:trim-both"><div></div><p>x</p></div>' +
        '<div id="after">x</div>',
    );
    const el = view(node);
    await act();
    const rect = (id: string) => el.elementRect(findById(el.document, id)!)!;
    const line = rect('plain').height;
    assert.ok(Math.abs(line - 40) < 0.5, `a 40px line: ${line}`);
    const both = rect('both').height;
    // the half leading off each side, so the face's ascent and descent
    assert.ok(both > 18 && both < 30, `both sides trimmed: ${both}`);
    const half = (line - both) / 2;
    const start = rect('start').height;
    const end = rect('end').height;
    assert.ok(start < line && end < line, `${start}, ${end} under ${line}`);
    assert.ok(
      Math.abs(start + end - (line + both)) < 1,
      `each side alone: ${start} + ${end} = ${line} + ${both}`,
    );
    assert.ok(half > 0, `${half}`);
    // a line in a block in it is its first and last formatted line
    assert.ok(
      Math.abs(rect('nested').height - both) < 0.5,
      `nested: ${rect('nested').height}`,
    );
    // and so is one with white space around it, which makes no box
    assert.ok(
      Math.abs(rect('spaced').height - both) < 0.5,
      `spaced: ${rect('spaced').height}`,
    );
    // padding between the box and its line holds both sides
    assert.ok(
      Math.abs(rect('held').height - (line + 2)) < 0.5,
      `held: ${rect('held').height}`,
    );
    // an empty block first is where the first line would be, and holds
    // the top: only the last line is trimmed
    assert.ok(
      Math.abs(rect('blocked').height - end) < 0.5,
      `blocked: ${rect('blocked').height} for ${end}`,
    );
    // and what comes after is where the trimmed boxes end
    const after = rect('after');
    const blocked = rect('blocked');
    assert.ok(Math.abs(after.y - (blocked.y + blocked.height)) < 0.5);
  },
);

metric(
  'cap and alphabetic trim a line to its capitals and its baseline',
  async () => {
    const { node } = await render(
      '<style>body{margin:0} div{font:20px/2 monospace;margin:0}</style>' +
        '<div id="text" style="text-box:trim-both text">X</div>' +
        '<div id="cap" style="text-box:trim-both cap alphabetic">X</div>',
    );
    const el = view(node);
    await act();
    const rect = (id: string) => el.elementRect(findById(el.document, id)!)!;
    const text = rect('text').height;
    const cap = rect('cap').height;
    // a capital is shorter than the face's ascent, and nothing goes below
    // the baseline
    assert.ok(cap > 8 && cap < 20, `a capital's height: ${cap}`);
    assert.ok(cap < text, `${cap} under ${text}`);
  },
);

metric(
  'a vertical block is trimmed at its block-start, across the page',
  async () => {
    // its lines are its frame's, which trims them as a horizontal block
    // does, and the root is as wide as what is left (WPT's
    // text-box-trim-half-leading-block-box-002)
    const { node } = await render(
      '<style>body{margin:0} div{font:20px/3 monospace;writing-mode:vertical-lr}</style>' +
        '<div id="plain">x</div>' +
        '<div id="start" style="text-box-trim:trim-start">x</div>' +
        '<div id="both" style="text-box-trim:trim-both">x</div>',
    );
    const el = view(node);
    await act();
    const width = (id: string) =>
      el.elementRect(findById(el.document, id)!)!.width;
    assert.ok(Math.abs(width('plain') - 60) < 0.5, `${width('plain')}`);
    assert.ok(width('start') < 55, `trimmed at its start: ${width('start')}`);
    assert.ok(
      width('both') < width('start') - 5,
      `and at its end: ${width('both')} under ${width('start')}`,
    );
  },
);

metric(
  "vertical-lr's lines stack from their under side, which is what trim-start trims there",
  async () => {
    // their over side is at the right in both flows, vertical-rl's
    // block-start and vertical-lr's block-end (WPT's
    // text-box-trim-end-001?class=vlr,cap and ?class=vlr,ex,
    // text-box-trim-start-001?class=vlr,alphabetic)
    const of = (mode: string) =>
      ['start', 'end']
        .map(
          (side) =>
            `<div id="${mode}-${side}" style="writing-mode:vertical-${mode};` +
            `text-box:trim-${side} cap text">x</div>`,
        )
        .join('');
    const { node } = await render(
      '<style>body{margin:0} div{font:40px/2 monospace}</style>' +
        of('rl') +
        of('lr') +
        '<div style="columns:2;column-fill:auto;height:90px;writing-mode:vertical-lr;' +
        'text-box:trim-end cap text" id="columns">x</div>',
    );
    const el = view(node);
    await act();
    const width = (id: string) =>
      el.elementRect(findById(el.document, id)!)!.width;
    const near = (a: string, b: string) =>
      assert.ok(
        Math.abs(width(a) - width(b)) < 0.6,
        `${a} ${width(a)}, ${b} ${width(b)}`,
      );
    // down to a capital, which is more than down to the text's descent
    assert.ok(width('rl-start') < width('rl-end') - 3, 'the two differ');
    near('lr-end', 'rl-start');
    near('lr-start', 'rl-end');
    near('columns', 'lr-end');
  },
);

metric(
  "a list item's marker reaches no higher than the trimmed line it is on",
  async () => {
    // an outside marker on the first line of a nested list pushed that
    // line down by its half-leading, which no trim took back (WPT's
    // text-box-trim-list-001)
    const { node } = await render(
      '<style>body{margin:0} .c{font:50px/2 monospace} ul{list-style-type:"X"}' +
        ' ul,li{text-box-trim:trim-both;text-box-edge:text;margin:0;padding:0}</style>' +
        '<div class="c"><ul id="nested"><li><ul><li>X</li></ul></li></ul>' +
        '<ul id="single"><li>X</li></ul></div>',
    );
    const el = view(node);
    await act();
    const height = (id: string) =>
      el.elementRect(findById(el.document, id)!)!.height;
    assert.ok(
      Math.abs(height('nested') - height('single')) < 0.5,
      `${height('nested')} where ${height('single')}`,
    );
  },
);

metric(
  'a line before a <br> that clears floats is trimmed, down to the floats',
  async () => {
    // the break is a block of its own here, which hid the last line from
    // the trim; and the box ends no higher than the floats it clears
    // (WPT's text-box-trim-float-clear-br-003)
    const box = (id: string, float: number) =>
      `<div style="float:left;width:10px;height:${float}px"></div>` +
      `<div id="${id}" style="text-box-trim:trim-end;text-box-edge:text alphabetic">` +
      'x<br style="clear:both"></div>';
    const { node } = await render(
      '<style>body{margin:0} div{font:50px/2 monospace}</style>' +
        '<div id="plain">x</div>' +
        box('low', 1) +
        box('high', 90),
    );
    const el = view(node);
    await act();
    const height = (id: string) =>
      el.elementRect(findById(el.document, id)!)!.height;
    const line = height('plain');
    assert.ok(height('low') < line - 20, `trimmed: ${height('low')}`);
    assert.ok(
      Math.abs(height('high') - 90) < 0.5,
      `as low as the float: ${height('high')}`,
    );
  },
);

metric(
  "an inline box's background is trimmed to the edges it names, on every line, and its line is not",
  async () => {
    // CSS Inline 3, 5.1: `text-box-trim` on an inline box trims its content
    // area, which its background is drawn over, at the sides it names, to
    // the edges `text-box-edge` names in its own font — on each of its
    // fragments. The line it is on keeps its height.
    const { node } = await render(
      '<style>body{margin:0} p{font:20px/40px monospace;margin:0;width:60px}' +
        'span{background:rgb(0,128,0)}</style>' +
        '<p id="plain"><span>x x</span></p>' +
        '<p id="both"><span style="text-box:trim-both text alphabetic">' +
        'xxx xxx</span></p>' +
        '<p id="start"><span style="text-box-trim:trim-start;' +
        'text-box-edge:text">x</span></p>',
    );
    const el = view(node);
    await act();
    const fills = (await fillsOf(el)).filter((f) =>
      /128|008000/i.test(String(f.style)),
    );
    const baselines = (id: string) => [
      ...new Set(baselinesOf(el, id).map((b) => b.at)),
    ];
    const [plain, ...both] = fills.slice(0, 3);
    const start = fills[3];
    const [p] = baselines('plain');
    const descent = plain.y + plain.h - p;
    // A fill lands on whole device pixels and a baseline may not, so each
    // edge is held to within a pixel, and the descent to more than two.
    assert.ok(descent > 2, `an untrimmed span reaches below: ${descent}`);
    const bs = baselines('both');
    assert.equal(both.length, 2, 'a fragment a line');
    both.forEach((f, i) => {
      assert.ok(
        Math.abs(f.y + f.h - bs[i]) < 1,
        `line ${i}: to the baseline, ${f.y + f.h} and ${bs[i]}`,
      );
      assert.ok(Math.abs(f.y - plain.y - (bs[i] - p)) < 1, 'the top kept');
    });
    const [s] = baselines('start');
    assert.ok(
      Math.abs(start.y + start.h - s - descent) < 1,
      'trim-start keeps the bottom',
    );
    assert.equal(
      el.elementRect(findById(el.document, 'both')!)!.height,
      80,
      'two lines, untrimmed',
    );
  },
);

metric(
  'a multicol container a spanner breaks into rows trims its first line and its last, on a spanner or in a column',
  async () => {
    // WPT's text-box-trim-multicol-013: rows about a spanner kept every
    // half leading
    const S = '<div style="column-span:all">x</div>';
    const cases = [S, S + S, `${S}x${S}`, `x${S}x${S}`, `x${S}x${S}x`];
    const of = (trim: string) =>
      cases
        .map(
          (body, i) =>
            `<div class="m" id="${trim}${i}" style="text-box-trim:trim-${trim}">${body}</div>`,
        )
        .join('');
    const { node } = await render(
      '<style>body{margin:0}.m{columns:3;margin:10px;' +
        'font:20px/60px sans-serif;orphans:1;widows:1}</style>' +
        '<p id="l" style="font:20px/60px sans-serif">x</p>' +
        '<p id="t" style="font:20px/60px sans-serif;text-box-trim:trim-both">x</p>' +
        of('both') +
        of('start'),
      400,
    );
    const el = view(node);
    const height = (id: string) =>
      el.elementRect(findById(el.document, id)!)!.height;
    const off = height('l') - height('t');
    assert.ok(off > 20, `a line loses ${off}`);
    const lines = [1, 2, 3, 4, 5];
    lines.forEach((n, i) => {
      const got = height(`both${i}`);
      assert.ok(Math.abs(got - (n * 60 - off)) < 0.6, `${i}: ${got}`);
      // one side of it alone, and no line between trimmed
      const start = height(`start${i}`);
      assert.ok(
        start > got + 1 && start < n * 60 - 1,
        `${i}, the start: ${start}`,
      );
    });
  },
);

metric(
  'a multicol container trims the line each column starts with and ends with, which makes room for another',
  async () => {
    // a 40px line, two to a 70px column only once each loses its half
    // leading at the column's top and foot (WPT's text-box-trim-multicol-*)
    const doc = (trim: string) =>
      '<style>body{margin:0} div{font:20px/2 monospace}</style>' +
      `<div id="m" style="columns:4;column-fill:auto;column-gap:0;width:400px;height:70px;${trim}">` +
      '<span id="a">x</span><br><span id="b">x</span><br>' +
      '<span id="c">x</span><br><span id="d">x</span></div>';
    const placed = async (trim: string) => {
      const { node } = await render(doc(trim));
      const el = view(node);
      await act();
      const rect = (id: string) => el.elementRect(findById(el.document, id)!)!;
      return { rect, top: rect('m').y };
    };
    const plain = await placed('');
    assert.ok(
      plain.rect('b').x > plain.rect('a').x + 50,
      'untrimmed, a line to a column',
    );
    const { rect, top } = await placed('text-box-trim:trim-both');
    assert.equal(rect('b').x, rect('a').x, 'two lines in the first column');
    assert.equal(rect('d').x, rect('c').x, 'and two in the second');
    assert.ok(rect('c').x > rect('a').x + 50, `${rect('c').x}`);
    // the text of each column's first line at the column's top
    for (const id of ['a', 'c']) {
      assert.ok(Math.abs(rect(id).y - top) < 0.5, `${id}: ${rect(id).y}`);
    }
    // and nothing between a column's lines is trimmed
    assert.ok(
      Math.abs(rect('b').y - rect('a').y - 40) < 0.5,
      `${rect('b').y - rect('a').y}`,
    );
  },
);

metric(
  'a trimmed box takes its floats with it, and one after its last line starts where the line is trimmed to',
  async () => {
    // its floats' places were left behind, so the box was as tall as they had
    // been and text beside it went round them where they were (WPT's
    // text-box-trim/out-of-flow-002)
    const { node } = await render(
      '<style>div{font-size:20px;line-height:80px;width:200px}' +
        'i{float:right;width:20px;height:20px}</style>' +
        '<div id="a" style="text-box:trim-both cap alphabetic;' +
        'display:flow-root"><i id="up" style="float:left"></i>xx<br>xx<br>' +
        '<i id="last" style="margin-top:-20px"></i></div>' +
        '<div id="b" style="text-box:trim-start cap alphabetic">' +
        '<i id="tall" style="height:120px"></i>xx</div><p id="p">after</p>' +
        '<div id="c" style="text-box:trim-end cap alphabetic;' +
        'display:flow-root"><i style="height:150px"></i>xx<br>xx<br>' +
        '<i id="under" style="width:190px"></i></div>',
    );
    const el = view(node);
    const at = (id: string) => boxOf(el, id);
    const foot = (id: string) => at(id).y + at(id).height;
    const near = (a: number, b: number, what: string) =>
      assert.ok(Math.abs(a - b) < 0.01, `${what}: ${a}, not ${b}`);
    // the box is its two lines from the first's capitals to the last's
    // baseline, and neither float holds it open past that
    const [first, last] = linesOf(el, 'a');
    near(at('up').y, first.y, 'a float beside the first line');
    near(foot('a'), last.y + last.baseline, "the trimmed line's baseline");
    near(foot('last'), foot('a'), 'a float set up into the last line');
    // text after a box a float hangs out of goes beside where the float is
    const under = foot('tall');
    assert.ok(foot('b') < under, 'it hangs out');
    for (const line of linesOf(el, 'p')) {
      if (line.y < under) assert.ok(line.x + line.width <= at('tall').x + 0.01);
    }
    // and one with no room beside an earlier float stays under it
    near(at('under').y, at('c').y + 150, 'no higher than there is room');
  },
);

metric(
  'an inline box measures as its trimmed content area, and a scroller reaches no further than its trimmed last line',
  async () => {
    // the background was drawn trimmed and `getBoundingClientRect` answered
    // the face's whole height; and a scroll container scrolled on past its
    // last line into the room the trim took off it (WPT's
    // text-box-on-non-root-inline-box, text-box-trim-scroll-container-004)
    const { node } = await render(
      '<style>body{margin:0} div{font:20px/40px monospace}</style>' +
        '<div id="row"><span id="plain">x</span> ' +
        '<span id="both" style="text-box:trim-both cap alphabetic">x</span> ' +
        '<span id="end" style="text-box:trim-end text alphabetic">x</span></div>' +
        '<div id="s" style="height:60px;overflow:auto;' +
        'text-box:trim-both text">x<br>x<br>x</div>',
    );
    const el = view(node);
    await act();
    const rect = (id: string) => el.elementRect(findById(el.document, id)!)!;
    const [{ at: baseline }] = baselinesOf(el, 'row');
    const plain = rect('plain');
    const end = rect('end');
    assert.ok(plain.y + plain.height > baseline + 2, 'its descent');
    assert.equal(end.y, plain.y, 'trim-end keeps the top');
    assert.ok(
      Math.abs(end.y + end.height - baseline) < 0.01,
      'to its baseline',
    );
    const both = rect('both');
    assert.ok(both.y > plain.y + 1, 'from its capitals');
    assert.ok(Math.abs(both.y + both.height - baseline) < 0.01);
    // three 40px lines, less the half leading of the first and the last
    const scroller = findById(el.document, 's')!;
    const state = el.scrollStateOf(scroller)!;
    assert.ok(
      Math.abs(state.height - (120 - (40 - plain.height))) < 0.01,
      `${state.height} of ${plain.height}`,
    );
  },
);
