// <Html scripts>' Remote Playback API (a media element's `remote`, in
// `src/html/scripts/dom.ts`): what a page asks to find a device to play on.
// There is none here, so a page watching is told none is available and a
// prompt finds none, and the state stays `disconnected`.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { cleanup } from 'react-x11/test';

import { preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

/** What an async function of the page's comes to, through JSON. */
async function inPage(code: string): Promise<unknown> {
  const page = await scriptedPage(
    `<script>(async function () {${code}})().then(
      function (v) { console.log("out " + JSON.stringify(v)); },
      function (e) { console.log("out " + JSON.stringify(String(e))); });</script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  return out;
}

test("a media element's remote is one object, watching finds no device, and disableRemotePlayback refuses all three", async () => {
  const out = await inPage(`
    const name = (p) => p.then(() => 'resolved', (e) => e.name);
    const v = document.createElement('video');
    const r = v.remote;
    const seen = [];
    let resolved = false;
    const id = await r.watchAvailability((available) => {
      seen.push([available, resolved]);
    }).then((n) => { resolved = true; return n; });
    await new Promise((go) => setTimeout(go, 0));
    const other = await r.watchAvailability(() => {});
    const once = await name(r.cancelWatchAvailability(id));
    const twice = await name(r.cancelWatchAvailability(id));
    const all = await name(r.cancelWatchAvailability());
    const gone = await name(r.cancelWatchAvailability(other));
    const notCallable = await name(r.watchAvailability(5));
    let constructed;
    try { new RemotePlayback(); constructed = 'made'; }
    catch (e) { constructed = e.name; }
    const prompt = await name(r.prompt());
    v.disableRemotePlayback = true;
    const attribute = v.getAttribute('disableremoteplayback');
    return {
      same: v.remote === r,
      kind: Object.prototype.toString.call(r),
      state: r.state,
      id: typeof id,
      distinct: id !== other,
      seen,
      once, twice, all, gone, notCallable, constructed, prompt,
      attribute,
      disabled: [
        await name(r.watchAvailability(() => {})),
        await name(r.cancelWatchAvailability()),
        await name(r.prompt()),
      ],
    };
  `);
  assert.deepEqual(out, {
    same: true,
    kind: '[object RemotePlayback]',
    state: 'disconnected',
    id: 'number',
    distinct: true,
    // told a task after its promise resolved, and told no device
    seen: [[false, true]],
    once: 'resolved',
    twice: 'NotFoundError',
    all: 'resolved',
    gone: 'NotFoundError',
    notCallable: 'TypeError',
    constructed: 'TypeError',
    // with no user gesture behind it, as any popup is refused
    prompt: 'InvalidAccessError',
    attribute: '',
    disabled: ['InvalidStateError', 'InvalidStateError', 'InvalidStateError'],
  });
});
