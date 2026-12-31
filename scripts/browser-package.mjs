// Assembles `bradawl`, the example browser as an npm package of its own, in
// `packages/browser/dist/`, ready for `npm publish`.
//
// The template is `packages/browser/package.json`. Its version is the root's,
// and each `"*"` range is the root's range for that package, so there is one
// place a floor is written.
//
// It ends by checking what a run inside this repository cannot see, since
// everything is installed here: that each package the compiled code imports
// is declared, and that each file it names was compiled.
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire, isBuiltin } from 'node:module';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const source = join(root, 'packages/browser');
const out = join(source, 'dist');
const json = (path) => JSON.parse(readFileSync(path, 'utf8'));

rmSync(out, { recursive: true, force: true });
const require = createRequire(import.meta.url);
const typescript = require.resolve('typescript/package.json');
const tsc = join(dirname(typescript), json(typescript).bin.tsc);
execFileSync(process.execPath, [tsc, '-p', source], { stdio: 'inherit' });

const repo = json(join(root, 'package.json'));
const manifest = json(join(source, 'package.json'));
delete manifest.private;
manifest.version = repo.version;
const declared = new Set();
for (const field of [
  'dependencies',
  'optionalDependencies',
  'peerDependencies',
]) {
  for (const name of Object.keys(manifest[field])) {
    const range =
      repo.dependencies[name] ??
      repo.peerDependencies[name] ??
      repo.optionalDependencies[name];
    if (!range) throw new Error(`the root package.json has no range: ${name}`);
    manifest[field][name] = range;
    declared.add(name);
  }
}
writeFileSync(
  join(out, 'package.json'),
  `${JSON.stringify(manifest, null, 2)}\n`,
);
copyFileSync(join(source, 'bin.js'), join(out, 'bin.js'));
chmodSync(join(out, 'bin.js'), 0o755);
// the ranges in the README's commands are the ones the manifest declares
const ranges = {
  ...manifest.optionalDependencies,
  ...manifest.peerDependencies,
};
const readme = readFileSync(join(source, 'README.md'), 'utf8').replace(
  /"((?:@[\w.-]+\/)?[\w.-]+)@[^"]+"/g,
  (whole, name) => (ranges[name] ? `"${name}@${ranges[name]}"` : whole),
);
writeFileSync(join(out, 'README.md'), readme);
copyFileSync(join(root, 'LICENSE'), join(out, 'LICENSE'));

const problems = [];
const imports = [
  /^\s*(?:import|export)\s[^;'"]*?\bfrom\s*['"]([^'"]+)['"]/gm,
  /^\s*import\s*['"]([^'"]+)['"]/gm,
  /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g,
];
const files = readdirSync(join(out, 'lib'), { recursive: true }).filter(
  (name) => name.endsWith('.js'),
);
for (const name of files) {
  const file = join(out, 'lib', name);
  const code = readFileSync(file, 'utf8');
  const here = relative(out, file);
  for (const pattern of imports) {
    for (const [, specifier] of code.matchAll(pattern)) {
      // a path, a built-in, or a URL scheme of the code's own
      if (/^\.|:/.test(specifier) || isBuiltin(specifier)) continue;
      const parts = specifier.split('/');
      const pkg = parts.slice(0, specifier.startsWith('@') ? 2 : 1).join('/');
      if (!declared.has(pkg)) {
        problems.push(`${here} imports ${pkg}, which is not declared`);
      }
    }
  }
  // a file named by a string, for a thread or a pane to start from
  const named = [
    ...[...code.matchAll(/['"](\.\.?\/[\w./-]+\.js)['"]/g)].map((m) => m[1]),
    ...[...code.matchAll(/['"]([a-z][a-z-]*-thread)['"]/g)].map(
      (m) => `./${m[1]}.js`,
    ),
  ];
  for (const target of named) {
    if (!existsSync(join(dirname(file), target))) {
      problems.push(`${here} names ${target}, which was not compiled`);
    }
  }
}
if (problems.length) {
  console.error([...new Set(problems)].join('\n'));
  process.exit(1);
}
console.log(
  `${manifest.name}@${manifest.version}: ${files.length} files in ${relative(root, out)}/`,
);
