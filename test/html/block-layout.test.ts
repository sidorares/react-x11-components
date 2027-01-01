// <Html> — block layout: margins and how they collapse, sizes, and the width
// content gives a box.
import { afterEach, test } from 'node:test';
import assert from 'node:assert';
import { act, cleanup } from 'react-x11/test';
import type { FontsLike } from '../../src/html/layout/inline.js';
import { appendChild, createText } from '../../src/html/index.js';
import {
  boxOf,
  drawnText,
  findById,
  metric,
  render,
  renderWithBytes,
  view,
} from './harness.js';
import type { LaidBox } from './harness.js';

afterEach(cleanup);

metric('blocks stack, and the cascade decides their size', async () => {
  const { node } = await render(
    '<style>h1{font-size:32px;margin:0}p{margin:0;font-size:16px}</style>' +
      '<h1>Title</h1><p>Body</p>',
  );
  const el = view(node);
  const tree = (
    el as unknown as {
      _tree: { root: { children: { y: number; height: number }[] } };
    }
  )._tree;
  const [heading, body] = tree.root.children;
  assert.ok(
    heading.height > body.height,
    'a 32px heading is taller than 16px body text',
  );
  assert.ok(
    body.y >= heading.y + heading.height,
    'the paragraph starts below the heading',
  );
});

metric('sibling margins collapse to the larger of the two', async () => {
  const { node } = await render(
    '<style>p{margin:0;font-size:16px}.a{margin-bottom:40px}.b{margin-top:10px}</style>' +
      '<p class="a">one</p><p class="b">two</p>',
  );
  const tree = (
    view(node) as unknown as {
      _tree: { root: { children: { y: number; height: number }[] } };
    }
  )._tree;
  const [first, second] = tree.root.children;
  const gap = second.y - (first.y + first.height);
  assert.ok(
    Math.abs(gap - 40) < 1,
    `collapsed to the larger margin, got ${gap}`,
  );
});

test('calc-size() sizes a box from the size its keyword would give it', async () => {
  const { node } = await render(
    '<style>body{margin:0}.c{height:100px}</style>' +
      // half the content's height, and the content's less 10px
      '<div id="a" style="height:calc-size(auto, size * 0.5)"><div class="c"></div></div>' +
      '<div id="b" style="height:calc-size(auto, size - 10px)"><div class="c"></div></div>' +
      // a fit-content's, which is all of it
      '<div id="c" style="height:calc-size(fit-content, size)"><div class="c"></div></div>' +
      // a width: what the room comes to, and a content keyword's
      '<div id="d" style="width:calc-size(auto, size - 40px)"></div>' +
      '<div id="e" style="width:calc-size(auto, size * 0.5 + 10%)"></div>' +
      '<div id="f" style="width:calc-size(min-content, size + 20px)">' +
      '<div style="width:30px;height:5px"></div></div>' +
      // a length basis is the length its calculation comes to
      '<div id="g" style="height:calc-size(50px, size * 2)"></div>' +
      // the box it measures under border-box sizing is the border box
      '<div id="h" style="box-sizing:border-box;padding:10px;' +
      'height:calc-size(auto, size * 0.5)"><div class="c"></div></div>' +
      // where it is not read, the declaration before it stands: a size
      // has no square, and a greatest size no `auto`
      '<div id="i" style="height:30px;height:calc-size(auto, size * size)"></div>' +
      '<div id="j" style="height:30px;max-height:20px;max-height:calc-size(auto, size)"></div>',
    400,
  );
  const el = view(node);
  assert.strictEqual(boxOf(el, 'a').height, 50);
  assert.strictEqual(boxOf(el, 'b').height, 90);
  assert.strictEqual(boxOf(el, 'c').height, 100);
  assert.strictEqual(boxOf(el, 'd').width, 360);
  assert.strictEqual(boxOf(el, 'e').width, 240);
  assert.strictEqual(boxOf(el, 'f').width, 50);
  assert.strictEqual(boxOf(el, 'g').height, 100);
  // (100 + 20) / 2, the padding inside it
  assert.strictEqual(boxOf(el, 'h').height, 60);
  assert.strictEqual(boxOf(el, 'i').height, 30);
  assert.strictEqual(boxOf(el, 'j').height, 20);
});

test('calc-size() sizes a canvas, a column flex item and a box with a ratio from what auto or a keyword gives each', async () => {
  // WPT's css-values/calc-size/calc-size-replaced-element, -flex-basis-on-
  // column and -aspect-ratio-001 to -005
  const canvas = (id: string, style: string) =>
    `<canvas id="${id}" width="60" height="20" style="display:block;${style}"></canvas>`;
  const { node } = await render(
    '<style>body{margin:0}.w{width:150px}.h{height:150px}</style>' +
      canvas('a', 'width:calc-size(max-content, size * 2)') +
      canvas('b', 'width:calc-size(auto, size / 2)') +
      canvas('c', 'height:calc-size(min-content, size + 10px)') +
      canvas('d', 'width:30px;height:calc-size(auto, size * 2)') +
      canvas(
        'e',
        'box-sizing:border-box;padding:10px;width:calc-size(auto, size * 2)',
      ) +
      '<div style="display:flex;flex-direction:column;height:200px">' +
      '<div id="f" style="flex:none;flex-basis:calc-size(auto, size * 1.6 + 23px);height:50px"></div>' +
      '<div id="g" style="flex:none;flex-basis:calc-size(stretch, size * 2 - 10%)"></div></div>' +
      '<div id="h" style="aspect-ratio:1/2;height:100px;width:calc-size(auto, size + 50px)"></div>' +
      '<div id="i" style="aspect-ratio:2/1;width:100px;min-height:calc-size(auto, size - 50px)">' +
      '<div class="h"></div></div>' +
      '<div id="j" style="aspect-ratio:1/2;height:100px;min-width:calc-size(auto, size - 50px)">' +
      '<div class="w"></div></div>' +
      '<div id="k" style="width:fit-content">' +
      '<div style="aspect-ratio:1/2;height:100px;min-width:calc-size(auto, size - 50px)">' +
      '<div class="w"></div></div></div>' +
      // and what shrinks to fit one, as a block or a flex box
      `<div id="l" style="float:left">${canvas('m', 'width:calc-size(auto, size * 2)')}</div>` +
      `<div id="n" style="float:left;display:flex">${canvas('o', 'flex:none;width:calc-size(auto, size * 2)')}</div>`,
    400,
  );
  const el = view(node);
  const sizes = [...'abcdefghijklmno'].map((id) => {
    const { width, height } = boxOf(el, id);
    return `${id} ${Math.round(width)}x${Math.round(height)}`;
  });
  assert.deepStrictEqual(sizes, [
    'a 120x40',
    'b 30x10',
    'c 90x30',
    // of the height its ratio makes of its width
    'd 30x20',
    // twice its border box, and its content box through the ratio
    'e 160x67',
    'f 400x103',
    'g 400x380',
    'h 100x100',
    'i 100x100',
    'j 100x100',
    'k 100x100',
    'l 120x40',
    'm 120x40',
    'n 120x40',
    'o 120x40',
  ]);
});

test('margins of both signs collapse to the largest and the most negative of all', async () => {
  // 2, -4, 0, 14, -4 and 2 are 14 less 4: taken two at a time they came
  // to 8, and the block after them stood two pixels high (CSS 2.1 8.3.1)
  const { node } = await render(
    '<style>body{margin:0}</style><div style="height:1px"></div>' +
      '<div style="margin:2px"><div style="margin:-4px 20px">' +
      '<div style="margin:0 0 14px"></div></div></div>' +
      '<div id="a" style="height:10px"></div>',
  );
  assert.strictEqual(boxOf(view(node), 'a').y, 11);
});

test("a margin margin-trim takes away reads as none, a descendant's that reaches the edge among them", async () => {
  // a trimmed margin's used value is zero (CSS Box 4, 3.3), which a page
  // read as it was written (WPT's css-box/margin-trim)
  const { node } = await render(
    '<style>.t{margin-trim:block;display:flow-root} i,b{display:block;' +
      'margin:10px 0} b{height:20px}</style>' +
      '<div class="t"><b id="a"></b><b id="b"></b><i id="c"><b id="d"></b></i>' +
      '<b id="e" style="height:0"></b></div>' +
      '<div class="t"><i id="f" style="border:1px solid"><b id="g"></b></i>' +
      '</div>' +
      '<div class="t"><i id="h" style="min-height:60px"><b id="i"></b></i></div>' +
      '<div class="t"><b id="j" style="float:left"></b></div>',
  );
  const el = view(node);
  const read = (id: string) => {
    const style = el.computedStyle(findById(el.document, id)!)!;
    return `${style['margin-top']} ${style['margin-bottom']}`;
  };
  assert.strictEqual(read('a'), '0px 10px', 'the first');
  assert.strictEqual(read('b'), '10px 10px', 'one between');
  assert.strictEqual(read('c'), '10px 0px', 'the last with a height');
  assert.strictEqual(read('d'), '10px 0px', 'and the last in it');
  assert.strictEqual(read('f'), '0px 0px');
  assert.strictEqual(read('g'), '10px 10px', 'behind a border');
  assert.strictEqual(read('h'), '0px 0px');
  assert.strictEqual(read('i'), '0px 10px', 'above a least height');
  assert.strictEqual(read('j'), '10px 10px', 'a float');
});

