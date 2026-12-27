// <Html> — MathML (MathML Core): its styling, the layout of each element, and
// what it draws besides its text. What no face decides is asserted with any
// faces (`mspace`, the dictionary's spaces, which child goes where); what a
// face's MATH table does, against the numbers Chrome 142 gives for the same
// markup in STIX Two Math, where that face is installed.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import React from 'react';
import { cleanup, renderX11, screen, waitFor } from 'react-x11/test';
import type { DrawnNode } from 'react-x11';
import { Html } from '../../src/index.js';
import type { Box } from '../../src/html/layout/boxes.js';
import {
  MATH_GLYPH_DRAWN,
  MATH_MARKS,
  MATH_ROLES,
} from '../../src/html/layout/math-boxes.js';
import { mathFontScale } from '../../src/html/css/mathml.js';
import { readsFace } from '../../src/html/css/cascade.js';
import type { ComputedStyle } from '../../src/html/css/style.js';
import { VALUE_NAMES, parseMathTable } from '../../src/html/math-table.js';
import { FONTS, boxOf, findById, metric, render, view } from './harness.js';

afterEach(cleanup);

const h = React.createElement;

function boxIn(node: DrawnNode, id: string): Box {
  return boxOf(view(node), id) as unknown as Box;
}

const right = (b: Box) => b.x + b.width;
const bottom = (b: Box) => b.y + b.height;

/** How far `font-size: math` scales a script `levels` down from 0 in the
 *  harness, whose `math` family falls back to its sans-serif face: Arial on a
 *  Mac, with no MATH table, and DejaVu Sans on Linux, whose table says 80%
 *  and 60%. Read from the face's file, as the cascade reads its table. */
function harnessScale(levels: number): number {
  const path = FONTS?.['sans-serif'];
  let scales: { script: number; scriptScript: number } | null = null;
  if (path) {
    const bytes = readFileSync(path);
    const sfnt = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let i = 0; i < sfnt.getUint16(4); i += 1) {
      const record = 12 + i * 16;
      if (bytes.toString('latin1', record, record + 4) !== 'MATH') continue;
      const at = sfnt.getUint32(record + 8);
      const table = parseMathTable(
        bytes.subarray(at, at + sfnt.getUint32(record + 12)),
        1000,
      );
      if (table) {
        scales = {
          script: table.constants.scriptPercentScaleDown / 100,
          scriptScript: table.constants.scriptScriptPercentScaleDown / 100,
        };
      }
    }
  }
  return mathFontScale(0, levels, scales);
}

test('math-depth scales a script by the face’s own fraction, or 0.71 a level', () => {
  // no MATH table: 0.71 a level, either way
  assert.equal(mathFontScale(0, 1, null), 0.71);
  assert.ok(Math.abs(mathFontScale(0, 2, null) - 0.71 ** 2) < 1e-12);
  assert.ok(Math.abs(mathFontScale(2, 0, null) - 1 / 0.71 ** 2) < 1e-12);
  // a table's scriptPercentScaleDown and scriptScriptPercentScaleDown take
  // the first two levels down, and each one past them is 0.71
  const scales = { script: 0.7, scriptScript: 0.5 };
  assert.equal(mathFontScale(0, 1, scales), 0.7);
  assert.equal(mathFontScale(0, 2, scales), 0.5);
  assert.ok(Math.abs(mathFontScale(1, 2, scales) - 0.5 / 0.7) < 1e-12);
  assert.ok(Math.abs(mathFontScale(0, 3, scales) - 0.5 * 0.71) < 1e-12);
});

test('math-depth takes a calculation, to the nearest integer, and one in add()', async () => {
  // MathML Core, 4.5, and WPT's math-script-level-001
  const { node } = await render(
    '<div style="math-depth: 9; --n: 3">' +
      ['calc(var(--n)/2 + 10)', 'add(calc(3*4 - 5))', 'add(calc(var(--n)/2))']
        .concat('calc(-1.5)', 'add(2)', '1.5', 'calc(1px)', 'add(1 2)')
        .map((v, i) => `<p id="d${i}" style="math-depth: ${v}"></p>`)
        .join('') +
      '</div>',
  );
  assert.deepEqual(
    [0, 1, 2, 3, 4, 5, 6, 7].map((i) => boxIn(node, `d${i}`).style.mathDepth),
    [12, 16, 11, -1, 11, 9, 9, 9],
  );
});

test("a script sized by math-depth reads its parent's face, and is computed again as one arrives", async () => {
  // its size is the parent's scaled by that face's MATH table, which a web
  // font that comes after the first style changes (WPT's
  // math-script-level-004): a style that reads it says so, as an `ex` does
  const { node } = await render(
    '<math><msup><mi id="b">x</mi><mi id="s">y</mi></msup></math>',
  );
  const el = view(node);
  const style = (id: string) =>
    (boxOf(el, id) as unknown as { style: ComputedStyle }).style;
  assert.ok(style('s').fontSize < style('b').fontSize, 'a script');
  assert.equal(readsFace(style('s')), true);
});

