// Writes src/html/css/ready-made-counters.ts from the W3C's Ready-made
// Counter Styles, which CSS Counter Styles 3 (8) has every user agent define.
//
//   curl -L https://w3c.github.io/predefined-counter-styles/ -o styles.html
//   node scripts/counter-styles.mjs styles.html
//   npx prettier --write src/html/css/ready-made-counters.ts
//
// The document gives each style twice, by its script and in a list of them
// all at its end, and the last is taken. Its variants of a style with other
// punctuation (`bodo-dbl-paren`), which are for an author to copy and are in
// no list, are left out, as are the styles CSS Counter Styles defines itself.
//
// A style is a line of fields apart by U+0009, those at its end left out where
// they are empty: its name, system, symbols, suffix, prefix, range, fallback
// and negative. Symbols are run together where each is one character, `a…z`
// where those are one after another, and are apart by spaces otherwise.
import { readFileSync, writeFileSync } from 'node:fs';

const [file] = process.argv.slice(2);
if (!file) {
  console.error('usage: counter-styles.mjs <styles.html>');
  process.exit(2);
}
const ENTITIES = { lt: '<', gt: '>', quot: '"', amp: '&', apos: "'" };
const text = readFileSync(file, 'utf8')
  .replace(/<[^>]*>/g, '')
  .replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) =>
    hex || dec
      ? String.fromCodePoint(hex ? parseInt(hex, 16) : Number(dec))
      : (ENTITIES[name] ?? all),
  );

/** The styles `counter-styles.ts` has of its own. */
const OWN = new Set(
  (
    'decimal decimal-leading-zero arabic-indic armenian upper-armenian ' +
    'lower-armenian bengali cambodian khmer cjk-decimal devanagari georgian ' +
    'gujarati gurmukhi hebrew kannada lao malayalam mongolian myanmar oriya ' +
    'persian lower-roman upper-roman tamil telugu thai tibetan lower-alpha ' +
    'lower-latin upper-alpha upper-latin lower-greek hiragana hiragana-iroha ' +
    'katakana katakana-iroha disc circle square disclosure-open ' +
    'disclosure-closed cjk-earthly-branch cjk-heavenly-stem ' +
    'japanese-informal japanese-formal korean-hangul-formal ' +
    'korean-hanja-informal korean-hanja-formal simp-chinese-informal ' +
    'simp-chinese-formal trad-chinese-informal trad-chinese-formal ' +
    'ethiopic-numeric'
  ).split(' '),
);
const VARIANT = /-(?:paren|period|space|oblique|section)$/;

/** The strings of a descriptor's value, its escapes read, or null where one
 *  is of no character. */
function strings(value) {
  const out = [];
  let bad = false;
  const read = (s) =>
    s.replace(/\\([\da-f]{1,6})\s?|\\(.)/gis, (_, hex, c) => {
      if (!hex) return c;
      const code = parseInt(hex, 16);
      if (code <= 0x10ffff) return String.fromCodePoint(code);
      bad = true;
      return '';
    });
  for (const m of value.matchAll(
    /'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|(\S+)/gs,
  )) {
    const s = m[1] ?? m[2];
    if (s !== undefined) out.push(read(s));
    // an identifier, of escapes or as it is
    else out.push(read(m[3]));
  }
  return bad ? null : out;
}

function run(symbols) {
  const codes = symbols.map((s) => s.codePointAt(0));
  if (symbols.some((s, i) => s !== String.fromCodePoint(codes[i]))) {
    return symbols.length > 1 ? symbols.join(' ') : `${symbols[0]} `;
  }
  if (codes.length > 3 && codes.every((c, i) => c === codes[0] + i)) {
    return `${symbols[0]}…${symbols.at(-1)}`;
  }
  return symbols.join('');
}

const styles = new Map();
for (const [, name, block] of text.matchAll(
  /@counter-style\s+([\w-]+)\s*\{([^}]*)\}/g,
)) {
  if (OWN.has(name) || VARIANT.test(name)) continue;
  const said = {};
  for (const part of block.replace(/\/\*[^]*?\*\//g, '').split(';')) {
    const at = part.indexOf(':');
    if (at > 0) said[part.slice(0, at).trim()] = part.slice(at + 1).trim();
  }
  const one = (key) => (said[key] ? strings(said[key]) : ['']);
  let symbols = '';
  if (said['additive-symbols']) {
    symbols = said['additive-symbols']
      .split(',')
      .map((pair) => {
        const [weight, symbol] = pair.trim().split(/\s+/);
        return `${weight} ${strings(symbol)[0]}`;
      })
      .join(' ');
  } else if (said.symbols) {
    const list = strings(said.symbols);
    // a mistake in one copy: the other's stands
    if (!list) continue;
    symbols = run(list);
  }
  const fields = [
    name,
    said.system ?? 'symbolic',
    symbols,
    one('suffix')[0],
    one('prefix')[0],
    said.range ?? '',
    said.fallback ?? '',
    one('negative').join(' '),
  ];
  if (fields.some((f) => /[\t\n]/.test(f))) throw new Error(name);
  while (fields.at(-1) === '') fields.pop();
  styles.set(name, fields.join('\t'));
}

// marks, joiners and what no editor shows are written as escapes
const escaped = (line) =>
  line
    .replace(/[\\']/g, '\\$&')
    .replace(/\t/g, '\\t')
    .replace(
      /[\p{M}\p{Cf}\u00a0]/gu,
      (c) => `\\u{${c.codePointAt(0).toString(16)}}`,
    );

writeFileSync(
  new URL('../src/html/css/ready-made-counters.ts', import.meta.url),
  `// The W3C's Ready-made Counter Styles
// (https://w3c.github.io/predefined-counter-styles/), which CSS Counter
// Styles 3 (8) has every user agent define. Written by
// scripts/counter-styles.mjs, which says how a line is read; do not edit.
// counter-styles.ts reads them the first time a name that is none of its own
// is looked for, and each style as it is first asked for.

export const READY_MADE = [
${[...styles.values()].map((line) => `  '${escaped(line)}',`).join('\n')}
];
`,
);
console.log(`${styles.size} styles`);