test("margin-trim trims what adjoins a block container's trimmed edges, and nothing else", async () => {
  // CSS Box 4, 3.3: the first child's top margin and those collapsed into
  // it, the empty blocks before it, the last one's bottom margin and the
  // empty ones after it, and a spanner's at a multicol container's edge
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      // block-start: an empty block's 30px, then a child whose 20px
      // collapses with its own child's 25px
      '<div id="s" style="margin-trim:block-start;border:1px solid">' +
      '<div style="margin:30px 0"></div>' +
      '<div id="s1" style="margin-top:20px"><div style="margin-top:25px;height:10px"></div></div>' +
      '<div id="s2" style="margin-top:7px;height:10px"></div></div>' +
      // block-end: the last child's 40px and an empty block's after it
      '<div id="e" style="margin-trim:block-end;border:1px solid">' +
      '<div style="height:10px;margin-bottom:40px"></div>' +
      '<div id="e1" style="margin-top:50px"></div></div>' +
      // an empty box that trims its end: its child's margin goes, its own stays
      '<div id="r" style="display:flow-root"><div id="t" style="margin-top:6px;margin-trim:block-end">' +
      '<div style="margin-top:60px"></div></div><div id="t1" style="height:5px"></div></div>' +
      // a spanner at both edges of a multicol container
      '<div id="m" style="columns:2;margin-trim:block;border:1px solid">' +
      '<div id="m1" style="column-span:all;margin:15px 0;height:10px"></div></div>' +
      // an empty block at the end of a last child whose bottom margin
      // collapses through to the trimmed end, two levels down
      '<div id="n" style="margin-trim:block-end;border:1px solid">' +
      '<div><div style="height:10px"></div>' +
      '<div><div style="height:10px"></div>' +
      '<div id="n1" style="margin:50px 0 100px"></div></div></div></div>',
  );
  const el = view(node);
  const s = boxOf(el, 's');
  assert.strictEqual(boxOf(el, 's1').y, s.y + 1, 'the first child at the top');
  assert.strictEqual(
    boxOf(el, 's2').y,
    s.y + 1 + 10 + 7,
    'later ones keep theirs',
  );
  const e = boxOf(el, 'e');
  assert.strictEqual(e.height, 2 + 10, 'no margin under the last child');
  assert.strictEqual(
    boxOf(el, 'e1').y,
    e.y + 1 + 10,
    'the empty block at the end',
  );
  const r = boxOf(el, 'r');
  assert.strictEqual(boxOf(el, 't1').y - r.y, 6, 'its own 6px only, above it');
  const m = boxOf(el, 'm');
  assert.strictEqual(boxOf(el, 'm1').y, m.y + 1, 'the spanner at the top');
  assert.strictEqual(m.height, 2 + 10, 'and nothing under it');
  const n = boxOf(el, 'n');
  assert.strictEqual(
    boxOf(el, 'n1').y,
    n.y + 1 + 20,
    'the empty block nested at the end',
  );
  assert.strictEqual(n.height, 2 + 20, 'and no margin of its under it');
});

test('margin-trim trims what a vertical container holds, which its frame lays out', async () => {
  // an orthogonal flow's root lays what it holds out in a frame of its
  // own, which is what trims: the first item's block-start margin is its
  // left in vertical-lr, and goes (WPT's margin-trim-computed-value)
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div id="c" style="writing-mode:vertical-lr;margin-trim:block-start;border:1px solid">' +
      '<div id="i" style="margin-block-start:20px;inline-size:10px;block-size:10px"></div>' +
      '<div style="inline-size:10px;block-size:10px"></div></div>',
  );
  const el = view(node);
  const left = (id: string) => el.elementRect(findById(el.document, id)!)!.x;
  assert.strictEqual(left('i') - left('c'), 1);
});

metric('a probe of an unbounded width puts no box at infinity', async () => {
  // A flex item is measured at its max-content width, a layout in unbounded
  // room. Its table's cell centred a block by its auto margins in that room
  // — at x = Infinity — and the pass after moved the image in it from there
  // by a finite amount: NaN, which went up every ink bound above it and left
  // everything under the flex container unpainted. Wikipedia's navboxes are
  // this shape, and the article under them did not draw.
  const { node } = await render(
    '<div style="display:flex"><div><table><tr><td>list</td><td>' +
      '<div style="margin:0 auto;width:80px"><img width="64" height="64">' +
      '</div></td></tr></table></div></div><p>after</p>',
    400,
  );
  type Laid = {
    x: number;
    y: number;
    boundsX: number;
    boundsWidth: number;
    children: Laid[];
  };
  const root = (view(node) as unknown as { _tree: { root: Laid } })._tree.root;
  const bad: Laid[] = [];
  const walk = (box: Laid): void => {
    if (!Number.isFinite(box.x) || !Number.isFinite(box.y)) bad.push(box);
    for (const child of box.children) walk(child);
  };
  walk(root);
  assert.strictEqual(bad.length, 0, 'every box has a place');
  assert.ok(Number.isFinite(root.boundsX) && Number.isFinite(root.boundsWidth));
});

metric(
  'a fragment gets the body margin it would have had inside <body>',
  async () => {
    const { node } = await render(
      '<style>body{margin:20px}</style><p>hi</p>',
      300,
    );
    const tree = (
      view(node) as unknown as {
        _tree: { root: { children: { x: number }[] } };
      }
    )._tree;
    assert.ok(
      Math.abs(tree.root.children[0].x - 20) < 1,
      'the paragraph is inset by the body margin',
    );
  },
);

metric(
  "a fragment's first paragraph sits where it would inside <html><body>",
  async () => {
    // A body's top margin collapses with its first block's — <html> is the
    // formatting context's root, <body> is not — so a 16px paragraph in a
    // body with an 8px margin starts 16px down, not 24. The implied body of a
    // fragment has to do the same, or the two spellings of one document
    // disagree by the body margin.
    type B = { y: number; children: B[] };
    const firstParagraphY = async (source: string) => {
      const { node } = await render(source, 300);
      const tree = (view(node) as unknown as { _tree: { root: B } })._tree;
      let box = tree.root;
      while (box.children.length) box = box.children[0];
      const y = (box as unknown as { parent: B }).parent.y;
      await cleanup();
      return y;
    };
    const p = '<style>p{margin:16px 0}</style>';
    const fragment = await firstParagraphY(p + '<p>hi</p>');
    const full = await firstParagraphY(
      '<html><head>' + p + '</head><body><p>hi</p></body></html>',
    );
    assert.strictEqual(fragment, full, 'the same place either way');
    assert.ok(Math.abs(full - 16) < 1, `one collapsed margin, at ${full}`);
  },
);

metric(
  "<html>'s own margin never collapses with what is inside it",
  async () => {
    // The root element establishes the document's formatting context, so its
    // margin stays its own: a block 20px down in a body with no margin, in an
    // <html> 20px down, is 40px down — not 20.
    type B = { y: number; children: B[] };
    const { node } = await render(
      '<html style="margin-top:20px"><body style="margin:0">' +
        '<div style="margin-top:20px;height:10px"></div></body></html>',
      300,
    );
    const tree = (view(node) as unknown as { _tree: { root: B } })._tree;
    let box = tree.root;
    while (box.children.length) box = box.children[0];
    assert.ok(Math.abs(box.y - 40) < 1, `at ${box.y}`);
  },
);

metric(
  'mixed-sign sibling margins collapse to the sum of the extremes',
  async () => {
    // CSS 8.3.1: largest positive plus most negative — 40 + (-10) = 30. The
    // easy wrong answers are 40 (max of the pair) and 30-with-clamping bugs.
    const { node } = await render(
      '<style>p{margin:0}.a{margin-bottom:40px}.b{margin-top:-10px}</style>' +
        '<p class="a">one</p><p class="b">two</p>',
    );
    const tree = (
      view(node) as unknown as {
        _tree: { root: { children: { y: number; height: number }[] } };
      }
    )._tree;
    const [a, b] = tree.root.children;
    assert.ok(Math.abs(b.y - (a.y + a.height) - 30) < 1);
  },
);