test('a MATH table is read: constants, variants and assemblies', () => {
  // a table with a header, MathConstants and MathVariants for one glyph
  const bytes = new Uint8Array(512);
  const view = new DataView(bytes.buffer);
  view.setUint16(0, 1); // version 1.0
  view.setUint16(4, 10); // MathConstants
  view.setUint16(6, 0); // no MathGlyphInfo
  view.setUint16(8, 300); // MathVariants
  view.setInt16(10, 70); // scriptPercentScaleDown
  view.setInt16(12, 50); // scriptScriptPercentScaleDown
  view.setUint16(16, 1300); // displayOperatorMinHeight
  view.setInt16(10 + 8 + 1 * 4, 250); // axisHeight
  view.setInt16(10 + 8 + 51 * 4, 60); // radicalDegreeBottomRaisePercent
  // MathVariants: overlap 20, vertical coverage of glyph 7
  const v = 300;
  view.setUint16(v, 20);
  view.setUint16(v + 2, 40); // vertical coverage
  view.setUint16(v + 6, 1); // one vertical construction
  view.setUint16(v + 10, 60); // its offset
  view.setUint16(v + 40, 1); // coverage format 1
  view.setUint16(v + 42, 1);
  view.setUint16(v + 44, 7);
  const c = v + 60;
  view.setUint16(c, 20); // assembly at +20
  view.setUint16(c + 2, 1); // one variant
  view.setUint16(c + 4, 8);
  view.setUint16(c + 6, 1500);
  const a = c + 20;
  view.setUint16(a + 4, 2); // two parts
  view.setUint16(a + 6, 9);
  view.setUint16(a + 8, 100);
  view.setUint16(a + 10, 100);
  view.setUint16(a + 12, 500);
  view.setUint16(a + 14, 0);
  view.setUint16(a + 16, 10);
  view.setUint16(a + 18, 100);
  view.setUint16(a + 20, 100);
  view.setUint16(a + 22, 400);
  view.setUint16(a + 24, 1); // an extender
  const table = parseMathTable(bytes, 1000)!;
  assert.ok(table);
  assert.equal(table.constants.scriptPercentScaleDown, 70);
  assert.equal(table.constants.displayOperatorMinHeight, 1300);
  assert.equal(table.constants.axisHeight, 250);
  assert.equal(table.constants.radicalDegreeBottomRaisePercent, 60);
  assert.equal(table.minConnectorOverlap, 20);
  const built = table.construction(7, true)!;
  assert.deepEqual(built.variants, [{ glyph: 8, advance: 1500 }]);
  assert.equal(built.assembly!.parts.length, 2);
  assert.equal(built.assembly!.parts[1].extender, true);
  assert.equal(table.construction(7, false), null);
  assert.equal(table.construction(6, true), null);
});

metric('a formula is a box of its own, its elements MathML’s', async () => {
  const { node } = await render(
    '<p>a <math id=m><mrow id=r><mi id=x>x</mi><mo>+</mo><mn>1</mn></mrow></math> b</p>' +
      '<math id=b display=block><mi>y</mi></math>',
  );
  const math = boxIn(node, 'm');
  assert.equal(math.style.math, true);
  assert.equal(math.style.display, 'inline-block', 'inline math is atomic');
  assert.equal(boxIn(node, 'b').style.display, 'block', 'display=block');
  assert.equal(MATH_ROLES.get(math), 'row');
  assert.equal(MATH_ROLES.get(boxIn(node, 'x')), 'token');
  assert.equal(boxIn(node, 'r').style.display, 'block', 'block math within');
  assert.ok(math.width > 0 && math.height > 0);
});

metric(
  'block math centres its content in its content box, a width of its own or none, and safely where the content is wider',
  async () => {
    // MathML Core 2.1.1, and Chromium's safe centring: what does not fit
    // starts at the inline start, where a scroll reaches all of it
    const { node } = await render(
      '<math display="block" style="width: 100px"><mspace id=w width="20px" height="10px"/></math>' +
        '<math display="block" style="width: 10px"><mspace id=o width="40px" height="10px"/></math>',
    );
    const w = boxIn(node, 'w');
    const o = boxIn(node, 'o');
    const wide = w.parent!;
    const narrow = o.parent!;
    assert.ok(
      Math.abs(w.x + w.width / 2 - (wide.x + wide.width / 2)) < 0.5,
      'centred in a width of its own',
    );
    assert.ok(
      Math.abs(o.x - narrow.x) < 0.5,
      'wider than its box, at its start',
    );
  },
);

metric('display: math on an element that is not MathML is flow', async () => {
  const { node } = await render(
    '<div id=b style="display: block math">a<br>b</div>' +
      '<span id=i style="display: inline math">c</span>' +
      '<math><mrow id=r></mrow></math>',
  );
  for (const [id, display] of [
    ['b', 'block'],
    ['i', 'inline'],
  ]) {
    const box = boxIn(node, id);
    assert.equal(box.style.math, false, id);
    assert.equal(box.style.display, display, id);
    assert.equal(MATH_ROLES.get(box), undefined, id);
  }
  assert.equal(boxIn(node, 'r').style.math, true);
});

metric(
  'an mspace is the size its attributes say, its height above the baseline',
  async () => {
    const { node } = await render(
      '<div style="font-size:20px"><math>' +
        '<mspace id=a width=30px height=12px depth=8px style="background:red"/>' +
        '<mspace id=b width=10px height=4px depth=0px />' +
        '</math></div>',
    );
    const a = boxIn(node, 'a');
    const b = boxIn(node, 'b');
    assert.equal(a.width, 30);
    assert.equal(a.height, 20);
    assert.equal(b.width, 10);
    assert.equal(b.height, 4);
    // both on the same baseline: a's 12px above it, b's 4px
    assert.ok(Math.abs(a.y + 12 - (b.y + 4)) < 0.01, `${a.y} ${b.y}`);
    assert.equal(b.x, right(a), 'side by side');
  },
);

metric(
  'an infix operator has its dictionary’s spaces either side, a prefix none',
  async () => {
    const { node } = await render(
      '<div style="font-size:18px"><math>' +
        '<mspace id=a width=10px height=10px /><mo id=plus>+</mo><mspace id=b width=10px height=10px />' +
        '</math><math><mo id=minus>-</mo><mn id=c>1</mn></math></div>',
    );
    const a = boxIn(node, 'a');
    const plus = boxIn(node, 'plus');
    const b = boxIn(node, 'b');
    // `+` is infix, 4/18 em either side: 4px at 18px
    assert.ok(Math.abs(plus.x - right(a) - 4) < 0.01, `${plus.x - right(a)}`);
    assert.ok(Math.abs(b.x - right(plus) - 4) < 0.01, `${b.x - right(plus)}`);
    // `-` first of two is prefix, with no space either side (an `<mspace>`
    // would not count, being space-like, and leave it infix)
    const minus = boxIn(node, 'minus');
    const c = boxIn(node, 'c');
    assert.ok(Math.abs(c.x - right(minus)) < 0.01, `${c.x - right(minus)}`);
  },
);

