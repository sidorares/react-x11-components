// <Html> — direction and bidi.
import { afterEach, test } from 'node:test';
import assert from 'node:assert';
import { cleanup, pixelAt, waitFor } from 'react-x11/test';
import { HtmlViewNode } from '../../src/html/index.js';
import { mulberry32 } from '../mulberry32.js';
import {
  boxOf,
  extentOf,
  findById,
  linesOf,
  metric,
  render,
  view,
} from './harness.js';

afterEach(cleanup);

metric(
  'a right-to-left line with an inline-block on it reads right to left',
  async () => {
    const block =
      '<span style="display:inline-block;width:30px;height:10px"></span>';
    const { node } = await render(
      '<style>body{margin:0}p{margin:0;width:300px;direction:rtl}</style>' +
        `<p id="he">אחת ${block} שתיים</p><p id="en">Hello ${block} world</p>`,
    );
    const [he] = linesOf(view(node), 'he');
    const [one, two] = he.texts.map(extentOf);
    const heBox = he.atomics[0];
    assert.ok(
      two[1] <= heBox.x && heBox.x + heBox.box.width <= one[0],
      `the first word rightmost: ${one}, ${heBox.x}, ${two}`,
    );
    assert.ok(Math.abs(one[1] - 300) < 1, `and flush right: ${one[1]}`);
    // left-to-right words either side of it keep their order (UAX #9 N1)
    const [en] = linesOf(view(node), 'en');
    const [hello, world] = en.texts.map(extentOf);
    const enBox = en.atomics[0];
    assert.ok(
      hello[1] <= enBox.x && enBox.x + enBox.box.width <= world[0],
      `left to right inside it: ${hello}, ${enBox.x}, ${world}`,
    );
    assert.ok(Math.abs(world[1] - 300) < 1, `still flush right: ${world[1]}`);
  },
);

metric("an inline element's start side is its direction's", async () => {
  // CSS 2.1 8.6: a right-to-left element starts on its right
  const { node } = await render(
    '<p id="p" style="margin:0;direction:rtl">אחת <span style="padding-right:12px;' +
      'padding-left:4px">שתיים</span> שלוש</p>',
  );
  const [line] = linesOf(view(node), 'p');
  const inside = extentOf(line.texts[1]);
  const start = line.edges?.find((e) => e.side === 'start');
  const end = line.edges?.find((e) => e.side === 'end');
  assert.ok(start && end, 'both edges are on the line');
  assert.strictEqual(start.width, 12);
  assert.strictEqual(end.width, 4);
  assert.ok(
    Math.abs(start.x - inside[1]) < 0.5,
    'the start, right of its text',
  );
  assert.ok(
    Math.abs(end.x + end.width - inside[0]) < 0.5,
    'the end, left of it',
  );
});

metric(
  "unicode-bidi: plaintext takes a block's direction from its first strong letter",
  async () => {
    // CSS Writing Modes 3, 2.4.2 (WPT's text-overflow-string-008): Latin in
    // a right-to-left block starts at the left, and Hebrew in a left-to-right
    // one at the right, each line and the text on it
    const { node } = await render(
      '<style>body{margin:0} div{width:300px;unicode-bidi:plaintext}</style>' +
        '<div id="a" dir="rtl">ab cd</div>' +
        '<div id="b">\u05d0\u05d1 ab</div>' +
        '<div id="c" dir="rtl">\u05d0\u05d1 ab</div>',
    );
    const el = view(node);
    const [a] = linesOf(el, 'a');
    assert.ok(extentOf(a.texts[0])[0] < 1, 'Latin from the left');
    const [b] = linesOf(el, 'b');
    assert.ok(extentOf(b.texts[0])[1] > 299, 'Hebrew from the right');
    const [c] = linesOf(el, 'c');
    assert.ok(extentOf(c.texts[0])[1] > 299, 'as its direction has it too');
  },
);

metric(
  'unicode-bidi: plaintext takes no neutral of an Arabic block for a strong letter',
  async () => {
    // UAX #9 P2 goes by bidi class: U+06E9, ARABIC PLACE OF SAJDAH, is ON,
    // so a paragraph of it and a parenthesis has no strong letter and reads
    // left to right, and starts at the left (WPT's webvtt
    // u06E9_no_strong_dir, a cue's paragraph)
    const { node } = await render(
      '<style>body{margin:0} div{width:300px;unicode-bidi:plaintext}</style>' +
        '<div id="a">\u06e9)</div>',
    );
    const [a] = linesOf(view(node), 'a');
    assert.ok(extentOf(a.texts[0])[0] < 1, 'from the left');
  },
);

