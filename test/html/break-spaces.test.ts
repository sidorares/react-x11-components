// <Html> — `white-space: break-spaces` (CSS Text 3, 4.1.3): spaces kept as
// `pre-wrap` keeps them, which take room at a line's end where `pre-wrap`'s
// hang, and after each of which a line may break. WPT's
// `css/css-text/white-space/break-spaces-*` and `ws-break-spaces-*` hold the
// rest.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { act, cleanup } from 'react-x11/test';

import {
  answerMinContentExactly,
  minContentsExact,
} from '../../src/html/layout/block.js';
import { breakSpacesMemosOn } from '../../src/html/layout/inline.js';
import type { FontsLike } from '../../src/html/layout/inline.js';
import { mulberry32 } from '../mulberry32.js';
import { boxOf, findById, metric, render, view } from './harness.js';

afterEach(cleanup);
afterEach(() => answerMinContentExactly(true));

interface Lined {
  lines: { textStart: number; textEnd: number; texts: { layout: object }[] }[];
  style: { whiteSpace: string; breakSpaces: boolean };
}

/** Where each of a block's lines starts and ends, from its text's start. */
function linesOf(box: Lined): [number, number][] {
  const from = box.lines[0]?.textStart ?? 0;
  return box.lines.map((l) => [l.textStart - from, l.textEnd - from]);
}

test('break-spaces is pre-wrap that breaks after its spaces, and reads back as itself', async () => {
  const { node } = await render(
    '<div id="a" style="white-space:break-spaces"><p id="b"></p></div>' +
      '<div id="c" style="white-space:break-spaces;white-space:pre-wrap"></div>' +
      '<div id="d" style="white-space-collapse:break-spaces"></div>' +
      '<div id="e" style="white-space-collapse:break-spaces;text-wrap-mode:nowrap"></div>' +
      '<div style="white-space:break-spaces"><p id="f" style="white-space-collapse:inherit"></p></div>',
  );
  const el = view(node);
  const seen = (id: string) => {
    const style = (boxOf(el, id) as unknown as Lined).style;
    return [style.whiteSpace, style.breakSpaces];
  };
  assert.deepEqual(seen('a'), ['pre-wrap', true]);
  assert.deepEqual(seen('b'), ['pre-wrap', true], 'inherited');
  assert.deepEqual(seen('c'), ['pre-wrap', false]);
  assert.deepEqual(seen('d'), ['pre-wrap', true]);
  assert.deepEqual(seen('e'), ['pre', true], 'kept, its lines unwrapped');
  assert.deepEqual(seen('f'), ['pre-wrap', true]);
  const read = (id: string) =>
    el.computedStyle(findById(el.document, id)!)!['white-space'];
  assert.equal(read('a'), 'break-spaces');
  assert.equal(read('c'), 'pre-wrap');
  assert.equal(read('e'), 'pre');
});

metric(
  'ideographic spaces break as its spaces do, after each and taking room',
  async () => {
    // break-spaces treats other space separators as it treats spaces (CSS
    // Text 3, 4.1.3): `XX` and four ideographic spaces in three ideographic
    // spaces' room took them as a word, which no line broke inside, and set
    // the four after `XX` past the line's end (WPT's
    // trailing-ideographic-space-break-spaces-001, which sets them in a
    // face of their own). One ideographic space wide here, as a character.
    const probe = await render(
      '<style>body{margin:0}span{font:10px monospace;white-space:pre}</style>' +
        '<span id="x">X</span><span id="i">　</span>',
    );
    const rect = (el: ReturnType<typeof view>, id: string) =>
      el.elementRect(findById(el.document, id)!)!.width;
    const x = rect(view(probe.node), 'x');
    const wide = rect(view(probe.node), 'i');
    cleanup();
    const { node } = await render(
      '<style>body{margin:0} div{font:10px monospace;white-space:break-spaces;' +
        `width:${2 * x + wide}px}</style>` +
        '<div id="a">XX　　　　YY</div>' +
        // and as wide as each is, where a line breaks between two
        `<div id="b" style="width:${3 * wide}px">　　　　　</div>`,
    );
    const el = view(node);
    const lines = (id: string) => linesOf(boxOf(el, id) as unknown as Lined);
    assert.deepEqual(lines('a'), [
      [0, 3],
      [3, 6],
      [6, 8],
    ]);
    assert.deepEqual(lines('b'), [
      [0, 3],
      [3, 5],
    ]);
  },
);

