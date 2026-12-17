# code-language

```ts
import {
  codeRuns,
  CodeRunCache,
  languageForTag,
  tokenizeText,
  streamLanguage,
  sql,
} from '@react-x11/components/code-language';
```

The language seam: tokenizers, the token vocabulary, the built-in languages,
the token palettes and the static-highlighting helpers.
[`<CodeEditor>`](code-editor.md), [`<Code>`](code.md) and
[`<Markdown>`](markdown.md)'s fenced blocks all stand on this.

It **registers nothing** and has no side effect at import time. Importing a
language costs exactly that language.

## The seam

```ts
interface Language {
  name: string;
  data?: LanguageData;
  createTokenizer(host: TokenizerHost): Tokenizer;
}
```

A named **factory** for tokenizers, not a tokenizer: each editor gets its own,
built against a `TokenizerHost` that hands it the document's lines. A
`Tokenizer` is line-state shaped — handed a line and the state the previous
line ended in, it returns that line's tokens and the state it ends in. That
shape is deliberate: it is CodeMirror 5's, it is TextMate's, and it is what
makes a single-line edit re-tokenize one line instead of the document.
`LineEdit` is how the editor tells the tokenizer what changed, so cached
state below the edit survives.

`LanguageData` is the small bag of facts the editor's own verbs read:

```ts
interface LanguageData {
  lineComment?: string; // '--', '#', '//' — enables Ctrl+/
  wordChars?: string; // extra word characters for double-click and Ctrl+arrow
  completions?: readonly string[]; // words for keywordCompletionSource
  indentAfter?: RegExp; // indent one unit deeper after a matching line
}
```

## Built-in languages

Zero dependencies, hand-written stream tokenizers. Each factory returns the
same `Language` for the same options, so `language={sql()}` written inline
costs nothing on a re-render. A new language object means a new tokenizer
and every line in view laid out again, and a controlled editor re-renders
on every keystroke.

```ts
sql(options?); // SqlOptions — dialect keywords, schema-aware
shell();
glsl();
javascript(options?); // JavascriptOptions — { typescript: true } for TS
json();
css(); // nesting and custom properties included
markdown(options?); // MarkdownOptions — fences highlighted in their language
```

