// <Html> — what a clamp (CSS Overflow 4, 5) leaves of its last line and hides
// past it, and a drawing that clips on one axis.
// Each case is WPT's, named beside it.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { cleanup } from 'react-x11/test';

import type { BoxTree } from '../../src/html/layout/boxes.js';
import { controlRectsOf } from '../../src/html/controls.js';
import {
  fillsIn,
  findById,
  lineTextsOf,
  linesOf,
  metric,
  pixelsIn,
  render,
  treeOf,
  view,
} from './harness.js';

afterEach(cleanup);

/** What each line of `#id` draws, a clamp's ellipsis among it. */
function drawn(el: ReturnType<typeof view>, id: string): string[] {
  return linesOf(el, id).map((line) =>
    line.texts
      .map((text) => {
        const at = (
          text.layout as unknown as {
            lines: { runs: { text?: string; span?: { text: string } }[] }[];
          }
        ).lines[text.layoutLine];
        return at.runs
          .map((run) => run.text ?? run.span?.text ?? '')
          .join('')
          .replace(/\u00ad/g, '');
      })
      .join(''),
  );
}

metric(
  "a clamp's ellipsis is set after the letters that fit where no word does, and after a soft hyphen's hyphen",
  async () => {
    const { node } = await render(
      '<style>p{margin:0;width:10.2ch;font:16px/20px monospace;line-clamp:1}' +
        '</style><p id="a">supercalifragilistic word</p>' +
        '<p id="b">one supercalifragilistic</p>' +
        '<p id="c">abcdef&shy;ghijklmnop</p>' +
        '<p id="d">abcdefghi&shy;jklmnop</p>' +
        '<p id="e" style="width:1.1ch">abc def</p>',
    );
    const el = view(node);
    const last = (id: string) => drawn(el, id).at(-1);
    // block-ellipsis-043, webkit-line-clamp-036
    assert.equal(last('a'), 'supercali…');
    // a word that fits is still where it goes (block-ellipsis-016)
    assert.equal(last('b'), 'one…');
    // block-ellipsis-028, and -047 where there is no room for the hyphen
    assert.equal(last('c'), 'abcdef-…');
    assert.equal(last('d'), 'abcdefghi…');
    // and the ellipsis alone where no letter does
    assert.equal(last('e'), '…');
  },
);

metric(
  'an inline-block on a line a clamp drops is hidden, and shown again once it is not',
  async () => {
    // line-clamp-043 and -044: nowhere on a line, it was drawn at the corner
    const source = (lines: number) =>
      `<style>body{margin:0}p{margin:0;font:20px/20px monospace;` +
      `line-clamp:${lines}}i{display:inline-block;width:9px;height:9px;` +
      'background:#f00;position:relative}</style>' +
      '<p>a<br>b<br><i></i></p>';
    assert.deepEqual(await fillsIn(source(2), '#f00'), []);
    await cleanup();
    assert.equal((await fillsIn(source(3), '#f00')).length, 1);
    // nor is a field's widget mounted (line-clamp-form-input-004)
    const field = async (lines: number) =>
      controlRectsOf(
        treeOf(
          view(
            (
              await render(
                `<p style="line-clamp:${lines}">a<br>b<br><input></p>`,
              )
            ).node,
          ),
        ) as BoxTree,
      ).length;
    assert.deepEqual([await field(2), await field(3)], [0, 1]);
  },
);

metric(
  'a clamp of a count and auto stops at whichever comes first',
  async () => {
    // line-clamp-041
    const { node } = await render(
      '<style>p{margin:0;font:16px/20px monospace}</style>' +
        ['4 auto;max-height:60px', '2 auto;max-height:60px', '2 auto', '4 auto']
          .map(
            (clamp, i) =>
              `<p id="p${i}" style="line-clamp:${clamp}">1<br>2<br>3<br>4<br>5</p>`,
          )
          .join(''),
    );
    const el = view(node);
    assert.deepEqual(
      [0, 1, 2, 3].map((i) => drawn(el, `p${i}`).join()),
      ['1,2,3…', '1,2…', '1,2…', '1,2,3,4…'],
    );
  },
);

metric(
  'a margin after the last line makes no column of a discarding multicol',
  async () => {
    // discard-multicol-008
    const { node } = await render(
      '<style>p{margin:0 0 20px}div{font:16px/20px monospace;width:300px;' +
        'columns:3;gap:0;height:40px;continue:discard}</style>' +
        '<div><p id="p">1<br>2<br>3<br>4<br>5<br>6</p></div>',
    );
    assert.equal(lineTextsOf(view(node), 'p').length, 6);
  },
);

test('what a clamp hides or cuts scrolls no further than it shows', async () => {
  const { node } = await render(
    '<style>body{margin:0}.s{width:50px;height:50px;overflow:auto;' +
      'scrollbar-width:none;font:16px/20px monospace}</style>' +
      // line-clamp-with-floats-010
      '<div class="s" id="a"><div style="line-clamp:2">a<br>b' +
      '<b style="float:left;width:9px;height:90px"></b><br>c' +
      '<b style="float:left;width:9px;height:900px"></b></div></div>',
  );
  const el = view(node);
  const reach = (id: string) =>
    el.scrollStateOf(findById(el.document, id) as never)!.height;
  assert.equal(reach('a'), 50);
});

test('a drawing that clips on one axis shows on the other what a rule sizes past it', async () => {
  // rounded-overflow-clip-visible
  const { result } = await render(
    '<style>body{margin:0}svg{display:block;width:40px;height:20px;' +
      'overflow:clip visible}rect{width:80px;height:50px;fill:#008000}' +
      '</style><svg><rect></rect></svg>',
  );
  const at = async (x: number, y: number) =>
    [...(await pixelsIn(result.ctx, { x, y, width: 1, height: 1 }))].slice(
      0,
      3,
    );
  assert.deepEqual(await at(20, 40), [0, 128, 0]);
  assert.deepEqual(await at(60, 10), [255, 255, 255]);
});
