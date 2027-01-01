// <Html> — `hyphens: auto` (CSS Text 3, 5.4): words hyphenated by the
// patterns of their language, which the optional peer `hyphen` has. WPT's
// `css/css-text/hyphens/` holds the rest.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { cleanup } from 'react-x11/test';

import {
  forgetHyphenators,
  hyphenatorFor,
  hyphenLimits,
  hyphenPackage,
  hyphenPlaces,
} from '../../src/html/layout/hyphenation.js';
import {
  boxOf,
  drawnText,
  lineTextsOf,
  linesOf,
  metric,
  render,
  view,
} from './harness.js';

afterEach(cleanup);

const cut = (tag: string, word: string) => {
  const places = hyphenatorFor(tag)?.places(word) ?? [];
  return [0, ...places]
    .map((at, i) => word.slice(at, places[i] ?? word.length))
    .join('-');
};

test("a language is its tag's, in any case, or the nearest one it is of", () => {
  assert.equal(cut('en', 'implementation'), 'im-ple-men-ta-tion');
  assert.equal(cut('EN-us-x-any', 'implementation'), 'im-ple-men-ta-tion');
  assert.equal(cut('De-dE', 'Donaudampfschiff'), 'Do-nau-dampf-schiff');
  // spelled, and hyphenated, as in Britain
  assert.equal(cut('en-AU', 'regulation'), cut('en-GB', 'regulation'));
  assert.ok(hyphenatorFor('sr-Cyrl-RS')?.places('република').length);
  assert.equal(hyphenatorFor(''), null, 'no language');
  assert.equal(hyphenatorFor('tlh'), null, 'no patterns');
  // patterns with a copyleft licence alone, and with none
  for (const tag of ['cs', 'hu', 'hy', 'id', 'lv', 'mk', 'ro']) {
    assert.equal(hyphenatorFor(tag), null, tag);
  }
});

test('a word is as long as hyphenate-limit-chars says, and keeps as many letters on each side', () => {
  const language = hyphenatorFor('en-us')!;
  const split = (value: string, text = 'example') => {
    const limits = hyphenLimits(value, language.after);
    const at = hyphenPlaces(text, () => ({ language, limits }));
    return [0, ...at].map((n, i) => text.slice(n, at[i])).join('-');
  };
  assert.equal(split('auto'), 'ex-am-ple');
  assert.equal(split('8'), 'example');
  assert.equal(split('auto 3 2'), 'exam-ple');
  assert.equal(split('auto 2 4'), 'ex-ample');
  assert.equal(split('auto 5'), 'example');
  // a word with a soft hyphen in it is hyphenated there alone, and what is
  // no letter is in no word
  assert.equal(
    split('auto', 'exam\u00adple example2'),
    'exam\u00adple ex-am-ple2',
  );
  // three letters after the hyphen in English, whatever its patterns say
  assert.equal(split('auto', 'finally'), 'fi-nally');
});

metric(
  'hyphens: auto breaks the words of a known language, with a hyphen on the line and none in the text',
  async () => {
    const { node } = await render(
      '<style>body{margin:0}div{font:32px/1 monospace;width:6.2ch;hyphens:auto}</style>' +
        '<div id="en" lang="en">regulation implementation now</div>' +
        '<div id="none">regulation</div>' +
        '<div id="manual" lang="en" style="hyphens:manual">regulation</div>' +
        '<div id="soft" lang="en">regulat&shy;ion</div>' +
        // a word an element runs through, and one that is not `auto`
        '<div id="part" lang="en">reg<b>ulation</b> <i style="hyphens:none">regulation</i></div>' +
        '<div id="fits" lang="en" style="width:10ch">regulation</div>' +
        // small capitals of more characters than their letter, whose word
        // is broken after them
        '<div id="caps" lang="de" style="font-variant:small-caps;width:130px">Straßenbahn</div>',
      600,
    );
    const el = view(node);
    assert.deepEqual(lineTextsOf(el, 'en'), [
      'regu',
      'lation ',
      'imple',
      'menta',
      'tion ',
      'now',
    ]);
    const [first, second] = linesOf(el, 'en');
    const ch = second.width / 6;
    assert.ok(
      Math.abs(first.width - 5 * ch) < 0.1,
      'four letters and a hyphen',
    );
    assert.deepEqual(lineTextsOf(el, 'none'), ['regulation']);
    assert.deepEqual(lineTextsOf(el, 'manual'), ['regulation']);
    assert.deepEqual(lineTextsOf(el, 'soft'), ['regulat\u00ad', 'ion']);
    assert.deepEqual(lineTextsOf(el, 'part'), [
      'regu',
      'lation ',
      'regulation',
    ]);
    // as wide as its room to the pixel, places to break it or not
    assert.deepEqual(lineTextsOf(el, 'fits'), ['regulation']);
    assert.ok(!/regu\u00ad/.test(drawnText(el)), 'none in the text');
    // the letter after the hyphen starts the next line
    const at = drawnText(el).indexOf('lation');
    const [before] = el.textRangeRects(at - 1, at);
    const [after] = el.textRangeRects(at, at + 1);
    assert.ok(after.y > before.y, 'on the next line');
    assert.ok(Math.abs(after.x - linesOf(el, 'en')[1].x) < 1, 'at its start');
    const caps = drawnText(el).indexOf('bahn');
    const [n] = el.textRangeRects(caps - 1, caps);
    const [b] = el.textRangeRects(caps, caps + 1);
    assert.ok(b.y > n.y, 'and after an SS that is one letter of the text');
    assert.ok(Math.abs(b.x - linesOf(el, 'caps')[1].x) < 1);
  },
);