metric(
  'an operator’s space written out is the dictionary’s, to the pixel',
  async () => {
    // WPT's operators/mo-form-minus-plus, whose reference writes 4/18em as
    // 0.22222em: as doubles the two are a ten-thousandth of a pixel apart,
    // which set a letter after it a sample along
    const { node } = await render(
      '<math><mi>x</mi><mo id=a>−</mo><mi id=x>y</mi></math><br>' +
        '<math><mi>x</mi><mo id=b lspace="0.22222em" rspace="0.22222em">−</mo>' +
        '<mi id=y>y</mi></math>',
    );
    const at = (id: string) => boxIn(node, id).x;
    assert.equal(at('a'), at('b'));
    assert.equal(at('x'), at('y'));
  },
);

metric('lspace and rspace on an operator are its spaces', async () => {
  const { node } = await render(
    '<math><mspace id=a width=10px height=10px /><mo id=o lspace=7px rspace=3px>+</mo>' +
      '<mspace id=b width=10px height=10px /></math>',
  );
  const o = boxIn(node, 'o');
  assert.ok(Math.abs(o.x - right(boxIn(node, 'a')) - 7) < 0.01);
  assert.ok(Math.abs(boxIn(node, 'b').x - right(o) - 3) < 0.01);
});

metric(
  'a fraction stacks its numerator over its denominator, centred, over a bar',
  async () => {
    const { node } = await render(
      '<math><mfrac id=f><mspace id=n width=30px height=10px depth=2px /><mspace id=d width=10px height=10px depth=2px /></mfrac></math>',
    );
    const f = boxIn(node, 'f');
    const n = boxIn(node, 'n');
    const d = boxIn(node, 'd');
    assert.ok(bottom(n) <= d.y, 'the numerator above the denominator');
    const centre = (b: Box) => b.x + b.width / 2;
    assert.ok(Math.abs(centre(n) - centre(d)) < 0.01, 'centred on each other');
    // the UA sheet's 1px either side
    assert.equal(f.width, 32);
    const marks = MATH_MARKS.get(f)!;
    assert.equal(marks.length, 1);
    assert.equal(marks[0].kind, 'rect');
    const bar = marks[0] as Extract<(typeof marks)[0], { kind: 'rect' }>;
    assert.equal(bar.width, 30, 'the bar as wide as the content box');
    const barTop = f.y + bar.y;
    assert.ok(
      barTop >= bottom(n) && barTop + bar.height <= d.y,
      'between them',
    );
  },
);

metric(
  'a fraction’s bar is as wide as its content box, whatever its width',
  async () => {
    // MathML Core 3.3.2: the bar spans the content box, not the numerator
    // and denominator centred in it
    const { node } = await render(
      '<style>mfrac { padding: 0 }</style><math><mfrac id=f style="width: 150px">' +
        '<mspace width="10px" height="10px"/><mspace width="10px" height="10px"/></mfrac></math>',
    );
    const f = boxIn(node, 'f');
    const bar = (MATH_MARKS.get(f) ?? []).find((m) => m.kind === 'rect');
    assert.ok(bar, 'a bar is drawn');
    assert.ok(Math.abs(bar.x) < 0.01, `from the content box's start: ${bar.x}`);
    assert.ok(Math.abs(bar.width - 150) < 0.01, `as wide as it: ${bar.width}`);
  },
);

metric('linethickness="0" draws no bar', async () => {
  const { node } = await render(
    '<math><mfrac id=f linethickness=0><mi>a</mi><mi>b</mi></mfrac></math>',
  );
  assert.equal(MATH_MARKS.get(boxIn(node, 'f')), undefined);
});

metric(
  'a math function is no length of a MathML attribute, which keeps its default',
  async () => {
    // MathML Core 2.1.5: an attribute's length is a number with a unit or a
    // percentage, so `linethickness="calc(20px)"` is no thickness at all
    const { node } = await render(
      '<math><mfrac id=d><mspace width="20px" height="10px"/><mspace width="20px" height="10px"/></mfrac>' +
        '<mfrac id=c linethickness="calc(20px)"><mspace width="20px" height="10px"/><mspace width="20px" height="10px"/></mfrac>' +
        '<mfrac id=p linethickness="20px"><mspace width="20px" height="10px"/><mspace width="20px" height="10px"/></mfrac></math>',
    );
    const gap = (id: string) => {
      const [n, d] = boxIn(node, id).children;
      return d.y - (n.y + n.height);
    };
    assert.ok(
      Math.abs(gap('c') - gap('d')) < 0.01,
      `calc() is the default: ${gap('c')} against ${gap('d')}`,
    );
    assert.ok(gap('p') > gap('d') + 5, 'a length is a thickness');
  },
);

metric(
  'a script is smaller, a superscript raised and a subscript lowered',
  async () => {
    const { node } = await render(
      '<div style="font-size:20px"><math><msubsup id=s><mi id=b>x</mi><mi id=sub>i</mi><mi id=sup>n</mi></msubsup></math></div>',
    );
    const base = boxIn(node, 'b');
    const sub = boxIn(node, 'sub');
    const sup = boxIn(node, 'sup');
    assert.equal(base.style.fontSize, 20);
    assert.ok(
      Math.abs(sub.style.fontSize - 20 * harnessScale(1)) < 0.01,
      `a script at ${sub.style.fontSize}`,
    );
    assert.equal(sup.style.fontSize, sub.style.fontSize);
    assert.ok(sub.x >= right(base) - 0.01 && sup.x >= right(base) - 0.01);
    assert.ok(bottom(sub) > bottom(base), 'the subscript hangs below');
    assert.ok(sup.y < base.y, 'the superscript reaches above');
  },
);

