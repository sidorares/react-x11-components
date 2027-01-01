// <Html> — ruby (CSS Ruby 1) and the emphasis marks set as ruby is
// (CSS Text Decoration 3, 3).
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { act, cleanup } from 'react-x11/test';
import { EMPHASIS_MARKS } from '../../src/html/layout/inline.js';
import { RUBY_COLUMNS } from '../../src/html/layout/boxes.js';
import type { Box, LineBox } from '../../src/html/layout/boxes.js';
import {
  boxOf,
  findById,
  metric,
  pixelsIn,
  render,
  treeLines,
  view,
} from './harness.js';
import { mulberry32 } from '../mulberry32.js';

type LaidBox = Box;

afterEach(cleanup);

/** The box an element was laid out in, as the engine has it. */
function boxIn(...args: Parameters<typeof boxOf>): Box {
  return boxOf(...args) as unknown as Box;
}

/** The ruby columns under a box, in tree order. */
function columnsIn(box: LaidBox): LaidBox[] {
  const out: LaidBox[] = [];
  const walk = (at: LaidBox): void => {
    if (RUBY_COLUMNS.has(at)) out.push(at);
    for (const child of at.children) walk(child);
  };
  walk(box);
  return out;
}

/** The text a box holds, its descendants' in tree order. */
function textIn(box: LaidBox): string {
  if (box.kind === 'text') return box.text;
  return box.children.map(textIn).join('');
}

/** Where the baseline of a box's first line is. */
function baselineOf(box: LaidBox): number {
  const line = box.lines![0] as LineBox;
  return line.y + line.baseline;
}

function parts(column: LaidBox): { base: LaidBox; annotations: LaidBox[] } {
  return RUBY_COLUMNS.get(column)!;
}

metric('an annotation is over its base, and a column of its own', async () => {
  const { node } = await render(
    '<p id=p style="font: 20px/1 sans-serif">x<ruby>漢<rt>kan</rt>字<rt>ji</rt></ruby>y</p>',
  );
  const columns = columnsIn(boxIn(view(node), 'p'));
  assert.equal(columns.length, 2);
  const [first, second] = columns.map(parts);
  assert.equal(textIn(first.base), '漢');
  assert.equal(textIn(first.annotations[0]), 'kan');
  assert.equal(textIn(second.base), '字');
  assert.equal(textIn(second.annotations[0]), 'ji');
  for (const { base, annotations } of [first, second]) {
    // its em box on the base's, and no wider than the column
    const over = baselineOf(base) - baselineOf(annotations[0]);
    assert.ok(over > 14 && over < 21, `${over} over the base's baseline`);
    assert.equal(annotations[0].width, base.width);
  }
  // the second column is after the first on the line
  assert.ok(columns[1].x >= columns[0].x + columns[0].width - 1e-6);
});

/** An annotation over a base, one under it, and text with a mark over it. */
const OVER = '<ruby>b<rt>c</rt></ruby>';
const UNDER = '<ruby style="ruby-position:under">b<rt>c</rt></ruby>';
const MARK = '<span style="text-emphasis:dot">b</span>';

metric(
  'a line is no taller for an annotation, and is set below the line before it by what that one leaves no room for',
  async () => {
    // Blink's `ComputeAnnotationOverflow`: an annotation reaches past its
    // line, into the half-leading of the line beside it. Each line with one
    // had been as tall as the annotation reached, so a paragraph spaced for
    // its ruby had its lines unevenly apart (WPT's css-ruby/
    // line-spacing-on-edges)
    const linesOf = async (inner: string, height: number) => {
      const { node } = await render(
        `<div id=a style="overflow:hidden;font:20px/${height} sans-serif">x<br>${inner}<br>x</div>`,
      );
      const box = boxIn(view(node), 'a');
      const at = box.lines!.map((line) => [line.y - box.y, line.height]);
      cleanup();
      return at;
    };
    for (const inner of [OVER, UNDER, MARK]) {
      // with room for all of it, the lines are where they would be
      assert.deepEqual(await linesOf(inner, 2), await linesOf('b', 2), inner);
      const [first, second, third] = await linesOf(inner, 1);
      const over = inner !== UNDER;
      // the lines are as tall as the text's, and as far apart as an em of
      // the annotation
      for (const [, height] of [first, second, third]) assert.equal(height, 20);
      const gaps = [second[0] - 20, third[0] - second[0] - 20];
      const [wide, none] = over ? gaps : [gaps[1], gaps[0]];
      assert.ok(wide > 6 && wide < 13, `${inner}: ${wide}`);
      assert.equal(none, 0, inner);
    }
  },
);

metric(
  'a first line has the padding and the margin above it for its annotation, and what the block before it leaves',
  async () => {
    // Read off Chrome, a line of `line-height: 1` in each: how far down its
    // block the line is, in units of what the annotation needs
    const cases: [string, boolean][] = [
      // a formatting context keeps an annotation in, and a border does
      [`<p id=p>${OVER}</p>`, true],
      [`<p id=p style="border-top:1px solid">${OVER}</p>`, true],
      [`<p id=p style="overflow:hidden;margin-top:20px">${OVER}</p>`, true],
      [`<p id=p style="padding-top:20px">${OVER}</p>`, false],
      [`<p id=p style="margin-top:20px">${OVER}</p>`, false],
      [`<div style="margin-top:20px"><p id=p>${OVER}</p></div>`, false],
      [
        `<div style="margin-top:20px;border-top:1px solid"><p id=p>${OVER}</p></div>`,
        true,
      ],
      [`<p>x</p><p id=p>${OVER}</p>`, true],
      // and the padding of a box it is the first of is above it as its own is
      [`<div style="padding-top:20px"><p id=p>${OVER}</p></div>`, false],
      [`<p style="line-height:2.4">x</p><p id=p>${OVER}</p>`, false],
      [
        `<p style="line-height:2.4;border-bottom:1px solid">x</p><p id=p>${OVER}</p>`,
        true,
      ],
      [`<p style="margin-bottom:20px">x</p><p id=p>${OVER}</p>`, false],
      [`<p>x</p><p id=p style="line-height:2">${OVER}</p>`, false],
      [`<p id=p>${MARK}</p>`, true],
      [`<p id=p style="margin-top:20px">${MARK}</p>`, false],
    ];
    for (const [inner, moved] of cases) {
      const { node } = await render(
        `<style>p{margin:0}</style><div style="overflow:hidden;font:20px/1 sans-serif">${inner}</div>`,
      );
      const box = boxIn(view(node), 'p');
      const by = box.lines![0].y - box.contentY;
      assert.ok(moved ? by > 6 && by < 13 : by === 0, `${inner}: ${by}`);
      cleanup();
    }
  },
);

metric(
  'an annotation under the last line makes its block taller, by what its padding does not hold',
  async () => {
    const heights: number[] = [];
    for (const style of ['', 'padding-bottom:4px', 'height:20px']) {
      const { node } = await render(
        `<p id=p style="margin:0;font:20px/1 sans-serif;${style}">${UNDER}</p>`,
      );
      heights.push(boxIn(view(node), 'p').height);
      cleanup();
    }
    const [plain, padded, fixed] = heights;
    assert.ok(plain > 26 && plain < 33, `${plain}`);
    // to the 64th, as the block's height is made
    assert.ok(Math.abs(padded - plain) < 0.02, `${padded}`);
    assert.equal(fixed, 20);
  },
);