metric(
  "a block's unicode-bidi reaches the text beside a block in it",
  async () => {
    // CSS Writing Modes 3, 2.4.2: an override or `plaintext` on a block
    // container is its inline content's, and what is beside a block child
    // is in an anonymous block, whose `unicode-bidi` the block hands it,
    // as Blink and Gecko do (WPT's block-plaintext-003, block-override-004)
    const { node } = await render(
      '<style>body{margin:0} #a{width:300px;unicode-bidi:plaintext}' +
        '#o{direction:rtl;unicode-bidi:bidi-override}</style>' +
        '<div id="a">ab<div id="in">cd</div>\u05d0\u05d1 ef</div>' +
        '<div id="o">ab<div>cd</div>ef</div>',
    );
    const el = view(node);
    const [before, inner, after] = linesOf(el, 'a');
    assert.ok(extentOf(before.texts[0])[0] < 1, 'Latin from the left');
    assert.ok(extentOf(inner.texts[0])[0] < 1, 'the block in it, its own');
    assert.ok(extentOf(after.texts[0])[1] > 299, 'Hebrew from the right');
    const o = boxOf(el, 'o') as unknown as {
      children: { el: unknown; style: { unicodeBidi: string } }[];
    };
    const kinds = o.children.map((c) =>
      c.el ? `element ${c.style.unicodeBidi}` : c.style.unicodeBidi,
    );
    assert.deepStrictEqual(kinds, [
      'bidi-override',
      'element isolate',
      'bidi-override',
    ]);
  },
);

metric(
  'unicode-bidi: plaintext gives each paragraph a forced break starts its own direction',
  async () => {
    // UAX #9, P1: a forced break ends a paragraph, and each takes the
    // direction of its own first strong letter (WPT's
    // text-wrap-balance-bidi-001)
    const { node } = await render(
      '<style>body{margin:0} div{width:300px;unicode-bidi:plaintext;' +
        'white-space:pre-line}</style>' +
        '<div id="a">ab\n\u05d0\u05d1</div>' +
        '<div id="b">\u05d0\u05d1\nab<br>cd</div>',
    );
    const el = view(node);
    const a = linesOf(el, 'a');
    assert.strictEqual(a.length, 2, 'two lines');
    assert.ok(extentOf(a[0].texts[0])[0] < 1, 'Latin from the left');
    assert.ok(extentOf(a[1].texts[0])[1] > 299, 'then Hebrew from the right');
    assert.ok(a[1].y > a[0].y, 'under it');
    const b = linesOf(el, 'b');
    assert.strictEqual(b.length, 3, 'three lines');
    assert.ok(extentOf(b[0].texts[0])[1] > 299, 'Hebrew from the right');
    assert.ok(extentOf(b[1].texts[0])[0] < 1, 'Latin from the left');
    assert.ok(extentOf(b[2].texts[0])[0] < 1, 'and after a <br>');
  },
);

metric(
  'unicode-bidi: plaintext gives a paragraph with no strong letter left to right, whatever the paragraphs around it are',
  async () => {
    // UAX #9 P3, which the block's direction does not change (WPT's
    // dir_auto-pre-N-between-Rs)
    const { node } = await render(
      '<style>body{margin:0} div{width:300px;unicode-bidi:plaintext;' +
        'white-space:pre-line}</style>' +
        '<div id="a">\u05d0\n...!\n\u05d0</div>',
    );
    const lines = linesOf(view(node), 'a');
    assert.strictEqual(lines.length, 3, 'three lines');
    assert.ok(extentOf(lines[0].texts[0])[1] > 299, 'Hebrew from the right');
    assert.ok(
      extentOf(lines[1].texts[0])[0] < 1,
      'the neutral one from the left',
    );
    assert.ok(extentOf(lines[2].texts[0])[1] > 299, 'Hebrew again');
  },
);

