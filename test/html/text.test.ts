// <Html> — text: white space, wrapping, alignment, decoration, shadows,
// clamping.
import { afterEach, test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, pixelAt, waitFor } from 'react-x11/test';
import { CLAMPED, COLUMN_ROWS } from '../../src/html/layout/boxes.js';
import {
  EMPHASIS_MARKS,
  lineRuns,
  type FontsLike,
} from '../../src/html/layout/inline.js';
import { prettyBreaks } from '../../src/html/layout/pretty.js';
import type {
  PrettyLine,
  PrettySetting,
} from '../../src/html/layout/pretty.js';
import type { TextRun } from '../../src/richtext/index.js';
import { parseColor } from '../../src/html/css/values.js';
import { metricDeltaOf } from '../../src/html/font-tables.js';
import { textOverflowMarkOf } from '../../src/html/css/style.js';
import {
  boxOf,
  bytesApart,
  extentOf,
  FONTS,
  fillsOf,
  findById,
  lineTextsOf,
  linesOf,
  metric,
  pixelsIn,
  render,
  render2x,
  snapshot,
  textRunsOf,
  view,
} from './harness.js';
import type { PaintOp, PlacedLine } from './harness.js';

afterEach(cleanup);

metric('letter-spacing and word-spacing reach the text', async () => {
  const widthOf = async (style: string): Promise<number> => {
    const probe = await render(
      `<p id="p" style="margin:0;${style}">ab cd</p>`,
      600,
    );
    const [line] = linesOf(view(probe.node), 'p');
    await probe.result.unmount();
    return line.width;
  };
  const plain = await widthOf('');
  const letters = await widthOf('letter-spacing:10px');
  const words = await widthOf('word-spacing:20px');
  // five characters take ten each, the last included, as browsers set it
  assert.ok(Math.abs(letters - plain - 50) < 1, `letters: ${letters - plain}`);
  assert.ok(
    Math.abs(words - plain - 20) < 1,
    `the one space: ${words - plain}`,
  );
});

metric('letter-spacing opens no gap in a word whose letters join', async () => {
  // CSS Text 4, 8.2.1: a gap between two letters that join breaks the stroke
  // they are written with, so a cursive script's take none, whichever spans
  // they are in, and the rest of the text is spaced (WPT's
  // letter-spacing-cursive-001, letter-spacing-ligatures-005)
  const drawn = async (body: string, style: string) => {
    const probe = await render(
      `<style>body{margin:0}p{margin:0;font:24px sans-serif}</style>` +
        `<p id="p" style="${style}">${body}</p>`,
      600,
    );
    const el = view(probe.node);
    const [line] = linesOf(el, 'p');
    const runs = lineRuns(line.texts[0].layout as never, 0)!;
    const spaced = runs.map((run) => [run.text, run.letterSpacing ?? 0]);
    await probe.result.unmount();
    return { width: line.width, spaced };
  };
  const word = '\u0645\u0631\u062d\u0628\u0627\u064b';
  for (const body of [
    word,
    `<span>${word.slice(0, 2)}</span>${word.slice(2)}`,
  ]) {
    const plain = await drawn(body, '');
    const spaced = await drawn(body, 'letter-spacing:10px');
    assert.ok(Math.abs(spaced.width - plain.width) < 1e-6, body);
  }
  const mixed = await drawn(`ab ${word} cd`, 'letter-spacing:10px');
  assert.deepStrictEqual(mixed.spaced, [
    ['ab ', 10],
    [word, 0],
    [' cd', 10],
  ]);
  const plain = await drawn(`ab ${word} cd`, '');
  assert.ok(Math.abs(mixed.width - plain.width - 60) < 0.1, 'six of them');
});

metric('a justified paragraph fills every line but its last', async () => {
  // `justify` was set as `start`. Each line is widened at its spaces to
  // fill the box, but not the paragraph's last, nor one a forced break
  // ends (CSS Text 3, 7.4); the ragged copies say what those are unwidened
  const words = 'the quick brown fox jumps over the lazy dog and back again ';
  const { node } = await render(
    '<style>body{margin:0}p{margin:0;width:200px}.j{text-align:justify}' +
      '</style>' +
      `<p id="p" class="j">${words.repeat(3)}</p>` +
      `<p id="ragged">${words.repeat(3)}</p>` +
      `<p id="br" class="j">a b<br>${words}</p>` +
      `<p id="rtl" class="j" dir="rtl">${words.repeat(2)}</p>` +
      `<p id="rtl-ragged" dir="rtl">${words.repeat(2)}</p>`,
  );
  const el = view(node);
  const extents = (id: string) =>
    linesOf(el, id).map((line) => extentOf(line.texts[0]));
  const width = ([from, to]: [number, number]) => to - from;
  const last = <T>(list: T[]) => list[list.length - 1];
  const lines = extents('p');
  const ragged = extents('ragged');
  assert.ok(lines.length > 2, `${lines.length} lines`);
  assert.strictEqual(lines.length, ragged.length, 'broken where it was');
  for (const [from, to] of lines.slice(0, -1)) {
    assert.ok(from < 0.5 && to > 199.5, `a full line: ${from}..${to}`);
  }
  assert.ok(
    Math.abs(width(last(lines)) - width(last(ragged))) < 0.5,
    'not the last',
  );
  const [[, first]] = extents('br');
  assert.ok(first < 50, `not one a break ends: ${first}`);
  const rtl = extents('rtl');
  const rtlRagged = extents('rtl-ragged');
  assert.strictEqual(rtl.length, rtlRagged.length);
  for (const [from, to] of rtl.slice(0, -1)) {
    assert.ok(from < 0.5 && to > 199.5, `right to left: ${from}..${to}`);
  }
  assert.ok(last(rtl)[1] > 199.5, 'whose last line starts at the right');
  assert.ok(Math.abs(width(last(rtl)) - width(last(rtlRagged))) < 0.5);
});

metric('a justified line fills its room however it was made', async () => {
  // Only a paragraph laid out as one text layout was justified (CSS Text 3,
  // 7.4 justifies every line but the last): a line beside a float, the
  // lines past the float's bottom, a line with an inline-block on it and
  // one between an inline box's padding were all set at their start. The
  // Zen Garden's first design has its text beside a float
  const words = 'the quick brown fox jumps over the lazy dog and back again ';
  const { node } = await render(
    '<style>body{margin:0}p{margin:0;width:200px;text-align:justify}' +
      '.f{float:left;width:60px;height:40px}</style>' +
      `<div><div class="f"></div><p id="float">${words.repeat(3)}</p></div>` +
      `<p id="atomic">${words}<span style="display:inline-block;` +
      `width:20px;height:8px"></span> ${words.repeat(2)}</p>` +
      `<p id="padded">${words}<span style="padding:0 6px;` +
      `border-left:2px solid">quick brown</span> ${words.repeat(2)}</p>`,
    400,
  );
  const el = view(node);
  const extentsOf = (id: string) =>
    linesOf(el, id).map((line) => {
      let from = Infinity;
      let to = -Infinity;
      for (const text of line.texts) {
        const [a, b] = extentOf(text);
        from = Math.min(from, a);
        to = Math.max(to, b);
      }
      for (const placed of line.atomics) {
        from = Math.min(from, placed.x);
        to = Math.max(to, placed.x + placed.box.width);
      }
      return [from, to] as [number, number];
    });
  const beside = extentsOf('float');
  assert.ok(beside.length > 3, `${beside.length} lines`);
  for (const [from, to] of beside.slice(0, -1)) {
    // beside the float from its right edge, past it from the box's
    const left = from < 30 ? 0 : 60;
    assert.ok(
      Math.abs(from - left) < 0.5 && to > 199.5,
      `a full line: ${from}..${to}`,
    );
  }
  assert.ok(
    beside.slice(0, -1).some(([from]) => from > 59.5) &&
      beside.slice(0, -1).some(([from]) => from < 0.5),
    'lines beside the float and past it',
  );
  for (const id of ['atomic', 'padded']) {
    const lines = extentsOf(id);
    assert.ok(lines.length > 2, `${id}: ${lines.length} lines`);
    for (const [from, to] of lines.slice(0, -1)) {
      assert.ok(from < 0.5 && to > 199.5, `${id}, a full line: ${from}..${to}`);
    }
  }
  // and an edge is no space: the text after the padding starts at its end
  const edged = linesOf(el, 'padded').find((line) =>
    line.edges?.some((edge) => edge.side === 'start'),
  )!;
  const edge = edged.edges!.find((e) => e.side === 'start')!;
  const next = textRunsOf(edged).find(([from]) => from >= edge.x);
  assert.ok(
    next && Math.abs(next[0] - (edge.x + edge.width)) < 0.5,
    `the text after the edge at ${next?.[0]}, the edge ending at ${edge.x + edge.width}`,
  );
});

metric(
  'text-justify: inter-character spaces a line out between its characters, a word with no space in it too',
  async () => {
    // CSS Text 3, 7.4: it was read and laid out as inter-word, so a line
    // with no space in it was not justified at all
    const { node } = await render(
      '<style>body{margin:0}p{margin:0;width:200px;text-align:justify;' +
        'text-align-last:justify}</style>' +
        '<p id="c" style="text-justify:inter-character">XX</p>' +
        '<p id="w" style="text-justify:inter-word">XX</p>',
    );
    const el = view(node);
    const [[from, to]] = linesOf(el, 'c').map((line) =>
      extentOf(line.texts[0]),
    );
    assert.ok(from < 0.5 && to > 199.5, `justified: ${from}..${to}`);
    const [[, word]] = linesOf(el, 'w').map((line) => extentOf(line.texts[0]));
    assert.ok(word < 100, `no space to share out: ..${word}`);
  },
);

metric(
  'a line made a piece at a time is aligned by where its glyphs end',
  async () => {
    // A text is as wide as it was fitted, rounded up to a 64th of a pixel,
    // and the engine aligns one by where its glyphs end: aligned by its
    // width here, the same words landed a pixel apart from the engine's
    // (WPT's text-align-last-010)
    const { node } = await render(
      '<style>body{margin:0}p{margin:0;width:400px}</style>' +
        '<p id="right" style="text-align-last:right">FillerText Filler</p>' +
        '<p id="mid" style="text-align-last:center">FillerText Filler</p>',
    );
    const el = view(node);
    const ends = (id: string) => {
      const text = linesOf(el, id)[0].texts.at(-1)!;
      const { lines } = text.layout as unknown as {
        lines: { runs: { x: number; width: number }[] }[];
      };
      const { runs } = lines[text.layoutLine];
      const last = runs.at(-1)!;
      return {
        left: text.drawX + runs[0].x,
        right: 400 - text.drawX - last.x - last.width,
      };
    };
    assert.ok(Math.abs(ends('right').right) < 1e-6, `${ends('right').right}`);
    const { left, right } = ends('mid');
    assert.ok(Math.abs(left - right) < 1e-6, `${left} ${right}`);
  },
);

metric(
  'text-justify: inter-character spaces a line with images on it, a run of them as one letter',
  async () => {
    // a line with an image on it was spaced at its words alone, which it may
    // have none of (WPT's text-justify-inter-character-atomic-inline)
    const image = '<i style="display:inline-block;width:20px;height:9px"></i>';
    const { node } = await render(
      '<style>body{margin:0}p{margin:0;width:200px;text-align-last:justify;' +
        'text-justify:inter-character}</style>' +
        `<p id="p">X${image}${image}XX</p><b id="x">X</b>`,
    );
    const el = view(node);
    const x = el.elementRect(findById(el.document, 'x')!)!.width;
    const [line] = linesOf(el, 'p');
    const [first, last] = line.texts.map((text) => extentOf(text));
    const gap = (200 - 3 * x - 40) / 3;
    const near = (a: number, b: number, what: string) =>
      assert.ok(Math.abs(a - b) < 0.5, `${what}: ${a}, not ${b}`);
    near(first[0], 0, 'the first letter');
    const at = line.atomics.map((one) => one.x);
    near(at[0], x + gap, 'the images');
    near(at[1], x + gap + 20, 'the two of them together');
    near(last[0], at[1] + 20 + gap, 'the letter after them');
    near(last[1], 200, 'the last letter');
  },
);

metric(
  'text-align-last sets the last line, and each a forced break ends, apart',
  async () => {
    // CSS Text 3, 7.2; it was not read, and every line was set as
    // `text-align` has it. `justify-all` justifies the last line too, and
    // `text-justify: none` justifies nothing
    const words = 'the quick brown fox jumps over the lazy dog and back again ';
    const { node } = await render(
      '<style>body{margin:0}p{margin:0;width:200px}</style>' +
        '<p id="one" style="text-align-last:center">short</p>' +
        `<p id="many" style="text-align-last:right">${words.repeat(2)}</p>` +
        `<p id="br" style="text-align-last:right">a b<br>${words}</p>` +
        `<p id="all" style="text-align:justify-all">${words.repeat(2)}</p>` +
        '<p id="j" style="text-align:justify;text-align-last:center">' +
        `${words.repeat(2)}</p>` +
        '<p id="none" style="text-align:justify;text-justify:none">' +
        `${words.repeat(2)}</p>`,
    );
    const el = view(node);
    const extents = (id: string) =>
      linesOf(el, id).map((line) => extentOf(line.texts[0]));
    const last = <T>(list: T[]) => list[list.length - 1];
    const [[from, to]] = extents('one');
    assert.ok(Math.abs(from - (200 - to)) < 1, `centred: ${from}..${to}`);
    const many = extents('many');
    assert.ok(
      many[0][0] < 0.5 && last(many)[1] > 199.5,
      'the last at the right',
    );
    assert.ok(extents('br')[0][1] > 199.5, 'and one a break ends');
    for (const [a, b] of extents('all')) {
      assert.ok(a < 0.5 && b > 199.5, `justified, the last too: ${a}..${b}`);
    }
    const j = extents('j');
    for (const [a, b] of j.slice(0, -1)) {
      assert.ok(a < 0.5 && b > 199.5, `${a}..${b}`);
    }
    const [ja, jb] = last(j);
    assert.ok(Math.abs(ja - (200 - jb)) < 1, `the last centred: ${ja}..${jb}`);
    assert.ok(
      extents('none').some(([, b]) => b < 199),
      'text-justify: none spaces nothing',
    );
  },
);

metric(
  "text-align: match-parent reads the parent's start and end in the parent's direction",
  async () => {
    // CSS Text 3, 7.1: an inherited `start` or `end` is the side it is in
    // the parent's direction, for `text-align` and `text-align-last` alike.
    // `match-parent` was not read, and each child took its own direction's
    // start (WPT text-align-match-parent-01, -05); the root has no parent,
    // and keeps `start` in its own direction (-root-rtl)
    const { node } = await render(
      '<style>body{margin:0}div{width:200px}p{margin:0}</style>' +
        '<div style="text-align:start" dir="rtl">' +
        '<p id="a" dir="ltr" style="text-align:match-parent">a</p></div>' +
        '<div style="text-align:end" dir="ltr">' +
        '<p id="b" dir="rtl" style="text-align:match-parent">b</p></div>' +
        '<div style="text-align-last:start" dir="rtl">' +
        '<p id="c" dir="ltr" style="text-align-last:match-parent">c</p></div>',
    );
    const el = view(node);
    for (const id of ['a', 'b', 'c']) {
      const [, to] = extentOf(linesOf(el, id)[0].texts[0]);
      assert.ok(to > 199.5, `#${id} at the right: ${to}`);
    }
  },
);

metric(
  'a justified line keeps its breaks where a spaced space is wider',
  async () => {
    // an engine measures a space that is a spaced run of its own wider
    // than the same space inside its run — ntk loses the kerning pair it
    // made, CoreText drops the font's pairs for its kerning attribute — so
    // a line justified from a measure of its spaces as they were no longer
    // fit, and broke a word early, short of the edge
    const words = 'The quick brown fox jumps over the lazy dog, and back. ';
    const { result, node } = await render(
      '<style>body{margin:0}p{margin:0;width:200px;text-align:justify}</style>' +
        `<p id="p">${words.repeat(3)}</p>`,
    );
    const el = view(node);
    const fonts = (result.app as unknown as { fonts: FontsLike }).fonts;
    const kerning: FontsLike = {
      layout: (runs, style, options) =>
        fonts.layout(
          runs.map((run) =>
            run.letterSpacing && (run.text === ' ' || run.text === '\u00a0')
              ? { ...run, letterSpacing: run.letterSpacing + 0.4 }
              : run,
          ),
          style,
          options,
        ),
      match: (...args) => fonts.match(...args),
    };
    const { layoutDocument } = await import('../../src/html/layout/block.js');
    const tree = (el as unknown as { _tree: unknown })._tree;
    layoutDocument(tree as never, kerning, 400, 600);
    const lines = linesOf(el, 'p').map((line) => extentOf(line.texts[0]));
    assert.ok(lines.length > 2, `${lines.length} lines`);
    for (const [from, to] of lines.slice(0, -1)) {
      assert.ok(from < 0.5 && to > 199.5, `a full line: ${from}..${to}`);
    }
  },
);

metric('a justified line beside a float is set from its own text', async () => {
  // A line beside a float is laid out from the rest of its paragraph, and
  // justifying it laid all of that out again, widened, to set the one
  // line: on macOS, where letter spacing is shaped, a paragraph beside a
  // float was shaped again for each of its lines at every width of a
  // resize, Zen Garden 016's frames 28 ms of layout where they take 18
  const words = 'the quick brown fox jumps over the lazy dog and back again ';
  const { result, node } = await render(
    '<style>body{margin:0}p{margin:0;width:200px;text-align:justify}' +
      '.f{float:left;width:60px;height:200px}</style>' +
      `<div><div class="f"></div><p id="p">${words.repeat(4)}</p></div>`,
    400,
  );
  const el = view(node);
  const fonts = (result.app as unknown as { fonts: FontsLike }).fonts;
  const widened: number[] = [];
  const counting: FontsLike = {
    layout: (runs, style, options) => {
      if (runs.some((run) => (run.letterSpacing ?? 0) > 0.01)) {
        widened.push(runs.reduce((n, run) => n + run.text.length, 0));
      }
      return fonts.layout(runs, style, options);
    },
    match: (...args) => fonts.match(...args),
  };
  const { layoutDocument } = await import('../../src/html/layout/block.js');
  const tree = (el as unknown as { _tree: unknown })._tree;
  layoutDocument(tree as never, counting, 400, 600);
  const lines = linesOf(el, 'p');
  assert.ok(lines.length > 3, `${lines.length} lines`);
  assert.ok(widened.length >= lines.length - 1, 'every line but the last');
  const longest = Math.max(
    ...lines.map((line) => {
      const { textStart, textEnd } = line as unknown as {
        textStart: number;
        textEnd: number;
      };
      return textEnd - textStart;
    }),
  );
  assert.ok(
    widened.every((length) => length <= longest + 1),
    `widened ${widened.join(', ')}, against lines of ${longest} at most`,
  );
  for (const line of lines.slice(0, -1)) {
    const [from, to] = extentOf(line.texts[0]);
    assert.ok(to > 199.5 && from >= 0, `a full line: ${from}..${to}`);
  }
});

metric(
  'a justified line is spaced between its ideographs too, once between two, and not at the spaces of what is text-justify: none',
  async () => {
    // CSS Text 3, 7.4: Chinese and Japanese have no spaces to share a
    // line's room out at, and stayed short of the edge (WPT's
    // text-align-last-justify-br, text-align-justify-bidi-control), and
    // `text-justify` applies to inline boxes (text-justify-006)
    const plain = async (text: string): Promise<number[]> => {
      const probe = await render(
        `<p id="p" style="margin:0;font:20px sans-serif">${text}</p>`,
        600,
      );
      const xs = carets(view(probe.node), 'p');
      await probe.result.unmount();
      return xs;
    };
    const carets = (el: ReturnType<typeof view>, id: string): number[] => {
      const text = el.textContent();
      const [line] = linesOf(el, id);
      const out: number[] = [];
      for (let at = line.textStart; at < line.textEnd; at += 1) {
        if (/[\p{Cf}\n]/u.test(text[at])) continue;
        out.push(el.textCaretRect(at)!.x - line.x);
      }
      return out;
    };
    const cases: [string, string, number[]][] = [
      // how many shares are ahead of each character, and then in all
      ['\u6771\u4eac\u90fd', '', [0, 1, 2, 2]],
      // the break a line ends at is no letter
      ['\u6771\u4eac<br>x', '', [0, 1, 1]],
      ['a\u6771b', '', [0, 1, 2, 2]],
      ['a \u6771', '', [0, 0, 1, 1]],
      ['\u6771\u2066\u4eac\u90fd\u2069', '', [0, 1, 2, 2]],
      ['\u6771<b>\u4eac</b>\u90fd', '', [0, 1, 2, 2]],
      ['\u6771 \u4eac\u90fd', 'text-justify:inter-word', [0, 0, 1, 1, 1]],
      [
        'a <span style="text-justify:none">b c</span> d',
        '',
        [0, 0, 1, 1, 1, 1, 2, 2],
      ],
    ];
    for (const [text, style, shares] of cases) {
      for (const beside of ['', '<i></i>']) {
        const from = await plain(text);
        const { node, result } = await render(
          '<style>body{margin:0}i{float:left;width:50px;height:50px}</style>' +
            `<p id="p" style="margin:0;font:20px sans-serif;` +
            `text-align-last:justify;width:300px;${style}">${beside}${text}</p>`,
          600,
        );
        const el = view(node);
        const room = beside ? 250 : 300;
        const got = carets(el, 'p');
        const [, right] = extentOf(linesOf(el, 'p')[0].texts.at(-1)!);
        assert.ok(
          Math.abs(right - 300) < 0.6,
          `${text}${beside}: to ${right}, of ${room}`,
        );
        const by = shares.map((n) => n / shares.at(-1)!);
        const last = got.length - 1;
        const free = got[last] - got[0] - (from[last] - from[0]);
        got.forEach((x, i) => {
          const want = from[i] - from[0] + free * by[i];
          assert.ok(
            Math.abs(x - got[0] - want) < 0.6,
            `${text}${beside} at ${i}: ${x - got[0]}, not ${want}`,
          );
        });
        await result.unmount();
      }
    }
  },
);

metric(
  'a paragraph an engine justifies is laid out justified once, from the text as it is',
  async () => {
    // An engine that takes `justify` (`fonts.justifies`: ntk's, react-x11's
    // macOS engine's) sets the lines itself after it breaks them. A
    // justified paragraph was laid out three times at each width, the last
    // with every space a run spaced by its line's share, which CoreText shaped
    // again at every width a resize passed; the engine's is one layout of
    // the text as written, at every width the shaping it kept
    const words = 'the quick brown fox jumps over the lazy dog and back again ';
    const { result, node } = await render(
      '<style>body{margin:0}p{margin:0;width:200px}</style>' +
        `<p id="j" style="text-align:justify">${words.repeat(3)}</p>` +
        `<p id="all" style="text-align:justify-all">${words.repeat(2)}</p>` +
        `<p id="last" style="text-align-last:justify">${words.repeat(2)}</p>` +
        '<div><div style="float:left;width:60px;height:20px"></div>' +
        `<p id="past" style="text-align:justify">${words.repeat(4)}</p></div>`,
      400,
    );
    const el = view(node);
    const fonts = (result.app as unknown as { fonts: FontsLike }).fonts;
    const asked: {
      text: string;
      justify: unknown;
      spaced: boolean;
      lines?: number;
    }[] = [];
    const justifying: FontsLike = {
      justifies: true,
      layout: (runs, style, options) => {
        asked.push({
          text: runs.map((run) => run.text).join(''),
          justify: options.justify,
          spaced: runs.some((run) => (run.letterSpacing ?? 0) > 0),
          lines: options.maxLines,
        });
        return fonts.layout(runs, style, options);
      },
      match: (...args) => fonts.match(...args),
    };
    const { layoutDocument } = await import('../../src/html/layout/block.js');
    const tree = (el as unknown as { _tree: unknown })._tree;
    layoutDocument(tree as never, justifying, 400, 600);
    const of = (text: string) => asked.filter((a) => a.text === text);
    // each paragraph laid out once, justified, and none of it spaced
    const j = of(words.repeat(3).trimEnd());
    assert.deepStrictEqual(
      j.map((a) => [a.justify, a.spaced]),
      [[true, false]],
    );
    // `justify-all` sets the last line too, and `text-align-last` alone only it
    const both = of(words.repeat(2).trimEnd());
    assert.deepStrictEqual(both.map((a) => [a.justify, a.spaced]).sort(), [
      ['all', false],
      ['last', false],
    ]);
    // the lines past a float, laid out at once, the engine's to justify
    assert.ok(
      asked.some(
        (a) =>
          a.justify === true && a.lines === undefined && a.text !== j[0].text,
      ),
      'the lines past the float',
    );
  },
);

metric(
  "an engine that justifies only a paragraph's lines but its last is asked for that alone, as react-x11's Windows engine says it does",
  async () => {
    // DirectWrite justifies every line but a paragraph's last and cannot
    // set a last line: the engine says `'rest'`. A `text-align: justify`
    // paragraph is its to justify, at once; `justify-all` and
    // `text-align-last` are spaced here, as on an engine that justifies
    // nothing. Spaced here, every justified paragraph on Windows cost three
    // layouts a width, 57% of a resize frame on Zen Garden 001
    const words = 'the quick brown fox jumps over the lazy dog and back again ';
    const { result, node } = await render(
      '<style>body{margin:0}p{margin:0;width:200px}</style>' +
        `<p style="text-align:justify">${words.repeat(3)}</p>` +
        `<p style="text-align:justify-all">${words.repeat(2)}</p>` +
        `<p style="text-align-last:justify">${words.repeat(4)}</p>`,
      400,
    );
    const el = view(node);
    const fonts = (result.app as unknown as { fonts: FontsLike }).fonts;
    const asked: { text: string; justify: unknown; spaced: boolean }[] = [];
    const rest: FontsLike = {
      justifies: 'rest',
      layout: (runs, style, options) => {
        asked.push({
          text: runs.map((run) => run.text).join(''),
          justify: options.justify,
          spaced: runs.some((run) => (run.letterSpacing ?? 0) > 0),
        });
        return fonts.layout(runs, style, options);
      },
      match: (...args) => fonts.match(...args),
    };
    const { layoutDocument } = await import('../../src/html/layout/block.js');
    const tree = (el as unknown as { _tree: unknown })._tree;
    layoutDocument(tree as never, rest, 400, 600);
    const of = (text: string) =>
      asked.filter((a) => a.text.replace(/\s+/g, ' ').trim() === text.trim());
    assert.deepStrictEqual(
      of(words.repeat(3)).map((a) => [a.justify, a.spaced]),
      [[true, false]],
      'justified by the engine, once',
    );
    for (const [label, text] of [
      ['justify-all', words.repeat(2)],
      ['text-align-last', words.repeat(4)],
    ]) {
      const laid = of(text);
      assert.ok(
        laid.every((a) => a.justify === undefined),
        `${label}: never handed to the engine to justify`,
      );
      assert.ok(
        asked.some((a) => a.spaced),
        `${label}: spaced here instead`,
      );
    }
  },
);

