// The HTML streaming methods (HTML 8.5.4): what each `write()` puts in, and
// when. WPT's `domparsing/stream-html-*` holds the rest.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { cleanup } from 'react-x11/test';

import { preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

/** What an `async` body answers in a page that holds `html`, as JSON. */
async function run(html: string, body: string): Promise<unknown> {
  const page = await scriptedPage(
    `${html}<script>(async () => {
      const box = document.getElementById('box');
      const script = (code) => '<script>' + code + '<' + '/script>';
      try { console.log('out|' + JSON.stringify(await (async () => { ${body} })())); }
      catch (e) { console.log('out|' + JSON.stringify(String(e))); }
    })();</script>`,
    5000,
    {},
    1,
    '<!doctype html>',
    {},
    {
      onResource: ({ url, kind }: { url: string; kind: string }) =>
        kind === 'script' && url.startsWith('https://s.test/')
          ? { kind, text: decodeURIComponent(url.slice(15)) }
          : null,
    },
  );
  await page.until('out|');
  page.result.unmount();
  const line = page.logs.find((l) => l.includes('out|'))!;
  return JSON.parse(line.slice(line.indexOf('out|') + 4));
}

test('a write puts in what it read, an open element and a text among it, and the next goes on in them', async () => {
  const out = await run(
    '<div id="box">was</div>',
    `const records = [];
     const seen = new MutationObserver((list) => records.push(...list));
     const w = box.streamHTMLUnsafe().getWriter();
     seen.observe(box, { childList: true, characterData: true, subtree: true });
     const out = [];
     const step = async (html) => {
       await w.write(html);
       records.push(...seen.takeRecords());
       out.push([box.innerHTML, records.splice(0).map((r) => r.type).join()]);
     };
     await step('one');
     const text = box.firstChild;
     await step(' two<p>in');
     await step(' it<b>x</b></p>&am');
     await w.close();
     out.push(box.innerHTML, text === box.firstChild);
     return out;`,
  );
  assert.deepEqual(out, [
    ['one', 'childList'],
    ['one two<p>in</p>', 'characterData,childList'],
    ['one two<p>in it<b>x</b></p>', 'characterData,childList'],
    'one two<p>in it<b>x</b></p>&amp;am',
    true,
  ]);
});

test('a text streamed in before a child goes on the end of the one there, and an abort leaves what came', async () => {
  const out = await run(
    '<div id="box">a<i></i></div>',
    `const before = box.querySelector('i').streamBeforeHTML().getWriter();
     await before.write('b');
     await before.write('c');
     const nodes = box.childNodes.length;
     await before.write('<u>d');
     await before.abort();
     return [nodes, box.innerHTML];`,
  );
  assert.deepEqual(out, [2, 'abc<u>d</u><i></i>']);
});

test('a script a stream closes runs there, before what comes after it is put in, and its custom elements have reacted', async () => {
  const out = await run(
    '<div id="box"></div>',
    `window.log = [];
     customElements.define('x-a', class extends HTMLElement {
       connectedCallback() { log.push('connected'); }
     });
     const w = box.streamHTMLUnsafe({ runScripts: true }).getWriter();
     await w.write('<x-a></x-a>' + script('log.push(document.getElementById("box").children.length)') + '<p></p>');
     await w.write('<script>log.push("cut');
     const cut = log.length;
     await w.write('")<' + '/script>');
     await w.close();
     return [log, cut];`,
  );
  assert.deepEqual(out, [['connected', 2, 'cut'], 2]);
});

test('a stream is refused for its place ahead of its options, and a symbol is no markup', async () => {
  const out = await run(
    '<div id="box"></div>',
    `const bad = { sanitizer: { elements: ['a'], removeElements: ['b'] } };
     const name = (fn) => { try { fn(); return 'made'; } catch (e) { return e.name; } };
     const loose = document.createElement('div');
     return [
       name(() => loose.streamBeforeHTML(bad)),
       name(() => document.createElement('script').streamHTML(bad)),
       name(() => box.streamHTML(bad)),
       await box.streamHTML().getWriter().write(Symbol('s')).catch((e) => e.name),
     ];`,
  );
  assert.deepEqual(out, [
    'HierarchyRequestError',
    'NotSupportedError',
    'TypeError',
    'TypeError',
  ]);
});

test('where Trusted Types are required, an Unsafe stream takes only options a policy made', async () => {
  const out = await run(
    '<div id="box">was</div>',
    `const meta = document.createElement('meta');
     meta.httpEquiv = 'Content-Security-Policy';
     meta.content = "require-trusted-types-for 'script'";
     document.head.append(meta);
     await new Promise((go) => setTimeout(go, 0));
     const name = () => { try { box.streamHTMLUnsafe(); return 'made'; } catch (e) { return e.name; } };
     const out = [name(), box.textContent];
     let asked = 0;
     trustedTypes.createPolicy('default', {
       createParserOptions: (options, type, sink) => { asked = [type, sink]; return { runScripts: false }; },
     });
     out.push(name(), asked, box.textContent);
     return out;`,
  );
  assert.deepEqual(out, [
    'TypeError',
    'was',
    'made',
    ['TrustedHTMLParserOptions', 'Element streamHTMLUnsafe'],
    '',
  ]);
});

test('a default policy vets innerHTML’s options too, handed copies of what an insertion names, and a fragment is read in its document’s mode', async () => {
  const out = await run(
    '<div id="box"></div>',
    `const meta = document.createElement('meta');
     meta.httpEquiv = 'Content-Security-Policy';
     meta.content = "require-trusted-types-for 'script'";
     document.head.append(meta);
     await new Promise((go) => setTimeout(go, 0));
     trustedTypes.createPolicy('default', {
       createParserOptions: (options) => {
         options.changed = true;
         (options.sanitizer ??= new Sanitizer({})).removeElement('span');
         return options;
       },
     });
     const out = [];
     box.innerHTML = '<b>x</b><span>y</span>';
     out.push(box.innerHTML);
     const options = { sanitizer: new Sanitizer({ elements: ['span', 'b'] }) };
     box.setHTMLUnsafe('<b>x</b><span>y</span>', options);
     out.push(box.innerHTML, 'changed' in options, options.sanitizer.get().elements.length);
     return out;`,
  );
  assert.deepEqual(out, ['<b>x</b>', '<b>x</b>', false, 2]);
  const quirky = await run(
    '<iframe id="box"></iframe>',
    `const div = box.contentDocument.createElement('div');
     const own = document.createElement('div');
     for (const at of [div, own]) at.innerHTML = '<p><table></table>';
     return [div.innerHTML, own.innerHTML];`,
  );
  assert.deepEqual(quirky, [
    '<p><table></table></p>',
    '<p></p><table></table>',
  ]);
});

test('a script an insertion may run is no parser’s, and markup put in a shadow root is read in its host', async () => {
  const out = await run(
    '<div id="box"></div>',
    `window.__ran = 3;
     const out = [window.__ran];
     box.appendHTMLUnsafe('<script src="https://example.test/none.js"></script>', { runScripts: true });
     out.push(box.firstChild.async);
     const root = document.createElement('div').attachShadow({ mode: 'open' });
     root.appendHTML('<td>x</td>');
     out.push(root.innerHTML);
     return out;`.replaceAll('</script>', '<\\/script>'),
  );
  assert.deepEqual(out, [3, true, 'x']);
});

test('a stream waits at a script with a source and runs a deferred one once it has closed', async () => {
  assert.deepEqual(
    await run(
      '<div id="box"></div>',
      `globalThis.log = [];
     const src = (code, more = '') => '<script ' + more + ' src="https://s.test/' + encodeURIComponent(code) + '"><' + '/script>';
     const w = box.streamHTMLUnsafe({ runScripts: true }).getWriter();
     await w.write(src('log.push("deferred")', 'defer') + src('log.push("source", document.getElementById("box").children.length)') + '<p></p>');
     await w.write(script('log.push("inline", box.children.length)'));
     log.push('written', box.children.length);
     await w.close();
     log.push('closed');
     await new Promise((go) => setTimeout(go, 100));
     const gone = box.streamHTMLUnsafe({ runScripts: true }).getWriter();
     await gone.write(src('log.push("never")') + '<b></b>');
     await gone.abort();
     await new Promise((go) => setTimeout(go, 50));
     log.push(box.children.length);
     return log;`,
    ),
    ['written', 2, 'source', 2, 'inline', 4, 'closed', 'deferred', 1],
  );
});

test('what a policy is asked of is its own Sanitizer, and what a default one answers reaches outerHTML and insertAdjacentHTML', async () => {
  const out = await run(
    '<div id="box"></div>',
    `const meta = document.createElement('meta');
     meta.httpEquiv = 'Content-Security-Policy';
     meta.content = "require-trusted-types-for 'script'";
     document.head.append(meta);
     await new Promise((go) => setTimeout(go, 20));
     const out = [];
     let given;
     const policy = trustedTypes.createPolicy('own', { createParserOptions: (o) => (given = o.sanitizer, o) });
     for (const named of [{ removeElements: ['b'] }, new Sanitizer({}), 'default']) {
       policy.createParserOptions({ sanitizer: named });
       out.push(given instanceof Sanitizer && given !== named);
     }
     window.ran = [];
     trustedTypes.createPolicy('default', {
       createHTML: (html) => html,
       createParserOptions: (o) => (out.push(o.runScripts), { runScripts: true, sanitizer: { removeElements: ['b'] } }),
     });
     const markup = (n) => '<i><b></b><script>ran.push(' + n + ')<' + '/script></i>';
     box.innerHTML = markup(1);
     box.firstChild.outerHTML = markup(2);
     box.insertAdjacentHTML('beforeend', markup(3));
     const xml = document.implementation.createDocument(null, 'x').documentElement;
     xml.innerHTML = '<b/>';
     out.push(xml.innerHTML);
     return [...out, ran, box.querySelectorAll('i').length, box.querySelectorAll('b').length];`,
  );
  assert.deepEqual(out, [
    ...[true, true, true],
    ...[false, false, false, '<b/>', [1, 2, 3], 2, 0],
  ]);
});

test('markup beside a child of a shadow root is read in its host, and a copy of a script left unended stays inert', async () => {
  assert.deepEqual(
    await run(
      '<div id="box"></div>',
      `const ref = document.createElement('b');
     box.attachShadow({ mode: 'open' }).append(ref);
     ref.beforeHTML('<td>x</td>');
     ref.afterHTML('<td>y</td>');
     window.ran = 0;
     const doc = document.implementation.createHTMLDocument('');
     doc.open();
     doc.write('<script>ran += 1');
     doc.close();
     const left = doc.querySelector('script');
     document.body.append(document.importNode(left, true), left.cloneNode(true));
     return [box.shadowRoot.innerHTML, ran];`,
    ),
    ['x<b></b>y', 0],
  );
});

test('a stream into a textarea or a style is text, its character references read across two writes', async () => {
  const out = await run(
    '<textarea id="box"></textarea><style id="sheet"></style>',
    `const w = box.streamHTML().getWriter();
     await w.write('a<b>&a');
     await w.write('mp;</b>\\0');
     const text = box.firstChild;
     const before = text.data;
     await w.close();
     const s = sheet.streamAppendHTML().getWriter();
     await s.write('i > b { --x: "&amp;" }');
     await s.close();
     return [before, box.childNodes.length, box.firstChild === text, sheet.textContent];`,
  );
  assert.deepEqual(out, ['a<b>&</b>\ufffd', 1, true, 'i > b { --x: "&amp;" }']);
});

test('a stream into a drawing is SVG’s to its sanitizer, and an abort while a write fails is the abort’s', async () => {
  const out = await run(
    '<svg id="box"></svg><p id="p"></p>',
    `const w = box.streamHTML().getWriter();
     await w.write('<rect width="1"/>');
     await w.close();
     const u = p.streamHTMLUnsafe().getWriter();
     await u.write('a');
     const write = u.write(Symbol('no')).catch((e) => e.name);
     const abort = u.abort('mine');
     return [box.firstChild.namespaceURI, await write, (await abort) ?? 'done', await u.closed.catch((e) => e)];`,
  );
  assert.deepEqual(out, [
    'http://www.w3.org/2000/svg',
    'TypeError',
    'done',
    'mine',
  ]);
});
