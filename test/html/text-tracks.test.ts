// <Html scripts>' text tracks (HTML 4.8.11.11, WebVTT;
// `src/html/scripts/text-tracks.ts`): what `addTextTrack` makes, the cues a
// page adds and their order, a `<track>`'s WebVTT file parsed into cues, and
// a `default` track chosen. These are what a page
// reads. WPT's `html/semantics/embedded-content/media-elements/track/`
// holds the rest, played against real media.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { Html, preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { FONTS, PAGE, h, mp4, scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

/** What a function of the page's comes to, through JSON. */
async function inPage(body: string, code: string): Promise<unknown> {
  const page = await scriptedPage(
    `${body}<script>console.log("out " + JSON.stringify((function () {${code}})()));</script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  return out;
}

/** What a page with a network logs with `out`: `clip.mp4` plays for half a
 *  second, `slow.vtt` never comes, and any other file is a cue. */
async function overNetwork(body: string): Promise<(string | number)[]> {
  const logs: string[] = [];
  const page = await scriptedPage(
    body,
    5000,
    {},
    1,
    undefined,
    {},
    {
      scripts: {
        log: (_level: string, text: string) => void logs.push(text),
        fetch: async ({ url }: { url: string }) => {
          if (url.endsWith('slow.vtt')) await new Promise(() => {});
          const media = url.endsWith('.mp4');
          const bytes = media
            ? mp4(0.5)
            : new TextEncoder().encode('WEBVTT\n\n00:01.000 --> 00:02.000\nhi');
          return {
            url,
            status: 200,
            statusText: 'OK',
            redirected: false,
            headers: [
              ['content-type', media ? 'video/mp4' : 'text/vtt'],
              ['content-length', String(bytes.length)],
            ] as [string, string][],
            body: media ? '' : new TextDecoder().decode(bytes),
            bytes,
          };
        },
      },
    },
  );
  const end = Date.now() + 5000;
  const found = () => logs.find((l) => l.startsWith('out '));
  while (!found() && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  page.result.unmount();
  const line = found();
  assert.ok(line, `no answer in:\n${logs.join('\n')}`);
  return JSON.parse(line.slice(4));
}

test('addTextTrack makes a hidden track whose cues keep their order', async () => {
  const out = await inPage(
    '',
    `var v = document.createElement('video');
     var t = v.addTextTrack('captions', 'English', 'en');
     t.addCue(new VTTCue(8, 9, 'c'));
     t.addCue(new VTTCue(2, 5, 'a'));
     t.addCue(new VTTCue(2, 3, 'b'));
     var order = Array.from(t.cues).map(function (c) { return c.text; });
     // a cue added again is the last of those that start and end with it
     var first = t.cues[0];
     t.removeCue(first);
     t.addCue(first);
     var threw = '';
     try { t.removeCue(new VTTCue(0, 1, 'x')); } catch (e) { threw = e.name; }
     t.mode = 'disabled';
     return [v.textTracks.length, v.textTracks[0] === t, t.kind, t.label,
       t.language, order, threw, t.cues, t instanceof TextTrack];`,
  );
  assert.deepEqual(out, [
    1,
    true,
    'captions',
    'English',
    'en',
    ['a', 'b', 'c'],
    'NotFoundError',
    null,
    true,
  ]);
});

test("getCueAsHTML builds a cue's text by WebVTT's tokenizer, its references decoded as HTML's are", async () => {
  // WebVTT 6.4 and 6.5: a reference with no semicolon HTML decodes, classes
  // and an annotation in a start tag, a `<v>` with no voice, a timestamp
  // written out in full, and an `</ruby>` that closes its `<rt>`
  const out = await inPage(
    '',
    `var tree = function (node) {
       return Array.from(node.childNodes).map(function (n) {
         if (n.nodeType === 3) return JSON.stringify(n.data);
         if (n.nodeType === 7) return '?' + n.target + ' ' + n.data;
         var attrs = Array.from(n.attributes).map(function (a) {
           return a.name + '=' + a.value;
         }).join(',');
         return n.localName + '[' + attrs + '](' + tree(n).join(' ') + ')';
       });
     };
     var html = function (text) {
       return tree(new VTTCue(0, 1, text).getCueAsHTML()).join(' ');
     };
     return [
       html('&amp &copy; &ampx &notin &lt;'),
       html('a<c.d.e  f   g>b</c>c'),
       html('<v>x</v><lang en>y'),
       html('<1:00:13.500>t<00:09.5>'),
       html('<ruby>a<rt>b</ruby>c'),
       html('<rt>no ruby'),
     ];`,
  );
  assert.deepEqual(out, [
    '"& © &x ¬in <"',
    '"a" span[class=d e]("b") "c"',
    'span[title=]("x") span[lang=en]("y")',
    '?timestamp 01:00:13.500 "t"',
    'ruby[]("a" rt[]("b")) "c"',
    '"no ruby"',
  ]);
});

test("VTTCue's settings take what they may and refuse the rest", async () => {
  const out = await inPage(
    '',
    `var c = new VTTCue(0, 1, 'x');
     var out = [c.line, c.position, c.size, c.align, c.vertical];
     c.vertical = 'bogus';
     c.line = 3;
     c.align = 'end';
     var errors = [];
     try { c.size = 101; } catch (e) { errors.push(e.name); }
     try { c.line = 'nope'; } catch (e) { errors.push(e.name); }
     try { new TextTrackCue(0, 1); } catch (e) { errors.push(e.name); }
     c.endTime = Infinity;
     out.push(c.vertical, c.line, c.align, errors, c.endTime === Infinity);
     return out;`,
  );
  assert.deepEqual(out, [
    'auto',
    'auto',
    100,
    'center',
    '',
    '',
    3,
    'end',
    ['IndexSizeError', 'TypeError', 'TypeError'],
    true,
  ]);
});

test('VTTCue and VTTRegion convert as Web IDL does, and check what they are called on first', async () => {
  // an end time of Infinity is a cue that lasts, `lines` is ToUint32's, an
  // enumerated setter on another object throws before it reads the value,
  // and the members are enumerable and the objects say their names
  const out = await inPage(
    '',
    `var threw = function (fn) {
       try { fn(); return ''; } catch (e) { return e.name; }
     };
     var r = new VTTRegion();
     var lines = [Infinity, NaN, -1].map(function (v) {
       r.lines = v;
       return r.lines;
     });
     var vertical = Object.getOwnPropertyDescriptor(VTTCue.prototype, 'vertical');
     return [
       new VTTCue(0, Infinity, '').endTime,
       threw(function () { new VTTCue(0, NaN, ''); }),
       threw(function () { new VTTCue(0, -Infinity, ''); }),
       lines,
       threw(function () { vertical.set.call({}, 'bogus'); }),
       vertical.enumerable,
       String(new VTTCue(0, 0, '')),
       String(r),
     ];`,
  );
  assert.deepEqual(out, [
    null, // Infinity through JSON
    'TypeError',
    'TypeError',
    [0, 0, 4294967295],
    'TypeError',
    true,
    '[object VTTCue]',
    '[object VTTRegion]',
  ]);
});

test("a WebVTT file's region block ends where a cue's arrow starts one, a NOTE line with an arrow after it is a cue's identifier, and line:-0 is 0", async () => {
  const vtt = [
    'WEBVTT',
    '',
    'REGION',
    'id:foo lines:1',
    '',
    'REGION',
    '--->',
    'id:foo lines:4',
    '',
    '00:00:00.000 --> 00:00:01.000 region:foo',
    'a',
    '',
    '00:00:00.000 --> 00:00:01.000 line:-0',
    'b',
    '',
    `00:00:00.000 --> 00:00:01.000 line:1${'0'.repeat(309)}`,
    'c',
    '',
    // an arrow on a block's second line makes it a cue, whatever its first
    // says (WPT's snap-to-line.vtt), and on its third starts the next block
    'NOTE set line',
    '00:00:00.000 --> 00:00:01.000',
    'd',
    '',
    'NOTE a comment',
    'of two lines',
    '00:00:00.000 --> 00:00:01.000',
    'e',
  ].join('\n');
  const logs: string[] = [];
  const result = await renderX11(
    h(Html, {
      source: `<!doctype html><video><track id="t" src="cues.vtt" default></video><script>
        var t = document.getElementById('t');
        t.onload = function () {
          var cues = Array.from(t.track.cues);
          console.log('out ' + JSON.stringify(cues.map(function (c) {
            return [c.text, c.region && c.region.lines, String(1 / c.line), c.id];
          })));
        };
        t.onerror = function () { console.log('out "error"'); };
      </script>`,
      partial: false,
      baseUrl: PAGE,
      onResource: () => null,
      scripts: {
        log: (level: string, text: string) => void logs.push(text),
        fetch: async (request: { url: string }) => ({
          url: request.url,
          status: request.url.endsWith('cues.vtt') ? 200 : 404,
          statusText: '',
          redirected: false,
          headers: [['content-type', 'text/vtt']] as [string, string][],
          body: request.url.endsWith('cues.vtt') ? vtt : '',
        }),
      },
    }),
    FONTS ? { width: 200, height: 120, fonts: FONTS } : { backend: 'mock' },
  );
  const end = Date.now() + 5000;
  while (!logs.some((l) => l.startsWith('out ')) && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  const line = logs.find((l) => l.startsWith('out '));
  assert.ok(line, `no answer in:\n${logs.join('\n')}`);
  result.unmount();
  // the second REGION block is a failed cue, so foo keeps lines:1; `-0`
  // is +0, and a line past the largest double is no line: auto
  assert.deepEqual(JSON.parse(line.slice(4)), [
    ['a', 1, 'NaN', ''],
    ['b', null, 'Infinity', ''],
    ['c', null, 'NaN', ''],
    ['d', null, 'NaN', 'NOTE set line'],
    ['e', null, 'NaN', ''],
  ]);
});

test("a <track>'s WebVTT file is parsed into cues, and a default track is chosen", async () => {
  const vtt = [
    '﻿WEBVTT header text',
    '',
    'NOTE a comment',
    '',
    'one',
    '00:01.000 --> 00:02.500 align:start line:10%',
    'Hello <b>there</b> &amp; you',
    '',
    '00:00:03.000\t-->\t00:00:04.000',
    'Second',
    '00:05.000 --> 00:06.000',
    'Third, after no blank line',
  ].join('\n');
  const logs: string[] = [];
  const result = await renderX11(
    h(Html, {
      source: `<!doctype html><video><track id="t" src="cues.vtt" default></video><script>
        var t = document.getElementById('t');
        var mode = t.track.mode;
        t.onload = function () {
          var cues = Array.from(t.track.cues);
          console.log('out ' + JSON.stringify({
            before: mode,
            mode: t.track.mode,
            ready: t.readyState,
            cues: cues.map(function (c) {
              return [c.id, c.startTime, c.endTime, c.text, c.align, c.line, c.snapToLines];
            }),
            html: cues[0].getCueAsHTML().childNodes.length,
          }));
        };
        t.onerror = function () { console.log('out "error"'); };
      </script>`,
      partial: false,
      baseUrl: PAGE,
      onResource: () => null,
      scripts: {
        log: (level: string, text: string) => void logs.push(text),
        fetch: async (request: { url: string }) => ({
          url: request.url,
          status: request.url.endsWith('cues.vtt') ? 200 : 404,
          statusText: '',
          redirected: false,
          headers: [['content-type', 'text/vtt']] as [string, string][],
          body: request.url.endsWith('cues.vtt') ? vtt : '',
        }),
      },
    }),
    FONTS ? { width: 200, height: 120, fonts: FONTS } : { backend: 'mock' },
  );
  const end = Date.now() + 5000;
  while (!logs.some((l) => l.startsWith('out ')) && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  const line = logs.find((l) => l.startsWith('out '));
  assert.ok(line, `no answer in:\n${logs.join('\n')}`);
  // chosen a task after the track came, as the selection is queued
  assert.deepEqual(JSON.parse(line.slice(4)), {
    before: 'disabled',
    mode: 'showing',
    ready: 2,
    cues: [
      ['one', 1, 2.5, 'Hello <b>there</b> &amp; you', 'start', 10, false],
      ['', 3, 4, 'Second', 'center', 'auto', true],
      ['', 5, 6, 'Third, after no blank line', 'center', 'auto', true],
    ],
    html: 3,
  });
  result.unmount();
});

test("a WebVTT file's regions take their settings, split on ASCII white space", async () => {
  const vtt = [
    'WEBVTT',
    '',
    'REGION',
    'id:plain',
    '',
    'REGION',
    'id:all width:32%',
    'lines:5',
    'regionanchor:41.125%,20% viewportanchor:31%,84.5%',
    'scroll:up',
    '',
    // a form feed parts settings as a space does
    'REGION',
    'id:fed\f\fwidth:10%\flines:7',
    '',
    // a vertical tab is no white space, so it is the identifier
    'REGION',
    'id:\u000b',
    'lines:4',
    '',
    // an empty value and a colon first say nothing
    'REGION',
    'id:bad id: :bar regionanchor:0,0 viewportanchor:101%,1%',
    'regionanchor:1% lines:x2',
    '',
    'REGION',
    'id:twice width:42%',
    '',
    'REGION',
    'id:twice',
    'width:67%',
    '',
    '00:00.000 --> 00:01.000 region:plain',
    'a',
    '',
    '00:00.000 --> 00:01.000 region:all',
    'b',
    '',
    '00:00.000 --> 00:01.000 region:fed',
    'c',
    '',
    '00:00.000 --> 00:01.000 region:\u000b',
    'd',
    '',
    '00:00.000 --> 00:01.000 region:bad',
    'e',
    '',
    '00:00.000 --> 00:01.000 region:twice',
    'f',
    '',
    '00:00.000 --> 00:01.000 region:',
    'g',
  ].join('\n');
  const logs: string[] = [];
  const result = await renderX11(
    h(Html, {
      source: `<!doctype html><video><track id="t" src="cues.vtt" default></video><script>
        var t = document.getElementById('t');
        t.onload = function () {
          console.log('out ' + JSON.stringify(Array.from(t.track.cues).map(function (c) {
            var r = c.region;
            return r && [r.id, r.width, r.lines, r.regionAnchorX, r.regionAnchorY,
              r.viewportAnchorX, r.viewportAnchorY, r.scroll];
          })));
        };
        t.onerror = function () { console.log('out "error"'); };
      </script>`,
      partial: false,
      baseUrl: PAGE,
      onResource: () => null,
      scripts: {
        log: (level: string, text: string) => void logs.push(text),
        fetch: async (request: { url: string }) => ({
          url: request.url,
          status: request.url.endsWith('cues.vtt') ? 200 : 404,
          statusText: '',
          redirected: false,
          headers: [['content-type', 'text/vtt']] as [string, string][],
          body: request.url.endsWith('cues.vtt') ? vtt : '',
        }),
      },
    }),
    FONTS ? { width: 200, height: 120, fonts: FONTS } : { backend: 'mock' },
  );
  const end = Date.now() + 5000;
  while (!logs.some((l) => l.startsWith('out ')) && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  const line = logs.find((l) => l.startsWith('out '));
  assert.ok(line, `no answer in:\n${logs.join('\n')}`);
  assert.deepEqual(JSON.parse(line.slice(4)), [
    ['plain', 100, 3, 0, 100, 0, 100, ''],
    ['all', 32, 5, 41.125, 20, 31, 84.5, 'up'],
    ['fed', 10, 7, 0, 100, 0, 100, ''],
    ['\u000b', 100, 4, 0, 100, 0, 100, ''],
    ['bad', 100, 3, 0, 100, 0, 100, ''],
    ['twice', 67, 3, 0, 100, 0, 100, ''],
    null,
  ]);
  result.unmount();
});

test('a cue that ends before it starts is missed at its start, and no sooner', async () => {
  // "missed cues" (HTML 4.8.11.8): its end is behind the time from the
  // first, so it was told at once, before the cues ahead of it
  const heard = await overNetwork(
    `<video></video><script>
       var v = document.querySelector('video'), heard = [];
       var t = v.addTextTrack('metadata');
       [['a', 0.1, 0.101], ['negative', 0.3, 0.05], ['empty', 0.2, 0.2]]
         .forEach(function (c) {
           var cue = new VTTCue(c[1], c[2], c[0]);
           cue.onenter = cue.onexit = function (e) {
             heard.push(e.type + ' ' + c[0]);
           };
           t.addCue(cue);
         });
       v.onended = function () {
         setTimeout(function () { console.log('out ' + JSON.stringify(heard)); }, 0);
       };
       v.src = 'clip.mp4';
       v.oncanplaythrough = function () { v.oncanplaythrough = null; v.play(); };
     </script>`,
  );
  assert.deepEqual(heard, [
    'enter a',
    'exit a',
    'enter empty',
    'exit empty',
    'enter negative',
    'exit negative',
  ]);
});

test("a <track> given another src while its file is on its way hears `error` for it, and then the other's `load`", async () => {
  // it is loading once the script that put it in is over (4.8.11.11.3,
  // "await a stable state"), so the next task's change ends that load
  const heard = await overNetwork(
    `<video></video><script>
       var track = document.createElement('track'), heard = [];
       track.onload = track.onerror = function (e) {
         heard.push(e.type, track.readyState, track.track.cues.length);
         if (e.type === 'load') console.log('out ' + JSON.stringify(heard));
       };
       track.src = 'slow.vtt';
       track.track.mode = 'hidden';
       document.querySelector('video').appendChild(track);
       setTimeout(function () { track.src = 'next.vtt'; }, 0);
     </script>`,
  );
  assert.deepEqual(heard.slice(-3), ['load', 2, 1]);
  assert.equal(heard[0], 'error');
  assert.equal(heard.length, 6);
});

test('a cue that ends with its media is told so before ended', async () => {
  // WPT's track-cues-ended
  const out = await overNetwork(
    `<video></video><script>
       var v = document.querySelector('video'), told = [];
       var track = v.addTextTrack('subtitles');
       track.mode = 'hidden';
       v.onloadedmetadata = function () {
         var cue = new VTTCue(v.duration - 0.1, v.duration, 'last');
         cue.onenter = function () { told.push('enter'); };
         cue.onexit = function () { told.push('exit'); };
         track.addCue(cue);
         v.play();
       };
       v.onended = function () {
         told.push('ended', track.activeCues.length);
         console.log('out ' + JSON.stringify(told));
       };
       v.src = 'clip.mp4';
       </script>`,
  );
  assert.deepStrictEqual(out, ['enter', 'exit', 'ended', 0]);
});

test('a track keeps the blob its URL named as it was set', async () => {
  // WPT's track-blob-url-revoked
  const out = await overNetwork(
    `<video id="v"></video><script>
     var url = URL.createObjectURL(new Blob(['WEBVTT\\n\\n00:01.000 --> 00:02.000\\nfoo\\n']));
     var t = document.createElement('track');
     t.src = url;
     document.getElementById('v').append(t);
     t.track.mode = 'hidden';
     URL.revokeObjectURL(url);
     t.onload = t.onerror = function (e) {
       console.log('out ' + JSON.stringify([e.type, t.track.cues.length]));
     };</script>`,
  );
  assert.deepStrictEqual(out, ['load', 1]);
});
