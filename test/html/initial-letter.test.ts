// <Html> — `initial-letter` (CSS Inline 3, 7): a `::first-letter` as tall as
// several lines, sunk into them or raised over the first.
import assert from 'node:assert/strict';
import { afterEach } from 'node:test';
import { cleanup } from 'react-x11/test';
import type { Box, LineBox } from '../../src/html/layout/boxes.js';
import { boxOf, findById, metric, render, view } from './harness.js';

afterEach(cleanup);

/** Every line under a box, in the document's coordinates, but for those of
 *  its first letter; and that letter's box. */
function linesOf(box: Box): { lines: LineBox[]; letter: Box | null } {
  let letter: Box | null = null;
  const walk = (at: Box): LineBox[] => {
    if (at.pseudo === 'first-letter') {
      letter = at;
      return [];
    }
    return [...(at.lines ?? []), ...at.children.flatMap(walk)];
  };
  const lines = walk(box);
  return { lines, letter };
}

async function laid(
  value: string,
  inner = 'Abc<br>def<br>ghi<br>jkl<br>mno',
  style = '',
) {
  const { node } = await render(
    `<style>body{margin:0} #p::first-letter{initial-letter:${value};${style}}</style>` +
      `<div id=p style="width:300px;font:20px/30px sans-serif">${inner}</div>`,
  );
  const box = boxOf(view(node), 'p') as unknown as Box;
  const { lines, letter } = linesOf(box);
  return { node, box, lines, letter: letter as unknown as Box };
}

const baseline = (line: LineBox): number => line.y + line.baseline;
const near = (a: number, b: number, what: string): void =>
  assert.ok(Math.abs(a - b) < 0.05, `${what}: ${a}, not ${b}`);

metric(
  "an initial letter stands on the baseline of the line it sinks to, its cap height level with the first line's",
  async () => {
    for (const [value, line, raised] of [
      ['3', 2, 0],
      ['3 drop', 2, 0],
      ['3 2', 1, 1],
      ['3 raise', 0, 2],
      // half a line of it is over the first
      ['2.5', 1, 0.5],
    ] as const) {
      const { box, lines, letter } = await laid(value);
      const own = letter.lines![0] as LineBox;
      near(baseline(own), baseline(lines[line]), value);
      near(lines[0].y - box.y, raised * 30, `${value}: the first line`);
      // what is beside it goes around it, and only that far
      const right = letter.x + letter.width;
      for (const beside of lines.slice(0, line + 1)) {
        assert.ok(beside.x >= right - 0.05, `${value}: ${beside.x} ${right}`);
      }
      assert.ok(lines[4].x < right - 1, `${value}: the fifth line`);
      cleanup();
    }
  },
);

metric('its own font size and line height go for nothing', async () => {
  const plain = await laid('3');
  const { width, height } = plain.letter;
  cleanup();
  const sized = await laid('3', undefined, 'font-size:70px;line-height:9px');
  near(sized.letter.width, width, 'width');
  near(sized.letter.height, height, 'height');
  // which a page reads as they were written, and no float
  const el = view(sized.node);
  const read = el.computedStyle(findById(el.document, 'p')!, 'first-letter')!;
  assert.equal(read['font-size'], '70px');
  assert.equal(read.float, 'none');
});

metric(
  'a letter that sinks past its foot keeps the lines beside it to where it sinks',
  async () => {
    const { lines, letter } = await laid('2 4');
    const right = letter.x + letter.width;
    assert.ok(lines[3].x >= right - 0.05, `${lines[3].x} ${right}`);
    assert.ok(lines[4].x < right - 1, `${lines[4].x} ${right}`);
  },
);

metric(
  'the next block goes around a letter its own is shorter than, and one with a letter starts below it',
  async () => {
    const { node } = await render(
      '<style>body{margin:0} .p{font:20px/30px sans-serif}' +
        '.i::first-letter{initial-letter:3}</style>' +
        '<div id=a class="p i">Abc</div><div id=b class=p>def</div>' +
        '<div style="clear:both"></div>' +
        '<div id=c class="p i">Abc</div><div id=d class="p i">Def</div>',
    );
    const at = (id: string) => linesOf(boxOf(view(node), id) as unknown as Box);
    const a = at('a').letter!;
    near(at('b').lines[0].x, a.x + a.width, 'beside');
    const c = at('c').letter!;
    assert.ok(
      at('d').lines[0].y >= c.y + c.height - 0.05,
      `${at('d').lines[0].y} below ${c.y + c.height}`,
    );
  },
);

metric('a letter that floats has none', async () => {
  const { letter } = await laid('3', undefined, 'float:left;font-size:22px');
  assert.ok(letter.height < 40, `${letter.height}`);
});