metric('text that does not wrap is aligned in its box', async () => {
  // the engine aligns lines it is given no width for within the widest of
  // them, which for one line is no alignment at all: a centred `<td
  // nowrap>` or `white-space: nowrap` label was set flush left
  const long = 'a line too long for its box';
  const { node } = await render(
    '<style>body{margin:0}div{width:300px}td{padding:0}</style>' +
      '<div id="c" style="white-space:nowrap;text-align:center">centred</div>' +
      '<div id="r" style="white-space:nowrap;text-align:right">right</div>' +
      '<div id="rtl" dir="rtl" style="white-space:nowrap">start</div>' +
      '<div id="pre" style="white-space:pre;text-align:center">one\n' +
      'a longer line</div>' +
      '<table width="300" style="border-spacing:0"><tr>' +
      '<td id="td" nowrap align="center">cell</td></tr></table>' +
      '<div id="sp" style="white-space:nowrap;text-align:center">' +
      '<span style="padding:0 10px;background:#eee">boxed</span></div>' +
      `<div id="over" dir="rtl" style="white-space:nowrap;width:50px">${long}</div>` +
      '<div id="wide" style="white-space:nowrap;width:50px;text-align:center">' +
      `${long}</div>`,
  );
  const el = view(node);
  const extents = (id: string) =>
    linesOf(el, id).map((line) => extentOf(line.texts[0]));
  const centred = ([from, to]: [number, number], label: string) =>
    assert.ok(Math.abs(from + to - 300) < 0.5, `${label}: ${from}..${to}`);
  centred(extents('c')[0], 'centred');
  assert.ok(Math.abs(extents('r')[0][1] - 300) < 0.5, 'right');
  assert.ok(Math.abs(extents('rtl')[0][1] - 300) < 0.5, 'right-to-left');
  const pre = extents('pre');
  assert.strictEqual(pre.length, 2);
  pre.forEach((extent, i) => centred(extent, `pre line ${i}`));
  centred(extents('td')[0], 'a centred cell');
  // an inline box's edges go with the line they are on
  const [boxed] = linesOf(el, 'sp');
  assert.ok(Math.abs(2 * boxed.x + boxed.width - 300) < 0.5, 'with edges');
  assert.ok(
    Math.abs(boxed.edges![0].x - boxed.x) < 0.5,
    `the start edge at the line's start: ${boxed.edges![0].x}`,
  );
  // a line too long for its box is set at its start, overflowing its end
  const [[overFrom, overTo]] = extents('over');
  assert.ok(Math.abs(overTo - 50) < 0.5 && overFrom < 0, 'left, in rtl');
  assert.ok(Math.abs(extents('wide')[0][0]) < 0.5, 'right, centred');
});

metric(
  'the lines after a larger one are aligned in the box where the text does not wrap',
  async () => {
    // a line of its own height is made on its own, and the rest of the
    // paragraph is one layout, which was aligned within its widest line and
    // stood at the box's left: a price over its unit, the unit at the far
    // side (WPT's css-overflow/line-clamp/reference/line-clamp-with-text-
    // overflow-string-005-ref)
    const page = (space: string) =>
      '<style>body{margin:0}div{font:10px/20px sans-serif;width:300px;' +
      `white-space:${space}}b{font:30px/40px sans-serif}</style>` +
      ['text-align:right', 'text-align:center', 'direction:rtl', '']
        .map(
          (style, i) =>
            `<div id="d${i}" style="${style}"><b>12.50</b><br>per month` +
            '<br>all in</div>',
        )
        .join('');
    const drawn: Awaited<ReturnType<typeof snapshot>>[] = [];
    for (const space of ['nowrap', 'normal']) {
      const { node, result } = await render(page(space));
      const el = view(node);
      const lines = (id: string) =>
        linesOf(el, id).map((line) => extentOf(line.texts[0]));
      for (const [from, to] of lines('d1')) {
        assert.ok(Math.abs(from + to - 300) < 0.5, `centred: ${from}..${to}`);
      }
      for (const id of ['d0', 'd2']) {
        assert.strictEqual(lines(id).length, 3);
        for (const [, to] of lines(id)) {
          assert.ok(Math.abs(to - 300) < 0.5, `${space} ${id} ends at ${to}`);
        }
      }
      for (const [from] of lines('d3')) assert.ok(Math.abs(from) < 0.5);
      drawn.push(await snapshot(result, el));
      result.unmount();
    }
    // and drawn where they are placed: text that fits is drawn alike
    // whether or not it may wrap
    assert.strictEqual(bytesApart(drawn[0], drawn[1]), 0);
  },
);

test('an underline reaches the text of what is inside, in its own colour', async () => {
  // CSS 2.1 16.3.1: a decoration is propagated to an element's in-flow
  // descendants, drawn in the colour of the element that set it, so an
  // underlined link's <strong> is underlined; not to a float, an absolute
  // box or the inside of an inline block; and `none` takes none away
  const { node } = await render(
    '<a href="#" style="color:#0000ff"><strong id="s">x</strong></a>' +
      '<div style="text-decoration:underline;color:#ff0000">' +
      '<p id="p" style="color:#0000ff">y<span id="f" style="float:left">z</span>' +
      '<span id="i" style="display:inline-block">w</span>' +
      '<span id="n" style="text-decoration:none">v</span></p></div>' +
      '<u><s id="both">u</s></u>',
  );
  const el = view(node);
  const style = (id: string) =>
    (
      boxOf(el, id) as unknown as {
        style: { underline: string | null; lineThrough: string | null };
      }
    ).style;
  assert.strictEqual(style('s').underline, '#0000ff', "the link's colour");
  assert.strictEqual(style('p').underline, '#ff0000', "the div's colour");
  assert.strictEqual(style('n').underline, '#ff0000', '`none` removes none');
  assert.strictEqual(style('f').underline, null, 'not a float');
  assert.strictEqual(style('i').underline, null, 'nor an inline block');
  assert.ok(style('both').underline && style('both').lineThrough, 'both');
});

metric(
  'each element that decorates a text draws its own lines through it',
  async () => {
    // CSS Text Decoration 3, 2.1: an underlined word in an underlined
    // paragraph is underlined twice, the paragraph's line going on under it
    // on the paragraph's baseline. A run said one line of each kind, so the
    // word's took the place of the paragraph's (WPT's
    // text-decoration-subelements-003,
    // text-decoration-thickness-linethrough-descendant-004)
    const { node } = await render(
      '<style>body{margin:0}p{margin:0;font:20px sans-serif;' +
        'text-decoration-skip-ink:none}</style>' +
        '<p id="u" style="text-decoration:underline #0000ff">over the ' +
        '<sup id="s" style="text-decoration:underline #008000">raised</sup>' +
        ' word</p>' +
        '<p id="t" style="text-decoration:line-through #ff0000 6px">out ' +
        '<b id="b" style="text-decoration:line-through #00ff00 1px">and</b>' +
        ' out</p>',
    );
    const el = view(node);
    const fills = await fillsOf(el);
    const of = (color: string) => fills.filter((f) => f.style === color);
    const across = (id: string): [number, number] => {
      const texts = linesOf(el, id).flatMap((line) => line.texts);
      const ends = texts.map(extentOf);
      return [
        Math.min(...ends.map((e) => e[0])),
        Math.max(...ends.map((e) => e[1])),
      ];
    };
    const near = (a: number, b: number) => Math.abs(a - b) <= 1;
    // the paragraph's line, one height from end to end
    const blue = of('#0000ff').sort((a, b) => a.x - b.x);
    const [from, to] = across('u');
    assert.ok(blue.length > 0 && near(blue[0].x, from), 'from its start');
    assert.ok(new Set(blue.map((f) => f.y)).size === 1, 'at one height');
    blue.slice(1).forEach((f, i) => {
      assert.ok(near(f.x, blue[i].x + blue[i].w), `unbroken at ${f.x}`);
    });
    const end = blue[blue.length - 1];
    assert.ok(near(end.x + end.w, to), 'to its end');
    // and the raised word's own, higher and under it alone
    const [green] = of('#008000');
    assert.ok(green && green.y < blue[0].y, 'on the raised baseline');
    // a thick line through goes on behind a thin one inside it
    const [first, last] = across('t');
    const red = of('#ff0000');
    assert.strictEqual(
      red.reduce((sum, f) => sum + f.w, 0),
      // each end on the pixel nearest it
      Math.round(last) - Math.round(first),
      'across all of it',
    );
    const thin = fills.findIndex((f) => f.style === '#00ff00');
    const thick = fills.map((f) => f.style).lastIndexOf('#ff0000');
    assert.ok(thin > thick, 'the inner over the outer');
    assert.strictEqual(fills[thin].h, 1);
  },
);

metric(
  'an underline under the text stays there through a word underlined inside it, and off an annotation',
  async () => {
    const line = 'text-decoration:underline';
    const p = (id: string, style: string, word: string) =>
      `<p id="${id}" style="${line} #0000ff;${style}">over ${word} word</p>`;
    const { node } = await render(
      '<style>body{margin:0}p{margin:0;font:20px sans-serif;' +
        'text-decoration-skip-ink:none}</style>' +
        p(
          'u',
          'text-underline-position:under',
          `<b style="${line} #008000;text-underline-position:auto">b</b>`,
        ) +
        `<div style="writing-mode:vertical-rl;height:300px">${p('v', '', `<b style="${line} #800000">b</b>`)}</div>` +
        `<p id="r"><u style="text-decoration-color:#ff00ff">漢<ruby>字<rt><u style="text-decoration-color:#00ffff">note</u></rt></ruby></u></p>`,
    );
    const fills = await fillsOf(view(node));
    const of = (color: string) => fills.filter((f) => f.style === color);
    // the outer lines, each at one height from end to end
    const heights = new Set(of('#0000ff').map((f) => `${f.y}`));
    assert.equal(heights.size, 2, `one for each: ${[...heights]}`);
    // the word's own, on the baseline
    assert.ok(of('#008000')[0].y < of('#0000ff')[0].y);
    // the base has the line around it, and the annotation its own alone
    const note = of('#00ffff');
    assert.equal(note.length, 1);
    for (const f of of('#ff00ff')) assert.ok(f.y > note[0].y + 5, `${f.y}`);
  },
);

metric(
  "a link's underline goes on under the space it ends on, and not where its line ends there",
  async () => {
    // the space white space collapses to is the first, in the element it
    // was written in (CSS Text 3, 4.1.1), and a decoration is drawn under
    // all of an element's text: a link written `text </a>` before another
    // is underlined to the next one. The text engine lays a piece of a line
    // out as a line and strips the space, and the underline stopped at the
    // last letter — the Zen Garden's 066, its resource links a space apart
    // and underlined to their letters. A space a line ends on is removed
    // (4.1.2), and is nobody's to underline
    const { node } = await render(
      '<style>body{margin:0;font-size:16px}p{margin:0;width:300px}' +
        'a{padding-left:10px}#a1{color:#ff0000}#a2{color:#0000ff}' +
        '#a3{color:#00ff00}#a5{color:#ff00ff}</style>' +
        '<p><a id="a1" href="#">one </a><a id="a2" href="#">two</a> ' +
        '<a id="a3" href="#">three </a> ' +
        '<a href="#">awordtoolongtofitwhatisleftofthefirstline</a> ' +
        '<a id="a5" href="#">three</a></p>',
      320,
    );
    const el = view(node);
    await act();
    const fills = await fillsOf(el);
    const rect = (id: string) => el.elementRect(findById(el.document, id)!)!;
    /** Where the underline drawn in a colour ends. */
    const ruled = (color: string): number => {
      const ink = parseColor(color);
      const rules = fills.filter((f) => f.style === ink && f.h <= 2);
      assert.ok(rules.length > 0, `an underline in ${color}`);
      return Math.max(...rules.map((f) => f.x + f.w));
    };
    const two = rect('a2');
    assert.ok(
      Math.abs(ruled('#ff0000') - two.x) < 1.5,
      `under its space, to the next link: ${ruled('#ff0000')} of ${two.x}`,
    );
    const three = rect('a3');
    assert.ok(rect('a5').y > three.y, 'the third link ends the first line');
    assert.ok(
      Math.abs(ruled('#00ff00') - (three.x + three.width)) < 1.5,
      `to its letters where its line ends: ${ruled('#00ff00')} of ${three.x + three.width}`,
    );
    assert.ok(
      Math.abs(three.width - rect('a5').width) < 0.01,
      'which are as wide as the word alone',
    );
  },
);

metric(
  'an inline box’s background goes on under the space it ends on where its line goes on, in a piece an embedding reorders too',
  async () => {
    // a piece of a line that ends on a collapsible space is laid out as a
    // line, and the engine strips the space: it takes room all the same
    // (`LineText.trail`), and the background of the box it is in stopped
    // at the last letter, a space short of what comes after it, where no
    // padding of the box's own end reached over the gap. A line
    // with an embedding is laid out again a level at a time, and the
    // piece that ended on the space lost it (WPT's
    // clone-nowrap-intrinsic-size-bidi)
    const { node } = await render(
      '<style>body{margin:0;font:10px/1 monospace}p{margin:0}' +
        'span{padding:0 4px;background:#ffff00}' +
        'b{display:inline-block;width:10px;height:10px;background:#0000ff}' +
        'i{padding-left:4px;background:#00ff00}</style>' +
        '<p><span style="padding:0">bc </span><b></b></p>' +
        '<p style="white-space:nowrap"><span>&#x202e;a&#x202d;bc </span>' +
        '<i>d</i></p>',
    );
    const el = view(node);
    await act();
    const fills = await fillsOf(el);
    const of = (color: string) =>
      fills.filter((f) => f.style === parseColor(color));
    const [after] = of('#0000ff');
    const [next] = of('#00ff00');
    assert.ok(after && next, 'the box after each span is drawn');
    const reaches = (line: number, x: number): boolean =>
      of('#ffff00').some(
        (f) =>
          Math.abs(f.y - line) < 5 && Math.abs(f.x + f.w - x) < 0.5 && f.w > 0,
      );
    assert.ok(
      reaches(after.y, after.x),
      `under the space, to the inline block: ${JSON.stringify(of('#ffff00'))} to ${after.x}`,
    );
    assert.ok(
      reaches(next.y, next.x),
      `and in the piece the embedding made: ${JSON.stringify(of('#ffff00'))} to ${next.x}`,
    );
  },
);

metric(
  'the space after an inline box, before one vertical-align lays out apart, is under no background of the box',
  async () => {
    // the space is a run of its own, stripped by the engine from the piece
    // it ends, and was taken for the last run there is: the box before it
    // (WPT's CSS2 linebox/vertical-align-negative-leading-001)
    const { node } = await render(
      '<style>body{margin:0;font:10px/1 monospace}p{margin:0}' +
        'span{background:#ffff00}' +
        'i{vertical-align:top;background:#0000ff}</style>' +
        '<p><span id="a">bc</span> <i id="b">bc</i></p>',
    );
    const el = view(node);
    await act();
    const [fill] = (await fillsOf(el)).filter(
      (f) => f.style === parseColor('#ffff00') && f.w > 0,
    );
    const rect = (id: string) => el.elementRect(findById(el.document, id)!)!;
    const a = rect('a');
    assert.ok(rect('b').x > a.x + a.width + 2, 'there is a space');
    assert.ok(
      Math.abs(fill.x + fill.w - (a.x + a.width)) < 0.75,
      `the background ends with the box: ${JSON.stringify([fill, a])}`,
    );
  },
);

metric(
  'an overline is drawn over the text, on the ascent of the element that set it',
  async () => {
    // `overline` drew nothing. It is the decorating box's, on its face's
    // ascent, and grows up from there; text in a smaller font or moved by
    // `vertical-align` inside it is overlined there too, one straight line
    // (CSS 2.1 16.3.1, WPT's text-decoration-va-length-001)
    const { node } = await render(
      '<style>body{margin:0}p{margin:0;font:40px/1 monospace;color:#00ff00;' +
        'text-decoration:overline}span{font-size:16px}</style>' +
        '<p id="p">ab<span>cd</span><span style="vertical-align:-10px">ef' +
        '</span></p>',
    );
    const el = view(node);
    await act();
    const ink = parseColor('#00ff00');
    const rules = (await fillsOf(el)).filter(
      (f) => f.style === ink && f.h <= 4 && f.w > 5,
    );
    assert.ok(rules.length > 0, 'an overline');
    const [line] = linesOf(el, 'p');
    for (const rule of rules) {
      assert.ok(
        rule.y + rule.h <= line.y + line.baseline - 20,
        `over the ascent, not through the letters: ${JSON.stringify(rule)}`,
      );
      assert.strictEqual(rule.y, rules[0].y, 'one straight line');
    }
    const right = Math.max(...rules.map((f) => f.x + f.w));
    assert.ok(right > line.width - 2, `across all of it: ${right}`);
  },
);

test("a variable face's underline offset and size move with its axes as its MVAR table says", () => {
  // OpenType's MVAR: `undo` and `unds` are moved by an item variation store
  // at the text's axis values, which fontkit applies to no `post` table
  // (WPT's css-text-decor/text-decoration-thickness-from-font-variable)
  const bytes = (n: number, write: (v: DataView) => void): Uint8Array => {
    const b = new Uint8Array(n);
    write(new DataView(b.buffer));
    return b;
  };
  const tag = (v: DataView, at: number, t: string): void => {
    for (let i = 0; i < 4; i++) v.setUint8(at + i, t.charCodeAt(i));
  };
  // one axis, UNDS, from 1 to 1000, at 1 by default
  const fvar = bytes(16 + 20, (v) => {
    v.setUint16(4, 16);
    v.setUint16(8, 1);
    v.setUint16(10, 20);
    tag(v, 16, 'UNDS');
    v.setInt32(20, 1 * 65536);
    v.setInt32(24, 1 * 65536);
    v.setInt32(28, 1000 * 65536);
  });
  // `unds` moved by 200 at the axis's top, in one region peaking there
  const store = 20;
  const mvar = bytes(store + 32, (v) => {
    v.setUint16(6, 8);
    v.setUint16(8, 1);
    v.setUint16(10, store);
    tag(v, 12, 'unds');
    v.setUint16(store, 1);
    v.setUint32(store + 2, 12);
    v.setUint16(store + 6, 1);
    v.setUint32(store + 8, 22);
    // region list: one axis, one region from 0 through 1
    v.setUint16(store + 12, 1);
    v.setUint16(store + 14, 1);
    v.setInt16(store + 16, 0);
    v.setInt16(store + 18, 16384);
    v.setInt16(store + 20, 16384);
    // item data: one item, one word delta, region 0, delta 200
    v.setUint16(store + 22, 1);
    v.setUint16(store + 24, 1);
    v.setUint16(store + 26, 1);
    v.setUint16(store + 28, 0);
    v.setInt16(store + 30, 200);
  });
  const tables: Record<string, Uint8Array> = { fvar, MVAR: mvar };
  const face = {
    fk: {
      unitsPerEm: 1000,
      directory: {
        tables: Object.fromEntries(
          Object.entries(tables).map(([k, t]) => [k, { length: t.length }]),
        ),
      },
      _getTableStream: (t: string) =>
        tables[t] ? { buffer: tables[t], pos: 0 } : null,
    },
  };
  assert.strictEqual(metricDeltaOf(face, 'unds', { UNDS: 1000 }), 200);
  assert.ok(
    Math.abs(metricDeltaOf(face, 'unds', { UNDS: 500.5 }) - 100) < 0.01,
  );
  assert.strictEqual(metricDeltaOf(face, 'unds', { UNDS: 1 }), 0);
  assert.strictEqual(metricDeltaOf(face, 'undo', { UNDS: 1000 }), 0);
});

test('text-decoration with a word it does not know is ignored, and draws every line it names', async () => {
  // CSS 2.1 4.2: the whole declaration goes, not the words after it
  const { node } = await render(
    '<p id="a" style="text-decoration: underline line-through diagonal">a</p>' +
      '<p id="b" style="text-decoration: underline line-through">b</p>',
  );
  const el = view(node);
  const styleOf = (id: string) =>
    (
      boxOf(el, id) as unknown as {
        style: { underline: string | null; lineThrough: string | null };
      }
    ).style;
  assert.strictEqual(styleOf('a').underline, null);
  assert.strictEqual(styleOf('a').lineThrough, null);
  assert.ok(styleOf('b').underline && styleOf('b').lineThrough, 'both lines');
});
metric(
  'an underline sits at its offset, as thick as its thickness',
  async () => {
    // `text-underline-offset` and `text-decoration-thickness` were dropped:
    // every underline sat two pixels under the baseline, a pixel thick —
    // shadcn's links set theirs four pixels down
    const { node } = await render(
      '<style>body{margin:0;font:20px sans-serif}p{margin:0}' +
        'a{text-decoration:underline #ff0000}</style>' +
        '<p id="a"><a>plain</a></p>' +
        '<p id="b"><a style="text-underline-offset:6px;' +
        'text-decoration-thickness:3px">offset</a></p>' +
        '<p id="c"><a style="text-decoration:underline #00ff00 4px">short</a>' +
        '</p>',
    );
    const el = view(node);
    const fills = await fillsOf(el);
    const baseline = (id: string) => {
      const [line] = linesOf(el, id) as unknown as {
        y: number;
        baseline: number;
      }[];
      return line.y + line.baseline;
    };
    const rule = (color: string, id: string) => {
      const b = baseline(id);
      return fills.find(
        (f) => f.style === color && f.y > b - 1 && f.y < b + 12,
      );
    };
    const plain = rule('#ff0000', 'a')!;
    assert.deepStrictEqual(
      [Math.round(plain.y - baseline('a')), plain.h],
      [1, 2],
      'the 20px text its own: two thick, one below',
    );
    const offset = rule('#ff0000', 'b')!;
    assert.deepStrictEqual(
      [Math.round(offset.y - baseline('b')), offset.h],
      [6, 3],
    );
    assert.strictEqual(rule('#00ff00', 'c')!.h, 4, 'the shorthand thickness');
  },
);

metric(
  'a percentage offset and thickness read back as percentages, and an inherited offset is of the size of the box it is used in',
  async () => {
    // CSS Text Decoration 4, 2.4 and 2.5: both compute to the percentage
    // of the font size, with lengths made absolute, so a child of another
    // size resolves the offset it inherits against its own size
    const { node } = await render(
      '<style>body{margin:0;font:20px sans-serif}p{margin:0}</style>' +
        '<p id="a" style="text-underline-offset:50%;' +
        'text-decoration-thickness:calc(20% - 2px)">' +
        '<u id="u" style="font-size:40px">big</u></p>' +
        '<p id="b" style="text-underline-offset:calc(2em - 50%)"></p>',
    );
    const el = view(node);
    const read = (id: string, name: string) =>
      el.computedStyle(findById(el.document, id)!)![name];
    assert.equal(read('a', 'text-underline-offset'), '50%');
    assert.equal(read('a', 'text-decoration-thickness'), 'calc(20% - 2px)');
    assert.equal(read('u', 'text-underline-offset'), '50%');
    assert.equal(read('b', 'text-underline-offset'), 'calc(-50% + 40px)');
    const box = boxOf(el, 'u') as unknown as {
      style: { underlineOffset: number | null };
    };
    assert.equal(box.style.underlineOffset, 20, 'half of 40px');
  },
);

metric(
  "an underline is as thick as its box's font size makes it, and as clear of the baseline",
  async () => {
    // `text-decoration-thickness: auto` and `text-underline-offset: auto`
    // are the user agent's to choose (CSS Text Decoration 4, 2.4 and 2.8),
    // and every underline was a pixel thick two pixels down, a caption's
    // and a title's alike: the dots under the `<abbr>` of Zen Garden 217's
    // 140px title were a hairline of them. A tenth of the font size, half
    // of that under the baseline — and the size is the box's that set the
    // line, which draws one line through all that is in it (2.9).
    const { node } = await render(
      '<style>body{margin:0;font:16px sans-serif}p{margin:0}' +
        'u{text-decoration-color:#ff0000}</style>' +
        '<p id="a"><u>sixteen</u></p>' +
        '<p id="b" style="font-size:40px"><u>forty ' +
        '<small style="font-size:10px">ten</small></u></p>' +
        '<p id="c" style="font-size:9px"><u>nine</u></p>' +
        // a block's line is drawn on the anonymous inline box around each
        // block's own text, of that block's font, a span in it among it
        // (WPT's text-decoration-subelements-004)
        '<div style="font-size:40px;text-decoration:underline #ff0000">' +
        '<p id="d" style="font-size:20px"><span>twenty</span> twenty</p></div>',
      600,
    );
    const el = view(node);
    const fills = await fillsOf(el);
    const rules = (id: string) => {
      const [line] = linesOf(el, id);
      const b = line.y + line.baseline;
      return fills
        .filter((f) => f.style === '#ff0000' && f.y > b - 1 && f.y < b + 8)
        .map((f) => [Math.round(f.y - b), f.h]);
    };
    assert.deepStrictEqual(rules('a'), [[1, 1]], '1.6 is a pixel, one below');
    // the small text's is the 40px box's line: as thick, and as far down
    const forty = rules('b');
    assert.ok(forty.length >= 1, 'the underline is drawn');
    for (const rule of forty) assert.deepStrictEqual(rule, [2, 4]);
    assert.deepStrictEqual(rules('c'), [[1, 1]], 'never under a pixel');
    const twenty = rules('d');
    assert.ok(twenty.length >= 1, 'the block underline is drawn');
    for (const rule of twenty) {
      assert.deepStrictEqual(
        rule,
        [1, 2],
        'the paragraph’s, not the 40px box’s',
      );
    }
  },
);

metric(
  'a vertical underline goes on the side text-underline-position names, and an overline on the side it leaves',
  async () => {
    // a vertical line's under side is its left, where its underline was
    // drawn whatever `left` or `right` said, and so was a Japanese line's,
    // which is underlined on the right; an overline goes on the side its
    // underline leaves (CSS Text Decoration 3, 2.4: WPT's
    // text-underline-position-vertical and -vertical-ja). Drawn as the
    // other line is, the frame drawing both from the line's two sides
    const { node } = await render(
      '<style>body{margin:0;font:16px sans-serif;writing-mode:vertical-rl}' +
        '.u{text-decoration:underline red}.o{text-decoration:overline red}' +
        '</style>' +
        '<div id="a" class="o" style="text-underline-position:right">abc</div>' +
        '<div id="b" class="u" style="text-underline-position:left">abc</div>' +
        '<div id="c" class="u" style="text-underline-position:right">abc</div>' +
        '<div id="d" class="o" lang="ja">abc</div>' +
        '<div id="e" class="u" lang="ja" style="text-underline-position:under left">abc</div>' +
        '<div id="f" class="u" lang="ja">abc</div>' +
        '<div id="g" class="u" lang="ja" style="writing-mode:horizontal-tb">abc</div>' +
        '<div id="h" class="u" style="writing-mode:sideways-rl;text-underline-position:right">abc</div>' +
        '<div id="i" class="u" style="text-orientation:sideways;text-underline-position:right">abc</div>' +
        '<div id="j" class="u" lang="mn">abc</div>',
      600,
    );
    const el = view(node);
    // the one run each block sets, wherever its frame holds its lines
    const runOf = (id: string): TextRun => {
      const walk = (box: {
        lines?: { texts: { layout: object; layoutLine: number }[] }[];
        children: unknown[];
      }): TextRun | null => {
        for (const line of box.lines ?? []) {
          for (const text of line.texts) {
            const runs = lineRuns(text.layout as never, text.layoutLine);
            if (runs?.length) return runs[0];
          }
        }
        for (const child of box.children) {
          const found = walk(child as never);
          if (found) return found;
        }
        return null;
      };
      return walk(boxOf(el, id) as never)!;
    };
    const sides = (id: string) => {
      const run = runOf(id);
      return [!!run.underline, !!run.overline];
    };
    assert.deepStrictEqual(
      sides('a'),
      [true, false],
      'an overline to the left',
    );
    assert.deepStrictEqual(sides('b'), [true, false], 'an underline left');
    assert.deepStrictEqual(sides('c'), [false, true], 'an underline right');
    assert.deepStrictEqual(sides('d'), [true, false], 'Japanese overline');
    assert.deepStrictEqual(sides('e'), [true, false], 'Japanese, left');
    assert.deepStrictEqual(sides('f'), [false, true], 'Japanese underline');
    assert.ok(runOf('f').overlineAscent! > 0, 'on the face that set it');
    assert.deepStrictEqual(sides('g'), [true, false], 'across, its own side');
    // set sideways, a line is underlined under it whatever the side
    assert.deepStrictEqual(sides('h'), [true, false], 'sideways-rl');
    assert.deepStrictEqual(sides('i'), [true, false], 'text set sideways');
    assert.deepStrictEqual(sides('j'), [false, true], 'Mongolian underline');
  },
);

