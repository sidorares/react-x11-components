// <Html scripts>' `location.ancestorOrigins` (HTML 7.2.4): the origins of
// the documents around a document's, nearest first, made once for it, an
// iframe's `referrerpolicy` hiding its parent's origin wherever it is in the
// list, and nothing for a document no frame in a document shows.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { cleanup } from 'react-x11/test';

import { preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

test("a frame's location lists the origins around it, an iframe's no-referrer hides its parent's, and a removed frame's lists none", async () => {
  const page = await scriptedPage(
    `<iframe id="f"></iframe><iframe id="g" referrerpolicy="no-referrer"></iframe><script>
      var f = document.getElementById("f"), g = document.getElementById("g");
      var l = f.contentWindow.location;
      var r = [Array.from(location.ancestorOrigins).length, Array.from(l.ancestorOrigins),
        Array.from(g.contentWindow.location.ancestorOrigins),
        l.ancestorOrigins === l.ancestorOrigins, l.ancestorOrigins.contains(location.origin),
        Object.prototype.toString.call(l.ancestorOrigins)];
      var before = l.ancestorOrigins;
      f.remove();
      r.push(Array.from(l.ancestorOrigins), l.ancestorOrigins !== before,
        l.ancestorOrigins === l.ancestorOrigins, location.origin);
      console.log("out " + JSON.stringify(r));
    </script>`,
  );
  const out = JSON.parse(await page.until('out')) as unknown[];
  page.result.unmount();
  const origin = out.pop();
  assert.deepEqual(out, [
    0,
    [origin],
    ['null'],
    true,
    true,
    '[object DOMStringList]',
    [],
    true,
    true,
  ]);
});

test("an iframe's referrerpolicy is read as its navigation began, whatever it is set to before the document comes", async () => {
  // HTML 7.4.2.2, "beginning navigation", step 16 (WPT's
  // location-ancestor-origins-referrerpolicy-snapshot)
  const page = await scriptedPage(
    `<script>
      var r = [], left = 2;
      var done = function () { if (--left === 0) console.log("out " + JSON.stringify(r)); };
      var hid = document.createElement("iframe");
      hid.referrerPolicy = "no-referrer";
      hid.srcdoc = "<p>hid</p>";
      hid.onload = function () { r[0] = Array.from(hid.contentWindow.location.ancestorOrigins); done(); };
      document.body.append(hid);
      hid.referrerPolicy = "";
      var shown = document.createElement("iframe");
      shown.srcdoc = "<p>shown</p>";
      shown.onload = function () { r[1] = Array.from(shown.contentWindow.location.ancestorOrigins); done(); };
      document.body.append(shown);
      shown.referrerPolicy = "no-referrer";
    </script>`,
  );
  const out = JSON.parse(await page.until('out')) as string[][];
  page.result.unmount();
  assert.deepEqual(out[0], ['null']);
  assert.notDeepEqual(out[1], ['null']);
});
