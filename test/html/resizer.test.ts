// <Html> — the corner a box is dragged larger by (`resize`, `resizer.ts`).
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  act,
  cleanup,
  fireEvent,
  pixelAt,
  renderX11,
  screen,
} from 'react-x11/test';
import { Html } from '../../src/html/index.js';
import type { DrawnNode } from 'react-x11';
import type { Element } from '../../src/html/index.js';
import { withDeclaration } from '../../src/html/resizer.js';
import {
  FONTS,
  findById,
  h,
  metric,
  render,
  scriptedPage,
  view,
} from './harness.js';

afterEach(cleanup);

metric(
  'a scroll container and a text area are dragged larger by their corner, along the axes resize names',
  async () => {
    const { node, result } = await render(
      '<style>body{margin:0}div,textarea{display:block;width:60px;height:40px;margin:0 0 10px;border:0;padding:0;overflow:hidden}</style>' +
        '<div id="both" style="resize:both;width:60px;min-height:30px"></div>' +
        '<div id="across" style="resize:inline"></div>' +
        '<div id="edge" style="resize:both;box-sizing:border-box;border:5px solid;padding:3px"></div>' +
        '<div id="visible" style="resize:both;overflow:visible"></div>' +
        '<div id="none"></div>' +
        '<textarea id="area"></textarea>' +
        '<textarea id="rtl" dir="rtl" style="margin-left:20px"></textarea>' +
        '<textarea id="fixed" style="resize:none"></textarea>',
    );
    const doc = view(node);
    const el = (id: string) =>
      findById(doc.document, id)! as unknown as Element;
    const size = (id: string) => {
      const r = doc.elementRect(el(id))!;
      return [r.width, r.height];
    };
    /** Drag the bottom corner of an element, the left one for `left`. */
    const drag = async (id: string, dx: number, dy: number, left = false) => {
      const r = doc.elementRect(el(id))!;
      const inset = id === 'edge' ? 7 : 2;
      const x = r.x + (left ? inset : r.width - inset);
      const y = r.y + r.height - inset;
      const at = (px: number, py: number) => ({
        dx: px - node.abs.width / 2,
        dy: py - node.abs.height / 2,
      });
      const target = node as unknown as DrawnNode;
      await act(async () => fireEvent.mouseDown(target, at(x, y)));
      await act(async () =>
        fireEvent.mouseMove(target, at(x + dx / 2, y + dy)),
      );
      await act(async () => fireEvent.mouseMove(target, at(x + dx, y + dy)));
      await act(async () => fireEvent.mouseUp(target, at(x + dx, y + dy)));
    };
    // two strokes in the corner
    const { x, y } = doc.elementRect(el('both'))!;
    assert.notDeepEqual(
      await pixelAt(result.ctx, x + 55, y + 35),
      [255, 255, 255],
    );
    await drag('both', 30, 20);
    assert.deepEqual(size('both'), [90, 60]);
    assert.equal(
      el('both').attribs.style,
      'resize:both; min-height:30px; width: 90px; height: 60px;',
    );
    // back, past the least height it may be
    await drag('both', -30, -50);
    assert.deepEqual(size('both'), [60, 30]);
    await drag('across', 30, 20);
    assert.deepEqual(size('across'), [90, 40]);
    await drag('edge', 10, 10);
    assert.deepEqual(size('edge'), [70, 50]);
    for (const id of ['visible', 'none']) {
      await drag(id, 30, 20);
      assert.deepEqual(size(id), [60, 40], id);
    }
    await drag('area', 40, 30);
    assert.deepEqual(size('area'), [100, 70]);
    // a right-to-left one's is the left one, and grows that way
    await drag('rtl', -9, 5, true);
    assert.deepEqual(size('rtl'), [69, 45]);
    await drag('fixed', 40, 30);
    assert.deepEqual(size('fixed'), [60, 40]);
  },
);

metric(
  'the corner of a box with classic bars is where they meet, and its width is what it was with them in it',
  async () => {
    const { node } = await render(
      '<style>body{margin:0}</style><div id="s" style="width:100px;height:100px;overflow:scroll;resize:both"></div>',
      400,
      { scrollbars: 'classic' },
    );
    const doc = view(node);
    assert.ok(!doc.resizeAt(80, 80));
    assert.ok(doc.resizeAt(98, 98));
    await act(async () => doc.resizeTo(148, 128));
    doc.resizeEnds();
    const el = findById(doc.document, 's')! as unknown as Element;
    assert.match(el.attribs.style, /; width: 150px; height: 130px;$/);
  },
);

metric(
  'a page hears no press on the corner, and reads the size it comes to',
  async () => {
    const page = await scriptedPage(
      '<div id="d" style="resize: both; overflow: auto; width: 60px; height: 40px"></div>' +
        `<script>
        var heard = [];
        ['pointerdown', 'mousedown', 'mouseup', 'click'].forEach(function (type) {
          document.addEventListener(type, function () { heard.push(type); });
        });
        new ResizeObserver(function () {
          if (d.offsetWidth !== 60) {
            console.log('size ' + [d.offsetWidth, d.style.width, d.style.height, heard]);
          }
        }).observe(d);
        console.log('ready');
      </script>`,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      { 'data-testname': 'page' },
    );
    await page.until('ready');
    const root = screen.getByTestName('page') as DrawnNode;
    const at = (x: number, y: number) => ({
      dx: x - root.abs.width / 2,
      dy: y - root.abs.height / 2,
    });
    await act(async () => fireEvent.mouseDown(root, at(57, 37)));
    await act(async () => fireEvent.mouseMove(root, at(77, 47)));
    await act(async () => fireEvent.mouseUp(root, at(77, 47)));
    assert.equal(await page.until('size'), '80,80px,50px,');
  },
);

test('a declaration set in a style attribute takes the place of the ones it had', () => {
  assert.equal(withDeclaration('', 'width', '3px'), 'width: 3px;');
  assert.equal(
    withDeclaration(
      'WIDTH: 1px; --w: "a;width: 2px"; background: url(a;b); width : 4px !important; max-width: 9px;',
      'width',
      '3px',
    ),
    '--w: "a;width: 2px"; background: url(a;b); max-width: 9px; width: 3px;',
  );
});

metric(
  'the mark over a text area is the size and in the place of its corner at 2x, and leaves the middle of a small one to the text',
  async () => {
    await renderX11(
      h(
        'box',
        { style: { width: 200, flexDirection: 'column' } },
        h(Html, {
          source:
            '<style>textarea{display:block;margin:0;border:0;padding:0;background:none}</style>' +
            '<textarea style="width:90px;height:60px"></textarea><textarea style="width:12px;height:21px"></textarea>',
          partial: false,
        }),
      ),
      { width: 240, height: 200, scale: 2, fonts: FONTS! },
    );
    await act();
    const areas = screen.all((n) => n.kind === 'textarea') as DrawnNode[];
    const marks = screen.all((n) => n.kind === 'canvas') as DrawnNode[];
    const from = (i: number) => {
      const a = areas[i].abs;
      const m = marks[i].abs;
      return [
        a.x + a.width - m.x - m.width,
        a.y + a.height - m.y - m.height,
        m.width,
        m.height,
      ];
    };
    assert.deepEqual(from(0), [0, 0, 30, 30]);
    assert.deepEqual(from(1), [0, 0, 8, 14]);
  },
);