/** A TrueType file's underline, as its `post` table says it in em, and its
 *  em: what `from-font` reads. */
function postUnderline(path: string): { position: number; thickness: number } {
  const file = readFileSync(path);
  const tables = file.readUInt16BE(4);
  const at = (tag: string): number => {
    for (let i = 0; i < tables; i += 1) {
      const entry = 12 + i * 16;
      if (file.toString('latin1', entry, entry + 4) === tag) {
        return file.readUInt32BE(entry + 8);
      }
    }
    throw new Error(`no ${tag} table`);
  };
  const em = file.readUInt16BE(at('head') + 18);
  const post = at('post');
  return {
    position: file.readInt16BE(post + 8) / em,
    thickness: file.readInt16BE(post + 10) / em,
  };
}

metric(
  "an underline from-font is placed and as thick as its face's post table says",
  async () => {
    // CSS Text Decoration 4, 2.7 and 2.4 (WPT's
    // text-decoration-thickness-fixed, -ink-skip-dilation and -scroll-001):
    // read off the file the face carries, at the size of the box that set
    // the line, where both had been `auto`'s whatever the font said
    const { node } = await render(
      '<style>body{margin:0;font:64px sans-serif}p{margin:0}' +
        'u{text-decoration-color:#ff0000}</style>' +
        '<p id="a"><u id="ua" style="text-underline-position:from-font;' +
        'text-decoration-thickness:from-font">aaa</u></p>' +
        '<p id="b"><u style="text-underline-position:from-font;' +
        'text-decoration-thickness:3px;text-underline-offset:2px">aaa</u></p>',
      600,
    );
    const el = view(node);
    const fills = await fillsOf(el);
    const rules = (id: string) => {
      const [line] = linesOf(el, id);
      const b = line.y + line.baseline;
      return fills
        .filter((f) => f.style === '#ff0000' && f.y > b - 1 && f.y < b + 30)
        .map((f) => [Math.round(f.y - b), f.h]);
    };
    const said = postUnderline(FONTS!['sans-serif']);
    const top = Math.round(-said.position * 64);
    const thick = Math.max(1, Math.round(said.thickness * 64));
    assert.deepStrictEqual(rules('a')[0], [top, thick]);
    assert.deepStrictEqual(rules('b')[0], [top + 2, 3], 'offset after it');
    assert.equal(
      el.computedStyle(findById(el.document, 'ua')!)![
        'text-decoration-thickness'
      ],
      'from-font',
    );
  },
);

metric(
  "an underline goes under the text where text-underline-position says so, and on a vertical line, and none under a ruby's annotation",
  async () => {
    // CSS Text Decoration 4, 2.7: `under` is under the element's content
    // area, `text-underline-offset` from there, and `auto` is on a vertical
    // line. It was on the alphabetic baseline whatever it said, so a thick
    // one was drawn over the edge of vertical text, and an underline on the
    // right took no offset (WPT's text-decoration-thickness-vertical-001,
    // text-underline-offset-vertical-003, ruby-text-decoration-01)
    const { node } = await render(
      '<style>body{margin:0;font:20px sans-serif}p{margin:0}' +
        'u,ruby{text-decoration:underline #ff0000 3px}</style>' +
        '<p id="a"><u>aaa</u></p>' +
        '<p id="b"><u style="text-underline-position:under">aaa</u></p>' +
        '<p id="c"><u style="text-underline-position:under;' +
        'text-underline-offset:5px">aaa</u></p>' +
        '<p id="v" style="writing-mode:vertical-rl"><u>aaa</u></p>' +
        '<p id="r" style="writing-mode:vertical-rl">' +
        '<u style="text-underline-position:right;' +
        'text-underline-offset:7px">aaa</u></p>' +
        '<p id="y"><ruby><rb id="rb">aaa</rb><rt id="rt">bb</rt></ruby></p>',
      600,
    );
    const el = view(node);
    // the run each element sets, wherever its lines are
    const runOf = (id: string): TextRun => {
      type B = {
        lines?: { texts: { layout: object; layoutLine: number }[] }[];
        children: B[];
      };
      const found: TextRun[] = [];
      const walk = (box: B): void => {
        for (const line of box.lines ?? []) {
          for (const text of line.texts) {
            found.push(
              ...(lineRuns(text.layout as never, text.layoutLine) ?? []),
            );
          }
        }
        box.children.forEach(walk);
      };
      walk(boxOf(el, id) as never);
      return found[0];
    };
    const [line] = linesOf(el, 'a');
    const natural = line.texts[0].layout.lines[0] as unknown as {
      ascent: number;
      descent: number;
    };
    const under = Math.round(natural.descent + 1);
    assert.strictEqual(runOf('a').underlineOffset, 2, 'on the baseline');
    assert.strictEqual(runOf('b').underlineOffset, under);
    assert.strictEqual(
      runOf('c').underlineOffset,
      Math.round(natural.descent + 5),
    );
    assert.strictEqual(runOf('v').underlineOffset, under, 'vertical');
    assert.ok(
      Math.abs(runOf('r').overlineAscent! - natural.ascent - 7) < 1,
      'as far on the right',
    );
    const underline = (id: string) =>
      (boxOf(el, id) as unknown as { style: { underline: string | null } })
        .style.underline;
    assert.ok(underline('rb'), 'the base');
    assert.strictEqual(underline('rt'), null, 'not the annotation');
  },
);

metric(
  "a line through is as thick as its box's font size makes it, in its style, across the middle of each size",
  async () => {
    // A line through was a pixel thick and solid through a caption and a
    // title alike: it had a colour and nothing else. Its thickness and its
    // style are the box's that set it, as an underline's are (CSS Text
    // Decoration 4, 2.2 and 2.4), and `auto` is a tenth of that box's font
    // size. Where it is drawn is each font's to say: through text of another
    // size it is worked out again, so that the text stays crossed out
    // (2.5) — a third of the ascent above the baseline, the rule's middle
    // there.
    const { node } = await render(
      '<style>body{margin:0;font:16px sans-serif}p{margin:0}' +
        's,del{text-decoration-color:#ff0000}</style>' +
        '<p id="a"><s>sixteen</s></p>' +
        '<p id="b" style="font-size:48px"><del>big' +
        '<small style="font-size:16px">small</small></del></p>' +
        '<p id="c" style="font-size:140px;line-height:1"><s>Title</s></p>' +
        '<p id="d"><s style="text-decoration-thickness:6px">six</s>' +
        '<s style="text-decoration-thickness:2.6px">nearest</s></p>' +
        '<p id="e" style="font-size:48px">' +
        '<s style="text-decoration-style:double">double</s></p>' +
        '<p id="f" style="font-size:48px">' +
        '<s style="text-decoration-style:dashed">dashed</s></p>' +
        '<p id="g" style="font-size:48px">' +
        '<s style="text-decoration-style:dotted">dotted</s></p>' +
        '<p id="h" style="font-size:9px"><s>nine</s></p>' +
        '<style>#i::first-line{font-size:20px;' +
        'text-decoration:line-through #00aa00 3px}</style>' +
        '<p id="i">first<br>second</p>',
      800,
    );
    const el = view(node);
    const fills = await fillsOf(el);
    /** The rules through a paragraph's line, and its runs' ascents. */
    const through = (id: string) => {
      const [line] = linesOf(el, id);
      const b = line.y + line.baseline;
      const ascents = line.texts.flatMap((text) => {
        const laid = text.layout.lines[text.layoutLine] as unknown as {
          runs: {
            run: { size: number; font: { metrics(s: number): Metrics } };
          }[];
        };
        return laid.runs.map((r) => r.run.font.metrics(r.run.size).ascent);
      });
      return {
        b,
        extent: extentOf(line.texts[0]),
        ascents: [...new Set(ascents)].sort((x, y) => y - x),
        rules: fills.filter(
          (f) => f.style === '#ff0000' && f.y < b && f.y > line.y,
        ),
      };
    };
    type Metrics = { ascent: number };
    /** Where a rule `thick` pixels thick sits on a face of `ascent`. */
    const top = (b: number, ascent: number, thick: number) =>
      Math.round(b - ascent / 3 - thick / 2);

    const a = through('a');
    assert.deepStrictEqual(
      a.rules.map((f) => [f.y, f.h]),
      [[top(a.b, a.ascents[0], 1), 1]],
      '1.6 is a pixel',
    );
    // the 16px text in the 48px box is struck as thickly as the box's own,
    // through its own middle
    const b = through('b');
    assert.strictEqual(b.ascents.length, 2, 'two sizes on the line');
    assert.deepStrictEqual(
      b.rules.map((f) => [f.y, f.h]),
      [
        [top(b.b, b.ascents[0], 4), 4],
        [top(b.b, b.ascents[1], 4), 4],
      ],
      '4.8 is four pixels, at each size a third of its ascent up',
    );
    assert.ok(
      Math.abs(b.rules[0].x + b.rules[0].w - b.rules[1].x) <= 1,
      'one where the other ends',
    );
    const c = through('c');
    assert.deepStrictEqual(
      c.rules.map((f) => [f.y, f.h]),
      [[top(c.b, c.ascents[0], 14), 14]],
      'fourteen through a title',
    );
    // a length is itself, on whole pixels
    const d = through('d');
    assert.deepStrictEqual(
      d.rules.map((f) => [f.y, f.h]),
      [
        [top(d.b, d.ascents[0], 6), 6],
        [top(d.b, d.ascents[0], 3), 3],
      ],
    );
    assert.deepStrictEqual(
      through('h').rules.map((f) => f.h),
      [1],
      'never under a pixel',
    );

    // a first line's is its runs' as well, in the fonts the line sets
    const [i, second] = linesOf(el, 'i');
    assert.deepStrictEqual(
      fills
        .filter((f) => f.style === '#00aa00')
        .map((f) => [f.y > i.y && f.y < i.y + i.baseline, f.h]),
      [[true, 3]],
      `through the first line alone, above ${second.y}`,
    );

    // the styles: two lines a pixel apart, the first where one would be
    const e = through('e');
    const first = top(e.b, e.ascents[0], 4);
    assert.deepStrictEqual(
      e.rules.map((f) => [f.y, f.h]),
      [
        [first, 4],
        [first + 5, 4],
      ],
    );
    // dashes twice their thickness long, from the text's start to its end,
    // a stroke the nearest whole pixel to 4.8 wide
    const f = through('f');
    assert.ok(f.rules.length > 3, `dashes: ${f.rules.length}`);
    for (const dash of f.rules) {
      assert.deepStrictEqual(
        [dash.y, dash.w, dash.h],
        [top(f.b, f.ascents[0], 5), 10, 5],
      );
    }
    const [from, to] = f.extent;
    const last = f.rules[f.rules.length - 1];
    assert.ok(Math.abs(f.rules[0].x - from) <= 1, 'from its start');
    assert.ok(Math.abs(last.x + last.w - to) <= 1, 'to its end');
    // and round dots, as a thick dotted underline's are
    const g = through('g');
    assert.ok(g.rules.length > 3, `dots: ${g.rules.length}`);
    for (const dot of g.rules) {
      assert.deepStrictEqual(
        [dot.y, dot.w, dot.h, dot.radii],
        [top(g.b, g.ascents[0], 5), 5, 5, [2.5]],
      );
    }
  },
);

metric(
  'a dotted underline is round dots from end to end once it is thick, and squares while it is thin',
  async () => {
    // HTML's `abbr[title]` in a title and in a paragraph. Blink draws a
    // dotted line over three pixels thick as dots with round caps, the
    // first at its start and the last at its end, and a thinner one as
    // squares a thickness apart, the nearest whole pixel wide: 1.6 is two
    const { node } = await render(
      '<style>body{margin:0;font:16px sans-serif}p{margin:0}' +
        'abbr{text-decoration-color:#00ff00}</style>' +
        '<p id="a" style="font-size:140px"><abbr title="t">CSS</abbr></p>' +
        '<p id="b"><abbr title="t">CSS</abbr> and more</p>',
      600,
    );
    const el = view(node);
    const fills = await fillsOf(el);
    const dots = (id: string) => {
      const [line] = linesOf(el, id);
      const b = line.y + line.baseline;
      return {
        extent: extentOf(line.texts[0]),
        dots: fills
          .filter((f) => f.style === '#00ff00' && f.y > b - 2 && f.y < b + 30)
          // `+ 0`: a rule on the baseline is at 0, not the -0 it rounds to
          .map((f) => ({ ...f, y: Math.round(f.y - b) + 0 })),
      };
    };
    const title = dots('a');
    assert.ok(title.dots.length > 3, `dots: ${title.dots.length}`);
    for (const dot of title.dots) {
      assert.deepStrictEqual(
        [dot.y, dot.w, dot.h, dot.radii],
        [7, 14, 14, [7]],
        'a 14px dot, 7 under the baseline',
      );
    }
    const first = title.dots[0];
    const last = title.dots[title.dots.length - 1];
    const gap = title.dots[1].x - first.x - 14;
    assert.ok(Math.abs(gap - 14) < 7, `a gap near a dot's width: ${gap}`);
    title.dots.forEach((dot, i) => {
      assert.ok(
        Math.abs(dot.x - first.x - i * (14 + gap)) < 0.01,
        'evenly spread',
      );
    });
    // the text here is the `<abbr>`'s alone: its rule is as long
    const [from, to] = title.extent;
    assert.ok(Math.abs(first.x - from) <= 1, `from its start: ${first.x}`);
    assert.ok(Math.abs(last.x + 14 - to) <= 1, `to its end: ${last.x + 14}`);

    const body = dots('b');
    assert.ok(body.dots.length > 3, `squares: ${body.dots.length}`);
    for (const dot of body.dots.slice(0, -1)) {
      assert.deepStrictEqual(
        [dot.y, dot.w, dot.h, dot.radii],
        [0, 2, 2, null],
        'a 2px square on the baseline',
      );
    }
    assert.strictEqual(body.dots[1].x - body.dots[0].x, 4, 'two apart');
  },
);

metric(
  'text-transform: capitalize takes the first letter of each word',
  async () => {
    // CSS Text 3, 2.1: punctuation a word starts with is not its first
    // letter, and a word runs on across an element's edge
    const { node } = await render(
      '<p style="text-transform:capitalize">(p.p.) <b>fo</b>o ' +
        "well-known don't x.y 3rd éa a&#xA0;b ǆa ᾀa ßa</p>",
    );
    const text = view(node).textContent();
    // in title case, which is not upper case for a letter that is two
    assert.ok(
      text.includes(
        "(P.p.) Foo Well-Known Don't X.y 3rd Éa A\u00a0B ǅa ᾈa Ssa",
      ),
      JSON.stringify(text),
    );
  },
);

metric(
  "a nowrap element's words stay together, and it may break after its end",
  async () => {
    const { node } = await render(
      '<style>p{margin:0;font:10px monospace}</style>' +
        '<p id="a" style="width:50px">xx <span style="white-space:nowrap">aaa bbb</span> ccc</p>' +
        '<p id="b" style="width:0"><span style="white-space:nowrap">AA </span> BB</p>',
    );
    const el = view(node);
    const a = lineTextsOf(el, 'a');
    assert.ok(
      a.some((line) => line.includes('aaa bbb')),
      `aaa and bbb on one line: ${JSON.stringify(a)}`,
    );
    // the space the element ends on is its block's to break after
    assert.deepStrictEqual(
      lineTextsOf(el, 'b').map((line) => line.trim()),
      ['AA', 'BB'],
    );
  },
);

metric(
  'a word too long for its line runs past it unless the style cuts it',
  async () => {
    // CSS Text 3, 5.5: `overflow-wrap: normal`, the initial value, lets a
    // word wider than its line run past the line's end, as a browser does;
    // `break-word` or `anywhere`, `word-break: break-all` or `break-word`
    // whatever `overflow-wrap` says, cut it. Every such word was cut.
    const word = 'Pneumonoultramicroscopicsilicovolcanoconiosis';
    const { node } = await render(
      '<style>body{margin:0} p{margin:0;width:100px}</style>' +
        `<p id="a">${word}</p>` +
        `<p id="b" style="overflow-wrap:break-word">${word}</p>` +
        `<p id="c" style="word-break:break-word;overflow-wrap:normal">${word}</p>` +
        `<div style="word-break:break-all"><p id="d">${word}</p></div>` +
        // the engine cuts a paragraph's words or none, so a span that asks
        // for it has them cut
        `<p id="e">a <span style="overflow-wrap:anywhere">${word}</span></p>`,
    );
    const el = view(node);
    const a = linesOf(el, 'a');
    assert.strictEqual(a.length, 1, 'whole');
    assert.ok(a[0].width > 100, `past the line's end: ${a[0].width}`);
    for (const id of ['b', 'c', 'd', 'e']) {
      const lines = linesOf(el, id);
      assert.ok(lines.length > 1, `${id}: cut`);
      assert.ok(
        lines.every((line) => line.width <= 100.5),
        `${id}: within the line`,
      );
    }
  },
);

metric(
  'overflow-wrap: break-word cuts a word a letter to a line in less room than a letter, and is as wide as the word where a width is asked',
  async () => {
    // The engines keep a word whole where no letter of it fits, which is what
    // a min-content width asks, and a box that narrow kept its word whole too
    // (WPT's overflow-wrap-cluster-001)
    const { node } = await render(
      '<style>body{margin:0;font:20px monospace;overflow-wrap:break-word}' +
        'div{width:0}.f{float:left;clear:left;width:min-content}</style>' +
        '<div id="a">abc de</div>' +
        '<div id="b" style="width:5px">a\u0301b\u0301</div>' +
        '<div id="n" style="white-space:nowrap">abc de</div>' +
        '<div id="o" style="overflow-wrap:normal">abc de</div>' +
        '<div class="f" id="m">abc de</div>',
      800,
    );
    const el = view(node);
    const said = (id: string) => lineTextsOf(el, id).map((s) => s.trimEnd());
    assert.deepStrictEqual(said('a'), ['a', 'b', 'c', 'd', 'e']);
    assert.deepStrictEqual(said('b'), ['a\u0301', 'b\u0301']);
    assert.deepStrictEqual(said('n'), ['abc de']);
    assert.deepStrictEqual(said('o'), ['abc', 'de']);
    assert.deepStrictEqual(said('m'), ['abc', 'de']);
    const { width } = boxOf(el, 'm');
    assert.ok(Math.abs(width - 36) < 1, `as wide as abc: ${width}`);
  },
);

metric(
  'a space that collapses between two nowrap elements is a break',
  async () => {
    // CSS Text 3, 4.1.1: a space after another collapses away and keeps its
    // chance to wrap where its own element wraps, so the lines break between
    // the elements. They ran on as one word, cut where the line ran out.
    const spans = Array.from(
      { length: 8 },
      (_, i) => `<span style="white-space:nowrap">w${i} </span>`,
    );
    const { node } = await render(
      '<style>p{margin:0;font:10px monospace}</style>' +
        `<p id="a" style="width:100px">${spans.join(' ')}</p>`,
    );
    const lines = lineTextsOf(view(node), 'a').map((line) => line.trim());
    assert.ok(lines.length > 1, JSON.stringify(lines));
    for (const line of lines) {
      assert.match(line, /^w\d(\sw\d)*$/, JSON.stringify(lines));
    }
  },
);

metric(
  'a space that collapses after a nowrap element’s own space is a break where it wraps',
  async () => {
    // the space after a `nowrap` element's `12345 ` goes, and a line may
    // still break where it was, as the white space of the element it is in
    // says (CSS Text 3, 4.1.1 and 5.1): it was dropped, and `12345 67890`
    // in ten characters' room ran on as one word (WPT's
    // white-space-wrap-after-nowrap-001)
    const { node } = await render(
      '<style>div{margin:0;font:10px monospace;width:10ch}' +
        '.normal{white-space:normal}.nowrap{white-space:nowrap}</style>' +
        '<div id="a" class="nowrap"><span class="normal">' +
        '<span class="nowrap">12345 </span> </span>67890</div>' +
        // and where the space is in nowrap text too, none
        '<div id="b" class="nowrap"><span class="nowrap">12345 </span> ' +
        '67890</div>' +
        // and a space after it collapses still
        '<div id="c" style="width:20ch"><span class="nowrap">12345 </span> ' +
        '<span> </span>67890</div>',
    );
    const el = view(node);
    const lines = (id: string) =>
      lineTextsOf(el, id).map((line) => line.trimEnd());
    assert.deepStrictEqual(lines('a'), ['12345', '67890']);
    assert.deepStrictEqual(lines('b'), ['12345 67890']);
    assert.deepStrictEqual(lineTextsOf(el, 'c'), ['12345 67890']);
  },
);

metric(
  'a nowrap element’s space at a line’s end takes no room, with a collapsed space after it',
  async () => {
    // a line's last space goes (CSS Text 3, 4.1.2), whatever its own white
    // space, and so its element is as wide as the text before it. With a
    // space after it that collapsed it was drawn, the element's background
    // with it: at the end of a block (WPT's CSS2 white-space-processing-044),
    // before a forced break, and where the line breaks after it
    const { node } = await render(
      '<style>div{margin:0;font:10px monospace}span{white-space:nowrap}</style>' +
        '<div><span id="word">12345</span></div>' +
        '<div>\n<span id="end">12345 </span>\n</div>' +
        '<div><span id="forced">12345 </span> <br>67890</div>' +
        '<div style="width:7ch"><span id="wrapped">12345 </span> 67890</div>' +
        '<div style="width:7ch"><span id="held">12345 </span> ' +
        '<span>67890</span></div>' +
        '<div><span id="inside">12345 </span> 67890</div>',
    );
    const el = view(node);
    const width = (id: string) => {
      return el.elementRect(findById(el.document, id)!)!.width;
    };
    const word = width('word');
    for (const id of ['end', 'forced', 'wrapped', 'held']) {
      assert.ok(
        Math.abs(width(id) - word) < 0.1,
        `${id}: ${width(id)} for ${word}`,
      );
    }
    // and in a line it is there, and the element's
    assert.ok(width('inside') > word + 3, `inside: ${width('inside')}`);
  },
);

metric(
  'a copy across a collapsed space after nowrap text takes the space alone',
  async () => {
    // a line breaks where the space after a `nowrap` element's own
    // collapsed, and what the document holds, and a copy of all of it, is
    // the text with that space gone and nothing in its place (WPT's
    // white-space-wrap-after-nowrap-001 breaks there)
    const { node } = await render(
      '<style>div{margin:0;font:10px monospace;width:10ch}</style>' +
        '<div id="a" style="white-space:nowrap"><span style="white-space:normal">' +
        '<span style="white-space:nowrap">12345 </span> </span>67890</div>',
    );
    const el = view(node);
    assert.deepStrictEqual(
      lineTextsOf(el, 'a').map((line) => line.trimEnd()),
      ['12345', '67890'],
      'still a break',
    );
    assert.strictEqual(el.textContent(), '12345 67890');
    await act(async () => {
      fireEvent.mouseDown(node, {});
      fireEvent.mouseUp(node, {});
    });
    await act(async () => {
      fireEvent.key(0x61 /* a */, { modifiers: ['Control'] });
    });
    assert.strictEqual(node.selectedText(), '12345 67890', 'a copy');
  },
);

metric('a nowrap element does not break at its hyphens', async () => {
  // CSS Text 3, 5.1: no break inside an element that does not wrap, at a
  // space or anywhere else. Its spaces were held; a hyphen was still a
  // place to break, and `whitespace-nowrap` on "state-of-the-art" broke
  // inside it.
  const { node } = await render(
    '<style>p{margin:0;font:10px monospace;width:100px}</style>' +
      '<p id="a">a <span style="white-space:nowrap">state-of-the-art</span> ' +
      'design</p>',
  );
  // whole on a line of its own: the line before cannot take it
  const a = lineTextsOf(view(node), 'a').map((line) => line.trim());
  assert.deepStrictEqual(a.slice(0, 2), ['a', 'state-of-the-art'], `${a}`);
});

metric('text that wraps in a block that does not breaks there', async () => {
  // CSS Text 3, 5.1: whether a line breaks between two characters is the
  // call of the nearest element holding both, so a `white-space: normal`
  // span in a `pre` wraps at its spaces and nowhere else. The block's own
  // style said no line wraps, and the span ran past the box (WPT's
  // white-space-pre-031 to 035).
  const { node } = await render(
    '<style>div{margin:0;font:10px monospace;width:100px}</style>' +
      '<div id="a" style="white-space:pre">aaa bbb<span style="white-space:normal"> ccc ddd</span> eee fff\nggg</div>' +
      '<div id="b" style="white-space:nowrap">aaa bbb<span style="white-space:normal"> ccc ddd</span> eee fff</div>',
  );
  const el = view(node);
  for (const id of ['a', 'b']) {
    const lines = lineTextsOf(el, id).map((line) => line.trim());
    // the block's own spaces hold: "ddd eee fff" stays one piece
    assert.deepStrictEqual(
      lines.slice(0, 2),
      ['aaa bbb ccc', 'ddd eee fff'],
      id,
    );
  }
  assert.strictEqual(lineTextsOf(el, 'a')[2].trim(), 'ggg');
});

metric('a kept tab goes to its stop', async () => {
  // a tab was a space wide in ntk and at CoreText's own stops, 28 points
  // apart: code indented with tabs, and columns a tab apart, did not line
  // up. A stop is every `tab-size` spaces from the line's start, and one
  // less than half a `ch` on is passed over (CSS Text 3, 4.2)
  const { node } = await render(
    '<style>body{margin:0}pre,div{margin:0;font:10px monospace}</style>' +
      '<pre id="a">\tA\n\t\tB\nab\tC\nabcdefghij\tD</pre>' +
      '<pre style="tab-size:4">four\n\tE\nab\tF</pre>' +
      '<pre style="-moz-tab-size:20px">px\nxxx\tG</pre>' +
      '<div style="white-space:pre-wrap">wrap\nab\tH</div>',
  );
  const el = view(node);
  const text = el.textContent();
  assert.ok(text.includes('\t\tB'), 'the document keeps its tabs');
  // from the start of the letter's own line, which is given
  const x = (letter: string, line: string) =>
    el.textCaretRect(text.indexOf(letter))!.x -
    el.textCaretRect(text.indexOf(line))!.x;
  const ch = x('D', 'abcdefghij') / 16;
  const at = (letter: string, line: string, chars: number) =>
    assert.ok(
      Math.abs(x(letter, line) - chars * ch) < 0.5,
      `${letter} at ${x(letter, line) / ch} characters, not ${chars}`,
    );
  at('A', '\tA', 8);
  at('B', '\t\tB', 16);
  at('C', 'ab\tC', 8);
  at('E', '\tE', 4);
  at('F', 'ab\tF', 4);
  at('H', 'ab\tH', 8);
  // three letters are less than half a character short of 20px, so the
  // tab goes on to 40
  assert.ok(20 - 3 * ch < ch / 2, `the case the rule is for, at ${ch}px`);
  const g = x('G', 'xxx');
  assert.ok(Math.abs(g - 40) < 0.5, `G at ${g}px`);
});

