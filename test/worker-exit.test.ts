// A thread kept for later holds no process open: the one `<Html scripts>`
// starts ahead of a page's next worker (`src/html/scripts/workers.ts`), and a
// GL map's build workers (`src/maps/gl/store.ts`). Node refs a worker again as
// it is given a listener for `message`, so one unref'd before that held an
// application open: for the thirty seconds a spare is kept, and for good under
// a map. Each case is a process of its own, which has to end by itself.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { SCRIPTS_CONTAINED } from '../src/html/scripts/engine.js';

// what each process imports, by its name in a string: said again for CI, which
// finds a change's tests by their imports (scripts/ci-tests.ts)
export type { PageWorkers } from '../src/html/scripts/workers.js';
export type { GlTileStore } from '../src/maps/gl/store.js';

const ROOT = new URL('..', import.meta.url).href;

/** What a process running `code` printed, and how long it went on after it
 *  said `idle`, in milliseconds: null where it had to be ended. */
function run(
  code: string,
  giveUp: number,
): Promise<{ out: string; after: number | null }> {
  const dir = mkdtempSync(join(tmpdir(), 'worker-exit-'));
  const entry = join(dir, 'main.mjs');
  writeFileSync(entry, code.replaceAll("import('./", `import('${ROOT}`));
  return new Promise<{ out: string; after: number | null }>(
    (resolve, reject) => {
      const child = spawn(
        process.execPath,
        [
          '--experimental-vm-modules',
          '--no-warnings',
          '--import',
          'tsx',
          // a file, since its threads have its flags, and `--eval` is not one a
          // thread of a file's takes
          entry,
        ],
        {
          cwd: fileURLToPath(ROOT),
          // react-x11 runs an application on a worker of its own on a Mac,
          // unless it is a test
          env: {
            ...process.env,
            NODE_ENV: 'test',
            NODE_TEST_CONTEXT: undefined,
          },
        },
      );
      let out = '';
      let idle = 0;
      let ended = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const heard = (chunk: Buffer) => {
        out += String(chunk);
        if (idle || !out.includes('idle')) return;
        idle = performance.now();
        timer = setTimeout(() => {
          ended = true;
          child.kill('SIGKILL');
        }, giveUp);
      };
      child.stdout.on('data', heard);
      child.stderr.on('data', heard);
      child.on('error', reject);
      child.on('exit', (code, signal) => {
        clearTimeout(timer);
        out += `[exited: ${code ?? signal}]`;
        resolve({ out, after: ended ? null : performance.now() - idle });
      });
    },
  ).finally(() => rmSync(dir, { recursive: true, force: true }));
}

/** A set of workers with nothing behind it, and a worker of it. */
const WORKERS = `
  const { PageWorkers } = await import('./src/html/scripts/workers.ts');
  let hear = () => {};
  const next = () => new Promise((resolve) => { hear = resolve; });
  const workers = new PageWorkers({
    fetch: async () => { throw new Error('no network'); },
    log() {}, letGo() {},
    error: (...said) => console.log('a worker failed', ...said),
    message: (id, data) => hear(data),
    userAgent: 'test', language: 'en-US',
  });
  const start = (source) => workers.start({
    url: 'https://example.test/w.js', type: 'classic', name: '',
    origin: 'https://example.test', source, secure: true, keySecrets: [],
  });
`;
/** Long enough for a slow runner to end a process with nothing to do, and
 *  short of the thirty seconds a spare is kept. */
const GIVE_UP = 15_000;

(SCRIPTS_CONTAINED ? test : test.skip)(
  'a process whose workers have ended ends too, though a thread is kept for the next, which it can still take',
  { timeout: 120_000 },
  async () => {
    const { out, after } = await run(
      `${WORKERS}
      let said = next();
      const first = start('postMessage(1)');
      await said;
      said = next();
      // the one kept is handed this worker, and holds the process while it is
      const second = start('setTimeout(() => postMessage(2), 300)');
      workers.end(first);
      await said;
      console.log('second answered');
      workers.end(second);
      console.log('idle');`,
      GIVE_UP,
    );
    assert.match(out, /second answered/, out);
    assert.notEqual(after, null, 'the process was still there');
  },
);

(SCRIPTS_CONTAINED ? test : test.skip)(
  'a process with a worker running goes on, in the thread kept for it as in one of its own',
  { timeout: 120_000 },
  async () => {
    // nothing awaits either worker: only the threads hold the process
    const { out, after } = await run(
      `${WORKERS}
      let heard = 0;
      hear = () => {
        heard += 1;
        if (heard === 1) {
          start('setTimeout(() => postMessage(2), 1500)');
          console.log('idle');
        } else {
          console.log('second answered');
          process.exit(0);
        }
      };
      start('postMessage(1)');`,
      GIVE_UP,
    );
    assert.match(out, /second answered/, out);
    assert.notEqual(after, null);
  },
);

test(
  "a GL map's idle build workers hold no process open",
  { timeout: 120_000 },
  async () => {
    const { out, after } = await run(
      // the built module: a build worker's entry is a file beside it
      `const { GlTileStore } = await import('./dist/maps/gl/store.js');
      await new Promise((resolve) => {
        const store = new GlTileStore({
          source: { id: 'none' },
          prepared: { layers: [] },
          onChange: resolve,
          workers: 2,
        });
        globalThis.kept = store;
      });
      console.log('threaded:', globalThis.kept.threaded);
      console.log('idle');`,
      5000,
    );
    assert.match(out, /threaded: true\nidle/, out);
    assert.notEqual(after, null, 'the process was still there');
  },
);