metric(
  "a paragraph's bottom margin escapes a plain div around it",
  async () => {
    // Collapse-through: the div has no bottom border, padding or height, so
    // the margin belongs between the div and what follows — not dropped.
    const { node } = await render(
      '<style>p{margin:0 0 20px}div{margin:0}</style>' +
        '<div><p>in a div</p></div><p>after</p>',
    );
    const tree = (
      view(node) as unknown as {
        _tree: { root: { children: { y: number; height: number }[] } };
      }
    )._tree;
    const [d, after] = tree.root.children;
    assert.ok(Math.abs(after.y - (d.y + d.height) - 20) < 1);
  },
);

metric(
  "a paragraph's top margin escapes a plain div around it, and a padded one keeps it",
  async () => {
    // CSS 2.1 8.3.1: nothing parts a plain div's top edge from its first
    // child's, so the paragraph's margin and the one before it are one
    // margin. Applied inside the div as well, <div><p> stood a paragraph's
    // margin lower than <p> — which is most of the CSS 2.1 selector tests.
    const { node } = await render(
      '<style>p{margin:20px 0}div{margin:0}.pad{padding-top:1px}</style>' +
        '<p>before</p><div><p>in a div</p></div>' +
        '<div class="pad"><p>padded</p></div>',
    );
    type B = { y: number; height: number; children: B[] };
    const tree = (view(node) as unknown as { _tree: { root: B } })._tree;
    const [before, plain, padded] = tree.root.children;
    const inPlain = plain.children[0];
    const inPadded = padded.children[0];
    const gap = inPlain.y - (before.y + before.height);
    assert.ok(Math.abs(gap - 20) < 1, `one margin between them, got ${gap}`);
    assert.ok(
      Math.abs(plain.y - inPlain.y) < 1,
      'the div starts where its paragraph does',
    );
    // the padding parts the padded div from its paragraph: the margin is
    // applied inside it, after the padding
    assert.ok(
      Math.abs(inPadded.y - (padded.y + 1 + 20)) < 1,
      `the padded div keeps its paragraph's margin inside, got ${inPadded.y - padded.y}`,
    );
  },
);

test('a percentage height resolves in a box whose height is set', async () => {
  const { node } = await render(
    '<div style="height:200px;padding:5px"><div id="half" style="height:50%">' +
      '</div>x <span><span id="quarter" style="display:inline-block;' +
      'width:10px;height:25%"></span></span></div>' +
      '<div><div id="auto" style="height:50%"></div></div>',
  );
  const el = view(node);
  assert.strictEqual(boxOf(el, 'half').height, 100, 'half of the content box');
  assert.strictEqual(
    boxOf(el, 'quarter').height,
    50,
    'through the anonymous block and the span around it',
  );
  assert.strictEqual(
    boxOf(el, 'auto').height,
    0,
    'and auto under one that grew',
  );
});

test("an empty block's margins collapse through it", async () => {
  // CSS 2.1 8.3.1: nothing parts an empty block's top and bottom margins,
  // so they and the margins on either side of it are one — the largest
  const { node } = await render(
    '<div><p id="a" style="margin:0 0 20px;height:10px"></p>' +
      '<div style="margin:30px 0"></div>' +
      '<p id="b" style="margin:10px 0 0;height:10px"></p></div>' +
      // a min-height that sets the height keeps the margin inside the box
      '<div id="p" style="min-height:200px"><div style="height:30px;' +
      'margin-bottom:100px"></div><div id="m"></div></div>' +
      '<div id="f" style="height:10px"></div>',
  );
  const el = view(node);
  const [a, b, p, m, f] = ['a', 'b', 'p', 'm', 'f'].map((id) => boxOf(el, id));
  assert.strictEqual(b.y - (a.y + a.height), 30);
  assert.strictEqual(m.y, p.y + 130, 'the margin goes before the empty block');
  assert.strictEqual(f.y, p.y + 200, 'and stays inside its parent');
});

test("a last child's margin stays in a box whose max-height its content overflows", async () => {
  // as Chrome has it: the box ends at its maximum, and the margin goes with
  // the content that runs past it, where a maximum that does not cut the
  // content lets it collapse through (WPT's line-clamp-auto-063 reference)
  const { node } = await render(
    '<style>body{margin:0}p{margin:0 0 30px;height:40px}</style>' +
      '<div id="a" style="max-height:20px"><p></p></div><div id="n"></div>' +
      '<div id="b" style="max-height:100px"><p></p></div><div id="o"></div>',
  );
  const el = view(node);
  const box = (id: string) => boxOf(el, id);
  assert.strictEqual(box('a').height, 20);
  assert.strictEqual(box('n').y, 20, 'the margin stays in the box');
  assert.strictEqual(box('b').height, 40);
  assert.strictEqual(box('o').y, box('b').y + 70, 'and collapses through');
});

test("a last child's margin collapses through a percentage height of an auto height, and not a definite one", async () => {
  // a percentage of a height that depends on content computes to `auto`
  // (CSS 2.1 10.5), and a last child's bottom margin collapses through a
  // parent of `auto` height (8.3.1): a `height: 100%` page wrapper in an
  // `auto` body kept its last child's margin inside it, a design 100px
  // taller than a browser sets it
  const { node } = await render(
    '<style>body{margin:0}p{margin:0 0 30px;height:10px}' +
      '.w{height:100%}</style>' +
      '<div class="w" id="w"><p></p><p></p></div><div id="n">next</div>' +
      '<div style="height:200px"><div class="w" id="d"><p></p></div></div>',
  );
  const el = view(node);
  const box = (id: string) => boxOf(el, id);
  assert.strictEqual(box('w').height, 50, 'the margin collapses through');
  assert.strictEqual(box('n').y, 80, 'and is after the wrapper');
  assert.strictEqual(box('d').height, 200, 'a definite 100% is the height');
});

test("a margin collapses through an empty block into its parent's", async () => {
  // An empty block's two margins adjoin each other, so the margin after it
  // adjoins its parent's top margin through it (CSS 2.1 8.3.1): a `<div>`
  // holding only an absolute image left the rest of a document a body's
  // margin lower than a browser does. An empty `<span>` makes no line
  // (9.4.2), so a block holding one is as empty.
  const { node } = await render(
    '<body><div id="e"><img style="position:absolute;width:10px;height:10px">' +
      '</div>' +
      '<p id="p" style="margin:24px 0 0;height:10px"></p>' +
      '<div id="top" style="height:10px"></div>' +
      '<div id="g"><div><div style="margin-bottom:30px"></div></div>' +
      '<p id="h" style="margin:24px 0 0;height:10px"></p></div>' +
      '<div id="s" style="margin-top:10px"><div><span></span></div>' +
      '<p id="t" style="margin:24px 0 0;height:10px"></p></div></body>',
  );
  const el = view(node);
  const [e, p, top, g, h, s, t] = ['e', 'p', 'top', 'g', 'h', 's', 't'].map(
    (id) => boxOf(el, id),
  );
  assert.strictEqual(p.y, 24, "the body's 8px and the 24px are one margin");
  assert.strictEqual(e.y, 24, "the empty block stands at its parent's top");
  assert.strictEqual(g.y, top.y + 10 + 30, 'the largest of them, nested');
  assert.strictEqual(h.y, g.y);
  assert.strictEqual(s.y, g.y + 10 + 24, 'through a phantom line');
  assert.strictEqual(t.y, s.y);
});

test('a document a hair past a whole pixel measures that pixel', async () => {
  // A sum of Yoga's single-precision positions carries noise — a page
  // exactly 100vh tall came to 737.0000076 under a 737 pixel viewport — and
  // rounding that up scrolled the page by a pixel under a scrollbar.
  const { node } = await render(
    '<body style="margin:0"><div style="height:100.004px"></div></body>',
  );
  const el = view(node);
  const measure = () =>
    el.measureContent({
      width: 400,
      height: Infinity,
      widthMode: 'at-most',
      heightMode: 'unconstrained',
    }).height;
  assert.strictEqual(measure(), 100);
  const { node: over } = await render(
    '<body style="margin:0"><div style="height:100.3px"></div></body>',
  );
  assert.strictEqual(
    view(over).measureContent({
      width: 400,
      height: Infinity,
      widthMode: 'at-most',
      heightMode: 'unconstrained',
    }).height,
    101,
    'a fraction that is ink is a pixel of it',
  );
});