metric(
  "a tab's stops are the block's, from the right in a right-to-left one, whatever embedding, float or ruby it is in",
  async () => {
    const { node } = await render(
      '<style>body{margin:0}pre{margin:0;width:400px;font:10px monospace;' +
        'tab-size:100px}i{float:left;width:30px;height:5px}' +
        '.r{direction:rtl}</style>' +
        '<pre id="a">ab\tc</pre>' +
        '<pre id="rtl" class="r">de\tf</pre>' +
        '<pre id="iso"><span dir="rtl">\t7</span></pre>' +
        '<pre id="f"><i></i>gh\ti</pre>' +
        '<pre id="ruby">jk<ruby>\tl<rt>z</rt></ruby></pre>' +
        '<pre id="deep">mn<ruby>o<ruby>\tp<rt>z</rt></ruby>\tq' +
        '<rt>z</rt></ruby></pre>',
      600,
    );
    const el = view(node);
    const text = el.textContent();
    // where a character of a block is, from the block's left
    const at = (id: string, ch: string): number => {
      const box = boxOf(el, id) as unknown as { x: number };
      return el.textCaretRect(text.indexOf(ch))!.x - box.x;
    };
    const near = (got: number, want: number, what: string) =>
      assert.ok(Math.abs(got - want) < 0.6, `${what}: ${got}, not ${want}`);
    near(at('a', 'c'), 100, 'from the left');
    // a tab is at the paragraph's level (UAX #9, L1), so its words are
    // either side of it the paragraph's way, and it ends at the stop 100px
    // from the right, where the caret after it is
    near(at('rtl', 'f'), 400 - 100, 'from the right');
    // in an isolate that reads right to left the tab stays before the
    // number (WPT's bidi-tab-001)
    near(at('iso', '7'), 100, 'before the number');
    // WPT's tab-stop-with-float-001
    near(at('f', 'i'), 100, 'beside a float');
    // WPT's ruby-tab-in-base-001 to -003
    near(at('ruby', 'l'), 100, 'in a ruby');
    near(at('deep', 'p'), 100, 'in a ruby in one');
    near(at('deep', 'q'), 200, 'and after it');
  },
);

metric("a tab goes to the stops its own text's tab-size sets", async () => {
  // `tab-size` applies to text (CSS Text 3, 4.2), so a span's own sets the
  // stops of its tabs, in the block's spaces: WPT's tab-size-inline-001
  const { node } = await render(
    '<style>body{margin:0}pre{margin:0;font:10px monospace;tab-size:2}</style>' +
      '<pre>0123456789A\n<span style="tab-size:5">\t\tB</span>\n' +
      '<span style="tab-size:10">\tC</span></pre>',
  );
  const el = view(node);
  const text = el.textContent();
  const x = (at: number) => el.textCaretRect(at)!.x;
  const a = x(text.indexOf('A')) - x(text.indexOf('0'));
  for (const letter of ['B', 'C']) {
    const at = text.indexOf(letter);
    const from = text.lastIndexOf('\n', at) + 1;
    const got = x(at) - x(from);
    assert.ok(Math.abs(got - a) < 0.5, `${letter} at ${got}, not ${a}`);
  }
});

metric(
  'a tab a wrap moves onto the next line goes to the stop that line has',
  async () => {
    // its stop is counted from the line it is on: set from where it was
    // before the wrap, it was the rest of the way to the first stop
    // there, half its width (WPT's pre-tab-001)
    const { node } = await render(
      '<style>body{margin:0}div{margin:0;font:10px monospace;width:3.4ch;' +
        'tab-size:4}span{white-space:pre}</style>' +
        '<div id="d">X <span>\t</span> X</div>',
    );
    const el = view(node);
    const text = el.textContent();
    const tab = text.indexOf('\t');
    const start = el.textCaretRect(tab)!;
    const end = el.textCaretRect(tab + 1)!;
    const ch = el.textCaretRect(1)!.x - el.textCaretRect(0)!.x;
    assert.ok(end.y > el.textCaretRect(0)!.y, 'the tab is on the second line');
    assert.ok(
      Math.abs(end.x - start.x - 4 * ch) < 0.5,
      `the tab is ${end.x - start.x} wide, not ${4 * ch}`,
    );
  },
);

metric('tabs a pre-wrap line ends on hang past it', async () => {
  // each kept tab is a space spaced out to its stop, in a run of its own,
  // and the engine hung only the last run's white space: the first of two
  // tabs took room, and `X<wbr>X` broke at the `<wbr>` though `XX` fits
  // (WPT's pre-wrap-tab-005 and -006, over ntk 8.30.6)
  const { node } = await render(
    '<style>body{margin:0}div{margin:0;font:10px monospace;width:12.5px;' +
      'white-space:pre-wrap}</style>' +
      '<div id="a">X<wbr>X\t\tXX</div><div id="b">X<wbr>X\t  \t\t XX</div>',
  );
  const el = view(node);
  for (const id of ['a', 'b']) {
    const lines = lineTextsOf(el, id).map((line) => line.replace(/[\s​]/g, ''));
    assert.deepStrictEqual(lines, ['XX', 'XX'], id);
  }
});

metric('text set at no size keeps its forced breaks and its tabs', async () => {
  // a `<pre>` at `font-size: 0` with its text in spans of their own sizes:
  // what is between them draws nothing and still breaks the line and goes
  // to the next stop, as WPT's white-space-zero-fontsize-001 and -002 have
  const { node } = await render(
    '<style>body{margin:0}pre{margin:0;font-size:0;font-family:monospace;' +
      'tab-size:100px}span{font-size:12px}</style>' +
      '<pre id="a">\n<span>foo</span>\n<span>bar</span>\n</pre>' +
      '<pre id="b">\n<span>foo</span>\t<span>bar</span>\n</pre>',
  );
  const el = view(node);
  assert.deepStrictEqual(
    lineTextsOf(el, 'a').map((line) => line.trim()),
    ['foo', 'bar'],
  );
  const lines = linesOf(el, 'b');
  assert.strictEqual(lines.length, 1);
  const runs = textRunsOf(lines[0]);
  const bar = runs[runs.length - 1][0];
  assert.ok(Math.abs(bar - 100) < 0.5, `bar at ${bar}, not 100`);
});

metric('a tab is set from where the room before it ends', async () => {
  // the edges of an inline box and the spacing of a word before a tab
  // move it: its stop is counted from where it is drawn, with them
  const { node, result } = await render(
    '<style>body{margin:0}pre{margin:0;padding:0;font:10px monospace}' +
      '.w{word-spacing:13px}</style>' +
      '<pre id="p">one\na<span style="padding-left:13px">b</span>\tX\n' +
      'a<span class="w"> </span>b\tY\nabcdefghij</pre>',
  );
  const el = view(node);
  const text = el.textContent();
  const x = (index: number) => el.textCaretRect(index)!.x;
  const left = x(text.indexOf('abcdefghij'));
  const ch = (x(text.indexOf('abcdefghij') + 10) - left) / 10;
  const stop = (from: number) => {
    let at = (Math.floor(from / (8 * ch)) + 1) * 8 * ch;
    if (at - from < ch / 2) at += 8 * ch;
    return at;
  };
  const expect = (letter: string, from: number) => {
    const got = x(text.indexOf(letter)) - left;
    assert.ok(
      Math.abs(got - stop(from)) < 0.5,
      `${letter} at ${got}, not ${stop(from)}`,
    );
  };
  expect('X', 2 * ch + 13);
  expect('Y', 3 * ch + 13);
  // and from the runs the engine drew, not from its carets: CoreText sets
  // a caret after a spaced glyph part of the way into its spacing. An
  // engine whose carets are all astray draws the same runs
  type Runs = { lines: { x: number; runs: { x: number; start: number }[] }[] };
  const drawn = () =>
    linesOf(el, 'p').flatMap((line) =>
      line.texts.flatMap((placed) => {
        const natural = (placed.layout as unknown as Runs).lines[
          placed.layoutLine
        ];
        return natural.runs.map(
          (run) =>
            `${run.start}@${(placed.drawX + natural.x + run.x).toFixed(2)}`,
        );
      }),
    );
  const before = drawn();
  const fonts = (result.app as unknown as { fonts: FontsLike }).fonts;
  const astray: FontsLike = {
    layout: (...args) => {
      const layout = fonts.layout(...args);
      const caretPosition = layout.caretPosition.bind(layout);
      layout.caretPosition = (index: number) => ({
        ...caretPosition(index),
        x: caretPosition(index).x + 1000,
      });
      return layout;
    },
    match: (...args) => fonts.match(...args),
  };
  const { layoutDocument } = await import('../../src/html/layout/block.js');
  const tree = (el as unknown as { _tree: unknown })._tree;
  layoutDocument(tree as never, astray, 400, 600);
  assert.deepStrictEqual(drawn(), before);
});

test('text-shadow is read, inherited, and has no spread and no inset', async () => {
  const { node } = await render(
    '<div id="a" style="text-shadow:1px 2px 3px red, blue 4px 5px">' +
      '<p id="b">b</p></div>' +
      '<p id="c" style="text-shadow:1px 2px 3px 4px red">c</p>' +
      '<p id="d" style="text-shadow:inset 1px 2px red">d</p>' +
      '<p id="e" style="text-shadow:1px 1px red;text-shadow:none">e</p>',
  );
  const el = view(node);
  const shadows = (id: string) =>
    (boxOf(el, id) as unknown as { style: { textShadow: unknown } }).style
      .textShadow;
  const red = parseColor('red');
  const blue = parseColor('blue');
  assert.deepStrictEqual(shadows('a'), [
    { x: 1, y: 2, blur: 3, spread: 0, color: red, inset: false },
    { x: 4, y: 5, blur: 0, spread: 0, color: blue, inset: false },
  ]);
  assert.strictEqual(shadows('b'), shadows('a'), 'inherited');
  assert.strictEqual(shadows('c'), null, 'a spread is no text shadow');
  assert.strictEqual(shadows('d'), null, 'nor is inset');
  assert.strictEqual(shadows('e'), null);
});

metric('text casts its shadows under it, the last first', async () => {
  // it cast none. A hard one is the layout drawn again in its colour, and a
  // blurred one the layout drawn clear of the window with its shadow offset
  // back, so that only the shadow lands
  const { node } = await render(
    '<style>body{margin:0}p{margin:0;font-size:20px}</style>' +
      '<p id="h" style="text-shadow:1px 2px 3px #ff0000, 4px 5px 0 #0000ff">' +
      'Title</p><p id="p">plain</p>' +
      '<p style="text-shadow:0 1px #00ff00">Title</p>' +
      '<p id="m">plain <span id="s" style="text-shadow:0 0 2px #ff0000">' +
      'lit</span> plain</p>',
  );
  const el = view(node);
  const ops: PaintOp[] = [];
  await fillsOf(el, ops);
  const texts = ops.filter(
    (op): op is Extract<PaintOp, { op: 'text' }> => op.op === 'text',
  );
  const [line] = linesOf(el, 'h');
  const at = line.texts[0].drawX;
  const [blue, red, title] = texts;
  assert.ok(!blue.shadow && red.shadow && !title.shadow, 'two, then the text');
  assert.deepStrictEqual([title.x, title.color], [at, undefined]);
  assert.deepStrictEqual(
    [blue.color, blue.x, blue.y - title.y],
    ['#0000ff', at + 4, 5],
    'the last, and so the lowest, where it falls',
  );
  assert.deepStrictEqual(
    [red.shadow!.color, red.x + red.shadow!.x, red.shadow!.blur],
    ['#ff0000', at + 1, 3],
  );
  assert.ok(red.x + line.width < 0, 'the glyphs clear of the window');
  // a paragraph that casts none draws once, and so does one whose span
  // casts a shadow
  const plain = texts.filter((op) => !op.shadow && !op.color);
  assert.strictEqual(plain.length, 4, 'each paragraph once');
  // a paragraph of the same runs shares the first's layout, and casts its
  // own shadow, not the first's
  assert.ok(
    texts.some((op) => op.color === '#00ff00'),
    "the second's own",
  );
  // the span's shadow, which alone has a blur of 2, is cast from the span's
  // own glyphs, which need no clip
  const shadowed = ops.findIndex(
    (op) => op.op === 'text' && op.shadow?.blur === 2,
  );
  assert.ok(shadowed > 0, "the span's");
  assert.notStrictEqual(ops[shadowed - 1].op, 'clip');
});

metric(
  "each stretch of a text's runs casts its shadow in its own colour alone",
  async () => {
    // a shadow in each run's colour is cast a stretch at a time, from that
    // stretch's runs alone. Clipped to the stretch out of the whole text,
    // the second run's clip took in the shadow the first run's last glyph
    // casts across it, drawn red; and its overline, over the line's top by
    // a fraction of a pixel, was cut to a faint one (WPT's
    // decorations-multiple-zorder)
    const words = (blue: string, red: string) =>
      `<span style="color:${blue}">blue</span>` +
      `<span style="color:${red};text-decoration:overline">red</span>`;
    const drawn = async (body: string) => {
      const { result, node } = await render(
        '<style>body{margin:0;height:90px;font:20px sans-serif}' +
          'p{position:absolute;margin:0;left:10px;top:10.3px}' +
          `.s{left:16px;top:12.3px}</style>${body}`,
      );
      const pixels = await snapshot(result, view(node));
      cleanup();
      return pixels;
    };
    const cast = await drawn(
      `<p style="text-shadow:6px 2px">${words('blue', 'red')}</p>`,
    );
    const twice = await drawn(
      `<p class="s">${words('blue', 'red')}</p><p>${words('blue', 'red')}</p>`,
    );
    assert.strictEqual(bytesApart(cast, twice), 0);
  },
);

metric('a hard text shadow is the same text drawn in its colour', async () => {
  // Cast, it was the glyphs' coverage in one mask, each run set on a whole
  // pixel from the first: a run drawn from a fraction of one came out a
  // pixel off, and where two glyphs' edges share a pixel, a level off
  // (WPT's text-shadow/basic, multiple-noblur)
  const words =
    'Hel<i>lo</i>, <b>fil</b>l<span>ing</span> <i>jaw</i>s <b>of</b> felt';
  const drawn = async (body: string) => {
    const { result, node } = await render(
      '<style>body{margin:0;height:90px;font:17px sans-serif}' +
        'p{position:absolute;margin:0;left:10px;top:10px;color:#008000}' +
        `.s{left:13px;top:14px;color:#808080}</style>${body}`,
    );
    const pixels = await snapshot(result, view(node));
    cleanup();
    return pixels;
  };
  const cast = await drawn(
    `<p style="text-shadow:3px 4px #808080">${words}</p>`,
  );
  const twice = await drawn(`<p class="s">${words}</p><p>${words}</p>`);
  assert.strictEqual(bytesApart(cast, twice), 0);
});

metric(
  'a repaint of the rows a text shadow falls in below its line draws the shadow',
  async () => {
    // A text's shadow is ink past the text, as a box's is past the box: a
    // repaint of the rows it falls in — a strip a scroll exposes, a hover
    // that fades it in place — has to reach the paragraph that casts it.
    // Counted no further than the glyphs, those rows were not repainted,
    // and a shadow faded in place kept the opacity it had there.
    const { node } = await render(
      '<style>body{margin:0}' +
        'p{margin:0;font-size:20px;line-height:20px}</style>' +
        '<p id="h" style="text-shadow:0 30px 0 #0000ff">Title</p>',
    );
    const el = view(node);
    const p = boxOf(el, 'h');
    const ops: PaintOp[] = [];
    // rows the shadow alone falls in, under the line and its glyphs
    await fillsOf(el, ops, {
      damage: { x: 0, y: p.y + p.height + 12, width: 300, height: 10 },
    });
    assert.ok(
      ops.some((op) => op.op === 'text' && op.color === '#0000ff'),
      'the shadow was not drawn',
    );
  },
);

test('tab-size is a number of spaces, or a length', async () => {
  const { node } = await render(
    '<pre id="a" style="tab-size:4">a</pre>' +
      '<pre id="b" style="tab-size:2em;font-size:10px">b</pre>' +
      '<pre id="c" style="-moz-tab-size:3">c</pre>' +
      '<pre id="d" style="tab-size:-1">d</pre>' +
      '<div style="tab-size:5"><pre id="e">e</pre></div>',
  );
  const el = view(node);
  const tab = (id: string) => {
    const { tabSize, tabSizeIsLength } = (
      boxOf(el, id) as unknown as {
        style: { tabSize: number; tabSizeIsLength: boolean };
      }
    ).style;
    return [tabSize, tabSizeIsLength];
  };
  assert.deepStrictEqual(tab('a'), [4, false]);
  assert.deepStrictEqual(tab('b'), [20, true]);
  assert.deepStrictEqual(tab('c'), [3, false]);
  assert.deepStrictEqual(tab('d'), [8, false], 'none below nought');
  assert.deepStrictEqual(tab('e'), [5, false], 'inherited');
});

metric("pre's trailing spaces take room, where a line's hang", async () => {
  const widthOf = async (text: string) => {
    const { node } = await render(
      '<style>div{display:inline-block;font:10px monospace}</style>' +
        `<div id="d"><span style="white-space:pre">${text}</span></div>`,
    );
    const width = boxOf(view(node), 'd').width;
    cleanup();
    return width;
  };
  const bare = await widthOf('ab');
  const spaced = await widthOf('ab  ');
  assert.ok(spaced > bare * 1.8, `${spaced} against ${bare}`);
});

metric(
  "pre-wrap's spaces before a forced break take room where they fit",
  async () => {
    // They hang there only where they do not fit (CSS Text 3, 4.1.3), and an
    // engine strips every space a line ends on: an inline-block holding
    // `ab  ` was as wide as `ab`, and a right-aligned line set `ab` flush
    // against the edge the spaces should have kept it off
    const { node } = await render(
      '<style>body{margin:0;font:10px monospace}p{margin:0;width:200px;' +
        'white-space:pre-wrap}.i{display:inline-block}</style>' +
        '<div class="i" id="bare"><span style="white-space:pre-wrap">ab</span></div><br>' +
        '<div class="i" id="end"><span style="white-space:pre-wrap">ab  </span></div><br>' +
        '<div class="i" id="nl" style="white-space:pre-wrap">ab  \ncd</div>' +
        '<p style="text-align:right"><span id="r">ab  </span></p>' +
        '<p style="text-align:center"><span id="c">ab  </span></p>' +
        '<p dir="rtl"><span id="rtl">ab  </span></p>' +
        // a line a piece at a time, an image on it
        '<p style="text-align:right"><img style="display:inline-block;' +
        'width:10px;height:10px">x<span id="p">ab  </span></p>',
    );
    const el = view(node);
    await act();
    const char = boxOf(el, 'bare').width / 2;
    const near = (a: number, b: number) => Math.abs(a - b) < 0.5;
    for (const id of ['end', 'nl']) {
      const width = boxOf(el, id).width;
      assert.ok(near(width, 4 * char), `#${id}: ${width} for ${char}`);
    }
    const rect = (id: string) => el.elementRect(findById(el.document, id)!)!;
    for (const [id, x] of [
      ['r', 200 - 4 * char],
      ['c', 100 - 2 * char],
      ['rtl', 200 - 4 * char],
      ['p', 200 - 4 * char],
    ] as const) {
      const { x: at, width } = rect(id);
      assert.ok(
        near(at, x) && near(width, 4 * char),
        `#${id} across its spaces: ${at}, ${width} for ${x}, ${4 * char}`,
      );
    }
  },
);

metric(
  "pre-wrap's spaces at a soft wrap hang, and are their box's",
  async () => {
    // At a soft wrap they take no room, so the line aligns without them, and
    // they are drawn past its end all the same, in their box: its rect and
    // its background cover them, as a browser's do
    const { result, node } = await render(
      '<style>body{margin:0;font:20px monospace}p{margin:0;width:84px;' +
        'white-space:pre-wrap}span{background:#0000ff}</style>' +
        '<p id="l"><span id="s">abc    def</span></p>' +
        '<p id="rp" style="text-align:right"><span id="rs">abc    def</span></p>' +
        '<p dir="rtl"><span id="t">abc    def</span></p>' +
        // a single space before the end, as WPT's white-space-processing-047
        '<div style="white-space:normal"> <span id="one" ' +
        'style="white-space:pre-wrap"> </span> </div>',
    );
    const el = view(node);
    await act();
    const rect = (id: string) => el.elementRect(findById(el.document, id)!)!;
    const char = rect('s').width / 7;
    const near = (a: number, b: number) => Math.abs(a - b) < 0.5;
    assert.ok(near(linesOf(el, 'l')[0].width, 3 * char), 'the line is `abc`');
    const right = rect('rs');
    assert.ok(
      near(right.x, 84 - 3 * char) && near(right.width, 7 * char),
      `aligned without its spaces, which run past: ${JSON.stringify(right)}`,
    );
    const rtl = rect('t');
    assert.ok(
      near(rtl.x, 84 - 7 * char) && near(rtl.width, 7 * char),
      `past the left, where the line reads right to left: ${JSON.stringify(rtl)}`,
    );
    const one = rect('one');
    assert.ok(near(one.width, char), `one space wide: ${JSON.stringify(one)}`);
    const at = (node as unknown as { abs: { x: number; y: number } }).abs;
    await waitFor(async () => {
      const [r, g, b] = await pixelAt(
        result.ctx,
        Math.round(at.x + one.x + one.width / 2),
        Math.round(at.y + one.y + one.height / 2),
      );
      assert.ok(b > 200 && r < 60 && g < 60, `its background: ${r},${g},${b}`);
    });
  },
);

metric(
  'a space separator a line ends on hangs whichever it is, at a soft wrap, a break or the end, and an ogham space mark goes',
  async () => {
    const open = async (html: string) => {
      const { node } = await render(
        `<style>body{margin:0;font:20px monospace}div{width:max-content}</style>${html}`,
      );
      return view(node);
    };
    const near = (a: number, b: number, what: string) =>
      assert.ok(Math.abs(a - b) < 0.6, `${what}: ${a} against ${b}`);
    const wide = (el: ReturnType<typeof view>, id: string) =>
      boxOf(el, id).width;
    const spaces = ['\u2003', '\u2007', '\u2009', '\u202f', '\u205f', '\u3000'];
    for (const c of [...spaces, '\u1680', '\u2003 \u2009']) {
      const name = [...c].map((x) => x.charCodeAt(0).toString(16)).join(' ');
      const el = await open(
        '<div id="ab">ab</div>' +
          `<div id="br">ab${c}<br>ab</div><div id="end">ab${c}</div>` +
          // in a fallback font too, whose lines are made a piece at a time
          `<div id="far">ab<span style="font-size:30px">b</span>${c}<br>ab</div>` +
          '<div id="abb">ab<span style="font-size:30px">b</span></div>' +
          `<div id="pre" style="white-space:pre">ab${c}</div>` +
          `<div id="mid">ab${c}ab</div>` +
          `<div id="kept" style="white-space:pre">ab${c}ab</div>`,
      );
      near(wide(el, 'br'), wide(el, 'ab'), `${name} before a break`);
      near(wide(el, 'end'), wide(el, 'ab'), `${name} at the end`);
      near(wide(el, 'far'), wide(el, 'abb'), `${name} on a taller line`);
      // and is as wide as it was everywhere else
      assert.ok(wide(el, 'pre') > wide(el, 'ab') + 0.5, `${name} under pre`);
      near(wide(el, 'mid'), wide(el, 'kept'), `${name} in a line`);
      cleanup();
    }
    // a word it is after fits its line without it
    for (const c of ['\u2003', '\u1680']) {
      const el = await open('<p id="w">ab</p>');
      const width = linesOf(el, 'w')[0].width + 2;
      cleanup();
      const wrapped = await open(
        `<p id="w" style="width:${width}px">ab${c}cd</p>`,
      );
      assert.strictEqual(linesOf(wrapped, 'w').length, 2);
      near(linesOf(wrapped, 'w')[0].width, width - 2, 'its first line');
      cleanup();
    }
  },
);

metric(
  'an ideographic space a line ends on hangs, and is its box’s',
  async () => {
    // Other space separators at a line's end hang like white space, kept or
    // collapsed (CSS Text 3, 4.1.3), and an engine hangs a space and a tab
    // alone: `ああ<span>　</span>ああ` in two and a half ems broke
    // after the first あ, the ideographic space taking room. `pre` and
    // `break-spaces` keep it on the line. WPT's
    // trailing-ideographic-space-003 to -016.
    const probe = await render(
      '<style>body{margin:0;font:20px monospace}</style>' +
        '<span id="ab" style="white-space:pre">ab</span>' +
        '<span id="i" style="white-space:pre">　</span>',
    );
    const near = (a: number, b: number) => Math.abs(a - b) < 0.5;
    const rectIn = (el: ReturnType<typeof view>, id: string) =>
      el.elementRect(findById(el.document, id)!)!;
    const ab = rectIn(view(probe.node), 'ab').width;
    const ideographic = rectIn(view(probe.node), 'i').width;
    const space = ab / 2;
    cleanup();
    assert.ok(ideographic > 0, `an ideographic space is ${ideographic} wide`);
    // room for `ab` and half an ideographic space after it
    const width = ab + ideographic / 2;
    const { node } = await render(
      `<style>body{margin:0;font:20px monospace}p{margin:0;width:${width}px}` +
        'span{background:#0000ff}</style>' +
        '<p id="n"><span id="ns">ab<i id="nb">　</i></span>cd</p>' +
        '<p id="w" style="white-space:pre-wrap">ab<span id="wb">　</span>cd</p>' +
        '<p id="l" style="white-space:pre-line">ab<span id="lb">　</span>cd</p>' +
        // the spaces between them hang with them, as one sequence
        '<p id="m">ab<span id="mb">　 　</span>cd</p>' +
        '<p id="k" style="white-space:pre-wrap">ab<span id="kb">　 　 </span>cd</p>' +
        '<p id="b" style="white-space:break-spaces">ab<span>　</span>cd</p>',
    );
    const el = view(node);
    await act();
    for (const [id, box, wide] of [
      ['n', 'nb', ideographic],
      ['w', 'wb', ideographic],
      ['l', 'lb', ideographic],
      ['m', 'mb', 2 * ideographic + space],
      ['k', 'kb', 2 * ideographic + 2 * space],
    ] as const) {
      const lines = linesOf(el, id);
      assert.strictEqual(lines.length, 2, `#${id}: ${lineTextsOf(el, id)}`);
      assert.ok(
        near(lines[0].width, ab),
        `#${id}: the line is \`ab\`, ${lines[0].width} for ${ab}`,
      );
      const hung = rectIn(el, box);
      assert.ok(
        near(hung.x, ab) &&
          near(hung.width, wide) &&
          Math.abs(hung.y - lines[0].y) < 3,
        `#${id}: hung after \`ab\`, its box over it: ${JSON.stringify(hung)}`,
      );
    }
    // and where it is kept, it takes room on its line
    assert.ok(
      linesOf(el, 'b').some((line) => line.width > ab + ideographic - 0.5),
      `break-spaces: ${linesOf(el, 'b').map((line) => line.width)}`,
    );
  },
);

test('text-wrap and white-space-collapse change their halves of white-space', async () => {
  const { node } = await render(
    '<div id="a" style="text-wrap:nowrap"></div>' +
      '<div id="b" style="white-space:pre;text-wrap:wrap"></div>' +
      '<div id="c" style="white-space:nowrap;text-wrap:balance"></div>' +
      '<div id="d" style="white-space:nowrap;text-wrap-style:balance"></div>' +
      '<div id="e" style="white-space:pre-wrap;text-wrap-mode:nowrap"></div>' +
      '<div id="f" style="white-space-collapse:preserve"></div>' +
      '<div id="g" style="white-space:pre;white-space-collapse:collapse"></div>' +
      '<div id="h" style="white-space:break-spaces"></div>' +
      '<div id="i" style="text-wrap:nowrap;text-wrap:nowrap wrap"></div>' +
      '<div style="text-wrap:balance"><p id="j"></p></div>' +
      '<div id="k" style="text-wrap:pretty"></div>' +
      '<div id="l" style="white-space:nowrap;text-wrap-style:pretty"></div>' +
      '<div id="m" style="text-wrap:pretty;text-wrap-style:stable"></div>',
  );
  const el = view(node);
  const style = (id: string) =>
    (
      boxOf(el, id) as unknown as {
        style: { whiteSpace: string; textWrapStyle: string };
      }
    ).style;
  const seen = (id: string) => [style(id).whiteSpace, style(id).textWrapStyle];
  assert.deepStrictEqual(
    seen('a'),
    ['nowrap', 'auto'],
    "Tailwind 4's text-nowrap",
  );
  assert.deepStrictEqual(seen('b'), ['pre-wrap', 'auto']);
  assert.deepStrictEqual(
    seen('c'),
    ['normal', 'balance'],
    'the shorthand wraps',
  );
  assert.deepStrictEqual(
    seen('d'),
    ['nowrap', 'balance'],
    'the longhand does not',
  );
  assert.deepStrictEqual(seen('e'), ['pre', 'auto']);
  assert.deepStrictEqual(seen('f'), ['pre-wrap', 'auto']);
  assert.deepStrictEqual(seen('g'), ['nowrap', 'auto']);
  assert.deepStrictEqual(seen('h'), ['pre-wrap', 'auto']);
  assert.deepStrictEqual(seen('i'), ['nowrap', 'auto'], 'two modes is none');
  assert.deepStrictEqual(seen('j'), ['normal', 'balance'], 'inherited');
  assert.deepStrictEqual(seen('k'), ['normal', 'pretty']);
  assert.deepStrictEqual(seen('l'), ['nowrap', 'pretty']);
  // kept to be read back, and laid out as `auto` is
  assert.deepStrictEqual(seen('m'), ['normal', 'stable']);
});

