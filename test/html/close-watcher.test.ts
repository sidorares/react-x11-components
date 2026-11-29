// `<Html scripts>`'s close requests and close watchers (HTML 6.10): a page's
// `CloseWatcher`, its open dialogs and its showing popovers on one stack,
// which Escape closes the last group of, grouped by the user's activation.
// The scriptless half is `top-layer.test.ts`'s.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { act, cleanup, fireEvent, renderX11, screen } from 'react-x11/test';
import { XK_ESCAPE } from 'react-x11/keysyms';
import type { DrawnNode } from 'react-x11';

import {
  Html,
  preloadHtmlScripts,
  useHtmlHandle,
} from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { FONTS, h } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

const PAGE = 'https://example.test/page.html';

/** A page whose scripts run, what they log, and the user's hand on it: a
 *  press, which is an activation, and Escape, which is a close request. */
async function page(markup: string) {
  const logs: string[] = [];
  function Doc() {
    const own = useHtmlHandle();
    return h(Html, {
      source: `<!doctype html><html><body>${markup}</body></html>`,
      partial: false,
      baseUrl: PAGE,
      ref: own.ref,
      'data-testname': 'doc',
      scripts: {
        log: (level: string, text: string) =>
          void logs.push(`${level}: ${text}`),
      },
    });
  }
  await renderX11(
    h(Doc),
    FONTS ? { width: 300, height: 200, fonts: FONTS } : { backend: 'mock' },
  );
  const node = screen.getByTestName('doc') as DrawnNode;
  const settle = async () => {
    for (let i = 0; i < 6; i += 1) {
      await act(() => new Promise((r) => setTimeout(r, 5)));
    }
  };
  await settle();
  /** What the page logged since the last read, a line a call. */
  let read = 0;
  const said = () => {
    const out = logs
      .slice(read)
      .filter((l) => l.startsWith('log: '))
      .map((l) => l.slice('log: '.length));
    read = logs.length;
    return out;
  };
  return {
    logs,
    settle,
    said,
    async until(line: string) {
      const end = Date.now() + 5000;
      const has = () => logs.includes(`log: ${line}`);
      while (!has() && Date.now() < end) await settle();
      assert.ok(has(), `no "${line}" in:\n${logs.join('\n')}`);
    },
    async press() {
      await act(async () => {
        fireEvent.mouseDown(node, {});
        fireEvent.mouseUp(node, {});
      });
      await settle();
    },
    async escape() {
      await act(async () => void node.focus());
      await act(() => fireEvent.key(XK_ESCAPE));
      await settle();
    },
  };
}

/** Logs a watcher's events as they come, as WPT's
 *  `createRecordingCloseWatcher` records them. */
const RECORD = `
  function record(name, w) {
    w.addEventListener('cancel', (e) =>
      console.log(name + ' cancel[' + e.cancelable + ']'));
    w.addEventListener('close', () => console.log(name + ' close'));
    return w;
  }
`;

test("CloseWatcher's methods: requestClose asks, close closes, destroy takes it off the stack, and a signal destroys it", async () => {
  const shown = await page(`<script>${RECORD}
    const a = record('a', new CloseWatcher());
    a.requestClose();
    a.requestClose();
    const b = record('b', new CloseWatcher());
    b.oncancel = (e) => e.preventDefault();
    b.requestClose();
    b.close();
    b.requestClose();
    const c = record('c', new CloseWatcher());
    c.destroy();
    c.requestClose();
    c.close();
    const controller = new AbortController();
    const d = record('d', new CloseWatcher({ signal: controller.signal }));
    controller.abort();
    d.requestClose();
    const e = record('e', new CloseWatcher({ signal: AbortSignal.abort() }));
    e.requestClose();
    // asked again as its own cancel runs, a request is let be
    const f = record('f', new CloseWatcher());
    f.oncancel = () => f.requestClose();
    f.requestClose();
    try { CloseWatcher.prototype.close.call({}); } catch (err) { console.log(err.name); }
    try { new CloseWatcher(5); } catch (err) { console.log(err.name); }
    console.log(Object.prototype.toString.call(f),
      Object.getPrototypeOf(CloseWatcher) === EventTarget,
      Object.keys(CloseWatcher.prototype).sort().join(','), CloseWatcher.length);
  </script>`);
  await shown.until('TypeError');
  await shown.settle();
  assert.deepEqual(shown.said(), [
    'a cancel[true]',
    'a close',
    'b cancel[true]',
    'b close',
    'f cancel[true]',
    'f close',
    'TypeError',
    'TypeError',
    '[object CloseWatcher] true close,destroy,oncancel,onclose,requestClose 0',
  ]);
});