test("a height a minimum sets spends its last child's margin", async () => {
  // the margin neither escapes the box nor makes it taller, as browsers
  // have it: the next block starts where the box's height ends
  const nextAfter = async (parent: string, child: string) => {
    const { node } = await render(
      '<style>body{margin:0}</style>' +
        `<div id="p" style="${parent}"><div style="${child}"></div></div>` +
        '<div id="n" style="height:10px"></div>',
    );
    const el = view(node);
    const out = [boxOf(el, 'p').height, boxOf(el, 'n').y];
    cleanup();
    return out;
  };
  assert.deepStrictEqual(
    await nextAfter('min-height:50px', 'height:49px;margin-bottom:10px'),
    [50, 50],
  );
  // one that leaves the height as it was leaves the margin to collapse
  // through the box's bottom, as it does through any
  assert.deepStrictEqual(
    await nextAfter('min-height:20px', 'height:49px;margin-bottom:10px'),
    [49, 59],
  );
  // and a maximum that cuts the content short parts it too, as Chrome and
  // Firefox have it (WPT's max-height-separates-margin, which they pass and
  // CSS 2.1's margin-collapse-038 the other way, which they fail)
  assert.deepStrictEqual(
    await nextAfter('max-height:50px', 'height:51px;margin-bottom:10px'),
    [50, 50],
  );
});

test('display: flow-root makes a formatting context of its own', async () => {
  // the clearfix CSS Display 3 gives a name to, and Tailwind's `flow-root`:
  // it holds its floats, and its children's margins stay inside it
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div id="r" style="display:flow-root">' +
      '<div style="float:left;width:10px;height:40px"></div>' +
      '<div style="margin-top:15px;height:5px"></div></div>' +
      '<div id="n" style="height:10px"></div>',
  );
  const el = view(node);
  const [r, n] = [boxOf(el, 'r'), boxOf(el, 'n')];
  assert.deepStrictEqual([r.y, r.height], [0, 40], 'it holds the float');
  assert.strictEqual(n.y, 40);
  // and a later `display` takes it back
  const { node: again } = await render(
    '<style>body{margin:0}#r{display:flow-root}#r{display:block}</style>' +
      '<div id="r"><div style="float:left;width:10px;height:40px"></div>' +
      '</div>',
  );
  assert.strictEqual(boxOf(view(again), 'r').height, 0);
});

metric(
  'a shrink-to-fit box has the room its margins and offsets leave',
  async () => {
    // it had the containing block's whole width: a float with side margins
    // stood out of it by them, and a box at `left: 50%` ran past its end
    const text = 'Words enough to wrap in any of these boxes. '.repeat(3);
    const { node } = await render(
      '<style>body{margin:0}.p{position:relative;width:320px}</style>' +
        `<div class="p"><div id="float" style="float:left;margin:0 20px">${text}</div></div>` +
        `<div class="p"><div id="ib" style="display:inline-block;margin:0 10px">${text}</div></div>` +
        `<div class="p"><div id="left" style="position:absolute;left:50%">${text}</div></div>` +
        `<div class="p"><div id="right" style="position:absolute;right:100px;margin-left:10px">${text}</div></div>` +
        '<div class="p" style="height:300px"><div style="margin-left:120px">' +
        `<div id="static" style="position:absolute">${text}</div></div></div>`,
    );
    const el = view(node);
    const width = (id: string) => boxOf(el, id).width;
    assert.strictEqual(width('float'), 280);
    assert.strictEqual(width('ib'), 300);
    assert.strictEqual(width('left'), 160);
    assert.strictEqual(width('right'), 210);
    assert.strictEqual(width('static'), 200, 'from where the flow put it');
  },
);

metric(
  'a shrink-to-fit box of short words is laid out at no pixel width',
  async () => {
    // its floor is measured only where a word may be wider than the room: a
    // layout a pixel wide costs ntk fifteen to thirty ordinary ones, and as
    // first shipped every float, inline-block and absolute box whose text
    // wrapped paid it
    const words = 'Some words that run on long enough to wrap. '.repeat(4);
    const { node } = await render(
      '<div style="width:200px"><div style="float:left;margin:0 10px">' +
        `${words}</div><span style="display:inline-block">${words}</span>` +
        `<div style="position:absolute;left:50%">${words}</div></div>`,
    );
    const el = view(node) as unknown as {
      app: { fonts: FontsLike };
      _source: { document: unknown };
      _cascade: unknown;
    };
    const engine = el.app.fonts;
    const widths: number[] = [];
    const spy: FontsLike = {
      layout: (content, style, options) => {
        if (options?.maxWidth !== undefined) widths.push(options.maxWidth);
        return engine.layout(content, style, options);
      },
      match: (family, style) => engine.match(family, style),
    };
    const { buildBoxes } = await import('../../src/html/layout/boxes.js');
    const { layoutDocument } = await import('../../src/html/layout/block.js');
    const tree = buildBoxes(el._source.document as never, {
      cascade: el._cascade as never,
      scale: 1,
      imageSize: () => null,
      urlSize: () => null,
      controlSize: () => ({ width: 0, height: 0 }) as never,
    });
    layoutDocument(tree, spy, 400, 600);
    assert.ok(widths.length > 0);
    assert.ok(!widths.some((w) => w <= 1), `widths: ${widths.join(', ')}`);
  },
);

metric(
  'a shrink-to-fit box is never narrower than its longest word',
  async () => {
    // CSS 2.1 10.3.5: min(max(min-content, room), max-content) — a word
    // wider than the room widens the box to it rather than overflowing it
    const { node } = await render(
      '<style>body{margin:0}.p{width:150px}</style>' +
        '<div class="p"><div id="f" style="float:left;margin:0 20px">' +
        'Incomprehensibilities here</div></div>' +
        '<div style="width:1000px"><div id="ref" style="float:left">' +
        'Incomprehensibilities</div></div>',
    );
    const el = view(node);
    const word = boxOf(el, 'ref').width;
    assert.ok(word > 110, `${word}`);
    assert.strictEqual(boxOf(el, 'f').width, word);
  },
);

test('a percentage width is auto where its containing block is as wide as its content', async () => {
  // A float, an inline-block, a flex item or a cell is as wide as what it
  // holds at its widest, and a `width: 100%` in it is a share of that: a
  // cyclic percentage, which is measured as though it were `auto` and
  // resolved once the width is there (CSS Sizing 3, 5.2.1). It was taken
  // of nothing, the box was no width at all, and its content wrapped at
  // every break in it — so what held it was as wide as its widest word.
  const i = '<span class="i"></span>';
  const three = i + i + i;
  const { node } = await render(
    '<style>body{margin:0} .f{float:left;clear:both}' +
      '.i{display:inline-block;width:40px;height:10px}</style>' +
      `<div class="f" id="a"><div id="a1" style="width:100%">${three}</div></div>` +
      // half of what its content comes to, which then wraps in it
      `<div class="f" id="b"><div id="b1" style="width:50%">${i}${i}</div></div>` +
      // its padding on top of it, as `auto` has it
      `<div class="f" id="c"><div id="c1" style="width:100%;padding:0 5px">${three}</div></div>` +
      // an inline-block, a float, a table and a flex box of one
      `<div class="f" id="d"><span id="d1" style="display:inline-block;width:100%">${three}</span></div>` +
      `<div class="f" id="e"><div id="e1" style="float:left;width:100%">${three}</div></div>` +
      '<div class="f" id="g"><table id="g1" style="width:100%;border-spacing:0">' +
      `<tr><td style="padding:0">${three}</td></tr></table></div>` +
      '<div class="f" id="h"><div id="h1" style="display:flex;width:100%">' +
      `<div>${three}</div></div></div>` +
      // and in an inline-block and a flex item as in a float
      `<span id="j" style="display:inline-block"><div id="j1" style="width:100%">${three}</div></span>` +
      '<div style="display:flex"><div id="k">' +
      `<div id="k1" style="width:100%">${three}</div></div></div>`,
  );
  const el = view(node);
  const width = (id: string) => boxOf(el, id).width;
  for (const id of ['a', 'd', 'e', 'g', 'h', 'j', 'k']) {
    assert.deepStrictEqual(
      [width(id), width(`${id}1`)],
      [120, 120],
      `#${id} is as wide as its content, and what is in it fills it`,
    );
  }
  assert.deepStrictEqual([width('b'), width('b1')], [80, 40], 'half of it');
  assert.deepStrictEqual([width('c'), width('c1')], [130, 140], 'padded');
});

