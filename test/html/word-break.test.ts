// <Html> — `word-break` and `line-break: anywhere` (CSS Text 3, 5.2, 5.3):
// where a line may break when UAX #14 is not the whole answer. WPT's
// `css/css-text/word-break/` and `line-break/` hold the rest.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { act, cleanup, fireEvent } from 'react-x11/test';

import {
  breakOpportunities,
  engineBreaks,
} from '../../src/html/layout/word-break.js';
import { phraseStarts } from '../../src/html/layout/phrases.js';
import type { BreakRule } from '../../src/html/layout/word-break.js';
import { mulberry32 } from '../mulberry32.js';
import {
  boxOf,
  lineTextsOf,
  linesOf,
  metric,
  render,
  view,
} from './harness.js';

afterEach(cleanup);

const rule = (text: string, over: Partial<BreakRule> = {}): BreakRule => ({
  start: 0,
  end: text.length,
  wordBreak: 'normal',
  anywhere: false,
  wraps: true,
  ...over,
});
const places = (text: string, rules: BreakRule[]) =>
  breakOpportunities(text, rules).map((b) => b.at);

test('break-all keeps a prefix with what follows it', () => {
  const text = 'XXX\\X';
  assert.deepEqual(
    places(text, [rule(text, { wordBreak: 'break-all' })]),
    [1, 2, 3, 5],
    'before the backslash and not after it',
  );
});

test('break-all adds a place between letters and none at punctuation', () => {
  const text = 'ab cd. ef';
  assert.deepEqual(places(text, [rule(text)]), [3, 7, 9], 'UAX #14');
  assert.deepEqual(
    places(text, [rule(text, { wordBreak: 'break-all' })]),
    [1, 3, 4, 7, 8, 9],
    'not before the full stop, nor after the space before it',
  );
});

test('a line may break after a space, whatever comes next', () => {
  // as Chrome and Safari have it, and ntk's own lines, where UAX #14 keeps
  // a slash, a mark or a closing bracket with the space before it
  // (WPT's white-space-pre-wrap-justify-004)
  const of = (text: string) => places(text, [rule(text)]);
  assert.deepEqual(of('Home / Shop'), [5, 7, 11]);
  assert.deepEqual(of('six, !seven )'), [5, 6, 12, 13]);
  // a run of spaces and tabs hangs whole, so none is inside it
  assert.deepEqual(of('a \t  ) b'), [5, 7, 8]);
  // a no-break space keeps what is after it, and a forced break its line
  assert.deepEqual(of('six\u00a0! a \nb'), [6, 9, 10]);
});

test('break-all keeps a mark with what it marks', () => {
  const text = 'हिंदी';
  assert.deepEqual(
    places(text, [rule(text, { wordBreak: 'break-all' })]),
    // between grapheme clusters only: हिं and दी
    [3, 5],
  );
  // and a conjunct, a consonant, its virama and the consonant after, is
  // one cluster, as Hangul jamo are one syllable (WPT's
  // word-break-break-all-008 and -032)
  const conjunct = 'हिन्दी';
  assert.deepEqual(
    places(conjunct, [rule(conjunct, { wordBreak: 'break-all' })]),
    [2, 6],
    'हि and न्दी',
  );
  const jamo = '\u110B\u1162\u1100\u1175\u1111\u1161\u11AB\u1103\u1161';
  assert.deepEqual(
    places(jamo, [rule(jamo, { wordBreak: 'break-all' })]),
    [2, 4, 7, 9],
    'a syllable at a time',
  );
});

test('break-all reads its own letters as ideographs, and nowrap text none', () => {
  const text = 'aaaabbbb';
  const rules = [
    rule(text, { end: 4 }),
    rule(text, { start: 4, wordBreak: 'break-all' }),
  ];
  // UAX #14 breaks between a letter and an ideograph, as Blink does at an
  // inline box of `break-all` (WPT's word-break-break-all-inline-004)
  assert.deepEqual(places(text, rules), [4, 5, 6, 7, 8]);
  const held = [rule(text, { wordBreak: 'break-all', wraps: false })];
  assert.deepEqual(places(text, held), [8], 'nowrap text adds none');
  // nor any of UAX #14's own, beside text that is broken so
  assert.deepEqual(places('a b', [rule('a b', { wraps: false })]), [3]);
});

