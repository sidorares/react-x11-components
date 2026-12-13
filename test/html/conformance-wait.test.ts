// Whether the WPT runner still waits on a document's root
// (`scripts/conformance/reftest-wait.ts`).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDocument } from 'htmlparser2';

import { rootWaits } from '../../scripts/conformance/reftest-wait.js';

test("a reftest waits on its root's class whatever the root is", () => {
  // wptrunner reads `document.documentElement`: an SVG document's root is an
  // `<svg>`, and fifteen of WPT's svg/ reftests wait on it, which were
  // screenshotted as soon as they loaded
  const waits = (source: string, xml = false) =>
    rootWaits(parseDocument(source, { xmlMode: xml }));
  assert.equal(waits('<html class="reftest-wait"><body></body></html>'), true);
  assert.equal(
    waits(
      '<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" ' +
        'class="a reftest-wait"><rect/></svg>',
      true,
    ),
    true,
  );
  assert.equal(
    waits('<svg xmlns="http://www.w3.org/2000/svg" class="test-wait"/>', true),
    true,
  );
  assert.equal(waits('<html class="reftest-waiting"></html>'), false);
  assert.equal(
    waits('<svg xmlns="http://www.w3.org/2000/svg" class="x"/>', true),
    false,
  );
  assert.equal(rootWaits(null), false);
});

test('a crashtest waits on test-wait alone, as wptrunner reads it', () => {
  // three of editing/crashtests say reftest-wait and never take it off,
  // and pass in every browser once they have loaded
  const waits = (source: string) => rootWaits(parseDocument(source), true);
  assert.equal(waits('<html class="reftest-wait"><body></body></html>'), false);
  assert.equal(waits('<html class="test-wait"><body></body></html>'), true);
  assert.equal(waits('<html class="a test-wait"></html>'), true);
});
