// An `@property` rule as CSSOM reads it (CSS Properties and Values 1, 4.2):
// `CSSPropertyRule`, its descriptors each its default where missing or
// invalid, and a rule whose name or initial value is none in no `cssRules`.
// WPT's at-property-cssom and at-property hold it.
import { afterEach, test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import { cleanup } from 'react-x11/test';

import {
  propertyRuleText,
  readPropertyRule,
} from '../../src/html/css/property-rule.js';
import { matchesSyntax } from '../../src/html/css/syntax.js';
import { preloadHtmlScripts } from '../../src/html/scripts/hook.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

nodeTest(
  'an @property rule reads its descriptors, each its default where missing or invalid',
  () => {
    const read = (text: string) => readPropertyRule(text);
    assert.deepEqual(
      read(
        '@property --a { initial-value: 0px; inherits: true; syntax: "<length>" }',
      ),
      { name: '--a', syntax: '<length>', inherits: true, initialValue: '0px' },
    );
    // no syntax is the universal one, and no inherits is true
    assert.deepEqual(read('@property --b {}'), {
      name: '--b',
      syntax: '*',
      inherits: true,
      initialValue: null,
    });
    // a syntax is a string, as written, and one that is none is ignored
    assert.equal(
      read('@property --c { syntax: " <color># " }')?.syntax,
      ' <color># ',
    );
    assert.equal(read('@property --c { syntax: <color> }')?.syntax, '*');
    assert.equal(read('@property --c { syntax: "<Color>" }')?.syntax, '*');
    assert.equal(read('@property --c { inherits: none }')?.inherits, true);
    // an escaped ident is one
    assert.equal(
      read(
        '@property --e { syntax: "I\\\\ dent|none"; initial-value: I\\ dent }',
      )?.syntax,
      'I\\ dent|none',
    );
    // a name that is none, or an initial value that does not stand for
    // itself under the syntax, is no rule
    assert.equal(read('@property foo { syntax: "*" }'), null);
    assert.equal(
      read('@property --f { syntax: "<length>"; initial-value: 3em }'),
      null,
    );
    assert.equal(read('@property --f { initial-value: var(--x) }'), null);
    assert.equal(
      propertyRuleText(read('@property --tab\\9 tab { inherits: false }')!),
      '@property --tab\\9 tab { syntax: "*"; inherits: false; }',
    );
  },
);

test('a page reads an @property rule as a CSSPropertyRule, and an invalid one is no rule', async () => {
  const page = await scriptedPage(
    '<style>@property --x { syntax: "<color> | none"; inherits: false; initial-value: red; }' +
      '@property --bad { syntax: "<length>"; initial-value: 3em; }' +
      '@property --y { inherits: false; }</style>' +
      '<script>var sheets = document.styleSheets;' +
      'var rules = sheets[sheets.length - 1].cssRules;' +
      'var x = rules[0];' +
      'console.log("rules " + [rules.length, x.constructor.name, x.type,' +
      ' x.name, x.syntax, x.inherits, x.initialValue, rules[1].syntax,' +
      ' rules[1].initialValue].join("|"));' +
      'console.log("text " + x.cssText);</script>',
  );
  assert.equal(
    await page.until('rules'),
    '2|CSSPropertyRule|0|--x|<color> | none|false|red|*|',
  );
  assert.equal(
    await page.until('text'),
    '@property --x { syntax: "<color> | none"; inherits: false; initial-value: red; }',
  );
});

nodeTest(
  'a viewport length is computationally independent, and sign() of one is a number',
  () => {
    // the viewport is every element's alike, where a container is not
    const initial = (syntax: string, value: string) =>
      readPropertyRule(
        `@property --a { syntax: "${syntax}"; initial-value: ${value} }`,
      )?.initialValue ?? null;
    assert.equal(initial('<length>', '10vw'), '10vw');
    assert.equal(initial('<length>', '10cqw'), null);
    assert.equal(
      initial('<number>', 'calc(15 + (sign(100vh - 10px) * 5))'),
      'calc(15 + (sign(100vh - 10px) * 5))',
    );
    assert.equal(matchesSyntax('sign(100vh - 10px)', '<number>'), true);
    assert.equal(matchesSyntax('calc(2 * sign(1em - 1px))', '<integer>'), true);
    assert.equal(matchesSyntax('sign(100vh - 10s)', '<number>'), false);
  },
);

test('registerProperty takes an initial value in viewport units, and a sign() of one for a number', async () => {
  const page = await scriptedPage(
    '<script>function reg(name, syntax, value) {' +
      ' try { CSS.registerProperty({ name: name, syntax: syntax,' +
      '   initialValue: value, inherits: false }); return "ok"; }' +
      ' catch (e) { return e.name; } }' +
      'console.log("reg " + [' +
      ' reg("--l", "<length>", "calc(15px + (sign(100vh - 10px) * 5px))"),' +
      ' reg("--n", "<number>", "calc(15 + (sign(100vh - 10px) * 5))"),' +
      ' reg("--e", "<length>", "3em")].join(" "));</script>',
  );
  assert.equal(await page.until('reg'), 'ok ok SyntaxError');
});

test('an @property whose initial-value is written empty registers the empty value, under the universal syntax alone', async () => {
  // csswg-drafts#9078, WPT's at-property-optional-initial-value: read as
  // no initial value, the property was the guaranteed-invalid value, and
  // a value made of it fell back
  const page = await scriptedPage(
    '<style>@property --e { syntax: "*"; initial-value: ; inherits: false; }' +
      '@property --l { syntax: "<length>"; initial-value: ; inherits: false; }' +
      '#t { --bg: var(--e) rgb(0, 128, 0); background-color: var(--bg, red);' +
      ' --w: var(--l, 7px); width: var(--w) }</style><div id="t"></div>' +
      '<script>var c = getComputedStyle(document.getElementById("t"));' +
      'console.log("empty " + [c.backgroundColor, c.width].join(" "));</script>',
  );
  // a syntax other than the universal one takes no empty value: the rule
  // is none, and `--l` no registered property
  assert.equal(await page.until('empty'), 'rgb(0, 128, 0) 7px');
});

nodeTest(
  'a system colour is a <color>, and a registered one computes to the scheme the element is in',
  async () => {
    // CSS Color 4, 6.2 (WPT's registered-property-computation-color-003):
    // `Canvas` was no colour, and the property took its initial value
    const { computeRegistered } =
      await import('../../src/html/css/registered-compute.js');
    assert.ok(matchesSyntax('Canvas', '<color>'));
    assert.ok(!matchesSyntax('Canvas Canvas', '<color>'));
    const ctx = { em: 16, rem: 16, vw: 8, vh: 6, scale: 1 };
    assert.equal(
      computeRegistered('Canvas', '<color>', { ...ctx, colorScheme: 'dark' }),
      'rgb(18, 18, 18)',
    );
    assert.equal(
      computeRegistered('Canvas', '<color>', { ...ctx, colorScheme: 'light' }),
      'rgb(255, 255, 255)',
    );
  },
);

test('registerProperty inherits where it does not say, and takes no initial value under any syntax', async () => {
  // csswg-drafts#9078 and WPT's register-property: with none, a value that
  // is not of the syntax is the guaranteed-invalid one
  const page = await scriptedPage(
    '<div id="t" style="--i:10px;--n:red;width:var(--n, 12px)"><p id="c">' +
      '</p></div><script>' +
      'CSS.registerProperty({ name: "--i", syntax: "<length>" });' +
      'CSS.registerProperty({ name: "--n", syntax: "<length>",' +
      ' inherits: false });' +
      'console.log("reg " + [getComputedStyle(c).getPropertyValue("--i"),' +
      ' getComputedStyle(t).width].join(" "));</script>',
  );
  assert.equal(await page.until('reg'), '10px 12px');
});