**`markdown()`** is CommonMark's blocks and GFM's inlines, and each fenced
code block's body highlighted in the fence's language — the worked example
of [nesting](#nesting-one-language-in-another). A fence tag is resolved the
way `<Code>` resolves it, so the source in an editor and the block rendered
beside it agree: `options.resolveLanguage(tag)` first, then the built-in
tags (`jsx`, `tsx`, `ts`, `sh`, `bash`, `css`, `json`, `sql`, `glsl`, `md`,
…). A tag nothing knows is plain code, one `monospace` token a line. A
language that cannot tokenize a line at a time — `hljsLanguage`,
`lezerLanguage` — cannot be nested, so a `resolveLanguage` that answers one
gives way to the built-in language for the same tag where there is one.

What it paints: ATX and setext headings (`heading`), emphasis, strong and
strikethrough, code spans (`monospace`), links and images (`link`, `url`),
reference definitions and footnotes (`labelName`), autolinks and bare URLs,
block quotes (`quote`), list markers and task boxes, thematic breaks and
table delimiter rows (`meta`), HTML tags and comments, entities and escapes,
and YAML front matter on the first line. It is a line tokenizer, not a
CommonMark parser, and says so where that shows: emphasis or a link that
runs across a line break paints plain, an indented code block reads as a
paragraph, and a setext heading's text line paints plain until its
underline.

`markdown()` reaches every built-in language, as `<Code>` does: a fence may
be in any of them. `languageForTag('md')` and `languageForTag('markdown')`
are it, so `<Code lang="markdown">` highlights a markdown source with no
app code.

## Writing one

`streamLanguage(mode)` takes a CodeMirror-5-shaped `StreamMode` — a
`startState()` and a `token(stream, state)` — and is about fifty lines for a
real language. `StringStream` is the scanner it hands you.

```ts
const toml = streamLanguage({
  name: 'toml',
  startState: () => ({}),
  token(stream) {
    if (stream.match(/^#.*/)) return 'comment';
    if (stream.match(/^\[[^\]]*\]/)) return 'heading';
    stream.next();
    return null;
  },
});
```

Override `copyState` and `stateEquals` together when the state is not a flat
bag of primitives. `lineModeLanguage(mode)` is the layer underneath, for a
mode that tokenizes a whole line at once rather than through a stream.
`blankLine(state)` is called for an empty line, which `token` never sees —
where a mode ends what a blank line ends, a paragraph say.

**A line far past what has been tokenized is answered from a guess.** The
engine tokenizes lazily, from the last line it has a state for down to the
line it is asked about, and stops early where an edit's effect does. Asked
about a line more than a thousand lines past that point — the end of a file
opened a moment ago, or a line a search jumped to — it does not tokenize
everything in between. It runs that line from the nearest state within a
hundred lines above it, or else from the start state at the least indented
of those lines, which is taken to be at the top level. That is CodeMirror
5's answer to the same jump. The lines in between are then tokenized in the
background, 500 lines per turn of the event loop. Where that pass reaches a
guessed line with the state the guess assumed, it keeps the guessed lines
as they are; where it does not, it tokenizes them again and calls the
host's `invalidate(fromLine)`, and the editor repaints. On a freshly opened
50,000-line TypeScript file, jumping to the end went from 298 to 38 ms on
macOS and from 207 to 24 ms on XQuartz. A guess is wrong only when the line
sits inside something that opened more than a hundred lines above it, such
as a long comment or template string, and it stays wrong on screen until
the background pass arrives, a fraction of a second later.

## Nesting one language in another

A stream mode can hand a stretch of its text to another language — a
markdown fence's body, a `<style>` element's, an MDX `{…}` expression. Two
fields name the language, and `token` marks the text:

````ts
import {
  languageForTag,
  NESTED,
  streamLanguage,
} from '@react-x11/components/code-language';

const notes = streamLanguage<{ fence: string; lang: string }>({
  name: 'notes',
  startState: () => ({ fence: '', lang: '' }),
  token(stream, state) {
    if (state.fence && stream.sol()) {
      if (stream.match(/^\s*```\s*$/)) {
        state.fence = ''; // the close: the span is over
        return 'meta';
      }
      stream.skipToEnd(); // a line of the body: the fence's language's
      return NESTED;
    }
    const open = stream.match(/^```(\S*)/);
    if (open && open !== true) {
      state.fence = '```';
      state.lang = open[1];
      stream.skipToEnd();
      return 'meta';
    }
    stream.skipToEnd();
    return null;
  },
  // the language the span the state is in is written in, or null
  innerLanguage: (state) => (state.fence ? state.lang : null),
  // a name to a Language: the built-in tags, or a chain of your own
  resolveLanguage: languageForTag,
});
````

- **`innerLanguage(state)`** names the span by the mode's own state: a name,
  resolved by `resolveLanguage`, or a `Language` used as it is; `null`
  outside a span. It is the mode's state that says whether a span is open,
  so there is one record of it and nothing else to keep in step.
- **`NESTED`** is what `token` returns for text in the span, after consuming
  it. A fence's body is a line at a time; a stretch in the middle of a line
  is handed on as it stands, its tokens moved to where it is, and a span left
  open at the end of a line goes on into the next.
- **`resolveLanguage(name)`** turns a name into a `Language`, once per span.
  `languageForTag` is the built-in tags'; in front of it goes whatever an app
  resolves its own tags with, the same shape `<Code resolveLanguage>` takes.
  With none, every name paints as plain code.

The engine carries the inner language's state beside the mode's for as long
as `innerLanguage` names the same language, and drops it the moment it
answers `null` or another one. Both are copied and compared together, so the
editor's incremental re-tokenizing holds across a span: an edit inside a
fence re-tokenizes from the edit and stops where the states converge, which
is the fence's close at the latest — the lines past it keep their tokens.
Typing the closing fence ends the span on the lines after it, and taking it
away runs the span on, the same way. An empty line inside a span is the
inner language's too, so a template literal or a TextMate rule open across
it stays open.

**What can be nested is a language that tokenizes a line at a time**: every
built-in, anything `streamLanguage` or `lineModeLanguage` makes, and
`textMateLanguage`'s grammars — `tokenizesByLine(language)` says. Lezer and
highlight.js tokenize a whole document and cannot resume from a line. A span
in one of those, a name nothing resolves, and a resolver that throws each
paint as one `NESTED_FALLBACK` (`'monospace'`) token over the stretch, which
the built-in palettes leave plain; nothing throws. A language resolved later
— an app that loads a grammar on demand — is a new `Language` object for the
editor, which tokenizes again with it.

## Adapters to the grammar worlds

```ts
lezerLanguage({ name, parser }); // any @lezer/<lang> parser
textMateLanguage({ name, grammar }); // an initialized TextMate grammar
hljsLanguage({ hljs, name }); // highlight.js, by language name or alias
```

None of the three ships with this package — install the one you want.
TextMate grammars come through `vscode-textmate` or shiki's core; their
tokenizer is line-state shaped too, so it drops straight in.
`LezerParserLike`, `TextMateGrammarLike` and `HljsLike` are structural types,
so no version of any of those libraries is pinned by this package.

### highlight.js, for breadth

The built-in tokenizers cover the languages worth writing by hand.
`hljsLanguage` covers the rest — about thirty more in highlight.js's `common`
build, at an accuracy nobody wants to re-derive — which is what a document
full of arbitrary fences needs:

```ts
import hljs from 'highlight.js/lib/common';
import { hljsLanguage } from '@react-x11/components/code-language';

<Markdown resolveLanguage={(tag) => hljsLanguage({ hljs, name: tag })} />;
```

It returns `null` for a name this build of highlight.js does not know, which
is the answer `resolveLanguage` expects — the fence then falls through to the
built-ins and finally to plain text. The app picks the build: `lib/common`,
or `lib/core` plus its own registrations, or the full one.

highlight.js has no incremental mode, so the adapter highlights the whole
document and slices it per line, re-running on edit. That is right for a
fence, a `<Code>` block or a file of a few hundred lines, and wrong for a
megabyte under a caret — put a Lezer grammar behind `<CodeEditor>` there.

`scopeTypes` re-aims a scope (`{ attribute: 'variableName' }`), and `data`
supplies the `lineComment` and friends that highlight.js does not describe.

## Token palettes

```ts
LIGHT_TOKEN_STYLES;
DARK_TOKEN_STYLES;
TOKEN_FALLBACK; // the style an unknown token type gets
tokenStyleFor(type, styles);
autoTokenStyles(background); // picks the palette that will be legible
isDarkBackground(color);
```

`autoTokenStyles` is the one to reach for. Deciding from the actual
background rather than a light/dark flag is what makes a custom theme work
without declaring which it is.

A `TokenStyle` is a colour plus optional weight and italic; a `TokenStyles`
maps `TokenType` to one. The prose types — `heading`, `emphasis`, `strong`,
`link`, `url` — are Lezer's `classHighlighter`'s, styled by both palettes
(a heading bold, emphasis italic), so a Lezer markdown grammar paints as the
built-in one does. `quote` falls back to `comment`, and `monospace` — code
with no language — is left plain, as `<Code>` paints an unknown fence. Colours may be `'$token'` names, resolved against
the live theme by [`codeblock`](codeblock.md)'s `themeTokenResolver`.

## Static highlighting

```ts
languageForTag('tsx'); // the built-in registry, by fence tag ('md' too)
tokenizeText(source, language); // whole-document tokens, no editor involved
codeRuns(text, tag, opts); // straight to <richtext> runs
```

`codeRuns` is what `<Code>` and `<Markdown>` use, through
[`codeblock`](codeblock.md)'s `codeBlockRuns`. Its `CodeRunOptions` carries
the palette (`styles`), the plain-text `color` for gaps and unstyled tokens,
an optional `resolveToken` for `'$token'` colour names, an explicit
`language` that takes precedence over the tag, and a `resolveLanguage(tag)`
consulted before the built-in registry — the seam `hljsLanguage` goes
through. An empty `tag` with no `language` is how "do not highlight this" is
said.

**`CodeRunCache`** is `codeRuns` kept between calls, for a text that changes
a little at a time: a fence being streamed, a source being appended to.

```ts
const cache = new CodeRunCache(); // or new CodeRunCache((run) => decorated)
cache.runs(text, tag, opts); // as codeRuns; again for each new text
cache.dispose(); // an engine may keep timers
```

One tokenizer lives as long as the cache, is told which lines changed
through the same `edit()` [`<CodeEditor>`](code-editor.md) drives, and is
asked again only for those and the lines after them its state has to walk.
Every other line keeps the runs it had, the same objects. An appended line at
5,000 lines costs 2 ms where tokenizing afresh costs 39. The runs highlight
exactly as `codeRuns` does, cut a little differently: a line's runs never
reach into the next, and each newline is a run of its own. The optional
function decorates each run once, when it is made.
