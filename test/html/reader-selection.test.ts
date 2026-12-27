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

/** A page in a window of 400 by 300, what its `console.log` says, and the
 *  server's pointer. Text is 20px in lines of 40. */
async function page(body: string, scripts = true) {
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
          scripts: { log: (_: string, text: string) => log.push(text) },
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

test('a page’s extend() and modify() go on from where the reader pressed in a shadow tree, and not from its host', async () => {
  // WPT's selection/extend-selection-in-shadow-tree
  const p = await page(
    '<div><i></i><div id="host"></div></div><script>' +
      'const root = host.attachShadow({ mode: "open" }); root.innerHTML = "<span>shade</span>";' +
      'const does = [(s) => s.extend(root.firstChild.firstChild, 5), (s) => s.modify("extend", "forward", "character")];' +
      'document.addEventListener("mouseup", () => { does.shift()(getSelection()); say("then"); });</script>',
  );
  await p.press(p.on('ade'));
  assert.equal(p.said(), 'then|ade|shade:2|shade:5|forward');
  await p.press(p.on('hade'));
  assert.equal(p.said(), 'then|h|shade:1|shade:2|forward');
});

test('what the reader selects in a shadow tree is at its host for the page, which is handed none of its nodes but by getComposedRanges', async () => {
  // WPT's shadow-dom/leaktests/selection, as Chromium and WebKit have it
  const p = await page(
    '<div id="box"><i></i><div id="host"></div></div><p>after</p><script>' +
      'const root = host.attachShadow({ mode: "closed" }); root.innerHTML = "<span>shade</span>";' +
      'document.addEventListener("mouseup", () => { say("up"); const s = getSelection(), r = s.getRangeAt(0);' +
      ' console.log([r === s.getRangeAt(0), r.startContainer === box, s.isCollapsed, s.type,' +
      '  s.getComposedRanges({ shadowRoots: [root] })[0].startContainer.data,' +
      '  s.getComposedRanges()[0].endOffset].join()); });</script>',
  );
  await p.press(p.on('hade'), 1, true);
  await p.move(p.on('de'));
  await p.release();
  assert.deepEqual(p.log, [
    'up|ha|DIV:1|DIV:1|forward',
    'true,true,true,Caret,shade,2',
  ]);
  p.log.length = 0;
  // and one from the document into it ends at the host
  await p.press(p.on('fter'), 1, true);
  await p.move(p.on('ade'));
  await p.release();
  assert.equal(
    p.log[0].split('|').slice(2).join('|'),
    'after:1|DIV:1|backward',
  );
});
