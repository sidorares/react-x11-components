// A finger that goes from one of a page's documents to another
// (`DomHost._fingerMoves`; Pointer Events 3, 10.1): captured, it stays the
// element's it pressed, and let go of, its events go to what is under it, in
// whichever document that is and whichever realm runs it. WPT's
// pointerevent_boundary_events_cross_origin and
// pointerevent_pointercapture_in_frame hold the rest.
import { afterEach, test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { Html } from '../../src/html/index.js';
import { preloadHtmlScripts } from '../../src/html/scripts/hook.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { FONTS, h } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED && FONTS ? nodeTest : nodeTest.skip;

const STYLE =
  '<style>*{margin:0;border:0;padding:0;touch-action:none}' +
  'div,iframe{display:block;width:100px;height:50px}</style>';
/** What an element hears of the pointer, and lets its capture go as it is
 *  pressed. */
const HEARS =
  'function hears(el, free) {' +
  '  ["over", "enter", "down", "up", "out", "leave"].forEach(function (t) {' +
  '    el.addEventListener("pointer" + t, function (e) {' +
  '      if (e.eventPhase !== 2) return;' +
  '      var r = e.relatedTarget; top.log(t + "@" + el.id + (/down|up/.test(t) ? "" : ":" + (r ? r.id : r))); }); });' +
  '  if (free) el.addEventListener("pointerdown", function (e) { el.releasePointerCapture(e.pointerId); }); }';

/** A page with `#a` over a frame `#f`, which holds `#b`, and a finger. */
async function scene(frame: string, script: string) {
  const logs: string[] = [];
  const result = await renderX11(
    h(Html, {
      source:
        `<!doctype html>${STYLE}<body><div id="a"></div>` +
        `<iframe id="f" srcdoc="${frame.replace(/"/g, '&quot;')}"></iframe>` +
        `<script>function log(t) { console.log(t); } ${HEARS} onload = function () { ${script} };</script>`,
      partial: false,
      baseUrl: 'https://example.test/',
      scripts: { log: (_: string, text: string) => void logs.push(text) },
    }),
    { width: 200, height: 200, fonts: FONTS! },
  );
  const step = () => act(() => new Promise((r) => setTimeout(r, 20)));
  for (let i = 0; i < 10; i++) await step();
  // what react-x11's Wayland seat says of a touch point's pointer events
  const wnd = result.window as unknown as {
    emit(type: string, ev: unknown, ...rest: unknown[]): boolean;
  };
  const emit = wnd.emit;
  wnd.emit = function (type, ev, ...rest) {
    if (/^mouse(?:down|up|move)$/.test(type) && ev && typeof ev === 'object') {
      Object.assign(ev, { pointerType: 'touch', touchId: 1 });
    }
    return emit.call(this, type, ev, ...rest);
  };
  const finger = async (type: string, x: number, y: number) => {
    result.server!.injectPointerMove(x, y);
    await step();
    if (type === 'mousemove') return;
    result.server!.injectButton(1, type === 'mousedown');
    await step();
  };
  return {
    down: (x: number, y: number) => finger('mousedown', x, y),
    move: (x: number, y: number) => finger('mousemove', x, y),
    up: (x: number, y: number) => finger('mouseup', x, y),
    /** What was heard since the last asked. */
    heard: () => logs.splice(0),
  };
}

const PLAIN = `<!doctype html>${STYLE}<div id="b"></div>`;
const OWN = (free: boolean) =>
  `${PLAIN}<script>${HEARS} hears(b, ${free});</script>`;

for (const [name, frame, script] of [
  [
    'the page’s realm runs',
    PLAIN,
    'hears(f.contentDocument.getElementById("b"), true);',
  ],
  ['another realm runs', OWN(true), ''],
] as const) {
  test(`a finger let go of goes into a document ${name}, and out of it`, async () => {
    const s = await scene(frame, `hears(a, true); ${script}`);
    await s.down(20, 20);
    assert.deepEqual(s.heard(), ['over@a:null', 'enter@a:null', 'down@a']);
    await s.move(20, 70);
    assert.deepEqual(s.heard().sort(), [
      'enter@b:null',
      'leave@a:f',
      'out@a:f',
      'over@b:null',
    ]);
    await s.up(20, 70);
    assert.deepEqual(s.heard(), ['up@b', 'out@b:null', 'leave@b:null']);
    await s.down(20, 70);
    assert.deepEqual(s.heard(), ['over@b:null', 'enter@b:null', 'down@b']);
    await s.move(20, 20);
    assert.deepEqual(s.heard(), [
      'out@b:null',
      'leave@b:null',
      'over@a:f',
      'enter@a:f',
    ]);
    await s.up(20, 20);
    assert.deepEqual(s.heard(), ['up@a', 'out@a:null', 'leave@a:null']);
  });
}

test('a finger still captured stays the element’s it pressed, over another document', async () => {
  const s = await scene(OWN(false), 'hears(a, false);');
  await s.down(20, 20);
  s.heard();
  await s.move(20, 70);
  assert.deepEqual(s.heard(), []);
  await s.up(20, 70);
  assert.deepEqual(s.heard(), ['up@a', 'out@a:null', 'leave@a:null']);
});
