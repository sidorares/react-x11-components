// `<Html scripts>` and Picture-in-Picture: a video's window of its own, which
// the `pictureInPicture` seam opens, and what a page is told with none.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { Html, preloadHtmlScripts } from '../../src/html/index.js';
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