test('keep-all takes away the places between two letters', () => {
  const text = '한글이 한글이';
  assert.deepEqual(places(text, [rule(text)]), [1, 2, 4, 5, 6, 7]);
  assert.deepEqual(
    places(text, [rule(text, { wordBreak: 'keep-all' })]),
    [4, 7],
  );
  const cjk = '日本語、日本語';
  assert.deepEqual(
    places(cjk, [rule(cjk, { wordBreak: 'keep-all' })]),
    [4, 7],
    'after the comma still',
  );
});

test('keep-all keeps a closing bracket or quote with the letter after it', () => {
  const ja = '彼は、「往復（普通席）は、1円」と';
  assert.deepEqual(
    places(ja, [rule(ja, { wordBreak: 'keep-all' })]),
    [3, 13, 17],
    'after each 、 and at the end',
  );
  const ko = '표(일반석)는 "말"라고';
  assert.deepEqual(places(ko, [rule(ko, { wordBreak: 'keep-all' })]), [8, 13]);
});

test('line-break: anywhere breaks between any two clusters but before a space', () => {
  const text = 'a.b c';
  assert.deepEqual(
    places(text, [rule(text, { anywhere: true })]),
    [1, 2, 4, 5],
  );
});

metric(
  'a break-all line fills its room and carries the rest of a word down',
  async () => {
    const font = 'font:36px/1 sans-serif';
    const { node: whole } = await render(
      `<div id="t" style="${font};display:inline-block">Latin latin latin latin</div>`,
      900,
    );
    const full = linesOf(view(whole), 't')[0].width;
    const { node } = await render(
      `<div id="t" style="${font};word-break:break-all;width:${Math.floor(full - 5)}px">Latin latin latin latin</div>`,
      600,
    );
    const lines = lineTextsOf(view(node), 't');
    assert.equal(lines.length, 2);
    assert.ok(lines[0].startsWith('Latin latin latin lat'), lines[0]);
    assert.ok(
      lines[1].length <= 2,
      `only the end of the last word: ${lines[1]}`,
    );
  },
);

test('a line breaks between the words of Thai, Lao, Khmer and Myanmar a dictionary finds', () => {
  // UAX #14 reads their letters as SA, then as letters a line breaks
  // nowhere between: a browser breaks at the words ICU's dictionaries
  // find, whatever the language tag says (WPT's word-break-normal-002)
  const thai = 'ภาษาไทยภาษาไทย';
  assert.deepEqual(places(thai, [rule(thai)]), [4, 7, 11, 14]);
  const mixed = 'see กรุงเทพคือสวยงาม now';
  assert.deepEqual(
    places(mixed, [rule(mixed)]),
    [4, 11, 14, 21, 24],
    'and at UAX #14’s places around them',
  );
  // not where keep-all keeps letters together, nor in nowrap text, and
  // not in a script that spaces its words
  assert.deepEqual(places(thai, [rule(thai, { wordBreak: 'keep-all' })]), [14]);
  assert.deepEqual(places(thai, [rule(thai, { wraps: false })]), [14]);
  assert.deepEqual(places('hello', [rule('hello')]), [5]);
});

test('a line breaks before an opening quote and after a closing one between East Asian characters', () => {
  // UAX #14 lets a line break beside a quotation mark between two East
  // Asian characters (LB19a, Unicode 15.1; WPT's
  // line-break-quotation-double-cjk-001 and -002)
  for (const [text, at] of [
    ['中”中', 2],
    ['中“中', 1],
    ['中’中', 2],
    ['中‘中', 1],
  ] as const) {
    assert.deepEqual(places(text, [rule(text)]), [at, 3], text);
  }
  // and nowhere beside one with a letter on either side, before the
  // punctuation that follows one, nor under keep-all or in nowrap text
  assert.deepEqual(places('中”X', [rule('中”X')]), [3]);
  assert.deepEqual(places('X“中', [rule('X“中')]), [3]);
  assert.deepEqual(places('中”、中', [rule('中”、中')]), [3, 4]);
  const kept = '中”中';
  assert.deepEqual(places(kept, [rule(kept, { wordBreak: 'keep-all' })]), [3]);
  assert.deepEqual(places(kept, [rule(kept, { wraps: false })]), [3]);
});