metric('a right-to-left block starts at the right', async () => {
  // CSS 2.1 10.3.3: the margin that takes the slack is the one at the end,
  // the left one in a right-to-left containing block; 16.1: the indent is
  // at the start of the line; 10.3.7: so is an absolute box's static place
  const { node } = await render(
    '<div id="c" style="direction:rtl;width:300px;position:relative">' +
      '<div id="b" style="width:100px;height:10px"></div>' +
      '<p id="p" style="margin:0;text-indent:20px">word</p>' +
      '<div id="a" style="position:absolute;width:50px;height:5px"></div>' +
      '</div>' +
      '<div style="position:relative;margin-left:100px"><div id="f" ' +
      'style="position:fixed;left:0;top:0;width:10px;height:10px"></div></div>',
  );
  const el = view(node);
  const [c, b, p, a, f] = ['c', 'b', 'p', 'a', 'f'].map((id) => boxOf(el, id));
  assert.strictEqual(b.x, c.x + 200, 'a block of a set width');
  const [line] = linesOf(el, 'p');
  assert.ok(
    Math.abs(line.x + line.width - (p.x + p.width - 20)) < 0.5,
    `a line indented from the right: ${line.x + line.width}`,
  );
  assert.strictEqual(a.x, c.x + 250, 'an absolute box with auto offsets');
  assert.strictEqual(f.x, 0, "and a fixed box's containing block is the view");
});

test('right to left, a relative box set on both sides moves by its right, and a table starts at the right', async () => {
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div dir="rtl" style="width:200px">' +
      '<div id="r" style="position:relative;left:50px;right:50px;width:50px;height:10px"></div></div>' +
      '<table dir="rtl" style="border-spacing:0"><tr>' +
      '<td id="a" style="width:50px;padding:0"></td><td id="b" style="width:30px;padding:0"></td>' +
      '</tr></table>',
    400,
  );
  const el = view(node);
  // at the right of its 200px block, then 50px back to the left
  assert.strictEqual(boxOf(el, 'r').x, 100);
  const a = boxOf(el, 'a');
  const b = boxOf(el, 'b');
  assert.strictEqual(a.x, b.x + b.width, 'the first cell at the right');
});

metric(
  'unicode-bidi overrides and embeds as its controls do, and they are no text',
  async () => {
    // carried out as the bidi controls it stands for, which are laid out
    // and are no text of the document's: the text, a caret and a
    // selection skip them (CSS Writing Modes 3, 2.4.2)
    const { node } = await render(
      '<p style="margin:0">ab<span style="direction:rtl;unicode-bidi:bidi-override">' +
        'cde</span>fg <bdo dir="rtl">hij</bdo></p>',
    );
    const el = view(node);
    assert.strictEqual(el.textContent(), 'abcdefg hij');
    const at = (i: number) => el.textCaretRect(i)!.x;
    // `cde` is drawn `edc`: before `d` is right of before `e`. The carets
    // at the run's two ends are the engine's to place, on either side.
    assert.ok(at(3) > at(4), `d at ${at(3)}, e at ${at(4)}`);
    // and the text on either side reads on
    assert.ok(at(1) < at(3) && at(6) < at(7));
    // `<bdo dir="rtl">` overrides by the UA sheet's rule
    assert.ok(at(9) > at(10), `i at ${at(9)}, j at ${at(10)}`);
  },
);

test('HTML isolates what has a dir of its own and a <bdi>, and a <bdo> overrides', async () => {
  const { node } = await render(
    '<p id="a" dir="rtl">x</p><span id="b" dir="ltr">y</span>' +
      '<bdi id="c">z</bdi><bdo id="d" dir="rtl">w</bdo>',
  );
  const el = view(node);
  const of = (id: string) =>
    (boxOf(el, id) as unknown as { style: { unicodeBidi: string } }).style
      .unicodeBidi;
  // a <bdi> is isolated, its direction its text's (HTML 15.3.5), where it
  // was plaintext, which comes to the same for a run of one paragraph
  assert.deepStrictEqual(['a', 'b', 'c', 'd'].map(of), [
    'isolate',
    'isolate',
    'isolate',
    'isolate-override',
  ]);
});

/** Where each of a document's letters is drawn, left to right: its
 *  centre, from the band a range of it alone makes. */
function visualOrder(el: HtmlViewNode, letters: string): string {
  const text = el.textContent();
  const centre = (ch: string): number => {
    const at = text.indexOf(ch);
    const [band] = el.textRangeRects(at, at + 1);
    assert.ok(band, `${ch} is drawn`);
    return band.x + band.width / 2;
  };
  return [...letters].sort((a, b) => centre(a) - centre(b)).join('');
}

