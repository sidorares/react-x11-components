// Integrity-Policy and Integrity-Policy-Report-Only (SRI 2): the parser,
// what a request violates, and a page's scripts and sheets held to it.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  integrityViolation,
  parseIntegrityPolicy,
} from '../../src/html/scripts/integrity-policy.js';
import { policed, scripted } from './csp-harness.js';

test('an integrity policy is read as a structured field dictionary, or not at all', () => {
  const read = (value: string) => {
    const policy = parseIntegrityPolicy(value);
    return policy ? [...policy.destinations].join(' ') : null;
  };
  assert.equal(read('blocked-destinations=(script)'), 'script');
  assert.equal(
    read('blocked-destinations=(script style), sources=(inline)'),
    'script style',
  );
  // a token, a string, an unclosed list and a comma inside one are no list
  assert.equal(read('blocked-destinations=script'), null);
  assert.equal(read('blocked-destinations=("script")'), null);
  assert.equal(read('blocked-destinations=(script'), null);
  assert.equal(read('blocked-destinations=(script,style)'), null);
  // and a source no policy knows of makes the policy none
  assert.equal(
    read('blocked-destinations=(script), sources=(telepathy)'),
    null,
  );
  assert.equal(read('blocked-destinations=(script), sources=(inline'), null);
  assert.equal(parseIntegrityPolicy(''), null);
  assert.deepEqual(
    parseIntegrityPolicy('blocked-destinations=(script), endpoints=(a b)')
      ?.endpoints,
    ['a', 'b'],
  );
});

test('a request violates a policy with no metadata it can check, of HTTP(S), of a destination it holds', () => {
  const policy = parseIntegrityPolicy('blocked-destinations=(script)');
  const url = 'https://example.test/a.js';
  const sha =
    'sha384-tqyFpeo21WFM8HDeUtLqH20GUq/q3D1R6mqTzW3RtyTZ3dAYZJhC1wUcnkgOE2ak';
  assert.equal(integrityViolation(policy, url, 'script', 'cors', ''), true);
  assert.equal(
    integrityViolation(policy, url, 'script', 'cors', 'foobar-AAAA'),
    true,
  );
  // metadata it cannot check, a `no-cors` request's
  assert.equal(integrityViolation(policy, url, 'script', 'no-cors', sha), true);
  assert.equal(integrityViolation(policy, url, 'script', 'cors', sha), false);
  assert.equal(integrityViolation(policy, url, 'style', 'cors', ''), false);
  assert.equal(
    integrityViolation(policy, 'data:text/javascript,1', 'script', 'cors', ''),
    false,
  );
});

scripted(
  'a script with no integrity is not asked for under Integrity-Policy, and the page’s observers are told',
  async () => {
    const page = await policed(
      '',
      `<script>
      new ReportingObserver(function (reports) {
        console.log('report ' + reports[0].type + ' ' + reports[0].body.blockedURL + ' ' + reports[0].body.reportOnly);
      }).observe();
      var s = document.createElement('script');
      s.src = 'https://example.test/blocked.js';
      s.onerror = function () { console.log('error'); };
      document.body.appendChild(s);
    </script>`,
      [['Integrity-Policy', 'blocked-destinations=(script)']],
    );
    assert.equal(
      await page.until('report'),
      'integrity-violation https://example.test/blocked.js false',
    );
    await page.until('error');
    assert.ok(!page.asked.includes('https://example.test/blocked.js'));
    page.unmount();
  },
);
