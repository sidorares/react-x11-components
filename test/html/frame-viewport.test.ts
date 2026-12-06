// A frame's viewport, as its window and its document read it: the frame's
// content box in the frame's own CSS pixels. A `zoom` on the frame, or a
// transform, scales how it is drawn and not the size its document is laid
// out at (CSS Viewport 1, 5). WPT's css-viewport/zoom/iframe-zoom-* hold it.
import { afterEach, test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import { cleanup } from 'react-x11/test';

import { preloadHtmlScripts } from '../../src/html/scripts/hook.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

test("a frame's viewport is its CSS size, whatever its zoom or a transform draws it at", async () => {
  const page = await scriptedPage(
    '<iframe id="z" srcdoc="<p>z</p>"' +
      ' style="border:0;width:80px;height:40px;zoom:0.5"></iframe>' +
      '<iframe id="t" srcdoc="<p>t</p>" style="border:0;padding:3px;' +
      'width:60px;height:30px;transform:scale(2)"></iframe>' +
      '<script>onload = function () {' +
      '  var z = document.getElementById("z").contentWindow;' +
      '  var t = document.getElementById("t").contentWindow;' +
      '  console.log("sizes " + [z.innerWidth, z.innerHeight,' +
      '    z.document.documentElement.clientWidth,' +
      '    z.matchMedia("(width: 80px)").matches,' +
      '    t.innerWidth, t.innerHeight].join(" "));' +
      '};</script>',
  );
  assert.equal(await page.until('sizes'), '80 40 80 true 60 30');
});

test("a frame's document no view draws runs its animations as a page reads its style", async () => {
  const page = await scriptedPage(
    // with no box, no view draws it, and its viewport is HTML's default
    '<iframe id="f" style="display:none"></iframe>' +
      '<script>var f = document.getElementById("f");' +
      'var doc = f.contentDocument, win = f.contentWindow;' +
      'doc.body.innerHTML = "<style>@keyframes a { from { height: 0px;' +
      ' margin-left: 0px } to { height: 100vw; margin-left: 10px } }' +
      ' div { animation: a linear 10s -5s paused }</style><div></div>";' +
      'var s = win.getComputedStyle(doc.querySelector("div"));' +
      'console.log("style " + s.height + " " + s.marginLeft);</script>',
  );
  // half way to the frame's 100vw, 300px, where it read neither
  assert.equal(await page.until('style'), '150px 5px');
});
