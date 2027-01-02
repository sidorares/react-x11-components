// `URL` and `URLSearchParams` as a page's scripts see them (URL Standard 6),
// and the shapes Web IDL gives them. WPT's url/ and the iterator tests of
// webidl/ecmascript-binding/ are the check.
import { afterEach, test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import { cleanup } from 'react-x11/test';

import { preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

/** What a page's script logs under `out`, joined by `|`. */
async function said(script: string): Promise<string> {
  const s = await scriptedPage(`<script>${script}</script>`, 10000);
  return s.until('out');
}

test("a URL's searchParams is one object, which its search and href setters and its own changes keep in step with the URL", async () => {
  assert.equal(
    await said(`
      const u = new URL('http://h/p?a=b&c=d');
      const q = u.searchParams;
      const out = [q === u.searchParams];
      u.search = 'e=f&g=h';
      out.push(q.toString());
      u.href = 'http://h/?x=1';
      out.push(q.get('x'), q === u.searchParams);
      q.append('y', 'a b');
      out.push(u.href);
      q.delete('x'); q.delete('y');
      out.push(u.href);
      console.log('out ' + out.join('|'));
    `),
    'true|e=f&g=h|1|true|http://h/?x=1&y=a+b|http://h/',
  );
});

test("a URLSearchParams iterator is Web IDL's pair iterator, which reads the list as it stands at each step, and forEach does too", async () => {
  assert.equal(
    await said(`
      const p = new URLSearchParams('a=1&b=2&c=3');
      const it = p.entries();
      const proto = Object.getPrototypeOf(it);
      const out = [Object.prototype.toString.call(it), p[Symbol.iterator] === p.entries,
        Object.getOwnPropertyDescriptor(proto, 'next').enumerable];
      let threw = 'no';
      try { proto.next.call({}); } catch (e) { threw = e.name; }
      out.push(threw);
      const seen = [];
      for (const [k] of p) { seen.push(k); if (k === 'a') p.delete('b'); }
      out.push(seen.join(','));
      const each = [];
      const q = new URLSearchParams('a=1&b=2&c=3&d=4');
      q.forEach((v) => { each.push(v); if (v === '2') q.delete('a'); });
      out.push(each.join(','));
      console.log('out ' + out.join('|'));
    `),
    '[object URLSearchParams Iterator]|true|true|TypeError|a,c|1,2,4',
  );
});

test('the urlencoded parser percent-decodes bytes and decodes UTF-8 with replacement, keeping a BOM, and the serializer leaves only letters, digits and *-._', async () => {
  assert.equal(
    await said(`
      const esc = (s) => s.replace(/[^\\x20-\\x7e]/g, (c) => 'U+' + c.charCodeAt(0).toString(16));
      const out = [
        esc(new URLSearchParams('%FE%FF').keys().next().value),
        new URLSearchParams('a=%2sf%2a').get('a'),
        esc(new URLSearchParams('a=b\\ud835').get('a')),
        new URLSearchParams({ 'x y': '*~!' }).toString(),
      ];
      new Response('\\ufefftest=\\ufeff', { headers: { 'content-type': 'application/x-www-form-urlencoded' } })
        .formData().then((f) => {
          out.push(esc([...f.keys()][0]));
          console.log('out ' + out.join('|'));
        });
    `),
    'U+fffdU+fffd|%2sf*|bU+fffd|x+y=*%7E%21|U+fefftest',
  );
});

test("has and delete take a value as well as a name, a sequence's pairs are two strings each, and a record's keys are its own enumerable ones", async () => {
  assert.equal(
    await said(`
      const p = new URLSearchParams('a=1&a=2&b=3');
      const out = [p.has('a', '2'), p.has('a', '9'), p.has('a', undefined)];
      p.delete('a', '1');
      out.push(p.toString());
      let threw = 'no';
      try { new URLSearchParams([['x']]); } catch (e) { threw = e.name; }
      out.push(threw);
      const o = Object.create({ inherited: 1 }, { own: { value: 2, enumerable: true }, hidden: { value: 3 } });
      out.push(new URLSearchParams(o).toString());
      console.log('out ' + out.join('|'));
    `),
    'true|false|true|a=2&b=3|TypeError|own=2',
  );
});

test("URL and URLSearchParams have Web IDL's shapes: lengths, enumerable members, branded getters, required arguments, and webkitURL", async () => {
  assert.equal(
    await said(`
      const tried = (f) => { try { f(); return 'ok'; } catch (e) { return e.name; } };
      const out = [
        URL.length, URLSearchParams.length, URL.parse.length,
        Object.getOwnPropertyDescriptor(URL.prototype, 'href').enumerable,
        Object.getOwnPropertyDescriptor(URLSearchParams.prototype, 'append').enumerable,
        tried(() => URL.prototype.href),
        tried(() => Object.create(new URL('http://h/')).href),
        tried(() => new URLSearchParams().get()),
        tried(() => URL.canParse()),
        self.webkitURL === URL,
      ];
      console.log('out ' + out.join('|'));
    `),
    '1|0|1|true|true|TypeError|TypeError|TypeError|TypeError|true',
  );
});

test("a link whose URL does not parse, or that has none, is of the protocol ':' and nothing else (HTML 4.6.6)", async () => {
  assert.equal(
    await said(`
      const parts = (href) => {
        const a = document.createElement('a');
        if (href !== null) a.setAttribute('href', href);
        return [a.protocol, a.host, a.pathname, a.origin, a.href].join(',');
      };
      const area = document.createElement('area');
      area.setAttribute('href', 'http://user:pass@/');
      console.log('out', [parts('http://f:b/c'), parts('http://2001::1'), parts(null), area.protocol, parts('http://ok.test/p')].join('|'));
    `),
    [
      ':,,,,http://f:b/c',
      ':,,,,http://2001::1',
      ':,,,,',
      ':',
      'http:,ok.test,/p,http://ok.test,http://ok.test/p',
    ].join('|'),
  );
});

test("an @import's and a src's request URL modifiers read back in the grammar's order, and one that is none is no rule and no source", async () => {
  assert.equal(
    await said(`
      const rule = (text) => {
        const style = document.createElement('style');
        style.textContent = text;
        document.head.append(style);
        const first = style.sheet.cssRules[0];
        style.remove();
        return first;
      };
      const url = 'url("https://a.example/x"';
      const imported = (rest) => rule('@import ' + rest + ';');
      const src = (value) =>
        rule('@font-face { font-family: F; src: ' + value + ' }').style
          .getPropertyValue('src');
      console.log('out ' + [
        imported(url + ' referrer-policy(origin) /* a ) */ cross-origin(ANONYMOUS)) layer(a) print').cssText,
        imported(url + ' integrity("sha256-)")) print').media.mediaText,
        imported(url + ' /* none */ )').cssText,
        imported(url + ' cross-origin(anonymous) cross-origin(anonymous))'),
        imported('url(https://a.example/x cross-origin(anonymous))'),
        src(url + ' integrity("i") cross-origin(anonymous)) format("woff")'),
        src(url + ' foo(bar))'),
      ].join('|'));
    `),
    [
      '@import url("https://a.example/x" cross-origin(anonymous) referrer-policy(origin)) layer(a) print;',
      'print',
      '@import url("https://a.example/x");',
      '',
      '',
      'url("https://a.example/x" cross-origin(anonymous) integrity("i")) format("woff")',
      '',
    ].join('|'),
  );
});

test('URLPattern orders two patterns by a component, and writes one from its groups', async (t) => {
  if (!('URLPattern' in globalThis)) return t.skip('no URLPattern here');
  assert.equal(
    await said(`
      const at = (pathname) => new URLPattern({ pathname });
      const by = (a, b) => URLPattern.compareComponent('pathname', at(a), at(b));
      const out = [
        by('/foo/a', '/foo/b'),
        by('/foo/bar', '/foo/:bar'),
        by('/foo/:bar', '/foo/*'),
        by('/foo/{bar}+', '/foo/{bar}?'),
        by('/foo/:a', '/foo/:b'),
        by('/foo/', '/foo/*'),
        at('/a/:b/c:d').generate('pathname', { b: 'x y', d: 'z' }),
      ];
      const fails = (f) => { try { f(); return 'made'; } catch (e) { return e.name; } };
      out.push(
        fails(() => at('/:a').generate('pathname', {})),
        fails(() => at('/:a').generate('pathname', { a: 'b/c' })),
        fails(() => at('/*').generate('pathname', { 0: 'b' })),
        fails(() => at('/a').generate('path', {})),
      );
      console.log('out ' + out.join('|'));
    `),
    '-1|1|1|1|0|1|/a/x%20y/cz|TypeError|TypeError|TypeError|TypeError',
  );
});
