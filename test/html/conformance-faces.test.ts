// The faces the WPT runner (`scripts/conformance/testharness.tsx`) sets the
// generic families in: a browser's standard fonts have a bold and an italic,
// so text set bold or italic under `font-synthesis: none` is not the regular.
import { test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

import { RUNNER_RUNS, runTests } from './conformance-runner.js';

const test = RUNNER_RUNS ? nodeTest : nodeTest.skip;

const FAMILIES = ['serif', 'sans-serif', 'monospace'];
const text = (font: string) =>
  `<p style="font: ${font}; font-synthesis: none">Hamburgefonstiv</p>`;

test("the runner's generic families have bold and italic faces of their own", async () => {
  // WPT's standard-font-family-* and test-synthetic-italic: with the
  // regular face alone, bold and italic were drawn as the regular
  const pages: Record<string, string> = {};
  const tests: string[] = [];
  for (const family of FAMILIES) {
    pages[`${family}.html`] = `<!doctype html>${text(`40px ${family}`)}`;
    for (const kind of ['bold', 'italic']) {
      const name = `${family}-${kind}.html`;
      pages[name] =
        `<!doctype html><link rel="mismatch" href="${family}.html">` +
        text(`${kind} 40px ${family}`);
      tests.push(name);
    }
  }
  const outcomes = await runTests(tests, pages, 120000);
  assert.deepEqual(
    outcomes.map((o) => `${o.test} ${o.status}`),
    tests.map((name) => `${name} PASS`),
  );
});

test("the runner's system-ui is a face, where a list that names it went on to the next", async () => {
  // WPT's system-ui, system-ui-ar and -ur: `system-ui, Ahem` was Ahem
  const pages = {
    'mono.html': `<!doctype html>${text('40px monospace')}`,
    'system-ui.html':
      '<!doctype html><link rel="mismatch" href="mono.html">' +
      text('40px system-ui, monospace'),
  };
  const outcomes = await runTests(['system-ui.html'], pages, 120000);
  assert.deepEqual(
    outcomes.map((o) => `${o.test} ${o.status}`),
    ['system-ui.html PASS'],
  );
});

test("the runner installs the server's Ahem as a system font, as wptrunner does", async () => {
  // WPT's infrastructure/assumptions/ahem.html: a test may name Ahem with no
  // @font-face. The server here serves a monospace face as /fonts/Ahem.ttf,
  // so a page set in `Ahem` is that face, not the serif it fell back to.
  const mono = [
    '/usr/share/fonts/truetype/liberation/LiberationMono-Regular.ttf',
    '/System/Library/Fonts/Supplemental/Courier New.ttf',
  ].find((file) => existsSync(file))!;
  const pages = {
    'fonts/Ahem.ttf': readFileSync(mono),
    'serif.html': `<!doctype html>${text('40px serif')}`,
    'ahem.html':
      '<!doctype html><link rel="mismatch" href="serif.html">' +
      text('40px Ahem'),
  };
  const outcomes = await runTests(['ahem.html'], pages, 120000);
  assert.deepEqual(
    outcomes.map((o) => `${o.test} ${o.status}`),
    ['ahem.html PASS'],
  );
});

test("the runner has /fonts/ahem.css's face loaded before the first test that declares it", async () => {
  // a browser that ran WPT's tests has Ahem in its memory cache, and a test
  // that measures as its page parses is set in it: here a document loads a
  // web font a resource at a time, which landed after such a script, and
  // the first test of a process that loads /fonts/ahem.css measured in the
  // fallback (WPT's atomic-inline-intrinsic-size-001 read half its widths)
  const mono = [
    '/usr/share/fonts/truetype/liberation/LiberationMono-Regular.ttf',
    '/System/Library/Fonts/Supplemental/Courier New.ttf',
  ].find((file) => existsSync(file))!;
  const pages = {
    'fonts/Ahem.ttf': readFileSync(mono),
    'fonts/ahem.css':
      "@font-face { font-family: 'Ahem'; src: url('/fonts/Ahem.ttf'); }",
    'resources/testharness.js': `
      var told = [];
      function setup() {}
      function add_result_callback() {}
      function add_completion_callback(tell) { told.push(tell); }
      function end(name) {
        told.forEach(function (tell) {
          tell([{ name: name, status: 0, message: null }], { status: 0, message: null });
        });
      }`,
    'measure.html': `<!doctype html>
      <script src="/resources/testharness.js"></script>
      <script src="/resources/testharnessreport.js"></script>
      <link rel="stylesheet" href="/fonts/ahem.css">
      <p style="font: 40px Ahem">x</p>
      <script>end(document.fonts.status + ' ' + document.fonts.check('40px Ahem'));</script>`,
  };
  // the font as far from the page as a real server's is, which the page's
  // script does not wait for
  const outcomes = await runTests(
    ['measure.html'],
    pages,
    120000,
    {},
    {
      'fonts/Ahem.ttf': 300,
    },
  );
  assert.deepEqual(
    outcomes.flatMap((o) => (o.subtests ?? []).map((s) => s.name)),
    ['loaded true'],
  );
});
