// The file pickers of File System Access (`picked-files.ts`): what a page can
// reach of what the user picked, what it is told of where that is, and when it
// may change it.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { act, cleanup, fireEvent, renderX11, screen } from 'react-x11/test';
import type { DrawnNode } from 'react-x11';

import { Html, preloadHtmlScripts } from '../../src/html/index.js';
import type {
  HtmlPickedDirectory,
  HtmlPickedEntry,
  HtmlPickedFile,
  HtmlPickerRequest,
} from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { FsError, opfsOp } from '../../src/html/scripts/opfs.js';
import { PickedFiles } from '../../src/html/scripts/picked-files.js';
import { FONTS, h } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();
const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

const text = (s: string): Uint8Array => new TextEncoder().encode(s);
const ofBytes = (b: Uint8Array): string => new TextDecoder().decode(b);

/** A file in memory, which notes each write. */
function file(name: string, holds: string, wrote: string[] = []) {
  const made: HtmlPickedFile = {
    kind: 'file',
    name,
    read: async () => ({
      name,
      type: 'text/plain',
      lastModified: 5,
      bytes: text(holds),
    }),
    write: async (bytes) => {
      holds = ofBytes(bytes);
      wrote.push(`${name}=${holds}`);
    },
  };
  return made;
}
/** A directory in memory, which notes every name it is asked for. */
function dir(name: string, given: HtmlPickedEntry[], asked: string[] = []) {
  const held = new Map(given.map((e) => [e.name, e]));
  const made: HtmlPickedDirectory = {
    kind: 'directory',
    name,
    entries: async () => [...held.values()],
    get: async (n) => (asked.push(n), held.get(n) ?? null),
    create: async (n, kind) => {
      const entry = kind === 'file' ? file(n, '') : dir(n, []);
      held.set(n, entry);
      return entry;
    },
    remove: async (n) => void held.delete(n),
  };
  return made;
}

/** A page with a host that answers each picker in turn, pressed on. */
async function page(
  script: string,
  answers: (readonly HtmlPickedEntry[] | null)[] | null,
  mayWrite: () => boolean = () => true,
) {
  const logs: string[] = [];
  const requests: HtmlPickerRequest[] = [];
  await renderX11(
    h(Html, {
      source: `<!doctype html><body><p>text</p><script>
        const log = (...said) => console.log(said.join(' '));
        const name = (p) => p.then(() => 'fine', (e) => e.name);
        const pressed = (fn) => document.addEventListener('mouseup', fn);
        ${script}</script></body>`,
      partial: false,
      baseUrl: 'https://example.test/page.html',
      'data-testname': 'doc',
      scripts: {
        devices: answers
          ? {
              filePickers: {
                show: async (request) => {
                  requests.push(request);
                  return answers.shift() ?? null;
                },
                mayWrite: async () => mayWrite(),
              },
            }
          : {},
        log: (_level: string, said: string) => void logs.push(said),
      },
    }),
    FONTS ? { width: 300, height: 200, fonts: FONTS } : { backend: 'mock' },
  );
  const node = screen.getByTestName('doc') as DrawnNode;
  return {
    logs,
    requests,
    press: () =>
      act(async () => {
        fireEvent.mouseDown(node);
        fireEvent.mouseUp(node);
      }),
    async until(tag: string): Promise<string> {
      for (const end = Date.now() + 30_000; Date.now() < end;) {
        const found = logs.find((l) => l.startsWith(`${tag} `));
        if (found) return found.slice(tag.length + 1);
        await act(() => new Promise((r) => setTimeout(r, 5)));
      }
      return assert.fail(`no '${tag}' in ${JSON.stringify(logs)}`);
    },
  };
}