metric(
  "an override opened outside an element's edges and closed inside them reorders across them",
  async () => {
    // A paragraph with an inline box's edges in it is laid out a piece at
    // a time, and a piece was ordered by the engine alone: `de` and `f`
    // were read as though no override had opened before them, left to
    // right. They are ordered by the paragraph's levels now (#149).
    const { node } = await render(
      '<p style="margin:0;font:20px monospace">a\u202ebc<span ' +
        'style="padding:0 4px">de</span>f\u202cg</p>',
    );
    assert.strictEqual(visualOrder(view(node), 'abcdefg'), 'afedcbg');
  },
);

metric(
  'a neutral at the edge of a piece takes the direction around it',
  async () => {
    // an image between two English words in a right-to-left paragraph is
    // among them, and so are the spaces either side of it (UAX #9, N1):
    // laid out apart, the space before `world` read as the paragraph
    // does, and went to its right
    const { node } = await render(
      '<p dir="rtl" style="margin:0;font:20px monospace">Hello <img id="i" ' +
        'style="width:10px;height:10px"> world</p>',
    );
    const el = view(node);
    const text = el.textContent();
    const band = (i: number) => el.textRangeRects(i, i + 1)[0];
    const image = boxOf(el, 'i');
    const w = band(text.indexOf('w'));
    const o = band(text.indexOf('o'));
    assert.ok(
      o.x + o.width < image.x && w.x > image.x + image.width,
      'Hello, the image, world',
    );
    const gap = w.x - (image.x + image.width);
    assert.ok(Math.abs(gap - w.width) < 1, `a space before world: ${gap}`);
  },
);

metric(
  'an element bidi splits apart on a line is drawn as a fragment a part',
  async () => {
    // `c` and `d` are the span's and `e` is not, and reordered, `e` goes
    // between them: the span is two boxes, not one across `e` (CSS 2.1
    // 9.10), whose background showed behind a letter not its own
    const { result, node } = await render(
      '<p style="margin:0;font:20px monospace">a\u202eb<span ' +
        'style="background:#0000ff">c\u202dd</span>e\u202c\u202cf</p>',
    );
    const el = view(node);
    assert.strictEqual(visualOrder(el, 'abcdef'), 'adecbf');
    const text = el.textContent();
    const at = (node as unknown as { abs: { x: number; y: number } }).abs;
    // across the letter's middle, some of which its glyph leaves bare
    const blue = async (ch: string) => {
      const i = text.indexOf(ch);
      const band = el.textRangeRects(i, i + 1)[0];
      const y = Math.round(at.y + band.y + band.height / 2);
      for (let x = band.x + 1; x < band.x + band.width - 1; x += 1) {
        const [r, g, b] = await pixelAt(result.ctx, Math.round(at.x + x), y);
        if (b > 200 && r < 60 && g < 60) return true;
      }
      return false;
    };
    await waitFor(async () => {
      assert.ok(await blue('c'), 'behind c');
      assert.ok(await blue('d'), 'behind d');
      assert.ok(!(await blue('e')), 'not behind e');
    });
  },
);

metric(
  'left-to-right isolates in a left-to-right paragraph leave it as it is written',
  async () => {
    // Wikipedia's skin isolates every citation's `[8]`. An isolate's
    // contents are a level up from the paragraph's, by two, so nothing
    // in it can come to read right to left, and the paragraph is laid out
    // and drawn as one without its controls. Taken for one that could be
    // reordered, every such paragraph went a piece at a time, ordered by
    // levels resolved again for each of its lines at each width — and a
    // line put in visual order is not justified, so each line with a
    // citation on it was left at its start
    const cite = (bidi: string) =>
      `<sup style="unicode-bidi:${bidi}">[1]</sup>`;
    const para = (bidi: string) =>
      '<p id="p" style="margin:0;width:180px;font:16px monospace;text-align:justify">' +
      `The window system ${cite(bidi)} draws what clients ask, and the ` +
      `toolkits ${cite(bidi)} on top of it draw the widgets ${cite(bidi)}.` +
      '</p>';
    const placed = async (bidi: string) => {
      const { node } = await render(para(bidi));
      const el = view(node);
      const text = el.textContent().replace(/[\u2066-\u2069]/g, '');
      const full = el.textContent();
      // every letter of the document's own text, by where it is drawn
      const at: string[] = [];
      for (let i = 0, j = 0; i < full.length; i += 1) {
        if (/[\u2066-\u2069]/.test(full[i])) continue;
        const [band] = el.textRangeRects(i, i + 1);
        at.push(`${text[j]}@${band.x.toFixed(1)},${band.y.toFixed(1)}`);
        j += 1;
      }
      return { text, at, lines: linesOf(el, 'p').length };
    };
    const isolated = await placed('isolate');
    const plain = await placed('normal');
    assert.strictEqual(isolated.text, plain.text);
    assert.strictEqual(isolated.lines, plain.lines, 'the same lines');
    assert.deepStrictEqual(isolated.at, plain.at, 'every letter in its place');
  },
);