test('Escape closes the last group: what a page opened with no activation between closes as one, its cancel not cancelable', async () => {
  // WPT's close-watcher/user-activation/nnn-CloseWatcher-dialog-popover
  const shown =
    await page(`<dialog id="d">dialog<div id="p" popover>popover</div></dialog>
    <script>${RECORD}
    record('watcher', new CloseWatcher());
    const d = record('dialog', document.getElementById('d'));
    d.showModal();
    const p = document.getElementById('p');
    p.showPopover();
    addEventListener('keyup', () =>
      console.log('open:', d.open, p.matches(':popover-open')));
    console.log('ready');
  </script>`);
  await shown.until('ready');
  shown.said();
  await shown.escape();
  await shown.until('dialog close');
  // the dialog's `close` is told in a task of its own, after the rest
  assert.deepEqual(shown.said(), [
    'dialog cancel[false]',
    'watcher cancel[false]',
    'watcher close',
    'open: false false',
    'dialog close',
  ]);
});

test('a press lets the next watcher be a group of its own, and a press after it lets it cancel one close request', async () => {
  // WPT's close-watcher/user-activation/ny-activate-preventDefault: made
  // on a press, the watcher has a group of its own, and the press after it
  // is what lets that group cancel
  const shown = await page(`<script>${RECORD}
    record('one', new CloseWatcher());
    let two = null;
    addEventListener('mousedown', () => {
      if (two) return;
      two = record('two', new CloseWatcher());
      two.addEventListener('cancel', (e) => e.preventDefault());
      console.log('made');
    });
  </script>`);
  await shown.press();
  await shown.until('made');
  await shown.press();
  shown.said();
  await shown.escape();
  assert.deepEqual(shown.said(), ['two cancel[true]'], 'cancelled');
  // the cancel spent the activation: the next request closes it
  await shown.escape();
  assert.deepEqual(shown.said(), ['two cancel[false]', 'two close']);
  await shown.escape();
  assert.deepEqual(shown.said(), ['one cancel[false]', 'one close']);
  await shown.escape();
  assert.deepEqual(shown.said(), [], 'nothing left');
});

test('a keydown cancelled is no close request, and an Escape a script dispatches is none either', async () => {
  // WPT's close-watcher/esc-key/keydown and synthetic-keyboard-event
  const shown = await page(`<script>${RECORD}
    record('watcher', new CloseWatcher());
    let hold = true;
    addEventListener('keydown', (e) => { if (hold) e.preventDefault(); });
    // what keypress and keyup do with it is past the request
    addEventListener('keypress', (e) => e.preventDefault());
    addEventListener('keyup', (e) => e.preventDefault());
    window.letGo = () => { hold = false; };
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27 }));
    document.body.dispatchEvent(new KeyboardEvent('keyup', { key: 'Escape', keyCode: 27 }));
    console.log('ready');
    addEventListener('keyup', () => { if (hold) { hold = false; console.log('held'); } });
  </script>`);
  await shown.until('ready');
  await shown.escape();
  assert.deepEqual(shown.said(), ['ready', 'held']);
  await shown.escape();
  assert.deepEqual(shown.said(), ['watcher cancel[false]', 'watcher close']);
});

test('a dialog asked to close by requestClose() closes whatever its closedby says, where Escape does not reach it', async () => {
  const shown = await page(`<dialog id="d" closedby="none">dialog</dialog>
    <script>${RECORD}
    const d = record('dialog', document.getElementById('d'));
    d.show();
    d.addEventListener('close', () => console.log('returned', d.returnValue));
    // after Escape, which a dialog closedby=none takes nothing from, a
    // script's request: cancelable with no activation behind it
    addEventListener('keyup', () => {
      console.log('open:', d.open);
      d.requestClose('kept');
    });
    console.log('ready');
  </script>`);
  await shown.until('ready');
  shown.said();
  await shown.escape();
  await shown.until('returned kept');
  assert.deepEqual(shown.said(), [
    'open: true',
    'dialog cancel[true]',
    'dialog close',
    'returned kept',
  ]);
});

test("a frame's window has a CloseWatcher of its own, refused once the frame is gone", async () => {
  // WPT's close-watcher/frame-removal
  const shown = await page(`<iframe id="f" srcdoc="<p>frame</p>"></iframe>
    <script>
    const f = document.getElementById('f');
    f.onload = () => {
      const Own = f.contentWindow.CloseWatcher;
      const w = new Own();
      w.oncancel = () => console.log('cancel');
      w.onclose = () => console.log('close');
      console.log('own:', Own !== CloseWatcher, w instanceof Own);
      f.remove();
      w.requestClose();
      w.close();
      w.destroy();
      try { new Own(); } catch (e) { console.log(e.name, e instanceof DOMException); }
    };
  </script>`);
  await shown.until('InvalidStateError true');
  assert.deepEqual(shown.said(), ['own: true true', 'InvalidStateError true']);
});