test('a page has no picker with no seam, and none opens without a press', async () => {
  const without = await page(
    `log('there', typeof showOpenFilePicker, typeof showSaveFilePicker, typeof showDirectoryPicker);`,
    null,
  );
  assert.equal(await without.until('there'), 'undefined undefined undefined');
  cleanup();
  const shown = await page(
    `(async () => {
      const said = [];
      for (const show of [showOpenFilePicker, showSaveFilePicker, showDirectoryPicker]) {
        said.push(await name(show()), await name(show({ id: 'a b' })), await name(show({ startIn: 'secrets' })));
      }
      said.push(await name(showOpenFilePicker({ types: [{ accept: { 'text/plain': ['.t/xt'] } }] })));
      said.push(await name(showOpenFilePicker({ types: [{ accept: { 'text/plain': '.txt' } }] })));
      log('said', said.join());
    })();`,
    [[file('a.txt', 'a')]],
  );
  const each = 'SecurityError,TypeError,TypeError';
  assert.equal(
    await shown.until('said'),
    `${each},${each},${each},TypeError,SecurityError`,
  );
  assert.equal(shown.requests.length, 0);
});

test('what the user picked is read, and written only once the host says so', async () => {
  const wrote: string[] = [];
  let answer = false;
  const shown = await page(
    `pressed(async () => {
      const [a] = await showOpenFilePicker({ types: [{ description: 'T', accept: { 'text/plain': ['.txt'] } }] });
      const f = await a.getFile();
      log('read', a.name, f.name, f.type, f.lastModified, f.size, await f.text());
      log('may', await a.queryPermission(), await a.queryPermission({ mode: 'readwrite' }),
        await name(a.createWritable()), await a.requestPermission({ mode: 'readwrite' }));
      const s = await showSaveFilePicker({ suggestedName: '../../etc/pass:wd' });
      const w = await s.createWritable({ keepExistingData: true });
      await w.seek(1); await w.write('XY');
      log('held', (await (await s.getFile()).text()));
      await w.close();
      log('now', (await (await s.getFile()).text()), await name(Promise.resolve().then(() => structuredClone(s))));
      log('gave up', await name(showOpenFilePicker()));
    });`,
    [[file('/home/me/a.txt', 'hello', wrote)], [file('s.txt', 'abcd', wrote)]],
    () => (answer ? true : ((answer = true), false)),
  );
  await shown.press();
  assert.equal(
    await shown.until('read'),
    'a.txt a.txt text/plain 5 5 hello',
    'its name alone, whatever the host called it',
  );
  assert.equal(
    await shown.until('may'),
    'granted prompt NotAllowedError denied',
  );
  assert.equal(await shown.until('held'), 'abcd', 'nothing until it closes');
  assert.equal(await shown.until('now'), 'aXYd DataCloneError');
  assert.equal(await shown.until('gave up'), 'AbortError');
  assert.deepEqual(wrote, ['s.txt=aXYd']);
  assert.equal(shown.requests[1].suggestedName, 'pass_wd');
});

test('a directory gives what is in it, and its private namesake nothing', async () => {
  const shown = await page(
    `pressed(async () => {
      const d = await showDirectoryPicker({ mode: 'readwrite' });
      const keys = []; for await (const k of d.keys()) keys.push(k);
      const sub = await d.getDirectoryHandle('sub');
      const b = await sub.getFileHandle('b.txt');
      log('in', d.name, keys.join(), await (await b.getFile()).text(), (await d.resolve(b)).join('/'),
        await sub.isSameEntry(await d.getDirectoryHandle('sub')));
      const own = await navigator.storage.getDirectory();
      log('own', await name(own.getDirectoryHandle('sub')), await own.resolve(b), await own.isSameEntry(d));
      await own.getFileHandle('a.txt', { create: true });
      const o = new FileSystemObserver(() => {});
      o.unobserve(d);
      log('seen', await name(o.observe(await d.getFileHandle('a.txt'))), await name(o.observe(d)));
      log('not', await name(d.getFileHandle('none')), await name(d.getFileHandle('sub')),
        await name(d.removeEntry('sub')), await name(d.getFileHandle('..')));
      const n = await sub.getFileHandle('new.txt', { create: true });
      const w = await n.createWritable(); await w.write('made'); await w.close();
      await d.removeEntry('a.txt');
      const left = []; for await (const [k] of d.entries()) left.push(k);
      log('left', left.join(), await (await n.getFile()).text());
    });`,
    [[dir('work', [file('a.txt', 'a'), dir('sub', [file('b.txt', 'b')])])]],
  );
  await shown.press();
  assert.equal(await shown.until('in'), 'work a.txt,sub b sub/b.txt true');
  assert.equal(await shown.until('own'), 'NotFoundError  false');
  // what was picked is not the private file system's entry of its path
  assert.equal(
    await shown.until('seen'),
    'NotSupportedError NotSupportedError',
  );
  assert.equal(
    await shown.until('not'),
    'NotFoundError TypeMismatchError InvalidModificationError TypeError',
  );
  assert.equal(await shown.until('left'), 'sub made');
});

