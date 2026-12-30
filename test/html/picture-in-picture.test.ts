// `<Html scripts>` and Picture-in-Picture: a video's window of its own, which
// the `pictureInPicture` seam opens, and what a page is told with none.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import React from 'react';
import { act, cleanup, fireEvent, renderX11, screen } from 'react-x11/test';

import {
  Html,
  preloadHtmlScripts,
  useHtmlHandle,
} from '../../src/html/index.js';
import type { HtmlPictureInPicture } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { FONTS, h } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

/** A page whose scripts run, and what they log. */
async function page(markup: string, pictureInPicture?: HtmlPictureInPicture) {
  const logs: string[] = [];
  await renderX11(
    h(Html, {
      source: `<!doctype html><html><body>${markup}</body></html>`,
      partial: false,
      baseUrl: 'https://example.test/page.html',
      scripts: {
        ...(pictureInPicture && { pictureInPicture }),
        log: (level: string, text: string) =>
          void logs.push(`${level}: ${text}`),
      },
    }),
    FONTS ? { width: 300, height: 200, fonts: FONTS } : { backend: 'mock' },
  );
  return {
    async until(prefix: string) {
      const end = Date.now() + 5000;
      const found = () => logs.find((l) => l.startsWith(`log: ${prefix} `));
      while (!found() && Date.now() < end) {
        await act(() => new Promise((r) => setTimeout(r, 5)));
      }
      const line = found();
      assert.ok(line, `no "${prefix}" in:\n${logs.join('\n')}`);
      return line.slice(`log: ${prefix} `.length).trim();
    },
  };
}

const SCRIPT = `<video id="v"></video><script>
  console.log('enabled', document.pictureInPictureEnabled,
    document.pictureInPictureElement, typeof PictureInPictureWindow);
  v.requestPictureInPicture().catch((e) => console.log('request', e.name));
  document.exitPictureInPicture().catch((e) => console.log('exit', e.name));
  console.log('disable', v.disablePictureInPicture);
  v.setAttribute('disablepictureinpicture', 'x');
  console.log('reflected', v.disablePictureInPicture);
  v.disablePictureInPicture = false;
  console.log('removed', v.getAttribute('disablepictureinpicture'));
</script>`;

test('with no window to show a video in, Picture-in-Picture is refused', async () => {
  const shown = await page(SCRIPT);
  assert.equal(await shown.until('enabled'), 'false null function');
  assert.equal(await shown.until('request'), 'NotSupportedError');
  assert.equal(await shown.until('exit'), 'InvalidStateError');
  assert.equal(await shown.until('disable'), 'false');
  assert.equal(await shown.until('reflected'), 'true');
  assert.equal(await shown.until('removed'), 'null');
});

test('with one, a video with no metadata yet is refused before the window is asked for', async () => {
  let opened = 0;
  const shown = await page(SCRIPT, {
    open: async () => {
      opened += 1;
      return { width: 400, height: 225 };
    },
    close: () => {},
  });
  assert.equal(await shown.until('enabled'), 'true null function');
  assert.equal(await shown.until('request'), 'InvalidStateError');
  assert.equal(opened, 0);
});

