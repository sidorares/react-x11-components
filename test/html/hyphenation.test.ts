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
import { drawnText, lineTextsOf, linesOf, metric } from './harness.js';
import { render, view } from './harness.js';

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
        '<div id="fits" lang="en" style="width:10ch">regulation</div>',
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
