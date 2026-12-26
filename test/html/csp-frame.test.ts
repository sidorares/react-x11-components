// What a frame's document with no script in it, which has no realm of its
// own, asks for under its own Content Security Policies.
import assert from 'node:assert/strict';
import React from 'react';
import { act, renderX11 } from 'react-x11/test';
import { Html } from '../../src/html/index.js';
import type { FetchRequest } from '../../src/html/scripts/host.js';
import type { ResourceRequest } from '../../src/html/resources.js';
import { PAGE_URL, policed, scripted } from './csp-harness.js';

scripted(
  "a frame's document with no script asks for nothing its own policies refuse, and hears of it, where only its styles were held to them",
  async () => {
    // WPT's image-document-applies-csp: an image a page put in the document
    // of a frame whose response said `default-src 'none'` was asked for
    const logs: string[] = [];
    const asked: string[] = [];
    const answers: Record<string, [string, string]> = {
      'held.html': ['text/html', '<body><img src="early.png">held'],
      'open.html': ['text/html', '<body>open'],
      'shown.png': ['image/png', ''],
    };
    await renderX11(
      React.createElement(Html, {
        source:
          '<!doctype html><html><head></head><body><script>' +
          'var left = 4;' +
          'function said(line) { console.log(line); if (!--left) console.log("done"); }' +
          'function frame(set, name) {' +
          '  var f = document.createElement("iframe"); set(f);' +
          '  f.onload = function () {' +
          '    var d = f.contentDocument;' +
          '    d.addEventListener("securitypolicyviolation", function (e) {' +
          '      if (e.blockedURI.indexOf("late") > 0)' +
          '        console.log(name + " " + e.effectiveDirective + " " + (e.target === d)); });' +
          '    var i = d.createElement("img");' +
          '    i.onerror = function () { said(name + " failed"); };' +
          '    i.src = name + "-late.png"; d.body.appendChild(i); };' +
          '  document.body.appendChild(f); }' +
          'frame(function (f) { f.src = "held.html"; }, "held");' +
          'frame(function (f) { f.src = "open.html"; }, "open");' +
          'frame(function (f) { f.src = "shown.png"; }, "shown");' +
          'frame(function (f) { f.srcdoc = "<meta http-equiv=Content-Security-Policy content=\\"img-src \'none\'\\"><img src=early2.png>"; }, "meta");' +
          '</script></body></html>',
        partial: false,
        baseUrl: PAGE_URL,
        onResource: (request: ResourceRequest) => {
          asked.push(request.url.split('/').pop()!);
          return null;
        },
        scripts: {
          log: (_level: string, text: string) => void logs.push(text),
          fetch: async (request: FetchRequest) => {
            const name = request.url.split('/').pop()!;
            const [type, body] = answers[name];
            return {
              url: request.url,
              status: 200,
              statusText: 'OK',
              redirected: false,
              headers: [
                ['content-type', type],
                ...(name === 'open.html'
                  ? []
                  : [['content-security-policy', "default-src 'none'"]]),
              ] as [string, string][],
              body,
            };
          },
        },
      }),
      { backend: 'mock' },
    );
    const end = Date.now() + 5000;
    while (!logs.includes('done') && Date.now() < end) {
      await act(() => new Promise((r) => setTimeout(r, 10)));
    }
    assert.deepEqual(
      logs.filter((l) => l !== 'done').sort(),
      [
        'held failed',
        'held img-src true',
        'meta failed',
        'meta img-src true',
        'open failed',
        'shown failed',
        'shown img-src true',
      ],
      logs.join('\n'),
    );
    // the image an image document shows is its navigation's own
    assert.deepEqual([...new Set(asked)].sort(), [
      'open-late.png',
      'shown.png',
    ]);
  },
);

scripted(
  "a string compiled in the window of a frame's document with no script is that document's policies' to say of, and a timer goes by the window it is called on",
  async () => {
    // WPT's eval-scripts-setTimeout-setInterval-policy-added-later and
    // -cross-realm: the page's policies, none, were asked
    const page = await policed(
      '',
      '<script>' +
        'var f = document.createElement("iframe");' +
        'f.srcdoc = "<p>nothing runs here</p>";' +
        'f.onload = function () {' +
        '  var w = f.contentWindow, r = [];' +
        '  r.push(w.eval("1 + 1"), w.Function("return 3")());' +
        '  window.ran = function (what) { r.push(what); };' +
        // set before the policy, it runs after it
        '  r.push(w.setTimeout("ran(\'before\')", 0) !== 0);' +
        '  var m = w.document.createElement("meta");' +
        '  m.httpEquiv = "Content-Security-Policy"; m.content = "script-src \'self\'";' +
        '  w.document.head.append(m);' +
        '  function thrown(run) { try { run(); return "ran"; } catch (e) { return e instanceof w.EvalError; } }' +
        '  r.push(thrown(function () { w.eval("1"); }), thrown(function () { w.Function("1"); }));' +
        '  r.push(w.setTimeout("ran(\'after\')", 0), setInterval.call(w, "ran(\'after\')", 0));' +
        // on the page's window, whose policies say nothing, whoever's it is
        '  r.push(w.setTimeout.call(window, "ran(\'page\')", 0) !== 0, eval("2"));' +
        '  setTimeout(function () { console.log("said " + r.join(" ")); }, 100);' +
        '};' +
        'document.body.appendChild(f);' +
        '</script>',
    );
    assert.equal(
      await page.until('said'),
      '2 3 true true true 0 0 true 2 before page',
      page.logs.join('\n'),
    );
  },
);

scripted(
  "a javascript: URL a page sends a frame's document with no script to runs where that document's own policy lets it, and is its violation where not",
  async () => {
    // WPT's navigation/to-javascript-parent-initiated-child-csp
    const page = await policed(
      '',
      `<script>
        const said = [];
        onmessage = (e) => said.push(e.data);
        const frame = (policy, name) => {
          const f = document.createElement('iframe');
          f.srcdoc = '<meta http-equiv="Content-Security-Policy" content="' + policy + '">held';
          f.onload = () => {
            f.onload = null;
            f.contentWindow.addEventListener('securitypolicyviolation', (e) =>
              said.push(name + ' ' + e.effectiveDirective + ' ' + e.blockedURI));
            f.contentWindow.location.href = "javascript:void parent.postMessage('" + name + " ran', '*')";
          };
          document.body.append(f);
        };
        frame("script-src 'none'", 'none');
        frame("script-src 'unsafe-inline'", 'inline');
        setTimeout(() => console.log('out ' + said.sort().join('|')), 400);
      </script>`,
    );
    assert.equal(
      await page.until('out'),
      'inline ran|none script-src-elem inline',
    );
    page.unmount();
  },
);