/**
 * The harness's sans-serif face with a MATH table spliced into it whose
 * MathConstants are `values`, in font units, and 0 elsewhere: a face whose
 * table says what a test asks of it, which neither a Mac's Arial (none) nor
 * CI's DejaVu Sans (its own) does. Written once a set of values, beside the
 * system's temporary files; null where the harness has no face.
 */
function faceWithMathTable(
  values: Partial<Record<(typeof VALUE_NAMES)[number], number>>,
  /** Characters whose glyphs have a vertical construction of no variants
   *  and no assembly: a stretch draws their own glyph, placed on the
   *  stretch's target as a stretched one is. */
  stretchy: string[] = [],
): { path: string; unitsPerEm: number } | null {
  const from = FONTS?.['sans-serif'];
  if (!from) return null;
  const font = readFileSync(from);
  const tables: { tag: string; bytes: Buffer }[] = [];
  let unitsPerEm = 1000;
  let cmap: Buffer | null = null;
  for (let i = 0; i < font.readUInt16BE(4); i += 1) {
    const record = 12 + i * 16;
    const tag = font.toString('latin1', record, record + 4);
    const at = font.readUInt32BE(record + 8);
    const bytes = font.subarray(at, at + font.readUInt32BE(record + 12));
    if (tag === 'head') unitsPerEm = bytes.readUInt16BE(18);
    if (tag === 'cmap') cmap = bytes;
    if (tag !== 'MATH') tables.push({ tag, bytes });
  }
  const glyphs = stretchy
    .map((ch) => glyphIdIn(cmap!, ch.codePointAt(0)!))
    .sort((a, b) => a - b);
  // a header, and MathConstants: two percentages, two heights, the values
  // as MathValueRecords and the degree's raise; then MathVariants, where a
  // character is stretchy: its overlap, its vertical coverage, its counts,
  // a construction for each glyph and the coverage of them
  const constantsEnd = 10 + 8 + VALUE_NAMES.length * 4 + 2;
  const variantsSize = glyphs.length
    ? 10 + glyphs.length * 2 + glyphs.length * 4 + 4 + glyphs.length * 2
    : 0;
  const math = Buffer.alloc(constantsEnd + variantsSize);
  math.writeUInt16BE(1, 0);
  math.writeUInt16BE(10, 4);
  if (glyphs.length) {
    const v = constantsEnd;
    math.writeUInt16BE(v, 8);
    const constructions = 10 + glyphs.length * 2;
    const coverage = constructions + glyphs.length * 4;
    math.writeUInt16BE(coverage, v + 2);
    math.writeUInt16BE(glyphs.length, v + 6);
    glyphs.forEach((glyph, i) => {
      math.writeUInt16BE(constructions + i * 4, v + 10 + i * 2);
      math.writeUInt16BE(glyph, v + coverage + 4 + i * 2);
    });
    math.writeUInt16BE(1, v + coverage);
    math.writeUInt16BE(glyphs.length, v + coverage + 2);
  }
  math.writeInt16BE(70, 10);
  math.writeInt16BE(50, 12);
  VALUE_NAMES.forEach((name, i) => {
    math.writeInt16BE(values[name] ?? 0, 18 + i * 4);
  });
  tables.push({ tag: 'MATH', bytes: math });
  tables.sort((a, b) => (a.tag < b.tag ? -1 : 1));
  const pad = (n: number) => (n + 3) & ~3;
  let size = 12 + tables.length * 16;
  for (const t of tables) size += pad(t.bytes.length);
  const out = Buffer.alloc(size);
  font.copy(out, 0, 0, 4);
  const selector = Math.floor(Math.log2(tables.length));
  out.writeUInt16BE(tables.length, 4);
  out.writeUInt16BE(2 ** selector * 16, 6);
  out.writeUInt16BE(selector, 8);
  out.writeUInt16BE(tables.length * 16 - 2 ** selector * 16, 10);
  let at = 12 + tables.length * 16;
  tables.forEach((t, i) => {
    const record = 12 + i * 16;
    out.write(t.tag, record, 'latin1');
    out.writeUInt32BE(at, record + 8);
    out.writeUInt32BE(t.bytes.length, record + 12);
    t.bytes.copy(out, at);
    at += pad(t.bytes.length);
  });
  const path = join(mkdtempSync(join(tmpdir(), 'math-face-')), 'math.ttf');
  writeFileSync(path, out);
  return { path, unitsPerEm };
}

/** A character's glyph in a face's `cmap`, by its format 4 subtable for
 *  Unicode's basic plane; 0 where it has none. */
function glyphIdIn(cmap: Buffer, cp: number): number {
  for (let i = 0; i < cmap.readUInt16BE(2); i += 1) {
    const sub = cmap.readUInt32BE(4 + i * 8 + 4);
    if (cmap.readUInt16BE(sub) !== 4) continue;
    const segments = cmap.readUInt16BE(sub + 6) / 2;
    const ends = sub + 14;
    const starts = ends + segments * 2 + 2;
    const deltas = starts + segments * 2;
    const ranges = deltas + segments * 2;
    for (let s = 0; s < segments; s += 1) {
      const start = cmap.readUInt16BE(starts + s * 2);
      if (cp < start || cp > cmap.readUInt16BE(ends + s * 2)) continue;
      const delta = cmap.readUInt16BE(deltas + s * 2);
      const range = cmap.readUInt16BE(ranges + s * 2);
      if (range === 0) return (cp + delta) & 0xffff;
      const g = cmap.readUInt16BE(ranges + s * 2 + range + (cp - start) * 2);
      return g ? (g + delta) & 0xffff : 0;
    }
  }
  return 0;
}