metric(
  'an annotation takes no room at an edge text-box-trim trims, is held by a clamp, and stands clear of a float',
  async () => {
    const heightOf = async (html: string) => {
      const { node } = await render(
        `<div style="overflow:hidden;font:20px/1 sans-serif">${html}</div>`,
      );
      const { height } = boxIn(view(node), 'a');
      cleanup();
      return height;
    };
    // WPT's text-box-trim-ruby-end-001: the line is trimmed to its text
    for (const inner of [OVER, UNDER]) {
      assert.equal(
        await heightOf(`<p id=a style="text-box:trim-both text">${inner}</p>`),
        await heightOf('<p id=a style="text-box:trim-both text">b</p>'),
        inner,
      );
    }
    // line-clamp-auto-with-ruby-004: a line whose annotation is past the
    // room is not one of those that fit
    const clamp = (inner: string) =>
      `<div id=a style="line-clamp:auto;max-height:60px">x<br>x<br>${inner}<br>x</div>`;
    assert.equal(await heightOf(clamp('b')), 60);
    assert.equal(await heightOf(clamp(UNDER)), 40);
    // ruby-with-floats-002: beside both floats, one of which starts under
    // the line and beside its annotation's room
    const { node } = await render(
      '<div style="float:left;width:50px;height:20px"></div>' +
        '<div style="float:left;clear:left;width:100px;height:50px"></div>' +
        `<div id=a style="font:20px/1 sans-serif">${OVER}</div>`,
    );
    const el = view(node);
    const [column] = columnsIn(boxIn(el, 'a'));
    assert.ok(column.x - boxIn(el, 'a').x >= 100, `${column.x}`);
  },
);

metric(
  'an annotation past a <br clear> takes what the clearance and the padding leave of it',
  async () => {
    // WPT's css-ruby/br-clear-all-001 and -002
    for (const [tall, height] of [
      [100, 150],
      [150, 170],
    ]) {
      const { node } = await render(
        '<div style="float:left;width:100px;height:100px"></div>' +
          '<div id=c style="padding-bottom:50px;line-height:20px">' +
          '<ruby style="ruby-position:under"><div style="display:inline-block;width:20px;height:20px"></div>' +
          `<rt><div style="display:inline-block;width:50px;height:${tall}px"></div></rt></ruby> <br clear=all></div>`,
      );
      const box = boxIn(view(node), 'c');
      assert.ok(Math.abs(box.height - height) < 0.01, `${tall}: ${box.height}`);
      cleanup();
    }
  },
);

metric(
  'an annotation of an upright base in a vertical line is against its cell',
  async () => {
    // the line's baseline is the central one, and the base's em box is
    // centred on it as its glyph is, whatever its font's ascent (WPT's
    // ruby-text-combine-upright-001)
    const { node } = await render(
      '<div id=a style="overflow:hidden;writing-mode:vertical-rl;font:40px/3 sans-serif">' +
        '<ruby>漢<rt>か</rt></ruby></div>',
    );
    const [column] = columnsIn(boxIn(view(node), 'a')).map(parts);
    const centre = (box: LaidBox): number => {
      const line = box.lines![0] as LineBox;
      return line.y + line.height / 2;
    };
    // half an em of each apart, to the leading's rounding
    const apart = centre(column.base) - centre(column.annotations[0]);
    assert.ok(Math.abs(apart - 30) < 1.5, `${apart}`);
  },
);

metric(
  "a line at a column's top keeps its annotation in the column",
  async () => {
    const { node } = await render(
      '<div id=c style="columns:2;column-gap:0;width:200px;height:60px;column-fill:auto;font:20px/1.4 sans-serif">' +
        `x<br>x<br>${OVER}<br>x</div>`,
    );
    const el = view(node);
    const box = boxIn(el, 'c');
    const [column] = columnsIn(box);
    assert.ok(column.x >= box.x + 100, 'it is in the second column');
    const { base, annotations } = parts(column);
    // where the line before it leaves it no room, as at a formatting
    // context's start: a base some 10px down, its annotation above it
    const down = baselineOf(base) - box.y;
    assert.ok(down > 22 && down < 32, `${down}`);
    assert.ok(baselineOf(annotations[0]) - box.y > 4);
  },
);

metric(
  'a block kept across a change above it has the room for its annotation that is there now',
  async () => {
    // over generated documents, held to a layout of the whole
    const styles = [
      '',
      'line-height:1',
      'line-height:2',
      'margin:4px 0',
      'margin:12px 0',
      'padding:5px 0',
      'border:1px solid',
      'overflow:hidden',
      'height:30px',
    ];
    const texts = ['x', OVER, UNDER, MARK, `x<br>${OVER}`, `${UNDER}<br>x`, ''];
    for (let seed = 1; seed <= 25; seed += 1) {
      const next = mulberry32(seed * 7919);
      const pick = <T>(from: readonly T[]): T =>
        from[Math.floor(next() * from.length)];
      let ids = 0;
      const block = (depth: number): string => {
        const inner =
          depth < 2 && next() < 0.3
            ? block(depth + 1) + block(depth + 1)
            : pick(texts);
        return `<div id=b${(ids += 1)} style="${pick(styles)}">${inner}</div>`;
      };
      let body = '';
      for (let i = 0; i < 5; i += 1) body += block(0);
      const { node } = await render(
        `<div style="font:20px/1.2 sans-serif">${body}</div>`,
      );
      const el = view(node);
      await act();
      const internals = el as unknown as {
        _tree: Parameters<typeof treeLines>[0];
        _invalidate(stale: number): void;
      };
      for (let step = 0; step < 6; step += 1) {
        const target = findById(
          el.document,
          `b${1 + Math.floor(next() * ids)}`,
        )!;
        target.attribs.style = pick(styles);
        el.touchDocument([
          { type: 'attributes', target, attributeName: 'style' },
        ]);
        await act();
        const kept = treeLines(internals._tree);
        internals._invalidate(2);
        await act();
        assert.deepEqual(
          kept,
          treeLines(internals._tree),
          `seed ${seed}, step ${step}`,
        );
      }
      cleanup();
    }
  },
);

metric(
  'ruby-align: space-between spreads a base or an annotation out to its column, its one line too',
  async () => {
    // a line the column is wider than is justified, as text-align-last:
    // justify sets one (CSS Ruby 1, 4.1; WPT's ruby-align-001 and -002)
    const { node } = await render(
      '<p id=p style="font: 20px/3 monospace">' +
        '<ruby style="ruby-align:space-between"><rb>a b c</rb>' +
        '<rt><span style="display:inline-block;width:200px"></span></rt></ruby></p>',
    );
    const [column] = columnsIn(boxIn(view(node), 'p')).map(parts);
    const lines =
      (column.base.children[0] as LaidBox).lines ?? column.base.lines!;
    const line = lines[0] as LineBox;
    assert.ok(
      Math.abs(line.x + line.width - (column.base.x + column.base.width)) < 1,
      `the line runs from ${line.x} to ${line.x + line.width}, the base to ${column.base.x + column.base.width}`,
    );
  },
);