metric(
  'a label that clips with an ellipsis is measured whole where a percentage width holds it',
  async () => {
    // GitHub's branch button: its label is in a `width: 100%` flex box, as
    // an item that clips with `text-overflow: ellipsis`. Measured at no
    // width, the item was cut to its ellipsis, the button was as wide as
    // that, and the branch's name was not drawn.
    const label =
      '<div style="width:100%;display:flex"><div id="label" style="' +
      'min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis' +
      '">master</div></div>';
    const { node } = await render(
      '<style>body{margin:0} .f{float:left;clear:both}</style>' +
        `<div class="f" id="button">${label}</div>` +
        '<div class="f" id="ref">master</div>',
    );
    const el = view(node);
    const name = boxOf(el, 'ref').width;
    assert.ok(name > 20, `${name}`);
    assert.strictEqual(boxOf(el, 'button').width, name);
    assert.strictEqual(boxOf(el, 'label').width, name);
    assert.ok(el.textContent().includes('master'));
  },
);

test("an element of display: contents has no box, and its children are its parent's", async () => {
  // dropped, so the element stayed a block: a wrapper Tailwind's
  // `contents` takes out of a flex row was one item, its children stacked
  // in it
  const { node } = await render(
    '<style>body{margin:0}.i{width:40px;height:20px}' +
      '.w::before{content:"";display:block;width:10px;height:20px}</style>' +
      '<div id="row" style="display:flex;gap:5px">' +
      '<div id="w" class="w" style="display:contents;color:#ff0000">' +
      '<div id="a" class="i"></div><div id="b" class="i"></div></div>' +
      '<div id="c" class="i"></div></div>' +
      '<div style="display:contents;color:#00ff00"><p id="p">text</p></div>' +
      '<img id="img" style="display:contents" width="30" height="30">' +
      '<p id="ref" style="color:#00ff00">text</p>',
  );
  const el = view(node);
  const row = boxOf(el, 'row') as unknown as { children: LaidBox[] };
  // the `::before`, a, b and c are the row's four items
  assert.strictEqual(row.children.filter((c) => c.width > 0).length, 4);
  const x = (id: string) => boxOf(el, id).x;
  assert.deepStrictEqual([x('a'), x('b'), x('c')], [15, 60, 105]);
  const color = (id: string) =>
    (boxOf(el, id) as unknown as { style: { color: string } }).style.color;
  assert.strictEqual(color('p'), color('ref'), 'what is in it inherits');
  const tree = (el as unknown as { _tree: { root: LaidBox } })._tree.root;
  const find = (box: LaidBox, id: string): boolean =>
    box.el?.attribs.id === id || box.children.some((c) => find(c, id));
  assert.ok(!find(tree, 'w'), 'no box for the element');
  assert.ok(!find(tree, 'img'), 'a replaced element is not rendered');
});

test('display: contents is display: none on an element it has no meaning for, fallback and all', async () => {
  // CSS Display 3, Appendix B: on a replaced element, a form control, a
  // `<br>` and a `<wbr>`, `contents` computes to `none`. An `<object>` with
  // nothing to show is no replaced box here, so it handed its fallback to
  // its parent, and `<object>FAIL</object>` drew FAIL
  // (display-contents-unusual-html-elements-none.html)
  const unusual =
    '<meter id="meter"></meter><progress id="progress"></progress>' +
    '<canvas id="canvas">FAIL</canvas><embed id="embed">' +
    '<object id="object">FAIL</object><audio id="audio" controls>FAIL</audio>' +
    '<iframe id="iframe"></iframe><img id="img"><video id="video">FAIL</video>' +
    '<input id="input"><textarea id="textarea"></textarea>' +
    '<select id="select"><option>FAIL</option></select>';
  const { node } = await render(
    '<style>body{margin:0}#u *{display:contents;border:10px solid red;' +
      'width:200px;height:200px}</style>' +
      `<div id="u">${unusual}</div>` +
      '<p id="p">P<br id="br" style="display:contents">A' +
      '<wbr id="wbr" style="display:contents">SS</p>' +
      // and on anything else it is `contents`, a button among them
      '<button id="button" style="display:contents">shown</button>',
  );
  const el = view(node);
  assert.strictEqual(drawnText(el).replace(/\s+/g, ''), 'PASSshown');
  assert.strictEqual(boxOf(el, 'u').height, 0);
  const display = (id: string) =>
    el.computedStyle(findById(el.document, id)!)?.display;
  for (const id of [
    'meter',
    'progress',
    'canvas',
    'embed',
    'object',
    'audio',
    'iframe',
    'img',
    'video',
    'input',
    'textarea',
    'select',
    'br',
    'wbr',
  ]) {
    assert.strictEqual(display(id), 'none', id);
  }
  assert.strictEqual(display('button'), 'contents');
});

test('an intrinsic size is read beside an auto length', async () => {
  const { node } = await render(
    '<style>.full{width:100%;height:60px}.fit{width:fit-content;' +
      'height:fit-content}</style>' +
      '<div id="a" style="width:fit-content"></div>' +
      '<div id="b" style="width:-moz-max-content"></div>' +
      '<div id="c" style="width:min-content;width:40px"></div>' +
      '<div id="d" class="full fit"></div>' +
      '<div id="e" style="min-width:max-content;max-width:fit-content"></div>' +
      '<div id="f" style="max-width:min-content;max-width:none"></div>',
  );
  const el = view(node);
  type Sized = {
    width: unknown;
    height: unknown;
    minWidth: unknown;
    maxWidth: unknown;
    widthKeyword: string | null;
    minWidthKeyword: string | null;
    maxWidthKeyword: string | null;
  };
  const style = (id: string) =>
    (boxOf(el, id) as unknown as { style: Sized }).style;
  assert.deepStrictEqual(
    [style('a').width, style('a').widthKeyword],
    ['auto', 'fit-content'],
  );
  assert.strictEqual(style('b').widthKeyword, 'max-content', 'prefixed');
  assert.deepStrictEqual(
    [style('c').width, style('c').widthKeyword],
    [40, null],
    'a length after it is the width',
  );
  assert.deepStrictEqual(
    [style('d').width, style('d').widthKeyword, style('d').height],
    ['auto', 'fit-content', 'auto'],
    'and it is the width after a length, as a height is auto',
  );
  assert.deepStrictEqual(
    [
      style('e').minWidthKeyword,
      style('e').maxWidth,
      style('e').maxWidthKeyword,
    ],
    ['max-content', 'none', 'fit-content'],
  );
  assert.strictEqual(style('f').maxWidthKeyword, null);
});

test('a size or a gap a math function takes below nought is nought, where a negative length is dropped', async () => {
  // CSS Values 4, 10.12: `calc(10px - 0.5em)` at 40px is -10px, clamped
  // to the range the property takes; a negative length is a parse error,
  // and the declaration before it stands (CSS 2.1 10.4)
  const { node } = await render(
    '<div id="a" style="font-size:40px;width:calc(10px - 0.5em);' +
      'max-width:calc(10px - 0.5em);min-height:calc(10px - 0.5em);' +
      'display:flex;gap:calc(10px - 0.5em) calc(0.5em + 10px)"></div>' +
      '<div id="b" style="max-width:30px;max-width:-5px;width:20px;' +
      'width:-1px;display:flex;row-gap:7px;row-gap:-1px"></div>',
  );
  const el = view(node);
  type Sized = {
    width: unknown;
    maxWidth: unknown;
    minHeight: unknown;
    rowGap: unknown;
    columnGap: unknown;
  };
  const style = (id: string) =>
    (boxOf(el, id) as unknown as { style: Sized }).style;
  const { width, maxWidth, minHeight, rowGap, columnGap } = style('a');
  assert.deepStrictEqual(
    [width, maxWidth, minHeight, rowGap, columnGap],
    [0, 0, 0, 0, 30],
  );
  assert.deepStrictEqual(
    [style('b').maxWidth, style('b').width, style('b').rowGap],
    [30, 20, 7],
    'a negative length is no value',
  );
});

test("size sets a box's width and its height, the height the width again where it is not given", async () => {
  // CSS Sizing 4, 3.1, in a sheet as in an attribute; a page size is none
  const { node } = await render(
    '<style>#b{size:30px}#c{width:7px;size:a4}</style>' +
      '<div id="a" style="size:40px 20px"></div><div id="b"></div>' +
      '<div id="c"></div>',
  );
  const el = view(node);
  const size = (id: string) => [boxOf(el, id).width, boxOf(el, id).height];
  assert.deepStrictEqual(size('a'), [40, 20]);
  assert.deepStrictEqual(size('b'), [30, 30]);
  assert.deepStrictEqual(size('c'), [7, 0]);
});