metric(
  'a script of a base stretched along the line is its StretchStack gap from it: the one below for an underscript, above for an overscript',
  async () => {
    // OpenType's StretchStackGapBelowMin is the gap below the stretched
    // base, which is the underscript's, and StretchStackGapAboveMin the
    // overscript's: the two had been swapped (WPT's underover-parameters-2)
    const face = faceWithMathTable({
      stretchStackGapBelowMin: 600,
      stretchStackGapAboveMin: 200,
    })!;
    await renderX11(
      h(
        'box',
        { style: { width: 400, flexDirection: 'column' } },
        h(Html, {
          source:
            '<!doctype html><body style="margin:0"><math style="font-size:20px">' +
            '<munder><mo id=a>&#x2192;</mo><mspace id=u depth=1em width=3em /></munder>' +
            '<mover><mo id=b>&#x2192;</mo><mspace id=o height=1em width=3em /></mover></math>',
          partial: false,
          'data-testname': 'doc',
        }),
      ),
      { width: 440, height: 300, fonts: { ...FONTS!, math: face.path } },
    );
    const node = screen.getByTestName('doc') as DrawnNode;
    const s = 20 / face.unitsPerEm;
    const under = boxIn(node, 'u').y - bottom(boxIn(node, 'a'));
    const over = boxIn(node, 'b').y - bottom(boxIn(node, 'o'));
    assert.ok(Math.abs(under - 600 * s) < 0.5, `under the base by ${under}`);
    assert.ok(Math.abs(over - 200 * s) < 0.5, `over the base by ${over}`);
  },
);

metric(
  'an mprescripts stands at its base’s start edge, on its baseline, and takes no room',
  async () => {
    // where every engine places it (WPT's subsup-6): it had stood after the
    // base, where the first postscript is
    const space = '<mspace width=30px height=15px depth=15px />';
    const { node } = await render(
      '<math><mmultiscripts><mspace id=b width=30px height=15px depth=15px />' +
        `<mspace id=after width=30px height=15px depth=15px />${space}<mprescripts id=m />` +
        '</mmultiscripts></math><math><mmultiscripts>' +
        `<mspace id=c width=30px height=15px depth=15px /><mprescripts id=n />${space}${space}` +
        '</mmultiscripts></math>',
    );
    for (const [base, pre] of [
      ['b', 'm'],
      ['c', 'n'],
    ]) {
      const b = boxIn(node, base);
      const m = boxIn(node, pre);
      assert.ok(Math.abs(m.x - b.x) < 0.01, `${pre} at ${m.x}, ${base} ${b.x}`);
      assert.ok(Math.abs(m.y - (b.y + 15)) < 0.01, `${pre} on the baseline`);
      assert.equal(m.width, 0);
    }
    // the first postscript right after the base, the prescripts before it
    const after = boxIn(node, 'after');
    assert.ok(Math.abs(after.x - right(boxIn(node, 'b'))) < 0.01);
  },
);

metric(
  'an operator alone in a row stretches to what it came to stretched to nothing: an embellished mrow’s over the mspace beside it',
  async () => {
    // a row whose children are all stretchy lays them out stretched to
    // nothing and stretches them to what that came to (MathML Core 3.3.1.2):
    // an embellished `<mrow>` holds its `<mspace>`, so its `<mo>` is placed
    // on the mspace's extent, where it was on the axis (WPT's
    // embellished-operator-004)
    const face = faceWithMathTable({ axisHeight: 500 }, ['\u21A8'])!;
    await renderX11(
      h(
        'box',
        { style: { width: 400, flexDirection: 'column' } },
        h(Html, {
          source:
            '<!doctype html><body style="margin:0"><math style="font-size:20px">' +
            '<mrow><mo id=o symmetric=false>&#x21A8;</mo>' +
            '<mspace id=s width=1px height=50px depth=50px /></mrow></math>',
          partial: false,
          'data-testname': 'doc',
        }),
      ),
      { width: 440, height: 300, fonts: { ...FONTS!, math: face.path } },
    );
    const node = screen.getByTestName('doc') as DrawnNode;
    const centre = (b: Box) => b.y + b.height / 2;
    const o = boxIn(node, 'o');
    const s = boxIn(node, 's');
    // its target 50px either side of the baseline, the axis 500 units up
    assert.ok(
      Math.abs(centre(o) - centre(s)) < 0.5,
      `the operator centred ${centre(s) - centre(o)} above the mspace`,
    );
  },
);

metric(
  'a token’s text right to left ends at its content box’s right edge, whether the box is wider than it or narrower',
  async () => {
    // its text is a line of its own, which nothing moved to the box's
    // inline-start: it stayed at the left (WPT's width-height-002 and -005)
    const { node } = await render(
      '<math dir=rtl><mtext id=w style="width:200px"><span id=a>X</span></mtext></math>' +
        '<br><math dir=rtl><mtext id=n style="width:2px"><span id=b>XXXX</span></mtext></math>' +
        '<br><math><mtext id=l style="width:200px"><span id=c>X</span></mtext></math>',
    );
    const el = view(node);
    const rect = (id: string) => el.elementRect(findById(el.document, id)!)!;
    for (const [token, text] of [
      ['w', 'a'],
      ['n', 'b'],
    ]) {
      const t = rect(token);
      const r = rect(text);
      assert.ok(
        Math.abs(r.x + r.width - (t.x + t.width)) < 0.5,
        `${text} ends at ${r.x + r.width}, ${token} at ${t.x + t.width}`,
      );
    }
    // left to right, at its left edge
    assert.ok(Math.abs(rect('c').x - rect('l').x) < 0.5);
  },
);

