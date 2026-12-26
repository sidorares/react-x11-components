// <Html> — what the reader selects with the pointer: a click's caret, a
// double click's word and a triple click's paragraph, and the drag from
// each, with what a page's `getSelection()` reads of them; and the words a
// page's `modify` moves by, which are the same ones.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import type { DrawnNode } from 'react-x11';
import { act, cleanup, renderX11 } from 'react-x11/test';

import {
  Html,
  HtmlViewNode,
  preloadHtmlScripts,
} from '../../src/html/index.js';
import { FONTS } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** What a page's script says of its selection: its text and its two ends,
 *  each as its node's text and an offset, and its direction. */
const SAY =
  '<script>const say = (w) => { const s = getSelection(), t = (n) => n && (n.data ?? n.nodeName);' +
  ' console.log([w, String(s), t(s.anchorNode) + ":" + s.anchorOffset, t(s.focusNode) + ":" + s.focusOffset, s.direction].join("|")); };</script>';

const LINUX = 'Mozilla/5.0 (X11; Linux x86_64)';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)';

/** The keys a caret moves by, as X names them. */
const KEYS = {
  Home: 0xff50,
  Left: 0xff51,
  Up: 0xff52,
  Right: 0xff53,
  Down: 0xff54,
  End: 0xff57,
  Shift: 0xffe1,
  Control: 0xffe3,
  Alt: 0xffe9,
  Meta: 0xffeb,
  a: 0x61,
};

/** A page in a window of 400 by 300, what its `console.log` says, and the
 *  server's pointer. Text is 20px in lines of 40. */
async function page(body: string, scripts = true, userAgent = LINUX) {
  const log: string[] = [];
  const result = await renderX11(
    React.createElement(
      'box',
      { style: { width: 400, height: 300 } },
      React.createElement(Html, {
        source:
          '<!DOCTYPE html><html><head><style>body{margin:0;font-size:20px;line-height:40px}' +
          'p{margin:0}</style></head><body>' +
          `${scripts ? SAY : ''}${body}</body></html>`,
        partial: false,
        baseUrl: 'https://example.test/',
        ...(scripts && {
          scripts: {
            log: (_: string, text: string) => log.push(text),
            userAgent,
          },
        }),
      } as never),
    ),
    { width: 400, height: 300, fonts: FONTS! },
  );
  const step = async (ms = 20) => {
    await act(async () => {
      await wait(ms);
    });
    await wait(5);
  };
  await step(100);
  let node: HtmlViewNode | null = null;
  const find = (n: unknown): void => {
    if (n instanceof HtmlViewNode) node ??= n;
    for (const c of (n as { children?: unknown[] }).children ?? []) find(c);
  };
  find(result.windowNode);
  assert.ok(node, 'the document');
  const view = node as HtmlViewNode;
  const server = result.server!;
  /** Where a character of the document's text is, a third of the way in,
   *  so that it is the one the point is on and nearest the start of. */
  const on = (text: string): [number, number] => {
    const at = view.textContent().indexOf(text);
    assert.ok(at >= 0, text);
    const a = view.textCaretRect(at)!;
    const b = view.textCaretRect(at + 1)!;
    return [a.x + Math.max(1, (b.x - a.x) / 3), a.y + a.height / 2];
  };
  const move = async ([x, y]: [number, number]) => {
    server.injectPointerMove(Math.round(x), Math.round(y));
    await step();
  };
  const button = async (down: boolean, which = 1) => {
    server.injectButton(which, down);
    await step(2);
  };
  return {
    log,
    on,
    step,
    move,
    /** The last thing the page said, once `run` had it say. */
    said: () => log[log.length - 1],
    text: () => (view.parent as unknown as DrawnNode).selectedText(),
    /** So many presses at one place, the last held where `hold`. */
    press: async (at: [number, number], times = 1, hold = false, which = 1) => {
      await move(at);
      for (let i = 0; i < times; i += 1) {
        await button(true, which);
        if (!hold || i < times - 1) await button(false, which);
      }
    },
    view,
    /** A key, with what is held as it is pressed, and what the page says of
     *  its selection after. */
    key: async (name: keyof typeof KEYS, ...held: (keyof typeof KEYS)[]) => {
      const code = (key: keyof typeof KEYS): number =>
        server.keymap.keycodeForKeysym(KEYS[key]);
      for (const key of held) server.injectKey(code(key), true);
      server.injectKey(code(name), true);
      server.injectKey(code(name), false);
      for (const key of held) server.injectKey(code(key), false);
      await step();
      return log[log.length - 1];
    },
    shift: async (down: boolean) => {
      server.injectKey(server.keymap.keycodeForKeysym(0xffe1), down);
      await step();
    },
    release: () => button(false),
  };
}

