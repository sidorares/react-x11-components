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
    // whose foot is its baseline, with nothing of it below that
    const own = c.lines![0] as LineBox;
    const gap = at('d').lines[0].y - baseline(own);
    assert.ok(Math.abs(gap) < 1.1, `${gap}`);
  },
);

metric(
  "the first line's text-indent is the letter's, and a letter with no descender shortens no line past its baseline",
  async () => {
    const { box, lines, letter } = await laid('3');
    assert.ok(lines[3].x < letter.x + 1, `${lines[3].x} under ${letter.x}`);
    near(letter.x, box.x, 'no indent');
    cleanup();
    const other = await render(
      '<style>body{margin:0} #p::first-letter{initial-letter:3}</style>' +
        '<div id=p style="width:300px;text-indent:25px;font:20px/30px sans-serif">Abc<br>def</div>',
    );
    const at = boxOf(view(other.node), 'p') as unknown as Box;
    const p = linesOf(at);
    near(p.letter!.x - at.x, 25, 'indent');
    near(p.lines[0].x, p.lines[1].x, 'the lines beside it');
  },
);

metric(
  'an initial letter is beside the floats before it, and one after it on its side is below it',
  async () => {
    const float = (side: string) =>
      `<i id=f style="float:${side};width:50px;height:50px"></i>`;
    const before = await laid('3', `${float('left')}Abc<br>def`);
    near(before.letter.x - before.box.x, 50, 'beside');
    cleanup();
    for (const [side, below] of [
      ['left', true],
      ['right', false],
    ] as const) {
      const { node, letter } = await laid('3', `Abc${float(side)}<br>def`);
      const f = boxOf(view(node), 'f') as unknown as Box;
      assert.equal(f.y >= letter.y + letter.height / 2, below, side);
      cleanup();
    }
  },
);

metric(
  'text-box-trim takes the room a raised letter makes over the first line',
  async () => {
    const { node } = await render(
      '<style>body{margin:0} #p::first-letter{initial-letter:3 raise}</style>' +
        '<div style="height:80px"></div><div id=p style="font:20px/30px ' +
        'sans-serif;text-box:trim-start cap alphabetic">Abc</div>',
    );
    const box = boxOf(view(node), 'p') as unknown as Box;
    const { lines } = linesOf(box);
    assert.equal(box.y, 80);
    assert.ok(lines[0].y <= 80, `${lines[0].y}`);
    assert.ok(box.height < 30, `${box.height}`);
  },
);

metric('a letter that floats has none', async () => {
  const { letter } = await laid('3', undefined, 'float:left;font-size:22px');
  assert.ok(letter.height < 40, `${letter.height}`);
});
