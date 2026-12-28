// Fullscreen 2 over a page and its frames, each a realm of its own where it
// has scripts, pressed and typed at through the in-process server. The rest of
// the API is `scripts.test.ts`'s. WPT's `fullscreen/` holds what is left.

import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { act, cleanup, renderX11 } from 'react-x11/test';
import { Html, preloadHtmlScripts } from '../../src/html/index.js';
import { FONTS } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function page(source: string) {
  const log: string[] = [];
  const result = await renderX11(
    React.createElement(
      'box',
      { style: { width: 400, height: 300 } },
      React.createElement(Html, {
        source: `<!DOCTYPE html><html><style>body{margin:0}</style><body>${source}</body></html>`,
        baseUrl: 'https://example.test/',
        partial: false,
        scripts: { log: (_: string, text: string) => log.push(text) },
      } as never),
    ),
    { width: 400, height: 300, fonts: FONTS! },
  );
  const { server } = result as unknown as {
    server: {
      injectPointerMove(x: number, y: number): void;
      injectButton(button: number, down: boolean): void;
      injectKey(code: number, down: boolean): void;
      keymap: { keycodeForKeysym(sym: number): number };
    };
  };
  const step = () => act(() => wait(20));
  return {
    log,
    /** Until the page has logged `n` lines, or two seconds. */
    said: async (n: number) => {
      const end = Date.now() + 2000;
      while (log.length < n && Date.now() < end) await step();
      // and nothing after them
      await step();
      await step();
      // a frame's `resize` comes at whichever update finds its view laid out
      const said = log.splice(0);
      const wide = (t: string) => t.startsWith('wide ');
      return [...said.filter((t) => !wide(t)), ...said.filter(wide)];
    },
    click: async (x: number, y: number) => {
      server.injectPointerMove(x, y);
      await step();
      server.injectButton(1, true);
      await step();
      server.injectButton(1, false);
      await step();
    },
    key: async (sym: number) => {
      const code = server.keymap.keycodeForKeysym(sym);
      server.injectKey(code, true);
      await step();
      server.injectKey(code, false);
      await step();
    },
    /** A key held, and repeating, until the page has said a line. */
    hold: async (sym: number, line: string) => {
      const code = server.keymap.keycodeForKeysym(sym);
      const end = Date.now() + 10_000;
      while (!log.includes(line) && Date.now() < end) {
        server.injectKey(code, true);
        await step();
      }
      server.injectKey(code, false);
      await step();
      return log.splice(0);
    },
  };
}
const ESCAPE = 0xff1b;

/** A frame of another origin, whose button makes its box fullscreen and whose
 *  second press leaves it. */
const PLAYER = (inner = '') =>
  `<style>body{margin:0}#b{display:block;width:100px;height:40px;margin:0}</style>` +
  `<div id=v><button id=b>go</button></div>${inner}<script>` +
  `const say=(t)=>top.postMessage(t,'*');` +
  `document.onfullscreenchange=()=>say('frame '+(document.fullscreenElement?.id??null));` +
  `onresize=()=>say('wide '+innerWidth);` +
  `b.onclick=()=>{ if(document.fullscreenElement) document.exitFullscreen(); else v.requestFullscreen().catch((e)=>say(e.name)); };` +
  `</script>`;
const framed = (html: string, more = '') =>
  `<iframe id="f" sandbox="allow-scripts" ${more} style="display:block;border:0;width:200px;height:100px" srcdoc="${html.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"></iframe>`;
const TOP =
  '<script>onmessage = (e) => console.log(e.data);' +
  'document.onfullscreenchange = (e) => console.log("page " + (document.fullscreenElement && document.fullscreenElement.id) + " " + (e.target.id || e.target.nodeName));</script>';

test("a player in another origin's frame fills the page's viewport, and leaves it by its button and by Escape", async () => {
  // it filled the frame, and the page around it knew nothing (WPT's
  // element-request-fullscreen-cross-origin)
  const p = await page(TOP + framed(PLAYER(), 'allow="fullscreen *"'));
  await p.said(0);
  await p.click(20, 20);
  // the document above hears first; its frame is as wide as the window
  assert.deepEqual(await p.said(3), ['page f f', 'frame v', 'wide 400']);
  await p.click(20, 20);
  assert.deepEqual(await p.said(3), ['page null f', 'frame null', 'wide 200']);
  await p.click(20, 20);
  assert.deepEqual(await p.said(3), ['page f f', 'frame v', 'wide 400']);
  await p.key(ESCAPE);
  assert.deepEqual(await p.said(3), ['page null f', 'frame null', 'wide 200']);
});