metric(
  "a line breaks beside a ruby only where it may beside its base's letters",
  async () => {
    // a column was an atomic, with a place to break either side of it, so an
    // opening bracket was left at a line's end and a closing one began the
    // next (WPT's line-break-around-ruby-001 and ruby-line-breaking-002)
    const ruby = '<ruby>漢<rt>k</rt></ruby>';
    const { node } = await render(
      '<style>body{margin:0}p{margin:0;font:20px/2 monospace;width:2.2ch}' +
        '</style>' +
        `<p id="open">あ（${ruby}か</p>` +
        `<p id="close">あ${ruby}）か</p>` +
        `<p id="both" style="width:3.2ch">あ（${ruby}）か</p>` +
        `<p id="edge">あ（<i style="padding:0 1px">${ruby}</i>か</p>` +
        // and between two bases: ideographs part, a word does not
        `<p id="kanji">あ<ruby>漢<rt>k</rt>字<rt>j</rt></ruby></p>` +
        `<p id="word" style="width:6.2ch">to <ruby>mi<rt>k</rt>le<rt>j</rt></ruby>s</p>`,
    );
    const el = view(node);
    const starts = (id: string) => {
      const box = boxIn(el, id);
      const text = el.textContent();
      return (box.lines as LineBox[]).map((line) => {
        const [first] = [
          ...line.texts.map((t) => ({
            x: t.drawX,
            text: text.slice(t.textStart, t.textEnd).trim(),
          })),
          ...line.atomics.map(({ box: column }) => ({
            x: column.x,
            text: textIn(parts(column as never).base),
          })),
        ].sort((a, b) => a.x - b.x);
        return first.text.slice(0, 1);
      });
    };
    assert.deepStrictEqual(starts('open'), ['あ', '（', 'か']);
    assert.deepStrictEqual(starts('close'), ['あ', '漢', 'か']);
    assert.deepStrictEqual(starts('both'), ['あ', '（', 'か']);
    assert.deepStrictEqual(starts('edge'), ['あ', '（', 'か']);
    assert.deepStrictEqual(starts('kanji'), ['あ', '字']);
    assert.deepStrictEqual(starts('word'), ['t', 'm']);
  },
);

metric(
  "an annotation is against its base's own text, whatever the ruby's font, and against the baseline where the base has none",
  async () => {
    // it was against the edge of the ruby's font, so inside the text of a
    // larger base, and an ascent off a base with no text (WPT's
    // ruby-align-002)
    const { node } = await render(
      '<p id=p style="font: 20px/3 sans-serif;margin:0">' +
        '<ruby>漢<rt>a</rt></ruby>' +
        '<ruby><rb style="font-size:40px">漢</rb><rt>a</rt></ruby>' +
        '<ruby><rb style="font-size:0"><i style="display:inline-block;' +
        'width:20px;height:0"></i></rb><rt>a</rt></ruby>' +
        '<ruby><rb><i style="display:inline-block;width:20px;height:50px">' +
        '</i></rb><rt>a</rt></ruby>' +
        // a block of text is as far from it as the text alone (ruby-bidi-003)
        '<ruby><rb><i style="display:inline-block">漢</i></rb><rt>a</rt></ruby>' +
        '</p>',
    );
    const columns = columnsIn(boxIn(view(node), 'p')).map(parts);
    const gap = columns.map(({ base, annotations }) => {
      const line = base.lines![0] as LineBox;
      const foot = annotations[0].y + annotations[0].height;
      return line.y + line.baseline - foot;
    });
    const [plain, large, none, tall, block] = gap;
    assert.ok(plain > 10, `an ascent over the baseline: ${plain}`);
    assert.ok(Math.abs(large - 2 * plain) < 1.5, `${large}, twice ${plain}`);
    assert.ok(Math.abs(none) < 0.5, `on the baseline: ${none}`);
    assert.ok(Math.abs(tall - 50) < 0.5, `over the box: ${tall}`);
    assert.ok(Math.abs(block - plain) < 1e-6, `${block}, as ${plain}`);
  },
);

metric('table cells a ruby holds are an inline table in its base', async () => {
  // WPT's ruby-inlinize-blocks-003: a table between two lines
  const cells =
    'a<i style="display:table-cell">b</i><i style="display:table-cell">c</i>d';
  const { node } = await render(
    `<p id=p style="font: 20px/1 monospace"><ruby>${cells}<rt>e</rt></ruby></p>`,
  );
  const el = view(node);
  const [{ base }] = columnsIn(boxIn(el, 'p')).map(parts);
  assert.equal(base.lines?.length, 1);
  assert.equal(textIn(base), 'abcd');
  assert.ok(base.height < 40, `one line: ${base.height}`);
});

metric(
  "an annotation is on the right of its base in both vertical modes, and the base on the line's middle",
  async () => {
    // the over side of a line is at the right in vertical-lr as well (CSS
    // Writing Modes 4, 6.3), where the column was put back across with the
    // blocks (WPT's ruby-overhang-spaces-vertical-006)
    for (const mode of ['vertical-rl', 'vertical-lr']) {
      const { node } = await render(
        `<p style="writing-mode:${mode};margin:0;font:20px/3 monospace">` +
          '<b id="out">漢</b><ruby><b id="base">漢</b>' +
          '<rt><i id="over">k</i></rt></ruby></p>',
      );
      const el = view(node);
      const rect = (id: string) => el.elementRect(findById(el.document, id)!)!;
      const [out, base, over] = ['out', 'base', 'over'].map(rect);
      assert.ok(
        over.x > base.x + base.width / 2,
        `${mode}: the annotation at ${over.x}, the base at ${base.x}`,
      );
      assert.ok(
        Math.abs(out.x - base.x) < 0.6,
        `${mode}: the base at ${base.x}, the line at ${out.x}`,
      );
      cleanup();
    }
  },
);

metric('ruby-position: under puts the annotation below its base', async () => {
  const { node } = await render(
    '<p id=p style="font: 20px/1 sans-serif"><ruby style="ruby-position: under">b<rt>c</rt></ruby></p>',
  );
  const [column] = columnsIn(boxIn(view(node), 'p'));
  const { base, annotations } = parts(column);
  assert.ok(annotations[0].y >= base.y);
});

metric('rp is hidden, and bases pair with annotations one by one', async () => {
  const { node } = await render(
    '<p id=p style="font: 20px/1 sans-serif"><ruby><rb>A</rb><rb>B</rb><rp>(</rp><rt>a</rt><rt>b</rt><rp>)</rp></ruby></p>',
  );
  const columns = columnsIn(boxIn(view(node), 'p')).map(parts);
  assert.deepEqual(
    columns.map((c) => [textIn(c.base), textIn(c.annotations[0])]),
    [
      ['A', 'a'],
      ['B', 'b'],
    ],
  );
  assert.ok(!textIn(boxIn(view(node), 'p')).includes('('));
});

metric('an annotation with no rt around it spans its bases', async () => {
  const { node } = await render(
    '<p id=p style="font: 20px/1 sans-serif"><ruby><rb>A</rb><rb>B</rb><rtc>ab</rtc></ruby></p>',
  );
  const columns = columnsIn(boxIn(view(node), 'p')).map(parts);
  assert.equal(columns.length, 1);
  assert.equal(textIn(columns[0].base), 'AB');
});

/** What each column of a ruby in a paragraph pairs: its base, then what is
 *  over it, and what is under it after a bar. */