const PARAGRAPHS =
  '<p>one word</p><p>under it, twice</p><div>of a<br>break</div>';

test('a double click takes the word it is on, up to a mark and to the end of its block, and a triple click its paragraph', async () => {
  const p = await page(PARAGRAPHS, false);
  // the document's text runs one block's straight on into the next one's
  await p.press(p.on('word'), 2);
  assert.equal(p.text(), 'word');
  await p.press(p.on('it,'), 2);
  assert.equal(p.text(), 'it', 'and not the comma');
  await p.press(p.on('nder'), 3);
  assert.equal(p.text(), 'under it, twice');
  await p.press(p.on('reak'), 3);
  assert.equal(p.text(), 'break', 'a forced break ends a paragraph');
});

test('a drag from a double click goes on by whole words, either way, with the word it began at', async () => {
  const p = await page('<p>one two three four</p>', false);
  await p.press(p.on('hree'), 2, true);
  assert.equal(p.text(), 'three');
  await p.move(p.on('our'));
  assert.equal(p.text(), 'three four');
  await p.move(p.on('wo'));
  assert.equal(p.text(), 'two three');
  await p.release();
  assert.equal(p.text(), 'two three');
});

test('a double click on a box that holds no text takes no word of another', async () => {
  // WPT's pointerevent_pointermove_after_pointerup_target_removed, whose
  // second press on an overlay took the last word of the page under it
  const p = await page(
    '<p>one word</p><p>under it</p><div style="position:absolute;left:0;top:40px;width:200px;height:100px"></div>',
    false,
  );
  await p.press([100, 60], 2);
  assert.equal(p.text(), '');
  await p.press([350, 20], 2);
  assert.equal(p.text(), 'word', 'past a line’s end, the last of the line');
});

test('a press dragged away is no click, and the next one there begins a new drag and takes no word', async () => {
  const p = await page('<p>one two three</p>', false);
  await p.press(p.on('one'), 1, true);
  await p.move(p.on('three'));
  await p.release();
  assert.notEqual(p.text(), '');
  await p.press(p.on('one'));
  assert.equal(p.text(), '');
});

test('a page reads the caret a click left, and selectionchange for it, where the text it had selected went on being its selection', async () => {
  const p = await page(
    PARAGRAPHS +
      '<script>document.addEventListener("selectionchange", () => say("change"));' +
      'getSelection().selectAllChildren(document.querySelector("p"));</script>',
  );
  await p.step(50);
  assert.equal(p.said(), 'change|one word|P:0|P:1|forward');
  await p.press(p.on('der'));
  await p.step(50);
  assert.equal(
    p.said(),
    'change||under it, twice:2|under it, twice:2|none',
    'collapsed where it was pressed',
  );
  // past the end of a line, the end of its text and not the next one's start
  await p.press([350, 20]);
  await p.step(50);
  assert.equal(p.said(), 'change||one word:8|one word:8|none');
});

