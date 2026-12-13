// The shapes Web IDL's JavaScript binding gives what a page's scripts reach
// (Web IDL 3): interface objects, their prototypes and what their members
// check. WPT's webidl/ecmascript-binding/ is the check.
import { afterEach, test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import { cleanup } from 'react-x11/test';

import { preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

/** What a page's script logs under `out`. */
async function said(script: string): Promise<string> {
  const s = await scriptedPage(`<script>${script}</script>`, 10000);
  return s.until('out');
}

test("a DOMException's name, message and code are its prototype's branded getters, its interface object inherits Function.prototype, and it is still an error with a stack", async () => {
  assert.equal(
    await said(`
      const tried = (f) => { try { f(); return 'ok'; } catch (e) { return e.name; } };
      const e = new DOMException('m', 'InvalidCharacterError');
      const d = Object.getOwnPropertyDescriptor(DOMException.prototype, 'message');
      const out = [
        Object.getPrototypeOf(DOMException) === Function.prototype,
        Object.getPrototypeOf(DOMException.prototype) === Error.prototype,
        e.hasOwnProperty('name'), e.hasOwnProperty('message'), e.hasOwnProperty('code'),
        e.name, e.message, e.code, typeof d.get, d.enumerable,
        tried(() => d.get.call({})),
        tried(() => DOMException.prototype.toString()),
        e.toString(), Object.prototype.toString.call(e), typeof e.stack,
        e instanceof Error, !Error.isError || Error.isError(e),
        new DOMException().name, new DOMException(undefined, undefined).message === '',
        new DOMException('x', 'toString').code,
      ];
      const q = new QuotaExceededError('q', { quota: 2, requested: 3 });
      out.push(q.quota, q.requested, q.hasOwnProperty('quota'), q.code, q instanceof DOMException);
      console.log('out ' + out.join('|'));
    `),
    'true|true|false|false|false|InvalidCharacterError|m|5|function|true|TypeError|TypeError|InvalidCharacterError: m|[object DOMException]|string|true|true|Error|true|0|2|3|false|22|true',
  );
});
