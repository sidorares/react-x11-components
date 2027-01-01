// <Html> — selection, the caret and the text accessors.
import { afterEach, test } from 'node:test';
import assert from 'node:assert';
import {
  act,
  cleanup,
  fireEvent,
  isNear,
  pixelAt,
  renderX11,
  screen,
} from 'react-x11/test';
import type { DrawnNode } from 'react-x11';
import type { Text } from 'domhandler';
import type { BoxTree } from '../../src/html/layout/boxes.js';
import { ThemeProvider } from 'react-x11';
import { Html } from '../../src/index.js';
import { HtmlViewNode } from '../../src/html/index.js';
import { litHighlight } from '../../src/html/css/color.js';
import { pointOfUnit, unitOfPoint } from '../../src/html/dom-text.js';
import { cocoaShapedLayout } from '../cocoa-shaped.js';
import type { ShapedLayout } from '../cocoa-shaped.js';
import {
  FONTS,
  boxOf,
  drawnText,
  findById,
  h,
  linesOf,
  metric,
  pixelsIn,
  render,
  scriptedPage,
  textRunsOf,
  view,
} from './harness.js';
import type { LaidBox } from './harness.js';

afterEach(cleanup);

metric('non-BMP text still maps points to units both ways', async () => {
  // The identity shortcut must step aside when surrogate pairs exist: two
  // emoji before a word shift its code-unit offsets by two.
  const { node } = await render('<p>\u{1F600}\u{1F680} rocket</p>', 400);
  const el = view(node);
  const points = [...el.textContent()];
  const wordAt = points.indexOf('r'); // code-point index of "rocket"
  const caret = el.textCaretRect(wordAt);
  assert.ok(caret, 'caret after the emoji resolves');
  const back = el.textIndexAt(caret.x + 1, caret.y + caret.height / 2);
  assert.ok(
    Math.abs(back - wordAt) <= 1,
    `code-point round trip through surrogates (${back} vs ${wordAt})`,
  );
});

metric(
  "an inline element's edges are no text: a caret, a point and a selection land on its letters",
  async () => {
    // in the paragraph's own font: a code face that reaches further down
    // than the text's makes the line taller, which no one layout draws
    // (Monaco beside Arial, 17px in Chrome as here)
    const { node } = await render(
      '<p id="p" style="margin:0">ab <code style="font:inherit;padding:0 10px">cd</code> ef</p>',
    );
    const el = view(node);
    const [line] = linesOf(el, 'p');
    assert.strictEqual(line.texts.length, 1, 'one layout, the edges in it');
    assert.strictEqual(el.textContent(), 'ab cd ef');
    const [ab, cd, ef] = textRunsOf(line);
    // the accessors answer in the window, the runs in the document
    const dx = el.textCaretRect(0)!.x - ab[0];
    const caret = el.textCaretRect(3)!;
    assert.ok(
      Math.abs(caret.x - dx - cd[0]) < 0.5,
      `before its first letter, past its padding: ${caret.x - dx} vs ${cd[0]}`,
    );
    assert.ok(
      Math.abs(el.textCaretRect(5)!.x - dx - ef[0]) < 0.5,
      'after it, past the padding at its end',
    );
    assert.strictEqual(
      el.textIndexAt(caret.x + 1, caret.y + caret.height / 2),
      3,
      'a point on its first letter is that letter',
    );
    const [band] = el.textRangeRects(3, 5);
    assert.ok(
      Math.abs(band.x - dx - cd[0]) < 0.5 &&
        Math.abs(band.width - (cd[1] - cd[0])) < 0.5,
      `a selection of its letters leaves the padding out: ${band.x - dx} +${band.width}`,
    );
  },
);

metric('the caret and the selection bands agree with the glyphs', async () => {
  const { node } = await render('<p>Hello world</p>', 400);
  const el = view(node);
  const start = el.textCaretRect(0);
  const later = el.textCaretRect(5);
  assert.ok(start && later);
  assert.ok(later.x > start.x, 'the caret advances through the line');
  const bands = el.textRangeRects(0, 5);
  assert.strictEqual(bands.length, 1, 'one band for a range inside one line');
  assert.ok(Math.abs(bands[0].x - start.x) < 1);
  assert.ok(bands[0].width > 0);
});

metric('a range spanning two blocks is two bands', async () => {
  const { node } = await render('<p>first</p><p>second</p>', 400);
  const el = view(node);
  const text = el.textContent();
  const bands = el.textRangeRects(0, text.length);
  assert.ok(bands.length >= 2, `one band per line, got ${bands.length}`);
  assert.ok(bands[1].y > bands[0].y, 'the second is below the first');
});

metric('a point maps back to the character under it', async () => {
  const { node } = await render('<p>Hello world</p>', 400);
  const el = view(node);
  const caret = el.textCaretRect(6);
  assert.ok(caret);
  const index = el.textIndexAt(caret.x + 1, caret.y + caret.height / 2);
  assert.ok(Math.abs(index - 6) <= 1, `round-tripped to ${index}`);
});

// What a press starts a selection in is what is drawn on top under it, as
// in every browser: Zen Garden 220 draws its preamble over a fixed
// `::before` of "Est. 2003" in letters 500px tall, and a press on a
// paragraph selected from the word behind it.
// An element here, where 220's is generated, whose text no selection takes.
const behind = (extra = '') =>
  '<style>body{margin:0}' +
  '#banner{position:relative;height:20px}' +
  '#big{position:absolute;top:0;left:0;' +
  'font-size:200px;line-height:1;color:rgba(0,0,0,.15)}' +
  '#article{position:relative}p{margin:0 0 20px}' +
  extra +
  '</style><div id="banner"><div id="big">BIG</div></div><div id="article">' +
  '<p id="a">first paragraph words</p>' +
  '<p id="b">second paragraph words</p></div>';

/** Where in the document a press on a letter of a word lands. */
function pressOn(el: HtmlViewNode, word: string): number {
  const caret = el.textCaretRect(el.textContent().indexOf(word) + 2)!;
  return el.textIndexAt(caret.x + 1, caret.y + caret.height / 2);
}

metric(
  'a press on text drawn over larger text starts in the text on top',
  async () => {
    const { node } = await render(behind());
    const el = view(node);
    const text = el.textContent();
    assert.ok(text.startsWith('BIG'), `the word behind is text: ${text}`);
    const second = text.indexOf('second');
    const at = pressOn(el, 'second');
    assert.ok(Math.abs(at - (second + 2)) <= 1, `in "second": ${at}`);
  },
);

metric(
  'a press between paragraphs is in the text of the box on top, not of the word behind it',
  async () => {
    // Blink and Gecko alike: the box the point is over, and the text in it
    // nearest the point
    const { node } = await render(behind());
    const el = view(node);
    const text = el.textContent();
    const a = boxOf(el, 'a');
    const b = boxOf(el, 'b');
    const { abs } = el as unknown as DrawnNode;
    const at = el.textIndexAt(abs.x + 30, abs.y + (a.y + a.height + b.y) / 2);
    assert.ok(at >= text.indexOf('first'), `in the article's: ${at}`);
  },
);

metric('the word drawn on top takes the press where it is on top', async () => {
  // the order is the paint order, not a preference for the later box
  const { node } = await render(behind('#big{z-index:1}'));
  const el = view(node);
  assert.ok(pressOn(el, 'second') <= 3, 'in "BIG", over the paragraph');
});

metric(
  'text the pointer passes through is not where a press starts',
  async () => {
    // `pointer-events: none` (CSS UI 4, 6.2): as if it were not there
    const { node } = await render(behind('#article{pointer-events:none}'));
    const el = view(node);
    assert.ok(pressOn(el, 'second') <= 3, 'in "BIG", under the paragraph');
  },
);

metric(
  'a press on a box with no text drawn over text is where the box stands in the document',
  async () => {
    // Blink's position in the element pressed: no letter of the text it
    // covers, and none of the text nearest it in the document
    const { node } = await render(
      '<style>body{margin:0}p{margin:0}#cover{position:absolute;top:0;' +
        'left:0;width:300px;height:40px}</style>' +
        '<p>one two</p><div id="cover"></div><p>three</p>',
    );
    const el = view(node);
    assert.strictEqual(el.textContent(), 'one twothree');
    assert.strictEqual(pressOn(el, 'two'), 7, 'after the text before it');
  },
);

metric(
  'a press on text fixed to the viewport is where the scroll draws it',
  async () => {
    // "Est. 2003" is fixed: scrolled, the word is drawn down the document
    // from where it was laid out, and the article scrolls up over it
    await renderX11(
      h(
        'box',
        {
          'data-testname': 'pane',
          style: { width: 400, height: 200, overflow: 'scroll' },
        },
        h(Html, {
          source: behind(
            '#big{position:fixed}#article{margin-top:300px}' +
              '#tall{height:1000px}',
          ).replace('</p></div>', '</p><div id="tall"></div></div>'),
          partial: false,
          'data-testname': 'doc',
        }),
      ),
      { width: 440, height: 300, fonts: FONTS! },
    );
    const pane = screen.getByTestName('pane') as DrawnNode & {
      scrollTo(y: number): void;
    };
    await act(async () => pane.scrollTo(250));
    const el = view(screen.getByTestName('doc') as DrawnNode);
    const text = el.textContent();
    // above the article, the word is all the pane draws
    const above = el.textIndexAt(pane.abs.x + 30, pane.abs.y + 30);
    assert.ok(above <= 3, `in "BIG", where the pane draws it: ${above}`);
    const first = text.indexOf('first');
    const caret = el.textCaretRect(first + 2)!;
    assert.ok(
      caret.y > pane.abs.y + 30 && caret.y < pane.abs.y + 150,
      `the paragraph is in view, over the word: ${caret.y - pane.abs.y}`,
    );
    const at = el.textIndexAt(caret.x + 1, caret.y + caret.height / 2);
    assert.ok(Math.abs(at - (first + 2)) <= 1, `in "first": ${at}`);
    // and the word's caret and bands are where the pane draws it, too
    const big = el.textCaretRect(1)!;
    assert.ok(
      Math.abs(big.y - pane.abs.y) < 1,
      `the caret at the viewport's top: ${big.y - pane.abs.y}`,
    );
    // over the glyphs, which reach past a line at `line-height: 1`
    const [band] = el.textRangeRects(0, 3);
    assert.ok(
      band.y <= big.y && big.y - band.y < 20,
      `the band there with it: ${band.y - pane.abs.y}`,
    );
  },
);

