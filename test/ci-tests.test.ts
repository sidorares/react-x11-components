// What CI runs for a change: `scripts/ci-tests.ts`, which a PR's test job is
// planned by. A wrong answer here is a PR whose tests never ran, so the cases
// are the ones the import graph is easiest to get wrong.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { affected, shards, testFiles } from '../scripts/ci-tests.js';

function list(changed: string[]): string[] {
  const got = affected(changed);
  assert.notEqual(got, 'all', `${changed.join(' ')} ran everything`);
  return got as string[];
}

test('what is not code, or is the build, runs everything', () => {
  for (const file of [
    'package.json',
    'package-lock.json',
    'tsconfig.json',
    '.github/workflows/ci.yml',
    'src/index.ts',
  ]) {
    assert.equal(affected([file]), 'all', file);
  }
});

test('docs run the docs test alone, and the site nothing', () => {
  assert.deepEqual(list(['docs/components/maps.md']), ['test/docs.test.ts']);
  assert.deepEqual(list(['website/docusaurus.config.ts']), []);
});

test('a component reaches its own tests through the barrel, and no others', () => {
  const got = list(['src/maps/proj.ts']);
  assert.ok(got.includes('test/maps.test.ts'));
  assert.ok(got.includes('test/treeshake.test.ts'), 'the package tests run');
  assert.ok(!got.some((f) => f.startsWith('test/html/')), got.join(' '));
  assert.ok(!got.includes('test/calendar.test.ts'), got.join(' '));
});

test('names destructured from an import() of the barrel are its own', () => {
  // test/terminal-output.test.ts reads `parseAnsi` this way
  assert.ok(
    !list(['src/maps/proj.ts']).includes('test/terminal-output.test.ts'),
  );
  assert.ok(
    list(['src/ansi/index.ts']).includes('test/terminal-output.test.ts'),
  );
});

test('a thread entry is reached from what starts it', () => {
  const got = list(['src/html/scripts/worker-thread.ts']);
  assert.ok(got.includes('test/html/scripts.test.ts'), got.join(' '));
});

test('a test helper reaches the tests that import it', () => {
  const got = list(['test/html/harness.ts']);
  assert.ok(got.includes('test/html/flex.test.ts'));
  assert.ok(!got.includes('test/maps.test.ts'));
});

test('shards hold every file once, and none is empty', () => {
  const files = testFiles();
  const split = shards(files);
  assert.ok(split.length > 1);
  assert.ok(split.every((s) => s.length > 0));
  assert.deepEqual(split.flat().sort(), [...files].sort());
  assert.deepEqual(shards(['test/docs.test.ts']), [['test/docs.test.ts']]);
});