metric(
  'text-wrap: balance evens a heading out and sets it in the whole width',
  async () => {
    // dropped, and a heading ended on a word of its own
    const heading =
      'Build desktop interfaces in React and ship them to every platform today';
    const { node } = await render(
      '<style>body{margin:0}h2{width:360px;font-size:24px;margin:0}</style>' +
        `<h2 id="ragged">${heading}</h2>` +
        `<h2 id="even" style="text-wrap:balance">${heading}</h2>` +
        `<h2 id="centred" style="text-wrap:balance;text-align:center">${heading}</h2>`,
    );
    const el = view(node);
    const lines = (id: string) =>
      (boxOf(el, id) as unknown as { lines: { x: number; width: number }[] })
        .lines;
    const ragged = lines('ragged');
    const even = lines('even');
    assert.strictEqual(even.length, ragged.length, 'as many lines');
    const spread = (ls: { width: number }[]) =>
      Math.max(...ls.map((l) => l.width)) - Math.min(...ls.map((l) => l.width));
    assert.ok(
      spread(even) < spread(ragged) / 2,
      `${spread(even)} against ${spread(ragged)}`,
    );
    assert.ok(Math.max(...even.map((l) => l.width)) < 360);
    for (const line of lines('centred')) {
      assert.ok(
        Math.abs(line.x - (360 - line.width) / 2) < 1,
        `centred in the whole width: ${line.x}, ${line.width}`,
      );
    }
  },
);

metric(
  'balancing breaks no word the lines as they are keep whole',
  async () => {
    // `overflow-wrap` lets a word be broken that no line holds, and at the
    // width balancing tried the first word was one (WPT's
    // text-wrap-balance-overflow-001)
    const { node } = await render(
      '<style>body{margin:0}p{margin:0;width:15ch;font:20px monospace;' +
        'overflow-wrap:break-word;text-wrap:balance}</style>' +
        '<p id="a">CONTROLLING YOUR BU</p>' +
        '<p id="b">AAAAAAAAAAAAAAAAAAAA BB CC DD EE FF</p>',
    );
    const el = view(node);
    const text = el.textContent();
    const words = (id: string) =>
      linesOf(el, id).map((l) => text.slice(l.textStart, l.textEnd).trim());
    assert.deepStrictEqual(words('a'), ['CONTROLLING', 'YOUR BU']);
    assert.ok(words('b').length > 2, 'a word no line holds is still cut');
  },
);

metric('a paragraph of more than six lines is not balanced', async () => {
  const text = 'Some words of a paragraph that runs on. '.repeat(8);
  const { node } = await render(
    '<style>body{margin:0}p{width:200px;margin:0}</style>' +
      `<p id="a">${text}</p><p id="b" style="text-wrap:balance">${text}</p>`,
  );
  const el = view(node);
  const widths = (id: string) =>
    (boxOf(el, id) as unknown as { lines: { width: number }[] }).lines.map(
      (l) => l.width,
    );
  assert.ok(widths('a').length > 6);
  assert.deepStrictEqual(widths('b'), widths('a'));
});

metric(
  "a paragraph whose spaces are kept, its own or a span's, is not balanced",
  async () => {
    // Chromium's bisect, which balances, is off where kept spaces hang or not
    // by where a line ends (WebVTT's white-space_pre-wrap_wrapped)
    const heading =
      'Build desktop interfaces in React and ship them to every platform today';
    const { node } = await render(
      '<style>body{margin:0}h2{width:360px;font-size:24px;margin:0}</style>' +
        `<h2 id="ragged">${heading}</h2>` +
        `<h2 id="own" style="text-wrap:balance;white-space:pre-wrap">${heading}</h2>` +
        `<h2 id="span" style="text-wrap:balance"><span style="white-space:pre-wrap">${heading}</span></h2>`,
    );
    const el = view(node);
    const widths = (id: string) =>
      (boxOf(el, id) as unknown as { lines: { width: number }[] }).lines.map(
        (l) => Math.round(l.width),
      );
    assert.ok(widths('ragged').length > 1);
    assert.deepStrictEqual(widths('own'), widths('ragged'));
    assert.deepStrictEqual(widths('span'), widths('ragged'));
  },
);

// `text-wrap: pretty` is Chrome's: its score line breaker, over a
// paragraph's last four lines, where they end on a short word alone. Each
// paragraph below is set in a box as wide as all but its last word on one
// line, so that word ends `auto`'s lines alone in whatever face the
// harness has; every one was checked against Chrome in Arial.
const PRETTY_HEAD = 'Quiet rivers carry small boats past the old mill';

/** How wide a text is set on one line, to the pixel above. */
async function oneLineWidth(head: string, style = ''): Promise<number> {
  const probe = await render(
    `<p id="m" style="margin:0;white-space:nowrap;${style}">${head}</p>`,
    900,
  );
  const [line] = linesOf(view(probe.node), 'm');
  const width = Math.ceil(line.x + line.width);
  await probe.result.unmount();
  return width;
}

const trimmed = (lines: string[]): string[] => lines.map((line) => line.trim());

metric(
  "text-wrap: pretty draws a paragraph's last word back off a line of its own",
  async () => {
    const width = await oneLineWidth(PRETTY_HEAD);
    const p = (id: string, style: string, tail = ' today.') =>
      `<p id="${id}" style="width:${width}px;${style}">${PRETTY_HEAD}${tail}</p>`;
    const { node } = await render(
      '<style>body{margin:0}p{margin:0}</style>' +
        p('auto', '') +
        p('pretty', 'text-wrap:pretty') +
        p('longhand', 'text-wrap-style:pretty') +
        // a last line of two words has a place to break in it: left
        p('two', 'text-wrap:pretty', ' at dawn.'),
      width + 20,
    );
    const el = view(node);
    assert.deepStrictEqual(trimmed(lineTextsOf(el, 'auto')), [
      PRETTY_HEAD,
      'today.',
    ]);
    const pretty = [
      'Quiet rivers carry small boats past the old',
      'mill today.',
    ];
    assert.deepStrictEqual(trimmed(lineTextsOf(el, 'pretty')), pretty);
    assert.deepStrictEqual(trimmed(lineTextsOf(el, 'longhand')), pretty);
    assert.deepStrictEqual(trimmed(lineTextsOf(el, 'two')), [
      PRETTY_HEAD,
      'at dawn.',
    ]);
    for (const line of linesOf(el, 'pretty')) assert.ok(line.width <= width);
    // the line separator the break is asked for with is in the layout's
    // text, and in none of the document's
    assert.ok(!el.textContent().includes('\u2028'));
  },
);

metric(
  'text-wrap: pretty breaks lines made a piece at a time, with edges, justified and after a <br>',
  async () => {
    // the break asked for straight after it, where the line has to know it
    // may break between the box's text and the text after
    const em =
      'Quiet rivers carry small boats past the <em style="font-size:20px;line-height:30px">old</em> mill';
    const span =
      'Quiet rivers carry <span style="padding:0 6px;background:#eee">small boats</span> past the old mill';
    const cases: [string, string, string, string][] = [
      // an inline box in a font and a line height of its own: a line at a
      // time, laid out again with the breaks asked for
      ['em', em, '', ' today.'],
      // the edges of an inline box, as spacers in one layout
      ['span', span, '', ' today.'],
      // a first line that is not as wide as the rest
      ['indent', PRETTY_HEAD, 'text-indent:24px;', ' today.'],
      // still justified, a line separator being no forced break
      ['justify', PRETTY_HEAD, 'text-align:justify;', ' today.'],
    ];
    let source = '<style>body{margin:0}p{margin:0}</style>';
    const widths = new Map<string, number>();
    for (const [id, head, style, tail] of cases) {
      const width = await oneLineWidth(head, style);
      widths.set(id, width);
      source +=
        `<p id="${id}" style="width:${width}px;${style}text-wrap:pretty">` +
        `${head}${tail}</p>`;
    }
    const brWidth = await oneLineWidth(PRETTY_HEAD);
    source +=
      `<p id="br" style="width:${brWidth}px;text-wrap:pretty">` +
      `Before the turn<br>${PRETTY_HEAD} today.</p>`;
    const { node } = await render(source, 420);
    const el = view(node);
    for (const [id] of cases) {
      assert.deepStrictEqual(
        trimmed(lineTextsOf(el, id)),
        ['Quiet rivers carry small boats past the old', 'mill today.'],
        id,
      );
    }
    const [first] = linesOf(el, 'justify');
    assert.ok(
      Math.abs(first.width - widths.get('justify')!) < 1,
      `the first line fills its box: ${first.width}`,
    );
    assert.deepStrictEqual(trimmed(lineTextsOf(el, 'br')), [
      'Before the turn',
      'Quiet rivers carry small boats past the old',
      'mill today.',
    ]);
  },
);

metric(
  'text-wrap: pretty breaks lines made a piece at a time where it breaks them made in one layout',
  async () => {
    // An inline box with a line height of its own has its lines made a
    // piece at a time and made again with the breaks asked for; it moves
    // no break, so each paragraph breaks as it does without it. Eighty of
    // them, so that some ask for a break at the box's either end, where a
    // line made a piece at a time has to know that a line separator ends
    // it, and that the text after one is no part of the box's last word.
    const words =
      'the quick brown fox jumps over a lazy dog while seven wizards quietly hex every jovial bank clerk and nobody notices because the river keeps running'.split(
        ' ',
      );
    let seed = 7;
    const next = (): number =>
      (seed = (seed * 48271) % 2147483647) / 2147483647;
    const cases: { text: string[]; at: number; width: number }[] = [];
    for (let i = 0; i < 80; i += 1) {
      const n = 10 + Math.floor(next() * 30);
      const text = Array.from(
        { length: n },
        () => words[Math.floor(next() * words.length)],
      );
      cases.push({
        text,
        at: 2 + Math.floor(next() * (n - 4)),
        width: 150 + Math.floor(next() * 200),
      });
    }
    const source = (style: string): string =>
      '<style>body{margin:0}p{margin:0;text-wrap:pretty}em{font-style:normal}</style>' +
      cases
        .map(
          ({ text, at, width }, i) =>
            `<p id="p${i}" style="width:${width}px">` +
            `${text.slice(0, at).join(' ')} <em style="${style}">` +
            `${text[at]}</em> ${text.slice(at + 1).join(' ')}.</p>`,
        )
        .join('');
    const lines = async (style: string): Promise<string[][]> => {
      const { node, result } = await render(source(style), 400);
      const el = view(node);
      const out = cases.map((_, i) => trimmed(lineTextsOf(el, `p${i}`)));
      await result.unmount();
      return out;
    };
    const oneLayout = await lines('');
    const pieceAtATime = await lines('line-height:30px');
    oneLayout.forEach((expected, i) =>
      assert.deepStrictEqual(pieceAtATime[i], expected, `p${i}`),
    );
  },
);

metric(
  'text-wrap: pretty leaves a paragraph with a box that clones its decorations, or a ::first-line',
  async () => {
    // Blink's line breaker turns the score off where it meets a box that
    // clones (the inline `<code>` of many a blog), and a block with a
    // first line styled apart is none it scores
    const clone =
      'Quiet rivers carry <code style="font:inherit;padding:0 6px;box-decoration-break:clone">small boats</code> past the old mill';
    const cloneWidth = await oneLineWidth(clone);
    const width = await oneLineWidth(PRETTY_HEAD);
    const { node } = await render(
      '<style>body{margin:0}p{margin:0;text-wrap:pretty}' +
        '#first::first-line{color:red}</style>' +
        `<p id="clone" style="width:${cloneWidth}px">${clone} today.</p>` +
        `<p id="first" style="width:${width}px">${PRETTY_HEAD} today.</p>`,
      Math.max(cloneWidth, width) + 20,
    );
    for (const id of ['clone', 'first']) {
      assert.deepStrictEqual(
        trimmed(lineTextsOf(view(node), id)),
        [PRETTY_HEAD, 'today.'],
        id,
      );
    }
  },
);

metric('text-wrap: pretty breaks alike at any display scale', async () => {
  // The lengths are device pixels, and Blink's scores are in proportion to
  // its zoom, so the same breaks win at any scale. A word as wide as this
  // one moved off the first line leaves it short by about as much as an
  // orphan costs: left in device pixels at 2x, the move costs four times
  // that, and the orphan stays.
  const head = 'Quiet rivers carry incomprehensibilities';
  const width = await oneLineWidth(head);
  const { node } = await render2x(
    `<p id="p" style="margin:0;width:${width}px;text-wrap:pretty">` +
      `${head} today.</p>`,
    width + 20,
  );
  assert.deepStrictEqual(trimmed(lineTextsOf(view(node), 'p')), [
    'Quiet rivers carry',
    'incomprehensibilities today.',
  ]);
});

/** The scoring alone, over text set ten pixels a character and broken at
 *  its spaces: greedy lines, the separators `text-wrap: pretty` asks for,
 *  and the lines those make. */
const CHAR = 10;

function greedyLines(text: string, width: number): PrettyLine[] {
  const lines: PrettyLine[] = [];
  let start = 0;
  let end = 0;
  for (let at = 0; at <= text.length; at += 1) {
    const c = text[at];
    if (at < text.length && c !== ' ' && c !== '\n' && c !== '\u2028') {
      continue;
    }
    // a word ends at `at`: on this line, or the next
    if ((at - start) * CHAR > width && end > start) {
      lines.push({ start, end: end + 1, width: (end - start) * CHAR });
      start = end + 1;
    }
    end = at;
    if (at < text.length && c !== ' ') {
      lines.push({ start, end: at + 1, width: (at - start) * CHAR });
      start = end = at + 1;
    }
  }
  if (start < text.length) {
    lines.push({
      start,
      end: text.length,
      width: (text.length - start) * CHAR,
    });
  }
  return lines;
}

function prettyText(
  text: string,
  width: number,
  setting: Partial<PrettySetting> = {},
  runs = [{ text }],
): { separators: number[] | null; lines: string[] } {
  const scale = setting.zoom ?? 1;
  const separators = prettyBreaks(
    text,
    runs,
    greedyLines(text, width).map((line) => ({
      ...line,
      width: line.width * scale,
    })),
    {
      width: width * scale,
      fontSize: 16 * scale,
      justified: false,
      zoom: 1,
      cuts: false,
      ...setting,
    },
    (offsets) => offsets.map((at) => (at - offsets[0]) * CHAR * scale),
  );
  const chars = text.split('');
  for (const at of separators ?? []) chars[at] = '\u2028';
  const broken = chars.join('');
  return {
    separators,
    lines: greedyLines(broken, width).map((line) =>
      broken.slice(line.start, line.end).replace(/[ \n\u2028]$/, ''),
    ),
  };
}

test("text-wrap: pretty's scoring takes a short last word's place in the lines before", () => {
  // 'aaaa bbbb cccc dddd' is 190: the greedy lines end on 'ee' alone, and
  // the line before it 50 short costs less than the orphan
  assert.deepStrictEqual(prettyText('aaaa bbbb cccc dddd ee', 190).lines, [
    'aaaa bbbb cccc',
    'dddd ee',
  ]);
  // a last line with a place to break in it, or as long as a third of
  // the line, is left
  assert.strictEqual(
    prettyText('aaaa bbbb cccc dddd e f', 190).separators,
    null,
  );
  assert.strictEqual(
    prettyText('aaaa bbbb cccc dddd gggggggg', 190).separators,
    null,
  );
  // fewer than three places to break in the lines: nothing to choose
  assert.strictEqual(
    prettyText('aaaaaaaa bbbbbbbbbb cc', 190).separators,
    null,
  );
  // each paragraph a forced break ends is scored on its own
  assert.deepStrictEqual(
    prettyText('aaaa bbbb cccc dddd ee\naaaa bbbb cccc dddd ee', 190).lines,
    ['aaaa bbbb cccc', 'dddd ee', 'aaaa bbbb cccc', 'dddd ee'],
  );
  // and the same breaks win at twice the size, the scores scaled by zoom:
  // a line left 190 short costs less than the orphan, and at 2x, unzoomed,
  // it would cost more
  const wide = 'aaaa bbbb cccccccccccccccccc ee';
  assert.deepStrictEqual(prettyText(wide, 280).lines, [
    'aaaa bbbb',
    'cccccccccccccccccc ee',
  ]);
  assert.deepStrictEqual(
    prettyText(wide, 280, { zoom: 2 }).separators,
    prettyText(wide, 280).separators,
  );
});

test('text-wrap: pretty reconsiders the last four lines of a paragraph, and no more', () => {
  // six lines whose breaks would all move, scored whole: the first two
  // are out of reach, and keep theirs
  const text =
    'aaaa b cc dd eeee f ggggg hhhh iiiii jjjjjj k l mmmmmmm nnnn zz';
  const greedy = greedyLines(text, 130);
  assert.strictEqual(greedy.length, 6);
  const { separators, lines } = prettyText(text, 130);
  assert.ok(separators);
  for (const at of separators) {
    assert.ok(at >= greedy[2].start, `${at} is in the last four lines`);
  }
  assert.strictEqual(lines.length, 6, 'as many lines');
  assert.deepStrictEqual(lines.slice(0, 2), ['aaaa b cc dd', 'eeee f ggggg']);
  assert.notStrictEqual(lines[5], 'zz');
});

test('text-wrap: pretty breaks where Chrome would, and asks for no break it cannot make', () => {
  // Blink's table keeps the two sides of a slash between letters
  // together, where UAX #14 breaks after it: the slash is no candidate,
  // and the break goes before the word
  assert.deepStrictEqual(prettyText('aaaa bbbb cccc/dddd ee', 190).lines, [
    'aaaa bbbb',
    'cccc/dddd ee',
  ]);
  // after a hyphen it may break, and that is where the lines score best —
  // but a break is asked for with a separator in place of a space, and a
  // hyphen has none: the greedy lines stand
  assert.strictEqual(
    prettyText('aaaa bbbb cccc-dddd ee', 190).separators,
    null,
  );
  // where the hyphen is a `nowrap` element's, it is no place to break,
  // as ntk breaks there none, and the element goes down whole
  const text = 'aaaa bbbb cccc-dddd ee';
  const runs = [
    { text: 'aaaa bbbb ' },
    { text: 'cccc-dddd', nowrap: {} },
    { text: ' ee' },
  ];
  assert.deepStrictEqual(prettyText(text, 190, {}, runs).lines, [
    'aaaa bbbb',
    'cccc-dddd ee',
  ]);
});

test('text-wrap: pretty leaves a paragraph a word was cut to fit a line of', () => {
  // seven lines, the first of them cut inside a word where `overflow-wrap`
  // let it be: Blink scores none of a paragraph a line overflowed in,
  // however far from its end
  const text = 'aaaa bbbb cccc dddd '.repeat(6) + 'ee';
  const lines = greedyLines(text, 190);
  lines[0] = { ...lines[0], end: 17, width: 170 };
  lines[1] = { ...lines[1], start: 17 };
  const score = (cuts: boolean) =>
    prettyBreaks(
      text,
      [{ text }],
      lines,
      { width: 190, fontSize: 16, justified: false, zoom: 1, cuts },
      (offsets) => offsets.map((at) => (at - offsets[0]) * CHAR),
    );
  assert.strictEqual(score(true), null);
  // where no word may be cut, a line ending inside one is out of sight
  // of the last four
  assert.ok(score(false));
});

test("a computed style reads line-clamp's longhands and shorthands, and the flow-relative overflow", async () => {
  // CSS Overflow 4, 5.1 to 5.4: `max-lines`, `block-ellipsis` (inherited)
  // and `continue`, and `line-clamp` and `-webkit-line-clamp` composed from
  // them (WPT's css-overflow/inheritance, parsing/webkit-line-clamp-computed
  // and overflow-shorthand-002)
  const { node } = await render(
    '<div id="p" style="block-ellipsis:&quot;-&quot;">' +
      '<p id="a">a</p></div>' +
      '<p id="b" style="-webkit-line-clamp:2">b</p>' +
      '<p id="c" style="-webkit-line-clamp:2;continue:collapse">c</p>' +
      '<p id="d" style="line-clamp:3 auto no-ellipsis">d</p>' +
      '<p id="e" style="line-clamp:ellipsis">e</p>' +
      '<p id="f" style="max-lines:4">f</p>' +
      '<p id="g" style="overflow:visible clip;writing-mode:vertical-lr">g</p>',
  );
  const el = view(node);
  const read = (id: string, name: string) =>
    el.computedStyle(findById(el.document, id)!)![name];
  const each = (id: string, names: string[]) => names.map((n) => read(id, n));
  const clamp = [
    'max-lines',
    'block-ellipsis',
    'continue',
    'line-clamp',
    '-webkit-line-clamp',
  ];
  assert.deepStrictEqual(each('p', clamp), ['auto', '"-"', 'normal', '', '']);
  assert.strictEqual(read('a', 'block-ellipsis'), '"-"', 'inherited');
  assert.deepStrictEqual(each('b', clamp), [
    '2',
    'ellipsis',
    '-webkit-legacy',
    '2 -webkit-legacy',
    '2',
  ]);
  assert.strictEqual(read('c', '-webkit-line-clamp'), '');
  assert.strictEqual(read('c', 'line-clamp'), '2');
  assert.deepStrictEqual(each('d', clamp).slice(0, 4), [
    '3 auto',
    'no-ellipsis',
    'collapse',
    '3 auto no-ellipsis',
  ]);
  assert.strictEqual(read('e', 'line-clamp'), 'auto');
  assert.strictEqual(read('e', 'max-lines'), 'auto');
  assert.strictEqual(read('f', 'max-lines'), '4');
  assert.strictEqual(read('f', 'line-clamp'), '');
  assert.deepStrictEqual(
    each('g', [
      'overflow-x',
      'overflow-y',
      'overflow-inline',
      'overflow-block',
    ]),
    ['visible', 'clip', 'clip', 'visible'],
  );
  // every longhand initial; and an ellipsis inherited is no `none`
  assert.strictEqual(read('g', 'line-clamp'), 'none');
  assert.strictEqual(read('g', '-webkit-line-clamp'), 'none');
  assert.strictEqual(read('a', 'line-clamp'), '');
});

test('line-clamp and text-overflow are read', async () => {
  const box = 'display:-webkit-box;-webkit-box-orient:vertical;';
  const { node } = await render(
    `<p id="a" style="${box}-webkit-line-clamp:2">a</p>` +
      '<p id="b" style="line-clamp:3;line-clamp:none">b</p>' +
      `<p id="c" style="${box}-webkit-line-clamp:2;-webkit-line-clamp:0">c</p>` +
      '<p id="d" style="text-overflow:ellipsis">d</p>' +
      '<p id="e" style="text-overflow:clip ellipsis">e</p>' +
      '<p id="f" style="text-overflow:ellipsis;text-overflow:fade">f</p>' +
      // `-webkit-line-clamp` clamps a vertical `-webkit-box` only, as it
      // does in a browser, and `line-clamp` a block container
      '<p id="g" style="-webkit-line-clamp:2">g</p>' +
      '<p id="h" style="display:-webkit-box;-webkit-line-clamp:2">h</p>' +
      '<p id="i" style="line-clamp:3">i</p>' +
      '<p id="j" style="line-clamp:auto">j</p>' +
      '<p id="k" style="display:flex;line-clamp:3">k</p>' +
      '<p id="l" style="line-clamp:3;columns:2">l</p>',
  );
  const el = view(node);
  const style = (id: string) =>
    (
      boxOf(el, id) as unknown as {
        style: {
          lineClamp: number | null;
          textOverflow: string;
          display: string;
          flowRoot: boolean;
          flexDirection: string;
        };
      }
    ).style;
  assert.strictEqual(style('a').lineClamp, 2);
  // a block of a formatting context of its own
  assert.strictEqual(style('a').display, 'block');
  assert.strictEqual(style('a').flowRoot, true);
  assert.strictEqual(style('b').lineClamp, null);
  // nought is no clamp, and the one before stands
  assert.strictEqual(style('c').lineClamp, 2);
  assert.strictEqual(style('g').lineClamp, null);
  // a `-webkit-box` that does not clamp vertically is a flex row
  assert.strictEqual(style('h').lineClamp, null);
  assert.strictEqual(style('h').display, 'flex');
  assert.strictEqual(style('h').flexDirection, 'row');
  assert.strictEqual(style('i').lineClamp, 3);
  assert.strictEqual(style('j').lineClamp, Infinity);
  assert.strictEqual(style('k').lineClamp, null);
  assert.strictEqual(style('l').lineClamp, null, 'not a multicol container');
  assert.strictEqual(style('d').textOverflow, 'ellipsis');
  // the two values CSS Overflow 3 has are Firefox's alone: Chrome refuses
  // them whole
  assert.strictEqual(style('e').textOverflow, 'clip');
  assert.strictEqual(style('f').textOverflow, 'ellipsis');
});

metric(
  'a clamped block shows its first lines, the last cut with an ellipsis',
  async () => {
    // Tailwind's line-clamp-2: a card's description, however long, two
    // lines tall
    const text =
      'Boost your conversion rate with a layout that keeps every card the ' +
      'same height, however long its description runs on and on and on.';
    const { node } = await render(
      '<style>body{margin:0} p{margin:0;width:160px;line-height:20px}</style>' +
        `<p id="a" style="overflow:hidden;display:-webkit-box;` +
        `-webkit-box-orient:vertical;-webkit-line-clamp:2">${text}</p>` +
        `<p id="b">${text}</p>` +
        // one that is shorter than its clamp is all there
        `<p id="c" style="-webkit-line-clamp:2">Short.</p>`,
    );
    const el = view(node);
    const clamped = linesOf(el, 'a');
    assert.strictEqual(clamped.length, 2);
    assert.strictEqual(boxOf(el, 'a').height, 40);
    assert.ok(linesOf(el, 'b').length > 2, 'the text is longer than two');
    assert.strictEqual(lastRunText(clamped[1]), '\u2026', 'with its ellipsis');
    assert.strictEqual(linesOf(el, 'c').length, 1);
  },
);

/** The text of a line's last run, where the engine hands its span back. */
function lastRunText(line: PlacedLine): string | undefined {
  const text = line.texts[line.texts.length - 1];
  const layout = text.layout as unknown as {
    lines: { runs: { span?: { text: string } }[] }[];
  };
  const runs = layout.lines[text.layoutLine].runs;
  return runs[runs.length - 1]?.span?.text;
}