metric(
  'siblings alike in every attribute are styled by where they stand',
  async () => {
    // an `<mroot>`'s base and its index are two `<mn>`s with no attribute,
    // whose user agent declarations differ by their place alone
    const { node } = await render(
      '<div style="font-size:100px"><math><mroot><mn id=b>0</mn><mn id=i>1</mn></mroot>' +
        '<msub><mn id=sb>0</mn><mn id=ss>1</mn></msub>' +
        '<mover accent=true><mn id=ob>0</mn><mn id=oa>1</mn></mover></math></div>',
    );
    const one = boxIn(node, 'ss').style.fontSize;
    assert.equal(boxIn(node, 'b').style.fontSize, 100);
    assert.ok(
      Math.abs(one - 100 * harnessScale(1)) < 0.01,
      `one level down: ${one}`,
    );
    const two = boxIn(node, 'i').style.fontSize;
    assert.ok(
      Math.abs(two - 100 * harnessScale(2)) < 0.01,
      `two levels down: ${two}`,
    );
    assert.equal(boxIn(node, 'sb').style.fontSize, 100);
    // what a script holds is at its depth, as it inherits it
    const { node: nested } = await render(
      '<div style="font-size:100px"><math><msup><mi>x</mi><mrow><mi id=n>n</mi></mrow></msup></math></div>',
    );
    assert.equal(boxIn(nested, 'n').style.mathDepth, 1);
    assert.ok(Math.abs(boxIn(nested, 'n').style.fontSize - one) < 0.01);
    // an accent is its base's size: `font-size: inherit` over `math`
    assert.equal(boxIn(node, 'oa').style.fontSize, 100);
    assert.equal(boxIn(node, 'oa').style.mathDepth, 1);
  },
);

metric('a child’s margins are in the ink its parent stacks by', async () => {
  const child = (id: string, margins: string) =>
    `<mspace id=${id} width=20px height=40px depth=30px style="margin:${margins}" />`;
  const { node } = await render(
    '<math><mfrac id=a>' +
      child('an', '20px 0 25px') +
      child('ad', '20px 0 25px') +
      '</mfrac></math>' +
      '<math><mfrac id=b><mspace width=20px height=60px depth=55px /><mspace width=20px height=60px depth=55px /></mfrac></math>',
  );
  assert.ok(Math.abs(boxIn(node, 'a').height - boxIn(node, 'b').height) < 0.01);
});

metric('text in an mrow is not rendered, and a float is none', async () => {
  // (HTML in one cannot be parsed: a `<span>` ends the formula)
  const { node } = await render(
    '<math><mrow id=r>stray text <mi id=x style="float:left">x</mi> more</mrow></math>',
  );
  const r = boxIn(node, 'r');
  assert.equal(r.children.length, 1);
  assert.equal(r.children[0], boxIn(node, 'x'));
  assert.equal(boxIn(node, 'x').isFloat, false);
});

metric(
  'an annotation shown inline is a box of its formula, and a span in a token stays on its line',
  async () => {
    // WPT's non-mathml-children-in-annotation: `display: initial` is inline,
    // which no line of a formula held, so nothing of it was drawn
    const { node } = await render(
      '<style>annotation, annotation-xml { display: initial }</style><math><semantics>' +
        '<mspace id=s width=10px height=10px /><annotation id=a>note</annotation>' +
        '</semantics><mtext id=t>a<b id=b>b</b>c</mtext></math>' +
        '<div style="width: 40px"><math><semantics><mspace width=1px />' +
        '<annotation-xml id=w encoding="text/html"><span>note-of a-thing</span></annotation-xml></semantics></math></div>',
    );
    const a = boxIn(node, 'a');
    assert.ok(a.width > 5 && a.height > 5, `drawn: ${a.width} by ${a.height}`);
    assert.ok(Math.abs(a.x - right(boxIn(node, 's'))) < 0.01, 'after its base');
    const w = boxIn(node, 'w');
    assert.ok(Math.abs(w.height - a.height) < 0.01, `on one line: ${w.height}`);
    const el = view(node);
    const display = (id: string) =>
      el.computedStyle(findById(el.document, id)!)?.display;
    assert.equal(display('a'), 'block');
    assert.equal(display('b'), 'inline');
  },
);

metric(
  'what CSS lays out in a formula is as wide as its content at its widest, with a float beside its line',
  async () => {
    // WPT's floating-inside-mathml-with-block-display: laid out in no width,
    // it was its longest word wide, and the float was under the line
    const { node } = await render(
      '<body style="margin:0;font:20px serif"><math><mrow id="r" style="display:block">' +
        '<mspace id="m" style="display:inline-block;width:50px;height:50px"/>' +
        '<mspace id="f" style="float:left;width:100px;height:100px"/></mrow></math>' +
        '<math><mrow id="w" style="display:block">one two three</mrow></math>',
    );
    const row = boxIn(node, 'r');
    assert.equal(row.width, 150);
    assert.equal(row.height, 100);
    assert.equal(boxIn(node, 'f').x, row.x);
    assert.equal(boxIn(node, 'm').x, row.x + 100);
    assert.equal(boxIn(node, 'w').children[0].parent!.lines?.length ?? 1, 1);
  },
);

metric('mtd lays its children out in a row, by columnspan', async () => {
  const { node } = await render(
    '<math><mtable><mtr><mtd id=a columnspan=2><mi>a</mi><mi>b</mi></mtd></mtr>' +
      '<mtr><mtd id=c><mi>c</mi></mtd><mtd id=d><mi>d</mi></mtd></mtr></mtable></math>',
  );
  const a = boxIn(node, 'a');
  const c = boxIn(node, 'c');
  const d = boxIn(node, 'd');
  assert.equal(MATH_ROLES.get(a), 'cell');
  assert.ok(Math.abs(a.x - c.x) < 0.01 && Math.abs(right(a) - right(d)) < 0.01);
  const [x, y] = a.children;
  assert.ok(Math.abs(x.y + x.height - (y.y + y.height)) < 2, 'side by side');
  assert.ok(y.x >= right(x) - 0.01);
});

