// A <link rel=preload> a page's script puts in, of what the host fetches:
// `as=fetch` and `as=track`, the page's own requests, and nothing at all for an `as` no preload is for or
// a `type` its destination does not take.

import assert from 'node:assert/strict';
import { act, renderX11 } from 'react-x11/test';
import { Html } from '../../src/html/index.js';
import type { ResourceRequest, ResourceResult } from '../../src/html/index.js';
import { h } from './harness.js';
import { policed, scripted } from './csp-harness.js';
import { preloadKind, preloadTypeSupported } from '../../src/html/dom.js';
import { parseDocument } from 'htmlparser2';
import type { Element } from 'domhandler';

scripted(
  'a preload as=fetch or as=track is requested and timed, and one as=video or of a type it does not take is not',
  async () => {
    const page = await policed(
      '',
      `<script>
      function preload(as, href, type) {
        return new Promise(function (done) {
          var l = document.createElement('link');
          l.rel = 'preload';
          l.as = as;
          if (type) l.type = type;
          l.href = href;
          l.onload = function () { done(as + ':load'); };
          l.onerror = function () { done(as + ':error'); };
          document.head.appendChild(l);
          setTimeout(function () { done(as + ':none'); }, 500);
        });
      }
      Promise.all([
        preload('fetch', 'https://example.test/f'),
        preload('track', 'https://example.test/t'),
        preload('video', 'https://example.test/v'),
        preload('track', 'https://example.test/g', 'text/foobar'),
      ]).then(function (r) {
        console.log('out ' + r.join('|'));
      });
    </script>`,
    );
    assert.equal(
      await page.until('out'),
      'fetch:load|track:load|video:none|track:none',
    );
    const sent = page.sent.map((r) => r.url);
    assert.ok(sent.includes('https://example.test/f'));
    assert.ok(sent.includes('https://example.test/t'));
    assert.ok(!sent.includes('https://example.test/v'));
    assert.ok(!sent.includes('https://example.test/g'));
    page.unmount();
  },
);

scripted(
  'a prefetch, a module preload and a preload as=fetch the markup wrote are each asked for once, and told of',
  async () => {
    const page = await policed(
      '<link rel=prefetch href="https://example.test/p" onload="window.p = 1">' +
        '<link rel=modulepreload href="https://example.test/m.js" onload="window.m = 1" onerror="window.m = 1">' +
        '<link rel=preload as=fetch href="https://example.test/f" onload="window.f = 1">',
      `<script>
      setTimeout(function () {
        console.log('out ' + [window.p, window.m, window.f].join('|'));
      }, 300);
    </script>`,
    );
    assert.equal(await page.until('out'), '1|1|1');
    const sent = page.sent.map((r) => r.url);
    for (const url of ['https://example.test/p', 'https://example.test/f']) {
      assert.equal(sent.filter((u) => u === url).length, 1, url);
    }
    // the module is the realm's module map's to ask for, once
    assert.equal(
      [...sent, ...page.asked].filter((u) => u === 'https://example.test/m.js')
        .length,
      1,
    );
    page.unmount();
  },
);

scripted(
  'a preload of a type its destination does not take preloads nothing',
  async () => {
    const link = (attrs: string) =>
      parseDocument(`<link rel=preload href=x ${attrs}>`)
        .children[0] as Element;
    assert.equal(
      preloadKind(link('as=script type="text/javascript"')),
      'script',
    );
    assert.equal(
      preloadKind(link('as=script type="application/foobar"')),
      null,
    );
    assert.equal(preloadKind(link('as=image type="image/png"')), 'image');
    assert.equal(preloadKind(link('as=font type="font/foobar"')), null);
    assert.ok(preloadTypeSupported('fetch', 'anything/at-all'));
    assert.ok(preloadTypeSupported('style', 'text/css; charset=utf-8'));
  },
);

scripted(
  "a preload's outcome is told after the inline script that follows it, which may be there to hear it",
  async () => {
    // the host declines each at once, so each has come to something before
    // the parse reaches the script
    const page = await policed(
      '',
      `<link rel=preload as=style href="a.css">
    <link rel=preload as=IMAGE href="a.png">
    <link rel=preload as=script href="a.js">
    <script>
      var told = [];
      document.querySelectorAll('link').forEach(function (l) {
        l.onload = l.onerror = function (e) {
          told.push(l.as + ' ' + e.type);
          if (told.length === 3) console.log('told ' + told.sort().join('|'));
        };
      });
    </script>`,
    );
    assert.equal(
      await page.until('told'),
      'image error|script error|style error',
    );
    page.unmount();
  },
);

scripted(
  "a preload holds no load of the window's, until something shows or reads what it asked for",
  async () => {
    const show = async (markup: string) => {
      const logs: string[] = [];
      const answers = new Map<string, (r: ResourceResult | null) => void>();
      const result = await renderX11(
        h(Html, {
          source: `<!doctype html><head>${markup}</head><script>
            addEventListener('load', function () { console.log('window'); });
          </script>`,
          partial: false,
          baseUrl: 'https://example.test/',
          onResource: (request: ResourceRequest) =>
            new Promise<ResourceResult | null>((done) =>
              answers.set(request.url.split('/').pop()!, done),
            ),
          scripts: { log: (_level: string, text: string) => logs.push(text) },
        }),
        { backend: 'mock' },
      );
      const turns = async (until: () => boolean) => {
        const end = Date.now() + 3000;
        while (!until() && Date.now() < end) {
          await act(() => new Promise((r) => setTimeout(r, 5)));
        }
      };
      return { logs, answers, turns, unmount: () => result.unmount() };
    };
    const alone = await show(
      '<link rel=preload as=style href=a.css><link rel=preload as=image href=a.png>',
    );
    await alone.turns(() => alone.logs.length > 0);
    assert.deepEqual([...alone.answers.keys()].sort(), ['a.css', 'a.png']);
    assert.deepEqual(alone.logs, ['window']);
    alone.unmount();

    const read = await show(
      '<link rel=preload as=style href=a.css><link rel=stylesheet href=a.css>',
    );
    await read.turns(() => read.answers.size > 0);
    await act(() => new Promise((r) => setTimeout(r, 50)));
    assert.deepEqual(read.logs, []);
    read.answers.get('a.css')!({
      kind: 'stylesheet',
      text: 'p { color: red }',
    });
    await read.turns(() => read.logs.length > 0);
    assert.deepEqual(read.logs, ['window']);
    read.unmount();
  },
);