metric(
  'a clamp counts the lines of its blocks, and hides what is past them',
  async () => {
    // CSS Overflow 4, 5.3.1: Tailwind's `line-clamp-3` on a card whose
    // text is in paragraphs counts through them, and the paragraph after
    // the third line is not drawn, nor any of its height
    const { node } = await render(
      '<style>body{margin:0} p{margin:0} div{width:160px;' +
        'line-height:20px}</style>' +
        '<div id="card" style="overflow:hidden;display:-webkit-box;' +
        '-webkit-box-orient:vertical;-webkit-line-clamp:3">' +
        '<p id="a">One line.</p>' +
        '<p id="b">Boost your conversion rate with a layout that keeps ' +
        'every card the same height.</p>' +
        '<p id="c" style="background:#ff0000">Hidden.</p></div>' +
        '<div id="after">After.</div>',
    );
    const el = view(node);
    assert.strictEqual(linesOf(el, 'a').length, 1);
    const b = linesOf(el, 'b');
    assert.strictEqual(b.length, 2, 'two of its lines left');
    assert.strictEqual(lastRunText(b[1]), '\u2026');
    assert.strictEqual(boxOf(el, 'card').height, 60, 'three lines tall');
    assert.strictEqual(boxOf(el, 'after').y, 60, 'and nothing below them');
    const fills = await fillsOf(el);
    assert.ok(
      !fills.some((f) => f.style === parseColor('#ff0000')),
      'the paragraph past the clamp point is invisible',
    );
  },
);

metric(
  'a clamp sees what follows its last line past an empty block, on new boxes as on laid ones',
  async () => {
    // Whether more follows is read from the margins of the empty block
    // after the line, which no layout had resolved yet: on new boxes nothing
    // did, so the line was not cut, and laid out again it was
    const { node } = await render(
      '<style>body{margin:0} div{width:160px;line-height:20px}' +
        ' p{margin:4px 0}</style>' +
        '<div id="a" style="line-clamp:2"><div>One.</div>Two.<p></p>' +
        '<div>Three.</div></div>',
    );
    const el = view(node);
    const check = (when: string): void => {
      assert.strictEqual(boxOf(el, 'a').height, 40, when);
      assert.strictEqual(lastRunText(linesOf(el, 'a')[1]), '\u2026', when);
    };
    check('on new boxes');
    (el as unknown as { _invalidate(stale: number): void })._invalidate(1);
    await act();
    check('laid out again');
  },
);

metric(
  'what a clamp hides keeps no width a probe at no limit gave it, so the document stays as wide as what shows',
  async () => {
    // A flex item's clamp is probed at no limit, where nothing is past it,
    // and then laid out, where the inline-block is and is not laid out
    // again: its line kept an infinite width, which the document reached
    // to where anything else was wider than the window, and a window of an
    // infinite width crashed as it was painted
    const { node } = await render(
      '<style>body{margin:0} p{margin:0;width:200px;line-height:20px}' +
        '</style><div style="display:flex"><div style="line-clamp:1">' +
        '<p>one two three four five six seven eight nine ten</p>' +
        '<span style="display:inline-block">x</span></div></div>' +
        '<div style="width:400px">wider</div>',
      320,
    );
    const el = view(node) as unknown as { _documentWidth: number };
    assert.strictEqual(el._documentWidth, 400);
  },
);

metric(
  'a clamp ends its last line in an ellipsis at a word, and only where more follows',
  async () => {
    // The ellipsis takes room on the line, and the words that do not fit
    // beside it go to the lines the clamp hides (CSS Overflow 4, 4.2): the
    // engine's own ellipsis, the one `text-overflow` asks for, cut inside
    // the last word. A clamp that shows every line shows no ellipsis, and
    // one that falls just after a block's lines, a block after it, does.
    const { node } = await render(
      '<style>body{margin:0} p{margin:0;width:160px;line-height:20px}' +
        '</style>' +
        '<p id="a" style="line-clamp:2">Boost your conversion rate with ' +
        'a layout that keeps uncharacteristically long words.</p>' +
        '<div style="line-clamp:2"><p id="b">Exactly one line.</p>' +
        '<p id="c">And one more.</p><p>Hidden.</p></div>' +
        '<div style="line-clamp:2"><p id="d">One line.</p>' +
        '<p id="e">And the last.</p></div>',
    );
    const el = view(node);
    const [, last] = linesOf(el, 'a');
    assert.strictEqual(lastRunText(last), '\u2026');
    assert.ok(last.width <= 160, `within the box: ${last.width}`);
    const text = last.texts
      .map((t) => {
        const layout = t.layout as unknown as {
          lines: { runs: { span?: { text: string } }[] }[];
        };
        return layout.lines[t.layoutLine].runs
          .map((r) => r.span?.text ?? '')
          .join('');
      })
      .join('');
    assert.ok(/\s\S+\u2026$/.test(text), `whole words before it: ${text}`);
    assert.ok(!/uncharacteri\u2026/.test(text), text);
    assert.notStrictEqual(lastRunText(linesOf(el, 'b')[0]), '\u2026');
    assert.strictEqual(lastRunText(linesOf(el, 'c')[0]), '\u2026');
    assert.notStrictEqual(lastRunText(linesOf(el, 'e')[0]), '\u2026');
  },
);

metric(
  'a clamped line that its words and the ellipsis fill exactly keeps them both',
  async () => {
    // A line is fitted in items, each rounded up to a 64th of a pixel: a
    // box 14ch wide holds 13ch of text and a 1ch ellipsis, where the
    // ellipsis's own rounding took the line a hair past the box, and the
    // last word went with the ellipsis to the hidden lines (WPT's
    // `block-ellipsis-bidi-002`)
    const { node } = await render(
      '<style>body{margin:0} p{margin:0;width:14ch;line-height:20px;' +
        'font:13px monospace;line-clamp:2}</style>' +
        '<p id="a">Story time:<br>"abcd efghijk lmn opq</p>',
    );
    const el = view(node);
    const lines = linesOf(el, 'a');
    assert.strictEqual(lines.length, 2);
    const last = lines[1];
    assert.strictEqual(lastRunText(last), '\u2026');
    const text = last.texts
      .map((t) => {
        const layout = t.layout as unknown as {
          lines: { runs: { span?: { text: string } }[] }[];
        };
        return layout.lines[t.layoutLine].runs
          .map((r) => r.span?.text ?? '')
          .join('');
      })
      .join('');
    assert.ok(text.includes('efghijk'), `its last word: ${text}`);
  },
);

metric(
  'a clamped line is justified with its ellipsis, but for one a break ends',
  async () => {
    // the line wraps, with more of the paragraph after it, so it is no last
    // line (CSS Text 3, 6.3; WPT's `block-ellipsis-032`)
    const words = 'one two three four five six seven eight nine ten eleven';
    const { node } = await render(
      '<style>body{margin:0} p{margin:0;width:150px;line-clamp:2;' +
        'text-align:justify}</style>' +
        `<p id="a">${words} ${words} ${words}</p>` +
        `<p id="b">${words.slice(0, 20)}<br>two three<br>${words}</p>`,
    );
    const el = view(node);
    const a = linesOf(el, 'a');
    assert.strictEqual(a.length, 2);
    for (const line of a) {
      assert.ok(Math.abs(line.width - 150) < 0.5, `fills: ${line.width}`);
    }
    assert.strictEqual(lastRunText(a[1]), '\u2026');
    assert.ok(linesOf(el, 'b')[1].width < 140, 'ended by a break');
  },
);

metric(
  'a clamp ends in its ellipsis where an inline box with a border is on its lines',
  async () => {
    // a paragraph whose inline boxes' edges are spacers in its one layout
    // was cut at the clamp with no ellipsis at all (WPT's
    // `block-ellipsis-004` to `-006`)
    const { node } = await render(
      '<style>body{margin:0} #a{line-clamp:3;width:200px}' +
        ' span{border:2px solid blue;font-size:1.5em}</style>' +
        '<div id="a">Line 1<br>Line 2<br><span>Line 3</span><br>Line 4</div>',
    );
    const lines = linesOf(view(node), 'a');
    assert.strictEqual(lines.length, 3);
    assert.strictEqual(lastRunText(lines[2]), '\u2026');
  },
);

metric(
  "a clamp leaves a box's min-content and max-content widths as they were",
  async () => {
    // CSS Overflow 4, 5.3.1: the clamp hides lines and puts an ellipsis on
    // the last it keeps, and neither is part of how wide the content is
    // (WPT's `line-clamp-intrinsic-size-001` to `-004`)
    const lines = 'ab<br>abc<br>abcdefghij<br>abcdefghijklmnop<br>a';
    const { node } = await render(
      '<style>body{margin:0} div{line-height:20px}</style>' +
        `<div id="a" style="width:max-content">${lines}</div>` +
        `<div id="b" style="width:max-content;line-clamp:3">${lines}</div>` +
        `<div id="c" style="width:min-content">${lines}</div>` +
        `<div id="d" style="width:min-content;line-clamp:2">${lines}</div>`,
    );
    const el = view(node);
    assert.strictEqual(boxOf(el, 'b').width, boxOf(el, 'a').width, 'max');
    assert.strictEqual(boxOf(el, 'd').width, boxOf(el, 'c').width, 'min');
  },
);

metric(
  'a positioned box in a box a clamp hides is drawn where what it is placed against is not hidden',
  async () => {
    // CSS Overflow 4, 5.3.1: an absolutely positioned box past the clamp
    // point is hidden only where its containing block is: one in a block or
    // a float the clamp hides, placed against the clamp container, is
    // drawn, and the block and the float are not (WPT's
    // `line-clamp-with-abspos-025` and `-026`)
    const { node } = await render(
      '<style>body{margin:0} .c{line-clamp:2;position:relative;' +
        'line-height:20px;white-space:pre} .a{position:absolute;left:0;' +
        'top:0;width:20px;height:20px;background:#00aa00}' +
        ' .b{background:#ff0000} .f{float:left;width:30px;height:30px;' +
        'background:#ff0000}</style>' +
        '<div class="c">one\ntwo\n<div class="b">three<div class="a">' +
        '</div></div></div>' +
        '<div class="c">one\ntwo\n<div class="f"><div class="a"></div>' +
        '</div>three</div>',
    );
    const fills = await fillsOf(view(node));
    const shown = fills.filter(
      (f) => f.style === '#00aa00' && f.w === 20 && f.h === 20,
    );
    assert.strictEqual(shown.length, 2, 'both drawn');
    assert.strictEqual(
      fills.filter((f) => f.style === '#ff0000').length,
      0,
      'and neither box they are in',
    );
  },
);

metric(
  'a positioned box that escapes a faded box a clamp hides is faded with it',
  async () => {
    // the hidden block's opacity makes a group of what it holds, and what
    // escapes the clamp is still in it, as Chromium draws it
    const { result } = await render(
      '<style>body{margin:0;background:#ffffff} .c{line-clamp:2;' +
        'position:relative;line-height:20px;white-space:pre}' +
        ' .h{opacity:0.5} .a{position:absolute;left:100px;top:0;' +
        'width:20px;height:20px;background:#00aa00}</style>' +
        '<div class="c">one\ntwo\n<div class="h">three<div class="a">' +
        '</div></div></div>',
    );
    const [r, g, b] = await pixelsIn(result.ctx, {
      x: 110,
      y: 10,
      width: 1,
      height: 1,
    });
    // green at half over white
    assert.ok(Math.abs(r - 128) < 8 && Math.abs(g - 212) < 8, `${r} ${g} ${b}`);
    assert.ok(Math.abs(b - 128) < 8, `${r} ${g} ${b}`);
  },
);

metric(
  'a positioned box placed against an inline box a clamp drops is hidden with it',
  async () => {
    // CSS Overflow 4, 5.3.1: an absolutely positioned box past the clamp
    // point is hidden where its containing block is, and an inline box all
    // of whose text the clamp drops is past it (WPT's
    // `line-clamp-with-abspos-015`), where one whose text starts on a line
    // the clamp keeps is not
    const { node } = await render(
      '<style>body{margin:0} .c{line-clamp:2;line-height:20px;' +
        'white-space:pre} .r{position:relative} .a{position:absolute;' +
        'left:0;top:0;width:20px;height:20px}' +
        ' #gone{background:#ff0000} #kept{background:#00aa00}</style>' +
        '<div class="c">one\ntwo\n<span class="r"><i class="a" id="gone">' +
        '</i>three</span></div>' +
        '<div class="c">one\n<span class="r"><i class="a" id="kept"></i>' +
        'two</span>\nthree</div>',
    );
    const fills = await fillsOf(view(node));
    const of = (color: string) =>
      fills.filter((f) => f.style === color && f.w === 20 && f.h === 20);
    assert.strictEqual(of('#ff0000').length, 0, 'hidden');
    assert.strictEqual(of('#00aa00').length, 1, 'shown');
  },
);

metric(
  'a clamp ends in the string it names, and a line laid out a piece at a time takes it too',
  async () => {
    // CSS Overflow 4, 5.4: `line-clamp: 2 "…more"` draws its string where
    // the ellipsis would be; a block whose lines are laid out a piece at a
    // time — an inline-block on one — had no ellipsis at all; and a last
    // line whose one word is too wide to leave the ellipsis room is
    // displaced whole, the ellipsis alone on it (WPT's `block-ellipsis-025`)
    const words =
      'Boost your conversion rate with a layout that keeps cards even.';
    const { node } = await render(
      '<style>body{margin:0} p{margin:0;width:160px;line-height:20px;' +
        'font:16px monospace}</style>' +
        `<p id="a" style="line-clamp:2 ' more'">${words} ${words}</p>` +
        `<p id="b" style="line-clamp:2">${words} ` +
        '<span style="display:inline-block;width:10px;height:10px"></span> ' +
        `${words}</p>` +
        '<p id="c" style="line-clamp:1;width:80px">' +
        'Supercalifragilistic and more</p>',
    );
    const el = view(node);
    const a = linesOf(el, 'a');
    assert.strictEqual(a.length, 2);
    // drawn with no-break spaces, which hold it on one line
    assert.strictEqual(lastRunText(a[1])?.replace(/\u00a0/g, ' '), ' more');
    assert.ok(a[1].width <= 160 + 0.01, `within the box: ${a[1].width}`);
    const b = linesOf(el, 'b');
    assert.strictEqual(b.length, 2);
    assert.strictEqual(lastRunText(b[1]), '\u2026');
    const [c] = linesOf(el, 'c');
    assert.strictEqual(lastRunText(c), '\u2026');
    assert.strictEqual(c.texts.length, 1, 'the ellipsis alone');
  },
);

metric(
  '-webkit-line-clamp ends its last line in an ellipsis inside a word, as every engine does',
  async () => {
    // `line-clamp` gives the words that do not fit beside the ellipsis to
    // the lines it hides (above), and `-webkit-line-clamp` does not:
    // Chrome, Firefox and WebKit all cut its last line a character short
    // of the ellipsis where the ellipsis does not fit after it, as
    // `text-overflow` does. A blog index Tailwind's `line-clamp-2` clamps
    // ended its excerpts a word early.
    // Where a line breaks is the font's, so the paragraph, of several long
    // words, is laid out at widths from 120px to 400px: the ellipsis has
    // room after the last word at some, and not at others, whatever the
    // font.
    const words =
      'Boost conversion with uncharacteristically long words, ' +
      'incomprehensibilities and internationalization everywhere.';
    const widths: number[] = [];
    for (let w = 120; w <= 400; w += 3) widths.push(w);
    const { node } = await render(
      '<style>body{margin:0} p{margin:0;line-height:20px;overflow:hidden}' +
        '.a{display:-webkit-box;-webkit-box-orient:vertical;' +
        '-webkit-line-clamp:2} .b{line-clamp:2}</style>' +
        widths
          .map(
            (w) =>
              `<p id="a${w}" class="a" style="width:${w}px">${words}</p>` +
              `<p id="b${w}" class="b" style="width:${w}px">${words}</p>`,
          )
          .join(''),
      420,
    );
    const el = view(node);
    // whether a line's text, the ellipsis no part of it, ends in part of
    // a word
    const insideWord = (text: string): boolean => {
      const kept = text.split(/\s+/).pop()!;
      return (
        !!kept &&
        words.split(/\s+/).some((w) => w.startsWith(kept) && w !== kept)
      );
    };
    let cuts = 0;
    for (const w of widths) {
      const [, legacy] = linesOf(el, `a${w}`);
      const [, spec] = linesOf(el, `b${w}`);
      // two lines hold all of it at the widest: neither has an ellipsis
      const clamped = lastRunText(spec) === '\u2026';
      assert.strictEqual(lastRunText(legacy) === '\u2026', clamped, `${w}px`);
      if (!clamped) continue;
      assert.ok(legacy.width <= w, `${w}px: within the box: ${legacy.width}`);
      const [, cut] = lineTextsOf(el, `a${w}`);
      const [, soft] = lineTextsOf(el, `b${w}`);
      // never less of the line than the spec's soft wrap keeps
      assert.ok(cut.startsWith(soft.trimEnd()), `${w}px: ${cut} | ${soft}`);
      // and inside a word where the spec keeps whole words
      if (insideWord(cut) && !insideWord(soft)) cuts += 1;
    }
    assert.ok(cuts > 0, 'cut inside a word at some width');
  },
);

metric('line-clamp: auto shows the lines its height holds', async () => {
  // as many lines as a `max-height` in `lh` holds, the last cut with an
  // ellipsis (CSS Overflow 4, 5.3.1)
  const { node } = await render(
    '<style>body{margin:0} div{width:160px;line-height:20px}</style>' +
      '<div id="a" style="line-clamp:auto;max-height:3lh">' +
      '<p style="margin:0">One.</p><p style="margin:0">Two.</p>' +
      '<p style="margin:0">Three.</p><p id="d" style="margin:0">Four.</p>' +
      '</div>' +
      '<div id="b" style="height:2lh">Two lines tall.</div>',
  );
  const el = view(node);
  assert.strictEqual(boxOf(el, 'a').height, 60);
  assert.strictEqual(boxOf(el, 'b').height, 40, '`lh` is the line height');
  const ends = linesOf(el, 'a').map((line) => lastRunText(line));
  assert.strictEqual(ends.length, 3);
  assert.strictEqual(ends[2], '\u2026');
});

metric(
  'line-clamp: auto keeps a line where the container would not overflow cut after it',
  async () => {
    // WPT's line-clamp-auto-035 and -040: a line in a box of a height of
    // its own is where that box ends, and a line past a box of no height
    // ends no higher than that box
    const { node } = await render(
      '<style>body{margin:0} div{width:160px;line-height:20px}' +
        ' p{margin:0}</style>' +
        '<div id="a" style="line-clamp:auto;max-height:3lh">' +
        '<p>One.</p><div style="height:3lh"><p>Two.</p></div><p>Three.</p>' +
        '</div>' +
        '<div id="b" style="line-clamp:auto;max-height:1lh">' +
        '<p>One.</p><div style="height:0"><p>Two.</p><p>Three.</p></div>' +
        '<p>Four.</p></div>',
    );
    const el = view(node);
    // cut after "Two." the container would be four lines tall
    assert.strictEqual(linesOf(el, 'a').length, 1);
    // cut after "Three.", one line: what overflows the empty box is no part
    // of the container's height
    assert.strictEqual(linesOf(el, 'b').length, 3);
  },
);

metric(
  'line-clamp: auto puts its clamp point after a box of a formatting context of its own that fits',
  async () => {
    // WPT's line-clamp-auto-034: a `flow-root` that ends in the room is the
    // last thing kept, its lines with it, and what follows is past the
    // clamp point
    const { node } = await render(
      '<style>body{margin:0} div{width:160px;line-height:20px}' +
        ' p{margin:0}</style>' +
        '<div id="a" style="line-clamp:auto;max-height:3lh">' +
        '<p>One.</p><div style="display:flow-root"><p>Two.</p><p>Three.</p>' +
        '</div><div id="r" style="display:flow-root"><p>Four.</p></div>' +
        '<p>Five.</p></div>',
    );
    const el = view(node);
    assert.strictEqual(boxOf(el, 'a').height, 60);
    assert.ok(CLAMPED.has(boxOf(el, 'r') as never), 'past the clamp point');
    assert.strictEqual(linesOf(el, 'a').length, 3);
  },
);

metric(
  'line-clamp: auto whose first line is past the room keeps what fits before it',
  async () => {
    // WPT's line-clamp-auto-069: a spacer, and a float lifted beside it,
    // fit; the first line does not. The clamp point is after the spacer's
    // block, not before all of the content
    const { node } = await render(
      '<style>body{margin:0} div{width:160px;line-height:20px}' +
        ' p{margin:0}</style>' +
        '<div id="a" style="line-clamp:auto;max-height:2.5lh">' +
        '<div id="b"><div style="height:2lh"></div>' +
        '<div id="f" style="float:right;margin-top:-2lh">Float</div></div>' +
        '<p id="p">One.</p></div>',
    );
    const el = view(node);
    assert.ok(!CLAMPED.has(boxOf(el, 'b') as never), 'the block that fits');
    assert.ok(CLAMPED.has(boxOf(el, 'p') as never), 'the line past the room');
    assert.strictEqual(boxOf(el, 'a').height, 40);
  },
);

metric(
  'line-clamp: auto puts its clamp point after an empty block that fits after its last line',
  async () => {
    // WPT's line-clamp-auto-045: a block that clears a float beside the
    // last line, and ends in the room, is the clamp point, so the float is
    // kept whole and the line before it ends in no ellipsis
    const { node } = await render(
      '<style>body{margin:0} #a{width:160px;line-height:20px}' +
        ' p{margin:0}</style>' +
        '<div id="a" style="line-clamp:auto;max-height:3lh">' +
        '<p>One.</p><div id="f" style="float:right">A<br>B</div>' +
        '<p>Two.</p><div id="c" style="clear:right"></div>' +
        '<p id="p">Three.</p><p>Four.</p></div>',
    );
    const el = view(node);
    assert.ok(!CLAMPED.has(boxOf(el, 'c') as never), 'the block that fits');
    assert.ok(!CLAMPED.has(boxOf(el, 'f') as never), 'and the float');
    assert.ok(CLAMPED.has(boxOf(el, 'p') as never), 'the line past the room');
    assert.strictEqual(boxOf(el, 'a').height, 60);
  },
);

metric(
  'line-clamp: auto counts a line in a box of size containment as no taller than the box',
  async () => {
    // WPT's line-clamp-auto-046: the box is as tall as though it held
    // nothing, so its lines overflow it, and cut after any of them the
    // container ends at the box's foot
    const { node } = await render(
      '<style>body{margin:0} div{width:160px;line-height:20px}' +
        ' p{margin:0}</style>' +
        '<div id="a" style="line-clamp:auto;max-height:2lh">' +
        '<div style="contain:size"><p>A.</p><p>B.</p><p>C.</p></div>' +
        '<p>One.</p><p>Two.</p><p>Three.</p></div>',
    );
    const el = view(node);
    // the three in the box, and two after it
    assert.strictEqual(linesOf(el, 'a').length, 5);
    assert.strictEqual(boxOf(el, 'a').height, 40);
  },
);

metric(
  'line-clamp: auto keeps a line past one that does not fit, where cut after it the container ends higher',
  async () => {
    // WPT's line-clamp-auto-063: cut after "Three." the margin below it
    // collapses out of the box of a max-height and takes the container past
    // its room; cut after "Four.", which overflows that box, the margin
    // stays in it, and the container ends at the box's maximum
    const { node } = await render(
      '<style>body{margin:0} #a{width:160px;line-height:20px} p{margin:0}' +
        '</style>' +
        '<div id="a" style="line-clamp:auto;max-height:3lh">' +
        '<div style="max-height:3lh"><div style="margin-bottom:1lh">' +
        '<p>One.</p><p>Two.</p><p>Three.</p><p>Four.</p></div></div>' +
        '<p id="z">Five.</p></div>',
    );
    const el = view(node);
    assert.strictEqual(linesOf(el, 'a').length, 4);
    assert.ok(CLAMPED.has(boxOf(el, 'z') as never), 'past the clamp point');
  },
);

metric(
  'a balanced clamp evens out the lines it keeps, the ellipsis on the last',
  async () => {
    // the clamp first, its third line cut at the letters that fit beside
    // the ellipsis, as Chromium and Firefox cut it (WPT's
    // block-ellipsis-043), then balanced: the two lines before it are as
    // even as they come beside a last line the word fills
    const { node } = await render(
      '<style>body{margin:0} div{font-family:monospace;width:9.1ch;' +
        'text-wrap-style:balance;line-clamp:3}</style>' +
        '<div id="a">1 2 3 4 5 6 7 8 9 unbreakable stuff</div>' +
        '<div id="b">12345678 123456 123456789012 123</div>',
    );
    const el = view(node);
    const a = lineTextsOf(el, 'a').map((text) => text.trim());
    assert.deepStrictEqual(a.slice(0, 2), ['1 2 3 4 5', '6 7 8 9']);
    assert.strictEqual(a.length, 3);
    assert.strictEqual(lastRunText(linesOf(el, 'a')[2]), '\u2026');
    const b = lineTextsOf(el, 'b').map((text) => text.trim());
    assert.deepStrictEqual(b.slice(0, 2), ['12345678', '123456']);
    assert.strictEqual(b.length, 3);
    assert.doesNotMatch(lastRunText(linesOf(el, 'b')[1]) ?? '', /\u2026/);
    assert.match(lastRunText(linesOf(el, 'b')[2]) ?? '', /\u2026$/);
  },
);

metric(
  "truncate: a line that clips ends in an ellipsis at the box's width",
  async () => {
    const { node } = await render(
      '<style>body{margin:0} div{width:120px;overflow:hidden;' +
        'text-overflow:ellipsis;white-space:nowrap}</style>' +
        '<div id="a">leslie.alexander@example.com and more</div>' +
        '<div id="b">Short</div>' +
        // and a line that does not clip is not cut, however long
        '<div id="c" style="overflow:visible">leslie.alexander@example.com</div>',
    );
    const el = view(node);
    const [cut] = linesOf(el, 'a');
    assert.strictEqual(linesOf(el, 'a').length, 1);
    assert.ok(cut.width <= 120, `within the box: ${cut.width}`);
    const truncated = (id: string) =>
      (linesOf(el, id)[0].texts[0].layout as unknown as { truncated: boolean })
        .truncated;
    assert.strictEqual(truncated('a'), true);
    assert.strictEqual(truncated('b'), false);
    assert.ok(linesOf(el, 'c')[0].width > 120, 'run past the box');
  },
);

metric(
  'an inline box is as wide as its text, however much of it an ellipsis hides',
  async () => {
    // an ellipsis is how the line is drawn (CSS Overflow 3, 5.1), and pages
    // find a label cut short by its `offsetWidth` (WPT's css-overflow
    // text-overflow-ellipsis-width-001). It was as wide as what was left
    const { node } = await render(
      '<style>.t{width:60px;overflow:hidden;white-space:nowrap}' +
        '.e{text-overflow:ellipsis}.s{text-overflow:"--"}</style>' +
        ['', 'e', 's']
          .map(
            (c, i) =>
              `<div class="t ${c}"><span id="a${i}">a label that is</span>` +
              ` <b id="b${i}">far too long</b></div>` +
              `<div dir="rtl" class="t ${c}"><span id="r${i}">a label ` +
              'that is far too long</span></div>',
          )
          .join(''),
    );
    const el = view(node);
    const rect = (id: string) => el.elementRect(findById(el.document, id)!)!;
    for (const id of ['a', 'b', 'r']) {
      const whole = rect(`${id}0`);
      assert.ok(whole.width > 60, `${id}: longer than its box`);
      for (const i of [1, 2]) {
        const cut = rect(`${id}${i}`);
        assert.ok(
          Math.abs(cut.width - whole.width) < 0.5,
          `${id}${i} is ${whole.width} wide: ${cut.width}`,
        );
        assert.ok(
          Math.abs(cut.x - whole.x) < 0.5,
          `${id}${i} starts at ${whole.x}: ${cut.x}`,
        );
      }
    }
  },
);

