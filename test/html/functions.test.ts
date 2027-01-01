// <Html> — `@function` and calls of it, `--name()` (CSS Mixins 1): what a
// body, a default and a result come to on an element. `values.test.ts` holds
// how a rule is parsed; WPT's css/css-mixins/functions holds the rest.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { cleanup } from 'react-x11/test';

import { preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const scripted = SCRIPTS_CONTAINED ? test : test.skip;

/** What `script`, a function's body, comes to in a page of `body`. */
async function answered(body: string, script: string): Promise<unknown> {
  const page = await scriptedPage(
    `${body}<script>console.log('R ' + JSON.stringify((() => {${script}})()))</script>`,
  );
  return JSON.parse(await page.until('R '));
}

/** What `--r: <call>` computes to on `#e`, 20px text in `#p`, for each of
 *  `cases`, a sheet and a call. */
function results(cases: [string, string, string][]): Promise<unknown> {
  return answered(
    '<style>#p { --x: outer } #e { font-size: 20px }</style><style id="s"></style>' +
      '<div id="p"><div id="e" data-n="42px" data-v="var(--x)" data-c="--cycle()"></div></div>',
    `const e = document.getElementById('e'), s = document.getElementById('s');
    return ${JSON.stringify(cases)}.map(([sheet, call]) => {
      s.textContent = sheet + ' #e { --r: ' + call + ' }';
      return getComputedStyle(e).getPropertyValue('--r') });`,
  );
}

scripted(
  "a typed parameter, local and result are computed against the element, and a keyword is the frame's",
  async () => {
    const cases: [string, string, string][] = [
      // the type of a parameter and of `returns` computes
      ['@function --f(--a <length>) { result: var(--a) }', '--f(2em)', '40px'],
      [
        '@function --f() returns <length> { result: calc(1em + 1px) }',
        '--f()',
        '21px',
      ],
      ['@function --f(--a) { result: var(--a) }', '--f(2em)', '2em'],
      // and is a registration of the name in the body
      [
        '@function --f(--c <color>) { result: if(style(--c: red): yes; else: no) }',
        '--f(#f00)',
        'yes',
      ],
      [
        '@function --f(--a <length>) { --a: red; result: var(--a, none) }',
        '--f(1px)',
        'none',
      ],
      // `initial` is the parameter, and `inherit` what the caller sees
      [
        '@function --f(--a: arg) { --a: var(--none, initial); result: var(--a) }',
        '--f()',
        'arg',
      ],
      [
        '@function --f(--x: arg) { --x: inherit; result: var(--x) inherit(--x) }',
        '--f()',
        'outer outer',
      ],
      [
        '@function --g() { --x: mid; result: --f() } @function --f(--x: a) { result: inherit(--x) }',
        '--g()',
        'mid',
      ],
      // one argument short, with no default for it
      ['@function --f(--a) { result: 1px }', '--f()', ''],
      // an attribute, whose own var() is the body's
      [
        '@function --f() { --x: in; result: attr(data-v type(*)) }',
        '--f()',
        'in',
      ],
      // a cycle through what nothing reads
      ['@function --f() { --l: --f(); result: 1px }', 'var(--no, --f())', ''],
      ['@function --f(--a: --f(1)) { result: 1px }', '--f(2)', ''],
      // and one through an argument is none
      [
        '@function --up(--n <number>) { result: calc(var(--n) + 1) }',
        '--up(--up(1))',
        'calc(2 + 1)',
      ],
    ];
    const got = (await results(cases)) as string[];
    assert.deepEqual(
      got.map((v, i) => `${cases[i][0]} ${cases[i][1]} = ${v}`),
      cases.map(([sheet, call, to]) => `${sheet} ${call} = ${to}`),
    );
  },
);

scripted(
  "a function is of its rule's tree, and a call looks out from the tree it is in",
  async () => {
    assert.deepEqual(
      await answered(
        '<style>@function --a() { result: page } @function --b() { result: --c() }' +
          ' @function --c() { result: page }' +
          ' #h::part(p) { --r: --a() } #g { --r: --a() }</style>' +
          '<div id="h"><template shadowrootmode="open"><style>' +
          '@function --a() { result: tree } @function --c() { result: tree }' +
          ' i { --r: --a() --b() --c() } :host { --h: --a() }</style>' +
          '<i></i><b part="p"></b></template></div><div id="g"></div>',
        `const at = (e, n = '--r') => getComputedStyle(e).getPropertyValue(n);
        const h = document.getElementById('h'), r = h.shadowRoot;
        return [at(r.querySelector('i')), at(r.querySelector('b')), at(h, '--h'),
          at(document.getElementById('g'))];`,
      ),
      ['tree page tree', 'page', 'tree', 'page'],
    );
  },
);

scripted(
  "a function's @container and attr() are the element's, and follow them",
  async () => {
    assert.deepEqual(
      await answered(
        '<style>@function --w() { result: 1px; @container (width = 100px) { result: 2px } }' +
          ' @function --n() { result: attr(data-n type(<length>), 3px) }' +
          ' .c { container-type: size; height: 50px } .c > * { width: --w(); height: --n() }</style>' +
          '<div class="c" style="width: 100px"><p id="a" data-n="7px"></p></div>' +
          '<div class="c" style="width: 60px" id="c"><p id="b"></p></div>',
        `const [a, b, c] = ['a', 'b', 'c'].map((id) => document.getElementById(id));
        const at = () => [a, b].map((e) => {
          const s = getComputedStyle(e); return s.width + ' ' + s.height }).join();
        const out = [at()];
        c.style.width = '100px'; b.setAttribute('data-n', '9px'); out.push(at());
        return out;`,
      ),
      ['2px 7px,1px 3px', '2px 7px,2px 9px'],
    );
  },
);

scripted(
  'a @function rule and a call are ones only as CSS Mixins has them',
  async () => {
    const preludes: [string, number][] = [
      ['--f( --x , --y <length>: 1px)', 1],
      ['--f(--x <length>+) returns type(<length> | auto)', 1],
      ['--f ()', 0],
      ['--f(--x *)', 0],
      ['--f(--x "<length>")', 0],
      ['--f(--x: 1px !important)', 0],
      ['--f(--x <length>: 1deg)', 0],
      ['--f() returns *', 0],
      ['--f(,)', 0],
    ];
    const calls: [string, boolean][] = [
      ['--f(a, {b, c})', true],
      ['--f({--a: b})', true],
      ['--f(a,)', false],
      ['--f(a {})', false],
      ['--f({})', false],
      ['--f({a !important})', false],
      ['--f(--a : b)', false],
    ];
    assert.deepEqual(
      await answered(
        '<p></p>',
        `const sheet = new CSSStyleSheet(), p = document.querySelector('p');
        return [${JSON.stringify(preludes)}.map(([text]) => {
          sheet.replaceSync('@function ' + text + ' {}');
          return [text, sheet.cssRules.length] }),
        ${JSON.stringify(calls)}.map(([text]) => {
          p.style.top = ''; p.style.top = text;
          return [text, p.style.top === text] })];`,
      ),
      [preludes, calls],
    );
  },
);

scripted(
  "a page reads and writes a @function rule, its runs and its rules' runs",
  async () => {
    assert.deepEqual(
      await answered(
        '<style id="s">@function --f(--a type(<length>|auto): 1px, --b) returns <length> {' +
          ' --x: 1px; color: red; result: 2px !important; @supports (top: 0) { result: 3px }' +
          ' i { top: 0 } result: var(--x) } #e { --r: --f(1px, 2) }</style><p id="e"></p>',
        `const rule = document.getElementById('s').sheet.cssRules[0];
        const r = () => getComputedStyle(document.getElementById('e')).getPropertyValue('--r');
        const out = [rule.constructor.name, rule.name, rule.returnType,
          rule.getParameters(), rule.cssRules.length, rule.cssText, r()];
        const [own, supports, last] = rule.cssRules;
        out.push([...own.style].join(), supports.cssRules[0].style.result,
          own.style instanceof CSSFunctionDescriptors);
        own.style.setProperty('--x', '5px'); out.push(r());
        own.style.color = 'red'; last.style.result = '7px'; out.push(r());
        supports.cssRules[0].style.result = '8px'; rule.deleteRule(2); out.push(r());
        rule.insertRule('result: 9px', 2); out.push(r(), rule.cssRules.length);
        try { rule.insertRule('b { top: 0 }', 0) } catch (e) { out.push(e.name) }
        return out;`,
      ),
      [
        'CSSFunctionRule',
        '--f',
        '<length>',
        [
          { name: '--a', type: '<length> | auto', defaultValue: '1px' },
          { name: '--b', type: '*' },
        ],
        3,
        '@function --f(--a type(<length> | auto): 1px, --b) returns <length> {' +
          ' --x: 1px; @supports (top: 0) {\n  result: 3px;\n} result: var(--x); }',
        '1px',
        '--x',
        '3px',
        true,
        '5px',
        '7px',
        '8px',
        '9px',
        3,
        'HierarchyRequestError',
      ],
    );
  },
);