metric(
  'a MathML table cell is as narrow as its row is wide, which wraps nowhere',
  async () => {
    // MathML Core 3.5.3: an <mtd> lays its children out as an <mrow> does,
    // so a column is no narrower than all of them side by side, where its
    // words, one a child, said the widest of them
    const { node } = await render(
      '<style>mtd { padding: 0 }</style><math><mtable><mtr><mtd id=a>' +
        '<mspace width="10px" height="20px"/><mspace width="10px" height="20px"/>' +
        '<mspace width="10px" height="20px"/></mtd></mtr></mtable></math>',
    );
    const a = boxIn(node, 'a');
    assert.ok(Math.abs(a.width - 30) < 0.5, `the cell is ${a.width} wide`);
  },
);

/** A TrueType file with a GSUB table of its own: one feature, `rtlm`, which
 *  gives every glyph the one after it. */
function withMirrors(file: Uint8Array): Uint8Array {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const tables: { tag: string; bytes: Uint8Array }[] = [];
  let glyphs = 1;
  for (let i = 0; i < view.getUint16(4); i += 1) {
    const at = 12 + 16 * i;
    const tag = String.fromCharCode(...file.subarray(at, at + 4));
    const offset = view.getUint32(at + 8);
    const bytes = file.subarray(offset, offset + view.getUint32(at + 12));
    if (tag === 'maxp') glyphs = (bytes[4] << 8) | bytes[5];
    if (tag !== 'GSUB') tables.push({ tag, bytes });
  }
  const tag4 = (text: string) => [...text].map((c) => c.charCodeAt(0));
  const u16 = (...values: number[]) =>
    values.flatMap((v) => [(v >> 8) & 255, v & 255]);
  const gsub = new Uint8Array([
    // the header: its script, feature and lookup lists
    ...u16(1, 0, 10, 30, 44),
    // DFLT, whose default language has feature 0
    ...u16(1),
    ...tag4('DFLT'),
    ...u16(8, 4, 0, 0, 0xffff, 1, 0),
    // rtlm, which is lookup 0
    ...u16(1),
    ...tag4('rtlm'),
    ...u16(8, 0, 1, 0),
    // a single substitution of every glyph but the last by the next
    ...u16(1, 4, 1, 0, 1, 8, 1, 6, 1),
    ...u16(2, 1, 0, glyphs - 2, 0),
  ]);
  tables.push({ tag: 'GSUB', bytes: gsub });
  tables.sort((a, b) => (a.tag < b.tag ? -1 : 1));
  const head = 12 + 16 * tables.length;
  let size = head;
  for (const t of tables) size += (t.bytes.byteLength + 3) & ~3;
  const out = new Uint8Array(size);
  const write = new DataView(out.buffer);
  out.set(file.subarray(0, 4));
  write.setUint16(4, tables.length);
  let offset = head;
  tables.forEach((t, i) => {
    const at = 12 + 16 * i;
    out.set(tag4(t.tag), at);
    write.setUint32(at + 8, offset);
    write.setUint32(at + 12, t.bytes.byteLength);
    out.set(t.bytes, offset);
    offset += (t.bytes.byteLength + 3) & ~3;
  });
  return out;
}

metric(
  "a radical's sign in a right-to-left formula is the face's mirrored one, where it has one",
  async () => {
    // MathML Core 5.3; WPT's radicals/glyph-level-mirroring
    const plain = new Uint8Array(readFileSync(FONTS!['sans-serif']));
    const files: Record<string, Uint8Array> = {
      'plain.ttf': plain,
      'mirrors.ttf': withMirrors(plain),
    };
    const root = (id: string, family: string, dir: string) =>
      `<math dir="${dir}" style="font-family: ${family}"><msqrt id="${id}">` +
      '<mspace width="10px" height="4px"/></msqrt></math>';
    const { node } = await render(
      '<style>@font-face { font-family: Plain; src: url(plain.ttf) }' +
        ' @font-face { font-family: Mirrors; src: url(mirrors.ttf) }</style>' +
        root('pl', 'Plain', 'ltr') +
        root('pr', 'Plain', 'rtl') +
        root('ml', 'Mirrors', 'ltr') +
        root('mr', 'Mirrors', 'rtl'),
      400,
      {
        baseUrl: 'https://example.test/',
        onResource: ({ url, kind }: { url: string; kind: string }) => {
          const bytes = files[url.slice(url.lastIndexOf('/') + 1)];
          return kind === 'font' && bytes ? { kind: 'font', bytes } : null;
        },
      },
    );
    const sign = (id: string) => {
      const mark = MATH_MARKS.get(boxIn(node, id))?.find(
        (m) => m.kind === 'glyphs',
      ) as { glyphs: { id: number }[] } | undefined;
      return mark?.glyphs[0]?.id;
    };
    await waitFor(() =>
      assert.strictEqual(sign('mr'), sign('ml')! + 1, 'its own mirrored form'),
    );
    assert.strictEqual(sign('pr'), sign('pl'), 'a face with none');
  },
);

metric(
  "a token is as tall as its glyph's outline, and not as its raster is moved to the pixel grid",
  async () => {
    const { node } = await render(
      '<body style="margin:0;font:20px serif">' +
        [17, 18, 19, 20, 21, 22, 23]
          .map(
            (size) =>
              `<math style="font-size:${size}px"><mi id=x${size} mathvariant=normal>x</mi></math>`,
          )
          .join(''),
    );
    const { fonts } = view(node).app as unknown as {
      fonts: {
        match(style: { family: string; size: number }): {
          glyphIdFor(cp: number): number;
          fk: {
            unitsPerEm: number;
            getGlyph(id: number): { cbox: { minY: number; maxY: number } };
          };
        };
      };
    };
    for (let size = 17; size <= 23; size += 1) {
      const box = boxIn(node, `x${size}`);
      const face = fonts.match({ family: box.style.fontFamily, size });
      const { cbox } = face.fk.getGlyph(face.glyphIdFor(0x78));
      const tall = ((cbox.maxY - cbox.minY) * size) / face.fk.unitsPerEm;
      assert.ok(
        Math.abs(box.height - tall) < 0.02,
        `${size}px: ${box.height} for ${tall}`,
      );
    }
  },
);