metric(
  'a space before a bidi control that a piece ends on takes its room',
  async () => {
    // the engine strips the spaces a piece ends on, before a control as
    // well, and they are measured back where the line goes on after them:
    // through the override `ab ` ends on, which hid them
    const { node } = await render(
      '<p style="margin:0;font:20px monospace">ab \u202e<span id="s" ' +
        'style="padding:0 4px">cd</span>\u202c ef</p>',
    );
    const el = view(node);
    const b = el.textRangeRects(1, 2)[0];
    const s = el.elementRect(findById(el.document, 's')!)!;
    const gap = s.x - (b.x + b.width);
    assert.ok(Math.abs(gap - b.width) < 1, `a space after b: ${gap}`);
    assert.strictEqual(visualOrder(el, 'abcdef'), 'abdcef');
  },
);

metric(
  'a word split into pieces by its levels is still one word to a float',
  async () => {
    // the pieces of `abcde` a level at a time run on from one another, as
    // the fragment ran on from the text before it (#420's joins): a float
    // too narrow for the word is as wide as all of it, padding and all
    const { node } = await render(
      '<div style="width:30px;font:20px monospace"><div id="f" ' +
        'style="float:left">a\u202eb<span style="padding:0 2px">c' +
        '</span>d\u202ce</div></div>',
    );
    const el = view(node);
    const a = el.textRangeRects(0, 1)[0];
    const width = boxOf(el, 'f').width;
    assert.ok(
      Math.abs(width - (5 * a.width + 4)) < 1,
      `five letters and the padding: ${width} for ${a.width}`,
    );
  },
);

metric(
  'a piece split by its levels keeps the spaces pre-wrap hangs at its end',
  async () => {
    // `d` is under the override and `e` is not, so their fragment is laid
    // out again a level at a time, and the spaces `e` ends the block on
    // are the last piece's: its box covers them and they take room
    const { node } = await render(
      '<p style="margin:0;font:20px monospace;white-space:pre-wrap">' +
        'a\u202eb<span style="padding:0 2px">c</span>d\u202c<span ' +
        'id="s" style="background:#0000ff">e  </span></p>',
    );
    const el = view(node);
    const text = el.textContent();
    const a = el.textRangeRects(0, 1)[0];
    const s = el.elementRect(findById(el.document, 's')!)!;
    assert.ok(
      Math.abs(s.width - 3 * a.width) < 1,
      `e and its two spaces: ${s.width} for ${a.width}`,
    );
    const e = el.textRangeRects(text.indexOf('e'), text.indexOf('e') + 1)[0];
    assert.ok(Math.abs(s.x - e.x) < 1, `from e on: ${s.x}, ${e.x}`);
  },
);

test('a right-to-left line of inline-blocks wider than its room starts at its right and spills past its left', async () => {
  // CSS Text 3, 7.1: a line that does not fit starts at its start edge,
  // which a right-to-left one has at its right, as a line of text already
  // did; one of atomics stood at the left and spilled past its end, so a
  // scroller had nothing to scroll (WPT's css-overflow/scroll-markers/
  // scroll-buttons-enabled-rtl)
  const { node } = await render(
    '<style>body{margin:0}#s{width:100px;height:20px;overflow:auto;' +
      'white-space:nowrap;direction:rtl}#s div{display:inline-block;' +
      'width:100px;height:10px}</style><div id="s"><div id="a"></div>' +
      '<div id="b"></div></div>',
  );
  const el = view(node);
  const s = boxOf(el, 's');
  assert.deepStrictEqual(
    [boxOf(el, 'a').x - s.x, boxOf(el, 'b').x - s.x],
    [0, -100],
    'the first at the right, the second past the left',
  );
  const state = el.scrollStateOf(findById(el.document, 's')!);
  assert.strictEqual(state?.width, 200, 'and scrolls');
});