metric(
  'a block is as wide as its content where its width is an intrinsic size',
  async () => {
    // `w-fit` and `w-max` were dropped, and the block filled its row
    const { node } = await render(
      '<style>body{margin:0}div{padding:0 5px}.p{width:200px;padding:0}' +
        '.f{float:left;clear:left}</style>' +
        '<div class="p"><div id="fit" style="width:fit-content">A few words</div>' +
        '<div id="centred" style="width:fit-content;margin:0 auto">A few words</div>' +
        '<div id="max" style="width:max-content">Words that run well past the parent</div>' +
        '<div id="min" style="width:min-content">Words longestword</div>' +
        '<div id="long" style="width:fit-content">Words that run well past the parent</div>' +
        '</div><div class="p">' +
        '<div class="f" id="ref-fit">A few words</div>' +
        '<div class="f" id="ref-min">longestword</div></div>' +
        '<div style="width:1000px"><div class="f" id="ref-max">' +
        'Words that run well past the parent</div></div>',
    );
    const el = view(node);
    const width = (id: string) => boxOf(el, id).width;
    assert.ok(width('fit') < 150, `${width('fit')}`);
    assert.strictEqual(width('fit'), width('ref-fit'), 'shrunk to fit');
    assert.strictEqual(
      boxOf(el, 'centred').x,
      (200 - width('centred')) / 2,
      'and centred by its auto margins',
    );
    assert.ok(width('max') > 200, `${width('max')}`);
    assert.strictEqual(width('max'), width('ref-max'), 'its longest line');
    assert.strictEqual(width('min'), width('ref-min'), 'its longest word');
    assert.strictEqual(width('long'), 200, 'no wider than its room');
  },
);

metric(
  "an intrinsic size takes a percentage padding of the box's containing block",
  async () => {
    // The sizes are measured with the box's edges resolved against nothing,
    // which is how they are kept whatever the room; a percentage padding was
    // left at nothing, inside the content, where it is of the containing
    // block's width as any box's is
    const { node } = await render(
      '<style>body{margin:0} i{display:inline-block;width:60px;' +
        'height:10px}</style><div style="width:400px">' +
        '<div id="a" style="width:max-content"><i></i></div>' +
        '<div id="b" style="width:max-content;padding-left:10%"><i></i></div>' +
        '<div id="c" style="width:fit-content;padding:0 5% 0 10%">' +
        '<i></i></div>' +
        '<div id="d" style="width:min-content;border-right:5px solid;' +
        'padding-right:25%"><i></i> <i></i></div></div>',
    );
    const el = view(node);
    const width = (id: string) => boxOf(el, id).width;
    assert.strictEqual(width('a'), 60);
    assert.strictEqual(width('b'), 100, 'its content and 40px of padding');
    assert.strictEqual(width('c'), 120, 'and 60px either side');
    assert.strictEqual(width('d'), 165, 'its widest word, and its edges');
  },
);

metric(
  'fit-content() fits the content in the room its argument makes',
  async () => {
    // CSS Sizing 3, 3.1: min(max-content, max(min-content, the argument)),
    // for a width, a least width and a greatest width alike — and the
    // content's own sizes, whatever width the box has beside them: probed
    // at no width, a box with a width answered the probe's
    const { node } = await render(
      '<style>body{margin:0} i{display:inline-block;width:60px;' +
        'height:10px}</style><div style="width:400px">' +
        '<div id="a" style="width:fit-content(100px)"><i></i> <i></i></div>' +
        '<div id="b" style="width:fit-content(10%)"><i></i> <i></i></div>' +
        '<div id="c" style="width:fit-content(500px)"><i></i> <i></i></div>' +
        '<div id="d" style="width:200px;max-width:fit-content(100px)">' +
        '<i></i> <i></i></div>' +
        '<div id="e" style="width:50px;min-width:fit-content(100px)">' +
        '<i></i> <i></i></div>' +
        '<div id="f" style="width:10px;min-width:min-content">' +
        '<i></i> <i></i></div></div>',
    );
    const el = view(node);
    const width = (id: string) => boxOf(el, id).width;
    assert.strictEqual(width('a'), 100, 'the argument, between the two');
    assert.strictEqual(width('b'), 60, 'no narrower than its widest word');
    const widest = width('c');
    assert.ok(widest > 120 && widest < 130, `its content's widest: ${widest}`);
    assert.strictEqual(width('d'), 100);
    assert.strictEqual(width('e'), 100);
    assert.strictEqual(width('f'), 60, "its content's, not its width's");
  },
);

test('stretch fills what the margins leave of the containing block', async () => {
  // `stretch`, `-webkit-fill-available` and `-moz-available` were dropped
  // (CSS Sizing 3, 4.2): a float, an inline block or an absolute box was
  // as wide as its content
  const { el } = await renderWithBytes(
    '<style>body{margin:0}</style>' +
      '<div style="width:200px">' +
      '<div id="a" style="float:left;width:stretch;margin:0 10px;height:5px">' +
      '</div></div>' +
      '<div style="width:200px"><span id="b" style="display:inline-block;' +
      'width:-webkit-fill-available;height:5px"></span></div>' +
      '<div style="position:relative;width:200px;height:200px">' +
      '<div id="c" style="position:absolute;left:30px;width:stretch;' +
      'height:stretch;bottom:50px"></div>' +
      // with neither offset, from where the flow put it (CSS Position 3)
      '<div style="padding:40px 0 0 60px"><canvas id="d" width="2" ' +
      'height="1" style="position:absolute;width:stretch;height:stretch">' +
      '</canvas></div></div>' +
      // down a parent, less the margins but those that meet no border or
      // padding of the parent's, which would collapse through it
      '<div id="ep" style="height:100px;border-top:1px solid">' +
      '<div id="e" style="height:stretch;margin:10px 0"></div></div>' +
      '<div id="fp" style="height:100px"><div id="f" style="min-height:stretch;' +
      'margin-bottom:50px"></div></div>' +
      '<div style="height:100px"><div id="j" style="height:stretch;' +
      'margin-top:20px"></div></div>' +
      '<div style="height:100px"><div id="g" style="height:500px;' +
      'max-height:stretch"></div></div>' +
      // a replaced box beside a float fills what the float leaves
      '<div style="width:200px"><div style="float:left;width:120px;' +
      'height:10px"></div><canvas id="h" width="1" height="1" ' +
      'style="display:block;width:stretch"></canvas></div>' +
      '<div style="width:200px"><div id="i" style="width:10px;' +
      'min-width:stretch;height:5px"></div></div>',
    {},
  );
  const size = (id: string) => [boxOf(el, id).width, boxOf(el, id).height];
  assert.strictEqual(boxOf(el, 'a').width, 180);
  assert.strictEqual(boxOf(el, 'b').width, 200);
  assert.deepStrictEqual(size('c'), [170, 150]);
  assert.deepStrictEqual(size('d'), [140, 160]);
  assert.strictEqual(
    boxOf(el, 'e').height,
    90,
    'its top margin, not its bottom',
  );
  assert.strictEqual(boxOf(el, 'f').height, 100);
  // and its margin is not taken for one an empty block's would collapse
  // through
  assert.strictEqual(boxOf(el, 'fp').y, boxOf(el, 'ep').y + 101);
  assert.strictEqual(boxOf(el, 'j').height, 100);
  assert.strictEqual(boxOf(el, 'g').height, 100);
  assert.deepStrictEqual(size('h'), [80, 80]);
  assert.strictEqual(boxOf(el, 'i').width, 200);
});

test('a border-box limit under the padding and borders leaves the box as big as them', async () => {
  // A `border-box` length less than the padding and borders leaves the
  // content box none wide, and not less (CSS Sizing 3, 3.3): a maximum
  // under them made a block, a float or an absolute box narrower than its
  // own padding, and a block shorter
  const { node } = await render(
    '<style>body{margin:0}.p{max-width:20.668px;padding-right:19px;' +
      'border-left:4px solid;box-sizing:border-box;height:6px}</style>' +
      '<div style="width:300px;position:relative">' +
      '<div id="a" class="p"></div>' +
      '<div id="b" style="height:30px;max-height:5px;padding-top:20px;' +
      'box-sizing:border-box;width:10px"></div>' +
      '<div id="c" class="p" style="float:left">' +
      '<div style="width:119px;height:6px"></div></div>' +
      '<div id="d" class="p" style="position:absolute">' +
      '<div style="width:119px;height:6px"></div></div></div>',
  );
  const el = view(node);
  assert.strictEqual(boxOf(el, 'a').width, 23, 'a block, its padding wide');
  assert.strictEqual(boxOf(el, 'b').height, 20, 'and its padding tall');
  assert.strictEqual(boxOf(el, 'c').width, 23, 'a float');
  assert.strictEqual(boxOf(el, 'd').width, 23, 'an absolute box');
});

