// <Html> — `text-spacing-trim` (CSS Text 4, 9.3): fullwidth punctuation
// two of which stand side by side, one of them set at half its width with
// the face's `halt` (or `vhal` down a vertical line). WPT's
// `css/css-text/text-spacing-trim/` holds the rest, in Noto CJK subsets
// that have the alternates; here the faces have none, so what is checked
// is which characters are asked for them.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afterEach, test } from 'node:test';
import { cleanup, waitFor } from 'react-x11/test';

import {
  drawnText,
  findById,
  linesOf,
  metric,
  render,
  view,
} from './harness.js';
import {
  TrimClass,
  trimClass,
  trimsAfter,
  trimsBefore,
} from '../../src/html/layout/spacing-trim.js';

afterEach(cleanup);

interface Run {
  text: string;
  features?: Readonly<Record<string, number>>;
}

/** Each of a block's lines: its text, then each run of it that asks for
 *  `halt`, in brackets. */
async function marked(source: string, id = 'p'): Promise<string[]> {
  const { node } = await render(source, 400);
  const el = view(node);
  const all = drawnText(el);
  return linesOf(el, id).map((line) => {
    const seen = new Set<Run>();
    let out = '';
    for (const text of line.texts) {
      const natural = text.layout.lines[text.layoutLine] as unknown as {
        runs: { span?: Run }[];
      };
      for (const run of natural.runs) {
        const span = run.span;
        if (!span || seen.has(span)) continue;
        seen.add(span);
        if (span.features?.halt) out += `[${span.text}]`;
      }
    }
    const at = line as unknown as { textStart: number; textEnd: number };
    return all.slice(at.textStart, at.textEnd) + out;
  });
}

const PAGE = '<style>body{margin:0} p{font:20px/1 sans-serif;margin:0}</style>';

test('a punctuation is of the class its language puts its glyph in', () => {
  // a full stop and a comma are centred only in Traditional Chinese
  assert.equal(trimClass(0x3002, 'ja', false), TrimClass.Close);
  assert.equal(trimClass(0x3002, 'zh-hans', false), TrimClass.Close);
  assert.equal(trimClass(0x3002, 'zh-hant', false), TrimClass.Middle);
  // a colon at the left only in Simplified Chinese, and turned down a line
  // only in Japanese; a semicolon upright down a line in all three
  assert.equal(trimClass(0xff1a, 'zh-hans', false), TrimClass.Close);
  assert.equal(trimClass(0xff1a, 'ja', false), TrimClass.Middle);
  assert.equal(trimClass(0xff1a, 'ja', true), TrimClass.Middle);
  assert.equal(trimClass(0xff1a, 'zh-hant', true), TrimClass.Other);
  assert.equal(trimClass(0xff1b, 'ja', true), TrimClass.Other);
  // quotes proportional in Japanese
  assert.equal(trimClass(0x201c, 'ja', false), TrimClass.OpenNarrow);
  assert.equal(trimClass(0x201c, 'zh-hans', false), TrimClass.Open);
  assert.equal(trimClass(0x3000, 'ja', false), TrimClass.Middle);
});

test('a closing punctuation is trimmed before another or a middle one, and an opening one after anything but another letter', () => {
  const { Open, Close, Middle, OpenNarrow, CloseNarrow, Other } = TrimClass;
  assert.ok(trimsBefore(Close, Close));
  assert.ok(trimsBefore(Close, CloseNarrow));
  assert.ok(trimsBefore(Close, Middle));
  assert.ok(!trimsBefore(Close, Open));
  assert.ok(!trimsBefore(Middle, Middle));
  assert.ok(trimsAfter(Open, Open));
  assert.ok(trimsAfter(OpenNarrow, Open));
  assert.ok(trimsAfter(Close, Open));
  assert.ok(trimsAfter(Middle, Open));
  assert.ok(!trimsAfter(CloseNarrow, Open));
  assert.ok(!trimsAfter(Other, Open));
});