metric(
  'spaces on lines taller than their line height still break as its spaces do, each line as tall as its line height',
  async () => {
    // A line the engine makes taller than its boxes, its glyphs in a face
    // other than the block's (WPT's trailing-ideographic-space-break-spaces-
    // 001, whose kana and spaces are in a fallback face), was given up to the
    // loop, which knows nothing of `break-spaces`: the spaces hung and the
    // line broke after them. A line height under the face's own stands in
    // for that face here: the engine sets each line taller than 10px.
    const { node } = await render(
      '<style>body{margin:0} div{font:20px/10px monospace;' +
        'white-space:break-spaces;width:4ch}</style>' +
        '<div id="a">XX    YY</div>',
    );
    const el = view(node);
    const box = boxOf(el, 'a') as unknown as Lined & { height: number };
    assert.deepEqual(linesOf(box), [
      [0, 4],
      [4, 8],
    ]);
    const heights = (box.lines as unknown as { height: number }[]).map(
      (l) => l.height,
    );
    assert.deepEqual(heights, [10, 10]);
    assert.equal(box.height, 20);
  },
);

metric(
  'a line breaks after a space, not before one, and a run of spaces wraps',
  async () => {
    const { node } = await render(
      '<style>body{margin:0} div{font:10px monospace;white-space:break-spaces;' +
        'width:4ch}</style>' +
        // WPT's break-spaces-before-first-char-001: `X XX` fits four
        // characters, the space after it does not, so the line breaks before
        // `XX`
        '<div id="a">X XX X</div>' +
        // ws-break-spaces-applies-to-001: four spaces, one of which fits
        // after `123`, and the rest begin the next line
        '<div id="b">123    8</div>' +
        // a word as wide as its line, with no break before it: its space goes
        // on the line past its end, the first place a line may break after it
        '<div id="c">XXXX  Y</div>',
    );
    const el = view(node);
    const lines = (id: string) => linesOf(boxOf(el, id) as unknown as Lined);
    assert.deepEqual(lines('a'), [
      [0, 2],
      [2, 6],
    ]);
    assert.deepEqual(lines('b'), [
      [0, 4],
      [4, 8],
    ]);
    assert.deepEqual(lines('c'), [
      [0, 5],
      [5, 7],
    ]);
  },
);

metric(
  "a table's cell is as narrow as its text breaks after its spaces",
  async () => {
    // a cell's min-content width was read off its laid-out words, and the
    // spaces break-spaces keeps are laid out as no-break spaces, so its text
    // was one word, and the table as wide as all of it (WPT's
    // ws-break-spaces-applies-to-006 and -007)
    const { node } = await render(
      '<style>body{margin:0} div{font:10px monospace;' +
        'white-space:break-spaces}</style>' +
        '<div id="t" style="display:table;width:4ch"><div id="c" ' +
        'style="display:table-cell">123    8</div></div>' +
        '<div id="i" style="display:inline-table;width:4ch">123    8</div>',
    );
    const el = view(node);
    const lines = (id: string) => linesOf(boxOf(el, id) as unknown as Lined);
    const width = (id: string) => boxOf(el, id).width;
    assert.deepEqual(lines('c'), [
      [0, 4],
      [4, 8],
    ]);
    assert.ok(Math.abs(width('t') - width('c')) < 0.01, `${width('t')}`);
    assert.ok(width('t') < 30, `the table is ${width('t')} wide`);
    // and an inline table's, its cell anonymous
    assert.ok(width('i') < 30, `the inline table is ${width('i')} wide`);
  },
);

