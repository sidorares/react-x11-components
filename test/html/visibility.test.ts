// Whether the window a page is shown in is hidden (`HtmlScripts.visibility`):
// what `document.hidden` and `visibilityState` answer, the
// `visibilitychange` each document shown hears as the host minimizes the
// window and shows it again, and a view transition under way skipped as it
// is hidden (HTML, "update the visibility state"; CSS View Transitions 1).
// WPT's `css/css-view-transitions/transition-in-hidden-page` holds the rest,
// through the runner's `minimize_window`.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { Html, preloadHtmlScripts } from '../../src/html/index.js';
import type { HtmlVisibility } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { FONTS, PAGE, h } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

/** A window the test minimizes and shows again. */
function windowState(hidden = false): {
  set(to: boolean): void;
  visibility: HtmlVisibility;
} {
  const listeners = new Set<() => void>();
  let now = hidden;
  return {
    set(to) {
      now = to;
      for (const listener of listeners) listener();
    },
    visibility: {
      hidden: () => now,
      watch: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
  };
}

async function page(body: string, visibility: HtmlVisibility) {
  const logs: string[] = [];
  const result = await renderX11(
    h(Html, {
      source: `<!doctype html><html><head></head><body>${body}</body></html>`,
      partial: false,
      baseUrl: PAGE,
      scripts: {
        log: (_level: string, text: string) => void logs.push(text),
        visibility,
      },
    }),
    FONTS
      ? { width: 200, height: 120, fonts: FONTS }
      : { backend: 'mock' as const },
  );
  const until = async (line: string) => {
    for (let i = 0; i < 300 && !logs.includes(line); i += 1) {
      await act(() => new Promise((r) => setTimeout(r, 10)));
    }
    assert.ok(logs.includes(line), `no "${line}" in:\n${logs.join('\n')}`);
  };
  return { logs, until, result };
}

test("a document hears its window hidden and shown again, and a frame's document with it", async () => {
  const win = windowState();
  const doc = await page(
    `<iframe id="f" srcdoc="<p>f</p>"></iframe>
     <script>
       var f = document.getElementById('f');
       var say = function (who, d) {
         d.addEventListener('visibilitychange', function () {
           console.log(who + ' ' + d.visibilityState + ' ' + d.hidden);
         });
       };
       say('page', document);
       f.onload = function () {
         say('frame', f.contentDocument);
         console.log('loaded ' + document.visibilityState);
       };
     </script>`,
    win.visibility,
  );
  await doc.until('loaded visible');
  await act(async () => win.set(true));
  await doc.until('page hidden true');
  await act(async () => win.set(false));
  await doc.until('page visible false');
  assert.deepEqual(
    doc.logs.filter((l) => /^(page|frame) /.test(l)),
    [
      'page hidden true',
      'frame hidden true',
      'page visible false',
      'frame visible false',
    ],
  );
  doc.result.unmount();
});

test('a page in a window hidden as it starts is hidden from its first script, and starts no view transition', async () => {
  const win = windowState(true);
  const doc = await page(
    `<script>
       console.log('first ' + document.visibilityState);
       document.startViewTransition().ready.catch(function (e) {
         console.log('skipped ' + e.name);
       });
     </script>`,
    win.visibility,
  );
  await doc.until('skipped InvalidStateError');
  assert.equal(doc.logs[0], 'first hidden');
  doc.result.unmount();
});

test('a view transition under way is skipped as its window is hidden, after the document hears it is', async () => {
  const win = windowState();
  const doc = await page(
    `<style>::view-transition-group(root) { animation-duration: 300s }</style>
     <script>
       onload = function () {
         var t = document.startViewTransition();
         t.ready.then(function () {
           console.log('animating');
           document.onvisibilitychange = function () { console.log('hidden'); };
           t.finished.then(function () { console.log('finished'); });
         });
       };
     </script>`,
    win.visibility,
  );
  await doc.until('animating');
  await act(async () => win.set(true));
  await doc.until('finished');
  assert.deepEqual(
    doc.logs.filter((l) => l === 'hidden' || l === 'finished'),
    ['hidden', 'finished'],
  );
  doc.result.unmount();
});

test('a frame taken out in its own load hears it is hidden, its page never shown', async () => {
  const win = windowState();
  const doc = await page(
    `<script>
       function go() {
         var f = document.getElementById('f');
         var d = f.contentDocument;
         d.addEventListener('visibilitychange', function () {
           console.log('gone ' + d.visibilityState);
         });
         f.remove();
       }
     </script>
     <iframe id="f" srcdoc="<script>onload = function () { parent.go(); };</script>"></iframe>`,
    win.visibility,
  );
  await doc.until('gone hidden');
  doc.result.unmount();
});