metric(
  'a right-to-left mark gives a dir=auto paragraph its direction',
  async () => {
    // RIGHT-TO-LEFT MARK is a strong character with no letter, and a
    // `dir=auto` paragraph that starts with one is right to left, its Latin
    // set from the right (WPT's text-align-start-009); a LEFT-TO-RIGHT MARK
    // before Hebrew makes it left to right
    const { node } = await render(
      '<style>body{margin:0} div{width:300px;text-align:start}</style>' +
        '<div id="a" dir="auto">\u200fab cd</div>' +
        '<div id="b" dir="auto">\u200e\u05d0\u05d1</div>',
    );
    const el = view(node);
    const [a] = linesOf(el, 'a');
    assert.ok(extentOf(a.texts[0])[1] > 299, 'from the right');
    const [b] = linesOf(el, 'b');
    assert.ok(extentOf(b.texts[0])[0] < 1, 'from the left');
  },
);

metric(
  'an override holds past a line feed it keeps, in every paragraph',
  async () => {
    // a line feed ends every override open at it to UAX #9, where the box's
    // `unicode-bidi` is for all of its text (WPT's pre-wrap-align-*-003)
    const { node } = await render(
      '<div id="t" dir="rtl" style="font:20px monospace;width:30ch;' +
        'white-space:pre-wrap;unicode-bidi:bidi-override">ab\ncd\n<b>ef\ngh</b></div>',
      600,
    );
    const el = view(node);
    // each pair reversed: the first letter of each to the right of the second
    for (const at of [0, 3, 6, 9]) {
      const first = el.textCaretRect(at)!;
      const second = el.textCaretRect(at + 1)!;
      assert.ok(first.x > second.x, `the pair at ${at} reversed`);
    }
  },
);

test('a character of the supplementary planes has the level its bidi class gives it', async () => {
  // bidi-js reads a code unit at a time and takes a surrogate for a
  // left-to-right letter, so Cypriot and Adlam were left-to-right text and
  // an emoji a strong letter. The levels are resolved over stand-ins of
  // each character's class (`bidiText`), as ntk resolves the ones it
  // orders a line by, and the two agree letter for letter
  const { bidiText, embeddingLevelsOf } =
    await import('../../src/html/direction.js');
  const levels = (text: string, direction: 'ltr' | 'rtl' = 'ltr') => [
    ...embeddingLevelsOf(text, direction),
  ];
  const cypriot = '\u{10800}\u{10830}';
  assert.deepStrictEqual(levels(`a ${cypriot} b`), [0, 0, 1, 1, 1, 1, 0, 0]);
  assert.deepStrictEqual(levels('\u{1E900} 12'), levels('אא 12'));
  // an emoji is neutral: between Hebrew words it is at their level
  assert.deepStrictEqual(levels('א \u{1F600} ב', 'rtl'), [1, 1, 1, 1, 1, 1]);
  // a left-to-right letter of the planes is one still, and a text with
  // nothing of the planes is handed over as it is
  assert.deepStrictEqual(levels('א \u{1D400} ב', 'rtl'), [1, 1, 2, 2, 1, 1]);
  const plain = 'abc א';
  assert.strictEqual(bidiText(plain), plain);
  assert.strictEqual(bidiText(`x${cypriot}`).length, 5);
});

