// <Html> — a text field's own selection: where a script's focus and a press
// put its caret, what it keeps while another field has the focus, and where
// `selectionchange` is told of it.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { Html, preloadHtmlScripts } from '../../src/html/index.js';
import { FONTS } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A page of two fields 40px tall, one under the other, what its
 *  `console.log` says, and a press at a point. `at(f)` in it is a field's
 *  selection as text. */
async function page(script: string) {
  const log: string[] = [];
  const result = await renderX11(
    React.createElement(
      'box',
      { style: { width: 400, height: 300 } },
      React.createElement(Html, {
        source:
          '<!DOCTYPE html><html><head><style>body{margin:0}input{display:block;box-sizing:border-box;' +
          'width:300px;height:40px;border:1px solid;padding:0;font:20px monospace}</style></head><body>' +
          '<input id="a" value="some text"><input id="b" value="more of it">' +
          '<script>const a = document.getElementById("a"), b = document.getElementById("b");' +
          'const at = (f) => f.id + " " + f.selectionStart + "-" + f.selectionEnd;' +
          `${script}</script></body></html>`,
        partial: false,
        baseUrl: 'https://example.test/',
        scripts: { log: (_: string, text: string) => log.push(text) },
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
  const server = result.server!;
  return {
    log,
    step,
    press: async (x: number, y: number) => {
      server.injectPointerMove(x, y);
      await step();
      server.injectButton(1, true);
      await step();
      server.injectButton(1, false);
      await step();
    },
  };
}

test('a field a script focuses has its caret at its start, and one it gave a value at its end', async () => {
  // WPT's selection/user-select-on-input-and-contenteditable, whose click
  // past the end of a field's text moved a caret that was there already
  const p = await page(
    'a.focus(); b.value = "new"; setTimeout(() => { console.log(at(a)); b.focus(); setTimeout(() => console.log(at(b)), 50); }, 50);',
  );
  await p.step(200);
  assert.deepEqual(p.log, ['a 0-0', 'b 3-3']);
});

test('a field keeps what was selected in it while another has the focus and a selection, and has it again with the focus', async () => {
  // core keeps one range lit in a window
  const p = await page(
    'a.focus(); setTimeout(() => { a.setSelectionRange(1, 4); b.focus(); b.select();' +
      ' setTimeout(() => { console.log(at(a), at(b)); a.focus(); setTimeout(() => console.log(at(a), at(b)), 50); }, 50); }, 50);',
  );
  await p.step(250);
  assert.deepEqual(p.log, ['a 1-4 b 0-10', 'a 1-4 b 0-10']);
});

test('a field that selects its text as it takes the focus keeps it selected through the press that focused it', async () => {
  // WPT's selection/textcontrols/click-input-after-iframe-focus
  const p = await page(
    'a.addEventListener("focus", () => a.select()); a.addEventListener("click", () => console.log(at(a)));',
  );
  await p.press(60, 20);
  await p.press(60, 60);
  await p.press(30, 20);
  assert.deepEqual(p.log, ['a 0-9', 'a 0-9']);
  // and a press in it once it has the focus puts the caret there
  await p.press(60, 20);
  assert.match(p.log[2], /^a (\d)-\1$/);
});

test('a script’s focus of a field and what it selects there tell one selectionchange, at the field', async () => {
  // WPT's selection/textcontrols/selectionchange-on-shadow-dom
  const p = await page(
    'document.addEventListener("selectionchange", (e) => console.log(e.target.id || e.target.nodeName));' +
      'a.focus(); a.setSelectionRange(0, 1);',
  );
  await p.step(100);
  assert.deepEqual(p.log, ['a']);
});

test('the page’s selection is in the last field the focus came into, whatever has the focus since, and select() gives a field the focus', async () => {
  // WPT's selection/stringifier_editable_element
  const p = await page(
    'const says = () => console.log((document.activeElement.id || "body") + ":" + getSelection());' +
      'const c = document.createElement("button"); c.id = "c"; document.body.append(c);' +
      'a.select(); says(); c.focus(); says(); b.focus(); says();' +
      // one in a field the focus is not in is its own
      'a.setSelectionRange(1, 4); says(); a.focus(); says(); c.focus();' +
      'getSelection().removeAllRanges(); says(); a.select(); a.remove(); says();',
  );
  assert.deepEqual(p.log, [
    'a:some text',
    'c:some text',
    'b:',
    'b:',
    'a:ome',
    'c:',
    'body:',
  ]);
});
