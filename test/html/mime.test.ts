// A response's MIME type from its `Content-Type`, of one value or several
// (Fetch 3.1.7, "extract a MIME type", `src/html/mime.ts`), and what a
// script's runs by. The rows are WPT's fetch/content-type data.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  computedMimeType,
  determineNosniff,
  extractMimeType,
  identifyUnknownType,
  parseMimeType,
  splitHeaderValue,
} from '../../src/html/mime.js';
import { contentType } from '../../src/html/network.js';
import { judgeScript } from '../../src/html/scripts/script-origin.js';

test('a Content-Type of several values comes to the last that parses, with the charset an earlier one of its essence gave', () => {
  // [the values, the essence, the charset]
  const rows: [string[], string | null, string | null][] = [
    [['', 'text/plain'], 'text/plain', null],
    [['text/html', 'text/plain'], 'text/plain', null],
    [['text/plain;charset=gbk', 'text/html'], 'text/html', null],
    [['text/plain;charset=gbk', 'text/plain'], 'text/plain', 'gbk'],
    [
      ['text/plain;charset=gbk', 'text/plain;charset=windows-1252'],
      'text/plain',
      'windows-1252',
    ],
    [['text/html;charset=gbk', 'text/html;x=",text/plain'], 'text/html', 'gbk'],
    [['text/html;charset=gbk', 'text/plain', 'text/html'], 'text/html', null],
    [['text/plain', '*/*'], 'text/plain', null],
    [['*/*', 'text/html'], 'text/html', null],
    [['text/plain', '*/*;charset=gbk'], 'text/plain', null],
    [['text/html;"', '\\"', 'text/plain'], 'text/html', null],
    [['text/html;"', '\\"', 'text/plain', '";charset=GBK'], 'text/html', 'GBK'],
    [['text/html;"', '"', 'text/plain'], 'text/plain', null],
    [['"text/javascript"'], null, null],
    [['text/ javascript'], null, null],
    [['text/javascript\f'], null, null],
  ];
  for (const [values, essence, charset] of rows) {
    const got = extractMimeType(values.join(','));
    assert.deepEqual(
      got && [got.essence, got.charset],
      essence === null ? null : [essence, charset],
      JSON.stringify(values),
    );
  }
  // the network reads it so, its charset lower-cased
  assert.deepEqual(contentType('text/javascript; charset=Windows-1252, x/y'), {
    type: 'x/y',
    charset: null,
  });
  assert.deepEqual(
    contentType('text/javascript; charset=Windows-1252, text/javascript'),
    { type: 'text/javascript', charset: 'windows-1252' },
  );
});

test('a header value is split at the commas outside its quoted strings, and a MIME type parsed as MIME Sniffing has it', () => {
  assert.deepEqual(splitHeaderValue('a, "b,c" , d'), ['a', '"b,c"', 'd']);
  assert.deepEqual(splitHeaderValue('a,"b\\",c'), ['a', '"b\\",c']);
  assert.deepEqual(splitHeaderValue(''), ['']);
  const parsed = parseMimeType(' Text/HTML ; Charset="UTF-8" ; x ; y=');
  assert.equal(parsed?.type, 'text');
  assert.equal(parsed?.subtype, 'html');
  assert.deepEqual([...parsed!.params], [['charset', 'UTF-8']]);
  assert.equal(parseMimeType('text/'), null);
  assert.equal(parseMimeType('/html'), null);
});

test("a script under nosniff runs by the type its Content-Type's values come to", () => {
  // WPT's fetch/content-type/script: [the values, whether it runs]
  const rows: [string[], boolean][] = [
    [['x/x', 'text/javascript'], true],
    [['text/javascript', 'x/x'], false],
    [['text/javascript;"', 'x/x'], true],
    [['text/javascript', ''], true],
    [['text/javascript', 'error'], true],
    [['"text/javascript"'], false],
    [['text/javascript\f'], false],
  ];
  for (const [values, runs] of rows) {
    for (const headers of [
      values.map((v): [string, string] => ['Content-Type', v]),
      [['content-type', values.join(',')] as [string, string]],
    ]) {
      const judged = judgeScript(
        {
          text: '1',
          url: 'https://app.test/s.js',
          headers: [['x-content-type-options', 'nosniff'], ...headers],
        },
        'https://app.test/s.js',
        'https://app.test',
        null,
        false,
      );
      assert.equal(judged !== null, runs, JSON.stringify(headers));
    }
  }
});

