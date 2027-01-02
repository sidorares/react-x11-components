// <Html scripts> — the mouse and the keyboard as a page hears them: Pointer
// Events and UI Events, in the order a browser tells them, through the real
// input path (the in-process server's pointer and keys, core's dispatch,
// `<Html>`'s root, the realm). `fireEvent` is core's and starts past half of
// that, so nothing here uses it.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { act, cleanup, renderX11, screen } from 'react-x11/test';

import {
  Html,
  HtmlViewNode,
  preloadHtmlScripts,
} from '../../src/html/index.js';
import { HtmlSource } from '../../src/html/dom.js';
import type { Element } from '../../src/html/dom.js';
import { areaAt } from '../../src/html/image-map.js';
import { boxOf, FONTS } from './harness.js';

afterEach(cleanup);
// the engine is a chunk of its own, and a page's listeners are there only once
// it is: read on a slow runner after the wait below, the first test heard nothing
await preloadHtmlScripts();

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A page in a window of 400 by 300, what its `console.log` says, and the
 *  server's pointer and keys. */
async function page(
  source: string,
  baseUrl = 'https://example.test/',
  /** More of the box around `<Html>`: an application's handlers. */
  around: Record<string, unknown> = {},
) {
  const log: string[] = [];
  const result = await renderX11(
    React.createElement(
      'box',
      { style: { width: 400, height: 300 }, ...around },
      React.createElement(Html, {
        source: `<!DOCTYPE html><html><body>${source}</body></html>`,
        baseUrl,
        partial: false,
        scripts: { log: (_: string, text: string) => log.push(text) },
      } as never),
    ),
    { width: 400, height: 300, fonts: FONTS! },
  );
  const step = async () => {
    await act(async () => {
      await wait(20);
    });
    await wait(10);
  };
  await act(async () => {
    await wait(100);
  });
  const server = (
    result as unknown as {
      server: {
        injectPointerMove(x: number, y: number): void;
        injectButton(button: number, down: boolean): void;
        injectKey(code: number, down: boolean): void;
        keymap: { keycodeForKeysym(sym: number): number };
      };
    }
  ).server;
  return {
    log,
    server,
    step,
    move: async (x: number, y: number) => {
      server.injectPointerMove(x, y);
      await step();
    },
    press: async (button = 1) => {
      server.injectButton(button, true);
      await step();
    },
    release: async (button = 1) => {
      server.injectButton(button, false);
      await step();
    },
    key: async (sym: number) => {
      const code = server.keymap.keycodeForKeysym(sym);
      server.injectKey(code, true);
      await step();
      server.injectKey(code, false);
      await step();
    },
  };
}

const BOXES =
  '<style>body{margin:0}#a{width:100px;height:100px;background:#eee}' +
  '#b{width:100px;height:100px;background:#ddd}#c{width:50px;height:50px}</style>' +
  '<div id="a"><div id="c"></div></div><div id="b"></div>';
const LOGS = (types: string[], at = 'document') =>
  `<script>for (const n of ${JSON.stringify(types)}) ${at}.addEventListener(n, (e) => console.log(n + '@' + (e.target.id || e.target.localName)), true);</script>`;

