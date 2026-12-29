// <Html scripts> — Paint Timing 1: what is a document's first paint and what
// its first contentful one, where a box's area does not say. WPT's
// paint-timing/ holds the rest.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { cleanup } from 'react-x11/test';

import { preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { FONTS, RED_PNG, scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED && FONTS ? nodeTest : nodeTest.skip;

/** The paints told before a change to the page and after it. */
async function paints(body: string, change: string): Promise<string> {
  const page = await scriptedPage(
    `${body}<script>
      var told = function () { return performance.getEntriesByType('paint').map(function (e) { return e.name; }).join(); };
      addEventListener('load', function () { setTimeout(function () {
        var before = told();
        ${change};
        setTimeout(function () { console.log('out ' + before + ' > ' + told()); }, 150);
      }, 100); });
    </script>`,
    5000,
    { 'https://example.test/a.png': RED_PNG },
  );
  return page.until('out ');
}

const BOTH = 'first-paint,first-contentful-paint';

test("the canvas's colour is a first paint and its image a contentful one, of a body with nothing in it", async () => {
  assert.equal(
    await paints('', "document.body.style.backgroundColor = '#a00'"),
    '> first-paint',
  );
  cleanup();
  assert.equal(
    await paints('', "document.body.style.backgroundImage = 'url(a.png)'"),
    `> ${BOTH}`,
  );
});

test('a border image is contentful once it has a width, and a mask image where its box has an area', async () => {
  assert.equal(
    await paints(
      '<div id="b" style="width:20px;height:20px;border:5px solid transparent;border-image-source:url(a.png);border-image-width:0px"></div>',
      "b.style.borderImageWidth = '5px'",
    ),
    `first-paint > ${BOTH}`,
  );
  cleanup();
  assert.equal(
    await paints(
      '<div id="m" style="width:0;height:20px;mask-image:url(a.png)"></div>',
      "m.style.width = '20px'",
    ),
    `> ${BOTH}`,
  );
});
