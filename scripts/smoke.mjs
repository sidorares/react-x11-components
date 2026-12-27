// What the oldest Node the package supports is held to in CI, in place of the
// suite: every entry point of the built package imports, and a component and a
// document render to the in-process X server. Run after `npm run build`.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React from 'react';
import { cleanup, renderX11 } from 'react-x11/test';

const pkg = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
);

const entries = Object.keys(pkg.exports).filter(
  (key) => !key.endsWith('.json') && !key.includes('*'),
);
for (const key of entries) await import(pkg.name + key.slice(1));

const { Calendar } = await import('@react-x11/components/calendar');
const { Html } = await import('@react-x11/components/html');
const h = React.createElement;
const view = await renderX11(
  h(
    'window',
    { width: 640, height: 480 },
    h(Calendar, {}),
    h(Html, { source: '<h1>smoke</h1><p>on the oldest Node</p>' }),
  ),
);
assert.ok(view);
await cleanup();

console.log(`smoke: ${entries.length} entry points on ${process.version}`);