async function pairsOf(inner: string, style = ''): Promise<string[]> {
  const { node } = await render(
    `<p id=p style="font: 20px/3 sans-serif;${style}">${inner}</p>`,
  );
  const out = columnsIn(boxIn(view(node), 'p')).map((column) => {
    const { base, annotations } = parts(column);
    const at = (over: boolean) =>
      annotations
        .filter((a) => a.y < base.y + base.height / 2 === over)
        .map((a) => textIn(a).trim());
    const under = at(false);
    return (
      [textIn(base).trim(), ...at(true)].join(':') +
      (under.length ? `|${under.join(':')}` : '')
    );
  });
  cleanup();
  return out;
}

metric(
  'a base with no annotation of its own has none, and a base container is a segment of its own',
  async () => {
    // CSS Ruby 1, 2.3.2: only a container's text with no <rt> in it spans
    // (WPT's html-ruby-010 and its kin)
    assert.deepEqual(
      await pairsOf('<ruby><rb>A</rb><rb>B</rb><rb>C</rb><rt>a</rt></ruby>'),
      ['A:a', 'B', 'C'],
    );
    assert.deepEqual(
      await pairsOf('<ruby><rb>A</rb><rb>B</rb><rtc><rt>a</rt></rtc></ruby>'),
      ['A:a', 'B'],
    );
    // the spanning one over the columns of the level that pairs with each
    assert.deepEqual(
      await pairsOf(
        '<ruby><rb>A</rb><rb>B</rb><rt>a</rt><rt>b</rt><rtc>ab</rtc></ruby>',
      ),
      ['AaBb|ab', 'A:a', 'B:b'],
    );
    const rbc = '<rbc style="display:ruby-base-container">';
    assert.deepEqual(
      await pairsOf(
        `<ruby><rb>A</rb>${rbc}<rb>B</rb> <rb>C</rb></rbc><rt>b</rt><rt>c</rt></ruby>`,
      ),
      ['A', 'B:b', 'C:c'],
    );
    // in the order its own direction runs them
    const { node } = await render(
      `<p id=p style="font: 20px/3 sans-serif"><ruby>${rbc.replace('style="', 'dir=rtl style="')}<rb>B</rb><rb>C</rb></rbc><rt>b</rt><rt>c</rt></ruby></p>`,
    );
    const [b, c] = columnsIn(boxIn(view(node), 'p'));
    assert.ok(c.x < b.x, `${c.x} ${b.x}`);
  },
);

metric('bases outside a ruby pair in one of their own', async () => {
  assert.deepEqual(
    await pairsOf('<rb>A</rb><rb>B</rb> <rt>a</rt><rt>b</rt> after'),
    ['A:a', 'B:b'],
  );
});

metric(
  'an annotation that says what its base does is hidden, and so is one of visibility: collapse',
  async () => {
    // CSS Ruby 1, 2.4 (WPT's ruby-autohide-001 and ruby-text-collapse)
    assert.deepEqual(
      await pairsOf('<ruby>振<rt>ふ</rt>り<rt>り</rt>仮<rt>が</rt></ruby>'),
      ['振:ふ', 'り', '仮:が'],
    );
    assert.deepEqual(
      await pairsOf(
        '<ruby><rb>A</rb><rb>B</rb><rt style="visibility:collapse">a</rt><rt>b</rt></ruby>',
      ),
      ['A', 'B:b'],
    );
  },
);

metric('annotation levels go over and under in turn', async () => {
  // CSS Ruby 1, 4.1, `alternate` being the initial value (WPT's
  // ruby-position-alternate)
  const levels = (first = '') =>
    `<ruby>A<rtc style="${first}"><rt>1</rt></rtc><rtc><rt>2</rt></rtc><rtc><rt>3</rt></rtc></ruby>`;
  assert.deepEqual(await pairsOf(levels()), ['A:1:3|2']);
  assert.deepEqual(await pairsOf(levels(), 'ruby-position:alternate under'), [
    'A:2|1:3',
  ]);
  assert.deepEqual(await pairsOf(levels('ruby-position:under')), ['A:2|1:3']);
  assert.deepEqual(await pairsOf(levels(), 'ruby-position:over'), ['A:1:2:3']);
});

metric(
  'a <br> breaks no line in a ruby, and a float in one is at the side of its block',
  async () => {
    const { node } = await render(
      '<p id=p style="font: 20px/3 sans-serif">x<ruby>a<br>b<rt>c<br>d</rt></ruby></p>' +
        '<p id=q style="font: 20px/3 sans-serif">x<ruby>ab<rt>c<i id=f style="float:right;width:9px;height:9px"></i>d</rt></ruby></p>',
    );
    const el = view(node);
    const [column] = columnsIn(boxIn(el, 'p')).map(parts);
    assert.equal(column.base.lines!.length, 1);
    assert.equal(column.annotations[0].lines!.length, 1);
    const block = boxIn(el, 'q');
    const float = boxIn(el, 'f');
    assert.equal(float.x + 9, block.x + block.width);
    assert.equal(float.y, block.y);
  },
);

metric(
  "white space beside an annotation collapses with none of it, and a space a base ends in is the line's",
  async () => {
    const widthOf = async (inner: string): Promise<number> => {
      const { node } = await render(
        `<p id=p style="float:left;font: 20px/3 sans-serif">${inner}</p>`,
      );
      const { width } = boxIn(view(node), 'p');
      cleanup();
      return width;
    };
    const near = async (a: string, b: string): Promise<void> => {
      const [x, y] = [await widthOf(a), await widthOf(b)];
      assert.ok(Math.abs(x - y) < 0.1, `${a}: ${x}, not ${y}`);
    };
    const plain = '<ruby>m<rt>i</rt></ruby> <ruby>m<rt>i</rt></ruby>';
    // the space after the container's own last one
    await near(
      '<ruby><rb>m</rb><rtc><rt>i</rt> </rtc> <rb>m</rb><rt>i</rt></ruby>',
      plain,
    );
    // and the one inside the base, with one after the ruby or without
    await near('<ruby>m <rt>i</rt></ruby><ruby>m<rt>i</rt></ruby>', plain);
    await near('<ruby>m <rt>i</rt></ruby> <ruby>m<rt>i</rt></ruby>', plain);
    // an annotation over nothing leaves one space of the two beside it
    const box = '<b style="display:inline-block;width:20px"></b>';
    await near(`m <rt>${box}</rt> m`, `m ${box}m`);
    // white space round a container's one base is none of it
    const rbc = '<rbc style="display:ruby-base-container">';
    await near(
      `m<ruby>${rbc} <i>m</i> </rbc><rt>i</rt></ruby>`,
      'm<ruby><i>m</i><rt>i</rt></ruby>',
    );
  },
);