test('a host’s window shows the video itself, and the document gets it back as it leaves', async () => {
  const { usePictureInPictureWindow } = await import('../../src/html/index.js');
  const logs: string[] = [];
  let handle: ReturnType<typeof useHtmlHandle> | null = null;
  function Root() {
    const pip = usePictureInPictureWindow({ width: 200 });
    handle = useHtmlHandle();
    return React.createElement(
      React.Fragment,
      null,
      h(Html, {
        source: `<!doctype html><canvas id=c width=160 height=90></canvas>
          <video id=v muted></video><script>
          const ctx = c.getContext('2d');
          ctx.fillStyle = 'red';
          ctx.fillRect(0, 0, 160, 90);
          v.srcObject = c.captureStream();
          v.onloadedmetadata = () => console.log('ready', v.videoWidth);
          v.play();
          setInterval(() => ctx.fillRect(0, 0, 160, 90), 20);
          v.onenterpictureinpicture = () => console.log('entered');
          document.addEventListener('mouseup', () =>
            v.requestPictureInPicture().then(
              (w) => console.log('in', w.width, w.height),
              (e) => console.log('in', e.name)));
          // what leaves the window, which the test runs once it has looked:
          // a timer of the page's ran out before a slow runner looked
          window.leave = () => document.exitPictureInPicture()
            .then(() => console.log('out'));
          v.onleavepictureinpicture = () => console.log('left');
        </script>`,
        partial: false,
        baseUrl: 'https://example.test/page.html',
        'data-testname': 'doc',
        ref: handle!.ref,
        scripts: {
          pictureInPicture: pip.pictureInPicture,
          log: (_level: string, text: string) => void logs.push(text),
        },
      }),
      pip.window,
    );
  }
  const result = await renderX11(
    React.createElement(Root),
    FONTS ? { width: 300, height: 200, fonts: FONTS } : { backend: 'mock' },
  );
  const until = async (prefix: string): Promise<string> => {
    const end = Date.now() + 5000;
    const found = () =>
      logs.find((l) => l.startsWith(`${prefix} `) || l === prefix);
    while (!found() && Date.now() < end) {
      await act(() => new Promise((r) => setTimeout(r, 5)));
    }
    const line = found();
    assert.ok(line, `no "${prefix}" in:\n${logs.join('\n')}`);
    return line.slice(prefix.length).trim();
  };
  type Walked = {
    kind?: string;
    props?: Record<string, unknown>;
    children?: Walked[];
  };
  const players = (): { inWindow: boolean }[] => {
    const out: { inWindow: boolean }[] = [];
    const walk = (node: Walked, inWindow: boolean): void => {
      const here =
        inWindow ||
        (node.kind === 'window' && node.props?.title === 'Picture in picture');
      if (node.kind === 'video') out.push({ inWindow: here });
      for (const child of node.children ?? []) walk(child, here);
    };
    walk(result.windowNode as unknown as Walked, false);
    return out;
  };
  /** The players once they are where `inWindow` says, or as they are when
   *  two seconds have gone: a render moves the player, and a slow runner
   *  spent more than one frame on it. Nothing moves it back meanwhile: the
   *  page leaves the window only when the test runs its `leave()`. */
  const playersSettled = async (inWindow: boolean) => {
    const until = Date.now() + 2000;
    for (;;) {
      const now = players();
      if (now.every((p) => p.inWindow === inWindow) || Date.now() > until) {
        return now;
      }
      await act(() => new Promise((r) => setTimeout(r, 25)));
    }
  };
  assert.equal(await until('ready'), '160');
  await act(() => new Promise((r) => setTimeout(r, 50)));
  assert.deepEqual(
    players(),
    [{ inWindow: false }],
    'the player is the document’s',
  );
  const doc = screen.getByTestName('doc');
  await act(async () => {
    fireEvent.mouseDown(doc, {});
    fireEvent.mouseUp(doc, {});
  });
  assert.equal(await until('in'), '200 113');
  await until('entered');
  assert.deepEqual(
    await playersSettled(true),
    [{ inWindow: true }],
    'the player moved to the window',
  );
  await act(async () => void handle!.evaluate('leave()'));
  await until('out');
  await until('left');
  assert.deepEqual(
    await playersSettled(false),
    [{ inWindow: false }],
    'the player is back',
  );
});

