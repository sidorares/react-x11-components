// A document with an opaque origin has no storage key, so IndexedDB 3, 4.1
// refuses it a database: `open()` and `deleteDatabase()` throw a
// `SecurityError` and `databases()` rejects with one, where every sandbox's
// databases would otherwise be the one `null`'s.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { scriptedPage } from './harness.js';

(SCRIPTS_CONTAINED ? test : test.skip)(
  'a sandboxed document is refused IndexedDB, and one of an origin is not',
  async () => {
    const probe = (name: string, sandbox: string) =>
      `<iframe ${sandbox} srcdoc="<script>
         function threw(f) { try { f(); return 'none'; } catch (e) { return e.name; } }
         var r = [threw(function () { indexedDB.open('x'); }), threw(function () { indexedDB.deleteDatabase('x'); })];
         indexedDB.databases().then(function () { r.push('resolved'); }, function (e) { r.push(e.name); })
           .then(function () { top.postMessage(['${name}', r.join('|')], '*'); });
       <\/script>"></iframe>`;
    const page = await scriptedPage(
      `${probe('sandboxed', 'sandbox="allow-scripts"')}${probe('plain', '')}<script>
         var seen = {};
         addEventListener('message', function (e) {
           seen[e.data[0]] = e.data[1];
           if (seen.sandboxed && seen.plain) console.log('done ' + seen.sandboxed + ' ' + seen.plain);
         });
       </script>`,
    );
    assert.equal(
      await page.until('done'),
      'SecurityError|SecurityError|SecurityError none|none|resolved',
    );
    page.result.unmount();
  },
);
