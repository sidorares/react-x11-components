// Tree-shaking is a contract this package makes, so it is a test rather
// than an intention. Two things are asserted, and the first is the one that
// actually breaks:
//
//  1. Importing the barrel for *no* exports leaves nothing behind. This is
//     what fails the moment a module does work at import time — a
//     registration hoisted into `src/index.ts`, a theme installed eagerly,
//     a feature probe — and it fails long before anyone notices their app
//     grew.
//  2. Naming one component does not drag in the others.
//
// The second is trivially true while there is one component and becomes a
// real guard the moment a second lands, which is why it is written as a
// loop over the manifest rather than a pair of hand-written assertions.
//
// These bundle `dist/`, not `src/`: what an app installs is the compiler's
// output, and TypeScript is perfectly capable of emitting something that
// does not shake — a downlevelled class, a namespace, an `enum`. `pretest`
// builds, so the artifact under test is always current.
import { test } from 'node:test';
import assert from 'node:assert';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync, readFileSync } from 'node:fs';
import * as esbuild from 'esbuild';

const ROOT = path.resolve(fileURLToPath(import.meta.url), '../..');

/**
 * One entry per component: an export to pull, the subpath it also lives at,
 * and a string only that component's modules contain. Good markers are data
 * rather than identifiers — an element name, an aria-label, a D-Bus name —
 * because data survives minification and identifiers do not.
 */