metric(
  'ruby-align: space-around spreads letters out with half a share at either end, and a justified line shares room between two rubies',
  async () => {
    const wide = '<b style="display:inline-block;width:200px"></b>';
    const { node } = await render(
      `<p id=p style="font: 20px/3 sans-serif"><ruby>漢字<rt>${wide}</rt></ruby></p>` +
        `<p id=q style="font: 20px/3 sans-serif"><ruby>a b<rt>${wide}</rt></ruby></p>` +
        '<p id=j style="width:300px;font: 20px/3 sans-serif;text-align-last:justify"><ruby>漢<rt>i</rt></ruby><ruby>字<rt>i</rt></ruby></p>',
    );
    const el = view(node);
    const caret = (line: LineBox, at: number): number => {
      const [text] = line.texts;
      return text.drawX + text.layout.caretPosition(at).x;
    };
    for (const id of ['p', 'q']) {
      const [{ base }] = columnsIn(boxIn(el, id)).map(parts);
      const line = base.lines![0] as LineBox;
      const last = textIn(base).length - 1;
      const before = caret(line, 0) - base.x;
      const after = base.x + 200 - caret(line, last + 1);
      assert.ok(before > 30, `${id}: ${before}`);
      assert.ok(Math.abs(before - after) < 0.6, `${id}: ${before} ${after}`);
      // and a whole one between the two, the first letter's width in it
      const between = caret(line, last) - caret(line, 0) - 2 * before;
      assert.ok(between > 8 && between < 21, `${id}: ${between}`);
    }
    const [first, second] = columnsIn(boxIn(el, 'j'));
    const block = boxIn(el, 'j');
    assert.ok(Math.abs(first.x - block.x) < 0.1);
    assert.ok(
      Math.abs(second.x + second.width - block.x - block.width) < 0.1,
      `${second.x + second.width}`,
    );
  },
);

metric('an annotation outside a ruby is in a ruby of its own', async () => {
  const { node } = await render(
    '<p id=p style="font: 20px/1 sans-serif">a<rt>b</rt></p>',
  );
  const columns = columnsIn(boxIn(view(node), 'p')).map(parts);
  assert.equal(columns.length, 1);
  assert.equal(textIn(columns[0].base), '');
  assert.equal(textIn(columns[0].annotations[0]), 'b');
});

metric('display reads back what was set', async () => {
  const { node } = await render(
    '<ruby id=r>a<rt id=t>b</rt></ruby><span id=s style="display: block ruby">c</span>',
  );
  const el = view(node);
  const read = (id: string): string =>
    el.computedStyle(findById(el.document, id)!)!.display;
  assert.equal(read('r'), 'ruby');
  assert.equal(read('t'), 'ruby-text');
  assert.equal(read('s'), 'block ruby');
});

/** The marks on a paragraph's lines, from their text's draw origin. */
function marksOf(box: LaidBox) {
  return (box.lines ?? []).flatMap((line) =>
    line.texts.flatMap((text) =>
      (EMPHASIS_MARKS.get(text) ?? []).map((mark) => ({
        x: text.drawX + mark.x,
        y: text.drawY + mark.y,
        baseline:
          text.drawY +
          mark.y +
          mark.layout.lines[0].y +
          mark.layout.lines[0].baseline,
      })),
    ),
  );
}

metric(
  'a ruby takes no text-indent, so its annotation is set from its start',
  async () => {
    // as Blink's and WebKit's sheets set it (WPT's rt-text-indent-001)
    const { node } = await render(
      '<div style="font: 20px/1 monospace;width:100px;text-indent:50px">' +
        '<ruby><rb>X</rb><rt id=t><span style="display:inline-block">Y</span></rt></ruby>Z</div>',
    );
    const el = view(node);
    assert.equal(
      el.computedStyle(findById(el.document, 't')!)!['text-indent'],
      '0px',
    );
  },
);

metric('a mark is over each character but spaces and punctuation', async () => {
  const { node } = await render(
    '<p id=p style="font: 20px/1 sans-serif; text-emphasis: dot">ab, c</p>' +
      // nor over a character Unicode has not assigned, which says nothing of
      // what it is (CSS Text Decoration 3, 3.1; WPT's
      // text-emphasis-style-property-010Cn)
      '<p id=q style="font: 20px/1 sans-serif; text-emphasis: dot">a\ufdd0b</p>',
  );
  const el = view(node);
  assert.equal(marksOf(boxIn(el, 'p')).length, 3);
  assert.equal(marksOf(boxIn(el, 'q')).length, 2);
});

metric('a mark is where a ruby annotation of it would be', async () => {
  const { node } = await render(
    '<div id=a style="font: 20px/5 sans-serif"><ruby>試<rt>&#x25CF;</rt>験<rt>&#x25CF;</rt></ruby></div>' +
      '<div id=b style="font: 20px/5 sans-serif; text-emphasis: circle">試験</div>',
  );
  const el = view(node);
  const a = boxIn(el, 'a');
  const b = boxIn(el, 'b');
  // the annotation's baseline, from the line's top
  const annotation = columnsIn(a).map((c) => {
    const line = parts(c).annotations[0].lines![0] as LineBox;
    const text = line.texts[0];
    const laid = text.layout.lines[text.layoutLine];
    return text.drawY + laid.y + laid.baseline - (a.lines![0] as LineBox).y;
  });
  const marks = marksOf(b).map((m) => m.baseline - (b.lines![0] as LineBox).y);
  assert.equal(marks.length, 2);
  for (let i = 0; i < 2; i++) {
    assert.ok(
      Math.abs(marks[i] - annotation[i]) < 0.01,
      `${marks[i]} ${annotation[i]}`,
    );
  }
});

metric(
  'a tight line is set where a ruby annotation of its marks would set it',
  async () => {
    // by the em box of the text's own font, whichever face has ● (WPT's
    // text-emphasis-position-*, Ahem text against ruby references)
    const { node } = await render(
      '<div id=a style="overflow:hidden;font: 20px/1 sans-serif"><ruby>試<rt>&#x25CF;</rt>験<rt>&#x25CF;</rt></ruby></div>' +
        '<div id=b style="overflow:hidden;font: 20px/1 sans-serif; text-emphasis: circle">試験</div>',
    );
    const el = view(node);
    const a = boxIn(el, 'a');
    const b = boxIn(el, 'b');
    assert.ok(a.height > 26, `${a.height}`);
    assert.ok(
      Math.abs(a.height - b.height) < 0.01,
      `ruby ${a.height}, marks ${b.height}`,
    );
  },
);

metric(
  'marks on a ruby are outside its annotation, where a ruby around it would put them',
  async () => {
    // WPT's text-emphasis-ruby-001 and -002 against nested rubies
    for (const side of ['over', 'under']) {
      const font = `overflow:hidden;font:20px/1 sans-serif;ruby-position:${side}`;
      const { node } = await render(
        `<div id=a style="${font}"><ruby><ruby>試<rt>x</rt></ruby>` +
          '<rt>&#x25CF;</rt></ruby></div>' +
          `<div id=b style="${font};text-emphasis:circle;` +
          `text-emphasis-position:${side}"><ruby>試<rt>x</rt></ruby></div>` +
          // and on the other side it is where it is with no annotation
          `<div id=c style="${font};text-emphasis:circle;` +
          `text-emphasis-position:${side === 'over' ? 'under' : 'over'}">` +
          '<ruby>試<rt>x</rt></ruby></div>',
      );
      const el = view(node);
      const top = (box: LaidBox) => box.y;
      const [a, b, c] = ['a', 'b', 'c'].map((id) => boxIn(el, id));
      const near = (one: number, other: number, what: string) =>
        assert.ok(
          Math.abs(one - other) < 0.01,
          `${side}, ${what}: ${one}, not ${other}`,
        );
      const [outer, inner] = columnsIn(a);
      const [column] = columnsIn(b);
      const at = (box: LaidBox, of: LaidBox) => baselineOf(box) - top(of);
      near(
        at(parts(column).annotations[0], b),
        at(parts(inner).annotations[0], a),
        'the annotation',
      );
      const [mark, ...more] = marksOf(parts(column).base);
      assert.equal(more.length, 0);
      near(
        mark.baseline - top(b),
        at(parts(outer).annotations[0], a),
        'the mark',
      );
      near(b.height, a.height, 'the line');
      const base = parts(columnsIn(c)[0]).base;
      const [alone] = marksOf(base);
      const away = alone.baseline - baselineOf(base);
      assert.ok(side === 'over' ? away > 0 : away < -10, `${side}: ${away}`);
      assert.ok(Math.abs(away) < 30, `against its text: ${away}`);
    }
  },
);