test('adjacent fullwidth punctuation asks for halt on the one it trims, across inline boxes', async () => {
  const lines = await marked(
    PAGE +
      '<p id="p">国（（国 国）（国 国））国 国（）国 国）<span>（国</span></p>',
  );
  assert.deepEqual(lines, [
    '国（（国 国）（国 国））国 国（）国 国）（国[（][（][）][（]',
  ]);
});

test('space-all, and a run that asks for its own spacing, trim nothing', async () => {
  const lines = await marked(
    PAGE +
      '<p id="p" style="text-spacing-trim:space-all">国（（国' +
      '<span style="text-spacing-trim:normal;font-feature-settings:\'palt\' 1">（（</span></p>',
  );
  assert.deepEqual(lines, ['国（（国（（']);
});

test('an opening punctuation a line starts at is not trimmed for what ends the line before', async () => {
  // the box is as wide as the first line's text in whatever face sets
  // it, so the lines break after each closing punctuation on any machine
  const probe = await render(PAGE + '<p><span id="m">国国国）</span></p>', 400);
  const el = view(probe.node);
  const width = el.elementRect(findById(el.document, 'm')!)!.width + 0.5;
  cleanup();
  const { node } = await render(
    PAGE + `<p id="p" style="width:${width}px">国国国）（国国）（国</p>`,
    400,
  );
  const page = view(node);
  const all = drawnText(page);
  let starts = 0;
  for (const line of linesOf(page, 'p')) {
    const at = line as unknown as { textStart: number };
    if (all[at.textStart] !== '（') continue;
    starts += 1;
    // the run the line starts with, in its first text
    const text = line.texts[0];
    const natural = text.layout.lines[text.layoutLine] as unknown as {
      runs: { span?: Run; start: number }[];
    };
    const first = [...natural.runs]
      .filter((run) => run.span)
      .sort((a, b) => a.start - b.start)[0];
    assert.ok(first, 'a run');
    assert.equal(first.span!.features?.halt, undefined, 'set whole');
  }
  assert.ok(starts > 0, 'a line starts at an opening punctuation');
});

test("down a vertical line a cell set upright asks the engine for no alternate spacing, its own or the trim's", async () => {
  // the cell's length is its spacing alone: `halt` asked of the engine
  // across the frame as well took half an em more off it
  const { node } = await render(
    PAGE +
      '<p id="p" style="writing-mode:vertical-rl">国）（国' +
      "<span style=\"font-feature-settings:'halt' 1, 'vhal' 1\">（</span></p>",
    400,
  );
  const el = view(node);
  let brackets = 0;
  for (const line of linesOf(el, 'p')) {
    for (const text of line.texts) {
      const natural = text.layout.lines[text.layoutLine] as unknown as {
        runs: { span?: Run }[];
      };
      for (const run of natural.runs) {
        if (run.span?.text !== '（') continue;
        assert.equal(run.span.features?.vhal, undefined);
        assert.equal(run.span.features?.halt, undefined);
        brackets += 1;
      }
    }
  }
  assert.equal(brackets, 2);
});

test('trim-start sets an opening punctuation a line starts at at half its width, and space-first does so past the first line', async () => {
  // the first line of a block, and one after a forced break
  const source = (trim: string) =>
    PAGE +
    `<div style="text-spacing-trim:${trim}">` +
    '<p id="a">（国</p><p id="b">国<br>（国</p></div>';
  const starts = async (trim: string) => [
    ...(await marked(source(trim), 'a')),
    ...(await marked(source(trim), 'b')),
  ];
  assert.deepEqual(await starts('normal'), ['（国', '国\n', '（国']);
  cleanup();
  assert.deepEqual(await starts('trim-start'), [
    '（国[（]',
    '国\n',
    '（国[（]',
  ]);
  cleanup();
  assert.deepEqual(await starts('space-first'), ['（国', '国\n', '（国']);
  cleanup();
  // a line a soft wrap starts, which space-first trims
  const wrapped = await marked(
    PAGE +
      '<p id="p" style="text-spacing-trim:space-first;width:1.5em">国（国</p>',
  );
  const later = wrapped.filter((line) => line.startsWith('（'));
  assert.ok(later.length > 0, wrapped.join('|'));
  for (const line of later) assert.ok(line.endsWith('[（]'), line);
});

