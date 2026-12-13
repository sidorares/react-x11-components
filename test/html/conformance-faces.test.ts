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