test('a press on a scroll bar is told at its scroller, which elementFromPoint answers there, and clicks and selects nothing', async () => {
  // WPT's compat/pointerevent_mouse-pointer-on-scrollbar
  const p = await page(
    '<style>body{margin:0}#s{width:100px;height:100px;overflow-y:scroll}#in{height:400px}</style>' +
      '<div id="s"><div id="in">some text to select</div></div>' +
      LOGS(['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) +
      '<script>onmousemove = (e) => console.log(document.elementFromPoint(e.clientX, e.clientY).id);' +
      's.onmouseup = () => console.log(getSelection().type);</script>',
  );
  await p.move(50, 80);
  await p.move(96, 80);
  assert.deepEqual(p.log, ['in', 's']);
  p.log.length = 0;
  await p.press();
  await p.release();
  assert.deepEqual(p.log, [
    'pointerdown@s',
    'mousedown@s',
    'pointerup@s',
    'mouseup@s',
    'None',
  ]);
});

test('what a page puts under a still pointer is hovered by the time its mouseover is told', async () => {
  // WPT's uievents/mouse/layout_change_should_fire_mouseover
  const p = await page(
    '<style>body{margin:0}div{position:absolute;inset:0;width:100px;height:100px;color:red}div:hover{color:lime}</style>' +
      '<div id="a"></div><script>onclick = () => setTimeout(() => {' +
      'const b = document.createElement("div"); b.id = "b"; document.body.append(b);' +
      'b.onmouseover = () => console.log(getComputedStyle(b).color); });</script>',
  );
  await p.move(50, 50);
  await p.press();
  await p.release();
  for (let i = 0; i < 20 && !p.log.length; i += 1) await p.step();
  assert.deepEqual(p.log, ['rgb(0, 255, 0)']);
});

test('the pointer passes over a field, a menu, a frame and a player of pointer-events: none, and over inert ones, to what is under them', async () => {
  // each is mounted over the document, and took the press whatever the
  // element said; WPT's pointer-events-none-skip-scroll-in-iframe
  const p = await page(
    '<style>body{margin:0}div{height:40px}input,select,iframe{display:block;box-sizing:border-box;margin:0;width:100px;height:40px;border:0}' +
      '.off{pointer-events:none}</style>' +
      '<div id="a"><input id="i" class="off"></div><div id="b"><select id="s" class="off"><option>x</select></div>' +
      '<div id="c"><iframe id="f" class="off" srcdoc="<p>x"></iframe></div><div id="d" inert><input id="n"></div>' +
      LOGS(['mousedown']) +
      '<script>onmouseup = (e) => { if (e.clientX > 200) for (const e of [i, s, f, d]) e.className = "", e.inert = false; };</script>',
  );
  const pressed = async () => {
    p.log.length = 0;
    for (const y of [20, 60, 100, 140]) {
      await p.move(50, y);
      await p.press();
      await p.release();
    }
    return p.log.join(' ');
  };
  assert.equal(
    await pressed(),
    'mousedown@a mousedown@b mousedown@c mousedown@body',
  );
  // and the class taken off, which moves and paints nothing
  await p.move(300, 20);
  await p.press();
  await p.release();
  assert.equal(await pressed(), 'mousedown@i mousedown@s mousedown@n');
});

test('a user’s click runs the microtasks one listener queued before the next listener, and before its default action', async () => {
  // HTML 8.1.4.4, "clean up after running script": the stack is empty once
  // each callback of the user's event returns. A click a script makes has
  // the script under it, and its microtasks wait for the script
  const p = await page(
    '<style>body{margin:0}form{height:100px;margin:0}button{width:100px;height:100px}</style>' +
      '<form id="f"><button id="b"></button></form><script>' +
      'var r = [], b = document.getElementById("b"), f = document.getElementById("f");' +
      'function on(at, name) { at.addEventListener("click", function () {' +
      '  r.push(name);' +
      '  Promise.resolve().then(function () { r.push(name + " promise " + (window.event && window.event.type)); });' +
      '}); }' +
      'on(b, "button"); on(f, "form");' +
      'f.addEventListener("submit", function (e) { e.preventDefault(); r.push("submit"); console.log(r.join(", ")); r = []; });' +
      'b.click();' +
      '</script>',
  );
  await p.move(20, 20);
  await p.press();
  await p.release();
  assert.deepEqual(p.log, [
    'button, form, submit',
    'button promise undefined, form promise undefined, button, button promise click, form, form promise click, submit',
  ]);
});

test('the boundary events go to what is under the pointer, the pointer’s before the mouse’s, and then the move', async () => {
  const p = await page(
    BOXES +
      LOGS([
        'pointerover',
        'pointerenter',
        'pointerout',
        'pointerleave',
        'pointermove',
        'mouseover',
        'mouseenter',
        'mouseout',
        'mouseleave',
        'mousemove',
      ]),
  );
  await p.move(20, 20);
  p.log.length = 0;
  await p.move(20, 150);
  assert.deepEqual(p.log, [
    'pointerout@c',
    'pointerleave@c',
    'pointerleave@a',
    'pointerover@b',
    'pointerenter@b',
    'mouseout@c',
    'mouseleave@c',
    'mouseleave@a',
    'mouseover@b',
    'mouseenter@b',
    'pointermove@b',
    'mousemove@b',
  ]);
});

test('what a press takes out of the document moves the pointer to what held it, and the release is told there', async () => {
  const p = await page(
    BOXES +
      LOGS(['mouseover', 'mouseup', 'mousedown', 'mouseenter']) +
      `<script>document.getElementById('c').addEventListener('mousedown', (e) => e.target.remove());</script>`,
  );
  await p.move(20, 20);
  p.log.length = 0;
  await p.press();
  await p.release();
  // held there all along: over it again and never into it
  assert.deepEqual(p.log, ['mousedown@c', 'mouseover@a', 'mouseup@a']);
});

test('what comes under a pointer that did not move is told as boundary events, and the document’s hover follows', async () => {
  const p = await page(
    BOXES +
      LOGS(['pointerover', 'mouseover', 'pointermove']) +
      `<style>#n{position:absolute;left:0;top:0;width:100px;height:100px;background:red}#n:hover{background:lime}</style>` +
      `<script>document.addEventListener('click', () => { const n = document.createElement('div'); n.id = 'n'; document.body.appendChild(n); window.n = n; });</script>`,
  );
  await p.move(20, 20);
  await p.press();
  p.log.length = 0;
  await p.release();
  await wait(50);
  await p.step();
  await p.step();
  assert.deepEqual(p.log, ['pointerover@n', 'mouseover@n']);
});

test('a move’s samples are its coalesced events, each trusted and adding up to the move, on a secure page alone', async () => {
  const p = await page(
    BOXES +
      `<script>
      document.addEventListener('pointermove', (e) => {
        const list = e.getCoalescedEvents();
        console.log(JSON.stringify({ n: list.length, xs: list.map((c) => c.clientX),
          moved: list.reduce((n, c) => n + c.movementX, 0), by: e.movementX,
          trusted: list.every((c) => c.isTrusted && !c.bubbles && !c.cancelable),
          target: list.every((c) => c.target === e.target), inner: list[0].getCoalescedEvents().length,
          stamps: list.every((c, i) => !i || c.timeStamp >= list[i - 1].timeStamp) }));
      });
    </script>`,
  );
  await p.move(10, 10);
  p.log.length = 0;
  // three samples of the one frame ntk folds them into
  p.server.injectPointerMove(20, 10);
  p.server.injectPointerMove(30, 10);
  p.server.injectPointerMove(45, 10);
  await p.step();
  assert.deepEqual(JSON.parse(p.log[0]), {
    n: 3,
    xs: [20, 30, 45],
    moved: 35,
    by: 35,
    trusted: true,
    target: true,
    inner: 0,
    stamps: true,
  });
  const open = await page(
    `<script>console.log(String('getCoalescedEvents' in PointerEvent.prototype), String('onpointerrawupdate' in window))</script>`,
    'http://example.test/',
  );
  assert.equal(open.log[0], 'false false');
});

test('a pointer’s capture changes hands before its next event, with its boundary events, and a release ends it', async () => {
  const p = await page(
    BOXES +
      LOGS([
        'pointerover',
        'pointerout',
        'gotpointercapture',
        'lostpointercapture',
        'pointerup',
        'pointermove',
      ]) +
      `<script>document.getElementById('b').addEventListener('pointerdown', (e) => document.getElementById('c').setPointerCapture(e.pointerId));</script>`,
  );
  await p.move(50, 150);
  await p.press();
  p.log.length = 0;
  await p.move(55, 155);
  await p.release();
  assert.deepEqual(p.log, [
    'pointerout@b',
    'pointerover@c',
    'gotpointercapture@c',
    'pointermove@c',
    'pointerup@c',
    'lostpointercapture@c',
    'pointerout@c',
    'pointerover@b',
  ]);
});

test('a promise a lostpointercapture listener settles runs before the capture goes on, and may take out what was to have it', async () => {
  // HTML 8.1.4.4: the checkpoint after the listener, with the stack empty,
  // comes before gotpointercapture (WPT's lostpointercapture_remove_setcapture_node)
  const p = await page(
    BOXES +
      LOGS(['gotpointercapture', 'lostpointercapture']) +
      `<script>
        const a = document.getElementById('a'), b = document.getElementById('b'), c = document.getElementById('c');
        b.addEventListener('pointerdown', (e) => c.setPointerCapture(e.pointerId));
        c.addEventListener('pointermove', (e) => a.setPointerCapture(e.pointerId), { once: true });
        c.addEventListener('lostpointercapture', () => Promise.resolve().then(() => a.remove()));
      </script>`,
  );
  await p.move(50, 150);
  await p.press();
  await p.move(55, 155);
  await p.move(60, 160);
  await p.release();
  assert.deepEqual(p.log, ['gotpointercapture@c', 'lostpointercapture@c']);
});

test('a capture is kept through a moveBefore, and lost by a removal that puts its element straight back', async () => {
  // Pointer Events 3, 10.5; WPT's dom/nodes/moveBefore/pointer-events
  const p = await page(
    BOXES +
      `<div id="to"></div><script>
        const has = () => c.hasPointerCapture(at), said = [];
        let at = 0;
        c.addEventListener('pointerdown', (e) => {
          at = e.pointerId;
          c.setPointerCapture(at);
          to.moveBefore(c, null);
          said.push(has());
          a.append(c);
          said.push(has());
          c.setPointerCapture(at);
          document.body.append(a);
          said.push(has(), c.isConnected);
          c.setPointerCapture(at);
          said.push(has());
          console.log(said.join(' '));
        });
      </script>`,
  );
  await p.move(20, 20);
  await p.press();
  await p.release();
  assert.deepEqual(p.log, ['true false false true true']);
});

test('an element taken out as it hears it has the capture loses it at once, which the document hears before anything else of the pointer’s', async () => {
  // Pointer Events 3, 10.5; WPT's
  // pointerevent_lostpointercapture_for_disconnected_node
  const p = await page(
    BOXES +
      LOGS([
        'pointerover',
        'pointermove',
        'gotpointercapture',
        'lostpointercapture',
      ]) +
      `<script>
        const c = document.getElementById('c');
        document.getElementById('b').addEventListener('pointerdown', (e) => c.setPointerCapture(e.pointerId));
        c.addEventListener('gotpointercapture', () => c.remove());
      </script>`,
  );
  await p.move(50, 150);
  await p.press();
  p.log.length = 0;
  await p.move(55, 155);
  await p.release();
  assert.deepEqual(p.log, [
    'pointerover@c',
    'gotpointercapture@c',
    'lostpointercapture@undefined',
    'pointerover@b',
    'pointermove@b',
  ]);
});

test('what a page awaited a pointerup for runs before the boundary events of the same release', async () => {
  // HTML 8.1.4.4: the checkpoint after each listener, the stack empty (WPT's
  // pointerevent_boundary_events_in_capturing)
  const p = await page(
    BOXES +
      LOGS(['pointerdown', 'mousedown', 'pointerup', 'pointerout', 'mouseup']) +
      `<script>
        const b = document.getElementById('b'), c = document.getElementById('c');
        b.addEventListener('pointerdown', (e) => { c.setPointerCapture(e.pointerId); Promise.resolve().then(() => console.log('down')); });
        c.addEventListener('pointerup', () => Promise.resolve().then(() => console.log('up')));
      </script>`,
  );
  await p.move(50, 150);
  await p.press();
  await p.release();
  assert.deepEqual(p.log, [
    'pointerdown@b',
    'down',
    'mousedown@b',
    'pointerout@b',
    'pointerup@c',
    'up',
    'mouseup@c',
    'pointerout@c',
  ]);
});

test('a stroke dragged off the window goes on being told, and its release ends it', async () => {
  const p = await page(
    BOXES +
      LOGS(['pointermove', 'pointerup']) +
      `<script>document.addEventListener('pointerdown', () => {});</script>`,
  );
  await p.move(50, 50);
  await p.press();
  p.log.length = 0;
  await p.move(399, 50);
  await p.move(900, 900);
  await p.release();
  assert.equal(p.log[p.log.length - 1], 'pointerup@html');
  assert.ok(p.log.includes('pointermove@html'));
});

test('a click takes its own button’s press, whatever was pressed since, and the others are an auxclick', async () => {
  const p = await page(
    BOXES +
      `<script>for (const n of ['click', 'auxclick', 'contextmenu', 'dblclick'])
        document.addEventListener(n, (e) => { console.log([n, e.button, e.buttons, e.detail, e.pointerId, e.pointerType, e.constructor.name].join()); e.preventDefault(); });</script>`,
  );
  await p.move(50, 150);
  await p.press(1);
  await p.press(2);
  await p.release(2);
  await p.release(1);
  assert.deepEqual(p.log, [
    'auxclick,1,1,1,1,mouse,PointerEvent',
    'click,0,0,1,1,mouse,PointerEvent',
  ]);
  p.log.length = 0;
  await wait(500);
  await p.press(3);
  await p.release(3);
  assert.deepEqual(p.log, [
    'contextmenu,2,2,0,1,mouse,PointerEvent',
    'auxclick,2,0,1,1,mouse,PointerEvent',
  ]);
});

test('a page that cancels contextmenu keeps an application’s menu around it from opening', async () => {
  // what core's `<ContextMenu>` opens from: the bubble on a box around the
  // document, whether or not the press was cancelled
  const asked: number[] = [];
  const p = await page(
    BOXES + '<script>a.oncontextmenu = (e) => e.preventDefault();</script>',
    undefined,
    { onContextMenu: () => asked.push(1) },
  );
  await p.move(75, 75);
  await p.press(3);
  await p.release(3);
  assert.equal(asked.length, 0);
  await wait(500);
  await p.move(50, 150);
  await p.press(3);
  await p.release(3);
  assert.equal(asked.length, 1, 'a page that lets it be leaves the menu');
});

test('what a press counts is in its events, and a double click is told after its click', async () => {
  const p = await page(
    BOXES +
      `<script>for (const n of ['mousedown', 'mouseup', 'click', 'dblclick', 'pointerdown'])
        document.addEventListener(n, (e) => console.log(n + ':' + e.detail));</script>`,
  );
  await p.move(50, 150);
  await p.press();
  await p.release();
  await p.press();
  await p.release();
  assert.deepEqual(p.log, [
    'pointerdown:0',
    'mousedown:1',
    'mouseup:1',
    'click:1',
    'pointerdown:0',
    'mousedown:2',
    'mouseup:2',
    'click:2',
    'dblclick:2',
  ]);
});

test('a cancelled pointerdown keeps the mouse’s events back and not the click', async () => {
  const p = await page(
    BOXES +
      LOGS(['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) +
      `<script>document.addEventListener('pointerdown', (e) => e.preventDefault());</script>`,
  );
  await p.move(50, 150);
  await p.press();
  await p.release();
  assert.deepEqual(p.log, ['pointerdown@b', 'pointerup@b', 'click@b']);
});

test('a target is retargeted to the host outside a shadow tree, and a slot is on the path', async () => {
  const p = await page(
    `<div id="host"><span id="light">x</span></div><script>
    const host = document.getElementById('host');
    const root = host.attachShadow({ mode: 'closed' });
    root.innerHTML = '<div id="in"><slot id="s"></slot></div>';
    const light = document.getElementById('light');
    const inner = root.getElementById('in');
    const name = (n) => n === window ? 'window' : n.id || n.nodeName;
    inner.addEventListener('x', (e) => console.log('in', name(e.target), e.composedPath().map(name).join()));
    host.addEventListener('x', (e) => console.log('host', name(e.target), e.composedPath().map(name).join()));
    const made = inner.appendChild(document.createElement('b'));
    made.id = 'made';
    made.addEventListener('y', (e) => console.log('made', name(e.target)));
    document.addEventListener('y', (e) => console.log('doc', name(e.target), e.eventPhase, e.composedPath().map(name).join()));
    light.dispatchEvent(new Event('x', { bubbles: true, composed: true }));
    const y = new Event('y', { bubbles: true, composed: true });
    made.dispatchEvent(y);
    console.log('after', String(y.target === null), y.composedPath().length);
    const stay = new Event('z', { bubbles: true });
    document.addEventListener('z', () => console.log('crossed'));
    made.dispatchEvent(stay);
  </script>`,
  );
  assert.deepEqual(p.log, [
    'in light light,s,in,#document-fragment,host,BODY,HTML,#document,window',
    'host light light,host,BODY,HTML,#document,window',
    'made made',
    'doc host 3 host,BODY,HTML,#document,window',
    'after false 0',
  ]);
});

test('a relatedTarget in the same shadow tree as the target is told to nobody outside it', async () => {
  const p = await page(
    `<div id="host"></div><script>
    const host = document.getElementById('host');
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = '<i id="p"></i><i id="q"></i>';
    const [a, b] = root.children;
    a.addEventListener('mouseover', (e) => console.log('in', e.relatedTarget.id));
    host.addEventListener('mouseover', () => console.log('outside'));
    a.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, composed: true, relatedTarget: b }));
  </script>`,
  );
  assert.deepEqual(p.log, ['in q']);
});

test('at a target the capturing listeners run first, and `window.event` is the event a listener is in', async () => {
  const p = await page(
    `<div id="a"></div><script>
    const a = document.getElementById('a');
    a.addEventListener('x', () => console.log('bubble', window.event.type, String(event.eventPhase === event.AT_TARGET)));
    a.addEventListener('x', () => console.log('capture'), true);
    a.dispatchEvent(new Event('x'));
    console.log(String(window.event));
    const stopped = new Event('x');
    stopped.stopPropagation();
    a.dispatchEvent(stopped);
    console.log('end');
  </script>`,
  );
  assert.deepEqual(p.log, ['capture', 'bubble x true', 'undefined', 'end']);
});

test('a move nothing listens for asks the document nothing, and one that comes to listen hears no enter it missed', async () => {
  const p = await page(BOXES + `<script>window.go = () => {};</script>`);
  const original = HtmlViewNode.prototype.elementAtPoint;
  let asked = 0;
  HtmlViewNode.prototype.elementAtPoint = function (x, y) {
    asked += 1;
    return original.call(this, x, y);
  };
  try {
    await p.move(20, 20);
    await p.move(30, 150);
    await p.move(20, 20);
    assert.equal(asked, 0);
  } finally {
    HtmlViewNode.prototype.elementAtPoint = original;
  }
  const late = await page(
    BOXES +
      `<script>setTimeout(() => {
        for (const n of ['pointerover', 'pointerenter', 'mouseover', 'pointermove'])
          document.addEventListener(n, (e) => console.log(n + '@' + e.target.id), true);
      }, 150);</script>`,
  );
  await late.move(20, 20);
  await wait(200);
  await late.step();
  late.log.length = 0;
  await late.move(21, 21);
  assert.deepEqual(late.log, ['pointermove@c']);
});

test('an image’s map is what a pointer over the image is over', async () => {
  const p = await page(
    `<style>body{margin:0}img{display:block;width:100px;height:100px}</style>
    <div id="around"><img id="i" usemap="#m" src="data:image/gif;base64,R0lGODlhAQABAAAAACw="><map name="m" id="map">
      <area id="one" shape="rect" coords="0,0,50,50" href="#one">
      <area id="two" shape="circle" coords="75,75,20" href="#two"></map></div>` +
      LOGS(['pointerover', 'pointerenter']),
  );
  await p.move(10, 10);
  assert.deepEqual(p.log.slice(0, 1), ['pointerover@one']);
  assert.ok(p.log.includes('pointerenter@map'));
  assert.ok(!p.log.includes('pointerenter@i'));
  p.log.length = 0;
  await p.move(75, 75);
  assert.equal(p.log[0], 'pointerover@two');
  p.log.length = 0;
  await p.move(95, 10);
  assert.equal(p.log[0], 'pointerover@i');
});

test('a usemap names a map by what comes after its first #, and none where nothing does', () => {
  // HTML's rules for parsing a hash-name reference; WPT's hash-name-reference
  const finds = (use: string, name: string) => {
    const source = new HtmlSource();
    source.setSource(
      `<img usemap="${use}"><map name="${name}"><area shape="default"></map>`,
      true,
    );
    const [img, map] = source.document.children as Element[];
    return areaAt(img, source.document, 1, 1) === map.children[0];
  };
  assert.ok(finds('#a', 'a'));
  assert.ok(finds(' #a', 'a'));
  assert.ok(finds('https://example.org/#a', 'a'));
  assert.ok(finds('#a#b', 'a#b'));
  assert.ok(!finds('#', ''));
  assert.ok(!finds('a', 'a'));
});

test('an area’s coordinates are HTML’s list of numbers: apart by white space, commas and semicolons alone, and a polygon holds its edges', () => {
  // HTML 2.3.4.5 and 4.8.15.1; WPT's area-coords
  const hits = (shape: string, coords: string, x: number, y: number) => {
    const source = new HtmlSource();
    source.setSource('<img usemap="#x"><map name="x"><area></map>', true);
    const [img, map] = source.document.children as Element[];
    Object.assign((map.children[0] as Element).attribs, { shape, coords });
    return areaAt(img, source.document, x, y) === map.children[0];
  };
  for (const [coords, holds] of [
    ['2,2,10,10', true],
    ['2;2 10\t10', true],
    [',,2;,;2,;,10 \r\n10;;', true],
    ["='2,2,10,10' ", true],
    ['2in,2in,10cm,10cm', true],
    // a letter ends its number, and what is after it is no other
    ['2a2b20c20,2,10,10', true],
    ['2\v2\v10\v10', false],
    ['2\u20002\u200010\u200010', false],
    ['2,2,10ls/holidays/10/Canary+Islands', false],
    ['2,,10,10', false],
  ] as const) {
    assert.equal(hits('rect', coords, 3, 3), holds, coords);
    assert.equal(hits('rect', coords, 11, 9), false, coords);
  }
  const triangle = '100,100,120,100,100,120,300,';
  assert.deepEqual(
    [
      [101, 101],
      [119, 101],
      [100, 100],
      [118, 118],
      [121, 99],
    ].map(([x, y]) => hits('poly', triangle, x, y)),
    [true, true, true, false, false],
  );
});

test('offsets are from the target’s padding edge, through what turns it, and held as they were told', async () => {
  const p = await page(
    `<style>body{margin:0}#a{position:absolute;left:40px;top:20px;width:100px;height:100px;border:5px solid red;padding:3px;transform:scale(2);transform-origin:0 0}</style>
    <div id="a"></div><script>
    let kept;
    document.getElementById('a').addEventListener('mousedown', (e) => {
      kept = e;
      console.log([e.clientX, e.pageX, e.offsetX, e.offsetY, e.layerX].join());
      document.getElementById('a').style.left = '80px';
      console.log(String(e.offsetX), String(kept.pageX));
    });
  </script>`,
  );
  await p.move(90, 60);
  await p.press();
  // 50 across at a scale of 2 is 25 in, less the border of 5
  assert.deepEqual(p.log, ['90,90,20,15,50', '20 90']);
});

test('an offset is from the padding edge of the target as it is retargeted, an inline target’s from its containing block, of a tree just changed', async () => {
  // CSSOM View 7; WPT shadow-dom/MouseEvent-prototype-offsetX-offsetY
  const p = await page(
    `<style>body{margin:0}my-host{display:block;margin:10px 20px;padding:10px;width:180px;height:80px}</style>
    <my-host></my-host><script>
    const host = document.querySelector('my-host');
    const root = host.attachShadow({ mode: 'closed' });
    // read straight after the change, with no layout asked for in between
    root.innerHTML = '<div style="padding:10px"><span id="t" style="margin-left:5px">here</span></div>';
    const t = root.getElementById('t');
    const seen = [];
    for (const at of [t, host]) {
      at.addEventListener('mousedown', (e) => seen.push(e.offsetX + ',' + e.offsetY));
    }
    t.dispatchEvent(new MouseEvent('mousedown', { clientX: 51, clientY: 37, composed: true, bubbles: true }));
    console.log(seen.join(' '));
  </script>`,
  );
  await p.step();
  // the span is inline in a block at (30, 20); the host's padding edge is at
  // (20, 10)
  assert.deepEqual(p.log, ['21,17 31,27']);
});

test('a key in a field is a keydown, a keypress, a beforeinput, a textInput and an input with what it did', async () => {
  const p = await page(
    `<input id="f" value="ab"><script>
    const f = document.getElementById('f');
    for (const n of ['keydown', 'keypress', 'keyup', 'beforeinput', 'textInput', 'input', 'select'])
      f.addEventListener(n, (e) => console.log([n, e.inputType, e.data, e.key, e.code, e.keyCode, e.charCode, e.location, e.isTrusted].join()));
    window.addEventListener('load', () => { f.focus(); f.setSelectionRange(2, 2); });
  </script>`,
  );
  await p.step();
  await p.step();
  // the script's own, which moved the caret from the start of the text
  assert.deepEqual(p.log, ['select,,,,,,,,true']);
  p.log.length = 0;
  await p.key(0x63);
  assert.deepEqual(p.log, [
    'keydown,,,c,KeyC,67,0,0,true',
    'keypress,,,c,KeyC,99,99,0,true',
    'beforeinput,insertText,c,,,,,,true',
    'textInput,,c,,,,,,true',
    'input,insertText,c,,,,,,true',
    'keyup,,,c,KeyC,67,0,0,true',
  ]);
  p.log.length = 0;
  await p.key(0xff08);
  assert.ok(p.log.includes('input,deleteContentBackward,,,,,,,true'));
});

test('an arrow up or down in a number field steps it, told as a beforeinput, an input and a change, none but the first where that is cancelled', async () => {
  // WPT's input-events/input-events-arrow-key-on-number-input and its
  // -prevent-default and -delete-document twins: the keys did nothing
  const p = await page(
    `<input id="n" type="number" step="5" value="10"><script>
    const n = document.getElementById('n');
    for (const t of ['beforeinput', 'input', 'change'])
      n.addEventListener(t, (e) => console.log([t, e.inputType, e.data, n.value].join()));
    n.addEventListener('beforeinput', (e) => { if (window.cancel) e.preventDefault(); window.cancel = true; });
    window.addEventListener('load', () => n.focus());
  </script>`,
  );
  await p.step();
  await p.step();
  await p.key(0xff52);
  assert.deepEqual(p.log, [
    'beforeinput,insertReplacementText,15,10',
    'input,insertReplacementText,15,15',
    'change,,,15',
  ]);
  p.log.length = 0;
  await p.key(0xff54);
  assert.deepEqual(p.log, ['beforeinput,insertReplacementText,10,15']);
});

test('a cancelled beforeinput keeps what it was for out of the field', async () => {
  const p = await page(
    `<input id="f"><script>
    const f = document.getElementById('f');
    f.addEventListener('beforeinput', (e) => e.preventDefault());
    f.addEventListener('input', () => console.log('input'));
    window.addEventListener('load', () => f.focus());
    window.read = () => console.log('value:' + f.value);
    document.addEventListener('keyup', () => read());
  </script>`,
  );
  await p.step();
  await p.step();
  await p.key(0x61);
  assert.deepEqual(p.log, ['value:']);
});

test('a script’s selection in a field is told once a task, trusted', async () => {
  const p = await page(
    `<input id="f" value="abcdef"><script>
    const f = document.getElementById('f');
    f.addEventListener('select', (e) => console.log('select', String(e.isTrusted), String(e.bubbles), String(e.cancelable)));
    f.setSelectionRange(1, 2);
    f.setSelectionRange(1, 3);
    console.log('sync');
  </script>`,
  );
  await p.step();
  assert.deepEqual(p.log, ['sync', 'select true true false']);
});

test('a key that moves a field’s caret tells selectionchange at the field, bubbling', async () => {
  const p = await page(
    `<input id="f" value="hello"><script>
    const f = document.getElementById('f');
    document.addEventListener('selectionchange', (e) => console.log('doc', String(e.target === f), String(e.isTrusted)));
    f.focus();
    f.setSelectionRange(5, 5);
  </script>`,
  );
  await p.step();
  p.log.length = 0;
  await p.key(0xff08);
  assert.deepEqual(p.log, ['doc true true']);
});

test('a field’s selectionchange is composed: one in a shadow tree is heard at the document', async () => {
  const p = await page(
    `<div id="r"></div><script>
    const sh = document.getElementById('r').attachShadow({ mode: 'open' });
    const f = document.createElement('input');
    f.value = 'something';
    sh.append(f);
    document.addEventListener('selectionchange', (e) => console.log('doc', String(e.composed)));
    f.setSelectionRange(0, 1);
  </script>`,
  );
  await p.step();
  assert.deepEqual(p.log, ['doc true']);
});

test('a host’s beforeinput says what it will change, for as long as it is on its way', async () => {
  const p = await page(
    `<div id="e" contenteditable>abc</div><script>
    const e = document.getElementById('e');
    let kept;
    e.addEventListener('beforeinput', (ev) => {
      kept = ev;
      const [r] = ev.getTargetRanges();
      console.log(ev.inputType, r.constructor.name, r.startOffset, r.endOffset, r.startContainer.data);
    });
    e.addEventListener('input', () => console.log('after', kept.getTargetRanges().length));
    window.addEventListener('load', () => { e.focus(); getSelection().collapse(e.firstChild, 2); });
  </script>`,
  );
  await p.step();
  await p.step();
  await p.key(0xff08);
  assert.deepEqual(p.log, [
    'deleteContentBackward StaticRange 1 2 abc',
    'after 0',
  ]);
});

test('the interfaces are Web IDL’s: attributes on the prototypes, conversions, constants and the legacy initializers', async () => {
  const p = await page(
    `<script>
    const say = (v) => console.log(String(v));
    say(Object.getOwnPropertyDescriptor(MouseEvent.prototype, 'clientX').enumerable);
    say(Object.getOwnPropertyDescriptor(UIEvent.prototype, 'view').get.name);
    say('clientX' in Object.keys(new MouseEvent('x')));
    say(new MouseEvent('x', { button: 65537 }).button);
    say(new MouseEvent('x', { buttons: -1 }).buttons);
    try { new UIEvent('x', { view: {} }); } catch (e) { say(e.name); }
    try { new MouseEvent('x', { relatedTarget: {} }); } catch (e) { say(e.name); }
    try { new MouseEvent(); } catch (e) { say(e.name); }
    say(Object.getOwnPropertyDescriptor(KeyboardEvent, 'DOM_KEY_LOCATION_LEFT').writable);
    say(new KeyboardEvent('x').DOM_KEY_LOCATION_NUMPAD);
    say(new KeyboardEvent('x', { keyCode: 65 }).which);
    say(new KeyboardEvent('x', { modifierCapsLock: true }).getModifierState('CapsLock'));
    const m = document.createEvent('MouseEvents');
    m.initMouseEvent('t', true, false, window, 3, 1, 2, 3, 4, true, false, false, false, 2, document);
    say([m.type, m.detail, m.clientY, m.ctrlKey, m.button, m.relatedTarget === document, m.which]);
    say(document.createEvent('CompositionEvent') instanceof CompositionEvent);
    const t = document.createEvent('TextEvent');
    t.initTextEvent('foo');
    say(t.data);
    try { new TextEvent('x'); } catch (e) { say(e.name); }
    try { document.createEvent('NoSuchEvent'); } catch (e) { say(e.name); }
    const q = new PointerEvent('pointerdown', { tiltX: 45 });
    say([q.pointerId, q.pointerType, q.isPrimary, q.altitudeAngle === Math.PI / 4, q.azimuthAngle]);
    say(new PointerEvent('x', { altitudeAngle: Math.PI / 4, azimuthAngle: Math.PI / 2 }).tiltY);
    const c = document.createElement('button');
    c.addEventListener('click', (e) => say([e.pointerId, JSON.stringify(e.pointerType), e.isTrusted]));
    c.click();
  </script>`,
  );
  assert.deepEqual(p.log, [
    'true',
    'get view',
    'false',
    '1',
    '65535',
    'TypeError',
    'TypeError',
    'TypeError',
    'false',
    '3',
    '65',
    'true',
    't,3,4,true,2,true,3',
    'true',
    'undefined',
    'TypeError',
    'NotSupportedError',
    '0,,false,true,0',
    '45',
    '-1,"",false',
  ]);
});

test('a lock is the page’s: the mouse’s events go to the element at the point it was locked, with only their movement moving', async () => {
  const p = await page(
    `<style>body{margin:0}</style>
    <div id="a" style="width:100px;height:100px"></div>
    <div id="b" style="width:100px;height:100px"></div>
    <script>
    const a = document.getElementById('a');
    const b = document.getElementById('b');
    document.addEventListener('pointerlockerror', () => console.log('error'));
    document.addEventListener('pointerlockchange', () =>
      console.log('change ' + (document.pointerLockElement?.id ?? null)));
    a.requestPointerLock().catch((e) => console.log(e.name));
    a.addEventListener('pointerdown', (e) => {
      a.setPointerCapture(e.pointerId);
      a.requestPointerLock().then(() => {
        try { b.setPointerCapture(e.pointerId); } catch (x) { console.log(x.name); }
      });
    });
    a.addEventListener('gotpointercapture', () => console.log('got'));
    for (const n of ['pointermove', 'mousemove'])
      a.addEventListener(n, (e) => {
        if (document.pointerLockElement)
          console.log(n, e.clientX, e.clientY, e.movementX, e.movementY);
      });
    b.addEventListener('pointerover', () => console.log('over b'));
    a.addEventListener('click', () => {
      if (document.pointerLockElement) document.exitPointerLock();
    });
  </script>`,
  );
  await p.step();
  // with no gesture, nothing is locked
  assert.deepEqual(p.log, ['NotAllowedError', 'error']);
  p.log.length = 0;
  await p.move(10, 10);
  await p.press();
  // the capture asked for in the same press is let go before it is had
  assert.deepEqual(p.log, ['change a', 'InvalidStateError']);
  p.log.length = 0;
  // over b, and the events still go to a, at the point it was locked
  await p.move(20, 150);
  assert.deepEqual(p.log, [
    'pointermove 10 10 10 140',
    'mousemove 10 10 10 140',
  ]);
  p.log.length = 0;
  await p.release();
  assert.deepEqual(p.log, ['change null']);
  p.log.length = 0;
  await p.move(25, 150);
  assert.deepEqual(p.log, ['over b']);
});

test('a lock is let go of as its element leaves the document, and is told at the document alone', async () => {
  const p = await page(
    `<style>body{margin:0}</style>
    <div id="a" style="width:100px;height:100px"></div>
    <script>
    const a = document.getElementById('a');
    addEventListener('pointerlockchange', () => console.log('window'));
    document.addEventListener('pointerlockchange', (e) =>
      console.log('change', document.pointerLockElement?.id ?? null, e.bubbles));
    a.addEventListener('pointerdown', () => a.requestPointerLock().then(() => a.remove()));
  </script>`,
  );
  await p.step();
  await p.move(10, 10);
  await p.press();
  await p.step();
  assert.deepEqual(p.log, ['change a false', 'change null false']);
});

test('a selection the reader drags is told as it goes, and a page can turn one down as it starts', async () => {
  const text =
    '<p id="p" style="margin:0;font:20px monospace">hello world again</p>';
  const p = await page(
    text +
      `<script>
      document.addEventListener('selectstart', () => console.log('selectstart'));
      document.addEventListener('selectionchange', () => console.log('change', String(getSelection()).length > 0));
    </script>`,
  );
  await p.move(5, 10);
  await p.press();
  await p.move(60, 10);
  await p.move(120, 10);
  // the caret the press leaves first, and then what the drag selects
  assert.deepEqual(
    [...new Set(p.log)],
    ['selectstart', 'change false', 'change true'],
  );
  await p.release();
  const none = await page(
    text +
      `<script>
      document.addEventListener('selectstart', (e) => e.preventDefault());
      document.addEventListener('mouseup', () => console.log(JSON.stringify(String(getSelection()))));
    </script>`,
  );
  await none.move(5, 10);
  await none.press();
  await none.move(120, 10);
  await none.release();
  assert.deepEqual(none.log, ['""']);
});

test('a frame with no realm of its own has its pointer’s events heard in the page, and the page hears the frame’s element go over and out', async () => {
  const p = await page(
    `<style>body{margin:0}</style><div style="height:50px"></div>
    <iframe id="f" style="border:0;width:200px;height:100px" srcdoc='<body style="margin:0"><div id="s" style="width:100px;height:60px"></div>'></iframe>
    <script>
    const f = document.getElementById('f');
    f.addEventListener('load', () => {
      const s = frames[0].document.getElementById('s');
      for (const n of ['pointerdown', 'pointerup', 'click'])
        s.addEventListener(n, (e) => console.log('frame ' + n + ' ' + e.target.id));
      for (const n of ['pointerover', 'pointerout'])
        f.addEventListener(n, (e) => console.log('page ' + n + ' ' + e.target.id));
    });
    </script>`,
  );
  await p.step();
  await p.step();
  await p.move(20, 20);
  await p.move(20, 70);
  assert.deepEqual(p.log, ['page pointerover f']);
  p.log.length = 0;
  await p.press();
  await p.release();
  assert.deepEqual(p.log.slice(-3), [
    'frame pointerdown s',
    'frame pointerup s',
    'frame click s',
  ]);
});

test('a user’s event in a frame has the frame’s window for its view, and one in the page the page’s', async () => {
  // UI Events 3.1; WPT's pointerevent_pointermove_in_pointerlock asks it of
  // a locked mouse's moves
  const p = await page(
    `<style>body{margin:0}</style><div id="d" style="height:50px"></div>
    <iframe id="f" style="border:0;width:200px;height:100px" srcdoc='<body style="margin:0"><div id="s" style="width:100px;height:60px"></div>'></iframe>
    <script>
    const f = document.getElementById('f');
    f.addEventListener('load', () => {
      const s = frames[0].document.getElementById('s');
      for (const el of [s, document.getElementById('d')])
        for (const n of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'])
          el.addEventListener(n, (e) => console.log(n + ' ' + (e.view === window ? 'page' : e.view === frames[0] ? 'frame' : e.view)));
    });
    </script>`,
  );
  await p.step();
  await p.step();
  await p.move(20, 70);
  await p.press();
  await p.release();
  assert.deepEqual(
    p.log.splice(0),
    ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].map(
      (n) => `${n} frame`,
    ),
  );
  await p.move(20, 20);
  await p.press();
  await p.release();
  assert.deepEqual(
    p.log,
    ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].map(
      (n) => `${n} page`,
    ),
  );
});

test('a press on a button whose commandfor shows a popover is a press on that popover’s invoker, which light dismiss leaves showing', async () => {
  // HTML 6.12, "get the target popover": a button with a popover command
  // counts as its popover's invoker, as one with `popovertarget` does, so
  // a press on it hides none of the popovers up to that one, and the
  // toggle it then runs hides it once
  const p = await page(
    `<style>body{margin:0}button{display:block;width:100px;height:40px;margin:0;padding:0;border:0}
    #p{inset:auto;left:0;top:200px;margin:0;width:100px;height:40px}</style>
    <button id="t" commandfor="p" command="toggle-popover">t</button>
    <button id="s" commandfor="p" command="show-popover">s</button>
    <div id="p" popover>p</div>
    <script>
    document.getElementById('p').addEventListener('beforetoggle', (e) => console.log(e.newState));
    </script>`,
  );
  await p.move(50, 60);
  await p.press();
  await p.release();
  assert.deepEqual(p.log, ['open']);
  await p.press();
  await p.release();
  assert.deepEqual(p.log, ['open'], 'a second press on the invoker keeps it');
  await p.move(50, 20);
  await p.press();
  await p.release();
  assert.deepEqual(p.log, ['open', 'closed']);
});

test('an access key’s chord clicks its element as the keyboard does, at no point, and types nothing', async () => {
  // HTML 6.7.3; WPT's uievents/interface/keyboard-accesskey-click-event:
  // a click the keyboard makes is trusted, of pointer -1, and its offsets
  // are 0 (w3c/csswg-drafts#1070)
  const p = await page(
    `<button id="b" accesskey="g">go</button>
    <input id="i">
    <script>
    console.log(navigator.platform);
    const b = document.getElementById('b');
    console.log(b.accessKeyLabel.length > 0);
    for (const n of ['pointerdown', 'mousedown', 'click'])
      b.addEventListener(n, (e) =>
        console.log(n, e.isTrusted, e.pointerId, e.clientX, e.screenY, e.offsetX));
    document.getElementById('i').focus();
  </script>`,
  );
  await p.step();
  const mac = p.log[0] === 'MacIntel';
  assert.equal(p.log[1], 'true');
  p.log.length = 0;
  const hold = mac ? [0xffe3, 0xffe9] : [0xffe9];
  const codes = hold.map((s) => p.server.keymap.keycodeForKeysym(s));
  for (const c of codes) p.server.injectKey(c, true);
  await p.key(0x67);
  for (const c of codes.reverse()) p.server.injectKey(c, false);
  await p.step();
  assert.deepEqual(p.log, ['click true -1 0 0 0']);
});

test("a change is told on a blur after the user's edit, whatever a script set the value to in between", async () => {
  // what the field held when it took the focus is what the edit is
  // compared with, and a script's value is no edit (WPT's change-set-value):
  // an input listener that set the value back and forth took the edit for
  // the script's, and no change was told
  const p = await page(
    '<input id="i" value=""><script>' +
      'const i = document.getElementById("i"); let old = "", keys = 0;' +
      'i.addEventListener("input", () => { const now = i.value; i.value = old; i.value = now; old = now; });' +
      'i.addEventListener("change", () => console.log("change " + i.value));' +
      'i.addEventListener("keyup", () => {' +
      '  keys += 1;' +
      '  if (keys === 2) { i.blur(); console.log("blurred"); i.focus(); }' +
      '  if (keys === 3) { i.blur(); console.log("blurred"); }' +
      '});' +
      'i.focus(); i.value = "x"; i.blur(); i.value = ""; i.focus();' +
      '</script>',
  );
  await p.key(0x62); // b
  await p.key(0xff08); // BackSpace: back to what it held
  await p.key(0x62); // b
  // told as the second blur commits it, before the line after the blur
  assert.deepEqual(p.log, ['blurred', 'change b', 'blurred']);
});

test('a number field refuses a sign it could not hold where it goes', async () => {
  // as Chromium (WPT's number-invalid-scientific-key-events): a `-` at its
  // start, and a sign straight after an `e` with none after it, and no
  // other. A second sign after the `e` made the field invalid
  const p = await page(
    '<input id="n" type="number" step="any"><script>' +
      'const n = document.getElementById("n"); n.focus();' +
      'n.oninput = () => console.log(n.value + "|" + n.validity.valid);' +
      '</script>',
  );
  const LEFT = 0xff51;
  for (const sym of [0x31, 0x65, 0x2d, 0x31]) await p.key(sym);
  // after the `e`, where a sign is already: refused
  await p.key(LEFT);
  await p.key(LEFT);
  await p.key(0x2d);
  // at the start: taken
  await p.key(LEFT);
  await p.key(LEFT);
  await p.key(0x2d);
  assert.deepEqual(p.log, [
    '1|true',
    '|false',
    '|false',
    '1e-1|true',
    '-1e-1|true',
  ]);
});

test('a number typed with a trailing dot is the number, and one that is none leaves a required field missing as well as bad', async () => {
  // WPT's number-constraint-validation: `1.` reads `1`, where it read
  // nothing and was bad input; and `1.e` in a required field is bad input
  // and a value missing, where it was only the first
  const p = await page(
    '<input id="n" type="number"><input id="r" type="number" required><script>' +
      'const n = document.getElementById("n"), r = document.getElementById("r");' +
      'n.oninput = () => console.log("n " + n.value + "|" + n.validity.badInput);' +
      'r.oninput = () => console.log("r " + r.validity.badInput + "|" + r.validity.valueMissing);' +
      'n.focus();</script>',
  );
  await p.key(0x31);
  await p.key(0x2e);
  assert.equal(p.log.at(-1), 'n 1|false');
  p.log.length = 0;
  await p.key(0xff09); // Tab to the required one
  for (const sym of [0x31, 0x2e, 0x65]) await p.key(sym);
  assert.equal(p.log.at(-1), 'r true|true');
});

test('a key that would edit a read-only field leaves its caret where it was', async () => {
  // HTML 4.10.5.2.1 (WPT's selection-readonly-keyboard.tentative): no edit
  // and no beforeinput. The value stayed and the caret moved on
  const p = await page(
    '<input id="r" readonly value="abcdef"><script>' +
      'const r = document.getElementById("r"); r.focus(); r.setSelectionRange(2, 2);' +
      'r.addEventListener("beforeinput", () => console.log("beforeinput"));' +
      'r.addEventListener("keyup", () => console.log(r.value + "|" + r.selectionStart));' +
      '</script>',
  );
  await p.key(0x78); // x
  await p.key(0xff08); // BackSpace
  assert.deepEqual(p.log, ['abcdef|2', 'abcdef|2']);
});

test("a mouse's events at what a disabled control holds stop there, and a pointer's and an auxclick go on", async () => {
  // whatwg/html#2368, as Chromium has it (WPT's
  // disabled-event-dispatch.tentative): the press, the release and the
  // click reach the child and neither the control nor what is around it;
  // a form-associated custom element is a control. They went all the way
  const types = ['pointerdown', 'mousedown', 'mouseup', 'click', 'auxclick'];
  const listen = (id: string) =>
    `for (const n of ${JSON.stringify(types)}) document.getElementById('${id}').addEventListener(n, () => console.log(n + '@${id}'));`;
  const p = await page(
    '<style>body{margin:0}button,my-c{display:block;width:200px;height:100px;' +
      'margin:0;padding:0;border:0}span{display:block;width:100px;height:50px}</style>' +
      '<div id="parent"><button id="b" disabled><span id="bc">x</span></button>' +
      '<my-c id="m" disabled><span id="mc">x</span></my-c></div>' +
      `<script>customElements.define('my-c', class extends HTMLElement { static formAssociated = true; });` +
      `${listen('parent')}${listen('b')}${listen('bc')}${listen('m')}${listen('mc')}</script>`,
  );
  for (const [y, inner, control] of [
    [50, 'bc', 'b'],
    [120, 'mc', 'm'],
  ] as const) {
    await p.move(20, y);
    p.log.length = 0;
    await p.press();
    await p.release();
    assert.deepEqual(
      p.log,
      [
        `pointerdown@${inner}`,
        `pointerdown@${control}`,
        'pointerdown@parent',
        `mousedown@${inner}`,
        `mouseup@${inner}`,
        `click@${inner}`,
      ],
      control,
    );
    // on the control itself, past its child (a button centres what it
    // holds): no mouse's event, but an auxclick
    await p.move(150, y);
    p.log.length = 0;
    await p.press(2);
    await p.release(2);
    assert.deepEqual(
      p.log,
      [
        `pointerdown@${control}`,
        'pointerdown@parent',
        `auxclick@${control}`,
        'auxclick@parent',
      ],
      `${control}, its middle button`,
    );
  }
});

test('a disabled control hears the mouse move over it, and what holds it does too, and no script’s click', async () => {
  // whatwg/html#5886 (WPT's event-propagate-disabled.tentative)
  const p = await page(
    '<style>body{margin:0}button,my-c{display:block;width:200px;height:100px;' +
      'margin:0;padding:0;border:0}</style>' +
      '<div id="parent"><button id="b" disabled></button><my-c id="m" disabled></my-c></div>' +
      `<script>customElements.define('my-c', class extends HTMLElement { static formAssociated = true; });
       for (const id of ['parent', 'b', 'm'])
         for (const n of ['pointermove', 'mousemove', 'mousedown', 'click'])
           document.getElementById(id).addEventListener(n, () => console.log(n + '@' + id));
       for (const id of ['b', 'm']) document.getElementById(id).click();</script>`,
  );
  assert.deepEqual(p.log, []);
  for (const [y, id] of [
    [50, 'b'],
    [150, 'm'],
  ] as const) {
    p.log.length = 0;
    await p.move(150, y);
    await p.press();
    await p.release();
    assert.deepEqual(p.log, [
      `pointermove@${id}`,
      'pointermove@parent',
      `mousemove@${id}`,
      'mousemove@parent',
    ]);
  }
});

test('a disabled fieldset hears a click, a script’s and a mouse’s, and so does what holds it', async () => {
  // no engine takes a fieldset for the disabled control HTML 4.10.18.5 keeps
  // a click from (WPT's fieldset-event-propagation.tentative)
  const p = await page(
    '<style>body{margin:0}fieldset{width:200px;height:100px;margin:0;padding:0;border:0}' +
      'fieldset>*{display:block;width:100px;height:40px}</style>' +
      '<div id="around"><fieldset id="f" disabled><div id="in">x</div><button id="b">x</button></fieldset></div>' +
      '<script>for (const id of ["around", "f", "in", "b"])' +
      '  document.getElementById(id).addEventListener("click", () => console.log(id));</script>',
  );
  await p.move(20, 20);
  await p.press();
  await p.release();
  assert.deepEqual(p.log, ['in', 'f', 'around'], 'what it holds, clicked');
  p.log.length = 0;
  await p.move(150, 20);
  await p.press();
  await p.release();
  assert.deepEqual(p.log, ['f', 'around'], 'the fieldset itself');
  p.log.length = 0;
  await p.move(20, 60);
  await p.press();
  await p.release();
  assert.deepEqual(p.log, [], 'a button it disables');
  const q = await page(
    '<div id="around"><fieldset id="f" disabled><div id="in">x</div><button id="b">x</button></fieldset></div>' +
      '<script>for (const id of ["around", "f", "in", "b"])' +
      '  document.getElementById(id).addEventListener("click", () => console.log(id));' +
      'for (const id of ["in", "f", "b"]) document.getElementById(id).click();</script>',
  );
  assert.deepEqual(q.log, ['in', 'f', 'around', 'f', 'around']);
});

test("click() on an input with a picker spends the user's activation", async () => {
  // HTML 6.5.5, "show the picker, if applicable" (WPT's click-user-gesture):
  // it kept the activation for whatever came next
  const p = await page(
    '<style>body{margin:0}#b{width:100px;height:50px}</style>' +
      '<button id="b">b</button><script>' +
      'document.getElementById("b").onclick = () => {' +
      '  const r = [];' +
      '  for (const t of ["text", "date"]) {' +
      '    const i = document.createElement("input"); i.type = t;' +
      '    const before = navigator.userActivation.isActive;' +
      '    i.click();' +
      '    r.push(t + ":" + before + ">" + navigator.userActivation.isActive);' +
      '  }' +
      '  console.log(r.join(","));' +
      '};</script>',
  );
  await p.move(20, 20);
  await p.press();
  await p.release();
  assert.deepEqual(p.log, ['text:true>true,date:true>false']);
});

test("a disabled customizable drop-down's picker does not open on a press", async () => {
  // its button is the document's to draw, and its press opened the picker
  // whatever (WPT's select-disabled)
  const p = await page(
    '<style>body{margin:0}select{appearance:base-select;width:120px;height:40px}</style>' +
      '<select id="s" disabled><option>one</option><option>two</option></select><script>' +
      'const s = document.getElementById("s");' +
      'document.addEventListener("pointerup", () => setTimeout(() => console.log("open " + s.matches(":open")), 50));' +
      '</script>',
  );
  await p.move(20, 20);
  await p.press();
  await p.release();
  for (let i = 0; i < 20 && !p.log.length; i++) await p.step();
  assert.deepEqual(p.log, ['open false']);
});

test('a popover that is fullscreen cannot be shown as a popover', async () => {
  // HTML 6.12, "check popover validity", its fullscreen flag (WPT's
  // popover-top-layer-combinations): it showed, in the top layer twice
  const p = await page(
    '<style>body{margin:0}#b{width:100px;height:50px}</style>' +
      '<button id="b">b</button><div id="p" popover>p</div><script>' +
      'const pop = document.getElementById("p");' +
      'document.getElementById("b").onclick = () => pop.requestFullscreen().then(() => {' +
      '  try { pop.showPopover(); console.log("shown " + pop.matches(":popover-open")); }' +
      '  catch (e) { console.log(e.name + " " + pop.matches(":popover-open")); }' +
      '});</script>',
  );
  await p.move(20, 20);
  await p.press();
  await p.release();
  for (let i = 0; i < 20 && !p.log.length; i++) await p.step();
  assert.deepEqual(p.log, ['InvalidStateError false']);
});

test('a press on a customizable drop-down dragged to an option and released there chooses it, and one that never moved leaves the picker open', async () => {
  // HTML 4.10.7 has an option chosen as the button comes up, and every menu
  // here is used so (WPT's select-click-drag-option): the release chose
  // nothing, and the picker stayed down
  const p = await page(
    '<style>body{margin:0}select,::picker(select){appearance:base-select}' +
      '#s,option{width:120px;height:40px;box-sizing:border-box;margin:0;padding:0;border:0}' +
      '#s::picker(select){border:0;padding:0;margin:0;top:anchor(top);left:anchor(left)}</style>' +
      '<select id="s"><option>one</option><option>two</option></select><script>' +
      'const s = document.getElementById("s");' +
      's.addEventListener("change", () => console.log("change " + s.value));' +
      'addEventListener("mouseup", () => setTimeout(() => console.log(s.value + " " + s.matches(":open")), 50));' +
      '</script>',
  );
  const settled = async (n: number) => {
    for (let i = 0; i < 40 && p.log.length < n; i++) await p.step();
  };
  // the picker opens over its button, its first option under the pointer
  await p.move(20, 20);
  await p.press();
  await p.release();
  await settled(1);
  assert.deepEqual(p.log, ['one true']);
  await p.press();
  await p.release();
  await settled(2);
  assert.deepEqual(p.log.slice(1), ['one false']);
  await p.press();
  await p.move(20, 60);
  await p.release();
  await settled(4);
  assert.deepEqual(p.log.slice(2), ['change two', 'two false']);
});

const PICKER =
  '<style>body{margin:0}select,::picker(select){appearance:base-select}' +
  '#s,option{height:20px;box-sizing:border-box;margin:0;padding:0;border:0}' +
  '#s::picker(select){border:0;padding:0;margin:0}</style>';
/** Say where the focus is, and the select, once a key's work is done. */
const WHERE =
  'const s = document.getElementById("s"), at = () => { const a = document.activeElement; return a.id || a.localName; };' +
  'addEventListener("keyup", () => console.log(at() + " " + s.value + " " + s.matches(":open")));';

test("a customizable drop-down's keys: past hidden options, by what is typed, a page at a time, and Tab shuts it", async () => {
  // WPT's customizable-select/select-keyboard-*, select-type-to-search and
  // select-home-end-pagedown-pageup
  const p = await page(
    PICKER +
      // three options of the least height one has
      '<style>#s::picker(select){height:72px}</style>' +
      '<select id="s"><option id="a">alpha</option><option hidden>beta</option>' +
      '<option id="c">cat</option><option id="k">cow</option>' +
      Array.from(
        { length: 9 },
        (_, i) => `<option id="o${i}">${i}</option>`,
      ).join('') +
      '</select><button id="b">b</button><script>' +
      WHERE +
      's.addEventListener("keypress", (e) => e.preventDefault());' +
      's.focus();</script>',
  );
  for (const sym of [
    0xff53, 0xff54, 0xff52, 0x63, 0x63, 0xff56, 0xff55, 0xff0d,
  ]) {
    await p.key(sym);
  }
  assert.deepEqual(p.log, [
    'a alpha true', // Right opens it
    'c alpha true', // Down, past the hidden one
    'a alpha true', // Up
    'c alpha true', // c
    'k alpha true', // and c again
    'o1 alpha true', // Page Down, by the three it shows
    'k alpha true', // Page Up, back to the first it shows
    's cow false', // Enter, though the page cancelled its keypress
  ]);
  await p.key(0xff54);
  await p.key(0xff09);
  assert.deepEqual(p.log.slice(8), ['k cow true', 'b cow false']);
});

test('a picker that holds more than options opens at its first focusable area, Tab goes on in it, and a vertical one takes the arrows across', async () => {
  // WPT's select-dialog-mode-focus and select-vertical-writing-mode-navigation
  const p = await page(
    PICKER +
      '<select id="s"><a id="link" href="#">link</a><option id="a">one</option>' +
      '<button id="in">in</button><option id="c">two</option></select><script>' +
      WHERE +
      's.focus();</script>',
  );
  for (const sym of [0x20, 0xff09, 0xff09, 0xff1b]) await p.key(sym);
  assert.deepEqual(p.log, [
    'link one true',
    'a one true',
    'in one true',
    's one false',
  ]);
  const v = await page(
    PICKER +
      '<style>#s{writing-mode:vertical-rl;height:auto}</style>' +
      '<select id="s"><option id="a">one</option><option id="c">two</option></select><script>' +
      WHERE +
      's.focus();</script>',
  );
  for (const sym of [0x20, 0xff51, 0xff53]) await v.key(sym);
  assert.deepEqual(v.log, ['a one true', 'c one true', 'a one true']);
});

test('a customizable list box is one stop, its keys move the focus alone, and Space and a click turn an option over', async () => {
  // WPT's customizable-select-listbox/ keyboard and mouse behaviour
  const p = await page(
    '<style>body{margin:0}select{appearance:base-select;display:block;border:0}</style>' +
      '<select id="m" multiple><option>one</option><option>two</option><option disabled>no</option></select>' +
      // alike the first but for its id: it was drawn as no customizable one
      '<select multiple><option id="t">twin</option></select><button id="b">b</button><script>' +
      'const m = document.getElementById("m");' +
      'const say = () => console.log(document.activeElement.text + " [" + [...m.selectedOptions].map((o) => o.value) + "]");' +
      'addEventListener("keyup", say);' +
      'm.focus(); console.log(document.activeElement.localName + " " + getComputedStyle(document.getElementById("t")).display);' +
      '</script>',
  );
  const keys = [0xff09, 0x20, 0xff54, 0xff54, 0x20, 0x20, 0x6f, 0xff09];
  for (const sym of keys) await p.key(sym);
  assert.deepEqual(p.log, [
    'body flex',
    'one []', // Tab, to its first option
    'one [one]', // Space
    'two [one]', // Down
    'two [one]', // and no further, the last being disabled
    'two [one,two]',
    'two [one]',
    'one [one]', // o
    'twin [one]', // Tab, past the rest of it
  ]);
  await p.move(30, 36);
  await p.press();
  await p.release();
  // the click gave it the focus too
  await p.key(0xffe1);
  assert.deepEqual(p.log.slice(9), ['two [one,two]']);
});

test('a select multiple of size 1 is a drop-down that says how many it has, and its picker stays down as options are turned over', async () => {
  // whatwg/html#8189; WPT's customizable-select-multiple-popup/
  const p = await page(
    '<style>body{margin:0}</style><select id="m" multiple size="1" required>' +
      '<option>one</option><option>two</option><option>three</option></select><script>' +
      'const m = document.getElementById("m");' +
      'const say = () => console.log([...m.selectedOptions].map((o) => o.value) + " " + m.matches(":open") + " " + m.matches(":user-valid"));' +
      'addEventListener("keyup", say); addEventListener("mouseup", () => setTimeout(say, 20));' +
      'm.focus();</script>',
  );
  const el = screen.all(
    (n) => n.kind === 'htmlview',
  )[0] as unknown as HtmlViewNode;
  // the first text in it, its picker's being after it
  const caption = () => {
    const texts = (box: unknown): string[] => {
      const at = box as { text?: string; children: unknown[] };
      return [at.text ?? '', ...at.children.flatMap(texts)].filter(Boolean);
    };
    return texts(boxOf(el, 'm'))[0];
  };
  assert.equal(caption(), '0 selected');
  for (const sym of [0x20, 0x20, 0xff54, 0xff0d]) await p.key(sym);
  assert.deepEqual(p.log, [
    ' true false',
    'one true true',
    'one true true',
    'one,two true true',
  ]);
  assert.equal(caption(), '2 selected');
  await p.key(0x20);
  await p.key(0xff1b);
  assert.deepEqual(p.log.slice(4), ['one true true', 'one false true']);
  assert.equal(caption(), 'one');
});

test('a click on the label of a drop-down opens its picker, and an access key of an option chooses it', async () => {
  // WPT's select-label-click and commands/option/option-accesskey
  const p = await page(
    PICKER +
      '<label id="l" for="s" style="display:block;height:30px">label</label>' +
      '<select id="s"><option>one</option><option>two</option></select>' +
      '<select id="m" multiple><option accesskey="e" selected>e</option><option accesskey="f">f</option></select><script>' +
      'const s = document.getElementById("s"), m = document.getElementById("m"), l = document.getElementById("l");' +
      'm.addEventListener("change", () => console.log("change " + [...m.selectedOptions].map((o) => o.value)));' +
      'l.click(); console.log("script " + s.matches(":open"));' +
      's.addEventListener("click", () => setTimeout(() => console.log("user " + s.matches(":open")), 0));' +
      '</script>',
  );
  await p.move(10, 15);
  await p.press();
  await p.release();
  assert.deepEqual(p.log, ['script false', 'user true']);
  await p.key(0xff1b);
  const down = (sym: number, on: boolean) =>
    p.server.injectKey(p.server.keymap.keycodeForKeysym(sym), on);
  // Alt+Shift, which every platform takes
  for (const sym of [0xffe9, 0xffe1]) down(sym, true);
  await p.key(0x66);
  await p.key(0x65);
  for (const sym of [0xffe1, 0xffe9]) down(sym, false);
  await p.step();
  assert.deepEqual(p.log.slice(2), ['change e,f', 'change f']);
});

test('an input made a button while its field has the focus is clicked by a key at once, and hears no blur', async () => {
  // WPT's pointerevent_click_is_a_pointerevent: the field is mounted until
  // the next render, and took the key
  const p = await page(
    '<style>body{margin:0}#i{width:100px;height:30px}</style><input id="i"><script>' +
      'const i = document.getElementById("i");' +
      'for (const n of ["focus", "blur"]) i.addEventListener(n, () => console.log(n));' +
      'i.addEventListener("click", (e) => { console.log("click " + e.pointerId + " " + i.type);' +
      '  if (i.type === "text") setTimeout(() => { i.type = "button"; i.focus(); console.log("ready"); }, 30); });</script>',
  );
  // the key comes before the next render, as a test's or a quick user's does
  const code = p.server.keymap.keycodeForKeysym(0xff0d);
  const push = p.log.push.bind(p.log);
  p.log.push = (text) => {
    if (text === 'ready') {
      setTimeout(() => {
        p.server.injectKey(code, true);
        p.server.injectKey(code, false);
      }, 0);
    }
    return push(text);
  };
  await p.move(20, 15);
  await p.press();
  await p.release();
  for (let i = 0; i < 20 && p.log.length < 4; i++) await p.step();
  await p.step();
  assert.deepEqual(
    [...p.log],
    ['focus', 'click 1 text', 'ready', 'click -1 button'],
  );
});

/** A page's steps until it has said `lines`, and it is held to them. */
async function says(
  p: Awaited<ReturnType<typeof page>>,
  lines: string[],
  why: string,
) {
  for (let i = 0; i < 100 && p.log.length < lines.length; i += 1) {
    await p.step();
  }
  assert.deepEqual(p.log.splice(0), lines, why);
}

const INVOKERS = `<style>body{margin:0}
  button{display:block;width:100px;height:40px;margin:0;padding:0;border:0;interest-delay:0s}
  #t{inset:auto;left:200px;top:0;margin:0;padding:0;border:0;width:100px;height:40px}
  </style><button id="a" interestfor="t">a</button>
  <button id="b" interestfor="t">b</button><button id="out">out</button>
  <div id="t" popover><button id="in">in</button></div>
  <script>const t = document.getElementById('t'), a = document.getElementById('a');
  const state = () => [a.matches(':interest-source'), t.matches(':interest-target'), t.matches(':popover-open')].map(Number).join('');
  for (const n of ['interest', 'loseinterest'])
    t.addEventListener(n, (e) => console.log(n, e.source.id, e.cancelable, state()));
  t.addEventListener('toggle', (e) => console.log(e.newState, state()));
  onkeyup = (e) => { if (e.key === 's') console.log('state', state()); };
  // what the keys go to
  document.getElementById('out').focus();</script>`;

test('the pointer over an interest invoker shows the popover its interestfor names, which keeps it while the pointer is in it', async () => {
  // Interest Invokers; WPT's html/semantics/interestfor
  const p = await page(INVOKERS);
  await p.move(50, 20);
  await says(
    p,
    ['interest a true 000', 'open 111'],
    'told first, then shown, and the pseudo-classes match',
  );
  await p.move(250, 20);
  await p.key(0x73);
  await says(p, ['state 111'], 'in the popover the interest stays');
  // another invoker of the same popover takes it over
  await p.move(50, 60);
  await says(
    p,
    ['loseinterest a true 111', 'interest b true 000', 'open 011'],
    'one invoker at a time',
  );
  await p.move(50, 100);
  await says(
    p,
    ['loseinterest b true 011', 'closed 000'],
    'off both, it is lost and the popover hides',
  );
});

test('the focus on an interest invoker shows interest, Escape loses it with no delay, and the focus given back shows none', async () => {
  const p = await page(
    `${INVOKERS}<script>
    a.style.interestDelayEnd = '10000s';
    a.focus();
    onfocusin = (e) => console.log('focus', e.target.id);
    t.addEventListener('loseinterest', (e) => e.preventDefault());</script>`,
  );
  await says(p, ['interest a true 000', 'open 111'], 'by the focus');
  await p.key(0xff09);
  await says(p, ['focus in'], 'Tab goes into the popover, which stays');
  await p.key(0xff1b);
  await says(
    p,
    ['loseinterest a false 111', 'focus a', 'closed 000'],
    'not to be cancelled, and back at the invoker with no interest',
  );
});

test('an interest invoker waits for its delay, a disabled one and a link that goes nowhere invoke nothing, and one taken out loses its interest unsaid', async () => {
  const p = await page(
    `${INVOKERS}<a id="l" interestfor="t">l</a><script>
    a.style.interestDelayStart = '10000s';
    const b = document.getElementById('b');
    onkeydown = (e) => {
      if (e.key === 'd') { b.disabled = true; }
      if (e.key === 'e') { b.disabled = false; b.style.interestDelay = '0s'; }
      if (e.key === 'x') { b.remove(); console.log('gone', t.matches(':interest-target')); }
    };
    console.log(a.interestForElement === t, new InterestEvent('x', { source: a }).source === a, getComputedStyle(a).userSelect);</script>`,
  );
  await says(p, ['true true none'], 'the attribute reflected, and the event');
  await p.move(50, 20);
  await p.key(0x73);
  await says(p, ['state 000'], 'nothing before its delay');
  await p.key(0x64);
  await p.move(50, 60);
  await p.key(0x73);
  await says(p, ['state 000'], 'a disabled button invokes nothing');
  await p.move(50, 130);
  await p.key(0x73);
  await says(p, ['state 000'], 'nor does a link with no href');
  await p.key(0x65);
  await p.move(50, 60);
  await says(p, ['interest b true 000', 'open 011'], 'enabled, it does');
  await p.key(0x78);
  await says(p, ['gone false'], 'taken out, it tells nothing');
});

test('a click on the copy a <use> draws of a link follows it, and the element copied hears nothing', async () => {
  // WPT's a.target-dynamic-update, and use-event-listener.tentative, the
  // model svgwg#1211 proposes
  const p = await page(
    '<style>body{margin:0}svg{display:block}</style>' +
      '<svg width="300" height="100">' +
      '<defs><use id="again" href="#l"/></defs>' +
      '<a id="l" href="#there" onclick="console.log(\'link\')"><rect width="50" height="50"/></a>' +
      '<use id="u" href="#l" x="100"/><use id="v" href="#again" x="200"/></svg>' +
      `<script>
        u.addEventListener('click', (e) => console.log(e.target.id));
        v.addEventListener('click', (e) => { console.log(e.target.id); e.preventDefault(); });
        addEventListener('hashchange', () => { console.log('at ' + location.hash); location.hash = ''; }, { once: true });
      </script>`,
  );
  await p.move(120, 20);
  await p.press();
  await p.release();
  await p.step();
  assert.deepEqual(p.log.splice(0), ['u', 'at #there']);
  await p.move(220, 20);
  await p.press();
  await p.release();
  await p.step();
  assert.deepEqual(p.log, ['v']);
});

test('a popover something else opened stays open as an invoker that showed interest in it loses it', async () => {
  // WPT's interestfor-command-invoker
  const p = await page(
    `${INVOKERS}<script>onkeydown = (e) => { if (e.key === 'd') t.showPopover(); };</script>`,
  );
  await p.key(0x64);
  await says(p, ['open 001'], 'opened by a script');
  await p.move(50, 20);
  await says(p, ['interest a true 001'], 'interest in it, shown already');
  await p.move(50, 100);
  await says(p, ['loseinterest a true 111'], 'lost');
  await p.key(0x73);
  await says(p, ['state 001'], 'and it is open still');
});