const COMPONENTS = [
  { exportName: 'ChartContainer', dir: 'charts', marker: 'chartplot' },
  // The QML engine's marker is the unknown-type error only its registry
  // throws.
  { exportName: 'QmlView', dir: 'qml', marker: 'Unknown QML type' },
  { exportName: 'CodeEditor', dir: 'code-editor', marker: 'codeeditor' },
  // The month grid is `src/internal/calendar/`'s, which `<Html>` draws a
  // date input's picker with, so `<Calendar>` has no string of its own:
  // `<DatePicker>`'s prompt is the one only `src/calendar/` writes.
  { exportName: 'DatePicker', dir: 'calendar', marker: 'Pick a date' },
  // `<Markdown>`, `<Code>` and `<CodeEditor>` share `src/richtext/` and
  // `src/code-language/`, so their markers name what is theirs alone: the
  // warning only `<Markdown>`'s expression evaluator writes (its parser is
  // shared with the rich text editor now, from `src/internal/markdown/`, so
  // the autolink scheme it writes is no longer one component's), and the
  // gutter label only the code block draws.
  {
    exportName: 'Markdown',
    dir: 'markdown',
    marker: 'markdown expression did not evaluate',
  },
  // `<Code>`'s marker is its accessible name *as an attribute*: the rich
  // text editor's toolbar has a "Code block" button too, whose name is a
  // `title` until it is drawn — so the string alone no longer says whose
  // module is in the bundle, and the pair does.
  { exportName: 'Code', dir: 'code', marker: '"aria-label":"Code block"' },
  // `<TerminalOutput>` shares `src/richtext/` and `src/codeblock/` with the
  // two above and shares nothing at all with `<Terminal>` — the name is the
  // only thing the two terminals have in common — so its marker is the label
  // only it writes.
  {
    exportName: 'TerminalOutput',
    dir: 'terminal-output',
    marker: 'Terminal output',
  },
  // `<Terminal>` and `<MediaPlayer>` share `src/embed/`, so their markers name
  // what is theirs alone: an X resource only the xterm adapter writes, and the
  // flag only mpv is given.
  { exportName: 'Terminal', dir: 'terminal', marker: 'XTerm*color' },
  {
    exportName: 'MediaPlayer',
    dir: 'media-player',
    marker: '--input-ipc-server=',
  },
  // `<TrayHost>` shares `<foreign>` with the two above but none of their
  // modules, so its marker is the atom nothing else in the package names.
  { exportName: 'TrayHost', dir: 'tray-host', marker: '_NET_SYSTEM_TRAY_S' },
  // `<Tree>` shares core's chevron with `<Calendar>` but no module here; the
  // marker is its role *as a prop*: `<Html>` names every ARIA role in the
  // table it computes roles from, `treeitem` among them, and writes none of
  // them on a node.
  { exportName: 'Tree', dir: 'tree', marker: 'role:"treeitem"' },
  // the element name rather than `flow`, which "overflow" contains
  { exportName: 'Flow', dir: 'flow', marker: 'flowgraph' },
  // `<Map>` shares nothing with anything here; the element name is a string
  // no other module writes.
  { exportName: 'Map', dir: 'maps', marker: 'mapview' },
  // `<Map3D>` is the tilted-camera sibling of `<Map>` and shares nothing with it; its shader error is a
  // string only it writes.
  { exportName: 'Map3D', dir: 'map3d', marker: 'map3d shader' },
  // `<Formula>` reaches katex only through a dynamic import, so the marker
  // is a face name only its own font table writes
  { exportName: 'Formula', dir: 'formula', marker: 'KaTeX_Size4' },
  // `<Mermaid>` reaches ondine only through a dynamic import, so the marker
  // is the theme property its palette mapping alone writes
  { exportName: 'Mermaid', dir: 'mermaid', marker: '--ondine-muted' },
  // The element's name: PDFium's thread is reached by a URL and a dynamic
  // import, so nothing of it is in any entry chunk.
  { exportName: 'Pdf', dir: 'pdf', marker: 'pdfview' },
  // `<Html>` shares `src/richtext/`'s run decorations and `src/internal/`'s
  // code-point helpers with `<Markdown>` and `<Code>`, so its marker is a
  // string only its user-agent stylesheet writes.
  { exportName: 'Html', dir: 'html', marker: 'table-header-group' },
  // `<Timeline>` is box-and-text composition and shares nothing at all, which
  // leaves it short of a marker: the export pulled is the *item* rather than
  // the root, because the root shakes so well that nothing distinctive
  // survives it, and the string is the guard message rather than the item's
  // `listitem` role — `<Flow>` gives its scene items that role too.
  {
    exportName: 'TimelineItem',
    dir: 'timeline',
    marker: 'inside a <Timeline>',
  },
  // `<Tabs>` is box-and-text composition like `<Timeline>`; the marker is
  // the `tablist` role as a prop, which nothing else in this package writes
  // on a node (`<Html>`'s role table names it, as `<Tree>`'s says).
  { exportName: 'TabsList', dir: 'tabs', marker: 'role:"tablist"' },
  // `<Table>` shares the internal height index with `<Tree>`
  // (src/internal/ — shared code, not a component import); the role as a
  // prop is the one string only the table writes (`<Html>`'s role table
  // names it, as `<Tree>`'s says), and this loop is what proves the sharing
  // keeps the two bundles separate.
  { exportName: 'Table', dir: 'table', marker: 'role:"columnheader"' },
  // `<ReorderList>` is box-and-popup composition over core's drag and drop
  // and shares nothing here; the marker is the payload type only it offers.
  {
    exportName: 'ReorderList',
    dir: 'reorder',
    marker: 'application/x-react-x11-reorder',
  },
  // `<RichTextEditor>` is the one component not in the barrel — its index.ts
  // says why (ProseMirror's DOM-typed declarations) — so it is pulled from
  // its subpath. It shares the markdown parser with `<Markdown>` and the
  // `<richtext>` element with three others; its root element's name is its
  // alone.
  {
    exportName: 'RichTextEditor',
    dir: 'rich-text-editor',
    marker: 'richeditor',
    from: './dist/rich-text-editor/index.js',
  },
];

async function bundle(contents: string): Promise<string> {
  const result = await esbuild.build({
    stdin: { contents, resolveDir: ROOT, sourcefile: 'entry.js', loader: 'js' },
    bundle: true,
    format: 'esm',
    write: false,
    minify: true,
    treeShaking: true,
    // peers: an app already has these, and what is under test is our code.
    // `ical.js` and `@lezer/highlight` are optional (the app installs them
    // or does not), each reached through a dynamic import — bundling a copy
    // here would measure their size rather than ours.
    external: [
      'react',
      'react-x11',
      'react-x11/*',
      'ical.js',
      '@lezer/highlight',
    ],
    logLevel: 'silent',
  });
  const [output] = result.outputFiles ?? [];
  assert.ok(output, 'esbuild wrote no output to read');
  return output.text;
}