test("a frame's fullscreen goes up through every frame around it, and the page leaving it takes them all", async () => {
  const p = await page(
    TOP +
      '<script>addEventListener("message", (e) => { if (e.data === "leave") document.exitFullscreen(); });</script>' +
      framed(
        '<style>body{margin:0}</style>' +
          framed(
            PLAYER('<script>onkeydown=()=>say("leave")</script>'),
            'allow="fullscreen *"',
          ) +
          "<script>document.onfullscreenchange=()=>top.postMessage('middle '+(document.fullscreenElement?.id??null),'*')</script>",
        'allow="fullscreen *"',
      ),
  );
  await p.said(0);
  await p.click(20, 20);
  assert.deepEqual(await p.said(4), [
    'page f f',
    'middle f',
    'frame v',
    'wide 400',
  ]);
  await p.key(0x61);
  // each told in its own realm's update, whichever comes first
  const [, ...left] = await p.said(5);
  assert.deepEqual(left.sort(), [
    'frame null',
    'middle null',
    'page null f',
    'wide 200',
  ]);
});

test('Escape leaves all of the page’s fullscreen, whatever the page did with the key, and closes no popover with it', async () => {
  const p = await page(
    '<div id="a"><button id="b" style="display:block;width:100px;height:40px">go</button>' +
      '<div id="c" popover style="margin:100px 0 0">menu</div></div><script>' +
      'document.onfullscreenchange = () => console.log("change " + (document.fullscreenElement && document.fullscreenElement.id));' +
      'onkeydown = (e) => { e.preventDefault(); console.log("key " + e.key); };' +
      'b.onclick = () => a.requestFullscreen().then(() => { c.showPopover(); c.ontoggle = (e) => { if (e.newState === "closed") console.log("closed"); }; });' +
      '</script>',
  );
  await p.click(20, 20);
  assert.deepEqual(await p.said(1), ['change a']);
  await p.key(ESCAPE);
  assert.deepEqual(await p.said(2), ['key Escape', 'change null']);
});

test('the fullscreen element moved into another document leaves its own fullscreen, which hears of it at the document', async () => {
  // Fullscreen 2, the removing steps (WPT's fullscreen/model/move-to-iframe
  // and move-to-inactive-document): connected in the other, it was taken for
  // one that never left
  const p = await page(
    '<div id="a"><button id="b" style="display:block;width:100px;height:40px">go</button></div><iframe id="f"></iframe><script>' +
      'document.addEventListener("fullscreenchange", (e) => { console.log("change " + (document.fullscreenElement && document.fullscreenElement.id) + " " + e.target.nodeName);' +
      '  if (!document.fullscreenElement) return;' +
      '  f.contentDocument.addEventListener("fullscreenchange", () => console.log("other"));' +
      '  f.contentDocument.body.append(a); console.log("moved " + document.fullscreenElement); });' +
      'b.onclick = () => a.requestFullscreen();</script>',
  );
  await p.click(20, 20);
  assert.deepEqual(await p.said(3), [
    'change a DIV',
    'moved null',
    'change null #document',
  ]);
});

test('the root element fullscreen is as wide as the viewport, and event is still set once a promise its change settled goes on', async () => {
  // WPT's fullscreen-root-block-size and element-request-fullscreen
  const p = await page(
    '<button id="b" style="position:absolute;width:100px;height:40px">go</button><script>' +
      'const change = () => new Promise((r) => document.addEventListener("fullscreenchange", r, { once: true }));' +
      'b.onclick = async () => { const root = document.documentElement;' +
      '  await Promise.all([change(), root.requestFullscreen()]);' +
      '  console.log(event && event.type, root.getBoundingClientRect().width, getComputedStyle(root).position); };</script>',
  );
  await p.click(20, 20);
  assert.deepEqual(await p.said(1), ['fullscreenchange 400 static']);
});

test('under keyboardLock a tap of Escape is the page’s, and one held leaves fullscreen', async () => {
  // WPT's document-fullscreen-keyboard-lock-escape
  const p = await page(
    '<div id="a"><button id="b" style="display:block;width:100px;height:40px">go</button></div><script>' +
      'document.onfullscreenchange = () => console.log("change " + (document.fullscreenElement && document.fullscreenElement.id));' +
      'onkeydown = (e) => { if (!e.repeat) console.log("key " + e.key); };' +
      'b.onclick = () => a.requestFullscreen({ keyboardLock: "browser" });' +
      '</script>',
  );
  await p.click(20, 20);
  assert.deepEqual(await p.said(1), ['change a']);
  await p.key(ESCAPE);
  assert.deepEqual(await p.said(1), ['key Escape']);
  assert.deepEqual(await p.hold(ESCAPE, 'change null'), [
    'key Escape',
    'change null',
  ]);
});