test('a class that is moved is moved for every rule that reads it', () => {
  // the package's breaker notes the character it read, which its rules go
  // by, and not only the class its method answers with
  const of = (text: string, over: Partial<BreakRule>) =>
    places(text, [rule(text, over)]);
  const all = { wordBreak: 'break-all' };
  assert.deepEqual(of('a1b', all), [1, 2, 3]);
  // a numeral is one no more, whose separators UAX #14 keeps with it (LB25)
  assert.deepEqual(of('1,2', all), [2, 3]);
  assert.deepEqual(of('1,2', {}), [3]);
  // letters under keep-all, whatever their brackets and marks
  const keep = { wordBreak: 'keep-all' };
  assert.deepEqual(of('中（中）中“中”', keep), [8]);
  assert.deepEqual(of('中（中）中“中”', {}), [1, 4, 5, 8]);
  // kana read as an ideograph where line-break is not strict
  assert.deepEqual(of('あっあ', {}), [1, 2, 3]);
  assert.deepEqual(of('あっあ', { lineBreak: 'strict' }), [2, 3]);
});

metric('the text engine breaks a line where this breaks one', async () => {
  // `text-wrap: pretty`, a text's narrowest and `word-break` are worked out
  // from our own copy of the breaker ntk breaks its lines with: a release of
  // either that breaks otherwise than the other is caught here
  const { result } = await render('<p>x</p>');
  const { fonts } = result.app as unknown as {
    fonts: {
      layout(
        text: string,
        style: object,
        options: object,
      ): { lines: { end: number }[] };
    };
  };
  const of = [
    ...'abé19()[]{}“”‘’«»"\'.,:;!?/|\\%$+-–—…¥°&@   ',
    ...'中文あっー、。（）「」・々〜한글אبक्ष',
    ...'\u0301\u00a0\u200b\u2060\u2010\u3000\n😀🇦👍',
  ];
  const random = mulberry32(14);
  for (let i = 0; i < 600; i += 1) {
    let text = '';
    for (let k = 0; k < 12; k += 1)
      text += of[Math.floor(random() * of.length)];
    // a line of its own for each piece, none of them cut, as a script
    // written without spaces is, whose words neither has a dictionary of
    const { lines } = fonts.layout(
      text,
      { family: 'sans-serif', size: 16 },
      { maxWidth: 0, overflowWrap: 'normal', direction: 'ltr' },
    );
    const ends = lines.map((line) => line.end).filter((at) => at < text.length);
    assert.deepEqual(
      ends,
      engineBreaks(text)
        .map((b) => b.at)
        .filter((at) => at < text.length),
      JSON.stringify(text),
    );
  }
});

metric(
  'a word of marks is as narrow as the pieces it breaks into',
  async () => {
    // `spaceBreaksOnly` took text of letters and brackets for text that
    // breaks at its spaces alone, where a line may break before a bracket
    // after another mark
    const p = (id: string, text: string) =>
      `<div style="display:flex;width:0"><p id="${id}" style="margin:0;font:20px sans-serif">${text}</p></div>`;
    const { node } = await render(
      p('marks', '(ab)(ghijkl) x') + p('piece', '(ghijkl) x'),
    );
    const el = view(node);
    assert.ok(
      Math.abs(boxOf(el, 'marks').width - boxOf(el, 'piece').width) < 0.5,
      `${boxOf(el, 'marks').width} for ${boxOf(el, 'piece').width}`,
    );
  },
);

metric('a run of Thai wraps at its words, at no width too', async () => {
  // where the engine found no word, cut a run only where no line held it
  // whole, a grapheme at a time, and at no width left it whole
  const thai = 'ภาษาไทยภาษาไทย';
  const probe = await render(
    `<div id="t" style="display:inline-block;font:20px/1 sans-serif">${thai}</div>`,
    600,
  );
  const whole = linesOf(view(probe.node), 't')[0].width;
  cleanup();
  const { node } = await render(
    '<style>div{font:20px/1 sans-serif}</style>' +
      `<div id="a" lang="th" style="width:${whole - 1}px">${thai}</div>` +
      `<div id="b" style="width:0">กรุงเทพคือสวยงาม</div>`,
    600,
  );
  const el = view(node);
  assert.deepEqual(lineTextsOf(el, 'a'), ['ภาษาไทยภาษา', 'ไทย']);
  assert.deepEqual(lineTextsOf(el, 'b'), ['กรุงเทพ', 'คือ', 'สวยงาม']);
});

