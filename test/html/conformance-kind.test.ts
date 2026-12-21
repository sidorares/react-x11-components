// What kind of test the WPT runner takes a file for, by its name
// (`scripts/conformance/test-kind.ts`).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { isCrashtestName } from '../../scripts/conformance/test-kind.js';

test('a markup file named a crashtest, or in a crashtests directory, is one whatever it includes', () => {
  // WPT's manifest asks the name before what the file holds: a `-crash`
  // file that includes testharness.js passes by loading, and was scored by
  // subtests that throw by design (wide-gamut-canvas/imagedata-no-color-settings-crash)
  for (const crash of [
    'html/canvas/element/manual/wide-gamut-canvas/imagedata-no-color-settings-crash.html',
    'css/foo/bar-crash.tentative.html',
    'svg/thing-crash.svg',
    'dom/x/crashtests/whatever.html',
    'css/a-crash.html?variant',
  ]) {
    assert.equal(isCrashtestName(crash), true, crash);
  }
  for (const not of [
    // generated from a `.any.js`, which is no markup file
    'dom/observable/tentative/crashtests/observable-gc.any.html',
    'fetch/api/crashtests/huge-fetch.any.sharedworker.html',
    'css/foo/crash.html',
    'css/foo/crash-test.html',
    'css/foo/bar-crashy.html',
    'dom/crashtests-like/x.html',
    'css/foo/a-crash.js',
  ]) {
    assert.equal(isCrashtestName(not), false, not);
  }
});
