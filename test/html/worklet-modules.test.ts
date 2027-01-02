// A worklet's module graph (`scripts/worklet-host.ts`, HTML 8.1.5): who each
// of its modules is asked for as, and what an import that names no module
// comes to. WPT's `worklets/` holds the rest.
import assert from 'node:assert/strict';
import { test as nodeTest } from 'node:test';

import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { PageWorklets } from '../../src/html/scripts/worklet-host.js';
import type { WorkletImporter } from '../../src/html/scripts/worklet-host.js';

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

const SITE = 'https://a.test/dir/';

/** Worklets over the modules of a site, and what each was asked for with. */
function worklets(
  modules: Record<string, { text: string; policy?: string; at?: string }>,
) {
  const asked: [string, WorkletImporter | undefined][] = [];
  const page = new PageWorklets({
    fetch: async (url, _destination, _credentials, from) => {
      asked.push([url, from]);
      const came = modules[url];
      return came
        ? { text: came.text, url: came.at ?? url, policy: came.policy ?? '' }
        : null;
    },
    compiles: () => ({ strings: true, wasm: true }),
    now: () => 0,
  });
  return { page, asked };
}

test('a module a worklet’s module imports is referred by it, under the policy its response set, and resolved where it landed', async () => {
  const { page, asked } = worklets({
    [`${SITE}a.js`]: {
      text: 'import "./b.js";',
      policy: 'origin',
      at: 'https://b.test/else/a.js',
    },
    'https://b.test/else/b.js': { text: '' },
  });
  const added = await page.add(1, 'paint', `${SITE}a.js`, 'omit');
  assert.equal(added.status, 'ok');
  assert.deepEqual(asked, [
    [`${SITE}a.js`, undefined],
    [
      'https://b.test/else/b.js',
      { referrer: 'https://b.test/else/a.js', policy: 'origin' },
    ],
  ]);
});

test('an import of a bare name is a TypeError, and one that does not come an AbortError', async () => {
  const { page, asked } = worklets({
    [`${SITE}bare.js`]: { text: 'import "c.js";' },
    [`${SITE}c.js`]: { text: '' },
    [`${SITE}gone.js`]: { text: 'import "./gone-too.js";' },
  });
  const status = async (name: string) =>
    (await page.add(1, 'paint', SITE + name, 'same-origin')).status;
  assert.equal(await status('bare.js'), 'type');
  assert.equal(asked.length, 1);
  assert.equal(await status('gone.js'), 'abort');
});
