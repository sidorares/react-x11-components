// Nesting one language in another, no display needed: a stream mode handing
// a stretch to a language it names (`innerLanguage`, `NESTED`), the inner
// state carried and dropped with the span, and the built-in markdown
// language that highlights a fenced code block in its fence's language.
// Held to oracles where there is one: a fence's body against the fence's
// language tokenizing the same text alone, and an edited document's tokens
// against a fresh tokenizer's for the final text.
import { test } from 'node:test';
import assert from 'node:assert';

import {
  codeRuns,
  css,
  javascript,
  languageForTag,
  LIGHT_TOKEN_STYLES,
  lineModeLanguage,
  markdown,
  NESTED,
  NESTED_FALLBACK,
  streamLanguage,
  tokenizesByLine,
  tokenizeText,
} from '../src/code-language/index.js';
import type {
  Language,
  LineEdit,
  Token,
  Tokenizer,
} from '../src/code-language/index.js';

const host = { invalidate: () => {} };

function fresh(language: Language, lines: readonly string[]): Token[][] {
  return tokenizeText(language, lines.join('\n')).map((t) => [...t]);
}

function typed(line: string, tokens: readonly Token[]): string[] {
  return tokens.map((t) => `${t.type}:${line.slice(t.from, t.to)}`);
}

