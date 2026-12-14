// Run with: npm run examples:html-pip   (needs a display)
//
// Picture-in-Picture for real: a page whose script draws on a canvas and
// plays it through a <video>, and asks for Picture-in-Picture as the button
// is pressed. `usePictureInPictureWindow` answers with an always-on-top
// `<window>` beside the browser's, core's own `<video>` in it, so the video
// moves there and plays on, and the document shows where it went. Close the
// window, or press the button again, and it comes back.
import React from 'react';
import { createRoot } from 'react-x11';

import { Html, usePictureInPictureWindow } from '../src/html/index.js';

const PAGE = `<!doctype html>
<style>
  body { font: 15px system-ui, sans-serif; margin: 24px; }
  video { width: 480px; aspect-ratio: 16 / 9; background: #000; display: block; }
  button { margin-top: 12px; font: inherit; padding: 6px 14px; }
</style>
<h1>Picture-in-Picture</h1>
<canvas id=c width=640 height=360 hidden></canvas>
<video id=v muted></video>
<button id=b>Picture-in-Picture</button>
<p id=s>${'—'}</p>
<script>
  const ctx = c.getContext('2d');
  let t = 0;
  setInterval(() => {
    t += 1;
    ctx.fillStyle = 'hsl(' + (t * 2) % 360 + ' 60% 40%)';
    ctx.fillRect(0, 0, 640, 360);
    ctx.fillStyle = '#fff';
    ctx.font = '48px sans-serif';
    ctx.fillText('frame ' + t, 40, 200);
  }, 33);
  v.srcObject = c.captureStream();
  v.play();
  b.onclick = () =>
    document.pictureInPictureElement
      ? document.exitPictureInPicture()
      : v.requestPictureInPicture().catch((e) => (s.textContent = e.name));
  v.onenterpictureinpicture = (e) =>
    (s.textContent = 'in a window of ' + e.pictureInPictureWindow.width +
      ' × ' + e.pictureInPictureWindow.height);
  v.onleavepictureinpicture = () => (s.textContent = 'back in the page');
</script>`;

function App(): React.ReactElement {
  const pip = usePictureInPictureWindow({ width: 360 });
  return (
    <>
      <window title="react-x11 — Picture-in-Picture" width={560} height={480}>
        <Html
          source={PAGE}
          partial={false}
          baseUrl="https://example.test/"
          scripts={{ pictureInPicture: pip.pictureInPicture }}
          style={{ flexGrow: 1 }}
        />
      </window>
      {pip.window}
    </>
  );
}

const root = await createRoot();
root.render(<App />);
