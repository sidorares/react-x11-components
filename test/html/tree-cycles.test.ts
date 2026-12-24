// What a page cannot make of the tree, and what it may: a node never holds
// a node that holds it, through a template's content as much as through
// children (DOM 4.2.3, "ensure pre-insert validity", host-including
// inclusive ancestors), and a frame put into the document it shows has no
// navigable there, so nothing walks from that document to its frame and
// back. WPT's template-element crash tests are the check.
import { afterEach, test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { Html } from '../../src/html/index.js';
import { preloadHtmlScripts } from '../../src/html/scripts/hook.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

/** The lines a page logs, once it has logged `done`. */
async function logsOf(body: string): Promise<string[]> {
  const logs: string[] = [];
  await renderX11(
    React.createElement(Html, {
      source: `<!doctype html><html><body>${body}</body></html>`,
      partial: false,
      baseUrl: 'https://example.test/page.html',
      scripts: {
        log: (level: string, text: string) =>
          void (level === 'log' && logs.push(text)),
      },
    }),
    { backend: 'mock' },
  );
  const end = Date.now() + 5000;
  while (!logs.includes('done') && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  return logs;
}

/** A script that logs what each of its steps threw, by name. */
const tries = (steps: Record<string, string>): string =>
  '<script>' +
  Object.entries(steps)
    .map(
      ([name, code]) =>
        `try { ${code}; console.log('${name}:ok') } catch (e) { console.log('${name}:' + e.name) }`,
    )
    .join(';') +
  ";console.log('done')</script>";

test('a template content refuses what holds its template, across boundaries', async () => {
  const logs = await logsOf(
    '<div id="par"><template id="tmpl"><span>x</span></template></div>' +
      tries({
        parent: 'tmpl.content.appendChild(par)',
        host: 'tmpl.content.appendChild(tmpl)',
        spanParent: 'tmpl.content.firstChild.appendChild(par)',
        adopted:
          'var d = document.implementation.createHTMLDocument(); d.adoptNode(tmpl.content);' +
          'tmpl.content.firstChild.appendChild(par)',
        twoUp:
          "var o = document.createElement('template'), i = document.createElement('template');" +
          "o.content.appendChild(i); var s = document.createElement('span'); i.content.appendChild(s);" +
          's.appendChild(o)',
        sibling: "tmpl.content.appendChild(document.createElement('p'))",
      }),
  );
  assert.deepEqual(logs, [
    'parent:HierarchyRequestError',
    'host:HierarchyRequestError',
    'spanParent:HierarchyRequestError',
    'adopted:HierarchyRequestError',
    'twoUp:HierarchyRequestError',
    'sibling:ok',
    'done',
  ]);
});

test("a template's content is its document's inert template document's, and goes with the template to another's", async () => {
  // WPT's template-content-hierarcy and node-document-changes: the content
  // was the document's own, so it said `ownerDocument === document`, and a
  // template adopted elsewhere left its content in the document
  const logs = await logsOf(
    '<template id="tmpl"><template id="inner"><i></i></template><b></b></template>' +
      '<script>' +
      'var t = tmpl, inert = t.content.ownerDocument, inner = t.content.firstChild;' +
      "console.log('own', inert !== document, inert === t.content.firstChild.ownerDocument," +
      " inert === inner.content.ownerDocument, inert === document.createElement('template').content.ownerDocument);" +
      'var d1 = document.implementation.createHTMLDocument(), d2 = document.implementation.createHTMLDocument();' +
      "var other = d2.createElement('template'); d2.body.appendChild(t);" +
      "console.log('moved', t.content.ownerDocument === other.content.ownerDocument," +
      ' t.content.ownerDocument !== d2, t.content.lastChild.ownerDocument === other.content.ownerDocument,' +
      ' inner.content.ownerDocument === other.content.ownerDocument);' +
      "var bare = d1.createElement('template'); console.log('blank', bare.content.ownerDocument !== d1);" +
      "console.log('done')</script>",
  );
  assert.deepEqual(logs, [
    'own true true true true',
    'moved true true true true',
    'blank true',
    'done',
  ]);
});

test('a frame moved into the document it shows does not take the page down', async () => {
  const logs = await logsOf(
    '<div id="d"><iframe id="i"></iframe><template id="t"> </template></div>' +
      tries({
        move: 'window.D = d; window.F = i.contentDocument; F.documentElement.appendChild(D)',
        // a `<base>` resolves its query in the document's encoding, which
        // an initial `about:blank` takes from the document its frame is in
        base:
          "var f = F, b = f.createElement('base'); b.href = 'https://example.test/x/?q';" +
          "D.appendChild(b); var a = f.createElement('a'); a.href = 'y'; D.appendChild(a);" +
          'console.log(a.href)',
        read: "document.body.appendChild(document.createElement('p'))",
      }),
  );
  assert.deepEqual(logs, [
    'move:ok',
    'https://example.test/x/y',
    'base:ok',
    'read:ok',
    'done',
  ]);
});

test('a template is copied into a document no frame shows any more', async () => {
  const logs = await logsOf(
    '<template id="t"> </template><iframe id="i"></iframe>' +
      tries({
        copy: 'var doc = i.contentDocument; i.remove(); doc.importNode(t, true)',
      }),
  );
  assert.deepEqual(logs, ['copy:ok', 'done']);
});
