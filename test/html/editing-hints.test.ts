// The editing hints an element's IDL attributes answer (HTML 6.8.6 to
// 6.8.9): spellcheck, autocapitalize, autocorrect and writingSuggestions.
// WPT's html/editing/editing-0 is the check.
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

test('spellcheck, autocapitalize, autocorrect and writingSuggestions read their attributes, an ancestor’s or a form owner’s', async () => {
  const logs: string[] = [];
  await renderX11(
    React.createElement(Html, {
      source:
        '<!doctype html><body>' +
        '<div spellcheck="true" writingsuggestions="FaLsE"><span id=s spellcheck="falſe"></span></div>' +
        '<form id=f autocapitalize="off" autocorrect="off"><input id=i><input id=p type=password autocorrect=on></form>' +
        '<script>' +
        'var s = document.getElementById("s"), i = document.getElementById("i"), p = document.getElementById("p");' +
        'var d = document.createElement("div"); d.autocapitalize = "on";' +
        'console.log([s.spellcheck, s.writingSuggestions, i.autocapitalize, i.autocorrect, p.autocorrect, d.autocapitalize, d.getAttribute("autocapitalize"), d.autocorrect].join(","));' +
        '</script>',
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
  while (!logs.length && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  assert.deepEqual(logs, ['true,false,none,false,false,sentences,on,true']);
});