metric(
  'a mark on a vertical line stands upright in the middle of its character, as an annotation of it does',
  async () => {
    // WPT's text-emphasis-position-property-003 and -004,
    // text-emphasis-line-height-003 and text-emphasis-style-property-005
    const drawn = async (body: string) => {
      const { result } = await render(
        `<style>body{margin:10px}rt{text-orientation:upright}</style>${body}`,
        120,
      );
      const area = { x: 0, y: 0, width: 120, height: 120 };
      const data = await pixelsIn(result.ctx, area);
      await result.unmount();
      return data;
    };
    const cases = [
      ['vertical-rl', 'right over', 'over', '\u25cf', 'circle'],
      ['vertical-rl', 'left over', 'under', '\u25cf', 'circle'],
      ['vertical-lr', 'right over', 'over', '\u25cf', 'circle'],
      ['vertical-rl', 'right over', 'over', 'V', "'V'"],
    ];
    for (const [mode, position, side, mark, style] of cases) {
      const own = `font:20px/3 sans-serif;writing-mode:${mode}`;
      const marked = await drawn(
        `<div style="${own};text-emphasis:${style};` +
          `text-emphasis-position:${position}">試験</div>`,
      );
      // a line of `vertical-lr` is where one of `vertical-rl` is, alone in
      // its block, and WPT's references are in that
      const ruby = await drawn(
        `<div style="${own.replace('vertical-lr', 'vertical-rl')};` +
          `ruby-position:${side}">` +
          `<ruby>試<rt>${mark}</rt>験<rt>${mark}</rt></ruby></div>`,
      );
      const plain = await drawn(`<div style="${own}">試験</div>`);
      const differ = (a: ArrayLike<number>, b: ArrayLike<number>) => {
        let n = 0;
        for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) n += 1;
        return n;
      };
      const what = `${mode}, ${position}, ${style}`;
      assert.ok(differ(marked, plain) > 60, `${what}: marks are drawn`);
      assert.equal(differ(marked, ruby), 0, what);
    }
  },
);

metric(
  'marks under the text go past its line, and are ink of its block',
  async () => {
    const { node } = await render(
      '<p id=a style="height:20px;font: 20px/1 sans-serif; text-emphasis: dot; text-emphasis-position: under">ab</p>' +
        '<p id=b style="font: 20px/1 sans-serif">ab</p>',
    );
    const el = view(node);
    const box = boxIn(el, 'a');
    const marked = box.lines![0] as LineBox;
    const plain = boxIn(el, 'b').lines![0] as LineBox;
    assert.equal(marked.height, plain.height);
    assert.equal(marked.baseline, plain.baseline);
    const [mark] = marksOf(box);
    assert.ok(mark.y > marked.y + marked.baseline);
    // which a repaint of the strip under the block has to reach it for
    assert.ok(
      box.boundsY + box.boundsHeight >= mark.baseline,
      `${box.boundsY + box.boundsHeight} ${mark.baseline}`,
    );
  },
);

metric('auto marks Chinese under its text, and Japanese over it', async () => {
  const { node } = await render(
    '<p id=zh lang=zh style="font: 20px/5 sans-serif; text-emphasis: dot; text-emphasis-position: auto">你好</p>' +
      '<p id=ja lang=ja style="font: 20px/5 sans-serif; text-emphasis: dot; text-emphasis-position: auto">今日</p>',
  );
  const el = view(node);
  const below = (id: string): boolean => {
    const line = boxIn(el, id).lines![0] as LineBox;
    return marksOf(boxIn(el, id))[0].y > line.y + line.baseline;
  };
  assert.equal(below('zh'), true);
  assert.equal(below('ja'), false);
});

test('a ruby with nothing in it makes no line, and what is positioned in it stands at the line it would have been on', async () => {
  // a column is the atomic stand-in for the inline boxes of CSS Ruby, so
  // one that came to nothing holds no line, as an empty inline box does
  // not (WPT's contain-paint-005 and -006); one with text in it does
  const { node } = await render(
    '<style>body{margin:0;font:20px/1 sans-serif}' +
      'rb::after{content:"x";position:absolute}</style>' +
      '<div id="empty"><ruby><rb></rb></ruby></div>' +
      '<div id="full"><ruby><rb>x</rb></ruby></div>',
  );
  const el = view(node);
  assert.equal(boxIn(el, 'empty').height, 0);
  assert.equal(boxIn(el, 'full').height, 20);
  // and its column, which the `::after` is placed from, at the div's top
  const column = columnsIn(boxIn(el, 'empty'))[0];
  assert.equal(column.y, boxIn(el, 'empty').y);
});

test('text-emphasis sets its style and its colour, in either order', async () => {
  const { node } = await render(
    '<p id=a style="text-emphasis: red open triangle">x</p><p id=b style="text-emphasis: none">y</p>',
  );
  const el = view(node);
  const read = (id: string, prop: string): string =>
    el.computedStyle(findById(el.document, id)!)![prop];
  assert.equal(read('a', 'text-emphasis-style'), 'open triangle');
  assert.equal(read('b', 'text-emphasis-style'), 'none');
});

metric(
  'ruby-overhang: spaces hangs a wide annotation over the spaces beside its ruby',
  async () => {
    const { node } = await render(
      '<style>body{margin:0;font:20px serif}rt{font-size:10px}' +
        '.s{ruby-overhang:spaces;ruby-align:center}</style>' +
        // the annotation is wider than the base, so its column overlaps a
        // space at either side by as much as the annotation passes the base
        // there, no more than the space is wide (CSS Ruby 1, 4.2)
        '<div id="a">x <ruby class="s">x<rt>xxxxxxxxxx</ruby> x</div>' +
        '<div id="b">x <ruby>x<rt>xxxxxxxxxx</ruby> x</div>' +
        // nor beside anything but a space
        '<div id="c">xx<ruby class="s">x<rt>xxxxxxxxxx</ruby>xx</div>',
      300,
    );
    const el = view(node);
    const [a] = columnsIn(boxIn(el, 'a'));
    const [b] = columnsIn(boxIn(el, 'b'));
    const [c] = columnsIn(boxIn(el, 'c'));
    assert.ok(a.marginLeft < 0 && a.marginRight < 0, 'hangs over both');
    assert.strictEqual(a.marginLeft, a.marginRight, 'centred');
    // `auto` hangs over them too, half the annotation's size at most
    assert.ok(
      b.marginLeft < 0 && -b.marginLeft <= 5 + 1e-6,
      `auto: ${b.marginLeft}`,
    );
    assert.deepStrictEqual([c.marginLeft, c.marginRight], [0, 0], 'no space');
    // as wide as a space at most, where the annotation passes the base by
    // more: a space at 20px is a few pixels
    assert.ok(-a.marginLeft < 10, `${-a.marginLeft} is a space's width`);
  },
);

