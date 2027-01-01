// The legacy encodings: `encoding.ts`, which names them and finds which one a
// document is in, and `encoding-codecs.ts`, the standard's decoders and
// encoders over its indexes. WPT holds every pointer of every index to them
// (`encoding/`), where the suite cannot go for want of a server; what is here
// is the rules a table says nothing of, and the page's half of it.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, test as nodeTest } from 'node:test';
import type { Element } from 'domhandler';
import { parseDocument } from 'htmlparser2';
import { act, cleanup, renderX11 } from 'react-x11/test';

import {
  decoderFor,
  encodeForForm,
  percentEncoded,
  urlInEncoding,
} from '../../src/html/encoding-codecs.js';
import {
  bomEncoding,
  decodeInEncoding,
  encodingOf,
  htmlTextDecoder,
  loadEncodings,
  metaEncoding,
  outputEncoding,
  readyFor,
  sniffEncoding,
  xmlEncoding,
} from '../../src/html/encoding.js';
import { formEncoding, formSubmission } from '../../src/html/form.js';
import { Html, preloadHtmlScripts } from '../../src/html/index.js';
import { HtmlNetwork } from '../../src/html/network.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import type {
  FetchRequest,
  FetchResponse,
  HtmlProps,
} from '../../src/html/index.js';
import { FONTS, h, scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();
await loadEncodings();

const scripted = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;
const test = nodeTest;

const latin = (text: string): Uint8Array =>
  Uint8Array.from([...text].map((c) => c.charCodeAt(0)));
const decoded = (name: string, bytes: number[]): string | null =>
  decoderFor(name)!.decode(Uint8Array.from(bytes), false, false);

test('a label names an encoding as the standard has it: white space around it, ASCII case alone', () => {
  assert.equal(encodingOf('utf8'), 'UTF-8');
  assert.equal(encodingOf('  LATIN1\n'), 'windows-1252');
  assert.equal(encodingOf('ascii'), 'windows-1252');
  assert.equal(encodingOf('x-sjis'), 'Shift_JIS');
  assert.equal(encodingOf('ks_c_5601-1987'), 'EUC-KR');
  assert.equal(encodingOf('hz-gb-2312'), 'replacement');
  assert.equal(encodingOf('utf-16'), 'UTF-16LE');
  assert.equal(encodingOf('iso-8859-8-i'), 'ISO-8859-8-I');
  // a Kelvin sign folds to `k` in a Unicode lower-casing
  assert.equal(encodingOf('Koi8-r'), null);
  assert.equal(encodingOf('utf-7'), null);
  assert.equal(encodingOf(''), null);
});

test('what a form or a URL is written in is an encoding that leaves ASCII alone', () => {
  assert.equal(outputEncoding('UTF-16LE'), 'UTF-8');
  assert.equal(outputEncoding('UTF-16BE'), 'UTF-8');
  assert.equal(outputEncoding('replacement'), 'UTF-8');
  assert.equal(outputEncoding('Shift_JIS'), 'Shift_JIS');
});

test('a prescan finds a <meta> in the first kilobyte, past comments and other tags, and nothing else', () => {
  const meta = (text: string) => metaEncoding(latin(text));
  assert.equal(meta('<meta charset=shift_jis>'), 'Shift_JIS');
  assert.equal(meta('<!doctype html><META CHARSET="EUC-KR">'), 'EUC-KR');
  assert.equal(
    meta('<meta http-equiv=Content-Type content="text/html; charset=big5">'),
    'Big5',
  );
  assert.equal(
    meta("<meta content='text/html;charset=koi8-r' http-equiv='content-type'>"),
    'KOI8-R',
  );
  // a `charset` wins over a `content` before it (WPT's
  // meta-inhead-insertion-mode)
  assert.equal(
    meta(
      '<meta http-equiv="Content-Type" content="text/html; charset=koi8-r" charset="iso-8859-15">',
    ),
    'ISO-8859-15',
  );
  // `content` needs its `http-equiv`, and a comment holds no tag
  assert.equal(meta('<meta name=x content="charset=big5">'), null);
  assert.equal(meta('<!-- <meta charset=big5> --><p>'), null);
  assert.equal(meta('<a title="<meta charset=big5>">'), null);
  assert.equal(meta('<meta charset=nonsense><meta charset=gbk>'), 'GBK');
  // a <meta> was readable as ASCII, so it cannot be UTF-16
  assert.equal(meta('<meta charset=utf-16>'), 'UTF-8');
  assert.equal(meta('<meta charset=x-user-defined>'), 'windows-1252');
  const far = `${' '.repeat(1024)}<meta charset=big5>`;
  assert.equal(meta(`<body>${far}`), null);
});

// html/syntax/charset/, which all three engines pass: the scan reads
// tokens, not bytes, and goes on past the kilobyte while still in the head
test('a prescan reads tokens, as the browsers do, and goes on through a long head', () => {
  const meta = (text: string) => metaEncoding(latin(text));
  // what the tokenizer reads as text holds no tag
  for (const holder of ['script', 'style', 'title', 'textarea', 'xmp']) {
    assert.equal(
      meta(`<${holder}><meta charset=big5></${holder}>`),
      null,
      holder,
    );
    assert.equal(
      meta(`<${holder}>x</${holder.toUpperCase()} ><meta charset=big5>`),
      'Big5',
      holder,
    );
  }
  assert.equal(meta('<script></scripts><meta charset=big5>'), null);
  assert.equal(meta('<plaintext></plaintext><meta charset=big5>'), null);
  // a character reference in a value is read as the tokenizer reads it
  assert.equal(meta('<meta charset="&#119;indows-1251">'), 'windows-1251');
  assert.equal(meta('<meta charset=&#x62;ig5>'), 'Big5');
  // a <meta> a kilobyte down a head counts, after head content only
  const pad = '\n'.repeat(1024);
  assert.equal(meta(`<head><link rel=x>${pad}<meta charset=big5>`), 'Big5');
  assert.equal(
    meta(`<head><script>a()</script>${pad}<meta charset=big5>`),
    'Big5',
  );
  assert.equal(meta(`<head><bogus>${pad}<meta charset=big5>`), null);
  assert.equal(meta(`<head><template>${pad}<meta charset=big5>`), null);
  // after the head, a tag that starts in the first kilobyte is read whole,
  // and one that starts past it is not read
  const to = (n: number) => `<head></head>${' '.repeat(n - 13)}`;
  assert.equal(meta(`${to(1023)}<meta charset=big5>`), 'Big5');
  assert.equal(meta(`${to(1024)}<meta charset=big5>`), null);
  // a <meta>'s `charset` names its encoding wherever it stands, as the
  // prescan has it, over a `content` before it
  assert.equal(
    meta(
      '<meta content="text/html; charset=big5" http-equiv=content-type charset=gbk>',
    ),
    'GBK',
  );
});

test('a document is in what its byte order mark says, then its transport, then a <meta>, then its parent', () => {
  const meta = latin('<meta charset=gbk>é');
  assert.equal(
    sniffEncoding(Uint8Array.from([0xef, 0xbb, 0xbf]), 'big5'),
    'UTF-8',
  );
  assert.equal(
    sniffEncoding(Uint8Array.from([0xff, 0xfe]), 'big5'),
    'UTF-16LE',
  );
  assert.equal(
    sniffEncoding(Uint8Array.from([0xfe, 0xff]), 'big5'),
    'UTF-16BE',
  );
  assert.equal(sniffEncoding(meta, 'big5'), 'Big5');
  assert.equal(sniffEncoding(meta, 'nonsense'), 'GBK');
  assert.equal(sniffEncoding(latin('plain'), null, 'EUC-JP'), 'EUC-JP');
  // a parent in UTF-16 says nothing of a document that does not start so
  assert.equal(sniffEncoding(latin('plain'), null, 'UTF-16LE'), 'windows-1252');
  assert.equal(sniffEncoding(latin('plain'), null, 'UTF-16BE'), 'windows-1252');
  assert.equal(sniffEncoding(latin('plain')), 'windows-1252');
  assert.equal(sniffEncoding(latin('caf\xe9')), 'windows-1252');
  // no label and nothing but UTF-8 could be is no reason to be UTF-8: a
  // browser shows its bytes as windows-1252
  assert.equal(sniffEncoding(latin('caf\xc3\xa9')), 'windows-1252');
  assert.equal(
    xmlEncoding(latin('<?xml version="1.0" encoding="koi8-r"?>')),
    'KOI8-R',
  );
  assert.equal(xmlEncoding(latin('<?xml version="1.0"?>')), null);
  assert.equal(bomEncoding(latin('plain')), null);
});

// html/syntax/xmldecl/: an HTML document's XML declaration names its
// encoding in Blink, Gecko and WebKit, and a <meta> another over it
test('an HTML document is in what an XML declaration at its start names, under a <meta>', () => {
  const sniff = (text: string) => sniffEncoding(latin(text));
  assert.equal(
    sniff('<?xml version="1.0" encoding="windows-1251"?><p>ж'),
    'windows-1251',
  );
  assert.equal(sniff('<?xml encoding="windows-1251"?>'), 'windows-1251');
  assert.equal(sniff("<?xml<encoding='windows-1251'?>"), 'windows-1251');
  assert.equal(
    sniff('<?xml version="1.0" encoding\0=\0"windows-1251"?>'),
    'windows-1251',
  );
  assert.equal(
    sniff(`<?xml version="1.0" encoding="windows-1251"${' '.repeat(2048)}?>`),
    'windows-1251',
  );
  // a <meta> names one over it, and the transport over both
  assert.equal(
    sniff('<?xml encoding="windows-1251"?><meta charset="windows-1253">'),
    'windows-1253',
  );
  assert.equal(
    sniffEncoding(latin('<?xml encoding="windows-1251"?>'), 'utf-8'),
    'UTF-8',
  );
  // the declaration as the browsers find it, or not at all
  for (const text of [
    ' <?xml encoding="windows-1251"?>',
    '<?XML encoding="windows-1251"?>',
    '<?xml ENCODING="windows-1251"?>',
    '<?xml encodingencoding="windows-1251"?>',
    '<?xml encoding=windows-1251?>',
    '<?xml encoding=" windows-1251 "?>',
    '<?xml encoding="windows-1251\x01"?>',
    '<?xml version="1.0" > encoding="windows-1251"?>',
    '<?xml encoding="windows-1251?>',
  ]) {
    assert.equal(sniff(text), 'windows-1252', text);
  }
  // UTF-16 is read as UTF-8, as a <meta> has it
  assert.equal(sniff('<?xml encoding="UTF-16"?><p>a'), 'UTF-8');
  // a document that starts `<?x` in UTF-16 is in it, whatever a <meta> says
  const wide = (text: string, little: boolean) =>
    Uint8Array.from(
      [...text].flatMap((c) =>
        little ? [c.charCodeAt(0), 0] : [0, c.charCodeAt(0)],
      ),
    );
  assert.equal(sniffEncoding(wide('<?xml?><p>', true)), 'UTF-16LE');
  assert.equal(sniffEncoding(wide('<?xml?><p>', false)), 'UTF-16BE');
  assert.equal(
    sniffEncoding(
      Uint8Array.from([
        ...wide('<?x', true).subarray(0, 5),
        ...latin('><meta charset="windows-1253">'),
      ]),
    ),
    'windows-1253',
  );
});

test('a document that names no encoding is in what its bytes read best in, early or late, and never UTF-8', () => {
  const page = (encoding: string, text: string, late = false): Uint8Array => {
    const head = latin(
      `<!doctype html><title>t</title>${late ? `<!-- ${'x'.repeat(2048)} -->` : ''}<p>`,
    );
    return Uint8Array.from([
      ...head,
      ...encodeForForm(encoding, text),
      ...latin('</p>'),
    ]);
  };
  const cases: [string, string][] = [
    ['GBK', '今天天气很好。我们去公园散步，然后和朋友一起喝咖啡。'],
    ['Big5', '今天天氣很好。我們去公園散步，然後和朋友一起喝咖啡。'],
    ['Shift_JIS', '今日はとても良い天気です。公園を散歩します。'],
    ['EUC-JP', '今日はとても良い天気です。公園を散歩します。'],
    ['EUC-KR', '오늘 날씨가 정말 좋습니다. 감사합니다.'],
    ['windows-1251', 'Сегодня хорошая погода. Мы пойдём гулять в парк.'],
    ['KOI8-U', 'Сьогодні гарна погода. Ми підемо гуляти в парк.'],
    ['ISO-8859-5', 'Сегодня хорошая погода. Мы пойдём гулять в парк.'],
    ['IBM866', 'Сегодня хорошая погода. Мы пойдём гулять в парк.'],
    ['ISO-8859-7', 'Σήμερα ο καιρός είναι πολύ ωραίος.'],
    ['windows-1255', 'היום מזג האוויר יפה מאוד. אנחנו הולכים לטייל.'],
    // visual Hebrew: its final letters start its words
    ['ISO-8859-8', '.דואמ הפי ריוואה גזמ םויה'],
    ['windows-1256', 'الطقس جميل جدا اليوم. سنذهب إلى الحديقة.'],
    ['windows-874', 'วันนี้อากาศดีมาก เราจะไปเดินเล่นที่สวนสาธารณะ'],
    ['windows-1250', 'Wczoraj poszliśmy do sklepu, żeby kupić chleb i masło.'],
    ['ISO-8859-2', 'Wczoraj poszliśmy do sklepu, żeby kupić chleb i masło.'],
    [
      'windows-1257',
      'Šiandien labai graži diena. Mes einame į parką pasivaikščioti.',
    ],
    [
      'windows-1254',
      'Akşam arkadaşlarımla buluşup şehir merkezinde yemek yiyeceğiz.',
    ],
    [
      'windows-1252',
      'Le château est situé près de la forêt, et l’été était très chaud.',
    ],
    [
      'windows-1252',
      'Die Straße führt über die Brücke. Schöne Grüße aus München.',
    ],
    [
      'windows-1252',
      'Þetta er einföld prófun á íslensku. Við förum í ferðalag.',
    ],
  ];
  for (const [encoding, text] of cases) {
    for (const late of [false, true]) {
      assert.equal(
        sniffEncoding(page(encoding, text, late)),
        encoding,
        `${encoding}: ${text}${late ? ', late' : ''}`,
      );
    }
  }
  // English with what a page in it writes past ASCII is in the fallback: a
  // symbol, an ordinal, a run of no-break spaces are no language's letters
  for (const text of [
    'Copyright © 2021',
    'It costs €9.',
    'Nº1 and 42.º',
    'No-break\xa0\xa0\xa0\xa0spaces',
    'A café near the station, and it’s “fine”.',
  ]) {
    assert.equal(
      sniffEncoding(page('windows-1252', text)),
      'windows-1252',
      text,
    );
  }
  assert.equal(
    sniffEncoding(latin('<p>All of it plain English.</p>')),
    'windows-1252',
  );
  // UTF-8 from the start is not detected, Japanese in it least of all
  const utf8 = new TextEncoder().encode('<p>これは文字実験です。</p>');
  assert.notEqual(sniffEncoding(utf8), 'UTF-8');
  // and UTF-8 that a browser had seen a kilobyte of ASCII of is, which is how
  // WPT's text-box-trim tests write their █
  const late = new TextEncoder().encode(
    `<!-- ${'x'.repeat(1024)} --><div>█BxIF</div>`,
  );
  assert.equal(sniffEncoding(late), 'UTF-8');
  assert.equal(
    sniffEncoding(new TextEncoder().encode('<div>█BxIF</div>')),
    'windows-1252',
  );
  assert.equal(
    sniffEncoding(
      Uint8Array.from([
        ...latin('<p>'),
        ...encodeForForm('ISO-2022-JP', 'これは文字です'),
        ...latin('</p>'),
      ]),
    ),
    // nor ISO-2022-JP, which is ASCII and an ASCII page can be made into
    'windows-1252',
  );
  // and what was declared, and a parent's encoding, come before it
  const koi8 = page(
    'KOI8-U',
    'Сьогодні гарна погода. Ми підемо гуляти в парк.',
  );
  assert.equal(sniffEncoding(koi8, 'iso-8859-2'), 'ISO-8859-2');
  assert.equal(sniffEncoding(koi8, null, 'windows-1252'), 'windows-1252');
});

test('a local file that names no encoding and is UTF-8 is UTF-8, wherever its first byte past ASCII is', async (t) => {
  // a page written by hand, with no <meta charset>, whose first arrow is in
  // its first kilobyte: from the network it is windows-1252, as a browser has
  // it, and from a file it is UTF-8, as Chrome and Firefox have it
  const bytes = new TextEncoder().encode(
    '<link rel="stylesheet" href="style.css"><label>Let\u2019s go \u2192</label>',
  );
  assert.equal(sniffEncoding(bytes), 'windows-1252');
  assert.equal(
    sniffEncoding(bytes, null, null, 'https://example.test/page.html'),
    'windows-1252',
  );
  assert.equal(
    sniffEncoding(bytes, null, null, 'file:///tmp/deck/index.html'),
    'UTF-8',
  );
  // the head of a file may end in the middle of a character
  assert.equal(
    sniffEncoding(
      bytes.subarray(0, bytes.length - 9),
      null,
      null,
      'file:///a.html',
    ),
    'UTF-8',
  );
  // and what is not UTF-8 is detected as from anywhere else
  assert.equal(
    sniffEncoding(latin('caf\xe9'), null, null, 'file:///a.html'),
    'windows-1252',
  );
  // what was declared, and a parent's encoding, come before it
  assert.equal(
    sniffEncoding(bytes, 'koi8-r', null, 'file:///a.html'),
    'KOI8-R',
  );
  assert.equal(sniffEncoding(bytes, null, 'GBK', 'file:///a.html'), 'GBK');
  // HtmlNetwork reads a file so, and says so
  const dir = mkdtempSync(join(tmpdir(), 'rx-encoding-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'index.html');
  writeFileSync(file, bytes);
  const local = await new HtmlNetwork().html(pathToFileURL(file).href);
  assert.equal(local.charset, 'UTF-8');
  assert.ok(local.source.endsWith('Let\u2019s go \u2192</label>'));
});

test('a decoder reads what a runtime’s does not: UHC, HKSCS, gb18030’s ranges', () => {
  // ICU's euc-kr stops at KS X 1001, and its big5 has no HKSCS
  assert.equal(decoded('EUC-KR', [0x81, 0x41]), '갂');
  assert.equal(decoded('Big5', [0x88, 0x62]), 'Ê̄');
  assert.equal(decoded('Big5', [0x87, 0x40]), '䏰');
  assert.equal(decoded('gb18030', [0x94, 0x39, 0xfc, 0x36]), '\u{1f600}');
  assert.equal(decoded('GBK', [0x94, 0x39, 0xfc, 0x36]), '\u{1f600}');
  assert.equal(decoded('gb18030', [0x80]), '€');
  assert.equal(decoded('Shift_JIS', [0xf0, 0x40]), '');
  assert.equal(decoded('EUC-JP', [0x8f, 0xb0, 0xa1]), '丂');
  assert.equal(decoded('x-user-defined', [0x41, 0xff]), 'A');
  assert.equal(decoded('ISO-8859-8-I', [0xe0]), 'א');
  assert.equal(decoded('windows-1252', [0x80]), '€');
});

test('an error takes what the standard says it takes: an ASCII byte is read again, and a stream ends in U+FFFD', () => {
  assert.equal(decoded('EUC-KR', [0x81, 0x20, 0x41]), '\ufffd A');
  assert.equal(decoded('Big5', [0x81]), '\ufffd');
  assert.equal(decoded('gb18030', [0x81, 0x30, 0x81, 0x41]), '\ufffd0\u4e04');
  assert.equal(decoded('UTF-16LE', [0x00, 0xd8, 0x41, 0x00]), '\ufffdA');
  assert.equal(decoded('UTF-16BE', [0xd8, 0x00, 0x00, 0x41]), '\ufffdA');
  assert.equal(decoded('UTF-16LE', [0x41]), '\ufffd');
  assert.equal(decoded('ISO-8859-3', [0xa5]), '\ufffd');
  // `replacement` says once that it read nothing it can show
  assert.equal(decoded('replacement', [0x41, 0x42, 0x43]), '\ufffd');
  assert.equal(decoded('replacement', []), '');
});

test('ISO-2022-JP keeps its state across escapes, and an escape with nothing after it is an error', () => {
  const esc = 0x1b;
  assert.equal(decoded('ISO-2022-JP', [esc, 0x24, 0x42, 0x24, 0x22]), 'あ');
  assert.equal(
    decoded('ISO-2022-JP', [
      esc,
      0x28,
      0x4a,
      0x5c,
      0x7e,
      esc,
      0x28,
      0x42,
      0x5c,
    ]),
    '¥‾\\',
  );
  assert.equal(decoded('ISO-2022-JP', [esc, 0x28, 0x49, 0x21]), '｡');
  // two escapes with nothing between them
  assert.equal(
    decoded('ISO-2022-JP', [esc, 0x24, 0x42, esc, 0x28, 0x42, 0x41]),
    '\ufffdA',
  );
  assert.equal(decoded('ISO-2022-JP', [esc]), '\ufffd');
  assert.equal(decoded('ISO-2022-JP', [esc, 0x24]), '\ufffd$');
  assert.equal(decoded('ISO-2022-JP', [0x0e]), '\ufffd');
});

test('a decoder holds what a chunk left unfinished, and `fatal` stops at the first error', () => {
  const decoder = decoderFor('gb18030')!;
  const bytes = [0x94, 0x39, 0xfc, 0x36, 0x41];
  const pieces = bytes.map((byte) =>
    decoder.decode(Uint8Array.of(byte), true, false),
  );
  assert.equal(pieces.join(''), '\u{1f600}A');
  assert.equal(decoder.decode(new Uint8Array(0), false, false), '');

  const fatal = decoderFor('EUC-KR')!;
  assert.equal(fatal.decode(Uint8Array.of(0xff), false, true), null);
  const short = decoderFor('Shift_JIS')!;
  assert.equal(short.decode(Uint8Array.of(0x81), false, true), null);
  assert.equal(decoderFor('UTF-8'), null);
});

test('a decoder a chunk at a time goes by the same rules, and bytes in a legacy encoding read the same on any runtime', async () => {
  const utf8 = await htmlTextDecoder('utf-8');
  assert.equal(utf8.decode(latin('\xc3'), { stream: true }), '');
  assert.equal(utf8.decode(latin('\xa9')), 'é');
  const korean = await htmlTextDecoder('ks_c_5601-1987');
  assert.equal(korean.decode(Uint8Array.of(0x81), { stream: true }), '');
  assert.equal(korean.decode(Uint8Array.of(0x41)), '갂');
  assert.equal(korean.decode(), '');
  await assert.rejects(htmlTextDecoder('nonsense'), RangeError);

  await readyFor('big5');
  assert.equal(decodeInEncoding(Uint8Array.of(0x88, 0x62), 'big5'), 'Ê̄');
  // a byte order mark wins over the label, and is no part of the text
  assert.equal(
    decodeInEncoding(Uint8Array.of(0xff, 0xfe, 0x41, 0x00), 'big5'),
    'A',
  );
  assert.equal(
    decodeInEncoding(Uint8Array.of(0xef, 0xbb, 0xbf, 0x41), 'big5'),
    'A',
  );
  assert.equal(decodeInEncoding(latin('caf\xc3\xa9'), 'nonsense'), 'café');
});

test('an encoder is the standard’s where an index is no inverse of its decoder', () => {
  const encoded = (name: string, text: string) => [
    ...encodeForForm(name, text),
  ];
  // Big5 takes the last pointer of these, and nothing of Hong Kong's
  assert.deepEqual(encoded('Big5', '═'), [0xf9, 0xf9]);
  assert.deepEqual(encoded('Big5', '十'), [0xa4, 0x51]);
  // Shift_JIS's duplicates are skipped, so a later pointer is taken
  assert.deepEqual(encoded('Shift_JIS', '≒'), [0x81, 0xe0]);
  assert.deepEqual(encoded('Shift_JIS', '−'), [0x81, 0x7c]);
  assert.deepEqual(encoded('EUC-JP', '¥'), [0x5c]);
  assert.deepEqual(encoded('EUC-JP', 'ｱ'), [0x8e, 0xb1]);
  assert.deepEqual(encoded('GBK', '€'), [0x80]);
  assert.deepEqual(encoded('gb18030', '€'), [0xa2, 0xe3]);
  assert.deepEqual(encoded('gb18030', ''), [0xa6, 0xd9]);
  assert.deepEqual(encoded('gb18030', '\u{1f600}'), [0x94, 0x39, 0xfc, 0x36]);
  assert.deepEqual(encoded('x-user-defined', ''), [0xff]);
  // what the encoding has no bytes for goes as a reference to it
  assert.deepEqual(encoded('GBK', '\u{1f600}'), [...latin('&#128512;')]);
  assert.deepEqual(encoded('gb18030', ''), [...latin('&#58853;')]);
  assert.deepEqual(encoded('windows-1252', 'Ā'), [...latin('&#256;')]);
  // a lone surrogate is no scalar value
  assert.deepEqual(encoded('windows-1252', '\ud800'), [...latin('&#65533;')]);
});

test('ISO-2022-JP’s encoder escapes in and out, and U+001B stays out of what it writes', () => {
  const encoded = (text: string) => [...encodeForForm('ISO-2022-JP', text)];
  const out = [0x1b, 0x28, 0x42];
  assert.deepEqual(encoded('A'), [0x41]);
  assert.deepEqual(encoded('あ'), [0x1b, 0x24, 0x42, 0x24, 0x22, ...out]);
  assert.deepEqual(encoded('¥'), [0x1b, 0x28, 0x4a, 0x5c, ...out]);
  // half-width katakana goes out as the full-width letter
  assert.deepEqual(encoded('ｱ'), [0x1b, 0x24, 0x42, 0x25, 0x22, ...out]);
  // U+FFFD rather than the code point, since a page could write an escape
  assert.deepEqual(encoded('\u001b'), [...latin('&#65533;')]);
  assert.deepEqual(encoded('ก'), [...latin('&#3585;')]);
});

test('a percent-encoded form writes what the encoding cannot hold as a character reference, encoded', () => {
  const everything = () => false;
  assert.equal(
    percentEncoded('EUC-JP', '한', everything, false),
    '%26%2354620%3B',
  );
  assert.equal(percentEncoded('EUC-JP', 'あ', everything, false), '%A4%A2');
  assert.equal(
    percentEncoded('Shift_JIS', ' a', (b) => b === 0x61, true),
    '+a',
  );
});

test('a URL’s query alone is in the document’s encoding, and a scheme with no such query keeps UTF-8', () => {
  const base = 'https://example.test/dir/page.html';
  const url = (input: string, name = 'EUC-JP') =>
    urlInEncoding(name, input, base);
  assert.equal(url('?あ'), 'https://example.test/dir/page.html?%A4%A2');
  // the path and the fragment are UTF-8 whatever the document is in
  assert.equal(
    url('あ?あ#あ'),
    'https://example.test/dir/%E3%81%82?%A4%A2#%E3%81%82',
  );
  assert.equal(url('?한'), 'https://example.test/dir/page.html?%26%2354620%3B');
  assert.equal(url('/plain?a=b'), 'https://example.test/plain?a=b');
  assert.equal(url('wss://example.test/?あ'), 'wss://example.test/?%E3%81%82');
  // a trail byte in ASCII's range stays as it is, as a query keeps `\` and `|`
  assert.equal(
    url('?表', 'Shift_JIS'),
    'https://example.test/dir/page.html?%95\\',
  );
  // what the parser takes off is not encoded
  assert.equal(url('?あ \n'), 'https://example.test/dir/page.html?%A4%A2');
});

test('a form goes in `accept-charset`’s first encoding, then its document’s, and says so in `_charset_`', () => {
  const formOf = (attributes: string): Element => {
    const doc = parseDocument(
      `<form ${attributes} action="/go"><input type=hidden name=_charset_><input name=q value="あ b"></form>`,
    );
    const find = (nodes: readonly unknown[]): Element | null => {
      for (const node of nodes as Element[]) {
        if (node.name === 'form') return node;
        const found = node.children && find(node.children);
        if (found) return found;
      }
      return null;
    };
    return find(doc.children)!;
  };
  assert.equal(formEncoding(formOf(''), 'euc-jp'), 'EUC-JP');
  assert.equal(
    formEncoding(formOf('accept-charset="nope shift_jis gbk"')),
    'Shift_JIS',
  );
  assert.equal(
    formEncoding(formOf('accept-charset="nope"'), 'euc-jp'),
    'UTF-8',
  );
  assert.equal(formEncoding(formOf('accept-charset=""'), 'euc-jp'), 'UTF-8');
  assert.equal(formEncoding(formOf('accept-charset="utf-16"')), 'UTF-8');
  assert.equal(formEncoding(formOf(''), 'utf-16le'), 'UTF-8');

  const submit = (attributes: string, encoding?: string) =>
    formSubmission(formOf(attributes), null, {
      base: 'https://example.test/',
      encoding,
      boundary: 'B',
    })!;
  assert.equal(
    submit('', 'euc-jp').url,
    'https://example.test/go?_charset_=EUC-JP&q=%A4%A2+b',
  );
  assert.equal(
    submit('').url,
    'https://example.test/go?_charset_=UTF-8&q=%E3%81%82+b',
  );
  const posted = submit('method=post', 'euc-jp');
  assert.equal(posted.body, '_charset_=EUC-JP&q=%A4%A2+b');
  const plain = submit('method=post enctype=text/plain', 'euc-jp');
  // no charset on it, as every browser sends it (WPT's submit-entity-body)
  assert.equal(plain.contentType, 'text/plain');
  assert.equal(
    submit('method=post enctype=text/plain').contentType,
    'text/plain',
  );
  assert.deepEqual(
    [...(plain.body as Uint8Array)],
    [...latin('_charset_=EUC-JP\r\nq=\xa4\xa2 b\r\n')],
  );
  const parts = submit('method=post enctype=multipart/form-data', 'euc-jp');
  assert.ok(
    Buffer.from(parts.body as Uint8Array)
      .toString('latin1')
      .includes('name="q"\r\n\r\n\xa4\xa2 b\r\n'),
  );
});

test('HtmlNetwork decodes a document in what it finds, and says what it found', async (t) => {
  const answers: Record<string, [string, Uint8Array]> = {
    'https://example.test/header': [
      'text/html; charset=ks_c_5601-1987',
      Uint8Array.of(0x81, 0x41),
    ],
    'https://example.test/meta': [
      'text/html',
      Uint8Array.from([...latin('<meta charset=big5>'), 0x88, 0x62]),
    ],
    'https://example.test/none': ['text/html', latin('caf\xe9')],
    'https://example.test/detected': [
      'text/html',
      encodeForForm('GBK', '今天天气很好。我们去公园散步。'),
    ],
  };
  const fetched = t.mock.method(globalThis, 'fetch', async (url: string) => {
    const [type, bytes] = answers[url];
    return new Response(bytes, { headers: { 'content-type': type } });
  });
  const network = new HtmlNetwork();
  const header = await network.html('https://example.test/header');
  assert.equal(header.charset, 'EUC-KR');
  assert.equal(header.source, '갂');
  const meta = await network.html('https://example.test/meta');
  assert.equal(meta.charset, 'Big5');
  assert.ok(meta.source.endsWith('Ê̄'));
  const none = await network.html('https://example.test/none');
  assert.equal(none.charset, 'windows-1252');
  assert.equal(none.source, 'café');
  const detected = await network.html('https://example.test/detected');
  assert.equal(detected.charset, 'GBK');
  assert.equal(detected.source, '今天天气很好。我们去公园散步。');
  assert.equal(fetched.mock.callCount(), 4);
});

/** A page whose scripts run, in `charset`, and what it logged. */
async function page(
  script: string,
  options: {
    charset?: string;
    fetch?: (request: FetchRequest) => Promise<FetchResponse>;
    body?: string;
    onResource?: HtmlProps['onResource'];
  } = {},
): Promise<{ until(prefix: string): Promise<string> }> {
  const logs: string[] = [];
  await renderX11(
    h(Html, {
      source: `<!doctype html><html><body>${options.body ?? ''}<script>${script}</script></body></html>`,
      partial: false,
      baseUrl: 'https://example.test/page.html',
      charset: options.charset,
      onResource: options.onResource,
      scripts: {
        ...(options.fetch && { fetch: options.fetch }),
        log: (level: string, text: string) =>
          void logs.push(`${level}: ${text}`),
      },
    }),
    FONTS ? { width: 200, height: 100, fonts: FONTS } : { backend: 'mock' },
  );
  return {
    async until(prefix) {
      const end = Date.now() + 5000;
      const found = () => logs.find((l) => l.startsWith(`log: ${prefix}`));
      while (!found() && Date.now() < end) {
        await act(() => new Promise((r) => setTimeout(r, 10)));
      }
      const line = found();
      assert.ok(line, `no "${prefix}" in:\n${logs.join('\n')}`);
      return line.slice(`log: ${prefix}`.length);
    },
  };
}

const LOG =
  'function log() { console.log([].slice.call(arguments).join("|")); }';

scripted(
  'a page reads the encoding its document came in, in each of its names',
  async () => {
    const p = await page(
      LOG +
        'log("set", document.characterSet, document.charset, document.inputEncoding);' +
        'log("own", document.implementation.createHTMLDocument("x").characterSet);',
      { charset: 'x-sjis' },
    );
    assert.equal(await p.until('set|'), 'Shift_JIS|Shift_JIS|Shift_JIS');
    assert.equal(await p.until('own|'), 'UTF-8');
  },
);

scripted(
  'a script is decoded in the encoding its element named as it was put in, whatever its charset says after',
  async () => {
    // HTML 4.12.1.1, step 21; WPT's script-charset-03
    const p = await page(
      LOG +
        'var s = document.createElement("script"); s.src = "pl.js"; s.charset = "windows-1250";' +
        's.onload = function () { log("said", window.said); };' +
        'document.body.appendChild(s); s.charset = "utf-8";',
      {
        charset: 'UTF-8',
        onResource: (request) =>
          request.kind === 'script'
            ? {
                kind: 'script',
                bytes: new Uint8Array([
                  ...new TextEncoder().encode('window.said = "'),
                  ...[0x9c, 0xe6, 0xb9, 0xbf, 0x9f],
                  ...new TextEncoder().encode('";'),
                ]),
              }
            : null,
      },
    );
    assert.equal(await p.until('said|'), 'śćążź');
  },
);

scripted('a document a host says nothing of is UTF-8', async () => {
  const p = await page(LOG + 'log("set", document.characterSet);');
  assert.equal(await p.until('set|'), 'UTF-8');
});

scripted(
  "a frame's first about:blank is UTF-8, whatever the page is in",
  async () => {
    // DOM 4.5's default (WPT's html/browsers/windows/browsing-context)
    const p = await page(
      LOG +
        'var f = document.createElement("iframe"); document.documentElement.append(f);' +
        'log("set", document.characterSet, f.contentDocument.characterSet);',
      { charset: 'windows-1252' },
    );
    assert.equal(await p.until('set|'), 'windows-1252|UTF-8');
  },
);

scripted(
  "a link in a document of the page's but none it shows resolves its query in that document's encoding",
  async () => {
    const p = await page(
      LOG +
        'var d = new Document();' +
        'var a = d.createElementNS("http://www.w3.org/1999/xhtml", "a");' +
        'a.href = "http://example.org/?\\u00e4";' +
        'var b = document.createElement("a"); b.href = "http://example.org/?\\u00e4";' +
        'log("href", a.href, b.href);',
      { charset: 'windows-1252' },
    );
    assert.equal(
      await p.until('href|'),
      'http://example.org/?%C3%A4|http://example.org/?%E4',
    );
  },
);

scripted(
  'a TextDecoder takes every label, and answers with the name in lower case',
  async () => {
    const p = await page(
      LOG +
        'var names = ["utf8", "windows-1251", "koi8-u", "gbk", "x-sjis", "iso-8859-8-i", "x-user-defined", "utf-16"];' +
        'log("names", names.map(function (n) { return new TextDecoder(n).encoding; }).join(","));' +
        'function refused(label) { try { new TextDecoder(label); return "no"; } catch (e) { return e.name; } }' +
        'log("refused", refused("nonsense"), refused("replacement"), refused("hz-gb-2312"), refused(""));' +
        'log("bytes", new TextDecoder("windows-1251").decode(new Uint8Array([0xcf, 0xf0])));' +
        'log("kr", new TextDecoder("euc-kr").decode(new Uint8Array([0x81, 0x41])));',
    );
    assert.equal(
      await p.until('names|'),
      'utf-8,windows-1251,koi8-u,gbk,shift_jis,iso-8859-8-i,x-user-defined,utf-16le',
    );
    assert.equal(
      await p.until('refused|'),
      'RangeError|RangeError|RangeError|RangeError',
    );
    assert.equal(await p.until('bytes|'), 'Пр');
    assert.equal(await p.until('kr|'), '갂');
  },
);

scripted(
  'a TextDecoder’s stream, `fatal` and BOM are the standard’s, and a byte U+0001 is text',
  async () => {
    const p = await page(
      LOG +
        'var d = new TextDecoder("gb18030");' +
        'var out = [0x94, 0x39, 0xfc, 0x36].map(function (b) { return d.decode(new Uint8Array([b]), { stream: true }); }).join("");' +
        'log("stream", out + d.decode(), d.decode(new Uint8Array([0x41])));' +
        'function fatal(name, bytes) { try { return new TextDecoder(name, { fatal: true }).decode(new Uint8Array(bytes)); } catch (e) { return e.name; } }' +
        'log("fatal", fatal("euc-kr", [0xff]), fatal("utf-16le", [0x00]), fatal("iso-8859-3", [0xa5]), fatal("big5", [0x41]));' +
        'var bom = new TextDecoder("utf-16le");' +
        'log("bom", bom.decode(new Uint8Array([0xff, 0xfe, 0x41, 0x00])).length, new TextDecoder("utf-16le", { ignoreBOM: true }).decode(new Uint8Array([0xff, 0xfe, 0x41, 0x00])).length);' +
        'log("gb bom", new TextDecoder("gb18030").decode(new Uint8Array([0x84, 0x31, 0x95, 0x33])).charCodeAt(0));' +
        'log("one", new TextDecoder("windows-1252").decode(new Uint8Array([1])).charCodeAt(0));',
    );
    assert.equal(await p.until('stream|'), '\u{1f600}|A');
    assert.equal(await p.until('fatal|'), 'TypeError|TypeError|TypeError|A');
    assert.equal(await p.until('bom|'), '1|2');
    assert.equal(await p.until('gb bom|'), '65279');
    assert.equal(await p.until('one|'), '1');
  },
);

scripted(
  'a stream of text keeps a surrogate pair a chunk split, and each stream has the IDL’s shape',
  async () => {
    const p = await page(
      LOG +
        'var stream = new TextEncoderStream(); var writer = stream.writable.getWriter(); var reader = stream.readable.getReader();' +
        'var read = []; (function pull() { reader.read().then(function (r) { if (r.done) { log("bytes", read.join(",")); return; } read.push.apply(read, r.value); pull(); }); })();' +
        'writer.write("\\ud83d"); writer.write("\\ude00"); writer.close();' +
        'log("shape", Object.getPrototypeOf(TextDecoderStream) === Function.prototype, TextDecoderStream.length, "encoding" in TextDecoder.prototype, Object.keys(new TextDecoder()).filter(function (k) { return k[0] !== "_"; }).length);',
    );
    assert.equal(await p.until('bytes|'), '240,159,152,128');
    assert.equal(await p.until('shape|'), 'true|0|true|0');
  },
);

scripted(
  'a link’s query is in the document’s encoding, and `URL` keeps UTF-8',
  async () => {
    const p = await page(
      LOG +
        'var a = document.createElement("a"); a.href = "?\\u3042";' +
        'log("href", a.search, new URL("https://example.test/?\\u3042").search);',
      { charset: 'euc-jp' },
    );
    assert.equal(await p.until('href|'), '?%A4%A2|?%E3%81%82');
  },
);

scripted(
  'a frame is in what its bytes say, then in its parent’s encoding, and its text is decoded with it',
  async () => {
    const answers: Record<string, [string, number[]]> = {
      '/labelled': ['text/html; charset=big5', [0x88, 0x62]],
      '/inherits': ['text/html', [0x81, 0x41]],
      '/xml': ['application/xml', [...latin('<?xml version="1.0"?><a/>')]],
    };
    const p = await page(
      LOG +
        'var left = 3; document.querySelectorAll("iframe").forEach(function (f) {' +
        '  f.onload = function () {' +
        '    var d = f.contentDocument; log(f.id, d.characterSet, (d.body || d.documentElement).textContent);' +
        '  };' +
        '});',
      {
        charset: 'euc-kr',
        body: '<iframe id=one src=/labelled></iframe><iframe id=two src=/inherits></iframe><iframe id=three src=/xml></iframe>',
        fetch: async (request) => {
          const [type, bytes] = answers[new URL(request.url).pathname];
          return {
            url: request.url,
            status: 200,
            statusText: 'OK',
            redirected: false,
            headers: [['content-type', type]],
            body: new TextDecoder('latin1').decode(Uint8Array.from(bytes)),
            bytes: Uint8Array.from(bytes),
            type: 'basic',
          };
        },
      },
    );
    assert.equal(await p.until('one|'), 'Big5|Ê̄');
    assert.equal(await p.until('two|'), 'EUC-KR|갂');
    assert.ok((await p.until('three|')).startsWith('UTF-8|'));
  },
);

test("a form sends the entry list a page's script made, its formdata listeners' entries in it", () => {
  const doc = parseDocument(
    '<form method=post action="/go"><input name=q value=a></form>',
  );
  const form = (doc.children[0] as Element) ?? null;
  const sent = formSubmission(form, null, {
    base: 'https://example.test/',
    entries: [
      { name: 'q', value: 'a', file: false },
      { name: 'added', value: 'x\ny', file: false },
    ],
  });
  assert.equal(sent?.body, 'q=a&added=x%0D%0Ay');
  // with none, the controls as they are
  assert.equal(
    formSubmission(form, null, { base: 'https://example.test/' })?.body,
    'q=a',
  );
});

test("a file the page made goes in the entry list's multipart body with its own type and bytes", () => {
  // a custom element's `setFormValue(file)` (HTML 4.10.21.4, step 5.12),
  // which no control chose: WPT's ElementInternals-setFormValue
  const doc = parseDocument(
    '<form method=post enctype="multipart/form-data" action="/go"></form>',
  );
  const form = (doc.children[0] as Element) ?? null;
  const sent = formSubmission(form, null, {
    base: 'https://example.test/',
    entries: [
      {
        name: 'a',
        value: 'b\nc',
        file: true,
        made: {
          name: 'b\nc',
          type: 'text/plain',
          lastModified: 0,
          bytes: new TextEncoder().encode('xy'),
        },
      },
    ],
  });
  const body =
    typeof sent?.body === 'string'
      ? sent.body
      : new TextDecoder().decode(sent?.body as Uint8Array);
  assert.match(
    body,
    /name="a"; filename="b%0Ac"\r\nContent-Type: text\/plain\r\n\r\nxy\r\n/,
  );
});

scripted(
  'what HTML encoding-parses has its query in the document’s encoding, and `URL` keeps UTF-8',
  async () => {
    const p = await page(
      LOG +
        'history.pushState(null, "", "?h=\\u00e5"); log("push", location.search);' +
        'history.replaceState(null, "", "?r=\\u0444"); log("replace", location.search);' +
        'var es = new EventSource("x?\\u00e5"); log("es", es.url); es.close();' +
        'var b = document.createElement("base"); b.href = "/z?\\u00e5"; document.head.appendChild(b);' +
        'log("base", document.baseURI, new URL("?\\u00e5", document.baseURI).search);' +
        'log("element", b.href);',
      { charset: 'windows-1252' },
    );
    assert.equal(await p.until('push|'), '?h=%E5');
    // what windows-1252 cannot hold is a character reference
    assert.equal(await p.until('replace|'), '?r=%26%231092%3B');
    assert.equal(await p.until('es|'), 'https://example.test/x?%E5');
    assert.equal(await p.until('base|'), 'https://example.test/z?%E5|?%C3%A5');
    // a <base>'s own `href` too (HTML 4.2.3, against the fallback base URL)
    assert.equal(await p.until('element|'), 'https://example.test/z?%E5');
  },
);

scripted(
  "a frame's location is encoding-parsed in the encoding of the document whose script sets it",
  async () => {
    // HTML 7.2.4, relative to the entry settings object (WPT's
    // location-encoding-parse, on a frame of the page's realm)
    const asked: string[] = [];
    const p = await page(
      LOG +
        'var f = document.createElement("iframe"), once = false; f.src = "b.html";' +
        'f.onload = function () { if (once) return; once = true;' +
        '  f.contentWindow.location.href = "f?\\u00e5"; log("set", "1"); };' +
        'document.body.appendChild(f);',
      {
        charset: 'windows-1252',
        fetch: async (request) => {
          asked.push(request.url);
          return {
            url: request.url,
            status: 200,
            statusText: 'OK',
            redirected: false,
            headers: [['content-type', 'text/html']],
            body: '',
            type: 'basic',
          };
        },
      },
    );
    await p.until('set|');
    const end = Date.now() + 5000;
    while (!asked.some((u) => u.includes('/f?')) && Date.now() < end) {
      await act(() => new Promise((r) => setTimeout(r, 10)));
    }
    assert.ok(
      asked.includes('https://example.test/f?%E5'),
      `asked for: ${asked.join(' ')}`,
    );
  },
);

scripted(
  "a frame's location resolves against the document whose script sets it, not the frame's own address",
  async () => {
    // HTML 7.2.4, relative to the entry settings object (WPT's
    // redirect-to-about, which sends a frame at /common/blank.html to
    // resources/redirect.py beside the test)
    const asked: string[] = [];
    const p = await page(
      LOG +
        'var f = document.createElement("iframe"), once = false; f.src = "sub/b.html";' +
        'f.onload = function () { if (once) return; once = true;' +
        '  f.contentWindow.location.href = "next.html"; log("set", "1"); };' +
        'document.body.appendChild(f);',
      {
        fetch: async (request) => {
          asked.push(request.url);
          return {
            url: request.url,
            status: 200,
            statusText: 'OK',
            redirected: false,
            headers: [['content-type', 'text/html']],
            body: '',
            type: 'basic',
          };
        },
      },
    );
    await p.until('set|');
    const end = Date.now() + 5000;
    while (!asked.some((u) => u.includes('next.html')) && Date.now() < end) {
      await act(() => new Promise((r) => setTimeout(r, 10)));
    }
    assert.ok(
      asked.includes('https://example.test/next.html'),
      `asked for: ${asked.join(' ')}`,
    );
  },
);

scripted(
  'an XMLHttpRequest encoding-parses its URL in a windows-1252 document, where `fetch` parses its own as UTF-8',
  async () => {
    // XHR 3.6.1: `open()` encoding-parses. `send()` goes through `fetch`,
    // whose Request parses in UTF-8 since #2518, and an XHR's `?å` went as
    // `%C3%A5` (WPT's query-encoding/windows-1252.html?include=xhr)
    const asked: string[] = [];
    const p = await page(
      LOG +
        'var x = new XMLHttpRequest(); x.open("GET", "x?\\u00e5");' +
        'x.onload = function () { fetch("f?\\u00e5").then(function () { log("done", "1"); }); };' +
        'x.send();',
      {
        charset: 'windows-1252',
        fetch: async (request) => {
          asked.push(request.url);
          return {
            url: request.url,
            status: 200,
            statusText: 'OK',
            redirected: false,
            headers: [['content-type', 'text/plain']],
            body: '',
            bytes: new Uint8Array(0),
            type: 'basic',
          };
        },
      },
    );
    await p.until('done|');
    assert.deepEqual(
      asked.filter((url) => /\/[xf]\?/.test(url)),
      ['https://example.test/x?%E5', 'https://example.test/f?%C3%A5'],
    );
  },
);

scripted(
  'the Navigation API parses a URL as UTF-8 in a windows-1252 document, where `pushState` encoding-parses',
  async () => {
    const p = await page(
      LOG +
        'var n = 0; navigation.addEventListener("navigate", function (e) {' +
        '  n++; log("dest" + n, e.destination.url);' +
        '  if (n === 1) e.preventDefault();' +
        '  else e.intercept({ precommitHandler: function (c) { c.redirect("?r=\\u00e5"); } });' +
        '});' +
        'navigation.navigate("?n=\\u00e5").finished.catch(function () {});' +
        'navigation.navigate("?i").committed.then(function () { log("committed", location.search); });',
      { charset: 'windows-1252' },
    );
    assert.equal(
      await p.until('dest1|'),
      'https://example.test/page.html?n=%C3%A5',
    );
    assert.equal(await p.until('committed|'), '?r=%C3%A5');
  },
);

scripted(
  'a frame’s document a script wrote keeps its encoding for a `<base>`’s query',
  async () => {
    const p = await page(
      LOG +
        // once: a document written and closed tells its frame `load` again
        'var f = document.querySelector("iframe"); f.onload = function () { f.onload = null; var d = f.contentDocument; log("before", d.characterSet);' +
        'd.write("<!doctype html><base href=\\"/z?\\u00e5\\"><a href></a>"); d.close();' +
        'log("after", d.characterSet, d.baseURI, d.links[0].href); };',
      {
        charset: 'utf-8',
        body: '<iframe src=/blank></iframe>',
        fetch: async (request) => ({
          url: request.url,
          status: 200,
          statusText: 'OK',
          redirected: false,
          headers: [['content-type', 'text/html; charset=windows-1252']],
          body: '',
          bytes: new Uint8Array(0),
          type: 'basic',
        }),
      },
    );
    assert.equal(await p.until('before|'), 'windows-1252');
    assert.equal(
      await p.until('after|'),
      'windows-1252|https://example.test/z?%E5|https://example.test/z?%E5',
    );
  },
);

test('a fatal decoder starts afresh after an error, in the middle of a stream too', async () => {
  // WPT's encoding/textdecoder-fatal-streaming and textdecoder-mistakes
  for (const [label, bad] of [
    ['Shift_JIS', [0x82, 0xff, 0x41]],
    ['EUC-KR', [0xff, 0x41]],
    ['gb18030', [0x81, 0xff, 0x41]],
  ] as const) {
    const decoder = decoderFor(label)!;
    assert.equal(decoder.decode(Uint8Array.from(bad), true, true), null, label);
    assert.equal(decoder.decode(Uint8Array.of(0x42), false, true), 'B', label);
  }
  const page = await scriptedPage(
    `<script>
    var out = [];
    for (const label of ['utf-8', 'shift_jis', 'utf-16le']) {
      var d = new TextDecoder(label, { fatal: true });
      var bad = label === 'utf-16le' ? [0, 0xdc] : [0xff];
      try { d.decode(new Uint8Array(bad), { stream: true }); out.push('read'); } catch (e) { out.push(e.name); }
      // a byte order mark at the start of what follows is one again
      var next = label === 'utf-8' ? [0xef, 0xbb, 0xbf, 0x42] : label === 'utf-16le' ? [0xff, 0xfe, 0x42, 0] : [0x42];
      try { out.push(d.decode(new Uint8Array(next)).length); } catch (e) { out.push(e.name); }
    }
    console.log('R ' + out);
    </script>`,
  );
  assert.equal(await page.until('R'), 'TypeError,1,TypeError,1,TypeError,1');
});