metric(
  'a justified line opens no gap at the places its words may be hyphenated',
  async () => {
    // WPT's text-align-justify-shy-001, for a soft hyphen the page wrote:
    // ntk took one for a space, and shared the line's room out there too
    const text = 'the engineering of it all';
    const { node } = await render(
      '<style>body{margin:0}div{font:20px monospace;width:22.5ch;text-align:justify}</style>' +
        `<div id="plain" style="text-align:left">${text}</div>` +
        `<div id="auto" lang="en" style="hyphens:auto">${text}</div>` +
        '<div id="soft">the engi&shy;neering of it all</div>',
    );
    const el = view(node);
    const drawn = drawnText(el);
    /** How wide a word is, from its first letter's left to its last's right. */
    const width = (from: number, word: string) => {
      const at = drawn.indexOf(word, from);
      const [first] = el.textRangeRects(at, at + 1);
      const [last] = el.textRangeRects(at + word.length - 1, at + word.length);
      return last.x + last.width - first.x;
    };
    const plain = width(0, 'engineering');
    const auto = drawn.indexOf('the', drawn.indexOf('all'));
    assert.ok(Math.abs(width(auto, 'engineering') - plain) < 0.1, 'auto');
    const soft = drawn.indexOf('the', drawn.indexOf('all', auto));
    assert.ok(Math.abs(width(soft, 'engi\u00adneering') - plain) < 0.1, 'soft');
    // and the line is filled
    const [line] = linesOf(el, 'auto');
    assert.ok(Math.abs(line.width - boxOf(el, 'auto').width) < 0.1);
  },
);

metric('without the package a word is broken nowhere', async (t) => {
  const { load } = hyphenPackage;
  forgetHyphenators();
  hyphenPackage.load = () => null;
  t.after(() => {
    hyphenPackage.load = load;
    forgetHyphenators();
  });
  const { node } = await render(
    '<div id="t" lang="en" style="font:32px/1 monospace;width:6ch;hyphens:auto">regulation</div>',
  );
  assert.deepEqual(lineTextsOf(view(node), 't'), ['regulation']);
});

metric(
  'no more lines in a row end in a hyphen than hyphenate-limit-lines says',
  async () => {
    // WPT's css-text/hyphens/hyphenate-limit-lines-001
    const word = 'implementation';
    const { node } = await render(
      '<style>p{margin:0;font:20px/1 monospace;width:6ch;hyphens:auto;hyphenate-character:"-"}</style><div lang="en">' +
        ['no-limit', '2', '1', '0']
          .map(
            (n, i) =>
              `<p id="p${i}" style="hyphenate-limit-lines:${n}">${word}</p>`,
          )
          .join('') +
        // an author's own count as much, and a line that ends in none starts
        // the count again
        '<p id="soft" style="hyphens:manual;hyphenate-limit-lines:1">im&shy;ple&shy;men&shy;ta</p>' +
        `<p id="two" style="hyphenate-limit-lines:1">${word} ${word}</p></div>`,
      600,
    );
    const el = view(node);
    const all = drawnText(el);
    const lines = (id: string) =>
      linesOf(el, id).map((l) =>
        all
          .slice(l.textStart, l.textEnd)
          .replace(/\u00ad/g, '')
          .trim(),
      );
    assert.deepEqual(lines('p0'), ['imple', 'menta', 'tion']);
    assert.deepEqual(lines('p1'), ['imple', 'menta', 'tion']);
    assert.deepEqual(lines('p2'), ['imple', 'mentation']);
    assert.deepEqual(lines('p3'), ['implementation']);
    assert.deepEqual(lines('soft'), ['imple', 'menta']);
    assert.deepEqual(lines('two'), [
      'imple',
      'mentation',
      'imple',
      'mentation',
    ]);
  },
);
