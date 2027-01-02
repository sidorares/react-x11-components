// What the WPT runner (`scripts/conformance/testharness.tsx`) answers the
// WebDriver commands `test_driver` sends through its vendor script.
import { test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';

import { RUNNER_RUNS, runTests } from './conformance-runner.js';

const test = RUNNER_RUNS ? nodeTest : nodeTest.skip;

// The part of testharness.js the runner's reporter asks for, and the part of
// testdriver.js its vendor script fills in.
const HARNESS = `
  var told = [];
  function setup() {}
  function add_result_callback() {}
  function add_completion_callback(tell) { told.push(tell); }
  function end(name) {
    told.forEach(function (tell) {
      tell([{ name: name, status: 0, message: null }], { status: 0, message: null });
    });
  }`;
const LOAD = `<!doctype html>
<script src="/resources/testharness.js"></script>
<script src="/resources/testharnessreport.js"></script>
<script>window.test_driver_internal = {};</script>
<script src="/resources/testdriver-vendor.js"></script>`;

const PAGES = {
  'resources/testharness.js': HARNESS,
  'cookies.html': `${LOAD}<script>
    var later = new Date(Date.now() + 864e6);
    document.cookie = 'a=1';
    document.cookie = 'b=2; Path=/';
    document.cookie = 'c=3; Secure';
    document.cookie = 'd=4; SameSite=Strict; Expires=' + later.toUTCString();
    var internal = test_driver_internal;
    Promise.all([
      internal.get_all_cookies(),
      internal.get_named_cookie('d'),
      internal.get_named_cookie('none'),
    ]).then(function (got) {
      end(JSON.stringify({
        all: got[0].map(function (c) { return [c.name, c.path, c.domain, c.secure, c.httpOnly, c.sameSite, 'expiry' in c]; }),
        d: got[1].expiry === Math.floor(later.getTime() / 1000) && got[1].sameSite,
        none: got[2],
      }));
    }, function (e) { end('failed: ' + e); });
  </script>`,
  'srcdoc.html': `${LOAD}<iframe></iframe><script>
    document.cookie = 'a=1';
    var frame = document.querySelector('iframe');
    frame.onload = function () {
      frame.contentWindow.test_driver_internal.get_named_cookie('a', window).then(function (c) {
        end(frame.contentWindow.location.href + ' ' + c.value);
      }).catch(function (e) { end('failed: ' + e); });
    };
    frame.srcdoc = '<script>window.test_driver_internal = {};<\\/script>' +
      '<script src="/resources/testdriver-vendor.js"><\\/script>';
  </script>`,
  'windows.html': `${LOAD}<script>
    var internal = test_driver_internal;
    var heard = new Promise(function (r) {
      new BroadcastChannel('driver').onmessage = function (e) { r(e.data); };
    });
    var target = new URL('/target.html', location.href).href;
    internal.create_window().then(function (first) {
      return internal.create_window().then(function (second) {
        return internal.navigate(target, second).then(function () {
          return heard.then(function (said) {
            end([typeof first, first !== second, said].join());
          });
        });
      });
    }).catch(function (e) { end('failed: ' + e); });
  </script>`,
  'closes.html': `${LOAD}<script>
    var said = {};
    new BroadcastChannel('closing').onmessage = function (e) {
      said[e.data[0]] = e.data[1];
      if (said.driver && said.page) end('driver ' + said.driver + ', page ' + said.page);
    };
    var of = function (who) {
      return new URL('/itself.html#' + who, location.href).href;
    };
    test_driver_internal.create_window().then(function (made) {
      return test_driver_internal.navigate(of('driver'), made);
    }).catch(function (e) { end('failed: ' + e); });
    window.open(of('page'));
  </script>`,
  // a second entry of the window's, and then its close
  'itself.html': `<!doctype html><script>
    var who = location.hash.slice(1);
    history.pushState(null, '', '#more');
    window.close();
    new BroadcastChannel('closing').postMessage([who, window.closed ? 'closed' : 'stays']);
  </script>`,
  'presses.html': `${LOAD}<script>
    onmessage = function (e) { end(e.data); };
    window.open('framing.html');
  </script>`,
  // a frame of another origin well inside a window the test opened, one
  // with an origin of none
  'framing.html': `<!doctype html><div style="height: 300px"></div>
    <iframe sandbox="allow-scripts" id="f"></iframe><script>
    document.getElementById('f').src =
      'http://not-web-platform.test:' + location.port + '/pressed.html';
  </script>`,
  'pressed.html': `<!doctype html><script>window.test_driver_internal = {};</script>
    <script src="/resources/testdriver-vendor.js"></script>
    <button id="b">press</button><script>
    onload = function () {
      var b = document.getElementById('b');
      b.onclick = function (e) { top.opener.postMessage('pressed ' + e.isTrusted, '*'); };
      test_driver_internal.click(b).catch(function (e) {
        top.opener.postMessage('failed: ' + e, '*');
      });
    };
  </script>`,
  'target.html': `<!doctype html><script>
    new BroadcastChannel('driver').postMessage('loaded at ' + location.pathname);
  </script>`,
  'submits.html': `${LOAD}<script>
    new BroadcastChannel('submitted').onmessage = function (e) { end(e.data); };
    window.open('form.html');
  </script>`,
  'form.html': `<!doctype html><body onload="document.forms[0].submit()">
    <form action="submitted.html"><input name="q" value="1"></form>`,
  // the server finds a page by its path and query alike
  'submitted.html?q=1': `<!doctype html><script>
    new BroadcastChannel('submitted').postMessage('at ' + location.pathname + location.search);
  </script>`,
  'fails.html': `${LOAD}<script>
    var w = window.open();
    w.location = 'about:srcdoc';
    var tries = 0;
    var look = setInterval(function () {
      try {
        w.origin;
        if (++tries > 100) { clearInterval(look); end('still reachable'); }
      } catch (e) { clearInterval(look); end(e.name); }
    }, 20);
  </script>`,
};

const POPSTATE: Record<string, string> = {
  'resources/testharness.js': HARNESS,
  'pushes.html': `${LOAD}<script>
    onpopstate = function () { history.pushState(2, null, '#2'); };
    location.hash = '#1';
    setTimeout(function () { end('done'); }, 1000);
  </script>`,
};

const RELOADS: Record<string, string> = {
  'resources/testharness.js': HARNESS,
  'opens.html': `${LOAD}<script>
    window.open('http://not-web-platform.test:' + location.port + '/strict.html');
    setTimeout(function () { end('done'); }, 3000);
  </script>`,
  'strict.html': `<!doctype html><script>
    if (!sessionStorage.reloaded) {
      sessionStorage.reloaded = '1';
      document.cookie = 'k=1; SameSite=Strict; Path=/';
      location.reload();
    }
  </script>`,
};

const named = async (page: string) =>
  (await runTests([page], PAGES, 60000)).map((o) =>
    o.subtests?.map((s) => s.name).join(),
  );

test("Get All Cookies answers the document's cookies as WebDriver serializes them, and Get Named Cookie the one named, or none", async () => {
  const [answer] = await named('cookies.html');
  // the secure cookie was never kept for an insecure address, and the one
  // with the longer path goes first, as a request sends it. One that names
  // no policy is held to `Lax`, as ChromeDriver says
  assert.deepEqual(JSON.parse(answer ?? '{}'), {
    all: [
      ['a', '/', 'web-platform.test', false, false, 'Lax', false],
      ['b', '/', 'web-platform.test', false, false, 'Lax', false],
      ['d', '/', 'web-platform.test', false, false, 'Strict', true],
    ],
    d: 'Strict',
    none: null,
  });
});

test('a srcdoc frame of the test, whose address no path resolves against, sends its commands too', async () => {
  assert.deepEqual(await named('srcdoc.html'), ['about:srcdoc 1']);
});

test('a window WebDriver made is not its own to close once it has a second entry, and one a page opened is', async () => {
  // HTML 7.2.2.1, "script-closable" (WPT's open-close/script-closable-webdriver)
  assert.deepEqual(await named('closes.html'), ['driver stays, page closed']);
});

test('a frame of another origin in a window the test opened presses its own button, a sandboxed one too', async () => {
  // the vendor script cannot say what window it is in, nor how far into it
  // (WPT's cross-origin-top-navigation-with-user-activation)
  assert.deepEqual(await named('presses.html'), ['pressed true']);
});

test('a fragment the document went to is no load of it, where a popstate handler pushed past it before the runner heard', async () => {
  // WPT's history-traversal/event-order/pushState-inside-popstate: the
  // runner took the fragment for another document and loaded the test again
  const seen: { host: string; path: string; cookie: string }[] = [];
  await runTests(['pushes.html'], POPSTATE, 60000, {}, {}, seen);
  // the runner reads a test's file once before it loads it
  assert.equal(
    seen.filter((r) => r.path.startsWith('pushes.html')).length,
    2,
    JSON.stringify(seen),
  );
});

test('a reload of a document another site sent the window to carries its strict cookies', async () => {
  // a step back is asked for as from the document that first sent the window
  // there, and a reload is not: WPT's cookies/samesite/window-open-reload
  const seen: { host: string; path: string; cookie: string }[] = [];
  await runTests(['opens.html'], RELOADS, 60000, {}, {}, seen);
  const loads = seen.filter((r) => r.path === 'strict.html');
  assert.deepEqual(
    loads.map((r) => r.cookie),
    ['', 'k=1'],
    JSON.stringify(seen),
  );
});

test('New Window answers a handle of its own each time, and Navigate To loads an address in the window a handle names', async () => {
  assert.deepEqual(await named('windows.html'), [
    'string,true,loaded at /target.html',
  ]);
});

test('a form a window the test opened submits to itself goes there, as its links do', async () => {
  // WPT's navigation-in-onload: only a form aimed at `_blank` went anywhere
  assert.deepEqual(await named('submits.html'), ['at /submitted.html?q=1']);
});

test('a window a navigation fails in shows an error page, of an origin of its own', async () => {
  // as a browser shows one: a window sent to about:srcdoc kept its
  // about:blank, of its opener's origin (WPT's sandbox-window-open-srcdoc)
  assert.deepEqual(await named('fails.html'), ['SecurityError']);
});
