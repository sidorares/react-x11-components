#!/usr/bin/env node
// A git merge driver for test files: where both sides only added lines at
// the same place, keep both, ours first; leave every other conflict as git
// would. Two PRs that each add a test after the same test, or at the end of
// a file, are the most common conflict in this repository, and neither side
// changed anything the other did.
//
// Installed by `npm run setup:git`, which runs
//
//   git config merge.insertions.name 'keep both sides of an insert/insert'
//   git config merge.insertions.driver 'node scripts/merge-insertions.mjs %O %A %B %L'
//
// and `.gitattributes` names the files. Without the config git ignores the
// attribute and merges as it always did. GitHub uses no merge driver, so a
// PR it calls conflicting still needs a local merge of master; this only
// makes that merge resolve itself.
//
// usage: merge-insertions.mjs <base> <ours> <theirs> [marker size]
// Writes the result over <ours>. Exits 0 when nothing is left in conflict.
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** What an insert against an insert comes to: one side where it holds the
 *  other, as when a branch stacked on a PR that master has since squashed
 *  adds that PR's test again beside its own; both, ours first, where the two
 *  name no test alike; and null, a conflict left for a person, where they
 *  do, since keeping both would run that test twice. */
function insertion(ours, theirs) {
  const holds = (outer, inner) => {
    for (let k = 0; k + inner.length <= outer.length; k += 1) {
      if (inner.every((l, j) => l === outer[k + j])) return true;
    }
    return false;
  };
  if (holds(ours, theirs)) return ours;
  if (holds(theirs, ours)) return theirs;
  const titles = (block) =>
    [
      ...block
        .join('\n')
        .matchAll(
          /\b(?:test|it|describe|suite)(?:\.\w+)?\(\s*(['"`])((?:\\.|(?!\1)[^\\])*)\1/g,
        ),
    ].map((m) => m[2]);
  const mine = new Set(titles(ours));
  if (titles(theirs).some((t) => mine.has(t))) return null;
  return [...ours, ...theirs];
}

export function resolveInsertions(text, size = 7) {
  const open = '<'.repeat(size);
  const mid = '|'.repeat(size);
  const sep = '='.repeat(size);
  const close = '>'.repeat(size);
  const lines = text.split('\n');
  const out = [];
  let left = 0;
  for (let i = 0; i < lines.length; i += 1) {
    if (!lines[i].startsWith(open)) {
      out.push(lines[i]);
      continue;
    }
    const at = (mark, from) => {
      for (let j = from; j < lines.length; j += 1)
        if (lines[j].startsWith(mark)) return j;
      return -1;
    };
    const m = at(mid, i + 1);
    const s = at(sep, m + 1);
    const c = at(close, s + 1);
    if (m < 0 || s < 0 || c < 0) {
      // not the diff3 shape this asked for: leave the rest as it is
      out.push(...lines.slice(i));
      left += 1;
      break;
    }
    const ours = lines.slice(i + 1, m);
    const base = lines.slice(m + 1, s);
    const theirs = lines.slice(s + 1, c);
    const kept = base.length === 0 ? insertion(ours, theirs) : null;
    if (kept) {
      out.push(...kept);
    } else {
      out.push(...lines.slice(i, c + 1));
      left += 1;
    }
    i = c;
  }
  return { text: out.join('\n'), left };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [base, ours, theirs, size = '7'] = process.argv.slice(2);
  const merged = spawnSync(
    'git',
    ['merge-file', '-p', '--diff3', '--marker-size', size, ours, base, theirs],
    { encoding: 'utf8', maxBuffer: 1 << 30 },
  );
  // `-p` writes the merge to stdout and leaves <ours> as it was, so a clean
  // merge has to be written too, or git keeps ours and drops theirs
  if (merged.status === 0) {
    writeFileSync(ours, merged.stdout);
    process.exit(0);
  }
  if (merged.status === null || merged.status < 0 || merged.stdout === '') {
    process.exit(1);
  }
  const { text, left } = resolveInsertions(merged.stdout, Number(size));
  writeFileSync(ours, text);
  process.exit(left ? 1 : 0);
}
