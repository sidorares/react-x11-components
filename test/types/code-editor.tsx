// Type-level test: the editor's props as a component, the raw element the
// module augmentation adds, and the language seam's shapes — including that
// an adapter for a foreign ecosystem typechecks with no dependency on it.
import { useRef } from 'react';

import {
  CodeEditor,
  DARK_TOKEN_STYLES,
  javascript,
  keywordCompletionSource,
  languageForTag,
  lezerLanguage,
  markdown,
  NESTED,
  sql,
  sqlCompletionSource,
  streamLanguage,
  textMateLanguage,
} from '../../src/index.js';
import type {
  CodeEditorEvent,
  CodeEditorHandle,
  CodeEditorScrollEvent,
  CompletionSource,
  Diagnostic,
  Language,
  Token,
} from '../../src/index.js';

const diagnostics: Diagnostic[] = [
  {
    from: { line: 0, ch: 2 },
    to: { line: 0, ch: 5 },
    severity: 'warning',
    message: 'hm',
  },
];

const mySource: CompletionSource = (ctx) =>
  ctx.word.text.length > 0
    ? { items: [{ label: 'thing', detail: 'mine', boost: 1 }] }
    : null;

export function AsComponent(): React.JSX.Element {
  const ref = useRef<CodeEditorHandle | null>(null);
  return (
    <box style={{ flexGrow: 1 }}>
      <CodeEditor
        ref={ref}
        language={sql({ hashComments: true })}
        defaultValue="select 1"
        onChange={(ev: CodeEditorEvent) => void ev.value.toUpperCase()}
        onSubmit={(ev) => void ev.selection.head.line}
        completionSources={[
          keywordCompletionSource(),
          sqlCompletionSource({ users: ['id'] }),
          mySource,
        ]}
        tokenStyles={DARK_TOKEN_STYLES}
        diagnostics={diagnostics}
        lineNumbers
        lineWrapping
        activeLine
        rows={8}
        tabSize={2}
        onKeyDown={(ev) => void ev.keysym}
        onScroll={(ev: CodeEditorScrollEvent) =>
          void (ev.firstVisibleLine + ev.scrollY / ev.contentHeight)
        }
        style={{ flexGrow: 1, fontSize: 14 }}
      />
    </box>
  );
}

// the scroll surface, in logical pixels
export function followScroll(handle: CodeEditorHandle): number {
  handle.scrollToLine(12, 'center');
  handle.scrollToLine(3);
  // @ts-expect-error — no such alignment
  handle.scrollToLine(3, 'bottom');
  // @ts-expect-error — read-only: scroll with scrollBy or scrollToLine
  handle.scrollTop = 4;
  // @ts-expect-error — read-only: the text's height is its rows'
  handle.scrollHeight = 4;
  const line: number = handle.lineAt(handle.scrollTop);
  const top: number = handle.lineTop(line + 0.5);
  return (
    handle.scrollTop +
    handle.scrollLeft +
    handle.firstVisibleLine +
    top / (handle.scrollHeight - handle.viewportHeight)
  );
}

// importing the component teaches JSX the raw element too
export const asElement = (
  <codeeditor
    defaultValue="x"
    language={javascript({ typescript: true })}
    lineWrapping={false}
    style={{ width: 200 }}
  />
);

// @ts-expect-error — a switch, not a width
export const wrapAt = <codeeditor defaultValue="x" lineWrapping={80} />;

// a custom language is a plain object — the seam is structural
export const custom: Language = streamLanguage<{ n: number }>({
  name: 'counting',
  startState: () => ({ n: 0 }),
  token(stream, state) {
    state.n++;
    stream.skipToEnd();
    return state.n % 2 ? 'comment' : null;
  },
});

// a language that hands a span to another: by name, or a Language
export const fenced: Language = streamLanguage<{ lang: string }>({
  name: 'fenced',
  startState: () => ({ lang: '' }),
  token(stream, state) {
    if (state.lang && stream.sol()) {
      stream.skipToEnd();
      return NESTED;
    }
    stream.skipToEnd();
    return 'meta';
  },
  innerLanguage: (state) => state.lang || null,
  resolveLanguage: languageForTag,
  blankLine(state) {
    state.lang = '';
  },
});

export const byLanguage: Language = streamLanguage<{ on: boolean }>({
  name: 'inline',
  startState: () => ({ on: false }),
  token: () => NESTED,
  innerLanguage: (state) => (state.on ? javascript({ jsx: true }) : null),
});

streamLanguage<{ n: number }>({
  name: 'wrong',
  startState: () => ({ n: 0 }),
  token: () => null,
  // @ts-expect-error a span is named by a string or a Language
  innerLanguage: (state) => state.n,
});

// markdown, with an app's own languages in front of the built-in tags
export const md = (
  <CodeEditor
    language={markdown({
      resolveLanguage: (tag) => (tag === 'q' ? sql() : null),
    })}
  />
);
export const plainMarkdown: Language = markdown();

// adapters typecheck against structural fakes — no @lezer/*, no
// vscode-textmate in the type graph
export const viaLezer = lezerLanguage({
  name: 'fake',
  parser: { parse: (input: string) => ({ input }) },
});

export const viaTextMate = textMateLanguage({
  name: 'fake',
  grammar: {
    tokenizeLine: (line: string) => ({
      tokens: [{ startIndex: 0, endIndex: line.length, scopes: ['comment'] }],
      ruleStack: { equals: () => true },
    }),
  },
});

export const token: Token = { from: 0, to: 1, type: 'keyword' };

// @ts-expect-error value is a string, not lines
export const wrongValue = <CodeEditor value={['a', 'b']} />;

// @ts-expect-error diagnostics take positions, not offsets
export const wrongDiag = <CodeEditor diagnostics={[{ from: 0, to: 3 }]} />;

// @ts-expect-error a code editor takes no children
export const withChildren = <CodeEditor>nope</CodeEditor>;