test('a selection’s direction is the way the reader dragged, and none for a double click’s', async () => {
  const p = await page(
    '<p>one two three</p>' +
      '<script>document.addEventListener("mouseup", () => say("up"));</script>',
  );
  await p.press(p.on('three'), 1, true);
  await p.move(p.on('two'));
  await p.release();
  assert.equal(p.said(), 'up|two |one two three:8|one two three:4|backward');
  await p.press(p.on('one'), 1, true);
  await p.move(p.on('two'));
  await p.release();
  assert.equal(p.said(), 'up|one |one two three:0|one two three:4|forward');
  await p.press(p.on('wo'), 2);
  assert.equal(p.said(), 'up|two|one two three:4|one two three:7|none');
});

test('a drag over what user-select: none keeps out leaves the selection as it was, and goes on past it', async () => {
  // WPT's selection/drag-selection-extend-to-user-select-none
  const p = await page(
    '<p>first line</p><p style="user-select:none">no part of it</p><p>last line</p>',
    false,
  );
  await p.press(p.on('irst'), 1, true);
  await p.move(p.on('line'));
  assert.equal(p.text(), 'irst ');
  await p.move([20, 60]);
  assert.equal(p.text(), 'irst ', 'over what is kept out');
  await p.move([350, 100]);
  await p.release();
  assert.equal(p.text(), 'irst linelast line');
});

test('modify by a word ends with the block and before generated content, and where Hangul meets Latin letters', async () => {
  // WPT's selection-modify-extend-word-generated-content and
  // move-by-word-korean
  const p = await page(
    '<style>#m::before{content:"gen"}#m::after{content:"end"}</style>' +
      '<p>before</p><p id="m">middle line</p><p>after</p><p id="k">\ud76c\uc9c4DJ</p>' +
      '<script>const s = getSelection(), m = document.getElementById("m").firstChild, k = document.getElementById("k").firstChild;' +
      's.collapse(m, 3); s.modify("extend", "backward", "word"); say("back");' +
      's.collapse(m, 9); s.modify("extend", "forward", "word"); say("on");' +
      's.collapse(k, 0); s.modify("move", "forward", "word"); say("hangul");' +
      's.collapse(k, 4); s.modify("move", "backward", "word"); say("latin");</script>',
  );
  assert.deepEqual(
    p.log.map((l) =>
      l
        .split('|')
        .filter((_, i) => i !== 1)
        .join('|'),
    ),
    [
      'back|middle line:3|middle line:0|backward',
      'on|middle line:9|middle line:11|forward',
      'hangul|\ud76c\uc9c4DJ:2|\ud76c\uc9c4DJ:2|none',
      'latin|\ud76c\uc9c4DJ:2|\ud76c\uc9c4DJ:2|none',
    ],
  );
});

test('modify by a character goes over a <br> to the start of the text after it, and back a word to its first letter', async () => {
  // WPT's selection/modify.tentative
  const p = await page(
    '<pre id="b">foo<br>bar</pre><div id="w">\n  <b> foo</b></div>' +
      '<script>const s = getSelection(), b = document.getElementById("b"), w = document.querySelector("b").firstChild;' +
      's.collapse(b.firstChild, 3); s.modify("move", "forward", "character"); say("on");' +
      's.modify("move", "backward", "character"); say("back");' +
      's.collapse(w, 4); s.modify("move", "backward", "word"); say("word");</script>',
  );
  assert.deepEqual(p.log, [
    'on||bar:0|bar:0|none',
    'back||foo:3|foo:3|none',
    'word|| foo:1| foo:1|none',
  ]);
});

const HOST =
  '<style>div{line-height:40px}</style><p>above it</p><div id="h" contenteditable>one two three</div><p>below it</p>' +
  '<script>const h = document.getElementById("h");' +
  'document.addEventListener("contextmenu", (e) => e.preventDefault());' +
  'document.addEventListener("mouseup", () => say(document.activeElement.id));</script>';