metric(
  "text-overflow's ellipsis is in the block's font and colour, not the text it ends",
  async () => {
    // CSS Overflow 3, 5.1: the ellipsis is rendered in the block
    // container's style, where the engine's own took the style of the span
    // the line ends in (WPT's `text-overflow-011` and `-014`)
    const { node } = await render(
      '<style>body{margin:0} div{width:120px;overflow:hidden;' +
        'text-overflow:ellipsis;white-space:nowrap;color:rgb(0, 128, 0);' +
        'font-size:16px} span{color:rgb(255, 0, 0);font-size:8px}</style>' +
        '<div id="a">ab <span>leslie.alexander@example.com and more</span>' +
        '</div>',
    );
    const el = view(node);
    const lines = linesOf(el, 'a');
    assert.strictEqual(lines.length, 1);
    const text = lines[0].texts[lines[0].texts.length - 1];
    const layout = text.layout as unknown as {
      lines: {
        runs: { span?: { text: string; color?: string; size?: number } }[];
      }[];
    };
    const runs = layout.lines[text.layoutLine].runs;
    const mark = runs[runs.length - 1]?.span;
    assert.strictEqual(mark?.text, '\u2026');
    assert.strictEqual(mark?.size, 16, "the block's size");
    assert.match(String(mark?.color), /0, 128, 0|#008000/i, 'and colour');
    assert.ok(lines[0].width <= 120, `within the box: ${lines[0].width}`);
  },
);

metric(
  "text-overflow's ellipsis on a ::first-line is in the block's font",
  async () => {
    // WPT's css-overflow/text-overflow-ellipsis-first-line
    const { node } = await render(
      '<style>body{margin:0} div{width:120px;overflow:hidden;' +
        'text-overflow:ellipsis;white-space:nowrap;font-size:16px}' +
        '#a::first-line{font-size:32px}</style>' +
        '<div id="a">abcdefghijklmnop</div>',
    );
    const [line] = linesOf(view(node), 'a');
    const sizes = line.texts.flatMap((text) => {
      const layout = text.layout as unknown as {
        lines: { runs: { span?: { text: string; size?: number } }[] }[];
      };
      return layout.lines[text.layoutLine].runs.map(
        ({ span }) => `${span?.text === '\u2026'}:${span?.size}`,
      );
    });
    assert.deepStrictEqual([...new Set(sizes)], ['false:32', 'true:16']);
    assert.ok(line.width <= 120, `within the box: ${line.width}`);
  },
);

metric(
  'the ellipsis text-overflow ends each line in is drawn on each of them',
  async () => {
    // the engine hands back one layout for the same runs, so the ellipsis
    // of each line, and what each kept of the same text, was one layout,
    // drawn once at the first line's place (WPT's `text-overflow-013`)
    const { node } = await render(
      '<style>body{margin:0} div{width:40px;overflow:hidden;' +
        'text-overflow:ellipsis;white-space:pre;line-height:20px}' +
        ' span{color:rgb(255, 0, 0)}</style>' +
        '<div id="a"> <span>xxxxxxxx<br> xxxxxxxx<br> xxxxxxxx</span></div>',
    );
    const el = view(node);
    const lines = linesOf(el, 'a');
    assert.strictEqual(lines.length, 3);
    const ops: PaintOp[] = [];
    await fillsOf(el, ops);
    const drawnOn = new Set<number>();
    for (const op of ops) {
      if (op.op !== 'text') continue;
      const line = lines.findIndex(
        (l) => op.y >= l.y - 1 && op.y < l.y + l.height,
      );
      if (line >= 0) drawnOn.add(line);
    }
    assert.deepStrictEqual([...drawnOn].sort(), [0, 1, 2], 'every line');
  },
);

metric('a truncated block cuts each of its lines, and loses none', async () => {
  // the cut was the paragraph's, one line with an ellipsis: a `truncate`
  // block with a `<br>` in it, or a `<pre>` that clips with
  // `text-overflow: ellipsis`, showed its first line and nothing else,
  // where `text-overflow` cuts every line that overflows
  const { node } = await render(
    '<style>body{margin:0} .t{width:120px;overflow:hidden;' +
      'text-overflow:ellipsis;white-space:nowrap}</style>' +
      '<div id="a" class="t">leslie.alexander@example.com<br>Short<br>' +
      'michael.foster@example.com</div>' +
      '<pre id="b" style="width:120px;padding:0;overflow:hidden;' +
      'text-overflow:ellipsis">const answer = computeTheAnswer();\n' +
      'return answer;</pre>',
  );
  const el = view(node);
  const truncated = (line: PlacedLine) =>
    (line.texts[0].layout as unknown as { truncated: boolean }).truncated;
  const lines = linesOf(el, 'a');
  assert.strictEqual(lines.length, 3, 'every line');
  assert.deepStrictEqual(lines.map(truncated), [true, false, true]);
  for (const line of lines) {
    assert.ok(line.width <= 120, `within the box: ${line.width}`);
  }
  assert.ok(lines[1].y > lines[0].y && lines[2].y > lines[1].y, 'in order');
  const pre = linesOf(el, 'b');
  assert.strictEqual(pre.length, 2);
  assert.deepStrictEqual(pre.map(truncated), [true, false]);
});

test('a text-overflow or block-ellipsis string reads as one line', () => {
  // CSS Overflow 4, 4.1 and 5.4: a run of forced breaks in the string is a
  // segment break, a space, or nothing between two wide characters
  assert.strictEqual(textOverflowMarkOf('"123"'), '123');
  assert.strictEqual(textOverflowMarkOf('"Hi\\A\\A\\AHi"'), 'Hi Hi');
  assert.strictEqual(textOverflowMarkOf('"Hi\\2028 \\2029 Hi"'), 'Hi Hi');
  assert.strictEqual(textOverflowMarkOf('"こん\\Aにちは"'), 'こんにちは');
  assert.strictEqual(textOverflowMarkOf('"你好\\A🟢"'), '你好 🟢');
  assert.strictEqual(textOverflowMarkOf('ellipsis'), null);
  assert.strictEqual(textOverflowMarkOf('"a" "b"'), null);
});

metric(
  'a text-overflow string ends a line that overflows, wrapped or not',
  async () => {
    // CSS Overflow 4, 4.1: the string is drawn where the ellipsis would
    // be, and a word too long for a line that wraps overflows as much as a
    // line that does not. The line's first character stays, clipped, where
    // the string leaves no room for it (CSS Overflow 3, 5.1)
    const { node } = await render(
      '<style>body{margin:0} div{width:80px;overflow:hidden;' +
        'font:16px monospace}</style>' +
        '<div id="a" style="text-overflow:\'123\'">' +
        'Supercalifragilistic</div>' +
        '<div id="b" style="text-overflow:\'123\';white-space:nowrap">' +
        'a b c d e f g h i j k l</div>' +
        '<div id="c" style="text-overflow:ellipsis">' +
        'Supercalifragilistic</div>' +
        '<div id="d" style="text-overflow:\'0123456789ab\'">' +
        'Supercalifragilistic</div>' +
        '<div id="e" style="text-overflow:\'123\'">fits</div>',
    );
    const el = view(node);
    for (const [id, mark] of [
      ['a', '123'],
      ['b', '123'],
      ['c', '\u2026'],
    ]) {
      const [line] = linesOf(el, id);
      assert.strictEqual(lastRunText(line), mark, id);
      assert.ok(line.width <= 80 + 0.01, `${id} within the box: ${line.width}`);
    }
    // the first character is kept, the string after it, clipped by the box
    const [d] = linesOf(el, 'd');
    assert.strictEqual(d.texts.length, 2);
    assert.strictEqual(d.texts[0].textEnd - d.texts[0].textStart, 1);
    assert.strictEqual(lastRunText(d), '0123456789ab');
    const [e] = linesOf(el, 'e');
    assert.strictEqual(e.texts.length, 1, 'a line that fits is left whole');
  },
);

metric(
  'a truncated line with an inline-block on it ends in an ellipsis too',
  async () => {
    // CSS Overflow 3, 5.1: characters and atomic inlines that do not fit
    // beside the ellipsis are hidden, an atomic whole. A line with one on
    // it is laid out a piece at a time and was clipped with no ellipsis:
    // Gmail's previews, an emoji `<img>` among their words
    const icon = (id: string, width: number) =>
      `<span id="${id}" style="display:inline-block;width:${width}px;` +
      'height:10px;background:red"></span>';
    const { node } = await render(
      '<style>body{margin:0} .t{width:120px;overflow:hidden;' +
        'text-overflow:ellipsis;white-space:nowrap}</style>' +
        // cut inside the words before the icon
        `<div id="a" class="t">Please let us know if you will be ${icon('i', 16)} ok</div>` +
        // the icon is what does not fit: the ellipsis goes after the text
        `<div id="b" class="t">Short ${icon('j', 200)} after</div>` +
        // and a line that fits is left whole
        `<div id="c" class="t">ab ${icon('k', 16)} cd</div>`,
    );
    const el = view(node);
    const hidden = (id: string) => CLAMPED.has(boxOf(el, id) as never);
    const [a] = linesOf(el, 'a');
    assert.ok(a.width <= 120, `within the box: ${a.width}`);
    assert.strictEqual(a.texts.length, 2, 'the words cut, and an ellipsis');
    assert.strictEqual(lastRunText(a), '\u2026');
    const [from, to] = extentOf(a.texts[1]);
    assert.ok(to <= 120 + 0.01 && to > 100, `at the edge: ${to}`);
    assert.ok(extentOf(a.texts[0])[1] <= from + 0.01, 'after the words');
    assert.ok(hidden('i'), 'and the icon past the cut');
    const [b] = linesOf(el, 'b');
    assert.ok(b.width <= 120, `within the box: ${b.width}`);
    assert.strictEqual(b.texts.length, 2, 'the text and an ellipsis');
    assert.strictEqual(lastRunText(b), '\u2026');
    assert.ok(
      extentOf(b.texts[1])[0] >= extentOf(b.texts[0])[1] - 0.01,
      'after the text',
    );
    assert.ok(hidden('j'), 'the icon hidden whole');
    const [c] = linesOf(el, 'c');
    assert.strictEqual(c.texts.length, 2, 'both words');
    assert.ok(!hidden('k'), 'and the icon');
    assert.ok(
      c.texts.every(
        (text) => lastRunText({ ...c, texts: [text] }) !== '\u2026',
      ),
      'and no ellipsis',
    );
  },
);

metric(
  'a right-to-left line made a piece at a time ends in an ellipsis at its left',
  async () => {
    // CSS Overflow 3, 5.1: the end edge of a right-to-left line is its
    // left, where it runs past its box and is cut
    const icon =
      '<span id="i" style="display:inline-block;width:16px;' +
      'height:10px;background:red"></span>';
    const { node } = await render(
      '<style>body{margin:0} .t{width:120px;overflow:hidden;' +
        'text-overflow:ellipsis;white-space:nowrap}</style>' +
        `<div id="a" class="t" dir="rtl">אבגדה ${icon} אבגדה אבגדה אבגדה אבגדה אבגדה</div>`,
    );
    const el = view(node);
    const [a] = linesOf(el, 'a');
    assert.ok(a.x >= -0.01, `within the box: ${a.x}`);
    const mark = a.texts.find(
      (text) => lastRunText({ ...a, texts: [text] }) === '…',
    );
    assert.ok(mark, 'an ellipsis');
    const [from] = extentOf(mark!);
    assert.ok(from >= -0.01 && from < 20, `at the left edge: ${from}`);
    for (const text of a.texts) {
      if (text === mark) continue;
      assert.ok(extentOf(text)[0] >= extentOf(mark!)[1] - 0.01, 'right of it');
    }
  },
);

metric(
  'a block ellipsis wider than its line stays on it, and text-overflow cuts it',
  async () => {
    // WPT's line-clamp-with-text-overflow-bidi-001 and -first-character-001:
    // "x" is displaced by the string, which is one line, cut with `…`; and a
    // line that is the string alone keeps none of its characters where the
    // `…` leaves no room for one, as it would the document's first
    const { node } = await render(
      '<style>body{margin:0} div{font:20px/1.2 monospace;overflow:hidden;' +
        'text-overflow:ellipsis}</style>' +
        '<div id="a" style="width:10ch;line-clamp:1 \'very long block ellipsis\'">' +
        'x<br>y</div>' +
        '<div id="b" style="width:1.5ch;line-clamp:1 \'wxyz\'">xyz<br>y</div>',
    );
    const el = view(node);
    const a = linesOf(el, 'a');
    assert.strictEqual(a.length, 1);
    assert.strictEqual(lastRunText(a[0]), '…');
    assert.ok(a[0].width <= 200 + 0.01, `within the box: ${a[0].width}`);
    const b = linesOf(el, 'b');
    assert.strictEqual(b.length, 1);
    assert.strictEqual(b[0].texts.length, 1, 'the ellipsis alone');
    assert.strictEqual(lastRunText(b[0]), '…');
  },
);

metric(
  'a right-to-left line made a piece at a time that overflows is drawn from its right',
  async () => {
    // WPT's text-overflow-string-007: a word wider than its room, in text of
    // another size, was set past the room's left twice over, once by the
    // engine and once by the line's alignment, and drew nothing in the box
    const { node } = await render(
      '<style>body{margin:0} div{font-size:10px;width:111px;overflow:hidden;' +
        'text-overflow:ellipsis} span{font-family:monospace;font-size:30px}' +
        '</style>' +
        '<div id="a" dir="rtl"><span>TestChecksThatTheBrokenContent</span></div>',
    );
    const el = view(node);
    const [a] = linesOf(el, 'a');
    for (const text of a.texts) {
      // what is drawn of it, where the cut is made where it is drawn
      const [from, to] = text.shown
        ? text.shown.map(
            (x) => text.drawX + text.layout.lines[text.layoutLine].x + x,
          )
        : extentOf(text);
      assert.ok(from >= -0.01 && to <= 111.01, `in the box: ${from}, ${to}`);
    }
  },
);

metric(
  'a line bidi draws in another order is cut at the end it is drawn to, and what is cut has no emphasis mark and no selection',
  async () => {
    // CSS Overflow 3, 5.1: a line is cut as it is drawn. A word read right to
    // left and digits after it, in a left-to-right line, has its digits at
    // the left and the word at the right, whose first letters run out of the
    // box: the digits went with them, being after the word in the text (WPT's
    // text-overflow-string-005,
    // -004 and text-overflow-with-selection)
    const { node, result } = await render(
      '<style>body{margin:0} div{font:20px monospace;overflow:hidden;' +
        'white-space:pre;text-overflow:"-"}</style>' +
        // narrower than the digits and the word in any font's Hebrew
        '<div id="a" style="width:8.5ch">\u05e9\u05dc\u05d5\u05dd 123456</div>' +
        '<div id="b" style="width:6.5ch;text-emphasis:dot">abcdefghij</div>' +
        '<div id="c" dir="rtl" style="width:6.5ch"><bdo dir="rtl">ABC</bdo> 1234</div>',
    );
    const el = view(node);
    const [a] = linesOf(el, 'a');
    const texts = a.texts.map((text) => {
      const line = text.layout.lines[text.layoutLine] as unknown as {
        runs: { span: { text: string } }[];
      };
      return line.runs.map((run) => run.span.text).join('');
    });
    assert.ok(
      texts.some((text) => text.includes('123456')),
      `the digits are kept: ${texts}`,
    );
    assert.strictEqual(lastRunText(a), '-');
    const drawn = (text: PlacedLine['texts'][number]) => {
      const left = text.drawX + text.layout.lines[text.layoutLine].x;
      return text.shown ? text.shown.map((x) => left + x) : extentOf(text);
    };
    const digits = Math.min(...a.texts.map((text) => drawn(text)[0]));
    assert.ok(Math.abs(digits) < 0.5, `from the box's left: ${digits}`);
    // each mark over a letter that is drawn, and none past the cut
    const [b] = linesOf(el, 'b');
    const marks = b.texts.map((t) => EMPHASIS_MARKS.get(t as never)?.length);
    assert.deepStrictEqual(marks, [5, undefined]);
    // the highlight ends where what is shown of the text does, short of the
    // mark beside it
    await act(async () => {
      (node as unknown as { selectAll(): void }).selectAll();
    });
    await act();
    const [c] = linesOf(el, 'c');
    const [from, to] = drawn(c.texts.find((text) => text.shown)!);
    const { abs } = el as unknown as { abs: { x: number; y: number } };
    const lit = async (x: number) => {
      const [r, g, b2] = await pixelsIn(result.ctx, {
        x: Math.round(abs.x + x),
        y: Math.round(abs.y + c.y + 1),
        width: 1,
        height: 1,
      });
      return Math.min(r, g, b2) < 250;
    };
    assert.ok(from > 5, `the mark is before it: ${from}`);
    await waitFor(async () => {
      const at = `${from}..${to}, line ${c.y}+${c.height}`;
      assert.ok(await lit(to - 2), `the text is lit: ${at}`);
    });
    assert.ok(!(await lit(from - 4)), 'and not what is under the mark');
  },
);

metric(
  "a clamp's and a cut's lines are as tall as their line-height says, whatever face sets them",
  async () => {
    // a face the engine falls back to made such a line as tall as itself,
    // which an uncut paragraph's is not (WPT's webkit-line-clamp-008). A
    // line height under the face's own stands in for that face here: the
    // engine sets each line taller than 10px
    const { node } = await render(
      '<style>body{margin:0} div{font:20px/10px monospace;white-space:pre}' +
        '</style>' +
        '<div id="plain">one\ntwo</div>' +
        '<div id="clamp" style="display:-webkit-box;-webkit-line-clamp:2;' +
        '-webkit-box-orient:vertical;overflow:hidden">one\ntwo\nthree</div>' +
        '<div id="cut" style="overflow:hidden;text-overflow:ellipsis;' +
        'width:4ch">one two</div>',
    );
    const el = view(node);
    const height = (id: string) => boxOf(el, id).height;
    assert.strictEqual(height('plain'), 20);
    assert.strictEqual(height('clamp'), 20);
    assert.strictEqual(height('cut'), 10);
    // and each line's text on its own baseline
    const bases = (id: string) => {
      const top = boxOf(el, id).y;
      return linesOf(el, id).map((line) => {
        const [text] = line.texts;
        const natural = text.layout.lines[text.layoutLine];
        return Math.round(text.drawY + natural.baseline - top);
      });
    };
    assert.strictEqual(bases('plain').length, 2);
    assert.deepStrictEqual(bases('clamp'), bases('plain'));
  },
);

metric(
  "a clamp's last line is no taller for a letter in a fallback face, its ellipsis no box's text",
  async () => {
    // the ellipsis is in no box of the document's, which was read as a line
    // whose boxes could not be told, so its fallback face made it taller
    // and moved its baseline down (WPT's webkit-line-clamp-008)
    const { node } = await render(
      '<style>body{margin:0} div{font:14px/21px sans-serif;white-space:pre}' +
        '</style>' +
        '<div id="plain">one\n\u2023 two</div>' +
        '<div id="clamp" style="display:-webkit-box;-webkit-line-clamp:2;' +
        '-webkit-box-orient:vertical;overflow:hidden">' +
        'one\n\u2023 two\nthree</div>',
    );
    const el = view(node);
    assert.strictEqual(boxOf(el, 'plain').height, 42);
    assert.strictEqual(boxOf(el, 'clamp').height, 42);
  },
);

metric(
  "an anonymous block's lines are cut by its container's text-overflow",
  async () => {
    // `text-overflow` does not inherit, and the lines it is for are an
    // anonymous block's wherever the fix-up wraps its container's text in
    // one: beside a block in it, and beside a float. Chromium, Firefox and
    // WebKit cut them all with the container's ellipsis; a webmail list's
    // snippet behind a floated separator was clipped with none. Neither
    // Chromium nor Firefox cuts a grid's or a flex container's anonymous
    // item, where WebKit does: one in a track narrower than its text is
    // clipped with none.
    const { node } = await render(
      '<style>body{margin:0} .t{width:100px;overflow:hidden;' +
        'text-overflow:ellipsis;white-space:nowrap}</style>' +
        '<div id="float" class="t"><span style="float:left">&nbsp;-&nbsp;' +
        '</span>Plus go in the draw to win</div>' +
        '<div id="mixed" class="t"><div>block</div>Plus go in the draw to win' +
        '</div>' +
        '<div id="grid" class="t" style="display:grid;' +
        'grid-template-columns:100px">Plus go in the draw to win</div>',
    );
    const el = view(node);
    const cut = (line: PlacedLine) =>
      lastRunText(line) === '…' ||
      line.texts.some(
        (text) => (text.layout as unknown as { truncated?: boolean }).truncated,
      );
    const right = (line: PlacedLine) =>
      Math.max(...line.texts.map((text) => extentOf(text)[1]));
    // the text beside the float, before the float's own line
    const [beside] = linesOf(el, 'float');
    assert.ok(cut(beside), 'beside a float');
    assert.ok(right(beside) <= 100 + 0.01, `within the box: ${right(beside)}`);
    // the block's line, then the anonymous block's
    const mixed = linesOf(el, 'mixed')[1];
    assert.ok(cut(mixed), 'after a block');
    assert.ok(right(mixed) <= 100 + 0.01, `within the box: ${right(mixed)}`);
    const [item] = linesOf(el, 'grid');
    assert.ok(right(item) > 100, 'a grid item runs past its track');
    assert.ok(!cut(item), 'and is not cut');
  },
);

metric(
  'a truncated line is as wide as it is whole to what holds its box',
  async () => {
    // `text-overflow` is how a line is drawn where it runs out of its box,
    // and no part of how wide the line is (CSS Overflow 3, 5.1): what the
    // box gives the size of whatever holds it is the whole line's. Its
    // content at its least is measured in a box of no width, and cut there
    // ntk left the ellipsis: a table cell was as wide as one, and
    // nextjs.org's buttons, whose labels are `truncate` spans, were measured
    // as wide as their padding and an ellipsis, shrunk to it and cut
    const { node } = await render(
      '<style>body{margin:0} .t{overflow:hidden;text-overflow:ellipsis;' +
        'white-space:nowrap} .w{float:left;white-space:nowrap}</style>' +
        '<table style="width:30px;border-collapse:collapse"><tr>' +
        '<td id="c" style="padding:0"><div class="t">Learn more</div></td>' +
        '</tr></table>' +
        // a row of buttons beside an item that takes the rest of their row
        '<div style="display:flex;width:400px"><div style="width:100%"></div>' +
        '<div id="a" style="display:flex">' +
        '<div id="s" style="white-space:nowrap">Search</div>' +
        '<div id="b" style="display:flex"><span id="l" class="t">Learn more' +
        '</span></div></div></div>' +
        // and the line is cut where its box has a width to show it in
        '<div id="n" class="t" style="width:40px">Learn more</div>' +
        '<div id="whole" class="w">Learn more</div>' +
        '<div id="search" class="w">Search</div>',
    );
    const el = view(node);
    const box = (id: string) => boxOf(el, id);
    const whole = box('whole').width;
    const near = (actual: number, expected: number, message: string) =>
      assert.ok(
        Math.abs(actual - expected) < 0.01,
        `${message}: ${actual}, not ${expected}`,
      );
    near(box('c').width, whole, 'a cell is as wide as the line');
    near(box('b').width, whole, 'a button is as wide as its label');
    near(box('a').width, whole + box('search').width, 'and the row as both');
    const [shown] = linesOf(el, 'l');
    near(shown.width, whole, 'which is drawn whole');
    const [cut] = linesOf(el, 'n');
    assert.ok(cut.width <= 40, `a line in a narrower box is cut: ${cut.width}`);
  },
);

metric(
  'a clamped block laid out a line at a time is cut to its lines',
  async () => {
    // an image on a line lays the block out a line at a time, which the
    // engine's clamp does not see: the lines past it are dropped, with no
    // ellipsis, and the block ends where its last line does
    const { node } = await render(
      '<style>body{margin:0} p{margin:0;width:160px;line-height:20px}</style>' +
        '<p id="a" style="line-clamp:2"><img style="width:10px;' +
        'height:10px"> Boost your conversion rate with a layout that keeps ' +
        'every card the same height, however long its description runs.</p>',
    );
    const el = view(node);
    assert.strictEqual(linesOf(el, 'a').length, 2);
    assert.strictEqual(boxOf(el, 'a').height, 40);
  },
);

metric(
  "the spaces justification and word-spacing space out keep their kerning, and an element's letter-spacing does not",
  async () => {
    // A space justification spaces out is a run of its own, and the engine
    // shaped it apart for its letter spacing: Arial's space–T and L–space
    // pairs were lost, a line of the Zen Garden's 037 measured 0.6px wider
    // than it does unjustified, and broke a word early. That spacing is in
    // addition to kerning and no element's (CSS Text 3, 7.2, 7.3), so the
    // run says so; an element's own letter-spacing is where a browser
    // breaks the shaping, and says nothing
    const words = 'The quick brown fox jumps over the lazy dog, and back. ';
    const { result, node } = await render(
      '<style>body{margin:0}p{margin:0;width:200px}</style>' +
        `<p style="text-align:justify">${words.repeat(3)}</p>` +
        '<p style="word-spacing:4px">alpha beta gamma</p>' +
        '<p><span style="letter-spacing:2px">spaced</span> text</p>',
    );
    const el = view(node);
    const fonts = (result.app as unknown as { fonts: FontsLike }).fonts;
    const seen: TextRun[] = [];
    const recording: FontsLike = {
      layout: (runs, style, options) => {
        seen.push(...(runs as TextRun[]));
        return fonts.layout(runs, style, options);
      },
      match: (...args) => fonts.match(...args),
    };
    const { layoutDocument } = await import('../../src/html/layout/block.js');
    const tree = (el as unknown as { _tree: unknown })._tree;
    layoutDocument(tree as never, recording, 400, 600);
    const spaced = seen.filter((run) => run.letterSpacing && run.text === ' ');
    assert.ok(spaced.length > 10, `${spaced.length} spaced spaces`);
    for (const run of spaced) assert.strictEqual(run.kernAcross, true);
    const own = seen.filter((run) => run.text === 'spaced');
    assert.ok(own.length > 0 && own.every((run) => run.letterSpacing === 2));
    for (const run of own)
      assert.ok(!run.kernAcross, 'an element spaces apart');
  },
);

metric(
  'text that may break between any two letters is as narrow as its widest letter',
  async () => {
    // CSS Text 3, 5.2 and 5.5: `overflow-wrap: anywhere`, `word-break:
    // break-all` and `line-break: anywhere` make a break between letters a
    // place to break, which the min-content width takes; `break-word`'s
    // cuts are no part of it. A cell and a float of them were as wide as
    // their longest word (WPT's overflow-wrap-min-content-size-*,
    // word-break-min-content-*), and a full stop stays with its word.
    const { node } = await render(
      '<style>body{margin:0}table,div{font:20px/1 monospace}' +
        'table{max-width:0;border-collapse:collapse}td{padding:0}</style>' +
        '<table><tr><td id="a" style="overflow-wrap:anywhere">XXXX</td></tr></table>' +
        '<table><tr><td id="b" style="overflow-wrap:break-word">XXXX</td></tr></table>' +
        '<div style="width:0"><div id="c" style="float:left;word-break:break-all">XX<span>.</span></div></div>',
    );
    const el = view(node);
    const one = linesOf(el, 'a')[0].width;
    assert.strictEqual(linesOf(el, 'a').length, 4);
    assert.ok(boxOf(el, 'a').width < one + 1, `${boxOf(el, 'a').width}`);
    assert.strictEqual(linesOf(el, 'b').length, 1, 'break-word: whole');
    // as wide as `X.`, which `break-all` does not break
    assert.ok(
      Math.abs(boxOf(el, 'c').width - 2 * one) < 1,
      `${boxOf(el, 'c').width}`,
    );
  },
);
test('a percentage of letter- and word-spacing is of each element’s own font size', async () => {
  // CSS Text 4, 7.2, 7.3: what is inherited is the percentage, so a `small`
  // half the size is spaced half as far. The length it came to was inherited
  // instead, and `word-spacing: 50%` was dropped (WPT's
  // letter-spacing-percent-001, word-spacing-percent-001).
  const { node } = await render(
    '<div id="a" style="font-size:20px;letter-spacing:10%;word-spacing:calc(2px + 50%)">' +
      '<small id="b" style="font-size:10px">x</small></div>',
  );
  const el = view(node);
  // what each is spaced by, at its own size
  const used = (id: string) =>
    (
      boxOf(el, id) as unknown as {
        style: { letterSpacing: number; wordSpacing: number };
      }
    ).style;
  assert.strictEqual(used('a').letterSpacing, 2);
  assert.strictEqual(used('b').letterSpacing, 1);
  assert.strictEqual(used('a').wordSpacing, 12);
  assert.strictEqual(used('b').wordSpacing, 7);
  // and what a page reads is the percentage both keep
  const style = (id: string) => el.computedStyle(findById(el.document, id)!)!;
  assert.strictEqual(style('b')['letter-spacing'], '10%');
  assert.strictEqual(style('b')['word-spacing'], 'calc(50% + 2px)');
});

metric(
  'text-decoration-skip-spaces leaves the spaces at a line’s ends, or all of them, out of its underline',
  async () => {
    // CSS Text Decoration 4, 2.4: `start end` is the initial value, so kept
    // spaces at a line's ends draw no underline; `all` leaves out every one;
    // `none` underlines all of them (WPT's
    // css-text-decor/text-decoration-skip-spaces-002 and -007)
    const { node } = await render(
      '<style>body{margin:0;font:20px serif}div{white-space:pre;' +
        'text-decoration:underline}#a{color:#ff0000}#b{color:#0000ff;' +
        'text-decoration-skip-spaces:all}#c{color:#00ff00;' +
        'text-decoration-skip-spaces:none}</style>' +
        '<div id="a">    AB    </div><div id="b">A B</div>' +
        '<div id="c">    AB    </div>',
      300,
    );
    const el = view(node);
    await act();
    const fills = await fillsOf(el);
    const rules = (color: string) =>
      fills
        .filter((f) => f.style === parseColor(color) && f.h <= 2)
        .map((f) => [f.x, f.x + f.w]);
    const span = (color: string): number => {
      const r = rules(color);
      assert.ok(r.length > 0, `an underline in ${color}`);
      return Math.max(...r.map((x) => x[1])) - Math.min(...r.map((x) => x[0]));
    };
    // the first is as wide as AB, the third as wide as the whole line
    assert.ok(
      span('#ff0000') < span('#00ff00') / 2,
      `${span('#ff0000')} under AB alone, of ${span('#00ff00')}`,
    );
    // and the second has a gap where its space is
    const b = rules('#0000ff').sort((p, q) => p[0] - q[0]);
    const gap = b.some((r, i) => i > 0 && r[0] - b[i - 1][1] > 2);
    assert.ok(gap, `a gap under the space: ${JSON.stringify(b)}`);
  },
);

metric(
  'the places of spaces are asked of a line that is ruled, and once a stretch',
  async () => {
    // a caret's place is a call to the engine each. A line padded with a few
    // thousand spaces and ruled by nothing asked two for each of them, at
    // every paint of it, which was seconds of a scroll (moonotype.jross.dev)
    const pad = ' '.repeat(200);
    const { node } = await render(
      '<style>body{margin:0;font:20px serif}div{white-space:pre}' +
        '#u{text-decoration:underline}</style>' +
        `<p style="height:2000px"></p><div id="d">${pad}AB${pad}</div>` +
        `<div id="u">${pad}AB${pad}</div>`,
      300,
    );
    const el = view(node);
    await act();
    const asked = { d: 0, u: 0 };
    for (const id of ['d', 'u'] as const) {
      for (const line of linesOf(el, id)) {
        for (const text of line.texts) {
          const layout = text.layout as unknown as {
            caretPosition: (index: number) => { x: number };
          };
          const was = layout.caretPosition;
          layout.caretPosition = (index: number) => {
            asked[id] += 1;
            return was.call(layout, index);
          };
        }
      }
    }
    await fillsOf(el);
    assert.strictEqual(asked.d, 0, 'none where no line is ruled');
    assert.ok(asked.u > 0 && asked.u <= 8, `its two stretches: ${asked.u}`);
  },
);

metric(
  'text-decoration-skip-ink leaves the glyphs an underline crosses out of it',
  async () => {
    // CSS Text Decoration 4: `auto`, the initial value, breaks an underline
    // where it would cross a descender, and `none` draws it unbroken (WPT's
    // css-text-decor/text-decoration-skip-ink-001 and -002)
    const { node } = await render(
      '<style>body{margin:0;font:20px serif}div{text-decoration:underline}' +
        '#a{color:#ff0000}#b{color:#0000ff;' +
        'text-decoration-skip-ink:none}</style>' +
        '<div id="a">gypsy</div><div id="b">gypsy</div>',
      300,
    );
    const el = view(node);
    await act();
    const fills = await fillsOf(el);
    const pieces = (color: string) =>
      fills.filter((f) => f.style === parseColor(color) && f.h <= 2);
    assert.strictEqual(pieces('#0000ff').length, 1, 'one rule with none');
    assert.ok(
      pieces('#ff0000').length > 1,
      `broken under the descenders: ${pieces('#ff0000').length}`,
    );
    // and the pieces leave out what the unbroken rule draws under them
    const whole = pieces('#0000ff')[0];
    const drawn = pieces('#ff0000').reduce((sum, f) => sum + f.w, 0);
    assert.ok(drawn < whole.w, `${drawn} of ${whole.w}`);
  },
);

metric(
  'an underline is drawn through ink that reaches less than half a pixel into it, and broken by more',
  async () => {
    // a round letter dips under the baseline by a seventieth of its size:
    // Chromium draws a rule on the baseline whole under an O of 34px, and
    // leaves the O out of it from 36px
    const { node } = await render(
      '<style>body{margin:0;font-family:sans-serif}' +
        'div{text-decoration:underline 2px;text-underline-offset:0}</style>' +
        '<div style="font-size:16px;color:#ff0000">OOO</div>' +
        '<div style="font-size:64px;color:#0000ff">OOO</div>',
      300,
    );
    const fills = await fillsOf(view(node));
    const pieces = (color: string) =>
      fills.filter((f) => f.style === parseColor(color) && f.h <= 2).length;
    assert.strictEqual(pieces('#ff0000'), 1, 'whole under a small O');
    assert.ok(pieces('#0000ff') > 1, `and not a big: ${pieces('#0000ff')}`);
  },
);

metric(
  'text-decoration-skip-ink cuts an underline from its glyphs’ outlines, reading no layout’s coverage',
  async () => {
    // a layout read whole costs some 0.75 ms a paragraph of links, at every
    // width a window drag lays the text out at; each glyph's ink across the
    // band is worked out once from its outline, and a new layout of known
    // text costs lookups. The text is below the window, which has painted
    // none of it
    const { node } = await render(
      '<style>body{margin:0;font:20px serif}' +
        'div{text-decoration:underline;color:#ff0000}</style>' +
        '<p style="height:2000px"></p><div id="d">gypsy</div>',
      300,
    );
    const el = view(node);
    await act();
    let read = 0;
    for (const line of linesOf(el, 'd')) {
      for (const text of line.texts) {
        const layout = text.layout as unknown as {
          coverage?: (...args: unknown[]) => unknown;
        };
        const was = layout.coverage;
        if (!was) continue;
        layout.coverage = (...args: unknown[]) => {
          read += 1;
          return was.apply(layout, args);
        };
      }
    }
    const pieces = (await fillsOf(el)).filter(
      (f) => f.style === parseColor('#ff0000') && f.h <= 2,
    );
    assert.ok(pieces.length > 1, `cut under its descenders: ${pieces.length}`);
    assert.strictEqual(read, 0, 'no coverage read');
  },
);

metric(
  'text-decoration-skip-ink draws the rule whole under a layout whose runs carry no glyphs, and reads no coverage',
  async () => {
    // CoreText's and DirectWrite's runs hand over their geometry and no
    // glyphs: reading such a layout's coverage whole costs some 0.75 ms a
    // paragraph of links at every new width, so its rule is drawn unbroken,
    // as before. The text is below the window, which has painted none of it
    const { node } = await render(
      '<style>body{margin:0;font:20px serif}' +
        'div{text-decoration:underline;color:#ff0000}</style>' +
        '<p style="height:2000px"></p><div id="d">gypsy</div>',
      300,
    );
    const el = view(node);
    await act();
    let read = 0;
    for (const line of linesOf(el, 'd')) {
      for (const text of line.texts) {
        const layout = text.layout as unknown as {
          coverage?: (...args: unknown[]) => unknown;
          lines: { runs: { run?: Record<string, unknown> }[] }[];
        };
        const was = layout.coverage;
        if (was) {
          layout.coverage = (...args: unknown[]) => {
            read += 1;
            return was.apply(layout, args);
          };
        }
        // runs as an engine hands them back that names no glyphs
        for (const r of layout.lines[text.layoutLine].runs) {
          if (r.run) r.run = { ...r.run, glyphs: undefined };
        }
      }
    }
    const pieces = (await fillsOf(el)).filter(
      (f) => f.style === parseColor('#ff0000') && f.h <= 2,
    );
    assert.strictEqual(pieces.length, 1, 'one rule, whole');
    assert.strictEqual(read, 0, 'no coverage read');
  },
);

metric(
  'text-decoration-thickness takes a percentage of the font size inside calc() as well as alone',
  async () => {
    // CSS Text Decoration 4: a percentage is of 1em; `calc(50% + 4px)` was
    // turned down, and the rule drawn as thick as `auto` (WPT's
    // css-text-decor/text-decoration-thickness-calc)
    const { node } = await render(
      '<style>body{margin:0;font:20px serif}div{text-decoration:underline;' +
        'text-decoration-skip-ink:none}#a{color:#ff0000;' +
        'text-decoration-thickness:50%}#b{color:#0000ff;' +
        'text-decoration-thickness:calc(50% + 4px)}</style>' +
        '<div id="a">xxxxxxxx</div><div id="b">xxxxxxxx</div>',
      300,
    );
    const el = view(node);
    await act();
    const fills = await fillsOf(el);
    const rule = (color: string) =>
      fills.filter((f) => f.style === parseColor(color) && f.w > f.h);
    assert.deepStrictEqual(
      rule('#ff0000').map((f) => f.h),
      [10],
      'half of 20px',
    );
    assert.deepStrictEqual(
      rule('#0000ff').map((f) => f.h),
      [14],
      'and 4px more',
    );
  },
);

metric(
  'a clamp cuts a layout its last line shares with lines it drops',
  async () => {
    // a float beside the first lines sets the paragraph a line at a time, and
    // the lines after it in one layout: the clamp keeps the first of those
    // and drops the rest, which are drawn with it unless the layout is cut
    // (WPT's css-overflow/line-clamp/line-clamp-with-floats-001)
    const { node } = await render(
      '<div id="c" style="line-clamp:4;font:16px/32px serif;white-space:pre">' +
        '<div style="float:left;width:50px;height:50px"></div>' +
        'Line 1\nLine 2\nLine 3\nLine 4\nLine 5</div>',
    );
    const lines = linesOf(view(node), 'c');
    assert.strictEqual(lines.length, 4, 'four lines kept');
    const last = lines[3].texts[0];
    const rows = COLUMN_ROWS.get(last as never);
    assert.ok(rows, 'the last line is cut to its rows');
    // the harness's layouts name no line's height: the engine's do
    const natural = last.layout.lines[last.layoutLine] as unknown as {
      y: number;
      height: number;
    };
    assert.strictEqual(rows.bottom, natural.y + natural.height, 'at its foot');
    assert.ok(
      last.layout.lines.length > last.layoutLine + 1,
      'its layout runs on past it',
    );
  },
);

test('a float past a clamp point is hidden, and one on the last line kept is cut at the clamp point', async () => {
  // a float the lines the clamp dropped reach is past the clamp point, and
  // one on the last line kept is cut at the container's content box foot
  // (CSS Overflow 4, 5.3.1; WPT's line-clamp-with-floats-003 and -005)
  const { node } = await render(
    '<style>body{margin:0}.c{line-clamp:2;font:16px/32px serif;white-space:pre}' +
      '.f{float:left;width:50px;height:50px}</style>' +
      '<div class="c" id="a">Line 1\nLine 2\n<div class="f" id="past"></div>' +
      'Line 3</div>' +
      '<div class="c" id="b">Line 1\nLine 2<div class="f" id="kept"></div>\n' +
      'Line 3</div>',
  );
  const el = view(node);
  const hidden = (id: string) => CLAMPED.has(boxOf(el, id) as never);
  assert.strictEqual(hidden('past'), true, 'past the clamp point');
  assert.strictEqual(hidden('kept'), false, 'on the last line kept');
  const ops: PaintOp[] = [];
  await fillsOf(el, ops);
  const b = boxOf(el, 'b');
  const clips = ops.filter(
    (op) => op.op === 'clip' && op.y + op.h === b.y + b.height,
  );
  assert.ok(clips.length > 0, 'cut at the content box foot');
});

test('a relative float on the last line a clamp keeps is cut at the clamp point as a layer', async () => {
  // a positioned float is painted by its stacking context, and is cut at
  // the container's content box foot there too (CSS Overflow 4, 5.3.1;
  // WPT's line-clamp-with-floats-008)
  const { node } = await render(
    '<style>body{margin:0}.c{line-clamp:2;font:16px/32px serif;white-space:pre}' +
      '.f{float:left;width:50px;height:150px;position:relative;top:-10px}</style>' +
      '<div class="c" id="b">Line 1\nLine 2<div class="f" id="kept"></div>\n' +
      'Line 3</div>',
  );
  const el = view(node);
  const ops: PaintOp[] = [];
  await fillsOf(el, ops);
  const b = boxOf(el, 'b');
  const clips = ops.filter(
    (op) => op.op === 'clip' && op.y + op.h === b.y + b.height,
  );
  assert.ok(clips.length > 0, 'cut at the content box foot');
});

metric(
  'lines made a piece at a time are balanced, beside a float and under a clamp',
  async () => {
    // WPT's text-wrap-balance-float-001: every line's room narrowed alike,
    // the float's two lines and the one past it; and -line-clamp-002,
    // whose smaller text is laid out a line at a time, the ellipsis given
    // its room on the last line the clamp keeps
    const { node } = await render(
      '<style>body{margin:0} .a{font:20px/1.5 monospace;width:23.5ch;' +
        'text-wrap:balance} .f{padding:.2em 1ch;line-height:1.2;' +
        'float:left} .b{font-family:monospace;font-size:64px;' +
        'line-height:16px;width:calc(15.1ch / 4);text-wrap-style:balance;' +
        'line-clamp:2} .b span{font-size:16px}</style>' +
        '<div class="a" id="a"><div class="f">FLOAT<br>FLOAT</div>' +
        'abc de fg hij klm nop qrst uvw xyz!</div>' +
        '<div class="b" id="b">' +
        '<span>1 2 3 4 5 6 7 8 9 0 1 2 3456789012345678901234</span></div>',
      600,
    );
    const el = view(node);
    assert.deepStrictEqual(
      lineTextsOf(el, 'a')
        .map((text) => text.trim())
        .filter((text) => text !== 'FLOAT'),
      ['abc de fg', 'hij klm', 'nop qrst uvw xyz!'],
    );
    const b = lineTextsOf(el, 'b').map((text) => text.trim());
    assert.deepStrictEqual(b, ['1 2 3 4 5 6 7', '8 9 0 1 2']);
  },
);

test('a line-clamp container with no clamp point in it neither grows to hold its floats nor shows them past its foot', async () => {
  // CSS Overflow 4, 5.3.1 has a line-clamp container cut its floats at its
  // content box's foot whether a clamp point fell in it or not (WPT's
  // line-clamp-with-floats-016 and -017)
  const { node } = await render(
    '<style>body{margin:0}.c{line-clamp:3;font:16px/32px serif;white-space:pre}' +
      '.f{float:left;width:50px;height:150px}</style>' +
      '<div class="c" id="b"><div class="f"></div>Line 1\nLine 2</div>',
  );
  const el = view(node);
  const b = boxOf(el, 'b');
  assert.strictEqual(b.height, 64, 'two lines tall, not the float');
  const ops: PaintOp[] = [];
  await fillsOf(el, ops);
  const clips = ops.filter(
    (op) => op.op === 'clip' && op.y + op.h === b.y + b.height,
  );
  assert.ok(clips.length > 0, 'cut at the content box foot');
});

metric(
  "a text's decorations cast its shadows, each with its glyphs",
  async () => {
    // a shadow is of the glyphs and their decorations (CSS Text Decoration
    // 3, 4): under the run of spaces, where no glyph casts one, the
    // underline's shadow lands 12px below the underline, and a line
    // through's 12px below it
    const { result } = await render(
      '<style>body{margin:0;background:#ffffff} p{margin:0;' +
        'font:20px/40px sans-serif;white-space:pre;color:#000000;' +
        'text-shadow:0 12px 0 #0000ff}</style>' +
        '<p style="text-decoration:underline">a          b</p>' +
        '<p style="text-decoration:line-through">a          b</p>',
    );
    const column = await pixelsIn(result.ctx, {
      x: 60,
      y: 0,
      width: 1,
      height: 80,
    });
    const rows = (pick: (r: number, g: number, b: number) => boolean) => {
      const out: number[] = [];
      for (let y = 0; y < 80; y += 1) {
        const [r, g, b] = column.slice(y * 4, y * 4 + 3);
        if (pick(r, g, b)) out.push(y);
      }
      return out;
    };
    const black = rows((r, g, b) => r < 64 && g < 64 && b < 64);
    const blue = rows((r, g, b) => r < 64 && g < 64 && b > 192);
    const under = black.filter((y) => y < 40);
    const through = black.filter((y) => y >= 40);
    assert.ok(under.length && through.length, `rules at ${black}`);
    for (const y of [...under, ...through]) {
      assert.ok(blue.includes(y + 12), `no shadow 12px under ${y}: ${blue}`);
    }
  },
);

metric(
  'break-all breaks a line of Arabic inside a word, whose letters stay joined there',
  async () => {
    // CSS Text 3, 5.2 and 5.6 (WPT's word-break-break-all-004): text that
    // reads right to left broke at its spaces alone
    const word = '\u0633\u0633\u0633\u0633';
    const all = `${word} ${word}`;
    const p = (id: string, text: string, style: string) =>
      `<p id="${id}" dir="rtl" style="margin:0;font:40px sans-serif;${style}">${text}</p>`;
    const whole = await render(p('a', all, 'width:fit-content'), 900);
    const wide = boxOf(view(whole.node), 'a').width;
    cleanup();
    const { node } = await render(
      p('b', all, `word-break:break-all;width:${wide - 2}px`) +
        p('c', `${all.slice(0, -1)}\u200d`, 'width:fit-content') +
        // and not what reads both ways, which a caret's place says nothing of
        p('d', `${all} abc`, `word-break:break-all;width:${wide - 2}px`),
      900,
    );
    const el = view(node);
    assert.deepStrictEqual(lineTextsOf(el, 'b'), [all.slice(0, -1), '\u0633']);
    const [first] = linesOf(el, 'b');
    assert.ok(Math.abs(first.width - boxOf(el, 'c').width) < 0.5, 'joined');
    assert.strictEqual(
      lineTextsOf(el, 'd').join(''),
      `${all} abc`,
      'every letter on a line',
    );
  },
);

metric('a justified line shares its room out after its last tab', async () => {
  // CSS Text 3, 7.3 (WPT's text-align-justify-tabs-*): what is before a
  // tab was spaced too, and moved what the tab sets to a stop
  const text = 'a b\tc d\te f';
  const p = (id: string, body: string, style = '') =>
    `<p id="${id}" style="margin:0;font:20px monospace;white-space:pre-wrap;width:400px;${style}">${body}</p>`;
  const { node } = await render(
    p('plain', text) +
      p('one', text, 'text-align-last:justify') +
      // a piece at a time, where an inline box has an edge
      p(
        'pieces',
        text.replace('c d', '<b style="font-weight:400;padding:0 1px">c d</b>'),
        'text-align-last:justify',
      ) +
      p(
        'same',
        text.replace('c d', '<b style="font-weight:400;padding:0 1px">c d</b>'),
      ),
    600,
  );
  const el = view(node);
  const inkOf = (id: string): number[] => {
    const start = boxOf(el, id).x;
    const at: number[] = [];
    for (const t of linesOf(el, id)[0].texts) {
      const line = t.layout.lines[t.layoutLine] as unknown as {
        runs: { start: number; x: number; width: number; text?: string }[];
      };
      const { start: from } = t.layout.lines[t.layoutLine] as unknown as {
        start: number;
      };
      for (const run of line.runs) {
        const piece = el
          .textContent()
          .slice(t.textStart, t.textEnd)
          .slice(run.start - from);
        if (/^[a-f]/.test(piece)) at.push(t.drawX + run.x - start);
      }
    }
    return at;
  };
  for (const [id, as] of [
    ['one', 'plain'],
    ['pieces', 'same'],
  ]) {
    const got = inkOf(id);
    const want = inkOf(as);
    // what starts at a stop is at it still, and the last letter alone moves
    assert.ok(Math.abs(got[1] - want[1]) < 0.5, `${id}: ${got} for ${want}`);
    assert.ok(Math.abs(got[2] - want[2]) < 0.5, `${id}: ${got} for ${want}`);
    const [line] = linesOf(el, id);
    assert.ok(Math.abs(line.width - 400) < 1, `${id} fills: ${line.width}`);
  }
});

metric(
  'Arabic letters join across the side of an inline box that has no edge between them',
  async () => {
    // WPT's css-text/boundary-shaping-009: laid out a piece at a time beside
    // an edge, each piece took the forms of a word's end and start
    const [a, b] = [
      '\u0627\u0644\u0633\u0644\u0627\u0645',
      '\u0639\u0644\u064a\u0643\u0645',
    ];
    const widths: number[] = [];
    for (const html of [
      `<p id="x">${a}${b}</p>`,
      // past the end of the word in a left-to-right box, and its start side
      `<p id="x">${a}<span style="padding-left:10px">${b}</span></p>`,
      `<p id="x" dir="rtl">${a}<span style="padding-left:10px">${b}</span></p>`,
      `<p id="x"><span style="margin-right:10px">${a}</span>${b}</p>`,
      // between the two words
      `<p id="x">${a}<span style="padding-right:10px">${b}</span></p>`,
      `<p id="x">${a}</p>`,
      `<p id="x">${b}</p>`,
    ]) {
      const { node } = await render(
        `<style>p{font:36px sans-serif}</style>${html}`,
        600,
      );
      widths.push(linesOf(view(node), 'x')[0].width);
      cleanup();
    }
    const [joined, ltr, rtl, start, apart, one, two] = widths;
    assert.ok(Math.abs(one + two - joined) > 0.5, 'the letters join');
    for (const w of [ltr, rtl, start]) {
      assert.ok(Math.abs(w - joined - 10) < 0.5, `${w} for ${joined + 10}`);
    }
    assert.ok(Math.abs(apart - one - two - 10) < 0.5, `${apart}`);
  },
);

metric(
  'Arabic letters join the ones beside them in another weight, slant or size',
  async () => {
    // WPT's css-text/shaping-002, -003 and -008: an engine shapes what is in
    // two faces apart, so each letter of a word took the form it has alone
    const ain = '\u0639';
    const alef = '\u0627';
    const widthOf = async (html: string): Promise<number> => {
      const { node } = await render(
        `<style>p{font:36px sans-serif}</style><p id="x">${html}</p>`,
        600,
      );
      const el = view(node);
      // and nothing is put in the document's text for it
      if (!html.includes('\u200d')) {
        assert.strictEqual(
          el.textContent().trim(),
          html.replace(/<[^>]*>/g, ''),
        );
      }
      const { width } = linesOf(el, 'x')[0];
      cleanup();
      return width;
    };
    for (const css of ['font-weight:bold', 'font-size:48px']) {
      const span = (text: string) => `<span style="${css}">${text}</span>`;
      const got = await widthOf(ain + span(ain) + ain);
      const want = await widthOf(
        `${ain}\u200d${span(`\u200d${ain}\u200d`)}\u200d${ain}`,
      );
      const apart = await widthOf(
        `${ain}\u200c${span(`\u200c${ain}\u200c`)}\u200c${ain}`,
      );
      assert.ok(Math.abs(want - apart) > 1, `${css}: joining shows`);
      assert.ok(Math.abs(got - want) < 0.5, `${css}: ${got} for ${want}`);
      // an alef joins nothing after it
      const after = await widthOf(alef + span(ain));
      const alone = await widthOf(`${alef}\u200c${span(`\u200c${ain}`)}`);
      assert.ok(Math.abs(after - alone) < 0.5, `${css}: after an alef`);
    }
  },
);

test('-webkit-text-stroke draws the outlines of the glyphs, over the fill or under it as paint-order says', async () => {
  // WPT's css/fill-stroke/paint-order-001: the text was drawn unstroked
  const { result } = await render(
    '<style>body{margin:0;background:#fff}p{margin:0;height:100px;font:80px/100px sans-serif;' +
      'color:#0000ff;-webkit-text-stroke:8px #ff0000}</style>' +
      '<p>I</p><p style="paint-order:stroke">I</p>' +
      '<p style="-webkit-text-fill-color:transparent;-webkit-text-stroke-width:2px">I</p>' +
      '<p style="-webkit-text-stroke-width:0">I</p>',
    400,
  );
  await act();
  // each I's own colours along a row through its middle
  const along = async (y: number) => {
    const data = await pixelsIn(result.ctx, { x: 0, y, width: 60, height: 1 });
    let red = 0;
    let blue = 0;
    for (let i = 0; i < data.length; i += 4) {
      const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
      if (r > 200 && g < 60 && b < 60) red += 1;
      if (b > 200 && g < 60 && r < 60) blue += 1;
    }
    return { red, blue };
  };
  const over = await along(50);
  const under = await along(150);
  const hollow = await along(250);
  const none = await along(350);
  assert.strictEqual(none.red, 0);
  assert.ok(none.blue > 4, `the stem, ${none.blue}`);
  // half the pen is inside the stem, and half outside
  assert.ok(over.red >= 12, `the stroke, ${over.red}`);
  assert.ok(over.blue < none.blue, `over the stem, ${over.blue}`);
  assert.strictEqual(under.blue, none.blue, 'the stem whole, over its stroke');
  assert.ok(under.red >= 5, `and the half outside it, ${under.red}`);
  assert.ok(hollow.red >= 2 && hollow.blue === 0, 'an outline alone');
});

metric(
  'the spaces an underline leaves out are left out with the text selected, and so is the spacing after the last letter',
  async () => {
    // WPT's css-text-decor/text-decoration-skip-spaces-005, -008 and -009.
    // A selection asks a layout for its offsets, which took the place of its
    // text, and the spaces could no longer be found
    const { node } = await render(
      '<style>body{margin:0;font:20px sans-serif}div{white-space:pre;' +
        'text-decoration:underline;color:#ff0000}::selection{' +
        'background:transparent;color:#ff0000}</style>' +
        '<div>   AB   </div>',
      300,
    );
    const el = view(node);
    await act();
    const rules = async () =>
      (await fillsOf(el))
        .filter((f) => f.style === parseColor('#ff0000') && f.h <= 2)
        .map((f) => [f.x, f.x + f.w]);
    const before = await rules();
    assert.ok(before.length > 0 && before.every(([x]) => x > 5));
    await act(() => void el.selectAll());
    const after = await rules();
    assert.ok(after.length > 0 && after.every(([x]) => x > 5), `${after}`);

    const spaced = (rule: string) =>
      '<div style="font:20px sans-serif;letter-spacing:30px;' +
      `text-decoration:underline;text-decoration-skip-spaces:${rule}">`;
    const of = async (rule: string) => {
      const { node } = await render(
        `<style>body{margin:0;color:#ff0000}</style>${spaced(rule)}AB</div>`,
        300,
      );
      await act();
      return Math.max(
        ...(await fillsOf(view(node)))
          .filter((f) => f.style === parseColor('#ff0000') && f.h <= 2)
          .map((f) => f.x + f.w),
      );
    };
    assert.strictEqual(Math.round((await of('none')) - (await of('all'))), 30);
  },
);
