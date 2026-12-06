// A frame's document's computed style as the page reads it, where the
// page's realm holds the document: its sheets as the document's are, each
// under its `media` and none of another type. WPT's
// mediaqueries/style-media-attribute-change-in-iframe and test_media_queries
// hold it.
import { afterEach, test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import { cleanup } from 'react-x11/test';

import { preloadHtmlScripts } from '../../src/html/scripts/hook.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

test("a frame's sheets are under their media, read as the page sets it", async () => {
  const page = await scriptedPage(
    '<iframe id="f" style="border:0;width:200px;height:100px"></iframe>' +
      '<script>var f = document.getElementById("f");' +
      'var doc = f.contentDocument, win = f.contentWindow;' +
      'doc.body.innerHTML = "<style>p { color: rgb(0, 0, 255) }</style>' +
      '<style id=s media=print>p { color: rgb(0, 128, 0) }</style>' +
      '<style type=text/plain>p { margin-left: 9px }</style><p>x</p>";' +
      'var p = doc.querySelector("p"), s = doc.getElementById("s");' +
      'function read() { var c = win.getComputedStyle(p);' +
      ' return c.color + " " + c.marginLeft; }' +
      'var was = read();' +
      's.media = "(max-width: 150px)"; var wide = read();' +
      'f.style.width = "120px"; var narrow = read();' +
      'console.log("media " + [was, wide, narrow].join(" / "));</script>',
  );
  // print holds nowhere, a width holds only once the frame is that narrow,
  // and a sheet of another type styles nothing
  assert.equal(
    await page.until('media'),
    'rgb(0, 0, 255) 0px / rgb(0, 0, 255) 0px / rgb(0, 128, 0) 0px',
  );
});