test('a drag and a double click select in an editing host, which has the focus, and go no further than it', async () => {
  // a press there never reached the document's selection: nothing in a
  // contenteditable could be selected with the pointer
  const p = await page(HOST);
  await p.press(p.on('two'), 1, true);
  await p.move(p.on('hree'));
  await p.release();
  assert.equal(p.said(), 'h|two t|one two three:4|one two three:9|forward');
  assert.equal(p.text(), 'two t', 'and drawn as the reader’s');
  await p.press(p.on('two'), 1, true);
  await p.move([20, 100]);
  await p.release();
  assert.equal(
    p.said(),
    'h|two three|one two three:4|one two three:13|forward',
  );
  await p.press(p.on('two'), 1, true);
  await p.move([20, 20]);
  await p.release();
  assert.equal(p.said(), 'h|one |one two three:4|one two three:0|backward');
  await p.press(p.on('hree'), 2);
  assert.equal(p.said(), 'h|three|one two three:8|one two three:13|none');
});

test('a drag in an editing host back to where it began leaves the caret there', async () => {
  const p = await page(HOST);
  await p.press(p.on('two'), 1, true);
  await p.move(p.on('hree'));
  await p.move(p.on('two'));
  await p.release();
  assert.equal(p.said(), 'h||one two three:4|one two three:4|none');
});

test('any button moves an editing host’s caret, Shift extends its selection, and a secondary press on what is selected keeps it', async () => {
  // WPT's selection/contenteditable/modifying-selection-with-*
  const p = await page(HOST);
  await p.press(p.on('wo'));
  assert.equal(p.said(), 'h||one two three:5|one two three:5|none');
  await p.shift(true);
  await p.press(p.on('ree'));
  await p.shift(false);
  assert.equal(p.said(), 'h|wo th|one two three:5|one two three:10|forward');
  await p.press(p.on('three'), 1, false, 3);
  assert.equal(p.said(), 'h|wo th|one two three:5|one two three:10|forward');
  await p.press(p.on('ne'), 1, false, 3);
  assert.equal(p.said(), 'h||one two three:1|one two three:1|none');
  await p.press(p.on('ree'), 1, false, 2);
  assert.equal(p.said(), 'h||one two three:10|one two three:10|none');
});

/** An editing host with the focus, that says its selection after a key. */
const typed = (html: string, style = '') =>
  `<div id="h" contenteditable style="${style}">${html}</div>` +
  '<script>const h = document.getElementById("h"); h.focus();' +
  'h.addEventListener("keyup", (e) => /^(Shift|Control|Alt|Meta)$/.test(e.key) || say(e.key));</script>';

test('an editing host that takes the focus has its caret at the first place one goes, before its focus is told', async () => {
  // WPT's selection/contenteditable/initial-selection-on-focus and
  // initial-selection-during-focus-event-propagation
  const p = await page(
    '<div id="t" contenteditable></div>' +
      '<script>const t = document.getElementById("t");' +
      't.addEventListener("focus", () => say("focus"));' +
      'for (const html of ["<p>abc</p>", "<p> </p><p> <b> abc</b></p>", "<p><br></p>", "<ul><li><br></li></ul>",' +
      ' "<div><input>abc</div>", "<div><span></span><span contenteditable=false>no</span>abc</div>", ""]) {' +
      ' t.blur(); getSelection().removeAllRanges(); t.innerHTML = html; t.focus(); }</script>',
  );
  assert.deepEqual(p.log, [
    'focus||abc:0|abc:0|none',
    'focus|| abc:1| abc:1|none',
    'focus||P:0|P:0|none',
    'focus||LI:0|LI:0|none',
    'focus||DIV:0|DIV:0|none',
    'focus||DIV:0|DIV:0|none',
    'focus||DIV:0|DIV:0|none',
  ]);
});

