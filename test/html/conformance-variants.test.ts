// The WPT runner (`scripts/conformance/testharness.tsx`) loads a variant's
// reference with the variant after it, as WPT's manifest makes it.
import { test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';

import { RUNNER_RUNS, runTests } from './conformance-runner.js';

const test = RUNNER_RUNS ? nodeTest : nodeTest.skip;

// A reference that reads its variant, as WPT's `support/variant-class.js`
// does: green where it was given one, red where it was not.
const REFERENCE = `<!doctype html>
<style>div{width:100px;height:100px;background:red}
.green div{background:green}</style>
<script>
const p = new URLSearchParams(location.search);
if (p.has('class')) document.documentElement.classList.add(...p.get('class').split(','));
</script>
<div></div>`;

test("a variant's reference is rendered with the variant", async () => {
  const told = await runTests(
    ['variant.html?class=green'],
    {
      'variant.html':
        '<!doctype html><link rel="match" href="variant-ref.html">' +
        '<meta name="variant" content="?class=green">' +
        '<div style="width:100px;height:100px;background:green"></div>',
      'variant-ref.html': REFERENCE,
    },
    60000,
  );
  assert.deepEqual(
    told.map((o) => [o.test, o.kind, o.status]),
    [['variant.html?class=green', 'reftest', 'PASS']],
  );
});