// What `user-select: none` keeps out of a selection — and what `auto` is on
// a `::before` or an `::after`, whose text no browser selects or copies
// (CSS UI 4, 6.1) — is no part of the text the selection is made of.

metric(
  'a selection takes no generated text, and none that user-select: none keeps out',
  async () => {
    const { node } = await render(
      '<style>p{margin:0}#n{user-select:none}#w{-webkit-user-select:none}' +
        '#back{user-select:text}#ok::before{content:"[gen] ";' +
        'user-select:text}</style>' +
        '<p><q>quoted</q> plain <span id="n">none <b>inner</b> ' +
        '<i id="back">back</i></span> <span id="w">webkit</span> end</p>' +
        '<p id="ok">opted</p>',
    );
    const el = view(node);
    assert.ok(drawnText(el).includes('\u201cquoted\u201d'), 'drawn, quotes');
    // `<q>`'s quotes are generated; inside `none`, `auto` is none and
    // `text` takes it back; a rule may make a `::before` selectable
    assert.strictEqual(el.textContent(), 'quoted plain back  end[gen] opted');
    await act(async () => {
      fireEvent.mouseDown(node, {});
      fireEvent.mouseUp(node, {});
    });
    await act(async () => {
      fireEvent.key(0x61 /* a */, { modifiers: ['Control'] });
    });
    assert.strictEqual(node.selectedText(), el.textContent(), 'a copy');
  },
);

metric(
  'the highlight leaves out the text a selection cannot take',
  async () => {
    const { node, result } = await render(
      '<style>body{margin:0;font-size:20px}p{margin:0}' +
        'p::before{content:"GEN "}</style><p id="p">text</p>',
      400,
      { selectionColor: '#00ff00' },
    );
    const el = view(node);
    await act(async () => {
      fireEvent.mouseDown(node, {});
      fireEvent.mouseUp(node, {});
    });
    await act(async () => {
      fireEvent.key(0x61 /* a */, { modifiers: ['Control'] });
    });
    assert.strictEqual(node.selectedText(), 'text');
    // the selection's first letter is the paragraph's own, past "GEN "
    const start = el.textCaretRect(0)!;
    const { abs } = el as unknown as DrawnNode;
    assert.ok(start.x - abs.x > 20, `past the generated text: ${start.x}`);
    const lit = (x: number) => pixelAt(result.ctx, x, start.y + 1);
    assert.ok(
      isNear(await lit(start.x + 10), '#00ff00', 40),
      'its text is lit',
    );
    assert.ok(
      !isNear(await lit(abs.x + 4), '#00ff00', 40),
      'the generated text is not',
    );
    const [band] = el.textRangeRects(0, 4);
    assert.ok(band.x >= start.x - 0.5, `nor in its bands: ${band.x}`);
  },
);

test('a highlight is lit translucent, as it comes to over white', () => {
  // Blink's `Color::BlendWithWhite`, and its alpha for a Mac's in dark
  assert.strictEqual(
    litHighlight('#b3d7ff', 'light'),
    'rgba(128, 188, 255, 0.6)',
  );
  assert.strictEqual(litHighlight('#3f638b', 'dark'), 'rgba(63, 99, 139, 0.8)');
  // a colour with an alpha of its own is as it came
  assert.strictEqual(
    litHighlight('rgba(1, 2, 3, 0.35)', 'light'),
    'rgba(1, 2, 3, 0.35)',
  );
});

/** A selected line under a palette, and the colour under its blank end. */
async function litUnder(
  theme: Record<string, unknown>,
  props: Record<string, unknown> = {},
) {
  const result = await renderX11(
    h(
      ThemeProvider,
      { value: theme },
      h(
        'box',
        { style: { width: 400, flexDirection: 'column' } },
        h(Html, {
          source:
            '<style>body{margin:0;background:#f4f0e4}p{margin:0;font-size:20px}' +
            '</style><p>a   b</p>',
          partial: false,
          'data-testname': 'doc',
          ...props,
        }),
      ),
    ),
    { width: 440, height: 200, fonts: FONTS! },
  );
  const node = screen.getByTestName('doc') as DrawnNode;
  await act(async () => {
    fireEvent.mouseDown(node, {});
    fireEvent.mouseUp(node, {});
  });
  await act(async () => {
    fireEvent.key(0x61 /* a */, { modifiers: ['Control'] });
  });
  const el = view(node);
  const [band] = el.textRangeRects(1, 2);
  return pixelAt(result.ctx, band.x + 1, band.y + 1);
}

metric("the selection is lit in the palette's highlight", async () => {
  // translucent, so the cream under it shows through: opaque it would be
  // #b3d7ff, and `rgba(128, 188, 255, 0.6)` over the page is this
  const pixel = await litUnder({ scheme: 'light', selection: '#b3d7ff' });
  assert.ok(isNear(pixel, '#aed1f4', 2), String(pixel));
});

metric(
  "a page in the other scheme than the palette's is lit in a browser's",
  async () => {
    const dark = { scheme: 'dark', selection: '#3f638b' };
    const pixel = await litUnder(dark, { defaultColorScheme: 'light' });
    assert.ok(isNear(pixel, '#aed1f4', 2), String(pixel));
    cleanup();
    // and a colour the host named stands
    const named = await litUnder(dark, {
      defaultColorScheme: 'light',
      selectionColor: '#00ff00',
    });
    assert.ok(isNear(named, '#00ff00', 3), String(named));
  },
);

metric(
  'inert text is in a selection and is not lit, nor a line break in it',
  async () => {
    // HTML 6.3: no engine paints what is inert selected, as it paints none
    // of `user-select: none`, though the selection's range runs over it
    // (WPT's inert-node-is-not-highlighted)
    const { node, result } = await render(
      '<style>body{margin:0;font-size:20px}p{margin:0}</style>' +
        '<p>live</p><div inert><p>inert<br>text</p></div>',
      400,
      { selectionColor: '#00ff00' },
    );
    const el = view(node);
    await act(async () => {
      fireEvent.mouseDown(node, {});
      fireEvent.mouseUp(node, {});
    });
    await act(async () => {
      fireEvent.key(0x61 /* a */, { modifiers: ['Control'] });
    });
    assert.strictEqual(node.selectedText(), el.textContent(), 'all of it');
    assert.ok(el.textContent().includes('inert'), 'the inert text is in it');
    const text = el.textContent();
    const lit = async (at: number) => {
      const caret = el.textCaretRect(at)!;
      const pixel = await pixelAt(result.ctx, caret.x, caret.y + 10);
      return isNear(pixel, '#00ff00', 40);
    };
    assert.ok(await lit(text.indexOf('live') + 1), 'the live text is lit');
    assert.ok(!(await lit(text.indexOf('inert') + 1)), 'the inert is not');
    // a line break's band is drawn at the start of the line it ends
    const caret = el.textCaretRect(text.indexOf('inert') + 1)!;
    const { abs } = el as unknown as DrawnNode;
    assert.ok(
      !isNear(
        await pixelAt(result.ctx, abs.x, caret.y + caret.height / 2),
        '#00ff00',
        40,
      ),
      'nor the break in it',
    );
  },
);

metric('selected text no one can see is neither lit nor drawn', async () => {
  // Zen Garden 220 hides its headings under the `::after`s it shows: a
  // selection set each in the `::selection`'s colour over its `::after`
  const { node, result } = await render(
    '<style>body{margin:0;font-size:20px}p{margin:0}#h{visibility:hidden}' +
      '::selection{background:#00ff00;color:#ff0000}</style>' +
      '<p>shown <span id="h">HIDDEN</span> shown</p>',
  );
  const el = view(node);
  await act(async () => {
    fireEvent.mouseDown(node, {});
    fireEvent.mouseUp(node, {});
  });
  await act(async () => {
    fireEvent.key(0x61 /* a */, { modifiers: ['Control'] });
  });
  const text = el.textContent();
  const from = el.textCaretRect(text.indexOf('HIDDEN'))!;
  const to = el.textCaretRect(text.indexOf('HIDDEN') + 6)!;
  const lit = await pixelAt(result.ctx, from.x - 20, from.y + 2);
  assert.ok(isNear(lit, '#00ff00', 40), `the text around it is lit: ${lit}`);
  for (let x = from.x + 1; x < to.x - 1; x += 3) {
    for (let y = from.y + 1; y < from.y + from.height - 1; y += 3) {
      const rgb = await pixelAt(result.ctx, x, y);
      assert.ok(
        !isNear(rgb, '#00ff00', 60) && !isNear(rgb, '#ff0000', 60),
        `nothing of it at ${x},${y}: ${rgb}`,
      );
    }
  }
});

