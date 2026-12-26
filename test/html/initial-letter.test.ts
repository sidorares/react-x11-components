// <Html> — `initial-letter`, a `::first-letter` some lines tall with the
// paragraph's lines beside it (CSS Inline 3, 7).
import { afterEach } from 'node:test';
import assert from 'node:assert';
import { cleanup } from 'react-x11/test';
import { boxOf, linesOf, metric, pixelsIn, render, view } from './harness.js';
import type { LaidBox } from './harness.js';

afterEach(cleanup);

const LINE = 24;

/** A page of paragraphs, each of five lines 24px tall that start with an
 *  `H`, whose ink is its capital height and ends on its baseline. */
async function page(rules: string, body: string) {
  const { node, result } = await render(
    '<style>body{margin:0}p{margin:0;width:300px;' +
      `font:20px/${LINE}px sans-serif}${rules}</style>${body}`,
    400,
  );
  const el = view(node);
  return {
    result,
    letter(id: string): LaidBox {
      const find = (box: LaidBox): LaidBox | null => {
        for (const child of box.children) {
          const { pseudo } = child as unknown as { pseudo?: string };
          const found = pseudo === 'first-letter' ? child : find(child);
          if (found) return found;
        }
        return null;
      };
      const found = find(boxOf(el, id));
      assert.ok(found, `${id} has a letter`);
      return found;
    },
    lines: (id: string) => linesOf(el, id),
    box: (id: string) => boxOf(el, id),
  };
}

const FIVE = 'Hbc<br>def<br>ghi<br>jkl<br>mno';

const near = (a: number, b: number, what: string, by = 0.75) =>
  assert.ok(Math.abs(a - b) <= by, `${what}: ${a}, not ${b}`);

metric(
  "an initial letter's capitals reach from the first line's to the baseline of the line it is as tall as",
  async () => {
    const { letter, lines, box } = await page(
      '#one::first-letter{initial-letter:1}' +
        '#drop::first-letter{initial-letter:3;font-size:90px;line-height:9px}' +
        '#sunk::first-letter{initial-letter:3 2}' +
        '#raise::first-letter{initial-letter:3 raise}' +
        '#half::first-letter{initial-letter:2.5}' +
        '#deep::first-letter{initial-letter:2 3}',
      ['one', 'drop', 'sunk', 'raise', 'half', 'deep']
        .map((id) => `<p id="${id}">${FIVE}</p>`)
        .join(''),
    );
    const cap = letter('one').height;
    assert.ok(cap > 12 && cap < 17, `a capital of 20px: ${cap}`);
    // [how many lines tall, how much lower the lines start, how many of
    // them are beside it]
    const cases: [string, number, number, number][] = [
      ['drop', 3, 0, 3],
      ['sunk', 3, 1, 2],
      ['raise', 3, 2, 1],
      ['half', 2.5, 0.5, 2],
      ['deep', 2, 0, 3],
    ];
    for (const [id, tall, lower, beside] of cases) {
      const at = letter(id);
      const { x, y, height } = box(id);
      const text = lines(id);
      near(at.height, (tall - 1) * LINE + cap, `${id}: its height`);
      near(text[0].y - y, lower * LINE, `${id}: where the lines start`, 0.01);
      near(height, (5 + lower) * LINE, `${id}: the paragraph`, 0.01);
      // on the baseline of the line it is as tall as
      const { baseline } = text[0];
      const foot = y + (tall - 1) * LINE + baseline;
      near(at.y + at.height, foot, `${id}: its foot`);
      assert.strictEqual(at.x, x, `${id}: at the start`);
      for (let i = 0; i < 5; i += 1) {
        const from = i < beside ? at.x + at.width : x;
        near(text[i].x, from, `${id}: line ${i}`, 0.01);
      }
    }
  },
);

metric(
  "an initial letter takes its paragraph's indent and its own margins, on the side its lines start",
  async () => {
    const { letter, lines, box } = await page(
      '.i::first-letter{initial-letter:3}#indent{text-indent:30px}' +
        '#margins::first-letter{margin:10px 40px 0 15px}',
      `<p id="plain" class="i">${FIVE}</p>` +
        `<p id="indent" class="i">${FIVE}</p>` +
        `<p id="margins" class="i">${FIVE}</p>` +
        `<p id="rtl" class="i" dir="rtl">${FIVE}</p>`,
    );
    const plain = letter('plain');
    const from = plain.y - box('plain').y;
    assert.strictEqual(letter('indent').x, 30);
    for (const line of lines('indent').slice(0, 3)) {
      near(line.x, 30 + plain.width, 'beside an indented one', 0.01);
    }
    const margins = letter('margins');
    assert.strictEqual(margins.x, 15);
    near(margins.y - box('margins').y, from + 10, 'its margin over it', 0.01);
    near(lines('margins')[0].x, 15 + plain.width + 40, 'and past it', 0.01);
    const rtl = letter('rtl');
    near(rtl.x + rtl.width, 300, 'at the right', 0.01);
    const [first, , , fourth] = lines('rtl');
    near(first.x + first.width, rtl.x, 'the lines at its left', 0.01);
    near(fourth.x + fourth.width, 300, 'and the one under it', 0.01);
  },
);

metric(
  'an initial letter stands beside a float, which does not clear it, and clears the letter before it',
  async () => {
    const { letter, lines, box } = await page(
      '.i::first-letter{initial-letter:3}.f{float:left;clear:left;' +
        'width:50px;height:50px}.r{float:right;clear:both;width:20px;' +
        'height:20px}p.i{margin:0}',
      // the second float starts lower than the letter does
      `<p id="beside" class="i"><span class="f"></span>` +
        `<span class="f" style="width:80px"></span>${FIVE}</p>` +
        '<div style="clear:both"></div>' +
        `<p id="float" class="i">Hbc<span id="r" class="r"></span></p>` +
        '<p id="short" class="i">Hbc</p>' +
        `<p id="after" class="i">${FIVE}</p>`,
    );
    const beside = letter('beside');
    assert.strictEqual(beside.x, 80, 'past both floats over its height');
    assert.ok(beside.y < box('beside').y + LINE, 'on the first line');
    // a float with `clear` goes no lower for the letter
    assert.strictEqual(box('r').y, box('float').y);
    // the letter after a short paragraph's is under it, its lines too
    const [short, after] = [letter('short'), letter('after')];
    const foot = short.y + short.height;
    assert.ok(after.y >= foot - 0.01, `${after.y}, under ${foot}`);
    near(lines('after')[0].y, foot, 'the lines go with it', 1);
  },
);

metric('an initial letter is drawn in its box', async () => {
  const { result, letter } = await page(
    '#p::first-letter{initial-letter:3;color:#ff0000}',
    `<p id="p">${FIVE}</p>`,
  );
  const { x, y, width, height } = letter('p');
  const all = { x: 0, y: 0, width: 400, height: 130 };
  const data = await pixelsIn(result.ctx, all);
  let top = Infinity;
  let foot = -Infinity;
  for (let row = 0; row < all.height; row += 1) {
    for (let at = 0; at < all.width; at += 1) {
      const i = (row * all.width + at) * 4;
      if (data[i] < 200 || data[i + 1] > 80 || data[i + 2] > 80) continue;
      assert.ok(at >= x - 1 && at <= x + width + 1, `red at ${at}`);
      top = Math.min(top, row);
      foot = Math.max(foot, row + 1);
    }
  }
  near(top, y, 'its top', 1.5);
  near(foot, y + height, 'its foot', 1.5);
});
