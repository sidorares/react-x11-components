// <Html scripts>' Media Session (`navigator.mediaSession`, in
// `src/html/scripts/dom.ts`): what a page says it plays and the actions it
// would handle. Nothing shows it, so what a page sets is what it reads back.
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

test("navigator.mediaSession keeps the page's metadata, state and handlers, and refuses what its types do not take", async () => {
  const out = await inPage(`
    const throws = (f) => { try { f(); return 'ok'; } catch (e) { return e.name; } };
    const s = navigator.mediaSession;
    const before = s.playbackState;
    s.playbackState = 'playing';
    s.playbackState = 'invalid';
    const state = s.playbackState;
    const m = new MediaMetadata({
      title: 'T', artist: 'A', album: 'B',
      artwork: [{ src: 'art.png', sizes: '96x96', type: 'image/png', other: 1 }],
      chapterInfo: [{ title: 'One', startTime: 4, artwork: [{ src: '/c.png' }] }],
    });
    s.metadata = m;
    const art = m.artwork;
    m.artwork[0].src = 'changed';
    const chapters = m.chapterInfo;
    m.chapterInfo = [];
    const badUrl = throws(() => { m.artwork = [{ src: 'http://[x]' }]; });
    return {
      same: navigator.mediaSession === s,
      kind: Object.prototype.toString.call(s),
      before, state,
      metadata: s.metadata === m,
      fields: [m.title, m.artist, m.album],
      art: [art.length, art[0].src, art[0].sizes, art[0].type, 'other' in art[0]],
      frozen: [Object.isFrozen(art), Object.isFrozen(art[0]),
        Object.isFrozen(chapters), Object.isFrozen(chapters[0])],
      chapter: [chapters.length, chapters[0].title, chapters[0].startTime,
        chapters[0].artwork[0].src, m.chapterInfo === chapters],
      kept: m.artwork === art,
      badUrl,
      noSrc: throws(() => new MediaMetadata({ artwork: [{}] })),
      notDictionary: throws(() => new MediaMetadata(42)),
      nullMetadata: (s.metadata = null, s.metadata),
      notMetadata: throws(() => { s.metadata = {}; }),
      handler: [throws(() => s.setActionHandler('play', () => {})),
        throws(() => s.setActionHandler('seekto', null)),
        throws(() => s.setActionHandler('invalid', null)),
        throws(() => s.setActionHandler('play', 5))],
      position: [throws(() => s.setPositionState(null)),
        throws(() => s.setPositionState({ duration: 60, position: 10, playbackRate: -2 })),
        throws(() => s.setPositionState({ duration: Infinity })),
        throws(() => s.setPositionState({ duration: -1 })),
        throws(() => s.setPositionState({ duration: 10, position: 20 })),
        throws(() => s.setPositionState({ duration: 10, playbackRate: 0 })),
        throws(() => s.setPositionState({ position: 1 }))],
      active: [await s.setMicrophoneActive(true), await s.setCameraActive(false),
        await s.setScreenshareActive(true)],
      constructed: throws(() => new MediaSession()),
    };
  `);
  assert.deepEqual(out, {
    same: true,
    kind: '[object MediaSession]',
    before: 'none',
    state: 'playing',
    metadata: true,
    fields: ['T', 'A', 'B'],
    art: [1, 'https://example.test/art.png', '96x96', 'image/png', false],
    frozen: [true, true, true, true],
    chapter: [1, 'One', 4, 'https://example.test/c.png', true],
    kept: true,
    badUrl: 'TypeError',
    noSrc: 'TypeError',
    notDictionary: 'TypeError',
    nullMetadata: null,
    notMetadata: 'TypeError',
    handler: ['ok', 'ok', 'TypeError', 'TypeError'],
    position: [
      'ok',
      'ok',
      'ok',
      'TypeError',
      'TypeError',
      'TypeError',
      'TypeError',
    ],
    active: [null, null, null],
    constructed: 'TypeError',
  });
});
