// <Html scripts>' resource selection algorithm (HTML 4.8.11.5;
// `src/html/scripts/dom.ts`, "loading"): a media element's `src`, or its
// `<source>`s one after another, each that fails told so with `error`, the
// source pointer kept where HTML has it as a page puts nodes in and takes
// them out, `networkState` at each step, a fetch `preload="none"` holds
// back, and the document's `load` waiting for all of it. WPT's
// `html/semantics/embedded-content/media-elements/loading-the-media-resource/`
// holds the rest.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { Html, preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import type { FetchRequest } from '../../src/html/scripts/host.js';
import { FONTS, PAGE, h, mp4 } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

/** A page whose media loads over a network: `clip.mp4` plays, and
 *  `broken.mp4` fails a moment later, as WPT's `delayed-broken-video.py`
 *  does. What the page logs with `out` is the answer. */
async function page(
  body: string,
  fetched: string[] = [],
  headers: [string, string][] = [],
): Promise<unknown> {
  const clips: Record<string, Uint8Array> = {
    'clip.mp4': mp4(4),
    'av.mp4': mp4(0.3, ['vide', 'soun']),
    'a.mp4': mp4(0.3, ['soun']),
    'silent.mp4': mp4(4, ['vide']),
  };
  const logs: string[] = [];
  const result = await renderX11(
    h(Html, {
      source: `<!doctype html><html><body>${body}</body></html>`,
      partial: false,
      baseUrl: PAGE,
      scripts: {
        headers,
        log: (level: string, text: string) =>
          void logs.push(`${level}: ${text}`),
        fetch: async (request: FetchRequest) => {
          fetched.push(request.url);
          // `?to=` is a redirect there, told of as a network tells one
          const to = new URL(request.url).searchParams.get('to');
          if (to) request.nextHop?.(to);
          const url = to ?? request.url;
          const clip =
            clips[url.slice(url.lastIndexOf('/') + 1).replace(/#.*$/, '')];
          const ok = !!clip;
          if (!ok) await new Promise((r) => setTimeout(r, 60));
          return {
            url,
            status: ok ? 200 : 404,
            statusText: ok ? 'OK' : 'Not Found',
            redirected: !!to,
            headers: [
              ['content-type', 'video/mp4'],
              ['content-length', String(ok ? clip.length : 0)],
            ] as [string, string][],
            body: '',
            bytes: ok ? clip : new Uint8Array(0),
          };
        },
      },
    }),
    FONTS ? { width: 200, height: 120, fonts: FONTS } : { backend: 'mock' },
  );
  const end = Date.now() + 5000;
  const found = () => logs.find((l) => l.startsWith('log: out'));
  while (!found() && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  result.unmount();
  const line = found();
  assert.ok(line, logs.join('\n'));
  return JSON.parse(line.slice('log: out'.length));
}

const OUT = 'function out(v) { console.log("out " + JSON.stringify(v)); }';

test('the sources are tried in turn from the pointer, and a source put in before it is not', async () => {
  // HTML's own example: a candidate that fails, one that fails later, and
  // the sources a script puts in while the second is fetched
  const counts = await page(
    `<script>${OUT} var n = {};
       function err(k) { n[k] = (n[k] || 0) + 1; }</script>` +
      '<video><source onerror="err(\'a\')">' +
      '<source onerror="err(\'b\')" src="broken.mp4">' +
      '<source onerror="err(\'c\')"></video>' +
      `<script>var v = document.querySelector('video');
       function made(k) { var s = document.createElement('source');
         s.onerror = function () { err(k); }; return s; }
       v.insertBefore(made('x1'), v.querySelector('[onerror="err(\\'a\\')"]'));
       v.insertBefore(made('x2'), v.querySelector('[onerror="err(\\'b\\')"]'));
       v.insertBefore(made('x3'), v.querySelector('[onerror="err(\\'c\\')"]'));
       v.appendChild(made('x4'));
       onload = function () { out([n, v.networkState]); };</script>`,
  );
  assert.deepEqual(counts, [{ a: 1, b: 1, c: 1, x3: 1, x4: 1 }, 3]);
});

test('networkState follows selection: NO_SOURCE at once, EMPTY with nothing to load, and a waiting element woken by a source', async () => {
  const states = await page(
    `<script>${OUT} var r = [];
       var v = document.createElement('video');
       r.push(v.networkState);
       v.appendChild(document.createElement('source'));
       r.push(v.networkState);
       v.removeChild(v.firstChild);
       queueMicrotask(function () {
         r.push(v.networkState);
         var w = document.createElement('video'), errors = 0;
         var s = document.createElement('source');
         s.onerror = function () {
           errors++;
           r.push('error', w.networkState);
           if (errors === 1) {
             var t = document.createElement('source');
             t.src = 'clip.mp4';
             w.appendChild(t);
           }
         };
         w.onloadedmetadata = function () {
           r.push('meta', w.networkState, w.currentSrc.slice(-8));
           out(r);
         };
         w.appendChild(s);
       });</script>`,
  );
  assert.deepEqual(states, [0, 3, 0, 'error', 3, 'meta', 2, 'clip.mp4']);
});

test('a candidate taken out while it is fetched fails without an error, and the next is tried', async () => {
  const told = await page(
    `<script>${OUT} var r = [];
       var v = document.createElement('video');
       var s = document.createElement('source'); s.src = 'broken.mp4';
       var s2 = document.createElement('source'); s2.src = 'broken.mp4?2';
       s.onerror = function () { r.push('s'); };
       s2.onerror = function () { r.push('s2', v.networkState); out(r); };
       v.appendChild(s); v.appendChild(s2);
       setTimeout(function () {
         r.push(v.currentSrc.slice(-10), v.networkState);
         v.removeChild(s);
       }, 10);</script>`,
  );
  assert.deepEqual(told, ['broken.mp4', 2, 's2', 3]);
});

test('preload="none" suspends before fetching anything, and play() goes on', async () => {
  const fetched: string[] = [];
  const told = await page(
    `<script>${OUT} var r = [];
       var v = document.createElement('video');
       v.preload = 'none';
       v.onsuspend = function () {
         r.push('suspend', v.networkState, v.readyState);
         v.play();
         r.push(v.networkState);
       };
       v.onloadedmetadata = function () { r.push('meta'); out(r); };
       v.src = 'clip.mp4';</script>`,
    fetched,
  );
  assert.deepEqual(told, ['suspend', 1, 0, 2, 'meta']);
  assert.equal(fetched.filter((u) => u.endsWith('clip.mp4')).length, 1);
});

test("a capture of another origin's video is muted, and of the page's own is not", async () => {
  const told = await page(
    `<script>${OUT} var r = [];
       function add(src, then) {
         var v = document.createElement('video'), stream = v.captureStream();
         stream.onaddtrack = function (e) {
           if (e.track.kind !== 'video') return;
           r.push(e.track.muted); then();
         };
         v.src = src;
       }
       add('av.mp4', function () {
         add('https://elsewhere.test/av.mp4', function () { out(r); });
       });</script>`,
  );
  assert.deepEqual(told, [false, true]);
});

test("captureStream() holds a track of each kind its source's container names, ended and removed with the playback and made anew as it plays again", async () => {
  // Media Capture from DOM Elements, 2: a track ends before it is removed,
  // in a task of its own; a stream asked for later holds the tracks at once
  const out = await page(
    `<script>${OUT}
       var v = document.createElement('video');
       var r = [];
       var stream = v.captureStream();
       stream.onaddtrack = function (e) { r.push('add ' + e.track.kind); };
       stream.onremovetrack = function (e) {
         r.push('remove ' + e.track.kind + ' ' + e.track.readyState);
       };
       v.onended = function () {
         r.push('ended');
         setTimeout(function () {
           r.push(stream.getTracks().length, stream.active);
           v.play();
           setTimeout(function () {
             r.push(stream.getTracks().length);
             var a = document.createElement('audio');
             a.src = 'a.mp4';
             a.onloadedmetadata = function () {
               r.push(a.captureStream().getTracks().map(function (t) {
                 return t.kind;
               }));
               out(r);
             };
           }, 50);
         }, 50);
       };
       v.onloadedmetadata = function () {
         r.push(stream.getVideoTracks().length, stream.getAudioTracks().length);
         v.play();
       };
       v.src = 'av.mp4';</script>`,
  );
  assert.deepEqual(out, [
    'add video',
    'add audio',
    1,
    1,
    'ended',
    'remove video ended',
    'remove audio ended',
    0,
    false,
    'add video',
    'add audio',
    2,
    ['audio'],
  ]);
});

test("the document's load waits for a media element still choosing its source", async () => {
  const told = await page(
    `<script>${OUT} var failed = false;</script>` +
      '<video><source src="broken.mp4" onerror="failed = true"></video>' +
      `<script>onload = function () {
         var v = document.querySelector('video');
         out([failed, v.networkState]);
       };</script>`,
  );
  assert.deepEqual(told, [true, 3]);
});

test('a video that came by another origin on its way taints what it is drawn on, whichever way it went', async () => {
  // WPT's createImageBitmap-origin ("redirected to cross-origin
  // HTMLVideoElement"): it went by the address in `src` alone, so a redirect
  // from the page's origin, or a `<source>`, was the page's to read
  const other = 'https://other.example/clip.mp4';
  const own = new URL('clip.mp4', PAGE).href;
  const read = await page(
    `<script>${OUT}
       function read(set) { return new Promise(function (go) {
         var v = document.createElement('video'); v.preload = 'auto';
         v.oncanplaythrough = function () { createImageBitmap(v).then(function (b) {
           var x = document.createElement('canvas').getContext('2d'); x.drawImage(b, 0, 0);
           try { x.getImageData(0, 0, 1, 1); go('read'); } catch (e) { go(e.name); } }); };
         set(v); }); }
       function src(url) { return function (v) { v.src = url; }; }
       Promise.all([read(src('clip.mp4')), read(src('${other}')), read(src('a?to=${other}')),
         read(src('${other}?to=${own}')),
         read(function (v) { var s = document.createElement('source'); s.src = '${other}'; v.append(s); })]).then(out);
     </script>`,
  );
  assert.deepEqual(read, [
    'read',
    'SecurityError',
    'SecurityError',
    'SecurityError',
    'SecurityError',
  ]);
});

test('what a media element fetches is a resource timing entry of its own name, once the fetch is over, a failed one too', async () => {
  const entries = await page(
    `<script>${OUT}
       new PerformanceObserver(function () {}).observe({ type: 'resource' });
       var v = document.createElement('video'); v.src = 'clip.mp4'; document.body.append(v);
       var a = document.createElement('audio'); a.src = 'broken.mp4'; document.body.append(a);
       var n = 0;
       function done() { if (++n < 2) return; setTimeout(function () {
         out(performance.getEntriesByType('resource').map(function (e) {
           return [e.name.split('/').pop(), e.initiatorType, e.responseStatus, e.encodedBodySize > 0];
         }).sort());
       }, 20); }
       v.onloadedmetadata = done; a.onerror = done;</script>`,
  );
  assert.deepEqual(entries, [
    ['broken.mp4', 'audio', 404, false],
    ['clip.mp4', 'video', 200, true],
  ]);
});

test("a cue's enter is told before its exit where both fall at one time, a cue that ends before it starts among them", async () => {
  // HTML 4.8.11.8, "time marches on", step 13: by time, then by the cues'
  // order, then enter before exit (WPT's track-cue-negative-duration)
  const out = await page(
    `<video id="v" src="clip.mp4" muted></video><script>${OUT}
     var v = document.getElementById('v');
     var t = v.addTextTrack('subtitles');
     var seen = [];
     var cue = new VTTCue(0.1, -10, 'backwards');
     cue.onenter = function () { seen.push('enter'); };
     cue.onexit = function () { seen.push('exit'); out(seen); };
     t.addCue(cue);
     v.play();</script>`,
  );
  assert.deepEqual(out, ['enter', 'exit']);
});

test('a seek before there is a source is where the media starts, over the start its URL names', async () => {
  // HTML 4.8.11.5's default playback start position: kept through the load
  // that finds the media, which is sought there once its metadata is in
  const seeks = await page(
    `<script>${OUT}
       var v = document.createElement('video'), seen = [];
       v.onseeked = function () {
         seen.push(v.currentTime);
         if (seen.length === 1) {
           // the media it had started is not where the next one starts
           v.onloadeddata = function () { out(seen.concat(v.currentTime)); };
           v.src = 'av.mp4';
         }
       };
       v.currentTime = 1.5;
       v.src = 'clip.mp4#t=3';
     </script>`,
  );
  assert.deepEqual(seeks, [1.5, 0]);
});

test('a video is the size its metadata says where no player says it, and its default size once it loads nothing', async () => {
  // HTML 4.8.8; WPT's the-video-element/intrinsic_sizes
  const sizes = await page(
    `<script>${OUT}</script><video id="v" src="clip.mp4"></video>` +
      `<script>var r = []; function size() { r.push(v.offsetWidth + 'x' + v.offsetHeight); }
       size(); v.onloadedmetadata = function () { size(); v.removeAttribute('src'); v.load();
         requestAnimationFrame(function () { size(); out(r); }); };</script>`,
  );
  assert.deepEqual(sizes, ['300x150', '320x240', '300x150']);
});

test('a video’s first frame is the document’s first contentful paint, its size known by its metadata', async () => {
  // WPT's paint-timing/fcp-only/fcp-video-frame
  const named = await page(
    `<script>${OUT}</script><video id="v"></video>` +
      `<script>function names() { return performance.getEntriesByType('paint').map(function (e) { return e.name; }).join(); }
       function frames(n, then) { n ? requestAnimationFrame(function () { frames(n - 1, then); }) : then(); }
       onload = function () { frames(3, function () { var before = names();
         v.oncanplay = function () { frames(4, function () { out([before, names()]); }); };
         v.src = 'clip.mp4'; }); };</script>`,
  );
  assert.deepEqual(named, [
    'first-paint',
    'first-paint,first-contentful-paint',
  ]);
});

test('a video with no sound in it starts by itself where the document is refused autoplay, and one with sound does not', async () => {
  // WPT's the-iframe-element/sandbox_002, a sandbox being refused it
  const played = await page(
    `<script>${OUT} var r = []; function note(e) { r.push(e.target.id); }</script>` +
      '<video id="silent" src="silent.mp4" autoplay onplay="note(event)"></video>' +
      '<video id="sound" src="av.mp4" autoplay onplay="note(event)"></video>' +
      '<script>onload = function () { setTimeout(function () { out(r); }, 100); };</script>',
    [],
    [['permissions-policy', 'autoplay=()']],
  );
  assert.deepEqual(played, ['silent']);
});