// a long ProseMirror document is `break-spaces`, and in a flex item: its
// narrowest was read off its lines with the spaces as no-break spaces, then
// refused and probed a word a line, and Speedometer's TipTap never finished
// a step
metric(
  "a flex item's automatic minimum lays out no word of a break-spaces paragraph",
  async () => {
    const words = ['a', 'quiet', 'Combray', 'well?', 'mot-clé', 'inoubliable,'];
    const random = mulberry32(7919);
    let paragraphs = '';
    for (let p = 0; p < 12; p += 1) {
      let text = '';
      for (let k = 0; k < 30; k += 1) {
        const word = words[Math.floor(random() * words.length)];
        text += (k % 7 === 3 ? `<strong>${word}</strong>` : word) + ' ';
      }
      paragraphs += `<p style="margin:0">${text}</p>`;
    }
    const icon = '<svg width="24" height="24" viewBox="0 0 24 24"></svg>';
    // TipTap's page: the editor scrolls, in a column, in a row (`body`'s)
    const source =
      '<style>body{margin:0;font:14px sans-serif}' +
      '#page{display:flex;height:400px;padding:5px}' +
      '#app{flex:1;display:flex;flex-direction:column}' +
      '#ed{flex:1;overflow:auto;padding:2px 5px}' +
      '#controls{display:flex}#controls button{display:flex}' +
      '.pm{white-space:pre-wrap;white-space:break-spaces;word-wrap:break-word}' +
      '</style><div id="page"><div id="app"><div id="controls">' +
      `<button>${icon}Create</button></div>` +
      `<div id="ed"><div class="pm">${paragraphs}</div></div></div></div>`;
    const first = await render('<p>x</p>', 100);
    const manager = Object.getPrototypeOf(
      (first.result.app as unknown as { fonts: FontsLike }).fonts,
    ) as FontsLike;
    await cleanup();
    const layout = manager.layout;
    let words1 = 0;
    manager.layout = function (this: FontsLike, runs, style, options) {
      // a word laid out on its own, as a probe's line is
      const text = runs.map((run) => run.text).join('');
      if (text.trim().replace(/\u00a0/g, '') === 'Combray') words1 += 1;
      return layout.call(this, runs, style, options);
    };
    try {
      await render(source, 500);
    } finally {
      manager.layout = layout;
    }
    assert.strictEqual(words1, 0, `${words1} lines of a single word laid out`);
  },
);

// An inline box with line metrics of its own, as TipTap's bold text is in a
// system font, keeps a paragraph off the way `break-spaces` lays lines out,
// and its spaces hang. Refused its narrowest for that, the paragraph was
// probed a word a line, and Speedometer's TipTap never finished a step
test("a break-spaces paragraph's narrowest is not probed for an inline box in it", async () => {
  const before = minContentsExact();
  await render(
    '<table><tr><td style="white-space:break-spaces">' +
      'a <b style="line-height:2">quiet</b> day</td></tr></table>',
    200,
  );
  assert.ok(minContentsExact() > before, 'probed');
});

