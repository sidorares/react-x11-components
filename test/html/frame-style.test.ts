// A frame's document's computed style as the page reads it, where the
// page's realm holds the document: its sheets as the document's are, each
// under its `media` and none of another type. WPT's
// mediaqueries/style-media-attribute-change-in-iframe and test_media_queries
// hold it.
import { afterEach, test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import { cleanup } from 'react-x11/test';

import { preloadHtmlScripts } from '../../src/html/scripts/hook.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

test("a frame's sheets are under their media, read as the page sets it", async () => {
  const page = await scriptedPage(
    '<iframe id="f" style="border:0;width:200px;height:100px"></iframe>' +
      '<script>var f = document.getElementById("f");' +
      'var doc = f.contentDocument, win = f.contentWindow;' +
      'doc.body.innerHTML = "<style>p { color: rgb(0, 0, 255) }</style>' +
      '<style id=s media=print>p { color: rgb(0, 128, 0) }</style>' +
      '<style type=text/plain>p { margin-left: 9px }</style><p>x</p>";' +
      'var p = doc.querySelector("p"), s = doc.getElementById("s");' +
      'function read() { var c = win.getComputedStyle(p);' +
      ' return c.color + " " + c.marginLeft; }' +
      'var was = read();' +
      's.media = "(max-width: 150px)"; var wide = read();' +
      'f.style.width = "120px"; var narrow = read();' +
      'console.log("media " + [was, wide, narrow].join(" / "));</script>',
  );
  // print holds nowhere, a width holds only once the frame is that narrow,
  // and a sheet of another type styles nothing
  assert.equal(
    await page.until('media'),
    'rgb(0, 0, 255) 0px / rgb(0, 0, 255) 0px / rgb(0, 128, 0) 0px',
  );
});

test("a frame's device-width and device-height are the page's screen, not the frame's", async () => {
  const page = await scriptedPage(
    '<iframe id="f" style="border:0;width:120px;height:60px"></iframe>' +
      '<script>var f = document.getElementById("f");' +
      'var doc = f.contentDocument, win = f.contentWindow;' +
      'doc.body.innerHTML = "<style id=s>p { color: rgb(0, 128, 0) }</style>' +
      '<p>x</p>";' +
      'var p = doc.querySelector("p"), s = doc.getElementById("s");' +
      'function holds(q) { s.media = q;' +
      ' return win.getComputedStyle(p).color === "rgb(0, 128, 0)"; }' +
      'var w = screen.width, h = screen.height;' +
      'console.log("device " + [' +
      ' holds("(device-width: " + w + "px)"),' +
      ' holds("(device-height: " + h + "px)"),' +
      ' holds("(device-width: 120px)"),' +
      ' holds("(width: 120px)"),' +
      ' win.matchMedia("(device-width: " + w + "px)").matches,' +
      ' w === 120].join(" "));</script>',
  );
  // the screen's in a style and in `matchMedia`, the frame's own width
  // still its viewport's, and the screen no frame's size
  assert.equal(await page.until('device'), 'true true false true true false');
});

test("a frame's window has the page's screen, and one of no size once its frame is gone", async () => {
  // CSSOM View 4.3: a frame's window of the page's realm had no `screen`
  // (WPT's css/cssom-view/screen-detached-frame)
  const page = await scriptedPage(
    '<iframe id="f"></iframe><script>var f = document.getElementById("f");' +
      'var win = f.contentWindow, s = win.screen;' +
      'var was = [s.width === screen.width, s.availHeight === screen.availHeight];' +
      'f.remove();' +
      'console.log("screen " + was.concat([win.screen === s, s.width, s.height,' +
      ' s.availWidth, s.availHeight, s.colorDepth, s.pixelDepth]).join(" "));</script>',
  );
  assert.equal(await page.until('screen'), 'true true true 0 0 0 0 24 24');
});

test("a frame's linked sheet styles it as the view that drew the frame loaded it", async () => {
  const page = await scriptedPage(
    '<iframe id="f" style="border:0;width:120px;height:60px" srcdoc="' +
      "<link rel=stylesheet href='a.css'>" +
      "<link rel=stylesheet media=print href='b.css'>" +
      '<p>x</p>"></iframe>' +
      '<script>var f = document.getElementById("f");' +
      'f.onload = function () {' +
      ' var c = f.contentWindow.getComputedStyle(' +
      '  f.contentDocument.querySelector("p"));' +
      ' console.log("linked " + c.color + " " + c.marginLeft); };</script>',
    5000,
    {},
    1,
    '<!doctype html>',
    {
      'https://example.test/a.css': 'p { color: rgb(0, 128, 0) }',
      'https://example.test/b.css': 'p { margin-left: 9px }',
    },
  );
  // the sheet styles it, and one under `print` does not
  assert.equal(await page.until('linked'), 'rgb(0, 128, 0) 0px');
});

test("a frame's container units and queries read its containers as its view laid them out", async () => {
  // WPT's container-units-small-viewport-fallback and
  // container-units-in-at-container-fallback: with no container to read,
  // a `cqw` was the frame's viewport's and a size query never held
  const css =
    '#c { container-type: inline-size; width: 70px; height: 30px }' +
    ' #t { left: 10cqw; top: 10cqh; margin-left: 10cqmax; color: rgb(255, 0, 0) }' +
    ' @container (width = 70px) { #t { color: rgb(0, 128, 0) } }';
  const page = await scriptedPage(
    `<iframe id="f" style="border:0;width:200px;height:40px" srcdoc="<style>${css}</style>` +
      '<div id=c><div id=t></div></div>"></iframe>' +
      '<script>addEventListener("load", function () {' +
      ' var f = document.getElementById("f");' +
      ' var c = f.contentWindow.getComputedStyle(' +
      '  f.contentDocument.getElementById("t"));' +
      ' console.log("units " + [c.left, c.top, c.marginLeft, c.color].join(" "));' +
      '});</script>',
  );
  // a `cqh` has no container on the block axis, and is the frame's
  // viewport's
  assert.equal(await page.until('units'), '7px 4px 7px rgb(0, 128, 0)');
});

test("a page's script that puts in a meta color-scheme moves prefers-color-scheme, and its listeners hear it", async () => {
  // WPT's prefers-color-scheme-meta-dynamic
  const page = await scriptedPage(
    '<!doctype html><head></head><body><p>x</p><script>' +
      'var dark = matchMedia("(prefers-color-scheme: dark)"), heard = [];' +
      'dark.addEventListener("change", function (e) { heard.push(e.matches); });' +
      'var meta = document.createElement("meta"); meta.name = "color-scheme";' +
      'function frames() { return new Promise(function (go) {' +
      ' requestAnimationFrame(function () { requestAnimationFrame(go); }); }); }' +
      '(async function () { var seen = [dark.matches];' +
      ' meta.content = "dark"; document.head.appendChild(meta);' +
      ' await frames(); seen.push(dark.matches);' +
      ' meta.content = "light dark"; await frames(); seen.push(dark.matches);' +
      ' meta.content = "dark"; await frames(); seen.push(dark.matches);' +
      ' meta.remove(); await frames(); seen.push(dark.matches);' +
      ' console.log("seen " + seen + " heard " + heard); })();</script>',
  );
  assert.equal(
    await page.until('seen'),
    'false,true,false,true,false heard true,false,true,false',
  );
});

test("a frame's prefers-color-scheme is its element's colour scheme, read at once as the page sets it", async () => {
  // CSS Color Adjust 1, 2.3; WPT's color-scheme-iframe-dynamic and
  // color-scheme-iframe-preferred-change-same-origin
  const page = await scriptedPage(
    '<meta id="m" name="color-scheme">' +
      '<iframe id="f" style="border:0;width:120px;height:60px"></iframe>' +
      '<script>var f = document.getElementById("f");' +
      'var doc = f.contentDocument, win = f.contentWindow;' +
      'doc.body.innerHTML = "<style>p { color: rgb(255, 0, 0) }' +
      '@media (prefers-color-scheme: dark) { p { color: rgb(0, 128, 0) } }' +
      '</style><p>x</p>";' +
      'var p = doc.querySelector("p");' +
      'function read() { return win.getComputedStyle(p).color + " " +' +
      ' win.matchMedia("(prefers-color-scheme: dark)").matches; }' +
      'var was = read();' +
      'f.style.colorScheme = "dark"; var dark = read();' +
      'f.style.colorScheme = "light"; var light = read();' +
      'f.style.colorScheme = ""; var m = document.getElementById("m");' +
      'm.content = "dark"; var meta = read();' +
      'console.log("scheme " + [was, dark, light, meta].join(" / "));</script>',
  );
  assert.equal(
    await page.until('scheme'),
    'rgb(255, 0, 0) false / rgb(0, 128, 0) true / rgb(255, 0, 0) false / rgb(0, 128, 0) true',
  );
});

test('an IntersectionObserver of a zoomed frame measures in the frame’s own pixels', async () => {
  // WPT's css-viewport/zoom/iframe-zoom-intersection-observer
  const page = await scriptedPage(
    '<iframe id="f" style="border:0;width:60px;height:50px;zoom:2"></iframe>' +
      '<script>f.srcdoc = "<!doctype html><style>body{margin:0;' +
      'height:900px}div{position:absolute;width:10px;height:10px}</style>' +
      '<div id=a style=top:30px></div><div id=b style=top:70px></div>";' +
      'f.onload = function () { var d = f.contentDocument;' +
      ' new f.contentWindow.IntersectionObserver(function (es, o) {' +
      '  o.disconnect(); console.log("seen " + es.map(function (e) {' +
      '   return [e.target.id, e.isIntersecting, e.intersectionRatio,' +
      '    e.boundingClientRect.top, e.boundingClientRect.height].join(" ");' +
      '  }).join(", ")); }).observe(d.getElementById("a"));' +
      ' new f.contentWindow.IntersectionObserver(function (es, o) {' +
      '  o.disconnect(); console.log("hid " + es[0].isIntersecting);' +
      ' }).observe(d.getElementById("b")); };</script>',
  );
  assert.equal(await page.until('seen'), 'a true 1 30 10');
  assert.equal(await page.until('hid'), 'false');
});