test('the arrow keys move an editing host’s caret, and Shift extends its selection', async () => {
  // nothing moved it but the page: an arrow scrolled the document
  const p = await page(typed('<p>one two</p><p>four</p>'));
  assert.equal(await p.key('Right'), 'ArrowRight||one two:1|one two:1|none');
  assert.match(await p.key('Down'), /^ArrowDown\|\|four:[12]\|/);
  assert.equal(await p.key('End'), 'End||four:4|four:4|none');
  assert.match(await p.key('Up'), /^ArrowUp\|\|one two:3\|/);
  await p.key('Right');
  assert.equal(
    await p.key('Right', 'Shift'),
    'ArrowRight|t|one two:4|one two:5|forward',
  );
  assert.equal(
    await p.key('End', 'Shift'),
    'End|two|one two:4|one two:7|forward',
  );
  // over what is selected, to its end that way
  assert.equal(await p.key('Left'), 'ArrowLeft||one two:4|one two:4|none');
  assert.equal(await p.key('Home'), 'Home||one two:0|one two:0|none');
});

test('a word, a line’s end and the whole of an editing host are the platform’s keys', async () => {
  const html = '<p>one two</p><p>four</p>';
  const linux = await page(typed(html));
  assert.equal(
    await linux.key('Right', 'Control'),
    'ArrowRight||one two:3|one two:3|none',
  );
  assert.equal(await linux.key('End', 'Control'), 'End||four:4|four:4|none');
  assert.equal(
    await linux.key('Home', 'Control'),
    'Home||one two:0|one two:0|none',
  );
  assert.equal(
    await linux.key('a', 'Control'),
    'a|one two\n\nfour|DIV:0|DIV:2|forward',
  );
  await cleanup();
  const mac = await page(typed(html), true, MAC);
  assert.equal(
    await mac.key('Right', 'Alt'),
    'ArrowRight||one two:3|one two:3|none',
  );
  assert.equal(
    await mac.key('Right', 'Meta'),
    'ArrowRight||one two:7|one two:7|none',
  );
  assert.equal(await mac.key('Down', 'Meta'), 'ArrowDown||four:4|four:4|none');
});

test('the end of an editing host is after its last letter, or before a <br> with a line to itself', async () => {
  for (const [html, at] of [
    ['<p>a</p><p>bc <br></p>\n', 'bc :2'],
    ['<p>a</p><p><br></p>', 'P:0'],
    ['<p>a<br><br></p>', 'P:2'],
    ['<p>a<img></p>', 'P:2'],
    ['', 'DIV:0'],
  ]) {
    const p = await page(typed(html));
    assert.equal(await p.key('End', 'Control'), `End||${at}|${at}|none`, html);
    await cleanup();
  }
});

test('a page that cancels an arrow key keeps an editing host’s caret where it is', async () => {
  const p = await page(
    typed('<p>one</p>') +
      '<script>h.addEventListener("keydown", (e) => e.preventDefault());</script>',
  );
  assert.equal(await p.key('Right'), 'ArrowRight||one:0|one:0|none');
});

test('a caret goes down through lines with no text and past generated content, and keeps the place across it set out from', async () => {
  // WPT's selection/caret/move-around-generated-content
  const p = await page(
    '<style>li { list-style: none } ul { margin: 0; padding: 0 }' +
      'li::before { content: "*\\00a0"; display: inline-block }</style>' +
      typed(
        '<p>abcdefgh</p><ul><li>one</li><li><br></li><li>three</li></ul><p>vwxyz</p>',
      ),
  );
  for (let i = 0; i < 6; i += 1) await p.key('Right');
  assert.equal(await p.key('Down'), 'ArrowDown||one:3|one:3|none');
  assert.equal(await p.key('Down'), 'ArrowDown||LI:0|LI:0|none');
  assert.match(await p.key('Down'), /^ArrowDown\|\|three:[345]\|/);
  assert.equal(await p.key('Down'), 'ArrowDown||vwxyz:5|vwxyz:5|none');
  await p.key('Up');
  await p.key('Up');
  assert.equal(await p.key('Up'), 'ArrowUp||one:3|one:3|none');
  assert.equal(await p.key('Up'), 'ArrowUp||abcdefgh:6|abcdefgh:6|none');
});