nodeTest(
  'a page that talks its realm round reaches nothing it was not given, and hears no path',
  async () => {
    const asked: string[] = [];
    const wrote: string[] = [];
    let active = true;
    let yes = false;
    const broken = dir('broken', []);
    broken.entries = async () => {
      throw new Error("EACCES: permission denied, scandir '/Users/me/broken'");
    };
    const answers = [[dir('work', [file('a.txt', 'a', wrote), broken], asked)]];
    const made = (owner: string) =>
      new PickedFiles({
        pickers: () => ({
          show: async () => answers.shift() ?? null,
          mayWrite: async () => yes,
        }),
        activated: () => active,
        topOrigin: () => true,
        origin: () => 'https://a.test',
        owner: () => owner,
        told: (f) => f,
      });
    const picked = made('doc:1');
    const fails = async (what: string, given: unknown): Promise<string> => {
      const error = await picked.ask(what, given).then(
        () => assert.fail(`${what} went through`),
        (e: unknown) => e as FsError,
      );
      assert.ok(error instanceof FsError);
      assert.doesNotMatch(error.message, /Users|EACCES/);
      return error.kind;
    };
    await picked.ask('show', { kind: 'directory', mode: 'read' });
    for (const name of ['..', '.', '', '../x', 'a/b', 'a\\b', 'a\0b']) {
      assert.equal(
        await fails('get', { r: 0, p: [], name, option: 'file' }),
        'NotAllowedError',
      );
      assert.equal(
        await fails('file', { r: 0, p: [name, 'x'] }),
        'NotAllowedError',
      );
    }
    assert.deepEqual(asked, [], 'the host heard of none of them');
    assert.equal(await fails('file', { r: 1, p: [] }), 'NotFoundError');
    assert.equal(
      await fails('list', { r: 0, p: ['broken'] }),
      'NotReadableError',
    );
    // no write before a yes, whatever asks for it, and none with no press
    active = false;
    const a = { r: 0, p: ['a.txt'] };
    assert.equal(await fails('open', a), 'NotAllowedError');
    assert.equal(
      await fails('remove', { r: 0, p: [], name: 'a.txt' }),
      'NotAllowedError',
    );
    assert.equal(
      await fails('permission', { ...a, mode: 'readwrite', ask: true }),
      'SecurityError',
    );
    active = yes = true;
    const token = String(await picked.ask('open', a));
    // another document's, which guessed the token
    assert.throws(
      () => opfsOp('https://b.test', 'doc:2', 'wwrite', token, '0', 'eA=='),
      FsError,
    );
    opfsOp('https://a.test', 'doc:1', 'wwrite', token, '0', 'eA==');
    await picked.ask('close', { t: token });
    assert.deepEqual(wrote, ['a.txt=x']);
    assert.equal(await fails('close', { t: token }), 'InvalidStateError');
    // and nothing once the document has gone
    picked.dispose();
    assert.equal(await fails('file', a), 'NotFoundError');
  },
);