// a `break-spaces` block's narrowest is read off its lines, held to what a
// probe of it finds: spaces take room and break after each, inline boxes
// with no room of their own run through words, and a word `break-word` cut
// between two lines is one word
test('a break-spaces block comes to what a probe finds, without one', async () => {
  const words = [
    'a',
    'quiet',
    'Combray',
    'mot-clé',
    'and/or',
    'well?',
    '™',
    'inoubliable,',
    '(see',
    'it)',
    'antidisestablishmentarianism',
    '&nbsp;x&nbsp;',
  ];
  const seeds = Number(process.env.BREAK_SPACES_MIN_SEEDS ?? 6);
  const from = Number(process.env.BREAK_SPACES_MIN_FROM ?? 0);
  let answeredAny = 0;
  for (let seed = from; seed < from + seeds; seed += 1) {
    const random = mulberry32((seed + 1) * 15485863);
    const pick = (): string => words[Math.floor(random() * words.length)];
    const ids: string[] = [];
    let source =
      '<style>body{margin:0;font:14px monospace}' +
      '.w{white-space:break-spaces;margin:0}' +
      '.b{overflow-wrap:break-word}.h strong{line-height:2}</style>';
    for (let p = 0; p < 8; p += 1) {
      let text = '';
      const n = 2 + Math.floor(random() * 18);
      for (let k = 0; k < n; k += 1) {
        const word = pick();
        const roll = random();
        text +=
          roll < 0.15
            ? `<strong>${word}</strong>`
            : roll < 0.25
              ? `${word.slice(0, 2)}<b>${word.slice(2)}</b>`
              : word;
        const after = random();
        text += after < 0.05 ? '<br>' : after < 0.15 ? '    ' : ' ';
      }
      // and half have bold text with a line height of its own, whose lines
      // are laid out with their spaces hung. Those end in a word: the
      // spaces at their end are counted, as `break-spaces` has them, where
      // a probe of the lines hangs them
      const hung = random() < 0.5;
      const cls = (random() < 0.5 ? 'w b' : 'w') + (hung ? ' h' : '');
      if (hung) text = text.replace(/(?: |<br>)+$/, '');
      const width = 20 + Math.floor(random() * 200);
      ids.push(`i${p}`);
      const kind = Math.floor(random() * 5);
      const inner = `<div class="${cls}">${text}</div>`;
      source +=
        kind === 0
          ? `<div style="display:flex;width:${width}px"><div id="i${p}">${inner}</div>` +
            '<div style="flex:none;width:30px"></div></div>'
          : kind === 1
            ? `<div style="width:${width}px"><div id="i${p}" style="float:left">${inner}</div></div>`
            : kind === 2
              ? `<table style="width:${width}px;border-spacing:0"><tr><td id="i${p}">${inner}</td></tr></table>`
              : kind === 3
                ? `<div style="display:grid;width:${width}px;grid-template-columns:auto 30px"><div id="i${p}">${inner}</div><div></div></div>`
                : `<div style="width:${width}px"><span id="i${p}" style="display:inline-block">${inner}</span></div>`;
    }
    const sizes = async (exactly: boolean): Promise<number[]> => {
      answerMinContentExactly(exactly);
      const { node } = await render(source, 400);
      const out = ids.flatMap((id) => {
        const b = boxOf(view(node), id);
        return [b.width, b.height];
      });
      await cleanup();
      return out;
    };
    const before = minContentsExact();
    const answered = await sizes(true);
    answeredAny += minContentsExact() - before;
    const probed = await sizes(false);
    answerMinContentExactly(true);
    for (let i = 0; i < answered.length; i += 1) {
      assert.ok(
        Math.abs(answered[i] - probed[i]) < 0.01,
        `seed ${seed}, #${ids[i >> 1]} ${i & 1 ? 'tall' : 'wide'}: ` +
          `${answered[i]} answered, ${probed[i]} probed\n${source}`,
      );
    }
  }
  assert.ok(answeredAny > 0, 'none was answered');
});

metric(
  "a wrapped line's spaces take room, so right alignment keeps it off the edge",
  async () => {
    const { node } = await render(
      '<style>body{margin:0} div{font:10px monospace;width:5ch;' +
        'text-align:right}</style>' +
        '<div style="white-space:break-spaces"><span id="s">ab  </span>cd</div>' +
        '<div style="white-space:pre-wrap"><span id="t">ab  </span>cd</div>' +
        '<span id="m" style="font:10px monospace">x</span>',
    );
    const el = view(node);
    await act();
    const rect = (id: string) => el.elementRect(findById(el.document, id)!)!;
    const char = rect('m').width;
    const near = (a: number, b: number) => Math.abs(a - b) < 0.5;
    // `ab  cd` is six characters in five: `ab  ` and `cd`. Its spaces take
    // room, so the first line is set a character in from the left edge
    const s = rect('s');
    assert.ok(near(s.x, char), `break-spaces: ${s.x} for ${char}`);
    // where pre-wrap's hang past the edge, and the line is set flush with
    // its letters
    const t = rect('t');
    assert.ok(near(t.x, 3 * char), `pre-wrap: ${t.x} for ${3 * char}`);
  },
);