test('nosniff is the first of the X-Content-Type-Options values, split as Fetch splits a header value', () => {
  // Fetch 3.5.4, "determine nosniff"; WPT's fetch/nosniff/parsing-nosniff:
  // only a space and a tab are trimmed, so a form feed or a vertical tab
  // after it makes another value, which a script with the wrong type runs
  // under, where a JavaScript trim took both for white space
  const rows: [string[], boolean][] = [
    [['nosniff'], true],
    [['NOSNIFF'], true],
    [[' nosniff\t'], true],
    [['nosniff,x'], true],
    [['"nosniff"'], false],
    [['nosniff\f'], false],
    [['nosniff\v'], false],
    [['nosniff\v,nosniff'], false],
    [['x', 'nosniff'], false],
    [[',nosniff'], false],
    [['', 'nosniff'], false],
    [[], false],
  ];
  for (const [values, nosniff] of rows) {
    const headers = values.map((v): [string, string] => [
      'X-Content-Type-Options',
      v,
    ]);
    assert.equal(determineNosniff(headers), nosniff, JSON.stringify(values));
    const judged = judgeScript(
      {
        text: '1',
        url: 'https://app.test/s.js',
        headers: [['content-type', 'text/plain'], ...headers],
      },
      'https://app.test/s.js',
      'https://app.test',
      null,
      false,
    );
    assert.equal(
      judged === null,
      nosniff,
      `a script, ${JSON.stringify(values)}`,
    );
  }
});

test('a navigation’s response is the type it says, or where it says nothing what its first bytes are, as MIME Sniffing’s rules identify an unknown type', () => {
  const bytes = (s: string | number[]): Uint8Array =>
    typeof s === 'string' ? new TextEncoder().encode(s) : new Uint8Array(s);
  // [the head, what a document may be scripted from finds it to be, what
  // anything else does]
  const rows: [string | number[], string, string][] = [
    ['<!DOCTYPE html><p>x', 'text/html', 'text/plain'],
    ['  \n<html>', 'text/html', 'text/plain'],
    ['<p>x', 'text/html', 'text/plain'],
    ['<b>bold', 'text/html', 'text/plain'],
    // a tag needs what ends one after it: `<br` is no `<b`
    ['<bra', 'text/plain', 'text/plain'],
    ['<!-- c -->', 'text/html', 'text/plain'],
    ['<?xml version="1.0"?><a/>', 'text/xml', 'text/plain'],
    ['%PDF-1.4', 'application/pdf', 'text/plain'],
    ['%!PS-Adobe-3.0', 'application/postscript', 'application/postscript'],
    // a byte order mark is text whatever follows it
    [[0xef, 0xbb, 0xbf, ...bytes('<html>')], 'text/plain', 'text/plain'],
    [[0xfe, 0xff, 0, 0x41], 'text/plain', 'text/plain'],
    [[0xff, 0xfe, 0x41, 0], 'text/plain', 'text/plain'],
    ['GIF89a', 'image/gif', 'image/gif'],
    [
      [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
      'image/png',
      'image/png',
    ],
    [[0xff, 0xd8, 0xff, 0xe0], 'image/jpeg', 'image/jpeg'],
    [
      [...bytes('RIFF'), 1, 2, 3, 4, ...bytes('WEBPVP8 ')],
      'image/webp',
      'image/webp',
    ],
    [[...bytes('OggS'), 0], 'application/ogg', 'application/ogg'],
    [[0x1f, 0x8b, 0x08, 0], 'application/x-gzip', 'application/x-gzip'],
    [
      [0, 0, 0, 0x18, ...bytes('ftypmp42'), 0, 0, 0, 0, ...bytes('isommp41')],
      'video/mp4',
      'video/mp4',
    ],
    ['plain words', 'text/plain', 'text/plain'],
    ['', 'text/plain', 'text/plain'],
    [
      [0x41, 0x00, 0x42],
      'application/octet-stream',
      'application/octet-stream',
    ],
  ];
  for (const [head, scriptable, not] of rows) {
    const label = JSON.stringify(head);
    assert.equal(identifyUnknownType(bytes(head), true), scriptable, label);
    assert.equal(identifyUnknownType(bytes(head), false), not, label);
  }
  const page = bytes('<html><p>x');
  const plain = bytes([0xef, 0xbb, 0xbf, ...bytes('Hello World!')]);
  // what it says, whatever its bytes are
  assert.equal(
    computedMimeType([['Content-Type', 'text/plain']], page),
    'text/plain',
  );
  assert.equal(
    computedMimeType([['content-type', 'text/html; charset=utf-8']], plain),
    'text/html',
  );
  // nothing, and the types that say nothing, are sniffed
  assert.equal(computedMimeType([], page), 'text/html');
  assert.equal(
    computedMimeType([['Content-Type', '*/*']], plain),
    'text/plain',
  );
  assert.equal(
    computedMimeType([['Content-Type', 'unknown/unknown']], page),
    'text/html',
  );
  assert.equal(
    computedMimeType([['Content-Type', 'application/unknown']], page),
    'text/html',
  );
  assert.equal(
    computedMimeType([['Content-Type', 'nonsense']], page),
    'text/html',
  );
  // and under `nosniff`, never as HTML
  assert.equal(
    computedMimeType([['X-Content-Type-Options', 'nosniff']], page),
    'text/plain',
  );
});
