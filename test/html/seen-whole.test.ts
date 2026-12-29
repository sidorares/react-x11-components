// What a page can ask of what a user sees: an IntersectionObserver that
// tracks visibility, a fragment's text within the document, the page's
// visibility as entries, and `find()` in a frame.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { cleanup, waitFor } from 'react-x11/test';

import { preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { FONTS, scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED && FONTS ? nodeTest : nodeTest.skip;

test('an observer that tracks visibility says what covers, fades or turns its target', async () => {
  const p = await scriptedPage(
    '<style>div{width:20px;height:20px;background:green}' +
      '#over{position:absolute;left:60px;top:20px;background:blue}</style>' +
      '<div id="plain"><span style="position:relative">x</span></div>' +
      '<div id="covered" style="margin-left:50px"></div>' +
      '<div style="opacity:.5"><div id="faded"></div></div>' +
      '<div id="turned" style="transform:rotate(9deg)"></div><div id="over"></div>' +
      '<script>var told = 0;' +
      'var o = new IntersectionObserver(function (list) {' +
      '  told += 1;' +
      '  console.log("told" + told + "|" + list.map(function (e) {' +
      '    return e.target.id + ":" + e.isIntersecting + ":" + e.isVisible; }).join(" "));' +
      '  if (told === 1) document.getElementById("over").style.left = "120px";' +
      '}, { trackVisibility: true, delay: 100 });' +
      '["plain", "covered", "faded", "turned"].forEach(function (id) {' +
      '  o.observe(document.getElementById(id)); });</script>',
    15000,
  );
  assert.equal(
    await p.until('told1|'),
    'plain:true:true covered:true:false faded:true:false turned:true:false',
  );
  // told again once what covered it has gone, its box having moved nowhere
  assert.equal(await p.until('told2|'), 'covered:true:true');
});

test('an observer that tracks visibility sees an inline box by its fragments', async () => {
  const p = await scriptedPage(
    '<div>This is the <span id="t">target</span>.</div><div id="o">This is what covers it.</div>' +
      '<script>var told = 0;' +
      'new IntersectionObserver(function (list) { told += 1;' +
      '  console.log("told" + told + "|" + list[0].isVisible);' +
      '  if (told === 1) document.getElementById("o").style.marginTop = "-10px";' +
      '  if (told === 2) document.getElementById("o").style.opacity = "0";' +
      '}, { trackVisibility: true, delay: 100 }).observe(document.getElementById("t"));</script>',
    15000,
  );
  assert.equal(await p.until('told1|'), 'true');
  assert.equal(await p.until('told2|'), 'false');
  assert.equal(await p.until('told3|'), 'true');
});

test('a text directive scrolls a frame only for a document of its own origin', async () => {
  // scrolled for another, it would tell it what the frame's page says
  const logs: string[] = [];
  const body =
    '<body style="margin:0"><div style="height:900px"></div><p id="at">the words</p>' +
    '<div style="height:900px"></div><p id="other">others</p><div style="height:900px"></div>' +
    '<script>onmessage = function () { var y = scrollY; ' +
    ' parent.postMessage([y < 1 ? "top" : y < 1200 ? "at" : "other", location.hash].join(), "*"); };</script>';
  const p = await scriptedPage(
    '<iframe id="same" style="width:100px;height:50px" src="/f.html"></iframe>' +
      '<iframe id="else" style="width:100px;height:50px" src="https://else.test/f.html"></iframe><script>' +
      'var out = [], sent = [["same", "#:~:text=the%20words"], ["else", "#:~:text=the%20words"],' +
      '  ["else", "#other:~:text=the%20words"]];' +
      'function next() { var s = sent.shift(); if (!s) return console.log("out|" + out.join(" "));' +
      '  var f = document.getElementById(s[0]); f.contentWindow.location = f.src + s[1];' +
      '  f.contentWindow.postMessage("", "*"); }' +
      'onmessage = function (e) { out.push(e.data); next(); }; onload = next;</script>',
    15000,
    {},
    1,
    '<!doctype html>',
    {},
    {
      scripts: {
        log: (_level: string, text: string) => void logs.push(text),
        fetch: async (request: { url: string }) => ({
          url: request.url,
          status: 200,
          statusText: 'OK',
          redirected: false,
          headers: [['content-type', 'text/html']],
          body,
        }),
      },
    },
  );
  void p;
  await waitFor(() => assert.ok(logs.length > 0, 'told'), { timeout: 15000 });
  assert.equal(logs[0], 'out|at, top, other,#other');
});

test('a document no window shows is hidden, and a page’s visibility is an entry from its start', async () => {
  const p = await scriptedPage(
    '<script>var d = document.implementation.createHTMLDocument("");' +
      'var e = performance.getEntriesByType("visibility-state");' +
      'console.log("out|" + [document.hidden, d.hidden, d.visibilityState, e.length, e[0].name, e[0].startTime,' +
      '  e[0] instanceof VisibilityStateEntry].join());</script>',
    15000,
  );
  assert.equal(await p.until('out|'), 'false,true,hidden,1,visible,0,true');
});

test('a frame’s window finds in its own document, past what is inert', async () => {
  const p = await scriptedPage(
    '<p>word</p><iframe id="f" srcdoc="<p inert>word</p><p>a word</p>"></iframe>' +
      '<script>document.getElementById("f").onload = function () { var w = this.contentWindow;' +
      '  console.log("out|" + [w.find("word"), w.getSelection().toString(),' +
      '    w.getSelection().anchorNode.data, w.find("word")].join()); };</script>',
    15000,
  );
  assert.equal(await p.until('out|'), 'true,word,a word,false');
});

test('an editing command deletes nothing inert at either end of the selection', async () => {
  const p = await scriptedPage(
    '<div id="h" contenteditable></div><script>var h = document.getElementById("h"), out = [];' +
      'function run(html, a, ao, f, fo) { h.innerHTML = html; var t = [];' +
      '  var w = document.createTreeWalker(h, 4); while (w.nextNode()) t.push(w.currentNode);' +
      '  getSelection().setBaseAndExtent(t[a], ao, t[f], fo); document.execCommand("delete");' +
      '  out.push(h.textContent); }' +
      'var ab = "<span inert>abc</span><span>def</span>", ba = "<span>abc</span><span inert>def</span>";' +
      'run(ab, 0, 1, 1, 2); run(ba, 0, 1, 1, 2); run(ab, 1, 2, 0, 1);' +
      'run("abc<span inert>XYZ</span>def", 0, 1, 2, 2);' +
      'console.log("out|" + out.join());</script>',
    15000,
  );
  assert.equal(await p.until('out|'), 'abcdef,adef,abcf,af');
});