metric(
  "ideographic spaces at the end of a ruby's base take their room, as they do in the line around the ruby",
  async () => {
    // WPT's ruby-overhang-spaces-001 reference: a base of `　　あ　　` is
    // centred under its annotation with the two trailing spaces in it,
    // since in a browser they are in the middle of the line, not at its
    // end; hung as at a line's end, they were left out of its width, and
    // the base stood half of them right of the middle
    const { node } = await render(
      '<style>body{margin:0;font:20px serif}rt{font-size:10px}' +
        'ruby{ruby-align:center}</style>' +
        '<div id="a"><ruby>\u3000x<rt>xxxxxxxxxxxxxxxxxxxx</ruby></div>' +
        '<div id="b"><ruby>\u3000x\u3000<rt>xxxxxxxxxxxxxxxxxxxx</ruby></div>',
      300,
    );
    const el = view(node);
    const text = el.textContent();
    // where the caret before each base's x is
    const xAt = (n: number): number => el.textCaretRect(n)!.x;
    const first = text.indexOf('\u3000x') + 1;
    const second = text.indexOf('\u3000x\u3000') + 1;
    assert.ok(first > 0 && second > first, text);
    const apart = xAt(first) - xAt(second);
    assert.ok(
      apart > 1,
      `the trailing space is centred with the rest: ${apart}`,
    );
  },
);

metric(
  'a mark is centred on its character, not on its letter spacing',
  async () => {
    // the room `letter-spacing` adds after a character is no part of it
    // (WPT's letter-spacing-211): marks over spaced text stand where they
    // stand over the same text set apart with spaces
    const { node } = await render(
      '<p id=a style="font: 20px/1 monospace; text-emphasis: dot;' +
        ' letter-spacing: 20px; margin: 0">abc</p>' +
        '<p id=b style="font: 20px/1 monospace; text-emphasis: dot;' +
        ' white-space: pre; margin: 0; letter-spacing: 0">a\u2003b\u2003c</p>',
    );
    const el = view(node);
    const spaced = marksOf(boxIn(el, 'a')).map((m) => m.x);
    const plain = marksOf(boxIn(el, 'b')).map((m) => m.x);
    // the first marks at the same place: the first character starts both
    assert.equal(spaced.length, 3);
    assert.ok(Math.abs(spaced[0] - plain[0]) < 0.5, `${spaced} ${plain}`);
  },
);

metric(
  'ruby-overhang: auto hangs an annotation over the text beside its column, half its size at most',
  async () => {
    // as Blink hangs it (WPT's ruby-overhang-none): over text no larger
    // than the base, a letter or a space, and not with `none`, nor from a
    // base that holds nothing
    const width = async (style: string, ruby: string) => {
      const { node } = await render(
        `<p id=p style="font: 16px/5 monospace;${style}">X${ruby}X</p>`,
      );
      const [column] = columnsIn(boxIn(view(node), 'p'));
      const room = column.width + column.marginLeft + column.marginRight;
      cleanup();
      return room;
    };
    const base = await width('', '<ruby>X<rt>XXXX</rt></ruby>');
    const none = await width(
      'ruby-overhang:none',
      '<ruby>X<rt>XXXX</rt></ruby>',
    );
    // the annotation's font is half the base's: 4px over each side
    assert.ok(Math.abs(none - base - 8) < 0.5, `${none} and ${base}`);
    const empty = await width('', '<ruby><rt>XXXX</rt></ruby>');
    const emptyNone = await width(
      'ruby-overhang:none',
      '<ruby><rt>XXXX</rt></ruby>',
    );
    assert.ok(Math.abs(empty - emptyNone) < 0.5, `${empty} and ${emptyNone}`);
  },
);

metric(
  'two annotations hang over no more of the text between their columns than it is wide, whichever ruby-overhang',
  async () => {
    // WPT's ruby-overhang-no-overlap and ruby-overhang-spaces-no-overlap
    // (crbug.com/329776386): a column's annotation hangs over the text after
    // it, and the next column's over the same text from its other side,
    // each half the annotation's size where that text is one narrow letter
    for (const [style, between] of [
      ['', 'x'],
      ['ruby-overhang:spaces;', ' '],
    ]) {
      const { node } = await render(
        `<p id=p style="margin:0;font: 10px/5 monospace;${style}">` +
          `<ruby style="font-size:40px">X<rt>XXXXXX</rt></ruby>${between}` +
          `<ruby style="font-size:40px">X<rt>XXXXXX</rt></ruby></p>`,
        400,
      );
      const [a, b] = columnsIn(boxIn(view(node), 'p'));
      // the columns' annotations, as wide as the columns, meet at most
      assert.ok(
        a.x + a.width <= b.x + 0.5,
        `${style || 'auto'}: ${a.x + a.width} and ${b.x}`,
      );
      // and do hang over it
      assert.ok(a.marginRight < 0, `${style || 'auto'}: ${a.marginRight}`);
      cleanup();
    }
  },
);

metric(
  'a block a ruby holds is an inline-block, and so is one in an inline box in it',
  async () => {
    // CSS Ruby 1, 2.1, and CSS Display 3, 2.7: what a ruby holds is
    // inlinified, its outer display inline and a flow inner display
    // `flow-root`, through the inline boxes in it (WPT's
    // ruby-inlinize-blocks-001 and ruby-inlinize-recursive-simple)
    const { node } = await render(
      '<div style="font: 20px/1 sans-serif">' +
        '<ruby>a<div id=d style="width:30px;height:30px">b</div>c</ruby>' +
        '<ruby><b><span id=s style="display:block">x</span></b>' +
        '<rt><div id=t>y</div></rt></ruby>' +
        '<ruby><div id=f style="float:left">z</div></ruby></div>',
    );
    const el = view(node);
    const display = (id: string) =>
      el.computedStyle(findById(el.document, id)!)!.display;
    assert.equal(display('d'), 'inline-block');
    assert.equal(display('s'), 'inline-block');
    assert.equal(display('t'), 'inline-block');
    // a float is out of the flow, and stays a block
    assert.equal(display('f'), 'block');
    // laid out at its own size, on the line beside the base's text
    const d = boxIn(el, 'd');
    assert.equal(d.width, 30);
  },
);

metric(
  'a block ruby inside a ruby is a ruby, on the line with what is around it',
  async () => {
    // inlinified (CSS Ruby 1, 2.1), a `block ruby`'s outer display is inline
    // and its inner display is still ruby, as Blink and Gecko compute it.
    // Left a block, it broke the inline boxes it is in, and the space after
    // the ruby around it went (WPT's block-ruby-002)
    const page = (display: string) =>
      '<div style="font: 20px/1 sans-serif">' +
      `<ruby>a<rt><span id=t style="display:${display}">b</span></rt></ruby> ` +
      `<ruby>c<span id=c style="display:${display}">d</span></ruby> ` +
      '<ruby id=e>e</ruby> <span id=f style="display:inline-block">f</span></div>';
    const of = async (display: string) => {
      const { node } = await render(page(display));
      const el = view(node);
      const read = (id: string) =>
        el.computedStyle(findById(el.document, id)!)!.display;
      const at = { t: read('t'), c: read('c'), x: boxIn(el, 'f').x };
      cleanup();
      return at;
    };
    const ruby = await of('ruby');
    assert.deepEqual(ruby, { t: 'ruby', c: 'ruby', x: ruby.x });
    assert.deepEqual(await of('block ruby'), ruby);
  },
);