test('a caret goes over what is not editable in a host as over one thing, and from one block’s end to the next one’s start', async () => {
  // WPT's modify-around-non-editable-span and
  // caret/move-around-contenteditable-false
  const p = await page(
    typed('<p>a</p><p><i contenteditable="false">no</i>b</p>'),
  );
  assert.equal(await p.key('Right'), 'ArrowRight||a:1|a:1|none');
  assert.equal(await p.key('Right'), 'ArrowRight||P:0|P:0|none');
  assert.equal(await p.key('Right'), 'ArrowRight||b:0|b:0|none');
  assert.equal(await p.key('Left'), 'ArrowLeft||P:0|P:0|none');
  assert.equal(await p.key('Left'), 'ArrowLeft||a:1|a:1|none');
});

test('Left and Right go the way they say through text that reads right to left', async () => {
  // WPT's selection/bidi/modify-move-by-character: one is before the letter
  // before in the text and the other after it
  const p = await page(typed('ab אבג cd'));
  const at: string[] = [];
  const walk = async (key: 'Left' | 'Right', times: number) => {
    at.length = 0;
    for (let i = 0; i < times; i += 1) {
      at.push((await p.key(key)).split('|')[2].split(':')[1]);
    }
    return at.join(' ');
  };
  assert.equal(await walk('Right', 9), '1 2 3 5 4 6 7 8 9');
  assert.equal(await walk('Left', 9), '8 7 6 4 5 3 2 1 0');
});

test('a range collapsed at the start of a paragraph is measured there, and not at the end of the one before', async () => {
  const p = await page(
    '<p>one</p><p id="b">two</p><script>const r = document.createRange();' +
      'r.setStart(document.getElementById("b").firstChild, 0);' +
      'const { x, y, width, height } = r.getBoundingClientRect(); console.log(x, y, width, height);</script>',
  );
  assert.equal(p.said(), '0 40 0 40');
});

test('a key that moves a caret, or types at it, scrolls it into view', async () => {
  const p = await page(
    typed(
      Array.from({ length: 12 }, (_, i) => `<p>line ${i}</p>`).join(''),
      'height: 100px; overflow: auto',
    ) +
      '<script>h.addEventListener("keyup", () => console.log(h.scrollTop));</script>',
  );
  await p.key('Down');
  assert.equal(p.said(), '0');
  await p.key('Down');
  const down = Number(p.said());
  assert.ok(down > 10 && down <= 20, `the third line, 120 down: ${down}`);
  await p.key('End', 'Control');
  assert.equal(p.said(), '380');
  await p.key('Home', 'Control');
  assert.ok(Number(p.said()) <= 13, `and back: ${p.said()}`);
});

test('what the reader selected is the page’s before it changes the text under it, and the same drag over new text is another selection', async () => {
  // WPT's selection/anchor-removal
  const p = await page(
    '<div id="d"></div><script>const d = document.getElementById("d");' +
      'const fill = () => { d.innerHTML = "<p>first</p><p>second</p>"; }; fill(); getSelection().removeAllRanges();' +
      'let n = 0; document.addEventListener("mouseup", () => { n += 1;' +
      ' if (n === 1) { d.firstChild.remove(); say("gone"); fill(); getSelection().removeAllRanges(); }' +
      ' else say("again"); });</script>',
  );
  for (let i = 0; i < 2; i += 1) {
    await p.press(p.on('rst'), 1, true);
    await p.move(p.on('cond'));
    await p.release();
  }
  assert.deepEqual(p.log, [
    'gone|se|DIV:0|second:2|forward',
    'again|rst\n\nse|first:2|second:2|forward',
  ]);
});
