// <Html> — `text-autospace` and `text-autospace-size` (CSS Text 4, 6.4):
// room between an ideograph and a letter or a numeral of another script.
// WPT's `css/css-text/text-autospace/` holds the rest.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { act, cleanup } from 'react-x11/test';

import { findById, linesOf, metric, render, view } from './harness.js';

afterEach(cleanup);

test('text-autospace and its size read back as they compute, and are inherited', async () => {
  const { node } = await render(
    '<div id="a" style="text-autospace:insert punctuation ideograph-alpha;text-autospace-size:0.25"><p id="b"></p></div>' +
      '<div id="c" style="text-autospace:no-autospace;text-autospace:normal ideograph-alpha"></div>' +
      '<div id="d" style="text-autospace:auto"></div>',
  );
  const el = view(node);
  const read = (id: string, name: string) =>
    el.computedStyle(findById(el.document, id)!)![name];
  assert.equal(
    read('a', 'text-autospace'),
    'ideograph-alpha punctuation insert',
  );
  assert.equal(read('a', 'text-autospace-size'), '0.25');
  assert.equal(
    read('b', 'text-autospace'),
    'ideograph-alpha punctuation insert',
  );
  assert.equal(read('b', 'text-autospace-size'), '0.25', 'inherited');
  assert.equal(
    read('c', 'text-autospace'),
    'no-autospace',
    'normal and a class is no value',
  );
  assert.equal(read('d', 'text-autospace'), 'auto');
});

metric(
  'the room after an ideograph or a letter is after its marks and its variation selector too',
  async () => {
    // the room went on the mark alone, which the engine puts no spacing
    // after, and was lost wherever a mark or a selector followed the base
    const { node } = await render(
      '<style>body{margin:0} p{font:40px/1 monospace;margin:0}</style>' +
        '<p>国\u0301<span id="mark">X</span></p>' +
        '<p style="text-autospace:no-autospace">国\u0301<span id="mark-off">X</span></p>' +
        '<p>国\ufe00<span id="vs">X</span></p>' +
        '<p style="text-autospace:no-autospace">国\ufe00<span id="vs-off">X</span></p>',
    );
    const el = view(node);
    await act();
    const x = (id: string) => el.elementRect(findById(el.document, id)!)!.x;
    const near = (a: number, b: number) => Math.abs(a - b) < 0.5;
    assert.ok(
      near(x('mark') - x('mark-off'), 5),
      `${x('mark')} - ${x('mark-off')}`,
    );
    assert.ok(near(x('vs') - x('vs-off'), 5), `${x('vs')} - ${x('vs-off')}`);
  },
);

metric(
  'an eighth of an em goes between an ideograph and a letter or a numeral, and nowhere else',
  async () => {
    const { node } = await render(
      '<style>body{margin:0} p{font:40px/1 monospace;margin:0}</style>' +
        '<p>国<span id="on">X</span></p>' +
        '<p style="text-autospace:no-autospace">国<span id="off">X</span></p>' +
        '<p>X<span id="after">国</span></p>' +
        '<p style="text-autospace:ideograph-alpha">国<span id="digit">1</span></p>' +
        '<p style="text-autospace:ideograph-numeric">国<span id="num">1</span></p>' +
        '<p style="text-autospace-size:0.5">国<span id="half">X</span></p>' +
        '<p>。<span id="punct">X</span></p>' +
        '<p style="text-autospace:no-autospace">。<span id="punct-off">X</span></p>',
    );
    const el = view(node);
    await act();
    const x = (id: string) => el.elementRect(findById(el.document, id)!)!.x;
    const near = (a: number, b: number) => Math.abs(a - b) < 0.5;
    assert.ok(near(x('on') - x('off'), 5), `${x('on')} - ${x('off')}`);
    // and after a letter, before the ideograph
    const letter = el.elementRect(findById(el.document, 'off')!)!.width;
    assert.ok(near(x('after'), letter + 5), `${x('after')} for ${letter + 5}`);
    // a class not asked for gets none
    assert.ok(near(x('digit'), x('off')), `${x('digit')}`);
    assert.ok(near(x('num'), x('on')), `${x('num')}`);
    assert.ok(near(x('half') - x('off'), 20), `${x('half')}`);
    // punctuation is no ideograph
    assert.ok(near(x('punct'), x('punct-off')), `${x('punct')}`);
  },
);

metric(
  'the room is within a line: none is left at the end of one that ends there',
  async () => {
    // it was counted in the line, so an ideograph that fits went to the
    // next, and a box as narrow as its widest word was that much wider
    // (WPT's text-autospace-break-001, word-break-keep-all-011)
    const { node } = await render(
      '<style>body{margin:0}p{font:40px/1 monospace;margin:0}' +
        '.min{width:min-content}</style>' +
        '<div id="room" style="font:40px/1 monospace;float:left">国国</div>' +
        '<p class="min" id="spaced">国X</p>' +
        '<p class="min" id="plain" style="text-autospace:no-autospace">国X</p>',
    );
    const el = view(node);
    await act();
    const rect = (id: string) => el.elementRect(findById(el.document, id)!)!;
    assert.ok(
      Math.abs(rect('spaced').width - rect('plain').width) < 0.1,
      `${rect('spaced').width}, not ${rect('plain').width}`,
    );
    const two = rect('room').width;
    cleanup();
    const narrow = await render(
      '<style>body{margin:0}p{font:40px/1 monospace;margin:0}</style>' +
        `<p id="p" style="width:${two + 1}px">国国X国</p>`,
    );
    const at = view(narrow.node);
    const [first] = linesOf(at, 'p');
    assert.equal(first.textEnd - first.textStart, 2, 'two on the first line');
    assert.ok(Math.abs(first.width - two) < 0.1, `${first.width}`);
  },
);

metric(
  "a ::first-line's text is spaced in the line's ems, not the block's",
  async () => {
    // the room is an eighth of the size of the text before the boundary,
    // which on the first line is the pseudo-element's (WPT's
    // text-autospace-first-line-001)
    const { node } = await render(
      '<style>.t{font-size:40px;text-autospace:normal}' +
        '#a::first-line{font-size:200%}#b{font-size:80px}</style>' +
        '<div id="a" class="t">国国XX国<br>国</div>' +
        '<div id="b" class="t">国国XX国</div>',
      1000,
    );
    const el = view(node);
    const a = el.textCaretRect(4)!.x;
    // the second block starts six characters further into the document
    const b = el.textCaretRect(11)!.x;
    assert.ok(Math.abs(a - b) < 0.5, `${a} where ${b}`);
  },
);