metric(
  'a press on generated text starts no selection, and keeps the one there is',
  async () => {
    // Blink's `CanStartSelection`: a toolbar's button pressed with a
    // paragraph selected leaves the paragraph selected
    const { node } = await render(
      '<style>body{margin:0}p{margin:0 0 20px}' +
        '#g::before{content:"GENERATED "}</style>' +
        '<p>one two three</p><p id="g">four</p>',
    );
    const el = view(node);
    const target = el as unknown as DrawnNode;
    const offset = (x: number, y: number) => ({
      dx: x - (target.abs.x + target.abs.width / 2),
      dy: y - (target.abs.y + target.abs.height / 2),
    });
    const a = el.textCaretRect(0)!;
    const b = el.textCaretRect(7)!;
    const from = offset(a.x + 1, a.y + a.height / 2);
    const to = offset(b.x - 1, b.y + b.height / 2);
    await act(async () => {
      fireEvent.mouseMove(target, from);
      fireEvent.mouseDown(target, from);
      fireEvent.mouseMove(target, to);
      fireEvent.mouseUp(target);
    });
    const selected = node.selectedText();
    assert.ok(selected.startsWith('one tw'), `a drag selects: ${selected}`);
    // a press on "GENERATED ", and a drag from it across "four"
    const four = el.textCaretRect(el.textContent().indexOf('four'))!;
    const y = four.y + four.height / 2;
    const on = offset((target.abs.x + four.x) / 2, y);
    await act(async () => {
      fireEvent.mouseMove(target, on);
      fireEvent.mouseDown(target, on);
      fireEvent.mouseMove(target, offset(four.x + 20, y));
      fireEvent.mouseUp(target);
    });
    assert.strictEqual(node.selectedText(), selected, 'the selection stays');
  },
);

metric(
  "a press on a scroll marker takes the page's selection away, as in Chrome",
  async () => {
    const page = await scriptedPage(
      '<style>#s{width:100px;height:40px;overflow:scroll;' +
        'scroll-marker-group:before}#s div{height:60px}' +
        '#s::scroll-marker-group{display:block;height:20px}' +
        '#s div::scroll-marker{content:"";display:inline-block;width:20px;' +
        'height:20px}</style><div id="s"><div id="a">one</div><div>two</div>' +
        '</div><script>getSelection().selectAllChildren(a);' +
        'const say = (t) => console.log(t, String(getSelection()), ' +
        'getSelection().anchorNode === null);' +
        "addEventListener('mouseup', () => say('up'));say('ready')</script>",
    );
    assert.strictEqual(await page.until('ready'), 'one false');
    const find = (n: unknown): DrawnNode | null => {
      if (n instanceof HtmlViewNode) return n as unknown as DrawnNode;
      for (const child of (n as { children?: unknown[] }).children ?? []) {
        const found = find(child);
        if (found) return found;
      }
      return null;
    };
    const doc = find(page.result.windowNode)!;
    const at = {
      dx: 10 - (doc.abs.x + doc.abs.width / 2),
      dy: 10 - (doc.abs.y + doc.abs.height / 2),
    };
    await act(async () => {
      fireEvent.mouseMove(doc, at);
      fireEvent.mouseDown(doc, at);
      fireEvent.mouseUp(doc, at);
    });
    assert.strictEqual(await page.until('up'), 'true');
  },
);

metric(
  'a press nearest text no one can see lands in the text that is seen',
  async () => {
    // Blink passes over a box that is not visible (`IsHitTestCandidate`)
    const { node } = await render(
      '<style>body{margin:0}#box{padding:40px 0}p{margin:0}' +
        '#h{visibility:hidden}</style>' +
        '<div id="box"><p id="h">hidden words</p><p>shown words</p></div>',
    );
    const el = view(node);
    const { abs } = el as unknown as DrawnNode;
    const at = el.textIndexAt(abs.x + 10, abs.y + 5);
    const shown = el.textContent().indexOf('shown');
    assert.ok(at >= shown, `in "shown words": ${at}`);
  },
);

metric(
  'generated text a hidden element shows is under the pointer',
  async () => {
    // Zen Garden 220 hides its headings and shows each one's `::after`,
    // which takes a selection here so that its text shows the I-beam: no
    // selection starts in generated content, and Blink shows the arrow
    // over what none starts in (`cursorAt`)
    const { node } = await render(
      '<style>body{margin:0}h3{visibility:hidden;margin:0}' +
        'h3::after{content:" Shown";visibility:visible;user-select:text}</style>' +
        '<h3 id="h">Hidden</h3>',
    );
    const el = view(node);
    const [line] = linesOf(el, 'h');
    const runs = textRunsOf(line);
    const [left, right] = runs[runs.length - 1];
    const { abs } = el as unknown as DrawnNode;
    const x = abs.x + (left + right) / 2;
    const y = abs.y + line.y + line.height / 2;
    assert.strictEqual(el.elementAtPoint(x, y)?.attribs.id, 'h');
    assert.strictEqual(el.cursorAt(x, y), 'text');
    const hidden = abs.x + runs[0][0] + 2;
    assert.strictEqual(
      el.cursorAt(hidden, y),
      'default',
      'not the hidden text before it',
    );
  },
);

metric('Ctrl+A selects the whole document, across every block', async () => {
  const { node, result } = await render('<h1>Title</h1><p>Body.</p>', 400);
  // Focus lands on the selectable root through a press, like any focusable.
  await act(async () => {
    fireEvent.mouseDown(node, {});
    fireEvent.mouseUp(node, {});
  });
  await act(async () => {
    fireEvent.key(0x61 /* a */, { modifiers: ['Control'] });
  });
  assert.strictEqual(node.selectedText(), 'TitleBody.');
  void result;
});

// ntk hands every run back with the span it came from and the face it was
// shaped with; an engine may hand back geometry alone, as react-x11's
// Windows engine does and its Cocoa engine did before 2.22.8,
// and a layout it cut at `maxLines` carries no `truncated`. Both are
// reproduced here on ntk's own layouts, so the suite needs no macOS.

/** Every text layout in the tree, replaced by a view of it in the Cocoa
 *  engine's shape — with the ink stubbed, since the recorder has no window
 *  to draw into. One view per layout, so paint still draws each once. */
function cocoaShaped(el: HtmlViewNode): void {
  const tree = (el as unknown as { _tree: unknown })._tree as {
    root: {
      children: unknown[];
      lines: { texts: { layout: ShapedLayout }[] }[] | null;
    };
  };
  const views = new Map<ShapedLayout, ShapedLayout>();
  const strip = (box: typeof tree.root): void => {
    for (const line of box.lines ?? []) {
      for (const text of line.texts) {
        let view = views.get(text.layout);
        if (!view) {
          view = { ...cocoaShapedLayout(text.layout), draw: () => {} };
          views.set(text.layout, view);
        }
        text.layout = view;
      }
    }
    for (const child of box.children) strip(child as typeof tree.root);
  };
  strip(tree.root);
}

metric(
  "runs that come back without their spans paint, and hit-test through the document's text",
  async () => {
    const { node } = await render(
      '<style>p{margin:0}.hl{background:#ffee55}</style>' +
        '<p><span class="hl">lit</span> <a href="https://example.test/x">a link here</a> after</p>',
    );
    const el = view(node);
    // The point is taken first: the caret lookup keys off the original
    // layouts' identity, and the positions do not change.
    const caret = el.textCaretRect(7);
    assert.ok(caret, 'the paragraph is laid out');
    const x = caret.x + 1;
    const y = caret.y + caret.height / 2;
    assert.strictEqual(el.hrefAtPoint(x, y), 'https://example.test/x');
    cocoaShaped(el);

    const { paintDocument } = await import('../../src/html/paint.js');
    const fills: unknown[] = [];
    let fillStyle: unknown = null;
    paintDocument(
      {
        set fillStyle(v: unknown) {
          fillStyle = v;
        },
        get fillStyle() {
          return fillStyle;
        },
        save() {},
        restore() {},
        fillRect() {
          fills.push(fillStyle);
        },
      } as never,
      (el as unknown as { _tree: never })._tree,
      {
        originX: 0,
        originY: 0,
        damage: null,
        selection: null,
        selectionColor: null,
        imageFor: () => null,
      },
    );
    // A highlight is its element's, not the run's: found from where the
    // run's text sits in the document, as the link below is.
    assert.ok(
      fills.includes('#ffee55'),
      'the highlight is painted without a span',
    );

    // Inside the link: no span, and no need of one — the run's place in the
    // document text is what finds the anchor.
    assert.strictEqual(el.hrefAtPoint(x, y), 'https://example.test/x');
    assert.strictEqual(el.elementAtPoint(x, y)?.name, 'a');
  },
);

/** A document of one heading whose glyphs are far taller than its lines —
 *  a 90px face on 20px lines, Zen Garden 215's title — painted straight
 *  into a context that records what it is asked to draw. */
