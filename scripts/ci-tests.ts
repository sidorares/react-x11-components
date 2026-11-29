/**
 * Which test files a change needs, and how they split into CI shards.
 *
 *   tsx scripts/ci-tests.ts plan --base <ref> [--nodes 20,26] [--all]
 *   tsx scripts/ci-tests.ts affected <changed file>...
 *
 * `plan` prints the GitHub Actions matrix the test job runs, one entry a
 * Node version and a shard, each with the files it runs, balanced by how
 * long each file took (`ci-test-times.json`). `affected` prints the test
 * files a list of changed paths reaches, which is what to read when a gate
 * looks wrong.
 *
 * A test file is affected where its import graph reaches a changed file.
 * The graph is read from the source with a regular expression rather than a
 * compiler, so it is cheap enough to run at the start of every CI run, and
 * it errs towards running more: anything it cannot place runs everything.
 * The `src/index` barrel is resolved name by name, since every component's
 * test imports it and it reaches every component. Pushes to master run the
 * whole suite whatever this says, which is what catches an edge it missed.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(import.meta.url), '../..');

/** Read each run's spec reporter durations back into this file to refresh
 *  it; a file it does not name is taken to cost `UNTIMED`. */
const TIMES = path.join(ROOT, 'scripts', 'ci-test-times.json');
const UNTIMED = 5;
/** A file's own startup — tsx, the harness — paid once per file. */
const STARTUP = 1.3;
/** Seconds of test time a shard is given before another is worth its
 *  npm ci and build: about four minutes on a runner's three workers. */
const SHARD_SECONDS = 720;
const MAX_SHARDS = 3;

/** Tests of the whole package rather than of what imports reach: the
 *  bundles of `dist/`, the exports map, and docs against `src/`. They run
 *  for any change to `src/`. */
const PACKAGE_TESTS = [
  'test/treeshake.test.ts',
  'test/package.test.ts',
  'test/docs.test.ts',
];

const rel = (file: string) =>
  path.relative(ROOT, file).split(path.sep).join('/');

function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.tsx?$/.test(name)) out.push(rel(full));
  }
  return out;
}

export function testFiles(): string[] {
  return [
    ...readdirSync(path.join(ROOT, 'test'))
      .filter((f) => f.endsWith('.test.ts'))
      .map((f) => `test/${f}`)
      .sort(),
    ...readdirSync(path.join(ROOT, 'test', 'html'))
      .filter((f) => f.endsWith('.test.ts'))
      .map((f) => `test/html/${f}`)
      .sort(),
  ];
}

const IMPORT =
  /(?:import|export)\s[^'";]*?from\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|^\s*import\s*['"]([^'"]+)['"]|new URL\(\s*['"](\.[^'"]+)['"]\s*,\s*import\.meta\.url|threadEntry\([^,]*import\.meta[^,]*,\s*['"]([^'"]+)['"]/gm;
const NAMED =
  /import\s+(?:type\s+)?\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]|\{([^{}]*)\}\s*=\s*await\s+import\(\s*['"]([^'"]+)['"]\s*\)/g;
const REEXPORT = /export\s+(?:type\s+)?\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/g;

function resolve(from: string, spec: string): string | null {
  if (!spec.startsWith('.')) return null;
  const base = path.posix.normalize(
    path.posix.join(path.posix.dirname(from), spec),
  );
  const stem = base.replace(/\.(js|ts|tsx|mjs)$/, '');
  for (const c of [base, `${stem}.ts`, `${stem}.tsx`, `${base}/index.ts`]) {
    if (existsSync(path.join(ROOT, c)) && statSync(path.join(ROOT, c)).isFile())
      return c;
  }
  return null;
}

const BARREL = 'src/index.ts';

/** Comments out, so a name list reads as names and a commented import is
 *  none. Strings keep what looks like a comment in them. */
function code(text: string): string {
  return text.replace(
    /'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,
    (m) => (m.startsWith('/') ? ' ' : m),
  );
}

export class Graph {
  private readonly edges = new Map<string, Set<string>>();
  private readonly barrel = new Map<string, string>();

  constructor() {
    const text = code(readFileSync(path.join(ROOT, BARREL), 'utf8'));
    for (const m of text.matchAll(REEXPORT)) {
      const target = resolve(BARREL, m[2]!);
      if (!target) continue;
      for (const part of m[1]!.split(',')) {
        const name = part
          .replace(/\btype\s+/, '')
          .trim()
          .split(/\s+as\s+/)
          .pop()!;
        if (name) this.barrel.set(name, target);
      }
    }
  }

  private depsOf(file: string): Set<string> {
    let out = this.edges.get(file);
    if (out) return out;
    out = new Set();
    this.edges.set(file, out);
    const text = code(readFileSync(path.join(ROOT, file), 'utf8'));
    for (const m of text.matchAll(IMPORT)) {
      const spec = m[1] ?? m[2] ?? m[3] ?? m[4] ?? (m[5] ? `./${m[5]}.ts` : '');
      const target = resolve(file, spec);
      if (target && target !== BARREL) out.add(target);
      else if (target === BARREL && file !== BARREL) {
        // a namespace or side-effect import of the barrel reaches all of it;
        // a list of names, static or destructured from `await import()`,
        // is read name by name below
        const listed =
          /^import\s+(?:type\s+)?\{/.test(m[0]) ||
          (m[2] !== undefined &&
            /\}\s*=\s*await\s*$/.test(text.slice(0, m.index)));
        if (!listed) out.add(BARREL);
      }
    }
    if (file !== BARREL) {
      for (const m of text.matchAll(NAMED)) {
        if (resolve(file, (m[2] ?? m[4])!) !== BARREL) continue;
        for (const part of (m[1] ?? m[3])!.split(',')) {
          const name = part
            .replace(/\btype\s+/, '')
            .trim()
            .split(/\s+as\s+|\s*:/)[0]!;
          if (!name) continue;
          const target = this.barrel.get(name);
          // a name the barrel does not list is one this cannot place
          out.add(target ?? BARREL);
        }
      }
    }
    return out;
  }