// --- against Chrome, in STIX Two Math ---------------------------------------

const STIX = '/System/Library/Fonts/Supplemental/STIXTwoMath.otf';
const stix = FONTS && existsSync(STIX) ? test : test.skip;

async function renderMath(body: string) {
  await renderX11(
    h(
      'box',
      { style: { width: 800, flexDirection: 'column' } },
      h(Html, {
        source: `<!doctype html><body style="margin:0;font:20px serif">${body}`,
        partial: false,
        'data-testname': 'doc',
      }),
    ),
    {
      width: 800,
      height: 300,
      fonts: { ...FONTS!, serif: FONTS!['sans-serif'], math: STIX },
    },
  );
  return screen.getByTestName('doc') as DrawnNode;
}

/** Within half a pixel of what Chrome lays the same markup out at. */
function near(box: Box, [x, y, width, height]: number[], what: string): void {
  const got = [box.x, box.y, box.width, box.height];
  const want = [x, y, width, height];
  for (let i = 0; i < 4; i += 1) {
    assert.ok(
      Math.abs(got[i] - want[i]) < 0.5,
      `${what}: [${got.map((v) => v.toFixed(2))}] for [${want}]`,
    );
  }
}

stix(
  'a formula is laid out as Chrome lays it out, in STIX Two Math',
  async () => {
    const node = await renderMath(
      '<math id=m><msqrt id=s><mi id=y>y</mi></msqrt><mi id=x>x</mi><mo id=o>+</mo>' +
        '<msup id=sp><mi>x</mi><mn id=e>2</mn></msup><msub id=sb><mi>a</mi><mn>1</mn></msub>' +
        '<munderover id=uo><mo id=sum>&#x2211;</mo><mi>i</mi><mi>n</mi></munderover>' +
        '<mrow id=r><mo id=lp>(</mo><mfrac id=f><mi>a</mi><mi>b</mi></mfrac><mo id=rp>)</mo></mrow></math>',
    );
    // Chrome's boxes for the same formula, 13.89px into its line there
    const m = boxIn(node, 'm');
    const at = (id: string, r: number[]) =>
      near(boxIn(node, id), [r[0] - 13.89 + m.x, r[1] + m.y, r[2], r[3]], id);
    at('m', [13.89, 0, 175.88, 38.11]);
    at('s', [13.89, 10.17, 34.44, 25.28]);
    at('y', [29.77, 14.77, 10.2, 14.14]);
    at('x', [48.33, 14.77, 11.19, 9.45]);
    at('o', [63.95, 13.06, 14.41, 11.95]);
    at('sp', [82.8, 8.02, 18.92, 16.2]);
    at('e', [93.98, 8.02, 6.94, 9.02]);
    at('sb', [101.72, 14.53, 18.84, 13.88]);
    at('uo', [123.89, 6.41, 27.45, 25.95]);
    at('sum', [123.89, 8.59, 18.73, 20.58]);
    at('r', [154.67, 0, 35.09, 38.11]);
    at('lp', [154.67, 0, 12.66, 38.11]);
    at('f', [167.33, 5.75, 9.78, 30.28]);
    at('rp', [177.11, 0, 12.66, 38.11]);
    // a stretched operator draws its glyphs, and no text
    assert.ok(MATH_GLYPH_DRAWN.has(boxIn(node, 'lp')));
    assert.ok(!MATH_GLYPH_DRAWN.has(boxIn(node, 'o')));
  },
);

stix(
  'a brace stretches over its base, and an integral’s limits sit by its italic correction',
  async () => {
    const node = await renderMath(
      '<math display=block><mover id=v><mrow id=b><mi>a</mi><mo>+</mo><mi>b</mi><mo>+</mo>' +
        '<mi>c</mi></mrow><mo id=o>&#x23DE;</mo></mover></math>' +
        '<math display=block><msubsup id=s><mo id=i>&#x222B;</mo><mn id=z>0</mn>' +
        '<mi id=n>&#x221E;</mi></msubsup><mi>x</mi></math>',
    );
    // Chrome's boxes, from the corner of each formula's outermost element
    const from = (corner: string) => {
      const c = boxIn(node, corner);
      return (id: string, r: number[]) =>
        near(boxIn(node, id), [r[0] + c.x, r[1] + c.y, r[2], r[3]], id);
    };
    const v = from('v');
    v('v', [0, 0, 76.33, 25.75]);
    v('b', [0, 10.84, 76.33, 14.91]);
    // the brace is built from its parts to the base's width, which Chrome
    // draws and does not report as the operator's: its box is the glyph's
    const brace = boxIn(node, 'o');
    assert.ok(
      Math.abs(brace.y - boxIn(node, 'v').y - 1.36) < 0.5,
      `o.y ${brace.y}`,
    );
    assert.ok(Math.abs(brace.height - 5.98) < 0.5, `o.height ${brace.height}`);
    const glyphs = MATH_MARKS.get(brace)?.find(
      (mark) => mark.kind === 'glyphs',
    );
    assert.ok(glyphs && glyphs.kind === 'glyphs');
    assert.ok(glyphs.glyphs.length > 2, 'an assembly, not one variant');
    assert.ok(Math.abs(glyphs.width - 76.33) < 0.5, `brace ${glyphs.width}`);
    const s = from('s');
    s('s', [0, 0, 34.77, 51.8]);
    s('i', [0, 1.56, 20.63, 46.91]);
    s('z', [9.82, 42.67, 6.94, 9.13]);
    s('n', [20.62, 0, 13.34, 6.16]);
  },
);
