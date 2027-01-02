import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanup } from 'react-x11/test';
import { render, view } from './harness.js';
import { LANE_RECTS } from './lane-rects.js';

afterEach(cleanup);

/** Where each box of class `t` of each case is, its pieces apart by a space,
 *  as `LANE_RECTS` writes them. */
async function rectsOf(cases: string[]): Promise<string[]> {
  const { node } = await render(
    '<!DOCTYPE html><style>body{margin:0}.c{position:relative;width:max-content;margin-bottom:5px}</style>' +
      cases.map((html) => `<div class="c">${html}</div>`).join('\n'),
    800,
  );
  const el = view(node);
  type Node = {
    attribs?: Record<string, string>;
    children?: Node[];
  };
  const boxes = (of: Node, name: string): Node[] =>
    (of.children ?? []).flatMap((child) => [
      ...(child.attribs?.class === name ? [child] : []),
      ...boxes(child, name),
    ]);
  return boxes(el.document as unknown as Node, 'c').map((at) => {
    const [from] = el.elementRects(at as never)!;
    return boxes(at, 't')
      .map((box) =>
        (el.elementRects(box as never) ?? [])
          .map((r) =>
            [r.x - from.x, r.y - from.y, r.width, r.height]
              .map(Math.round)
              .join(),
          )
          .join(' '),
      )
      .join(' | ');
  });
}

const SAYS: Record<string, string> = {
  ratios: 'an item of row lanes with a ratio is as wide as its lane makes it',
  subgrids: 'a row subgrid in lanes is its tracks less its edges',
  vertical: 'no item of column lanes is stretched down its lane',
  forced: "a forced break before a row's item is the row's",
  gaps: "what stands between two items of a column is dropped at a break, and what hangs out of a lane's column takes its flex box with it",
  fieldsets: "a flex or grid fieldset's min-height is its own",
  positioned:
    'what is positioned in a broken flex box, a grid or a lane is in the column its place is in',
  rows: "a grid's rows are set down the columns one at a time",
  breaks:
    'a break avoided or forced at a row or a line goes where Chromium has it',
  hanging:
    'what comes after a piece that hangs out of its column starts the next, and ends the boxes beside it at the foot',
  columns:
    "a multicol container's least width is its columns' and the gaps between them, whatever asks for it",
  legends:
    "no break falls in a fieldset's legend, and a box whose bottom border goes on alone ends with its content",
  nested:
    "a column subgrid's items have the height its parent's rows give it, and an orthogonal one's are aligned and stretched on its own axes",
  turned:
    'an orthogonal item gives its rows the height its ratio or its own height says',
  lanes: "grid lanes' tolerance, containment, shares and repeats",
};

for (const [name, cases] of Object.entries(LANE_RECTS)) {
  test(SAYS[name], async () => {
    const got = await rectsOf(cases.map(([html]) => html));
    assert.deepStrictEqual(
      cases.flatMap(([html, want], i) =>
        got[i] === want ? [] : [{ html, want, got: got[i] }],
      ),
      [],
    );
  });
}