test('the barrel has no side effects to keep', async () => {
  const out = await bundle("import './dist/index.js';\n");
  assert.strictEqual(
    out.trim(),
    '',
    'importing the package for nothing should leave nothing behind:\n' + out,
  );
});

test('naming one component does not pull in the others', async () => {
  for (const { exportName, marker, from } of COMPONENTS) {
    const out = await bundle(
      `import { ${exportName} } from '${from ?? './dist/index.js'}';\n` +
        `globalThis.__keep = ${exportName};\n`,
    );
    assert.ok(
      out.includes(marker),
      `${exportName} should survive its own import, marker "${marker}" not found`,
    );
    for (const other of COMPONENTS) {
      if (other.exportName === exportName) continue;
      assert.ok(
        !out.includes(other.marker),
        `importing ${exportName} dragged in ${other.exportName}`,
      );
    }
  }
});

/**
 * A language costs the languages it names, and markdown names them all:
 * a fence may be in any of them, so `markdown()` reaches the built-in
 * tags the way `<Code>` does. What must not happen is the nesting seam
 * reaching them — `streamLanguage` resolving a fence's name itself — which
 * would put every language in every bundle with a stream language in it.
 * The markers are the languages' names, which survive minification as data.
 */
test('a language bundles the languages it names, and nesting names none', async () => {
  const NAMES = ['markdown', 'javascript', 'sql', 'glsl', 'shell', 'css'];
  const cases: Array<[string, string, string[]]> = [
    ['streamLanguage, NESTED', './dist/code-language/index.js', []],
    ['javascript', './dist/code-language/index.js', ['javascript']],
    ['CodeEditor, sql', './dist/code-editor/index.js', ['sql']],
    ['CodeEditor', './dist/index.js', []],
    ['markdown', './dist/code-language/index.js', NAMES],
  ];
  for (const [names, from, want] of cases) {
    const out = await bundle(
      `import { ${names} } from '${from}';\n` +
        `globalThis.__keep = [${names}];\n`,
    );
    for (const name of NAMES) {
      assert.strictEqual(
        out.includes(`"${name}"`),
        want.includes(name),
        `importing ${names} ${want.includes(name) ? 'lost' : 'dragged in'} ${name}`,
      );
    }
  }
});

/**
 * The same bundle with code splitting on — what a real bundler does with a
 * dynamic `import()`. Returns every chunk, entry first.
 */
async function bundleChunks(
  contents: string,
): Promise<Array<{ path: string; text: string }>> {
  const result = await esbuild.build({
    stdin: { contents, resolveDir: ROOT, sourcefile: 'entry.js', loader: 'js' },
    bundle: true,
    format: 'esm',
    splitting: true,
    outdir: 'chunks',
    write: false,
    minify: true,
    treeShaking: true,
    external: [
      'react',
      'react-x11',
      'react-x11/*',
      'ical.js',
      '@lezer/highlight',
    ],
    logLevel: 'silent',
  });
  const files = (result.outputFiles ?? []).map((f) => ({
    path: f.path,
    text: f.text,
  }));
  assert.ok(files.length, 'esbuild wrote no output to read');
  // The entry first, which callers read as `chunks[0]`. esbuild names a
  // `stdin` entry `stdin.js` whatever its `sourcefile` says.
  const isEntry = (file: { path: string }): boolean =>
    path.basename(file.path) === 'stdin.js';
  assert.ok(files.some(isEntry), 'esbuild wrote no entry chunk');
  return files.sort((a, b) => Number(isEntry(b)) - Number(isEntry(a)));
}

