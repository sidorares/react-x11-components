// <Html> — segment breaks (CSS Text 3, 4.1.2): a line break in collapsible
// white space is a space, but for one beside a zero width space, or between
// two characters that are both East Asian full-width, wide or half-width
// and not Hangul, which goes. WPT's
// `css/css-text/line-breaking/segment-break-transformation-*` hold the rest.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { cleanup } from 'react-x11/test';

import { render, view } from './harness.js';

afterEach(cleanup);

test('a segment break between Chinese or Japanese characters is no space', async () => {
  const { node } = await render(
    '<p>一些\n中文</p>' +
      '<p>一些 \n  中文</p>' +
      '<p>ＡＢ\nﾃｽﾄ</p>' +
      '<p>abc\n中文</p>' +
      '<p>테스트\n테스트</p>' +
      '<p>中文\n테스트</p>' +
      '<p>一些\u200b\n中文</p>' +
      '<p>ab\n\u200bcd</p>' +
      '<p style="white-space:pre-line">一些\n中文</p>',
  );
  const text = view(node).textContent();
  for (const want of [
    '一些中文',
    'ＡＢﾃｽﾄ',
    'abc 中文',
    '테스트 테스트',
    '中文 테스트',
    '一些\u200b中文',
    'ab\u200bcd',
    '一些\n中文',
  ]) {
    assert.ok(
      text.includes(want),
      `${JSON.stringify(want)} in ${JSON.stringify(text)}`,
    );
  }
  // the first two paragraphs both lose theirs
  assert.equal(text.split('一些中文').length - 1, 2, JSON.stringify(text));
});

test('a segment break after a zero width space goes, whatever inline boxes are between them', async () => {
  // WPT's css-text/white-space/seg-break-transformation-018
  const { node } = await render(
    '<p>ab<span>\u200b</span>\ncd</p>' +
      '<p>ef<b><i>\u200b</i></b><u> \n </u> gh</p>' +
      // a space is no break, and other text between them is
      '<p>ij<span>\u200b</span> kl</p>' +
      '<p>mn<span>\u200bo</span>\npq</p>',
  );
  const text = view(node).textContent();
  for (const want of [
    'ab\u200bcd',
    'ef\u200b gh',
    'ij\u200b kl',
    'mn\u200bo pq',
  ]) {
    assert.ok(
      text.includes(want),
      `${JSON.stringify(want)} in ${JSON.stringify(text)}`,
    );
  }
});

test('a segment break beside a wide punctuation mark goes in Chinese and Japanese, and a variation selector is no character beside one', async () => {
  // WPT's css-text/line-breaking/segment-break-transformation-punctuation-*
  // and -ignorable-1
  const { node } = await render(
    '<p lang="ja">\u5834\u5408\u3001\nEdge</p>' +
      '<p lang="zh-Hant">ab\n\uff08\u4e2d</p>' +
      '<p lang="ja">\u6587\uff01\u3000\ngh</p>' +
      '<p lang="ja">5E\n\uff5e\nFF</p>' +
      '<p lang="ja">\u845b\u{e0100}\n\u845b\ufe00\n\u845b</p>' +
      // not in another language, nor beside a letter, nor Hangul
      '<p lang="en">\u5834\u3001\ncd</p>' +
      '<p lang="ja">\u5834\u5408\nef</p>' +
      '<p lang="ja">\u3002\n\ud14c</p>',
  );
  const text = view(node).textContent();
  for (const want of [
    '\u5834\u5408\u3001Edge',
    'ab\uff08\u4e2d',
    '\u6587\uff01\u3000gh',
    '5E\uff5eFF',
    '\u845b\u{e0100}\u845b\ufe00\u845b',
    '\u5834\u3001 cd',
    '\u5834\u5408 ef',
    '\u3002 \ud14c',
  ]) {
    assert.ok(
      text.includes(want),
      `${JSON.stringify(want)} in ${JSON.stringify(text)}`,
    );
  }
});
