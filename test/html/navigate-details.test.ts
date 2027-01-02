// What a `navigate` event says started the navigation, and how a page's
// navigations end where a callback cannot run, a step is taken already, or
// the history is full (HTML 7.2.6).
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { Html, preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { h } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

/** What a page's async function comes to. */
async function inPage(body: string, html = ''): Promise<unknown> {
  let said: string | null = null;
  await renderX11(
    h(Html, {
      source: `<!doctype html><body>${html}<script>
        onload = () => setTimeout(async () => {
          let out;
          try { out = await (async () => { ${body} })(); }
          catch (e) { out = 'threw ' + e; }
          console.log('out: ' + JSON.stringify(out));
        }, 0);
      </script>`,
      partial: false,
      baseUrl: 'https://app.example/',
      scripts: {
        log: (_level, text) => {
          if (text.startsWith('out: ')) said = text.slice(5);
        },
      },
    }),
    { backend: 'mock' as const },
  );
  for (const end = Date.now() + 8000; said === null;) {
    assert.ok(Date.now() < end, 'the page never said');
    await act(() => new Promise((r) => setTimeout(r, 5)));
  }
  return JSON.parse(said);
}

test('a navigation from a link in a shadow tree says its host', async () => {
  assert.deepEqual(
    await inPage(
      `const seen = [];
      navigation.onnavigate = (e) => { seen.push(e.sourceElement.id); e.preventDefault(); };
      for (const mode of ['open', 'closed']) {
        const host = document.getElementById(mode);
        const a = document.createElement('a');
        a.href = '#x';
        a.id = 'inside';
        host.attachShadow({ mode }).append(a);
        a.click();
      }
      document.getElementById('plain').click();
      return seen;`,
      '<div id="open"></div><div id="closed"></div><a id="plain" href="#y">y</a>',
    ),
    ['open', 'closed', 'plain'],
  );
});

test('a handler of a window that is gone rejects the navigation, and is not run', async () => {
  assert.deepEqual(
    await inPage(
      `const frame = document.querySelector('iframe');
      const gone = new frame.contentWindow.Function('top.ran = true');
      frame.remove();
      const out = [];
      for (const which of ['handler', 'precommitHandler']) {
        navigation.onnavigate = (e) => e.intercept({ [which]: gone });
        const { committed, finished } = navigation.navigate('#' + which);
        committed.then(() => out.push(which + ' committed'), () => out.push(which + ' not committed'));
        out.push(await finished.then(() => 'finished', (e) => e.name));
      }
      return [...out, window.ran === undefined];`,
      '<iframe></iframe>',
    ),
    [
      'handler committed',
      'InvalidStateError',
      'precommitHandler not committed',
      'InvalidStateError',
      true,
    ],
  );
});

test('a step a traversal before it took is aborted', async () => {
  assert.equal(
    await inPage(
      `await navigation.navigate('#1').finished;
      return new Promise((resolve) => {
        navigation.onnavigate = () => {
          navigation.onnavigate = null;
          navigation.back().finished.then(() => resolve('finished'), (e) => resolve(e.name));
        };
        history.back();
      });`,
    ),
    'AbortError',
  );
});

test('a history holds fifty entries, and disposes of the oldest for the next', async () => {
  assert.deepEqual(
    await inPage(
      `let disposed = 0;
      navigation.currentEntry.ondispose = () => { disposed += 1; };
      for (let i = 0; i < 49; i += 1) history.pushState(i, '');
      const before = [disposed, history.length];
      history.pushState('last', '');
      const full = [disposed, history.length, navigation.entries().length, navigation.currentEntry.index];
      await navigation.traverseTo(navigation.entries()[0].key).finished;
      return [before, full, history.state];`,
    ),
    [[0, 50], [1, 50, 50, 49], 0],
  );
});

test('a traversal held by its precommit handler is aborted as a frame pushes past where it goes, and a navigation a dispose listener starts is not', async () => {
  assert.deepEqual(
    await inPage(
      `const out = [];
      const frame = document.querySelector('iframe');
      await navigation.navigate('#a').finished;
      await navigation.navigate('#b').finished;
      const b = navigation.currentEntry;
      await navigation.back().finished;
      let next;
      b.ondispose = () => { out.push('disposed'); next = navigation.navigate('#c'); };
      navigation.onnavigateerror = () => out.push('navigateerror');
      const held = new Promise((done) => {
        navigation.addEventListener('navigate', (e) => {
          e.intercept({ precommitHandler: () => new Promise(() => {}) });
          done();
        }, { once: true });
      });
      const went = navigation.traverseTo(b.key);
      const settled = Promise.all([went.committed, went.finished].map((p) =>
        p.then(() => 'went', (e) => e.name)));
      await held;
      frame.contentWindow.history.pushState(null, '');
      out.push(...await settled);
      await next.finished;
      return [...out, location.hash];`,
      '<iframe srcdoc="<p>in"></iframe>',
    ),
    ['navigateerror', 'disposed', 'AbortError', 'AbortError', '#c'],
  );
});