/**
 * `<Terminal>` must not cost the emulator.
 *
 * The vt backend is a `registerElement` side effect plus `@xterm/headless` —
 * about 2 MB unpacked — behind a dynamic `import()` taken only when
 * `backend="vt"` is actually selected. Split, that is a chunk an XEmbed app
 * never fetches; unsplit, esbuild inlines it (which is the bundler's call,
 * not ours), so this is the split build, which is what any app that cares
 * about the size is doing anyway.
 */
test('the vt backend is a lazy chunk, not part of <Terminal>', async () => {
  const chunks = await bundleChunks(
    "import { Terminal } from './dist/terminal/index.js';\n" +
      'globalThis.__keep = Terminal;\n',
  );
  const [entry] = chunks;
  assert.ok(
    !entry.text.includes('vtterm'),
    'the terminal entry chunk should not contain the vt element',
  );
  assert.ok(
    chunks.slice(1).some((chunk) => chunk.text.includes('vtterm')),
    'and the vt element should still be reachable, in a chunk of its own',
  );
  assert.ok(
    chunks.some((chunk) => /xterm/i.test(chunk.path)),
    'the emulator core is its own chunk too',
  );
});

/**
 * `<Map>` must not cost the GL renderer.
 *
 * The GL renderer — its shaders, the bucket builder, the label atlas — is
 * brought in by dynamic `import()` when a map chooses it
 * (`src/maps/renderer.ts`). Split, that is a chunk an application drawing
 * every map through the retained renderer never fetches; a static import
 * anywhere under `<Map>` would put all of it into every bundle that names a
 * map. The markers are the pane element only the GL renderer registers, and
 * a word only its shaders write.
 *
 * The assertion is over the entry's static closure, not its own text: a
 * static import of `./gl/index.js` alongside the dynamic one leaves the entry
 * chunk clean — esbuild splits the renderer into a chunk both share — and
 * was checked to fail here only once the closure is what is searched.
 */
test('the GL map renderer is a lazy chunk, not part of <Map>', async () => {
  const chunks = await bundleChunks(
    "import { Map } from './dist/maps/index.js';\n" +
      'globalThis.__keep = Map;\n',
  );
  const eager = staticClosure(chunks);
  for (const marker of ['mapglpane', 'gl_FragColor']) {
    const holder = eager.find((chunk) => chunk.text.includes(marker));
    assert.ok(
      !holder,
      `loading <Map> should not load the GL renderer (${marker} is in ` +
        `${holder?.path.split('/').pop()}, which the entry imports statically)`,
    );
  }
  assert.ok(
    chunks.some((chunk) => chunk.text.includes('mapglpane')),
    'and the GL renderer should still be reachable, in a chunk of its own',
  );
});

/**
 * `<Html>` must not cost its script engine. A document runs scripts only
 * where `scripts` turns them on, and the engine — the `node:vm` context, a
 * DOM facade of twelve thousand lines, the canvas rasterizer, WebGL's
 * stand-in, the workers and the frames — is brought in by dynamic
 * `import()` then (`src/html/scripts/hook.ts`). The markers are a constant
 * only the engine reads and an entry only the facade defines.
 */
test('the script engine is a lazy chunk, not part of <Html>', async () => {
  const chunks = await bundleChunks(
    "import { Html } from './dist/html/index.js';\n" +
      'globalThis.__keep = Html;\n',
  );
  const eager = staticClosure(chunks);
  // the WebRTC facade and its host half are the engine's too
  for (const marker of ['DONT_CONTEXTIFY', '__becomeWorker', '__rtcSettled']) {
    const holder = eager.find((chunk) => chunk.text.includes(marker));
    assert.ok(
      !holder,
      `loading <Html> should not load the script engine (${marker} is in ` +
        `${holder?.path.split('/').pop()}, which the entry imports statically)`,
    );
  }
  assert.ok(
    chunks.some((chunk) => chunk.text.includes('__becomeWorker')),
    'and the engine should still be reachable, in a chunk of its own',
  );
});

/**
 * The legacy encodings' tables are a quarter of a megabyte, for documents
 * most applications never show: `encoding.ts` reaches them by a dynamic
 * `import()` where a document turns out to be in one, whether or not anything
 * runs its scripts. The marker is the start of gb18030's ranges, which a
 * minifier leaves as it is.
 */