metric(
  'a closing bracket is set half its width to end a line that holds it so and not whole',
  async () => {
    // WPT's text-spacing-trim-end-001, in a face that has `halt`: the engine
    // here sets a run that asks for it half an em narrower
    const { node, result } = await render(
      `${PAGE}<p id="p">国国国）国国国）</p><p id="all" style="text-spacing-trim:space-all">国国国）国国国）</p>`,
    );
    const el = view(node);
    const em = linesOf(el, 'p')[0].width / 8;
    const all = drawnText(el);
    const at = (ems: number, id: string): string[] => {
      (el as unknown as { _update(width: number): void })._update(ems * em);
      return linesOf(el, id).map((l) =>
        all.slice(l.textStart, l.textEnd).trim(),
      );
    };
    const whole = ['国国', '国）国', '国国）'];
    const fonts = result.app.fonts as unknown as {
      layout(
        runs: (Run & { letterSpacing?: number })[],
        ...rest: unknown[]
      ): { width: number };
    };
    const real = fonts.layout.bind(fonts);
    fonts.layout = (runs, ...rest) =>
      real(
        runs.map((run) =>
          run.features?.halt
            ? { ...run, letterSpacing: (run.letterSpacing ?? 0) - em / 2 }
            : run,
        ),
        ...rest,
      );
    assert.deepEqual(at(3.7, 'p'), ['国国国）', '国国国）']);
    assert.deepEqual(linesOf(el, 'all').length, whole.length);
    // and not in less room than that
    assert.deepEqual(at(3.4, 'p'), whole);
  },
);

metric(
  'a Chinese quotation mark opens a line by itself, trimmed where the start of one is',
  async () => {
    const quoted = (lang: string, trim: string) =>
      marked(
        `${PAGE}<p id="p" lang="${lang}" style="width:1px;text-spacing-trim:${trim}">国“</p>`,
      );
    assert.deepEqual(await quoted('zh-hans', 'normal'), ['国', '“']);
    assert.deepEqual(await quoted('zh-hans', 'trim-start'), ['国', '“[“]']);
    // it is glued to the ideograph anywhere else (UAX #14, LB19a)
    assert.deepEqual(await quoted('ja', 'trim-start'), ['国“']);
  },
);

metric('a hyphen the font does not have is its hyphen-minus', async () => {
  // a face known to have no U+2010: a machine's sans-serif may have one
  const bytes = new Uint8Array(
    readFileSync('node_modules/katex/dist/fonts/KaTeX_Main-Regular.ttf'),
  );
  const { node } = await render(
    '<style>@font-face{font-family:F;src:url(f.ttf)}' +
      'body{margin:0} p{font:20px/1 F,sans-serif;margin:0}</style>' +
      '<p id="p">co\u2010op 1\u20102</p><p id="q">co-op</p>',
    400,
    {
      onResource: ({ kind }: { kind: string }) =>
        kind === 'font' ? { kind: 'font', bytes } : null,
    },
  );
  const el = view(node);
  const text = (id: string) => linesOf(el, id)[0].texts[0];
  await waitFor(() => {
    const runs = (
      text('p').layout.lines[0] as unknown as { runs: { span: Run }[] }
    ).runs;
    assert.match(runs[0].span.text, /^co-op 1\u20102/, 'drawn as its own');
  });
  // and the document's text keeps it
  assert.match(drawnText(el), /co\u2010op/);
});