metric('text-overflow cuts a line that turns where it is drawn', async () => {
  // CSS Overflow 3, 5.1: the ellipsis hides what is at the line's end as
  // it is drawn, so the letters an override reverses lose their first,
  // which is drawn last (WPT's text-overflow-027 and -029). Cut where it
  // is in the text, "Test passedfailed" kept "Test ailed".
  const box = 'font:20px monospace;white-space:nowrap;overflow:hidden';
  const { node } = await render(
    `<style>body{margin:0} div{${box};text-overflow:ellipsis}</style>` +
      '<div id="d" style="width:12.3ch">Test ‮deliafdessap‬</div>' +
      '<div id="r" dir="rtl" style="width:10.3ch">‮FEDCBA‬ 123456</div>',
  );
  const el = view(node);
  const ch = el.textRangeRects(0, 1)[0].width;
  const [line] = linesOf(el, 'd');
  const cut = line.texts.find((t) => t.shown);
  assert.ok(cut, 'the reversed text is drawn clipped');
  const [left, right] = cut.shown!;
  // "passed" kept, at the line's visual start of that text
  assert.ok(
    Math.abs(right - left - 6 * ch) < 1,
    `six letters: ${right - left}`,
  );
  const mark = line.texts[line.texts.length - 1];
  const markLeft = mark.drawX + mark.layout.lines[0].x;
  assert.ok(
    Math.abs(markLeft - 11 * ch) < 1,
    `the ellipsis after them: ${markLeft / ch}ch`,
  );
  // and in a right-to-left line, at its left: "…56 FEDCBA"
  const [rtl] = linesOf(el, 'r');
  const kept = rtl.texts.find((t) => t.shown);
  assert.ok(kept, 'the turned text in a right-to-left line too');
  const shown = kept.shown!;
  assert.ok(
    Math.abs(shown[1] - shown[0] - 2 * ch) < 1,
    `two digits: ${(shown[1] - shown[0]) / ch}ch`,
  );
});