metric(
  'a base with nothing in its flow is a line of its strut, the annotation over it',
  async () => {
    // as a base of a no-break space is: Blink and Gecko make an empty base
    // an inline box of nothing, which still takes its line (WPT's
    // empty-ruby-base-container, ruby-base-container-float and -abs)
    const page = (base: string) =>
      '<p id=p style="font: 20px/3 sans-serif">a<ruby>' +
      base +
      '<rt>b</rt></ruby>c</p>';
    const of = async (base: string) => {
      const { node } = await render(page(base));
      const [column] = columnsIn(boxIn(view(node), 'p')).map(parts);
      const at = {
        base: column.base.height,
        over: column.base.y - column.annotations[0].y,
      };
      cleanup();
      return at;
    };
    const spaced = await of('<rb>&nbsp;</rb>');
    for (const base of ['', '<span style="float:right">x</span>']) {
      const empty = await of(base);
      assert.ok(
        Math.abs(empty.base - spaced.base) < 0.5,
        `${base}: ${empty.base}`,
      );
      assert.ok(
        Math.abs(empty.over - spaced.over) < 0.5,
        `${base}: ${empty.over}`,
      );
    }
  },
);

metric(
  'an annotation is placed by its container’s ruby-position, an <rt>’s own counting for nothing',
  async () => {
    // ruby-position applies to annotation containers (CSS Ruby 1, 3.1): an
    // `<rtc>`, or the anonymous one a bare `<rt>` is in, which inherits the
    // ruby's (WPT's ruby-position)
    const { node } = await render(
      '<p id=o style="font: 20px/3 sans-serif">' +
        '<ruby style="ruby-position:over">a<rt style="ruby-position:under">' +
        'b</rt></ruby></p>' +
        '<p id=u style="font: 20px/3 sans-serif">' +
        '<ruby style="ruby-position:over">a<rtc style="ruby-position:under">' +
        '<rt style="ruby-position:over">b</rt></rtc></ruby></p>',
    );
    // from the base's top: over the base's text where the ruby says over,
    // under it where the `<rtc>` says under, whatever the `<rt>` says
    const from = (id: string) => {
      const [column] = columnsIn(boxIn(view(node), id)).map(parts);
      return column.annotations[0].y - column.base.y;
    };
    const over = from('o');
    const under = from('u');
    assert.ok(over < under, `over at ${over}, under at ${under}`);
  },
);

metric(
  'an annotation’s padding, border and margin down the column take room there',
  async () => {
    // an interlinear annotation is a box in the column's block axis (CSS
    // Ruby 1, 3.3), and its `<rt>`'s edges there move it off the base
    // (WPT's interlinear-block-margin-box)
    const gap = async (rt: string) => {
      const { node } = await render(
        `<p id=p style="font: 20px/3 sans-serif"><ruby>a<rt style="${rt}">` +
          'b</rt></ruby></p>',
      );
      const [column] = columnsIn(boxIn(view(node), 'p')).map(parts);
      return column.base.y - column.annotations[0].y;
    };
    const plain = await gap('');
    for (const [rt, by] of [
      ['padding-bottom: 5px', 5],
      ['border-bottom: 7px solid transparent', 7],
      ['margin-bottom: 11px', 11],
    ] as const) {
      const moved = await gap(rt);
      assert.ok(Math.abs(moved - plain - by) < 0.01, `${rt}: ${moved - plain}`);
    }
  },
);

test('an annotation is centred over the spaces that are its base’s, but for one at a line’s end', async () => {
  const { node } = await render(
    '<style>body{margin:0;font:20px/2 monospace} rt{font-size:10px}</style>' +
      '<p id="end"><ruby>go <rt>x</rt></ruby><i>|</i></p>' +
      '<p id="last"><ruby>go <rt>x</rt></ruby></p>' +
      '<p id="plain"><ruby>go<rt>x</rt></ruby><i>|</i></p>' +
      '<p id="both"><ruby><rb>a</rb><rt>x</rt> <b>go</b> <rb>c</rb></ruby></p>' +
      '<p id="rtl" dir="rtl"><ruby>go <rt>x</rt></ruby><i>|</i></p>',
  );
  const el = view(node);
  /** How far an annotation's middle is from its base's letters'. */
  const off = (id: string, n = 0): number => {
    const column = columnsIn(boxIn(el, id))[n];
    const [base, annotation] = column.children;
    return annotation.x + annotation.width / 2 - (base.x + base.width / 2);
  };
  const plain = off('plain');
  assert.equal(plain, 0);
  const space = off('end') * 2;
  assert.ok(space > 8 && space < 14, `a space: ${space}`);
  assert.equal(off('last'), 0, 'which hangs at the end of a line');
  assert.equal(off('rtl') * 2, -space);
  // laid out again, it is moved once
  const again = await render(
    '<style>body{margin:0;font:20px/2 monospace} rt{font-size:10px}</style>' +
      '<div style="display:flex"><p id="end"><ruby>go <rt>x</rt></ruby><i>|</i></p></div>',
  );
  const twice = columnsIn(boxIn(view(again.node), 'end'))[0].children;
  assert.equal(
    twice[1].x + twice[1].width / 2 - (twice[0].x + twice[0].width / 2),
    space / 2,
  );
});

test('ruby-overhang: none is spaces, and Chinese annotations are centred', async () => {
  const { node } = await render(
    '<p id=a style="ruby-overhang:none">x</p>' +
      '<div style="font-size:20px"><ruby lang=zh-CN><rb>b<rt id=cn>t</ruby>' +
      '<ruby lang=zh-TW><rb>b<rt id=tw>t</ruby><ruby lang=ja><rb>b<rt id=ja>t</ruby></div>',
  );
  const el = view(node);
  const style = (id: string) => el.computedStyle(findById(el.document, id)!)!;
  assert.equal(style('a')['ruby-overhang'], 'spaces');
  assert.equal(style('cn')['ruby-align'], 'center');
  assert.equal(style('ja')['ruby-align'], 'space-around');
  assert.equal(style('cn')['font-size'], '10px');
  assert.equal(style('tw')['font-size'], '6px');
});

test('what is positioned in an empty base on a line stands where an empty span has it', async () => {
  // WPT's abs-in-ruby-base and abs-in-ruby-base-container
  const { node } = await render(
    '<style>body{margin:0;font:20px/3 sans-serif} i{position:absolute;top:-1em;left:0}' +
      '.r{position:relative}</style>' +
      '<div id="a">X<ruby><rb class="r"><i id="ai">X</i></rb></ruby></div>' +
      '<div id="b">X<span class="r"><i id="bi">X</i></span></div>',
  );
  const el = view(node);
  const down = (id: string) => boxIn(el, `${id}i`).y - boxIn(el, id).y;
  assert.ok(Math.abs(down('a') - down('b')) < 0.01, `${down('a')}`);
});

test('an ogham space mark at the end of a base is drawn, since a base ends no line', async () => {
  // WPT's ruby-overhang-spaces-015
  const { node } = await render(
    '<div style="font:20px sans-serif"><ruby id="a">a\u1680<rt>x</ruby>b' +
      '<ruby id="b">a<rt>x</ruby>b</div>',
  );
  const el = view(node);
  const wide = (id: string) => columnsIn(boxIn(el, id))[0].children[0].width;
  assert.ok(wide('a') > wide('b'), `${wide('a')} ${wide('b')}`);
});
