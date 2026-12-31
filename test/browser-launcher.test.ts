// packages/browser/bin.js, what `npx bradawl` runs, over stand-ins for the
// browser and for react-x11's launcher, with the platform it is told of.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, before, test } from 'node:test';

let dir = '';
before(() => {
  dir = mkdtempSync(join(tmpdir(), 'bradawl-'));
  const put = (path: string, text: string) => {
    mkdirSync(join(dir, path, '..'), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  copyFileSync(resolve('packages/browser/bin.js'), join(dir, 'bin.js'));
  put('package.json', '{"type":"module","version":"1.2.3"}');
  put('lib/examples/browser/browser.js', "console.log('browser');");
  put(
    'node_modules/react-x11/package.json',
    '{"type":"module","exports":{"./cocoa-main":"./main.js"}}',
  );
  put(
    'node_modules/react-x11/main.js',
    "console.log('worker'); if (process.env.NO_BRIDGE) throw new Error('no bridge');",
  );
});
after(() => rmSync(dir, { recursive: true, force: true }));

function launch(
  platform: string,
  env: Record<string, string> = {},
  args: string[] = [],
) {
  // Node 24 is what the launcher asks for, and older ones run this suite
  const told = `
    Object.defineProperty(process, 'platform', { value: '${platform}' });
    Object.defineProperty(process, 'versions', {
      value: { ...process.versions, node: '24.0.0' },
    });`;
  const ran = spawnSync(
    process.execPath,
    [
      '--import',
      `data:text/javascript,${encodeURIComponent(told)}`,
      join(dir, 'bin.js'),
      ...args,
    ],
    {
      encoding: 'utf8',
      // told it is on Windows, Node names its compile cache as Windows would,
      // which is a relative path here
      cwd: dir,
      env: {
        ...process.env,
        REACT_X11_BACKEND: '',
        REACT_X11_THREADED: '',
        ...env,
      },
    },
  );
  assert.equal(ran.status, 0, ran.stderr);
  return ran.stdout.trim().split('\n');
}

test('the launcher moves the browser onto a worker on macOS, so a page is laid out while its window is resized', () => {
  assert.deepEqual(launch('darwin'), ['worker', 'browser']);
  assert.deepEqual(launch('darwin', { REACT_X11_BACKEND: 'cocoa' }), [
    'worker',
    'browser',
  ]);
});

test('and nowhere it would be wrong to', () => {
  assert.deepEqual(launch('linux'), ['browser']);
  assert.deepEqual(launch('win32'), ['browser']);
  assert.deepEqual(launch('darwin', { REACT_X11_THREADED: '0' }), ['browser']);
  assert.deepEqual(launch('darwin', { REACT_X11_BACKEND: 'x11' }), ['browser']);
  assert.deepEqual(launch('darwin', {}, ['--version']), ['1.2.3']);
});

test('and starts all the same with no AppKit bridge', () => {
  assert.deepEqual(launch('darwin', { NO_BRIDGE: '1' }), ['worker', 'browser']);
});