metric(
  'an isolate stands among words of another direction where an inline-block would',
  async () => {
    // an isolate's marks are at the level of what is around it (UAX #9 X9,
    // L2), and were dropped with the rest of the controls as a line's pieces
    // were ordered: a word in a larger font and the `<bdi>` after it were one
    // run to reverse, and changed places. An inline-block is a neutral in the
    // line as an isolate is, and shares none of that (WPT's css-overflow/
    // line-clamp/line-clamp-with-text-overflow-string-005)
    const lines: [string, string][] = [
      ['rtl', '<b id="a">XXX</b><q id="i" dir="rtl">A ום</q>'],
      ['rtl', '<b id="a">XXX</b><q id="i" dir="ltr">abc</q>'],
      ['rtl', '<q id="i" dir="rtl">A ום</q><b id="a">XXX</b>'],
      ['rtl', '<b id="a">XXX</b><q id="i" dir="ltr">abc</q><b id="z">YY</b>'],
      ['rtl', '<b id="a">XXX</b><q id="i" dir="ltr">abc</q><b id="z">אב</b>'],
      ['ltr', '<b id="a">אב</b><q id="i" dir="ltr">abc</q>'],
      ['ltr', '<b id="a">אב</b><q id="i" dir="rtl">גד</q><b id="z">הו</b>'],
      ['ltr', '<b id="a">XXX</b><q id="i" dir="rtl">גד</q><b id="z">הו</b>'],
      // in the font of the words beside it, after a piece in another
      [
        'rtl',
        '<b id="a">XXX</b><u id="y">YY</u><q id="i" dir="ltr">ab</q>' +
          '<u id="z">VV</u>',
      ],
    ];
    const page = (isolate: string) =>
      '<style>body{margin:0}p{margin:0;width:300px;font:10px/40px sans-serif}' +
      `b{font:30px/40px sans-serif}u{text-decoration:none}</style>` +
      lines
        .map(([dir, html], n) => {
          const inside = html
            .replace(/id="/g, `id="${n}`)
            .replace(/<q/g, isolate)
            .replace(/<\/q/g, `</${/\w+/.exec(isolate)![0]}`);
          return `<p dir="${dir}">${inside}</p>`;
        })
        .join('');
    const places = async (isolate: string) => {
      const { node, result } = await render(page(isolate));
      const el = view(node);
      const at = lines.map(([, html], n) =>
        [...html.matchAll(/id="(\w)"/g)].map(([, id]) => {
          const rect = el.elementRect(findById(el.document, `${n}${id}`)!)!;
          return [id, rect.x, rect.x + rect.width] as const;
        }),
      );
      result.unmount();
      return at;
    };
    const isolates = await places('<bdi');
    const blocks = await places('<span style="display:inline-block"');
    isolates.forEach((line, n) => {
      line.forEach(([id, left, right], k) => {
        const [, from, to] = blocks[n][k];
        assert.ok(
          Math.abs(left - from) < 1.5 && Math.abs(right - to) < 1.5,
          `line ${n}, ${id}: ${left}..${right}, not ${from}..${to}`,
        );
      });
    });
  },
);

metric(
  'words and isolates of any direction stand in a line where inline-blocks would',
  async () => {
    // the case above over lines made up: a third of them were wrong while an
    // isolate's marks were dropped. `BIDI_SEEDS` sweeps more, and `BIDI_FROM`
    // starts at one
    const from = Number(process.env.BIDI_FROM ?? 1);
    const seeds = Number(process.env.BIDI_SEEDS ?? 3);
    for (let seed = from; seed < from + seeds; seed += 1) {
      const random = mulberry32(seed);
      const pick = <T>(of: T[]): T => of[Math.floor(random() * of.length)];
      const word = () => pick(['abc', 'XY', 'אבג', 'דה', '12', 'a1', 'ו7']);
      const lines = Array.from({ length: 25 }, (_, n) => {
        const count = 2 + Math.floor(random() * 4);
        const words = Array.from({ length: count }, (_, k) => {
          const kind = random();
          const id = `id="w${n}-${k}"`;
          const space = random() < 0.3 ? ' ' : '';
          if (kind < 0.35) return `<b ${id}>${word()}</b>${space}`;
          if (kind < 0.55) return `<u ${id}>${word()}</u>${space}`;
          const more = random() < 0.4 ? ` ${word()}` : '';
          const dir = pick(['ltr', 'rtl']);
          return `<q ${id} dir="${dir}">${word()}${more}</q>${space}`;
        });
        const dir = pick(['ltr', 'rtl']);
        return { count, html: `<p dir="${dir}">${words.join('').trim()}</p>` };
      });
      const places = async (tag: string) => {
        const { node, result } = await render(
          '<style>body{margin:0}p{margin:0;width:600px;font:10px/30px ' +
            'sans-serif}b{font:20px/30px sans-serif}u{text-decoration:none}' +
            'span{display:inline-block}</style>' +
            lines
              .map(({ html }) => html.replace(/(<\/?)q/g, `$1${tag}`))
              .join(''),
        );
        const el = view(node);
        const at = lines.map(({ count }, n) =>
          Array.from({ length: count }, (_, k) => {
            const rect = el.elementRect(findById(el.document, `w${n}-${k}`)!)!;
            return [rect.x, rect.x + rect.width];
          }),
        );
        result.unmount();
        return at;
      };
      const isolates = await places('bdi');
      const blocks = await places('span');
      lines.forEach(({ html }, n) => {
        isolates[n].forEach(([left, right], k) => {
          const [a, b] = blocks[n][k];
          assert.ok(
            Math.abs(left - a) < 2 && Math.abs(right - b) < 2,
            `seed ${seed}, word ${k} of ${html}: ${left}..${right}, not ${a}..${b}`,
          );
        });
      });
    }
  },
);

metric(
  'a right-to-left float shrunk to its text has its text-indent in its width',
  async () => {
    const { node } = await render(
      ['ltr', 'rtl']
        .map(
          (dir) =>
            `<p id=${dir} dir=${dir} style="float:left;text-indent:30px">abc</p>`,
        )
        .join(''),
    );
    const wide = (id: string) => boxOf(view(node), id)!.width;
    assert.ok(
      Math.abs(wide('rtl') - wide('ltr')) < 0.1,
      `${wide('rtl')} ${wide('ltr')}`,
    );
  },
);

metric(
  'a block element isolates what it holds where a page sets it inline, and sets plain text as a span does',
  async () => {
    // HTML 15.3.3 to 15.3.8 (WPT's unicode-bidi-ua-rules)
    // a number after Hebrew goes to its left, and one after an isolate that
    // holds the Hebrew stays after it
    const last = async (tag: string) => {
      const { node, result } = await render(
        `<style>#r{width:300px}#i{display:inline;margin:0}</style>` +
          `<div id="r">1 <${tag} id="i">\u05d0\u05d1</${tag.split(' ')[0]}> 2</div>`,
      );
      const el = view(node);
      const x = el.elementRect(findById(el.document, 'i') as never)!.x;
      result.unmount();
      return Math.round(x);
    };
    assert.notDeepStrictEqual(await last('p'), await last('span'));
    assert.deepStrictEqual(await last('p'), await last('bdi dir=ltr'));
    const plain = async (tag: string) => {
      const { node, result } = await render(
        `<style>#r{width:60px;white-space:break-spaces}#i{display:inline;margin:0}</style>` +
          `<div id="r"><${tag} id="i">one   </${tag}>two</div>`,
      );
      const lines = linesOf(view(node), 'r').map((l) => l.texts.length);
      result.unmount();
      return lines;
    };
    assert.deepStrictEqual(await plain('p'), await plain('span'));
  },
);