/** The lines of `doc` between the fence that opens at `open` and its close. */
function body(lines: readonly string[], open: number): string[] {
  const out: string[] = [];
  for (let i = open + 1; i < lines.length; i++) {
    if (/^\s*(`{3,}|~{3,})\s*$/.test(lines[i])) break;
    out.push(lines[i]);
  }
  return out;
}

/** `[a, b)` becomes `text`, in place, and the edit the tokenizer is told. */
function replace(
  lines: string[],
  line: number,
  ch: number,
  toLine: number,
  toCh: number,
  text: string,
): LineEdit {
  const head = lines[line].slice(0, ch);
  const tail = lines[toLine].slice(toCh);
  const parts = text.split('\n');
  parts[0] = head + parts[0];
  parts[parts.length - 1] += tail;
  lines.splice(line, toLine - line + 1, ...parts);
  return { fromLine: line, removed: toLine - line + 1, inserted: parts.length };
}

function assertFresh(
  tok: Tokenizer,
  language: Language,
  lines: readonly string[],
  what: string,
): void {
  const want = fresh(language, lines);
  for (let i = 0; i < lines.length; i++) {
    assert.deepStrictEqual(
      [...tok.lineTokens(i)],
      want[i],
      `${what}: line ${i} ${JSON.stringify(lines[i])}`,
    );
  }
}

// --- the fence's body is its language's ------------------------------------

const FENCES: Record<string, string> = {
  jsx: `import { createRoot } from 'react-x11';
const s = \`template \${\`nested \${a}\`} end\`;
/* a block
   comment that runs on */
function App() {
  return <window title="x" width={320}><text>Hello</text></window>;
}`,
  tsx: `type P = { name: string };
export const C = ({ name }: P) => <box>{name}</box>;`,
  ts: `interface Shape<T> { kind: 'circle'; r: T }
enum E { A = 1, B }
const x = /re[/]gex/g;`,
  js: `const a = 'one\\
two';
let r = a / 2;`,
  bash: `echo "home is $HOME" 'single $NOT'
cat <<EOF
heredoc $var
EOF
if [ -f "$f" ]; then echo ok; fi`,
  sh: `x=$(ls | grep "a b") && echo \`date\``,
  css: `a { color: red; /* a
comment */ margin: 0 }
@media (min-width: 10px) { .b:hover { top: 1px } }`,
  json: `{
  "a": [true, false, null, -1.5e3],
  "b": { "c": "d" }
}`,
  sql: `SELECT a, 'it''s' FROM t /* a
block */ WHERE x = 1;`,
  glsl: `#version 330 core
uniform mat4 u_mvp; /* a
block */
void main() { gl_Position = u_mvp * vec4(1.0); }`,
};

for (const [tag, code] of Object.entries(FENCES)) {
  test(`markdown: a \`\`\`${tag} fence's body is tokenized as ${tag} tokenizes it alone`, () => {
    const doc = `# Title\n\nSome *text* and \`code\`.\n\n\`\`\`${tag}\n${code}\n\`\`\`\n\nAfter **it**.`;
    const lines = doc.split('\n');
    const open = lines.indexOf(`\`\`\`${tag}`);
    const tokens = fresh(markdown(), lines);
    const inner = languageForTag(tag);
    assert.ok(inner, `${tag} is a built-in tag`);
    const alone = fresh(inner, body(lines, open));
    assert.deepStrictEqual(
      tokens.slice(open + 1, open + 1 + alone.length),
      alone,
    );
    // the opening and closing lines are markdown's
    assert.deepStrictEqual(typed(lines[open], tokens[open]), [
      'meta:```',
      `labelName:${tag}`,
    ]);
    const close = open + 1 + alone.length;
    assert.deepStrictEqual(typed(lines[close], tokens[close]), ['meta:```']);
    // and what follows the fence is markdown again
    const after = lines.length - 1;
    assert.deepStrictEqual(typed(lines[after], tokens[after]), [
      'punctuation:**',
      'strong:it',
      'punctuation:**',
    ]);
  });
}

test('markdown: a fence in a list item, a tilde fence and an info string', () => {
  const lines = [
    '- a list item',
    '  ```ts title="x.ts"',
    '  const a: number = 1;',
    '  ```',
    '~~~~json',
    '{ "a": 1 }',
    '~~~', // too short to close a fence of four
    '~~~~',
    'text',
  ];
  const tokens = fresh(markdown(), lines);
  assert.deepStrictEqual(typed(lines[1], tokens[1]), [
    'meta:  ```',
    'labelName:ts',
  ]);
  assert.deepStrictEqual(
    tokens[2],
    fresh(javascript({ typescript: true }), [lines[2]])[0],
  );
  assert.deepStrictEqual(typed(lines[3], tokens[3]), ['meta:  ```']);
  assert.deepStrictEqual(typed(lines[5], tokens[5]), [
    'bracket:{',
    'propertyName:"a"',
    'punctuation::',
    'number:1',
    'bracket:}',
  ]);
  // `~~~` inside `~~~~` is json's to read, as an invalid character or three
  assert.ok(tokens[6].every((t) => t.type === 'invalid'));
  assert.deepStrictEqual(typed(lines[7], tokens[7]), ['meta:~~~~']);
  assert.deepStrictEqual(tokens[8], []);
});

// --- what nothing can tokenize ---------------------------------------------

test('markdown: an unknown fence language is one plain token per line', () => {
  const lines = ['```klingon', 'Qapla’ batlh', '', '  two words', '```', 'x'];
  const tokens = fresh(markdown(), lines);
  assert.deepStrictEqual(typed(lines[1], tokens[1]), [
    `${NESTED_FALLBACK}:Qapla’ batlh`,
  ]);
  assert.deepStrictEqual(tokens[2], [], 'an empty line has nothing to paint');
  assert.deepStrictEqual(typed(lines[3], tokens[3]), [
    `${NESTED_FALLBACK}:  two words`,
  ]);
  assert.deepStrictEqual(typed(lines[4], tokens[4]), ['meta:```']);
  // a fence with no tag is the same
  const bare = fresh(markdown(), ['```', 'a b c', '```']);
  assert.deepStrictEqual(typed('a b c', bare[1]), [`${NESTED_FALLBACK}:a b c`]);
  // and the built-in palettes leave it plain, as `<Code>` paints an unknown
  // fence
  assert.equal(LIGHT_TOKEN_STYLES[NESTED_FALLBACK], undefined);
});

/** A whole-document Language, as highlight.js's and Lezer's are. */
const wholeDocument: Language = {
  name: 'whole',
  createTokenizer: () => ({
    setLines() {},
    edit() {},
    lineTokens: () => [{ from: 0, to: 1, type: 'keyword' }],
  }),
};

test('a name nothing resolves, a resolver that throws and a whole-document language are each plain code', () => {
  const lines = ['>>> a', 'some code', '<<<', '>>> b', 'more', '<<<'];
  for (const resolveLanguage of [
    () => null,
    () => {
      throw new Error('not loaded yet');
    },
    () => wholeDocument,
  ]) {
    const lang = fenced(resolveLanguage);
    assert.equal(tokenizesByLine(wholeDocument), false);
    const tokens = fresh(lang, lines);
    assert.deepStrictEqual(typed(lines[1], tokens[1]), [
      `${NESTED_FALLBACK}:some code`,
    ]);
    assert.deepStrictEqual(typed(lines[4], tokens[4]), [
      `${NESTED_FALLBACK}:more`,
    ]);
  }
});

test('NESTED from a mode that names no inner language is plain code too', () => {
  const lang = streamLanguage<{ n: number }>({
    name: 'lonely',
    startState: () => ({ n: 0 }),
    token(stream) {
      stream.skipToEnd();
      return NESTED;
    },
  });
  assert.deepStrictEqual(fresh(lang, ['abc']), [
    [{ from: 0, to: 3, type: NESTED_FALLBACK }],
  ]);
});

// --- the seam, with a toy outer language ------------------------------------

interface FenceState {
  /** The open span's language name, `''` when closed; `'-'` for none. */
  lang: string;
}

/**
 * `>>> name` opens a span in the language `name`, `<<<` closes it; the
 * lines between are handed on whole. The shape an app's own markdown or
 * MDX mode takes the seam in.
 */
function fenced(
  resolveLanguage: (name: string) => Language | null = languageForTag,
): Language {
  return streamLanguage<FenceState>({
    name: 'fenced',
    startState: () => ({ lang: '' }),
    token(stream, state) {
      if (state.lang && stream.sol()) {
        if (stream.match(/^<<<\s*$/)) {
          state.lang = '';
          return 'meta';
        }
        stream.skipToEnd();
        return NESTED;
      }
      const open = stream.match(/^>>> *(\S*)\s*$/);
      if (open && typeof open !== 'boolean') {
        state.lang = open[1] || '-';
        return 'meta';
      }
      stream.skipToEnd();
      return null;
    },
    innerLanguage: (state) => state.lang || null,
    resolveLanguage,
  });
}

test('the inner language sees every line of its span, empty ones too, and starts again at the next span', () => {
  const seen: string[] = [];
  const counting = lineModeLanguage<{ n: number }>({
    name: 'counting',
    startState: () => ({ n: 0 }),
    runLine(text, state) {
      state.n++;
      seen.push(`${state.n}:${text}`);
      return text ? [{ from: 0, to: text.length, type: `line${state.n}` }] : [];
    },
  });
  const lang = fenced((name) => (name === 'c' ? counting : null));
  const lines = [
    '>>> c',
    'a',
    '',
    'b',
    '<<<',
    'outside',
    '>>> c',
    'again',
    '<<<',
  ];
  const tokens = fresh(lang, lines);
  assert.deepStrictEqual(seen, ['1:a', '2:', '3:b', '1:again']);
  assert.deepStrictEqual(typed(lines[3], tokens[3]), ['line3:b']);
  assert.deepStrictEqual(typed(lines[7], tokens[7]), ['line1:again']);
  assert.deepStrictEqual(typed(lines[5], tokens[5]), []);
});

test('a stretch in the middle of a line is tokenized in place', () => {
  // `{…}` is javascript, the rest of the line plain — MDX's expressions
  const lang = streamLanguage<{ open: boolean }>({
    name: 'braces',
    startState: () => ({ open: false }),
    token(stream, state) {
      if (state.open) {
        if (stream.eat('}')) {
          state.open = false;
          return 'punctuation';
        }
        stream.match(/^[^}]*/);
        return NESTED;
      }
      if (stream.eat('{')) {
        state.open = true;
        return 'punctuation';
      }
      stream.match(/^[^{]*/);
      return null;
    },
    innerLanguage: (state) => (state.open ? javascript() : null),
  });
  const line = 'Hi {user.name("x")} and {1 + 2} bye';
  const [tokens] = fresh(lang, [line]);
  assert.deepStrictEqual(typed(line, tokens), [
    'punctuation:{',
    'variableName:user',
    'function:.name',
    'bracket:(',
    'string:"x"',
    'bracket:)',
    'punctuation:}',
    'punctuation:{',
    'number:1',
    'operator:+',
    'number:2',
    'punctuation:}',
  ]);
  // a span left open at the end of a line goes on into the next
  const lines = ['a {`two', 'lines`} b'];
  const both = fresh(lang, lines);
  assert.deepStrictEqual(typed(lines[1], both[1]), [
    'string2:lines`',
    'punctuation:}',
  ]);
});

test('markdown: a fence inside a fence', () => {
  const lines = [
    '````md',
    '# Inner',
    '```js',
    'const inner = `a',
    'b`;',
    '```',
    '````',
    'after',
  ];
  const tokens = fresh(markdown(), lines);
  assert.deepStrictEqual(typed(lines[1], tokens[1]), ['heading:# Inner']);
  assert.deepStrictEqual(typed(lines[2], tokens[2]), [
    'meta:```',
    'labelName:js',
  ]);
  assert.deepStrictEqual(typed(lines[4], tokens[4]), [
    'string2:b`',
    'punctuation:;',
  ]);
  assert.deepStrictEqual(typed(lines[5], tokens[5]), ['meta:```']);
  assert.deepStrictEqual(typed(lines[6], tokens[6]), ['meta:````']);
  assert.deepStrictEqual(tokens[7], []);
});

// --- edits -----------------------------------------------------------------

const DOC = [
  '# Post',
  '',
  '```jsx',
  'const a = 1;',
  'const b = <box>{a}</box>;',
  'const c = 3;',
  '```',
  '',
  'Text *after* the fence.',
  '',
  '```css',
  'a { color: red }',
  '```',
  '',
  'The end.',
];

test('an edit inside a fence re-tokenizes from there, and stops at its close', () => {
  const lang = markdown();
  const lines = [...DOC];
  const tok = lang.createTokenizer(host);
  tok.setLines(lines);
  const before = lines.map((_, i) => tok.lineTokens(i));
  // open a block comment on the first line of the fence's body
  tok.edit(replace(lines, 3, 0, 3, 0, '/* '));
  assertFresh(tok, lang, lines, 'comment opened');
  assert.equal(typed(lines[4], tok.lineTokens(4))[0], `comment:${lines[4]}`);
  assert.equal(typed(lines[5], tok.lineTokens(5))[0], `comment:${lines[5]}`);
  // the fence closes over the open comment, and nothing after it changed:
  // the lines past the close keep the tokens they had, which is the inner
  // state let go of at the close
  for (let i = 6; i < lines.length; i++) {
    assert.strictEqual(tok.lineTokens(i), before[i], `line ${i} kept`);
  }
  // and closing the comment again takes it back
  tok.edit(replace(lines, 4, 0, 4, 0, '*/ '));
  assertFresh(tok, lang, lines, 'comment closed');
});

test('typing the closing fence ends the span, and taking it away runs it on', () => {
  const lang = markdown();
  const lines = [...DOC];
  const tok = lang.createTokenizer(host);
  tok.setLines(lines);
  lines.forEach((_, i) => tok.lineTokens(i));
  // take the jsx fence's close away: everything after it is jsx
  tok.edit(replace(lines, 6, 0, 6, 3, ''));
  assertFresh(tok, lang, lines, 'close taken away');
  assert.notDeepStrictEqual(
    typed(lines[8], tok.lineTokens(8)),
    ['punctuation:*', 'emphasis:after', 'punctuation:*'],
    'the text after it is code now',
  );
  // type it back a character at a time: only the third backtick closes
  for (let ch = 0; ch < 3; ch++) {
    tok.edit(replace(lines, 6, ch, 6, ch, '`'));
    assertFresh(tok, lang, lines, `backtick ${ch + 1}`);
  }
  assert.deepStrictEqual(typed(lines[8], tok.lineTokens(8)), [
    'punctuation:*',
    'emphasis:after',
    'punctuation:*',
  ]);
  // a fence opened above the first one: the old opener closes it, and the
  // old body is markdown
  tok.edit(replace(lines, 1, 0, 1, 0, '```ts'));
  assertFresh(tok, lang, lines, 'opened above');
  tok.edit(replace(lines, 1, 0, 1, 5, ''));
  assertFresh(tok, lang, lines, 'and taken away');
  // the fence's language changed in its opening line
  tok.edit(replace(lines, 2, 3, 2, 6, 'json'));
  assertFresh(tok, lang, lines, 'jsx to json');
  tok.edit(replace(lines, 2, 3, 2, 7, 'nope'));
  assertFresh(tok, lang, lines, 'json to an unknown tag');
});

// --- markdown's own tokens ---------------------------------------------------

test('markdown: blocks', () => {
  const lines = [
    '---',
    'title: "A post"',
    'draft: true # not yet',
    '---',
    '# Heading',
    'Setext',
    '======',
    '',
    '* * *',
    '> a quote with `code`',
    '- [x] done',
    '12. twelfth',
    '| a | b |',
    '|:--|--:|',
    '[ref]: https://example.com "Title"',
    '<!-- a',
    'comment --> and text',
  ];
  const tokens = fresh(markdown(), lines);
  const at = (i: number) => typed(lines[i], tokens[i]);
  assert.deepStrictEqual(at(0), ['meta:---']);
  assert.deepStrictEqual(at(1), [
    'propertyName:title',
    'punctuation::',
    'string:"A post"',
  ]);
  assert.deepStrictEqual(at(2), [
    'propertyName:draft',
    'punctuation::',
    'atom:true',
    'comment:# not yet',
  ]);
  assert.deepStrictEqual(at(3), ['meta:---']);
  assert.deepStrictEqual(at(4), ['heading:# Heading']);
  assert.deepStrictEqual(at(5), []);
  assert.deepStrictEqual(at(6), ['heading:======']);
  assert.deepStrictEqual(at(8), ['meta:* * *']);
  assert.deepStrictEqual(at(9), [
    'quote:> a quote with ',
    'punctuation:`',
    'monospace:code',
    'punctuation:`',
  ]);
  assert.deepStrictEqual(at(10), ['keyword:- ', 'atom:[x]']);
  assert.deepStrictEqual(at(11), ['keyword:12. ']);
  assert.deepStrictEqual(at(12), [
    'punctuation:|',
    'punctuation:|',
    'punctuation:|',
  ]);
  assert.deepStrictEqual(at(13), ['meta:|:--|--:|']);
  assert.deepStrictEqual(at(14), [
    'punctuation:[',
    'labelName:ref',
    'punctuation:]:',
    'url: https://example.com',
    'string: "Title"',
  ]);
  assert.deepStrictEqual(at(15), ['comment:<!-- a']);
  assert.deepStrictEqual(at(16), ['comment:comment -->']);
});

test('markdown: inlines', () => {
  const lines = [
    'Some *em*, **strong**, ***both***, _under_ and ~~gone~~.',
    'snake_case_word and 2 * 3 * 4 stay plain, as does a lone ` tick',
    'A [link `code`](https://x.y "t"), ![alt](a.png), [ref][r] and [^1].',
    'Auto <https://a.b>, bare https://c.d/e. and <a href="x">tag</a> &amp; \\*',
    '**a [b](c) d**',
  ];
  const tokens = fresh(markdown(), lines);
  const at = (i: number) =>
    typed(lines[i], tokens[i]).filter((t) => !t.endsWith(':'));
  assert.deepStrictEqual(at(0), [
    'punctuation:*',
    'emphasis:em',
    'punctuation:*',
    'punctuation:**',
    'strong:strong',
    'punctuation:**',
    'punctuation:***',
    'strong:both',
    'punctuation:***',
    'punctuation:_',
    'emphasis:under',
    'punctuation:_',
    'punctuation:~~',
    'punctuation:~~',
  ]);
  assert.deepStrictEqual(at(1), []);
  assert.deepStrictEqual(at(2), [
    'punctuation:[',
    'link:link ',
    'punctuation:`',
    'monospace:code',
    'punctuation:`](',
    'url:https://x.y',
    'string: "t"',
    'punctuation:)',
    'punctuation:![',
    'link:alt',
    'punctuation:](',
    'url:a.png',
    'punctuation:)',
    'punctuation:[',
    'link:ref',
    'punctuation:][',
    'labelName:r',
    'punctuation:]',
    'punctuation:[^',
    'labelName:1',
    'punctuation:]',
  ]);
  assert.deepStrictEqual(at(3), [
    'punctuation:<',
    'url:https://a.b',
    'punctuation:>',
    'url:https://c.d/e',
    'punctuation:<',
    'typeName:a',
    'propertyName:href',
    'operator:=',
    'string:"x"',
    'punctuation:>',
    'punctuation:</',
    'typeName:a',
    'punctuation:>',
    'escape:&amp;',
    'escape:\\*',
  ]);
  assert.deepStrictEqual(at(4), [
    'punctuation:**',
    'strong:a ',
    'punctuation:[',
    'link:b',
    'punctuation:](',
    'url:c',
    'punctuation:)',
    'strong: d',
    'punctuation:**',
  ]);
});

// --- where markdown comes from ------------------------------------------------

test('markdown is a built-in tag, one object per resolver, and <Code> highlights its fences', () => {
  assert.strictEqual(languageForTag('md'), markdown());
  assert.strictEqual(languageForTag('Markdown'), markdown());
  assert.strictEqual(markdown(), markdown());
  const resolve = (): Language | null => null;
  assert.strictEqual(
    markdown({ resolveLanguage: resolve }),
    markdown({ resolveLanguage: resolve }),
  );
  assert.notStrictEqual(markdown({ resolveLanguage: resolve }), markdown());
  assert.ok(tokenizesByLine(markdown()));
  assert.ok(tokenizesByLine(css()));

  const runs = codeRuns('# Hi\n\n```js\nconst a = 1;\n```', 'markdown', {
    styles: LIGHT_TOKEN_STYLES,
    color: '#000000',
  });
  const run = (text: string) => runs.find((r) => r.text === text);
  assert.equal(run('const')?.color, LIGHT_TOKEN_STYLES.keyword.color);
  assert.equal(run('# Hi')?.weight, 700);
});

test("markdown's resolveLanguage: an app's language first, a whole-document one gives way to a built-in", () => {
  const mine = streamLanguage<{ n: number }>({
    name: 'mine',
    startState: () => ({ n: 0 }),
    token(stream) {
      stream.skipToEnd();
      return 'atom';
    },
  });
  const lang = markdown({
    resolveLanguage: (tag) =>
      tag === 'mine'
        ? mine
        : tag === 'js' || tag === 'python'
          ? wholeDocument
          : null,
  });
  const lines = [
    '```mine',
    'x',
    '```',
    '```js',
    'const a = 1;',
    '```',
    '```python',
    'pass',
    '```',
  ];
  const tokens = fresh(lang, lines);
  assert.deepStrictEqual(typed(lines[1], tokens[1]), ['atom:x']);
  // highlight.js knows `js`, and cannot be nested: the built-in javascript can
  assert.deepStrictEqual(tokens[4], fresh(javascript(), [lines[4]])[0]);
  // and for a tag only highlight.js knows, the fence is plain code
  assert.deepStrictEqual(typed(lines[7], tokens[7]), [
    `${NESTED_FALLBACK}:pass`,
  ]);
});