metric('keep-all moves a run of letters to the next line whole', async () => {
  const { node } = await render(
    '<div id="t" style="font:20px/1 sans-serif;word-break:keep-all;width:130px">한글이 한글이 한글이</div>',
    300,
  );
  for (const line of lineTextsOf(view(node), 't')) {
    assert.match(line.trim(), /^(한글이 ?)+$/u, `no word cut: ${line}`);
  }
});

metric(
  'a word overflow-wrap cuts is whole in a min-content width',
  async () => {
    // CSS Text 3, 5.5: `break-word`'s cuts are no part of the min-content
    // width, `keep-all` or not (WPT's overflow-wrap-min-content-size-006)
    const box =
      '<div id="%" style="font:20px/1 sans-serif;display:inline-block;width:min-content;%">MMMM</div>';
    const { node } = await render(
      box
        .replace('%', 'a')
        .replace('%', 'word-break:keep-all;overflow-wrap:break-word') +
        '<br>' +
        box.replace('%', 'b').replace('%', ''),
      400,
    );
    const el = view(node);
    const a = linesOf(el, 'a');
    assert.equal(a.length, 1, 'one line');
    assert.equal(a[0].width, linesOf(el, 'b')[0].width);
  },
);

metric(
  'break-all overflows with what it may not break, and cuts no word',
  async () => {
    // a hyphen keeps the letter before it, even one break-all reads as an
    // ideograph: `a‐` is wider than the room and stays whole
    const { node } = await render(
      '<div id="t" style="font:20px/1 monospace;width:1ch;word-break:break-all">aa‐a</div>',
      400,
    );
    assert.deepEqual(lineTextsOf(view(node), 't'), ['a', 'a‐', 'a']);
  },
);

metric('hyphens: none breaks at no soft hyphen, and manual does', async () => {
  const word = 'Deoxy­ribo­nucleic acid';
  const html = (hyphens: string) =>
    `<div id="t" style="font:32px/1 monospace;width:10ch;hyphens:${hyphens}">${word}</div>`;
  const { node: manual } = await render(html('manual'), 600);
  assert.equal(lineTextsOf(view(manual), 't').length, 3, 'at a soft hyphen');
  const { node } = await render(html('none'), 600);
  const lines = lineTextsOf(view(node), 't');
  assert.equal(lines.length, 2, `the word whole: ${lines.join(' | ')}`);
  assert.equal(lines[1].trim(), 'acid');
  // a copy is of the document's text, its soft hyphens as they were
  await act(async () => {
    fireEvent.mouseDown(node, {});
    fireEvent.mouseUp(node, {});
  });
  await act(async () => {
    fireEvent.key(0x61 /* a */, { modifiers: ['Control'] });
  });
  assert.equal(JSON.stringify(node.selectedText()), JSON.stringify(word));
});

test('line-break: loose breaks before centred punctuation and postfixes in Chinese and Japanese alone', () => {
  // WPT's css-text-line-break-{de,ja}-{cpm,po,hyphens}-loose: a German or
  // unknown-language text keeps them with what is before, as every browser does
  for (const ch of ['・', '：', '‼', '°', '‵', '℉', '﹪', '〜']) {
    const text = `本${ch}`;
    assert.deepEqual(
      places(text, [rule(text, { lineBreak: 'loose', cjk: true })]),
      [1, 2],
      `before U+${ch.codePointAt(0)!.toString(16)} in Japanese`,
    );
    assert.deepEqual(
      places(text, [rule(text, { lineBreak: 'loose', cjk: false })]),
      [2],
      `not before U+${ch.codePointAt(0)!.toString(16)} in German`,
    );
  }
  // the iteration marks and the leaders are broken before in any language
  const marks = '本々';
  assert.deepEqual(
    places(marks, [rule(marks, { lineBreak: 'loose' })]),
    [1, 2],
  );
});

test('loose breaks before each of the leaders that are kept together', () => {
  // CSS Text 3, 5.3: every inseparable character, where a line broke before
  // `\u2026` and not before `\u22ef` (WPT's css-text-line-break-in-loose)
  for (const leader of ['\u2026', '\u22ef', '\ufe19']) {
    const text = `\u6587${leader}\u6587`;
    assert.ok(
      places(text, [rule(text, { lineBreak: 'loose' })]).includes(1),
      leader,
    );
  }
});