async function tallGlyphs(extra = '') {
  const { node } = await render(
    '<style>body{margin:0}h1{font:bold 90px/20px sans-serif;margin:0}' +
      `${extra}</style><div style="padding-top:100px"><h1 id="t">MMM</h1></div>`,
  );
  const el = view(node);
  const tree = (el as unknown as { _tree: never })._tree as {
    root: LaidBox & {
      lines: { texts: { layout: { draw(): void } }[] }[] | null;
    };
  };
  const inked: number[] = [];
  const patch = (box: typeof tree.root): void => {
    for (const line of box.lines ?? []) {
      for (const text of line.texts) text.layout.draw = () => inked.push(1);
    }
    for (const child of box.children) patch(child as typeof box);
  };
  patch(tree.root);
  const fills: { color: unknown; x: number; y: number; h: number }[] = [];
  let fillStyle: unknown = null;
  const ctx = {
    set fillStyle(v: unknown) {
      fillStyle = v;
    },
    get fillStyle() {
      return fillStyle;
    },
    save() {},
    restore() {},
    fillRect(x: number, y: number, _w: number, h: number) {
      fills.push({ color: fillStyle, x, y, h });
    },
  };
  const { paintDocument } = await import('../../src/html/paint.js');
  const paint = (
    damage: { x: number; y: number; width: number; height: number } | null,
    selection: { start: number; end: number } | null = null,
  ) => {
    inked.length = 0;
    fills.length = 0;
    paintDocument(ctx as never, tree as never, {
      originX: 0,
      originY: 0,
      damage,
      selection,
      selectionColor: selection ? '#ff0000' : null,
      imageFor: () => null,
    });
    return { inked: inked.length, fills: [...fills] };
  };
  return { el, h1: boxOf(el, 't'), paint };
}

metric(
  'glyphs taller than their line are drawn where a repaint meets them',
  async () => {
    // A line box is its line-height, whatever its glyphs are (CSS 2.1
    // 10.8.1), so a 90px face on 20px lines hangs past them by 40px each
    // way. A repaint of the rows over the line — the strip a scroll of a few
    // pixels exposes — met no line and no box, and the tops of Zen Garden
    // 215's title stayed unpainted.
    const { h1, paint } = await tallGlyphs();
    assert.strictEqual(h1.height, 20, 'the line is its line-height');
    assert.ok(paint(null).inked > 0, 'a full paint draws the text');
    const strip = (y: number) => ({ x: 0, y, width: 400, height: 8 });
    assert.ok(paint(strip(h1.y - 30)).inked > 0, 'above the line');
    assert.ok(paint(strip(h1.y + 40)).inked > 0, 'below the line');
    assert.strictEqual(
      paint(strip(h1.y - 90)).inked,
      0,
      'but not past the ascent',
    );
  },
);

metric(
  'glyphs taller than their line are drawn from an inline-block too',
  async () => {
    // the title is an inline-block on its header's line in 215: the header's
    // line holds the block's margin box, and the block its own lines
    const { h1, paint } = await tallGlyphs('h1{display:inline-block}');
    assert.ok(
      paint({ x: 0, y: h1.y - 30, width: 400, height: 8 }).inked > 0,
      'above the line',
    );
  },
);

metric(
  'a selection over glyphs taller than their line covers the glyphs',
  async () => {
    // Blink unites a text's content area with its line box in the block
    // direction (`ExpandSelectionRectToLineHeight`): a band over tall glyphs
    // on a short line covers them, as Chrome's does, where ours was the 20px
    // line through the middle of 90px letters
    const { el, h1, paint } = await tallGlyphs();
    const bands = paint(null, { start: 0, end: 2 }).fills.filter(
      (f) => f.color === '#ff0000',
    );
    assert.strictEqual(bands.length, 1, 'one band');
    assert.ok(
      bands[0].y < h1.y - 30,
      `it starts above the line: ${bands[0].y}`,
    );
    assert.ok(
      bands[0].y + bands[0].h > h1.y + h1.height + 15,
      `and ends below it: ${bands[0].y + bands[0].h}`,
    );
    // and the rects the selection seam reports are the ones painted
    const rects = el.textRangeRects(0, 2);
    const abs = (el as unknown as { abs: { y: number } }).abs;
    assert.strictEqual(rects.length, 1);
    assert.strictEqual(Math.round(rects[0].y - abs.y), bands[0].y);
  },
);

metric(
  'a selection over a line taller than its glyphs fills the line',
  async () => {
    const { node } = await render(
      '<style>body{margin:0}p{font:16px/60px sans-serif;margin:0}</style>' +
        '<p id="p">tall line</p>',
    );
    const el = view(node);
    const p = boxOf(el, 'p');
    const rects = el.textRangeRects(0, 4);
    const abs = (el as unknown as { abs: { y: number } }).abs;
    assert.strictEqual(rects.length, 1);
    // to a hundredth: a line at a fractional top comes back from its own
    // bottom a rounding off its height
    assert.ok(Math.abs(rects[0].y - abs.y - p.y) < 0.01, `at ${rects[0].y}`);
    assert.ok(Math.abs(rects[0].height - 60) < 0.01, `${rects[0].height}`);
  },
);

/** A layout as `paintSelected` reads what it is drawn in. */
interface DrawnLayout {
  lines: { runs: { span?: { color?: string } }[] }[];
  draw(): void;
}

/** A document painted with its text selected from `start` to `end`, into a
 *  context that records each fill's colour and, for each layout drawn, the
 *  colour it was set in besides its own — how `drawRecolored` sets selected
 *  text in a `::selection`'s colour: the shadow it was cast in, or the
 *  colours a copy of ntk's layout gives its runs. */
async function paintSelected(source: string, start: number, end?: number) {
  const { node } = await render(source);
  const el = view(node);
  const tree = (el as unknown as { _tree: never })._tree as {
    root: LaidBox & {
      lines: { texts: { layout: DrawnLayout }[] }[] | null;
    };
  };
  const state = { fillStyle: null as unknown, shadowColor: '' };
  const fills: string[] = [];
  const casts: string[] = [];
  const patch = (box: typeof tree.root): void => {
    for (const line of box.lines ?? []) {
      for (const text of line.texts) {
        const layout = text.layout;
        const colours = (of: DrawnLayout) =>
          of.lines.flatMap((l) => l.runs.map((r) => r.span?.color ?? ''));
        layout.draw = function (this: DrawnLayout) {
          if (state.shadowColor || this.lines === layout.lines) {
            casts.push(state.shadowColor);
            return;
          }
          const own = new Set(colours(layout));
          casts.push(...colours(this).filter((c) => !own.has(c)));
        };
      }
    }
    for (const child of box.children) patch(child as typeof box);
  };
  patch(tree.root);
  const saved: string[] = [];
  const ctx = {
    set fillStyle(v: unknown) {
      state.fillStyle = v;
    },
    get fillStyle() {
      return state.fillStyle;
    },
    set shadowColor(v: string) {
      state.shadowColor = v;
    },
    get shadowColor() {
      return state.shadowColor;
    },
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    save() {
      saved.push(state.shadowColor);
    },
    restore() {
      state.shadowColor = saved.pop() ?? '';
    },
    beginPath() {},
    rect() {},
    clip() {},
    fillRect() {
      fills.push(String(state.fillStyle));
    },
  };
  const { paintDocument } = await import('../../src/html/paint.js');
  const length = (el as unknown as { _tree: { text: string } })._tree.text
    .length;
  paintDocument(ctx as never, tree as never, {
    originX: 0,
    originY: 0,
    damage: null,
    selection: { start, end: end ?? length },
    selectionColor: '#abcdef',
    imageFor: () => null,
  });
  return { fills, casts };
}