test('the legacy encodings are a lazy chunk, part of neither <Html> nor HtmlNetwork', async () => {
  const chunks = await bundleChunks(
    "import { Html, HtmlNetwork } from './dist/html/index.js';\n" +
      'globalThis.__keep = [Html, new HtmlNetwork()];\n',
  );
  const marker = '0,128,36,165';
  const holder = staticClosure(chunks).find((chunk) =>
    chunk.text.includes(marker),
  );
  assert.ok(
    !holder,
    `loading <Html> should load no legacy encoding (the tables are in ` +
      `${holder?.path.split('/').pop()})`,
  );
  assert.ok(
    chunks.some((chunk) => chunk.text.includes(marker)),
    'and the tables should still be reachable, in a chunk of their own',
  );
});

test('the werift adapter is a lazy chunk, not part of HtmlNetwork', async () => {
  const chunks = await bundleChunks(
    "import { HtmlNetwork } from './dist/html/index.js';\n" +
      'globalThis.__keep = new HtmlNetwork().webRTC;\n',
  );
  const marker = 'werift is not installed';
  const holder = staticClosure(chunks).find((chunk) =>
    chunk.text.includes(marker),
  );
  assert.ok(
    !holder,
    `HtmlNetwork should load werift's adapter only with a page's first ` +
      `connection (it is in ${holder?.path.split('/').pop()})`,
  );
  assert.ok(
    chunks.some((chunk) => chunk.text.includes(marker)),
    'and the adapter should still be reachable, in a chunk of its own',
  );
});

/**
 * Every chunk the entry loads *statically*, the entry included — following
 * `import … from "./chunk"` and bare `import "./chunk"`, never `import()`.
 *
 * Checking the entry chunk's own text is not enough, and was found not to be
 * by putting a static import back: a module imported both statically and
 * dynamically is split into a chunk the two *share*, so the entry holds none
 * of its text and still pays for all of it. What the entry costs is its
 * static closure.
 */
function staticClosure(
  chunks: readonly { path: string; text: string }[],
): { path: string; text: string }[] {
  const byName = new Map(
    chunks.map((chunk) => [chunk.path.split('/').pop()!, chunk]),
  );
  const seen = new Set<string>();
  const out: { path: string; text: string }[] = [];
  const visit = (chunk: { path: string; text: string }): void => {
    const name = chunk.path.split('/').pop()!;
    if (seen.has(name)) return;
    seen.add(name);
    out.push(chunk);
    const imports = chunk.text.matchAll(
      /(?:from\s*|import\s*)["']\.\/([^"']+)["']/g,
    );
    for (const [, target] of imports) {
      const next = byName.get(target);
      if (next) visit(next);
    }
  };
  visit(chunks[0]);
  return out;
}

/**
 * `<Flow>` must not cost its GL renderer — the same arrangement as `<Map>`'s,
 * for the same reason: the shaders, the packer and the surface arrive by
 * dynamic `import()` when a pane asks for `renderer="gl"`
 * (`src/flow/index.ts`). The markers are a word only a shader writes and a
 * message only the GL module's linker throws.
 */
test('the GL flow renderer is a lazy chunk, not part of <Flow>', async () => {
  const chunks = await bundleChunks(
    "import { Flow } from './dist/flow/index.js';\n" +
      'globalThis.__keep = Flow;\n',
  );
  const eager = staticClosure(chunks);
  for (const marker of ['gl_FragColor', 'flow/gl: shader failed']) {
    const holder = eager.find((chunk) => chunk.text.includes(marker));
    assert.ok(
      !holder,
      `loading <Flow> should not load the GL renderer (${marker} is in ` +
        `${holder?.path.split('/').pop()}, which the entry imports statically)`,
    );
  }
  assert.ok(
    chunks.some((chunk) => chunk.text.includes('gl_FragColor')),
    'and the GL renderer should still be reachable, in a chunk of its own',
  );
});