test('a margin collapses through a line whose inline boxes have edges only above and below', async () => {
  // A padding, a border or a margin above or below an inline box takes no
  // room on its line, so the line is a phantom and a margin goes through
  // it, as in all three engines (WPT's css-inline phantom-line-boxes); one
  // at its start or end makes a line that stops the margin.
  const { node } = await render(
    '<style>body{margin:0}.w{float:left;width:50px}.w>div{line-height:0}' +
      '.w>div::after{content:"";display:flow-root;margin-top:200px}</style>' +
      '<div class="w"><div id="a"><span style="padding-top:1px;border-bottom:1px solid"></span></div></div>' +
      '<div class="w"><div id="b"><span style="padding-left:1px"></span></div></div>',
  );
  const el = view(node);
  assert.strictEqual(boxOf(el, 'a').y, 200);
  assert.strictEqual(boxOf(el, 'a').height, 0);
  assert.strictEqual(boxOf(el, 'b').y, 0);
});

test("a block's justify-self, or its parent's justify-items, shrinks it to fit and sets it across its containing block", async () => {
  // CSS Box Alignment 3, 6.1: a block-level box in a block container is
  // aligned across it by its `justify-self`, sized to fit where its width
  // is `auto`; `normal` and `stretch` fill the line, and an `auto` margin
  // takes it over. Every block filled its line, whatever it said
  const item = (id: string, style: string) =>
    `<div id="${id}" style="${style}"></div>`;
  const { node } = await render(
    '<style>body{margin:0} .c{width:100px} .c>div::before{content:"";' +
      'display:block;width:20px;height:10px}</style>' +
      '<div class="c">' +
      item('start', 'justify-self:start') +
      item('center', 'justify-self:center') +
      item('end', 'justify-self:end') +
      item('margin', 'justify-self:end;margin-left:auto;margin-right:auto') +
      item('normal', '') +
      '</div>' +
      `<div class="c" style="justify-items:center">${item('items', '')}</div>`,
  );
  const el = view(node);
  const at = (id: string) => [boxOf(el, id).x, boxOf(el, id).width];
  assert.deepStrictEqual(at('start'), [0, 20], 'start');
  assert.deepStrictEqual(at('center'), [40, 20], 'center');
  assert.deepStrictEqual(at('end'), [80, 20], 'end');
  assert.deepStrictEqual(at('margin'), [40, 20], 'auto margins first');
  assert.deepStrictEqual(at('normal'), [0, 100], 'normal fills the line');
  assert.deepStrictEqual(at('items'), [40, 20], "the parent's justify-items");
});

test('justify-self goes down the page in a vertical flow, past the start where unsafe, and about a static position with align-self', async () => {
  // Chromium's places, WPT's css-align/blocks and css-align/abspos: a block
  // in a vertical flow filled its line, one too wide stayed at the start, and
  // an absolute box with no insets stood where the flow had it
  const { node } = await render(
    '<!doctype html><style>body{margin:0} .c{width:40px;height:40px;position:relative}' +
      '.i{inline-size:20px;block-size:20px} .a{position:absolute;width:20px;height:20px}' +
      '.w{width:60px;height:20px}</style>' +
      '<div class="c" style="writing-mode:vertical-rl"><div class="i" id="down" style="justify-self:end"></div></div>' +
      '<div class="c"><div class="w" id="unsafe" style="justify-self:unsafe end"></div>' +
      '<div class="w" id="safe" style="justify-self:end"></div></div>' +
      '<div class="c"><div style="height:30px"></div><div class="a" id="abs" style="justify-self:center;align-self:end"></div></div>' +
      '<div class="c"><div style="height:30px"></div><div class="a" id="held" style="justify-self:end;align-self:safe end"></div></div>' +
      '<div class="c" style="justify-items:center;font:10px/24px monospace">x<br><div class="a" id="items"></div></div>' +
      '<div class="c" style="font:10px/24px monospace"><span class="a" id="line" style="align-self:end"></span>x</div>',
  );
  const el = view(node);
  const at = (id: string, top: number) => {
    const r = el.elementRect(findById(el.document, id)!)!;
    return [r.x, r.y - top];
  };
  assert.deepStrictEqual(at('down', 0), [20, 20], 'down a vertical flow');
  assert.deepStrictEqual(at('unsafe', 40), [-20, 0], 'unsafe');
  assert.deepStrictEqual(at('safe', 40), [0, 20], 'neither');
  assert.deepStrictEqual(at('abs', 80), [10, 10], 'about its static position');
  // and a safe one too, which the box it is positioned in has room for above
  // that position (csswg-drafts#11934)
  assert.deepStrictEqual(at('held', 120), [20, 10], 'safe');
  // in a line the rectangle is a point across, and the line down
  assert.deepStrictEqual(at('items', 160), [-10, 24], 'justify-items');
  assert.deepStrictEqual(at('line', 200), [0, 4], 'the end of its line');
});

test('white space kept beside a block is a line of its own, and white space that collapses is none', async () => {
  // Chromium's, Firefox's and WebKit's heights, each case: under `pre`,
  // `pre-wrap` and a line break under `pre-line`, white space alone between
  // two blocks, or after the last, is a line (CSS Text 3, 4.1.1), where it
  // was dropped as white space that collapses; in a flex box it is no item
  // whatever its `white-space` (CSS Flexbox 1, 4)
  const cases: [string, string, number][] = [
    ['a" style="white-space:pre', '<p>a</p>   <p>b</p>', 60],
    ['b" style="white-space:pre-line', '<p>a</p>\n<p>b</p>', 60],
    ['c" style="white-space:pre-line', '<p>a</p>   <p>b</p>', 40],
    ['d" style="white-space:pre', '<p>a</p>\n', 40],
    ['e" style="white-space:pre', '<p>a</p>  ', 40],
    ['f" style="white-space:pre-wrap', '<p>a</p> <p>b</p>', 60],
    ['g" style="white-space:pre', '<p>a</p>', 20],
    ['h', '<p>a</p>   <p>b</p>', 40],
    [
      'i" style="white-space:pre;display:flex;flex-direction:column',
      '<p>a</p>   <p>b</p>',
      40,
    ],
  ];
  const { node } = await render(
    '<style>body{margin:0;font:20px/1 monospace} p{margin:0}</style>' +
      cases.map(([id, inner]) => `<div id="${id}">${inner}</div>`).join(''),
  );
  const el = view(node);
  for (const [id, , height] of cases) {
    const key = id.split('"')[0];
    assert.strictEqual(boxOf(el, key).height, height, `#${key}`);
  }
});

test("spaces a script appends after a table's cell as text nodes of their own are kept under white-space: pre", async () => {
  // css/CSS2/tables/table-anonymous-objects-214: the anonymous table around
  // the cell takes none of the spaces after it, and they are a line's start
  // under `pre`, so `X` after four of them lands at the left of a box whose
  // margin takes four characters back. Each a text node of its own, the
  // spaces were dropped as white space between two blocks, where the same
  // spaces in one node with the `X` were not
  const { node } = await render(
    '<style>body{margin:0} #test{white-space:pre;font:20px/1 monospace;' +
      'margin-left:-4ch} #cell{display:table-cell}</style>' +
      '<div id="test"><div id="cell"></div></div>',
  );
  const el = view(node);
  const test = findById(el.document, 'test')!;
  const added = ['   ', ' ', 'X'].map((text) => {
    const made = createText(text);
    appendChild(test, made);
    return made;
  });
  await act(() =>
    el.touchDocument([
      { type: 'childList', target: test, addedNodes: added, removedNodes: [] },
    ]),
  );
  await act();
  const box = boxOf(el, 'test');
  const after = box.children.at(-1) as LaidBox & {
    lines?: { x: number; width: number }[];
  };
  const line = after.lines?.[0];
  assert.ok(line, 'a line after the table');
  // the box starts four characters to the left, and its line holds five
  assert.ok(box.x < 0, 'the margin takes the box back');
  assert.strictEqual(
    Math.round(line.width * 4),
    Math.round(-box.x * 5),
    'the four spaces and the X on the line',
  );
});