metric(
  'two lines of the same text are laid out apart, and each is drawn',
  async () => {
    // a line of a break-spaces paragraph is a layout of its own, and the
    // layout cache hands two of the same text the same layout, which the
    // paint draws once: WPT's trailing-other-space-separators-break-spaces
    // lost the second of two lines of あ so
    const { node } = await render(
      '<style>body{margin:0} div{font:10px monospace;white-space:break-spaces;' +
        'width:3ch}</style><div id="a">ab ab ab </div>',
    );
    const box = boxOf(view(node), 'a') as unknown as Lined;
    assert.deepEqual(linesOf(box), [
      [0, 3],
      [3, 6],
      [6, 9],
    ]);
    const layouts = new Set(box.lines.map((l) => l.texts[0].layout));
    assert.equal(layouts.size, 3);
  },
);

test('a line taken from the probe before is the line a probe of its own finds, and a probe keeps no layout', async () => {
  // Each line of a `break-spaces` paragraph was a probe of up to 2048
  // characters, kept by the pass's layout cache: Speedometer's TipTap
  // editor, a book in ProseMirror's `break-spaces`, kept one a line and ran
  // its tab out of heap, and laid out at its narrowest, a word a line, it
  // probed a window a word. Lines are taken from the probe before where one
  // starts where the next line does (`ProbeMemo`); generated paragraphs of
  // words and runs of spaces, at widths from a word to a sentence, break
  // where fresh probes break them.
  const random = mulberry32(Number(process.env.BREAK_SPACES_SEED ?? 7));
  const words = ['a', 'to', 'the', 'quiet', 'Combray', 'inoubliable', 'x'];
  const paragraphs: string[] = [];
  for (let p = 0; p < 6; p += 1) {
    let text = '';
    const n = 40 + Math.floor(random() * 120);
    for (let k = 0; k < n; k += 1) {
      text += words[Math.floor(random() * words.length)];
      text += ' '.repeat(1 + Math.floor(random() * (random() < 0.2 ? 6 : 1)));
    }
    paragraphs.push(text);
  }
  const html = paragraphs
    .map(
      (text, k) =>
        `<p id="p${k}" style="white-space:break-spaces;margin:0;width:${
          [3, 20, 60, 140, 300, 1][k]
        }px">${text}</p>`,
    )
    .join('');
  const lines = async (memos: boolean) => {
    breakSpacesMemosOn(memos);
    try {
      const { node } = await render(html);
      const el = view(node);
      const kept = (
        el as unknown as {
          _layouts: { _now: Map<number, unknown[]> };
        }
      )._layouts._now;
      let layouts = 0;
      for (const list of kept.values()) layouts += list.length;
      return {
        layouts,
        lines: paragraphs.map((_, k) =>
          linesOf(boxOf(el, `p${k}`) as unknown as Lined),
        ),
      };
    } finally {
      breakSpacesMemosOn(true);
      cleanup();
    }
  };
  const fresh = await lines(false);
  const taken = await lines(true);
  assert.deepEqual(taken.lines, fresh.lines);
  assert.ok(
    fresh.lines.some((l) => l.length > 50),
    'a paragraph of many lines',
  );
  // a layout a line, and none a probe
  const count = fresh.lines.reduce((n, l) => n + l.length, 0);
  assert.ok(
    taken.layouts <= count + 4,
    `${taken.layouts} layouts kept for ${count} lines`,
  );
});
