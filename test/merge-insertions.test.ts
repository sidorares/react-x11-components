// `scripts/merge-insertions.mjs`, the merge driver test files use: run by a
// real `git merge` in a scratch repository, since what git hands a driver,
// and what it does with the answer, is the thing to hold.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DRIVER = fileURLToPath(
  new URL('../scripts/merge-insertions.mjs', import.meta.url),
);

/** Two branches off `base`, each writing its own version of `a.test.ts`,
 *  merged with the driver on: the file, and whether git stopped. */
function merge(
  base: string,
  ours: string,
  theirs: string,
): { text: string; clean: boolean } {
  const dir = mkdtempSync(path.join(tmpdir(), 'merge-insertions-'));
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: 'pipe' });
  try {
    git('init', '-q', '-b', 'main');
    git('config', 'user.email', 'test@example.test');
    git('config', 'user.name', 'test');
    git('config', 'commit.gpgsign', 'false');
    git('config', 'merge.insertions.driver', `node ${DRIVER} %O %A %B %L`);
    writeFileSync(
      path.join(dir, '.gitattributes'),
      '*.test.ts merge=insertions\n',
    );
    writeFileSync(path.join(dir, 'a.test.ts'), base);
    git('add', '.');
    git('commit', '-qm', 'base');
    git('checkout', '-qb', 'theirs');
    writeFileSync(path.join(dir, 'a.test.ts'), theirs);
    git('commit', '-qam', 'theirs');
    git('checkout', '-q', 'main');
    writeFileSync(path.join(dir, 'a.test.ts'), ours);
    git('commit', '-qam', 'ours');
    let clean = true;
    try {
      git('merge', '-q', '--no-edit', 'theirs');
    } catch {
      clean = false;
    }
    return { text: readFileSync(path.join(dir, 'a.test.ts'), 'utf8'), clean };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const BASE = `test('one', () => {
  ok(1);
});

test('two', () => {
  ok(2);
});
`;

const named = (name: string) =>
  `test('${name}', () => {\n  ok('${name}');\n});\n`;

test('two tests added at the end of a file are both kept, ours first', () => {
  const got = merge(BASE, `${BASE}\n${named('a')}`, `${BASE}\n${named('b')}`);
  assert.ok(got.clean);
  assert.equal(got.text, `${BASE}\n${named('a')}\n${named('b')}`);
});

test('two tests added after the same test are both kept', () => {
  const at = BASE.indexOf("test('two'");
  const add = (name: string) =>
    `${BASE.slice(0, at)}${named(name)}\n${BASE.slice(at)}`;
  const got = merge(BASE, add('a'), add('b'));
  assert.ok(got.clean);
  assert.ok(!got.text.includes('<<<<<<<'));
  assert.ok(got.text.indexOf("'a'") < got.text.indexOf("'b'"));
  assert.ok(got.text.indexOf("'b'") < got.text.indexOf("test('two'"));
});

test('changes in different places on the two sides are both kept', () => {
  // a merge with nothing in conflict: master changed one test, the branch
  // added another, and neither may be lost
  const got = merge(
    BASE,
    BASE.replace('ok(1)', 'ok(10)'),
    `${BASE}\n${named('b')}`,
  );
  assert.ok(got.clean);
  assert.equal(got.text, `${BASE.replace('ok(1)', 'ok(10)')}\n${named('b')}`);
});

test('the same lines added on both sides are kept once', () => {
  const both = `import { x } from './x.ts';\n${BASE}`;
  const got = merge(BASE, both, both);
  assert.ok(got.clean);
  assert.equal(got.text, both);
});

test('a line both sides changed is left in conflict', () => {
  const got = merge(
    BASE,
    BASE.replace('ok(1)', 'ok(10)'),
    BASE.replace('ok(1)', 'ok(11)'),
  );
  assert.ok(!got.clean);
  assert.match(got.text, /<<<<<<<[\s\S]*ok\(10\)[\s\S]*ok\(11\)[\s\S]*>>>>>>>/);
});

test('a file with both kinds keeps the insertions and leaves the change', () => {
  const got = merge(
    BASE,
    `${BASE.replace('ok(1)', 'ok(10)')}\n${named('a')}`,
    `${BASE.replace('ok(1)', 'ok(11)')}\n${named('b')}`,
  );
  assert.ok(!got.clean);
  assert.ok(got.text.includes(`${named('a')}\n${named('b')}`), got.text);
  assert.match(got.text, /<<<<<<<[\s\S]*ok\(10\)/);
});

test('a test both sides add, one beside a test of its own, is kept once', () => {
  // a branch stacked on a PR master has since squashed adds that PR's test
  // again, with its own after it
  const got = merge(
    BASE,
    `${BASE}\n${named('a')}`,
    `${BASE}\n${named('a')}\n${named('b')}`,
  );
  assert.ok(got.clean);
  assert.equal(got.text, `${BASE}\n${named('a')}\n${named('b')}`);
});

test('two insertions that name one test alike are left in conflict', () => {
  const got = merge(
    BASE,
    `${BASE}\n${named('a')}\n${named('b')}`,
    `${BASE}\n${named('c')}\n${named('a')}`,
  );
  assert.ok(!got.clean);
  assert.ok(got.text.includes('<<<<<<<'));
});