metric('a ::selection colours the band under the text it covers', async () => {
  // CSS Pseudo 4, 3.2: its background under the selected text and its
  // colour for the text, where the palette's highlight was all there was.
  // Along the chain of highlights (3.5), as Chrome draws it: the span has
  // no rule and is its div's, and the paragraph's own rule sets a colour
  // and keeps its div's background. A rule that sets only a colour sets no
  // band (3.6, paired defaults), and text no rule reaches is the palette's
  const { fills, casts } = await paintSelected(
    '<style>body{margin:0}div::selection{background:#ff0000;color:#ffffff}' +
      'p::selection{color:#00aa00}section::selection{color:#0000ff}' +
      'p,section,article{margin:0}</style>' +
      '<div>a <span>b</span><p>c</p></div><section>d</section>' +
      '<article>e</article>',
    0,
  );
  const red = fills.filter((f) => /^(#ff0000|rgb\(255, 0, 0\))$/i.test(f));
  assert.strictEqual(red.length, 2, `the div's line and the p's: ${fills}`);
  assert.strictEqual(
    fills.filter((f) => f === '#abcdef').length,
    1,
    `the article's is the palette's: ${fills}`,
  );
  assert.strictEqual(fills.length, 3, `and the section has none: ${fills}`);
  const cast = (re: RegExp) => casts.some((c) => re.test(c));
  assert.ok(cast(/^(#ffffff|#fff|rgb\(255, 255, 255\))$/i), `white: ${casts}`);
  assert.ok(cast(/^(#00aa00|rgb\(0, 170, 0\))$/i), `green: ${casts}`);
  assert.ok(cast(/^(#0000ff|rgb\(0, 0, 255\))$/i), `blue: ${casts}`);
});

metric(
  "a ::selection whose colours are invalid or reverted leaves the palette's highlight",
  async () => {
    // 3.6, paired defaults: an invalid value is no declaration, and
    // `revert` goes back to the user agent's, which has none, so neither
    // sets a colour or a band (css-pseudo/active-selection-053, -054 and
    // selection-background-color-revert); a valid rule over an invalid one
    // still sets its band
    const { fills } = await paintSelected(
      '<style>body{margin:0}p{margin:0}' +
        '#a::selection{color:foo}#b::selection{background-color:bar}' +
        '#c::selection{background-color:#ff0000;background-color:revert}' +
        '#d::selection{background-color:bar}' +
        '#d::selection{background-color:#00ff00}</style>' +
        '<p id="a">a</p><p id="b">b</p><p id="c">c</p><p id="d">d</p>',
      0,
    );
    assert.strictEqual(
      fills.filter((f) => f === '#abcdef').length,
      3,
      `a, b and c are the palette's: ${fills}`,
    );
    assert.ok(
      fills.some((f) => /^(#00ff00|rgb\(0, 255, 0\))$/i.test(f)),
      `d is its own: ${fills}`,
    );
    assert.strictEqual(fills.length, 4, `${fills}`);
  },
);

metric(
  "a ::selection's background of currentColor is the highlight's colour",
  async () => {
    // CSS Pseudo 4, 3.6: `currentColor` in a highlight is its own colour,
    // and where no highlight up the chain sets one, the originating
    // element's; a context takes no `currentColor`, which threw from the
    // paint and left the document blank (css-pseudo/highlight-cascade/
    // highlight-currentcolor-root-explicit-default-001). A child whose own
    // rule sets only a colour lights its text in that colour
    const { fills } = await paintSelected(
      '<style>body{margin:0}p{margin:0}' +
        '#a{color:#00ff00}#a::selection{background-color:currentcolor}' +
        '#b::selection{color:#0000ff;background-color:currentColor}' +
        '#c::selection{background:color-mix(in srgb, currentColor, #ffffff)}' +
        '#c{color:#000000}#d{color:#ff0000}' +
        '#d span::selection{color:#00ff00}' +
        '#d::selection{background-color:currentcolor}</style>' +
        '<p id="a">a</p><p id="b">b</p><p id="c">c</p>' +
        '<p id="d"><span>d</span></p>',
      0,
    );
    const is = (re: RegExp) => fills.filter((f) => re.test(f)).length;
    assert.strictEqual(is(/^(#00ff00|rgb\(0, 255, 0\))$/i), 2, `${fills}`);
    assert.strictEqual(is(/^(#0000ff|rgb\(0, 0, 255\))$/i), 1, `${fills}`);
    assert.strictEqual(is(/^(#808080|rgb\(128, 128, 128\))$/i), 1, `${fills}`);
    assert.ok(!fills.some((f) => /currentcolor/i.test(f)), `${fills}`);
  },
);

metric(
  'text no ::selection reaches is drawn once, in its own colours',
  async () => {
    // a document with no rule for one asks nothing: no clip, no cast
    const { fills, casts } = await paintSelected(
      '<style>body{margin:0}</style><p>plain text</p>',
      0,
    );
    assert.deepStrictEqual(fills, ['#abcdef'], 'the palette band');
    assert.deepStrictEqual(casts, [''], 'one draw, cast in nothing');
  },
);

metric(
  "what a page selects of a drawing's text is painted in its ::selection's fill",
  async () => {
    // a drawing's text is in no line of the document's, so the selection's
    // places in the text said nothing of it, and it was drawn as it was
    // (css-pseudo/svg-text-selection-002, -fill-only, textpath-selection-011)
    const page = await scriptedPage(
      '<style>::selection{background-color:transparent}text::selection{color:#00ff00}</style>' +
        '<svg width="100" height="40"><text id="t" x="0" y="30" fill="#ff0000" font-size="40">WW</text></svg>' +
        '<script>getSelection().selectAllChildren(document.getElementById("t"));' +
        'console.log("selected");</script>',
    );
    await page.until('selected');
    const colours = async () => {
      const data = await pixelsIn(page.result.ctx, {
        x: 0,
        y: 0,
        width: 100,
        height: 40,
      });
      let red = 0;
      let green = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] > 200 && data[i + 1] < 60) red += 1;
        if (data[i + 1] > 200 && data[i] < 60) green += 1;
      }
      return { red, green };
    };
    let seen = await colours();
    for (let tries = 0; tries < 50 && !(seen.green && !seen.red); tries += 1) {
      await new Promise((go) => setTimeout(go, 20));
      seen = await colours();
    }
    assert.ok(seen.green > 0, `green glyphs: ${JSON.stringify(seen)}`);
    assert.strictEqual(seen.red, 0, 'no red');
  },
);

metric(
  "a ::selection's shadow is cast under the one a drawing's text has of its own",
  async () => {
    // only the text's own was drawn (css-pseudo/svg-text-selection-shadow)
    const page = await scriptedPage(
      '<style>::selection{background-color:transparent}' +
        'text{text-shadow:0 20px #0000ff}' +
        'text::selection{text-shadow:0 20px #ff0000,0 40px #00ff00}</style>' +
        '<svg width="100" height="80"><text id="t" x="0" y="20" font-size="20">W<tspan>W</tspan></text></svg>' +
        '<script>getSelection().selectAllChildren(document.getElementById("t"));' +
        'console.log("selected");</script>',
    );
    await page.until('selected');
    const colours = async () => {
      const data = await pixelsIn(page.result.ctx, {
        x: 0,
        y: 0,
        width: 100,
        height: 80,
      });
      const seen = { red: 0, green: 0, blue: 0 };
      for (let i = 0; i < data.length; i += 4) {
        const [r, g, b] = data.subarray(i, i + 3);
        if (r > 200 && g < 60 && b < 60) seen.red += 1;
        if (g > 200 && r < 60 && b < 60) seen.green += 1;
        if (b > 200 && r < 60 && g < 60) seen.blue += 1;
      }
      return seen;
    };
    let seen = await colours();
    for (let tries = 0; tries < 50 && !seen.green; tries += 1) {
      await new Promise((go) => setTimeout(go, 20));
      seen = await colours();
    }
    assert.ok(seen.green > 0, `the selection's: ${JSON.stringify(seen)}`);
    assert.ok(seen.blue > 0, `the text's own: ${JSON.stringify(seen)}`);
    assert.strictEqual(seen.red, 0, "the selection's, under the text's own");
  },
);

metric(
  "a drawing's text a page selects once it is painted is painted again, and again as the selection goes",
  async () => {
    // nothing repainted it: core claims what is selected of the document's
    // text, and a drawing's is no part of it
    const page = await scriptedPage(
      '<style>::selection{background-color:transparent}text::selection{color:#00ff00}</style>' +
        '<svg width="100" height="40"><text id="t" x="0" y="30" fill="#ff0000" font-size="40">WW</text></svg>' +
        '<script>addEventListener("mousemove",(e)=>{const s=getSelection();' +
        'if(e.clientY<20)s.selectAllChildren(document.getElementById("t"));' +
        'else s.removeAllRanges();});console.log("ready");</script>',
    );
    await page.until('ready');
    const colours = async (): Promise<string> => {
      const data = await pixelsIn(page.result.ctx, {
        x: 0,
        y: 0,
        width: 100,
        height: 40,
      });
      let red = false;
      let green = false;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] > 200 && data[i + 1] < 60) red = true;
        if (data[i + 1] > 200 && data[i] < 60) green = true;
      }
      return `${red ? 'red' : ''}${green ? 'green' : ''}`;
    };
    const until = async (want: string, why: string): Promise<void> => {
      let seen = await colours();
      for (let tries = 0; tries < 50 && seen !== want; tries += 1) {
        await new Promise((go) => setTimeout(go, 20));
        seen = await colours();
      }
      assert.strictEqual(seen, want, why);
    };
    const find = (n: unknown): DrawnNode | null => {
      if (n instanceof HtmlViewNode) return n as unknown as DrawnNode;
      for (const child of (n as { children?: unknown[] }).children ?? []) {
        const found = find(child);
        if (found) return found;
      }
      return null;
    };
    const doc = find(page.result.windowNode)!;
    const move = (y: number): Promise<void> =>
      act(async () => {
        fireEvent.mouseMove(doc, {
          dx: 50 - (doc.abs.x + doc.abs.width / 2),
          dy: y - (doc.abs.y + doc.abs.height / 2),
        });
      });
    await until('red', 'drawn before anything is selected');
    await move(10);
    await until('green', 'selected');
    await move(30);
    await until('red', 'let go of');
  },
);

metric(
  'a selection a page makes in the task it attaches a shadow root is drawn over what the shadow tree holds',
  async () => {
    // the points are made the document's text where they are drawn, and
    // the shadow tree's was not in it until the page's changes went in:
    // the selection's end fell short by the shadow text, and the text
    // after the host was drawn unselected (selection/shadow-dom/
    // cross-shadow-boundary-2)
    const page = await scriptedPage(
      'Before<div id="host"></div>After<script>' +
        'document.getElementById("host").attachShadow({ mode: "open" }).innerHTML = "Inner";' +
        'getSelection().selectAllChildren(document.body);' +
        'console.log("selected");' +
        '</script>',
    );
    await page.until('selected');
    const find = (n: unknown): DrawnNode | null => {
      const node = n as { kind?: string; children?: unknown[] };
      if (node?.kind === 'htmlview') return node as unknown as DrawnNode;
      for (const c of node?.children ?? []) {
        const f = find(c);
        if (f) return f;
      }
      return null;
    };
    const surface = (
      find(page.result.windowNode) as unknown as {
        parent: DrawnNode;
      }
    ).parent;
    assert.strictEqual(
      surface.selectedText().replace(/\s+/g, ''),
      'BeforeInnerAfter',
    );
  },
);

metric(
  'a point in text a case made longer or shorter is at the letter it is before',
  async () => {
    // it was as many letters into the drawn text as into the node's, so a
    // selection of a Greek capital that loses its tonos took the letter
    // after it (WPT's text-transform-upperlower-106)
    const { node } = await render(
      '<style>p{text-transform:uppercase}</style>' +
        '<p id="el" lang="el">\u03b9\u0308\u0301\u03c1\u03b1</p>' +
        '<p id="de">stra\u00dfe \ufb01n</p>' +
        '<p id="lt" lang="lt">i\u0307\u0303b</p>' +
        '<p id="cap" style="text-transform:capitalize">\u00dfa b</p>' +
        '<p id="low" style="text-transform:lowercase">\u0130B</p>',
    );
    const el = view(node);
    const { _tree: tree } = el as unknown as { _tree: BoxTree };
    const drawn = (id: string, from: number, to: number): string => {
      const text = findById(el.document, id)!.firstChild as Text;
      const at = (offset: number) => unitOfPoint(tree, text, offset);
      for (const offset of [from, to]) {
        // and back again
        const back = pointOfUnit(tree, at(offset), offset > 0);
        assert.equal(back?.node, text, id);
        assert.equal(back?.offset, offset, `${id} ${offset}`);
      }
      return tree.text.slice(at(from), at(to));
    };
    assert.equal(drawn('el', 0, 3), '\u0399\u0308', 'a tonos dropped');
    assert.equal(drawn('el', 3, 4), '\u03a1', 'and the letter after it');
    assert.equal(drawn('de', 4, 5), 'SS');
    assert.equal(drawn('de', 5, 6), 'E');
    assert.equal(drawn('de', 7, 8), 'FI');
    assert.equal(drawn('de', 8, 9), 'N');
    assert.equal(drawn('lt', 0, 3), 'I\u0303', 'a dot dropped');
    assert.equal(drawn('lt', 3, 4), 'B');
    assert.equal(drawn('cap', 0, 1), 'Ss');
    assert.equal(drawn('cap', 1, 2), 'a');
    assert.equal(drawn('low', 0, 1), 'i\u0307');
    assert.equal(drawn('low', 1, 2), 'b');
  },
);

metric(
  'a selection from one tree into another keeps its two points in its composed range, and its range collapses at the second',
  async () => {
    // Selection API's composed range: setBaseAndExtent across shadow
    // trees, which was refused, collapses the range at the later point
    // and keeps both for getComposedRanges, which takes a point in a
    // shadow tree not handed in to its host's tree; a removal of a host
    // moves a point in its shadow tree to where the host was
    // (selection/shadow-dom/tentative/Selection-getComposedRanges-*)
    const page = await scriptedPage(
      '<div id="c">a<div id="h1"></div>b<div id="h2"></div>e</div><script>' +
        'var c = document.getElementById("c"), s = getSelection(), r = [];' +
        'var one = document.getElementById("h1").attachShadow({ mode: "closed" });' +
        'one.innerHTML = "first";' +
        'var two = document.getElementById("h2").attachShadow({ mode: "open" });' +
        'two.innerHTML = "second";' +
        'function at(n, o) { return (n === c ? "c" : n.nodeType === 3 ? n.data : n === one ? "one" : "?") + ":" + o; }' +
        's.setBaseAndExtent(two.firstChild, 3, one.firstChild, 2);' +
        'var live = s.getRangeAt(0);' +
        'r.push(s.isCollapsed, s.direction, at(live.startContainer, live.startOffset));' +
        'var all = s.getComposedRanges()[0];' +
        'r.push(at(all.startContainer, all.startOffset), at(all.endContainer, all.endOffset));' +
        'var some = s.getComposedRanges({ shadowRoots: [one, two] })[0];' +
        'r.push(at(some.startContainer, some.startOffset), at(some.endContainer, some.endOffset));' +
        'try { s.getComposedRanges({ shadowRoots: [c] }); } catch (e) { r.push(e.name); }' +
        'document.getElementById("h1").remove();' +
        'var after = s.getComposedRanges({ shadowRoots: [two] })[0];' +
        'r.push(at(after.startContainer, after.startOffset), at(after.endContainer, after.endOffset));' +
        'console.log("composed " + r.join(" "));' +
        '</script>',
    );
    assert.strictEqual(
      await page.until('composed'),
      'true backward second:3 c:1 c:4 first:2 second:3 TypeError c:1 second:3',
    );
  },
);

metric(
  'a selection from the document into a shadow tree is drawn over the text the flat tree has between them',
  async () => {
    // a DOM point is placed in the drawn text by a walk of the flat tree:
    // into a host's shadow tree, where the light tree's walk went past it
    // (selection/shadow-dom/cross-shadow-boundary-select-document)
    const page = await scriptedPage(
      '<div id="h"><template shadowrootmode="open">CONTENT</template></div><script>' +
        'var root = document.getElementById("h").shadowRoot;' +
        'getSelection().setBaseAndExtent(document, 0, root.firstChild, 2);' +
        'console.log("selected");' +
        '</script>',
    );
    await page.until('selected');
    const find = (n: unknown): DrawnNode | null => {
      const node = n as { kind?: string; children?: unknown[] };
      if (node?.kind === 'htmlview') return node as unknown as DrawnNode;
      for (const c of node?.children ?? []) {
        const f = find(c);
        if (f) return f;
      }
      return null;
    };
    const surface = (
      find(page.result.windowNode) as unknown as {
        parent: DrawnNode;
      }
    ).parent;
    assert.strictEqual(surface.selectedText(), 'CO');
  },
);

metric(
  'Selection.modify by a line goes down and up through a table, a flex column and a grid, to the same place across',
  async () => {
    // a line goes to the nearest line below or above whatever box holds
    // it, a caption and a cell as much as a paragraph, as an arrow key
    // moves a caret (selection-modify-across-*-table, modify-line-*):
    // `modify` moved nothing by a line, and never left the paragraph
    const page = await scriptedPage(
      '<style>caption{text-align:left}</style>' +
        '<div style="font: 16px/20px monospace">' +
        '<p id="a">alpha</p>' +
        '<table><caption>caption</caption><tr><td>cell</td></tr></table>' +
        '<div style="display:flex;flex-direction:column">' +
        '<p id="f1">One</p><p id="f2">Two</p></div>' +
        '<div style="display:grid"><p id="g1">Six</p><p id="g2">Ten</p></div>' +
        '</div><script>' +
        'var s = getSelection(), r = [];' +
        'function at() { var n = s.focusNode; return (n.nodeType === 3 ? n.data : n.id) + ":" + s.focusOffset; }' +
        's.collapse(document.getElementById("a").firstChild, 2);' +
        'for (var i = 0; i < 4; i++) { s.modify("move", "forward", "line"); r.push(at()); }' +
        's.modify("extend", "forward", "line"); r.push(at(), s.isCollapsed);' +
        's.modify("move", "backward", "line"); r.push(at());' +
        's.collapse(document.getElementById("g2").firstChild, 1);' +
        's.modify("move", "backward", "line"); r.push(at());' +
        'console.log("moves " + r.join(" "));' +
        '</script>',
    );
    assert.strictEqual(
      await page.until('moves'),
      'caption:2 cell:2 One:2 Two:2 Six:2 false Two:2 Six:1',
    );
  },
);

metric(
  "Selection.modify by a line's boundary goes to where the line begins or ends, and never out of the editing host the focus is in",
  async () => {
    // an inline editing host on a line of other text stops a move at its
    // edges, by a word as by a line's boundary (contenteditable/modify):
    // a word went on into the next block's text, out of the host
    const page = await scriptedPage(
      '<div style="font: 16px/20px monospace">' +
        '<div contenteditable id="host">Editable</div><div>Next</div>' +
        '<p id="p">Before: <span contenteditable id="i">inside</span>: after</p>' +
        '<p id="q">one two three</p>' +
        '</div><script>' +
        'var s = getSelection(), r = [];' +
        'function at() { var n = s.focusNode; return (n.nodeType === 3 ? n.data : n.id) + ":" + s.focusOffset; }' +
        'var host = document.getElementById("host");' +
        's.collapse(host, 0);' +
        's.modify("extend", "forward", "word"); s.modify("extend", "forward", "word"); r.push(at());' +
        'var i = document.getElementById("i").firstChild;' +
        's.collapse(i, 2); s.modify("move", "forward", "lineboundary"); r.push(at());' +
        's.collapse(i, 2); s.modify("move", "backward", "lineboundary"); r.push(at());' +
        'var q = document.getElementById("q").firstChild;' +
        's.collapse(q, 5); s.modify("move", "forward", "lineboundary"); r.push(at());' +
        's.collapse(q, 5); s.modify("move", "backward", "lineboundary"); r.push(at());' +
        // to the left is the end of a line in a block that runs right to
        // left, its `dir` set in the same task (bidi/modify)
        'var p = document.getElementById("q"); p.dir = "rtl";' +
        's.collapse(q, 5); s.modify("move", "left", "lineboundary"); r.push(at());' +
        'console.log("edges " + r.join(" "));' +
        '</script>',
    );
    assert.strictEqual(
      await page.until('edges'),
      'Editable:8 inside:6 inside:0 one two three:13 one two three:0 one two three:13',
    );
  },
);

metric(
  'Selection.modify to the left and the right goes by the letters as they are drawn, and past a line’s end on through the text',
  async () => {
    // it went by the block's direction: left was back in every block that
    // runs left to right, its Hebrew too, and on in one that runs the other
    // way, its English too (WPT's selection/bidi/modify-move-by-character)
    const page = await scriptedPage(
      '<div style="font: 16px/20px monospace">' +
        '<p id="a">ab \u05d0\u05d1\u05d2 cd</p>' +
        '<p id="b" dir="rtl">one</p><p id="c" dir="rtl">\u05d0\u05d1</p>' +
        '</div><script>' +
        'var s = getSelection(), r = [];' +
        'function walk(id, from, way, times) {' +
        ' s.collapse(document.getElementById(id).firstChild, from); var out = [];' +
        ' while (times--) { s.modify("move", way, "character");' +
        '  out.push((s.focusNode.parentNode.id === id ? "" : s.focusNode.parentNode.id) + s.focusOffset); }' +
        ' r.push(out.join(" ")); }' +
        'walk("a", 0, "right", 9); walk("a", 9, "left", 9);' +
        'walk("b", 0, "right", 3); walk("b", 3, "left", 3);' +
        'walk("c", 2, "right", 3); walk("c", 0, "left", 2);' +
        'console.log("turned " + r.join(", "));' +
        '</script>',
    );
    assert.strictEqual(
      await page.until('turned'),
      '1 2 3 5 4 6 7 8 9, 8 7 6 4 5 3 2 1 0, 1 2 3, 2 1 0, 1 0 b3, 1 2',
    );
  },
);

metric(
  'Selection.modify by a line passes generated content over, and before a <br> after a text’s own line feed is in that text',
  async () => {
    // a list whose markers are its items' ::before had nowhere in it for a
    // caret to go down to (WPT's selection/caret/move-around-generated-content),
    // and after a line feed a <pre> has of its own a caret was before the
    // <br> (selection/modify)
    const page = await scriptedPage(
      '<style>li { list-style: none } ul { margin: 0; padding: 0 }' +
        ' li::before { content: "*\\00a0"; display: inline-block }</style>' +
        '<div style="font: 16px/20px monospace">' +
        '<p id="a">abcdefgh</p><ul><li>one</li><li><br></li><li>three</li></ul>' +
        '<pre id="pre">foo\n<br>\nbar</pre>' +
        '<div contenteditable id="h"><p><br></p><p><i contenteditable="false">no</i>b</p></div>' +
        '</div><script>' +
        'var s = getSelection(), r = [];' +
        'function at() { var n = s.focusNode; return (n.nodeType === 3 ? JSON.stringify(n.data) : n.nodeName) + ":" + s.focusOffset; }' +
        's.collapse(document.getElementById("a").firstChild, 0);' +
        'for (var i = 0; i < 3; i++) { s.modify("move", "forward", "line"); r.push(at()); }' +
        's.collapse(document.getElementById("pre"), 2);' +
        's.modify("move", "backward", "character"); r.push(at());' +
        // and from in a <br>, where a page may put it, before what is not
        // editable and then after it, as one thing
        // (caret/move-around-contenteditable-false)
        's.collapse(document.querySelector("#h br"), 0);' +
        'for (i = 0; i < 2; i++) { s.modify("move", "forward", "character"); r.push(at()); }' +
        'console.log("past " + r.join(" "));' +
        '</script>',
    );
    assert.strictEqual(
      await page.until('past'),
      '"one":0 LI:0 "three":0 "foo\\n":4 P:0 "b":0',
    );
  },
);

metric(
  'Selection.modify stops a word at the end of its block, puts a letter past a block at the next one, and a press or a move past the end of a wrapped line stays on it',
  async () => {
    // two blocks' texts meet with nothing between them, so `abc` and `def`
    // were one word, and a wrapped line's end one place with the next's
    // start (editing/whitespaces/forwarddelete-chars-following-collapsible-
    // white-space, editing/run/caret-navigation-around-line-break)
    const page = await scriptedPage(
      '<div style="font: 16px/20px monospace">' +
        '<p id="a" style="margin:0">abc</p><p id="b" style="margin:0">def</p>' +
        '<p id="w" style="margin:0;width:5.5ch;overflow-wrap:break-word">line1<span></span>line2</p>' +
        '<p id="z" style="margin:0">x<br><br>y</p>' +
        '</div><script>' +
        'var s = getSelection(), r = [];' +
        'function at() { var n = s.focusNode; return (n.nodeType === 3 ? n.data : n.id) + ":" + s.focusOffset; }' +
        'function go(n, o, way, unit) { s.collapse(n, o); s.modify("move", way, unit); r.push(at()); }' +
        'var a = document.getElementById("a").firstChild, b = document.getElementById("b").firstChild;' +
        'var w = document.getElementById("w"), z = document.getElementById("z");' +
        'go(a, 0, "forward", "word"); go(b, 3, "backward", "word");' +
        'go(a, 3, "forward", "character"); go(b, 0, "backward", "character");' +
        'go(w.firstChild, 5, "forward", "line"); go(w.lastChild, 5, "backward", "line");' +
        'go(z.firstChild, 1, "forward", "character"); go(z.lastChild, 0, "backward", "line");' +
        'go(z.firstChild, 0, "forward", "lineboundary");' +
        'var box = w.getBoundingClientRect();' +
        'var p = document.caretPositionFromPoint(box.right - 1, box.top + 10);' +
        'r.push(p.offsetNode.data + ":" + p.offset);' +
        'console.log("stops " + r.join(" "));' +
        '</script>',
    );
    assert.strictEqual(
      await page.until('stops'),
      'abc:3 def:0 def:0 abc:3 line2:5 line1:5 z:2 z:2 x:1 line1:5',
    );
  },
);

metric(
  'Selection.modify by a line goes the way a vertical block stacks its lines, and by a paragraph past a break or out of a block',
  async () => {
    // a `vertical-lr` frame is laid out from the bottom up and put back,
    // so a line on is a line up in its numbers; and a line's start is its
    // first letter, past the white space collapsed before it, as Blink
    // and Gecko answer (caret-position-should-be-correct-while-moveup-
    // movedown); a paragraph goes a line at a time until it is in another
    // (move-paragraph-cross-editing-boundary)
    const page = await scriptedPage(
      '<div style="font: 16px/20px monospace">' +
        '<div id="v" style="writing-mode:vertical-lr;height:100px">\n  one<br>\n  two\n</div>' +
        '<p id="p1">P1</p><p id="p2" style="width:4ch">aaa bbb<br>ccc ddd</p>' +
        '</div><script>' +
        'var s = getSelection(), r = [];' +
        'function at() { var n = s.focusNode; return n.data.trim() + ":" + s.focusOffset; }' +
        'var v = document.getElementById("v");' +
        's.collapse(v.childNodes[0], 4); s.modify("move", "forward", "line"); r.push(at());' +
        's.modify("move", "backward", "line"); r.push(at());' +
        'var p2 = document.getElementById("p2");' +
        's.collapse(p2.lastChild, 7); s.modify("move", "backward", "paragraph"); r.push(at());' +
        's.modify("move", "backward", "paragraph"); r.push(at());' +
        's.collapse(document.getElementById("p1").firstChild, 0);' +
        's.modify("move", "forward", "paragraph"); r.push(at());' +
        'console.log("ways " + r.join(" "));' +
        '</script>',
    );
    assert.strictEqual(
      await page.until('ways'),
      // after the first letter of "\n  one" is 4 into it, and of `two`
      'two:4 one:4 aaa bbb:7 P1:2 aaa bbb:0',
    );
  },
);

metric(
  'on an engine whose layout is no ntk one, a ::selection colours its text by laying it out again in runs of its colour, and casts nothing',
  async () => {
    // CoreText's layouts on macOS cannot be cut a glyph at a time
    // (`inColours`), and the text was cast in the colour as a hard shadow
    // clipped to the bands: `color: transparent` cast nothing and left the
    // glyphs, a glyph hanging past a band was cut, and its edges were not
    // the text's in a span of the colour (WPT's custom-highlight-painting
    // and selection reftests on macOS). Here ntk's layouts are stood in for
    // by copies that are no ntk layouts.
    const { node } = await render(
      '<style>body{margin:0}div::selection{color:#00aa00}</style>' +
        '<div>abc def</div>',
    );
    const el = view(node);
    type T = {
      lines: { texts: { layout: object }[] }[] | null;
      children: T[];
    };
    const tree = (el as unknown as { _tree: { root: T; text: string } })._tree;
    const asked: { from: number; to: number; color: string }[][] = [];
    const drawn: string[] = [];
    const foreign = (b: T): void => {
      for (const line of b.lines ?? []) {
        for (const text of line.texts) {
          text.layout = {
            ...cocoaShapedLayout(text.layout as ShapedLayout),
            draw: () => drawn.push('own'),
          };
        }
      }
      b.children.forEach(foreign);
    };
    foreign(tree.root);
    let casts = 0;
    const ctx = {
      fillStyle: '' as unknown,
      set shadowColor(v: string) {
        if (v) casts += 1;
      },
      shadowBlur: 0,
      shadowOffsetX: 0,
      shadowOffsetY: 0,
      save() {},
      restore() {},
      beginPath() {},
      rect() {},
      clip() {},
      fillRect() {},
    };
    const { paintDocument } = await import('../../src/html/paint.js');
    paintDocument(ctx as never, tree as never, {
      originX: 0,
      originY: 0,
      damage: null,
      selection: { start: 1, end: 5 },
      selectionColor: '#abcdef',
      imageFor: () => null,
      recolour: (_, stretches) => {
        asked.push([...stretches]);
        return { draw: () => drawn.push('recoloured') } as never;
      },
    });
    assert.strictEqual(asked.length, 1, JSON.stringify(asked));
    assert.deepStrictEqual(
      asked[0].map((s) => [s.from, s.to]),
      [[1, 5]],
    );
    assert.match(asked[0][0].color, /^(#00aa00|rgb\(0, 170, 0\))$/i);
    assert.deepStrictEqual(drawn, ['recoloured']);
    assert.strictEqual(casts, 0, 'no shadow cast');
  },
);

metric(
  'a layout recoloured for a highlight is its own runs cut where the colour changes, laid out as it was',
  async () => {
    const { node } = await render('<div style="color:#000000">abc def</div>');
    const el = view(node);
    type L = {
      lines: {
        start: number;
        end: number;
        runs: { span?: { color?: string; text: string } }[];
      }[];
    };
    const tree = (
      el as unknown as {
        _tree: {
          root: {
            lines: { texts: { layout: L }[] }[] | null;
            children: never[];
          };
        };
      }
    )._tree;
    let layout: L | null = null;
    const find = (b: {
      lines: { texts: { layout: L }[] }[] | null;
      children: never[];
    }): void => {
      for (const line of b.lines ?? [])
        for (const t of line.texts) layout ??= t.layout;
      b.children.forEach(find);
    };
    find(tree.root);
    const recolour = (
      el as unknown as {
        _recolour(
          l: L,
          s: { from: number; to: number; color: string }[],
        ): L | null;
      }
    )._recolour;
    const again = recolour(layout!, [
      { from: 1, to: 5, color: '#00aa00' },
      { from: 3, to: 4, color: 'transparent' },
    ])!;
    assert.ok(again, 'laid out again');
    const runs = again.lines.flatMap((l) =>
      l.runs.map((r) => [r.span?.text, r.span?.color]),
    );
    assert.deepStrictEqual(runs.map(([text]) => text).join(''), 'abc def');
    const colourOf = (piece: string) =>
      runs.find(([text]) => text === piece)?.[1];
    assert.strictEqual(colourOf('a'), '#000000');
    assert.strictEqual(colourOf('bc'), '#00aa00');
    assert.strictEqual(colourOf(' '), 'transparent');
    assert.strictEqual(colourOf('d'), '#00aa00');
    assert.strictEqual(colourOf('ef'), '#000000');
    assert.deepStrictEqual(
      again.lines.map((l) => [l.start, l.end]),
      layout!.lines.map((l) => [l.start, l.end]),
    );
    // and nothing to change is no new layout
    assert.strictEqual(
      recolour(layout!, [{ from: 1, to: 2, color: '#000000' }]),
      null,
    );
  },
);

metric(
  'a caret from a point is where a press there puts it: in a text field, at a media element, a canvas or a shape, and out of a shadow tree no root asked for holds',
  async () => {
    // CSSOM View 6, caretPositionFromPoint: a document with no viewport has
    // none; what is hit decides before the text nearest the point does;
    // and a position inside a shadow tree is its host's place in the
    // host's parent, but where the tree holds a root the page names (WPT's
    // css/cssom/caretPositionFromPoint*, caretRangeFromPoint* and
    // shadow-dom/Document-caretPositionFromPoint)
    const page = await scriptedPage(
      '<div id="c" style="font: 10px monospace"><canvas width="30" height="10"></canvas>' +
        '<svg width="30" height="10"><rect id="r" width="30" height="10"/></svg>' +
        '<video width="30" height="10"></video>' +
        '<textarea style="display:block;width:120px;height:30px;font:10px monospace;padding:0;border:0">ABCDE</textarea>' +
        '<div id="h"></div></div><script>' +
        'const h = document.getElementById("h");' +
        'const root = h.attachShadow({ mode: "open" });' +
        'root.innerHTML = "<span>hello</span>";' +
        'const at = (p) => p && [p.offsetNode.nodeName, p.offset];' +
        'const pos = (x, y, o) => at(document.caretPositionFromPoint(x, y, o));' +
        'const range = (x, y) => { const r = document.caretRangeFromPoint(x, y); return r && [r.startContainer.nodeName, r.startOffset]; };' +
        'const box = (sel) => document.querySelector(sel).getBoundingClientRect();' +
        'const mid = (b) => [b.left + b.width / 2, b.top + b.height / 2];' +
        'onload = async () => { try {' +
        '  const other = document.implementation.createHTMLDocument("");' +
        '  const ta = box("textarea");' +
        '  for (let i = 0; i < 100 && pos(ta.left + 60, ta.bottom - 5)[1] !== 5; i++) await new Promise((r) => setTimeout(r, 20));' +
        '  const s = root.querySelector("span").getBoundingClientRect();' +
        '  let threw = "none"; try { document.caretPositionFromPoint(5, 5, "foo"); } catch (e) { threw = e.name; }' +
        '  console.log("caret " + JSON.stringify([' +
        '    other.caretPositionFromPoint(0, 0), other.caretRangeFromPoint(0, 0),' +
        '    pos(...mid(box("canvas"))), range(...mid(box("canvas"))),' +
        '    pos(...mid(box("rect"))), pos(...mid(box("video"))),' +
        '    pos(ta.left + 60, ta.bottom - 5), pos(ta.left + 1, ta.top + 4), range(ta.left + 60, ta.bottom - 5),' +
        '    pos(s.left + 1, s.top + s.height / 2), pos(s.left + 1, s.top + s.height / 2, { shadowRoots: [root] }),' +
        '    threw,' +
        '  ]));' +
        '} catch (e) { console.log("caret " + JSON.stringify(String(e))); } };' +
        '</script>',
    );
    assert.deepStrictEqual(JSON.parse(await page.until('caret')), [
      null,
      null,
      ['CANVAS', 0],
      ['CANVAS', 0],
      ['rect', 0],
      ['DIV', 2],
      ['TEXTAREA', 5],
      ['TEXTAREA', 0],
      ['TEXTAREA', 0],
      ['DIV', 4],
      ['#text', 0],
      'TypeError',
    ]);
    page.result.unmount();
  },
);

metric(
  'a caret from a point in a text area just put in is where its lines put it, before any widget answers',
  async () => {
    // a script that puts a text area in and asks in the same task finds it
    // laid out and no widget over it, which answered offset 0 wherever the
    // point was (WPT's shadow-dom/Document-caretPositionFromPoint). What it
    // answers then is what the widget answers once it is mounted, at the
    // same points, whichever fonts set the text: each point is inside a
    // character, measured by a span in the text area's font
    const page = await scriptedPage(
      '<style>textarea, #m { font: 20px/1 monospace; border: none; padding: 0 }</style>' +
        '<span id="m">0000000000</span>' +
        '<div id="c"></div><div style="height:300px"></div><script>' +
        'const c = document.getElementById("c");' +
        'const ch = document.getElementById("m").getBoundingClientRect().width / 10;' +
        'const at = (p) => p && [p.offsetNode.nodeName, p.offset];' +
        'onload = async () => { await new Promise((go) => setTimeout(go, 100));' +
        '  c.innerHTML = "<textarea rows=3 cols=4>12345678\\n901234567890</textarea>";' +
        '  const r = c.firstChild.getBoundingClientRect();' +
        '  const line = r.height / 3;' +
        '  const ask = () => [' +
        '    at(document.caretPositionFromPoint(r.left + ch * 0.2, r.top + line * 1.5)),' +
        '    at(document.caretPositionFromPoint(r.left + ch * 1.2, r.bottom - line / 2)),' +
        '  ];' +
        '  const before = ask();' +
        '  await new Promise((go) => setTimeout(go, 500));' +
        '  console.log("caret " + JSON.stringify([before, ask()])); };' +
        '</script>',
    );
    const [before, after] = JSON.parse(await page.until('caret'));
    // the widget's own answers are past the first row, and the second past
    // the first
    assert.ok(
      after[0][1] > 0 && after[1][1] > after[0][1],
      JSON.stringify(after),
    );
    assert.deepStrictEqual(before, after);
    page.result.unmount();
  },
);

metric(
  'a press on a button starts no selection, and one on text beside it does',
  async () => {
    // Blink starts none from a button, and leaves the selection where it was
    // (WPT's user-select-button and inert-with-fullscreen-element)
    const { node } = await render(
      '<p style="margin:0">some text</p><button id="b">press</button>',
      400,
    );
    const el = view(node);
    const b = boxOf(el, 'b');
    const at = (x: number, y: number) =>
      el.startsSelectionAt(el.abs.x + x, el.abs.y + y);
    assert.strictEqual(at(b.x + b.width / 2, b.y + b.height / 2), false);
    assert.strictEqual(at(10, 8), true);
  },
);

metric(
  "a frame's selection reads as the text its view draws, leaving out what a modal dialog makes inert",
  async () => {
    // Selection.toString() asked the view only for the page's own document,
    // so a frame's read its range's raw text, inert text and all
    // (WPT's inertness-with-modal-dialogs-and-iframes)
    const page = await scriptedPage(
      '<iframe id="f" srcdoc="<div id=w>(outer)<dialog id=d>(dialog)</dialog></div>"></iframe>' +
        '<script>f.onload = () => {' +
        '  const w = f.contentWindow, s = w.getSelection();' +
        '  w.d.showModal(); s.selectAllChildren(w.w);' +
        '  console.log("R " + JSON.stringify(s.toString().trim()));' +
        '};</script>',
    );
    assert.strictEqual(await page.until('R'), '"(dialog)"');
  },
);

test("a range has a rectangle for each text it is in, one after another on a line among them, and a square corner's path starts where the sides meet", async () => {
  // WPT's cssom-view/range-client-rects-surrogate-indexing and
  // css/motion/offset-path-coord-box-corner-shape
  const page = await scriptedPage(
    '<p><b id="a">ab</b><b id="b">cd</b></p>' +
      '<div style="position:absolute;top:40px;left:0;width:100px;height:100px;' +
      'border-radius:50px;corner-shape:square"><div id="t" style="width:10px;' +
      'height:10px;position:relative;offset:border-box 12.5% 0deg"></div></div>' +
      '<script>onload = function () { var r = document.createRange();' +
      ' r.setStart(a.firstChild, 1); r.setEnd(b.firstChild, 1);' +
      ' var q = r.getClientRects(), t = document.getElementById("t");' +
      ' console.log("is " + [q.length, Math.abs(q[1].left - b.getBoundingClientRect().left) < 1,' +
      '  t.getBoundingClientRect().x, t.getBoundingClientRect().y]) }</script>',
  );
  assert.equal(await page.until('is'), '2,true,45,35');
});