test("justify-items reaches only the boxes of its element's children, not an anonymous block nor a block in an inline", async () => {
  // csswg-drafts#11461 and #11462: an anonymous block's `auto` is `normal`,
  // and so is a block's whose parent element is an inline, the block around
  // that inline being no parent of its. Both took the block's justify-items
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="width:200px;justify-items:right">' +
      '<span id="in-anon" style="display:inline-block;width:100px;height:10px"></span>' +
      '<div></div></div>' +
      '<div style="width:200px;justify-items:right"><span style="justify-items:center">' +
      '<div id="in-inline" style="min-width:50px;height:10px"></div></span></div>',
  );
  const el = view(node);
  assert.strictEqual(
    boxOf(el, 'in-anon').x,
    0,
    'the anonymous block fills the line',
  );
  const b = boxOf(el, 'in-inline');
  assert.deepStrictEqual(
    [b.x, b.width],
    [0, 200],
    'the block in an inline stretches',
  );
});

test("a block container's align-content holds its margins in and sets its content down it", async () => {
  // CSS Box Alignment 3, 5.1: any value but `normal` makes the container a
  // formatting context of its own, so its first child's margin stays inside
  // it, and moves what it holds by its alignment in the height it has
  const box = (id: string, align: string) =>
    `<div id="${id}" style="height:100px;align-content:${align}">` +
    `<div id="${id}-in" style="margin-top:10px;height:20px"></div></div>`;
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      box('normal', 'normal') +
      box('start', 'start') +
      box('center', 'center') +
      box('end', 'end') +
      box('around', 'space-around'),
  );
  const el = view(node);
  const down = (id: string) => boxOf(el, `${id}-in`).y - boxOf(el, id).y;
  assert.strictEqual(down('normal'), 0, 'its margin through the top');
  assert.strictEqual(down('start'), 10, 'held in');
  assert.strictEqual(down('center'), 45, 'in the middle of the room left');
  assert.strictEqual(down('end'), 80, 'at the end');
  assert.strictEqual(down('around'), 45, 'space-around as a safe centre');
});

test("a quirks document's root element fills the viewport and its body the root element, which is definite for what the body holds", async () => {
  // Quirks Mode Standard 3.6 and 3.7 (WPT's quirks/html-fills-viewport-quirk,
  // body-fills-html-quirk, css-sizing/stretch/stretch-quirk-001 and
  // aspect-ratio/quirks-mode-003): the harness's viewport is 600 tall, so
  // the body is 600 less its margins, and a percentage or a `stretch` in it
  // is of that. A body that is inline-level, a float or out of the flow
  // fills nothing, and a document with a doctype neither does.
  const heights = async (doctype: string, body: string, child: string) => {
    const { node } = await render(
      `${doctype}<html id="h"><body id="b" style="margin:8px;${body}">` +
        `<div id="c" style="width:5px;${child}"></div></body></html>`,
      400,
      { scripting: true },
    );
    const el = view(node);
    const out = ['h', 'b', 'c'].map((id) => Math.round(boxOf(el, id).height));
    cleanup();
    return out;
  };
  assert.deepStrictEqual(
    await heights('', '', 'height:50%'),
    [600, 584, 292],
    'a percentage',
  );
  assert.deepStrictEqual(
    await heights('', '', 'height:stretch'),
    [600, 584, 584],
    'stretch',
  );
  const floated = await heights('', 'float:left', 'height:10px');
  assert.ok(floated[1] < 584, `a floated body fills nothing: ${floated}`);
  const inline = await heights('', 'display:inline-block', 'height:10px');
  assert.ok(inline[1] < 584, `an inline-block body fills nothing: ${inline}`);
  const standard = await heights('<!DOCTYPE html>', '', 'height:10px');
  assert.ok(standard[0] < 600, `a standards document: ${standard}`);
});

test("a quirks document's UA sheet gives a form a bottom margin, a list item its marker inside, a field its border box and an aligned image a margin", async () => {
  // what HTML's rendering rules add in quirks mode (15.3.3, 15.3.7, 15.3.10,
  // 15.4.3; WPT's form-margin-quirk and list-style-position-quirks-mode),
  // none of which a document with a doctype takes
  const read = async (doctype: string) => {
    const { node } = await render(
      `${doctype}<html><body style="font-size:20px">` +
        '<form id="f" style="writing-mode:vertical-lr"></form>' +
        '<li id="m">a</li><li id="o" style="list-style-position:revert">b</li>' +
        '<ul><li id="l">c<ol id="s"><li id="n">d</li></ol></li></ul>' +
        '<input id="i"><input id="g" type="image"><textarea id="t"></textarea>' +
        '<img id="a" align="left"><img id="b" align="right"></body></html>',
      400,
      { scripting: true },
    );
    const el = view(node);
    const r = (id: string, prop: string) =>
      el.computedStyle(findById(el.document, id)!)![prop];
    const out = [
      r('f', 'margin-right'),
      r('f', 'margin-bottom'),
      r('m', 'list-style-position'),
      r('o', 'list-style-position'),
      r('l', 'list-style-position'),
      r('s', 'list-style-position'),
      r('n', 'list-style-position'),
      r('i', 'box-sizing'),
      r('g', 'box-sizing'),
      r('t', 'box-sizing'),
      r('a', 'margin-right'),
      r('b', 'margin-left'),
    ];
    cleanup();
    return out;
  };
  assert.deepStrictEqual(await read(''), [
    '20px',
    '0px',
    'inside',
    'inside',
    'outside',
    'outside',
    'outside',
    'border-box',
    'content-box',
    'border-box',
    '3px',
    '3px',
  ]);
  assert.deepStrictEqual(await read('<!doctype html>'), [
    '0px',
    '0px',
    'outside',
    'outside',
    'outside',
    'outside',
    'outside',
    'content-box',
    'content-box',
    'content-box',
    '0px',
    '0px',
  ]);
});

test("a quirks document's flex or grid body fills the root element, and one an aspect-ratio or a calc-size() sizes does not", async () => {
  // Quirks Mode Standard 3.7 asks only that the body be block-level, which a
  // flex or a grid container is (WPT's flexbox_quirks_body), and a height
  // an `aspect-ratio` makes of the width, or a `calc-size()`, is no `auto`
  // one (aspect-ratio/quirks-mode-001, calc-size-no-body-height-quirk-001):
  // the first was as tall as its content, the other two the viewport less
  // the body's margins
  const body = async (style: string) => {
    const { node } = await render(
      `<html id="h"><body id="b" style="margin:8px;${style}">a</body></html>`,
      400,
      { scripting: true },
    );
    const height = Math.round(boxOf(view(node), 'b').height);
    cleanup();
    return height;
  };
  assert.equal(await body('display:flex'), 584, 'a flex body');
  assert.equal(await body('display:grid'), 584, 'a grid body');
  assert.equal(
    await body('width:100px;aspect-ratio:1/1;min-height:0'),
    100,
    'a ratio',
  );
  assert.ok(
    (await body('height:calc-size(auto, size)')) < 100,
    'a calc-size()',
  );
});

test('align-content takes a last baseline, which puts the content at the end', async () => {
  // CSS Box Alignment 3, 4.2 and 5.1.1, as Firefox and Safari have it: it
  // was refused, as Chromium refuses it (WPT's align-content-block-002)
  const { node } = await render(
    '<style>body{margin:0} b{display:block;height:20px}</style>' +
      '<div style="height:100px;align-content:last baseline"><b id="a"></b></div>',
    200,
  );
  assert.equal(boxOf(view(node), 'a').y, 80);
});

test("an absolute box in a fieldset's legend is placed in the fieldset, and scrolls with neither", async () => {
  // WPT's legend-abspos-containing-block
  const { node } = await render(
    '<style>body{margin:0}fieldset{position:relative;margin:0;border:10px solid;' +
      'padding:20px;width:300px;height:100px}legend{height:30px;padding:0}' +
      'i{position:absolute;top:0;left:0;width:6px;height:6px}</style>' +
      '<fieldset><legend><i id="a"></i><i id="b" style="height:50%"></i></legend>' +
      '<i id="c"></i>x</fieldset>',
  );
  const el = view(node);
  const fieldset = boxOf(el, 'a').y;
  assert.strictEqual(fieldset, 10, "inside the fieldset's own border");
  assert.strictEqual(boxOf(el, 'c').y, 30, 'and the content past the legend');
  assert.ok(boxOf(el, 'b').height > 60, 'a share of all of it');
});
