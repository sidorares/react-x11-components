// The `mask` shorthand as `el.style` keeps it: its longhands, and the
// shorthand composed back from them as Chromium writes it.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  maskComposed,
  maskLonghands,
} from '../../src/html/css/mask-shorthand.js';
import {
  expandShorthand,
  specifiedValue,
} from '../../src/html/css/specified.js';

/** `el.style.mask = value` read back. */
function readBack(value: string): string | null {
  const specified = specifiedValue('mask', value);
  if (specified === null) return null;
  const longhands = expandShorthand('mask', specified ?? value);
  if (!longhands) return null;
  const map = new Map(longhands);
  return maskComposed((name) => map.get(name) ?? null);
}

test('the mask shorthand is its longhands, mask-border set back with them', () => {
  // kept as written, it set no longhand (WPT's css-masking/parsing)
  const longhands = new Map(maskLonghands('none'));
  assert.equal(longhands.get('mask-image'), 'none');
  assert.equal(longhands.get('mask-position'), '0% 0%');
  assert.equal(longhands.get('mask-clip'), 'border-box');
  assert.equal(longhands.get('mask-mode'), 'match-source');
  assert.equal(longhands.get('mask-border-repeat'), 'stretch');
  assert.equal(maskLonghands('none none'), null);
});

test('the mask shorthand reads back in its canonical form', () => {
  assert.equal(readBack('top left'), 'left top');
  assert.equal(readBack('none top'), 'center top');
  assert.equal(readBack('repeat no-repeat'), 'repeat-x');
  assert.equal(readBack('border-box'), 'none');
  assert.equal(readBack('border-box no-clip'), 'no-clip');
  assert.equal(readBack('none luminance, none alpha'), 'luminance, alpha');
  assert.equal(
    readBack(
      'intersect no-clip space round 1px 2px / contain stroke-box linear-gradient(to left bottom, red, blue)',
    ),
    'linear-gradient(to left bottom, red, blue) 1px 2px / contain space round stroke-box no-clip intersect',
  );
});