test('each component is also importable on its own', async () => {
  for (const { exportName, dir } of COMPONENTS) {
    const subpath = `./dist/${dir}/index.js`;
    const out = await bundle(
      `import { ${exportName} } from '${subpath}';\n` +
        `globalThis.__keep = ${exportName};\n`,
    );
    assert.ok(out.length > 0, `${subpath} produced an empty bundle`);
  }
});

/**
 * A page's worker is a thread of its own, which loads every module the
 * thread's entry imports, whole: no bundler shakes what a `worker_threads`
 * entry imports, and V8 keeps each module's source for as long as the
 * thread lives. The renderer is the page's alone, and some 13 MB of each
 * thread were `<Html>`'s node, paint, layout and React, reached through the
 * script host for a clock, three DOM helpers and a WeakMap — and WPT's
 * `transfer-datachannel`, 45 workers none of which its page ends, ran past
 * the conformance run's memory limit. So this walks `dist`'s static imports
 * from the thread's entry, as Node loads them.
 */
test("a worker's thread loads none of the renderer", () => {
  const entry = path.join(ROOT, 'dist/html/scripts/worker-thread.js');
  const from = new Map<string, string | null>([[entry, null]]);
  const queue = [entry];
  while (queue.length) {
    const file = queue.shift()!;
    if (!existsSync(file)) continue;
    const text = readFileSync(file, 'utf8');
    for (const [, spec] of text.matchAll(
      /^(?:import|export)\s+(?!type\b)(?:[^'";]*?\sfrom\s+)?['"](\.[^'"]+)['"]/gm,
    )) {
      const next = path.resolve(path.dirname(file), spec);
      if (from.has(next)) continue;
      from.set(next, file);
      queue.push(next);
    }
  }
  const chain = (file: string): string => {
    const out: string[] = [];
    for (let at: string | null = file; at; at = from.get(at) ?? null) {
      out.unshift(path.relative(path.join(ROOT, 'dist/html'), at));
    }
    return out.join(' -> ');
  };
  for (const renderer of [
    'node.js',
    'index.js',
    'paint.js',
    'layout/block.js',
  ]) {
    const file = path.join(ROOT, 'dist/html', renderer);
    assert.ok(
      !from.has(file),
      `a worker's thread should not load ${renderer}: ${chain(file)}`,
    );
  }
});

/**
 * V8 fails a check, and ends the process, where a thread is stopped while a
 * module runs that waited for one with a top-level `await`: by `terminate()`,
 * or as the process exits, which stops a thread it does not hold open
 * wherever it is. CI had it as a test file ended with a spare worker thread
 * still loading. So a thread's entry alone may await. esbuild says where each
 * is as it refuses them in a CommonJS bundle, packages included; what is
 * imported with `import()` is a graph of its own.
 */
test('nothing a thread loads before its entry has a top-level await', async () => {
  const entries = [
    'html/scripts/worker-thread.js',
    'html/scripts/sync-fetch-thread.js',
    'html/media-codec-thread.js',
    'html/onnx-thread.js',
    'pdf/worker-thread.js',
    'maps/gl/build-worker.js',
  ].map((name) => path.join(ROOT, 'dist', name));
  for (const entry of entries) {
    assert.ok(existsSync(entry), entry);
    const result = await esbuild
      .build({
        entryPoints: [entry],
        bundle: true,
        write: false,
        platform: 'node',
        format: 'cjs',
        logLevel: 'silent',
        logLimit: 0,
        plugins: [
          {
            name: 'static-imports-alone',
            setup(build) {
              build.onResolve({ filter: /./ }, ({ kind, path: id }) =>
                kind === 'dynamic-import' ? { path: id, external: true } : null,
              );
            },
          },
        ],
      })
      .catch((failure: esbuild.BuildFailure) => failure);
    const awaits = result.errors.map(
      ({ text, location }) => `${location?.file}:${location?.line} ${text}`,
    );
    const own = path.relative(process.cwd(), entry);
    assert.deepEqual(
      awaits.filter((at) => !at.startsWith(`${own}:`)),
      [],
      `what ${own} imports`,
    );
  }
});
