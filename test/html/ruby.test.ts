// <Html> — ruby (CSS Ruby 1) and the emphasis marks set as ruby is
// (CSS Text Decoration 3, 3).
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { cleanup } from 'react-x11/test';
import { EMPHASIS_MARKS } from '../../src/html/layout/inline.js';
import { RUBY_COLUMNS } from '../../src/html/layout/boxes.js';
import type { Box, LineBox } from '../../src/html/layout/boxes.js';
import { boxOf, findById, metric, render, view } from './harness.js';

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
    // directly over the base, and no wider than the column
    assert.ok(annotations[0].y + annotations[0].height <= base.y + 1e-6);
    assert.equal(annotations[0].width, base.width);
  }
  // the second column is after the first on the line
  assert.ok(columns[1].x >= columns[0].x + columns[0].width - 1e-6);
});

metric(
  'a line grows only where its leading has no room for the annotation',
  async () => {
    const tight = await render(
      '<p id=a style="font: 20px/1 sans-serif">a<ruby>b<rt>c</rt></ruby></p>' +
        '<p id=b style="font: 20px/1 sans-serif">ab</p>',
    );
    const el = view(tight.node);
    const grown = boxIn(el, 'a').lines![0] as LineBox;
    const plain = boxIn(el, 'b').lines![0] as LineBox;
    assert.ok(grown.height > plain.height + 5, 'a tight line makes room');
    cleanup();
    const loose = await render(
      '<p id=a style="font: 20px/4 sans-serif">a<ruby>b<rt>c</rt></ruby></p>' +
        '<p id=b style="font: 20px/4 sans-serif">ab</p>',
    );
    const el2 = view(loose.node);
    const roomy = boxIn(el2, 'a').lines![0] as LineBox;
    const plain2 = boxIn(el2, 'b').lines![0] as LineBox;
    assert.ok(Math.abs(roomy.height - plain2.height) < 0.5, 'leading has room');
    assert.ok(Math.abs(roomy.baseline - plain2.baseline) < 0.5);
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

metric('one annotation over several bases spans them', async () => {
  const { node } = await render(
    '<p id=p style="font: 20px/1 sans-serif"><ruby><rb>A</rb><rb>B</rb><rt>ab</rt></ruby></p>',
  );
  const columns = columnsIn(boxIn(view(node), 'p')).map(parts);
  assert.equal(columns.length, 1);
  assert.equal(textIn(columns[0].base), 'AB');
});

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
  'a tight line takes the room a ruby annotation of its marks would',
  async () => {
    // the mark's line is as tall as the face that sets ● where the text's own
    // face has none, as an annotation of `line-height: normal` is (WPT's
    // text-emphasis-position-*, Ahem text against ruby references)
    const { node } = await render(
      '<div id=a style="font: 20px/1 sans-serif"><ruby>試<rt>&#x25CF;</rt>験<rt>&#x25CF;</rt></ruby></div>' +
        '<div id=b style="font: 20px/1 sans-serif; text-emphasis: circle">試験</div>',
    );
    const el = view(node);
    const a = boxIn(el, 'a');
    const b = boxIn(el, 'b');
    assert.ok(
      Math.abs(a.height - b.height) < 0.01,
      `ruby ${a.height}, marks ${b.height}`,
    );
  },
);

metric(
  'marks under the text, and a tight line made taller for them',
  async () => {
    const { node } = await render(
      '<p id=a style="font: 20px/1 sans-serif; text-emphasis: dot; text-emphasis-position: under">ab</p>' +
        '<p id=b style="font: 20px/1 sans-serif">ab</p>',
    );
    const el = view(node);
    const marked = boxIn(el, 'a').lines![0] as LineBox;
    const plain = boxIn(el, 'b').lines![0] as LineBox;
    assert.ok(marked.height > plain.height + 5);
    // the baseline stays where it was: the room is below it
    assert.ok(Math.abs(marked.baseline - plain.baseline) < 0.5);
    const [mark] = marksOf(boxIn(el, 'a'));
    assert.ok(mark.y > marked.y + marked.baseline);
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