test('the window shows all of a video a fixed header could cut in the document', async () => {
  const { usePictureInPictureWindow } = await import('../../src/html/index.js');
  const logs: string[] = [];
  function Root() {
    const pip = usePictureInPictureWindow({ width: 200 });
    return React.createElement(
      React.Fragment,
      null,
      h(Html, {
        // the header is fixed over the pane's top, so the document's player
        // is in boxes that cut it as the pane scrolls
        source: `<!doctype html><style>body{margin:0}</style>
          <div style="position:fixed;top:0;left:0;right:0;height:30px;
            background:#00f"></div>
          <canvas id=c width=160 height=90 style="display:none"></canvas>
          <div style="height:120px"></div>
          <video id=v muted style="display:block;width:160px"></video><script>
          const ctx = c.getContext('2d');
          ctx.fillRect(0, 0, 160, 90);
          v.srcObject = c.captureStream();
          v.onloadedmetadata = () => console.log('ready');
          v.play();
          setInterval(() => ctx.fillRect(0, 0, 160, 90), 20);
          v.onenterpictureinpicture = () => console.log('entered');
          document.addEventListener('mouseup', () =>
            v.requestPictureInPicture());
        </script>`,
        partial: false,
        baseUrl: 'https://example.test/page.html',
        'data-testname': 'doc',
        scripts: {
          pictureInPicture: pip.pictureInPicture,
          log: (_level: string, text: string) => void logs.push(text),
        },
      }),
      pip.window,
    );
  }
  const result = await renderX11(
    React.createElement(Root),
    FONTS ? { width: 300, height: 300, fonts: FONTS } : { backend: 'mock' },
  );
  const until = async (found: () => boolean, what: string): Promise<void> => {
    const end = Date.now() + 5000;
    while (!found() && Date.now() < end) {
      await act(() => new Promise((r) => setTimeout(r, 5)));
    }
    assert.ok(found(), `no ${what} in:\n${logs.join('\n')}`);
  };
  await until(() => logs.includes('ready'), 'metadata');
  const doc = screen.getByTestName('doc');
  await act(async () => {
    fireEvent.mouseDown(doc, {});
    fireEvent.mouseUp(doc, {});
  });
  await until(() => logs.includes('entered'), 'window');

  type Walked = {
    kind?: string;
    props?: Record<string, unknown>;
    style?: { overflow?: string };
    abs: { x: number; y: number; width: number; height: number };
    parent?: Walked;
    children?: Walked[];
  };
  const inWindow = (node: Walked, inside = false): Walked | null => {
    const here =
      inside ||
      (node.kind === 'window' && node.props?.title === 'Picture in picture');
    if (node.kind === 'video' && here) return node;
    for (const child of node.children ?? []) {
      const found = inWindow(child, here);
      if (found) return found;
    }
    return null;
  };
  /** What every box around the window's player that clips leaves of it. */
  const shown = (): string => {
    const video = inWindow(result.windowNode as unknown as Walked);
    if (!video) return 'no player';
    let { x: left, y: top } = video.abs;
    let right = left + video.abs.width;
    let bottom = top + video.abs.height;
    for (let at = video.parent; at; at = at.parent) {
      if (at.style?.overflow !== 'hidden') continue;
      left = Math.max(left, at.abs.x);
      top = Math.max(top, at.abs.y);
      right = Math.min(right, at.abs.x + at.abs.width);
      bottom = Math.min(bottom, at.abs.y + at.abs.height);
    }
    return `${left} ${top} ${right - left} ${bottom - top}`;
  };
  await until(() => shown() !== 'no player', 'player in the window');
  await act(() => new Promise((r) => setTimeout(r, 50)));
  assert.equal(shown(), '0 0 200 113');
});

test('a document Picture-in-Picture window is asked for only after its checks, and with no windows is refused', async () => {
  const shown = await page(`<iframe srcdoc="x"></iframe><script>
    const pip = documentPictureInPicture;
    console.log('same', pip === documentPictureInPicture, pip.window,
      typeof DocumentPictureInPictureEvent);
    pip.requestWindow().catch((e) => console.log('no gesture', e.name));
    onload = () => frames[0].documentPictureInPicture.requestWindow()
      .catch((e) => console.log('frame', e.name));
  </script>`);
  assert.equal(await shown.until('same'), 'true null function');
  assert.equal(await shown.until('no gesture'), 'NotAllowedError');
  assert.equal(await shown.until('frame'), 'NotAllowedError');
});