  /** Every file `file` reaches, itself included. */
  reach(file: string): Set<string> {
    const seen = new Set([file]);
    const stack = [file];
    while (stack.length) {
      for (const dep of this.depsOf(stack.pop()!)) {
        if (!seen.has(dep)) {
          seen.add(dep);
          stack.push(dep);
        }
      }
    }
    if (seen.has(BARREL))
      for (const f of walk(path.join(ROOT, 'src'))) seen.add(f);
    return seen;
  }
}

/** The test files a set of changed paths needs: `'all'`, or a list. */
export function affected(changed: string[]): 'all' | string[] {
  const tests = testFiles();
  const out = new Set<string>();
  const sources: string[] = [];
  for (const file of changed) {
    if (file.startsWith('website/')) continue;
    if (file.startsWith('docs/') || /^[^/]+\.md$/.test(file)) {
      out.add('test/docs.test.ts');
      continue;
    }
    if (file === 'scripts/ci-test-times.json') continue;
    const code = /\.tsx?$/.test(file);
    const place = /^(src|test|examples|scripts)\//.test(file);
    if (!code || !place) return 'all';
    if (file === BARREL) return 'all';
    if (!existsSync(path.join(ROOT, file))) {
      // removed: whatever imported it changed too, or fails to typecheck
      if (file.startsWith('src/')) PACKAGE_TESTS.forEach((t) => out.add(t));
      continue;
    }
    sources.push(file);
    if (file.startsWith('src/')) PACKAGE_TESTS.forEach((t) => out.add(t));
  }
  if (sources.length) {
    const graph = new Graph();
    const wanted = new Set(sources);
    for (const test of tests) {
      for (const f of graph.reach(test)) {
        if (wanted.has(f)) {
          out.add(test);
          break;
        }
      }
    }
  }
  return tests.filter((t) => out.has(t));
}

function times(): Record<string, number> {
  return existsSync(TIMES) ? JSON.parse(readFileSync(TIMES, 'utf8')) : {};
}

/** Longest first onto the least loaded shard. */
export function shards(files: string[], count?: number): string[][] {
  const known = times();
  const cost = (f: string) => (known[f] ?? UNTIMED) + STARTUP;
  const total = files.reduce((s, f) => s + cost(f), 0);
  const n = Math.max(
    1,
    Math.min(
      count ?? Math.ceil(total / SHARD_SECONDS),
      MAX_SHARDS,
      files.length,
    ),
  );
  const out = Array.from({ length: n }, () => ({
    load: 0,
    files: [] as string[],
  }));
  for (const f of [...files].sort((a, b) => cost(b) - cost(a))) {
    const least = out.reduce((a, b) => (b.load < a.load ? b : a));
    least.load += cost(f);
    least.files.push(f);
  }
  return out.map((s) => s.files.sort());
}

function changedSince(base: string): string[] {
  return execFileSync('git', ['diff', '--name-only', base, 'HEAD'], {
    cwd: ROOT,
    encoding: 'utf8',
  })
    .split('\n')
    .filter(Boolean);
}

function arg(name: string): string | undefined {
  const at = process.argv.indexOf(`--${name}`);
  return at < 0 ? undefined : process.argv[at + 1];
}

if (process.argv[1] && rel(process.argv[1]) === 'scripts/ci-tests.ts') {
  const command = process.argv[2];
  if (command === 'affected') {
    const got = affected(process.argv.slice(3));
    console.log(got === 'all' ? 'all' : got.join('\n'));
  } else if (command === 'plan') {
    const nodes = (arg('nodes') ?? '20,22,24,26').split(',');
    const base = arg('base');
    const picked =
      process.argv.includes('--all') || !base
        ? 'all'
        : affected(changedSince(base));
    const files = picked === 'all' ? testFiles() : picked;
    const include = files.length
      ? shards(files).flatMap((list, i, all) =>
          nodes.map((node) => ({
            node,
            shard: `${i + 1}/${all.length}`,
            files: list.join(' '),
          })),
        )
      : // one entry that runs nothing and passes, so a change no test reaches
        // reports a passing check rather than a skipped one
        [{ node: nodes[0]!, shard: 'none', files: '' }];
    const summary =
      picked === 'all'
        ? 'all test files'
        : `${files.length} of ${testFiles().length} test files`;
    console.error(
      `${summary}, ${files.length ? include.length / nodes.length : 0} shard(s) a Node version`,
    );
    console.log(JSON.stringify({ include }));
  } else {
    console.error(
      'usage: ci-tests.ts plan --base <ref> [--nodes 20,26] [--all] | affected <file>...',
    );
    process.exit(2);
  }
}