test('auto-phrase finds where a Japanese phrase starts: a word with the particles and endings after it', () => {
  const phrases = (text: string): string => {
    let out = '';
    const starts = phraseStarts(text);
    for (let at = 0; at < text.length; at += 1) {
      if (starts.has(at)) out += '|';
      out += text[at];
    }
    return out;
  };
  for (const text of [
    '東京へ|行きましょう。',
    '楽しい|ドライブ、|楽しい|ドライブ。',
    '今日は|とても|天気です。',
    '昨日は|雨だったので、|家で|本を|読んでいました。',
    '人工知能の|研究を|進めるために|必要なこと',
  ]) {
    assert.equal(phrases(text.replaceAll('|', '')), text);
  }
});

test('auto-phrase marks the places inside a phrase, and keeps a wbr and a space, and soft hyphens in any language', () => {
  const marked = (text: string, phrases: BreakRule['phrases']) => {
    const all = breakOpportunities(text, [
      rule(text, { wordBreak: 'auto-phrase', phrases }),
    ]).filter((place) => place.at < text.length);
    return {
      whole: all.filter((p) => !p.within).map((p) => p.at),
      within: all.filter((p) => p.within).map((p) => p.at),
    };
  };
  assert.deepEqual(marked('東京へ行きます', 'japanese').whole, [3]);
  assert.ok(marked('東京へ行きます', 'japanese').within.length > 3);
  assert.deepEqual(marked('ドラ\u200bイブ', 'japanese').whole, [3]);
  assert.deepEqual(marked('a con\u00adsider', 'hyphens'), {
    whole: [2],
    within: [6],
  });
});

test('break-all breaks between no two backslashes', () => {
  const text = 'XX\\\\\\';
  assert.deepEqual(places(text, [rule(text, { wordBreak: 'break-all' })]), [
    1,
    2,
    text.length,
  ]);
});

test('a line breaks beside a padded box where it would between the same two letters', async () => {
  const { node } = await render(
    '<style>p{margin:0;font:20px/1 monospace;width:min-content} b{font-weight:400;padding:0 5px} .n{white-space:nowrap}</style>' +
      '<p id=kana>あ<b>い</b>う</p>' +
      '<p id=held>あ<b class=n>いう</b>え</p>' +
      '<p id=dash>a-<b>b</b></p>' +
      '<p id=word>a<b>b</b>c</p>' +
      '<p id=bracket>あ（<b>い</b>）</p>',
  );
  const el = view(node);
  const lines = (id: string) => lineTextsOf(el, id);
  assert.deepEqual(lines('kana'), ['あ', 'い', 'う']);
  assert.deepEqual(lines('held'), ['あ', 'いう', 'え']);
  assert.deepEqual(lines('dash'), ['a-', 'b']);
  assert.deepEqual(lines('word'), ['abc']);
  assert.deepEqual(lines('bracket'), ['あ', '（い）']);
});

test('a bidi control stays with the text it opens before or closes after', () => {
  const text = '\u2066ab\u2069c\u2067d\u2069';
  for (const over of [
    { wordBreak: 'break-all' },
    { anywhere: true },
    { cuts: 'anywhere' as const },
  ]) {
    assert.deepEqual(
      places(text, [rule(text, over)]),
      [2, 4, 5, text.length],
      JSON.stringify(over),
    );
  }
});

metric(
  'an inside marker and a bdi break as the text around them does',
  async () => {
    // WPT's css-pseudo/marker-word-break and marker-overflow-wrap: the marks
    // around a marker kept its paragraph from the places its style gives
    const { node } = await render(
      '<style>li{list-style:"ab" inside;width:0} .a ::marker{overflow-wrap:anywhere} .b ::marker{word-break:break-all}</style>' +
        '<ol class=a><li id=a></ol><ol class=b><li id=b></ol>' +
        '<p id=p style="word-break:break-all;width:1px">a<bdi>bc</bdi>d</p>',
    );
    const el = view(node);
    for (const [id, lines] of [
      ['a', 2],
      ['b', 2],
      ['p', 4],
    ] as const) {
      const got = linesOf(el, id);
      assert.equal(got.length, lines, id);
      // a letter on each, and none with a mark alone
      for (const { width } of got) assert.ok(width > 4, `${id}: ${width}`);
    }
  },
);

test('a Chinese quotation mark is a bracket to what is beside it', () => {
  const text = '国国“A”国';
  assert.deepEqual(places(text, [rule(text, { chinese: true })]), [
    1,
    2,
    5,
    text.length,
  ]);
  assert.deepEqual(places(text, [rule(text, {})]), [1, text.length]);
});
