// Markdown, as a stream mode — CommonMark's blocks and GFM's inlines, and a
// fenced code block's body highlighted in the fence's language.
//
// The fence is the reason this file is here: it is the worked example of
// nesting (`StreamMode.innerLanguage`). The opening line names the
// language, every line until the closing one is handed to it with
// `NESTED`, and the engine carries the inner language's state across those
// lines and drops it at the close. What a fence tag names is resolved the
// way `<Code>` resolves it — an app's `resolveLanguage` first, then the
// built-in tags — so the source and the rendered block beside it agree.
//
// The rest is an honest line tokenizer, not a CommonMark parser:
// - blocks: ATX and setext headings, thematic breaks, block quotes, list
//   markers and task boxes, fences, HTML comments, link reference
//   definitions, GFM table rows, and YAML front matter on the first line;
// - inlines, within one line: code spans, emphasis, strong, strikethrough,
//   links and images (inline and by reference), footnote references,
//   autolinks and bare URLs, HTML tags, entities and backslash escapes.
// The known losses are what needs a parse of more than one line: emphasis
// or a link that runs across a line break paints plain, an indented code
// block reads as a paragraph, and a setext heading's text line paints
// before its underline says it was one.
import { languageForTag } from '../registry.js';
import { NESTED, streamLanguage, tokenizesByLine } from '../stream.js';
import type { StringStream } from '../stream.js';
import type { Language } from '../types.js';

/**
 * The mode's cross-line state, flat so the engine's default copy/equals
 * apply. Nothing inline outlives its line: a stray `*` colours one line at
 * most.
 */
interface MarkdownState {
  /** The open fence's marker as written (```` ``` ````, `~~~~`), or `''`. */
  fence: string;
  /** The open fence's indent, which its closing line may not go far past. */
  fenceIndent: number;
  /** The open fence's language tag, `''` for none. */
  lang: string;
  /** Front matter: 0 before the first line, 1 while open, 2 past it. */
  front: number;
  /** Inside an HTML comment that has not closed. */
  comment: boolean;
  /** The line before was paragraph text — what a setext underline needs. */
  para: boolean;
}

// --- inlines ---------------------------------------------------------------

/** One stretch of a line's inline content, `[from, to)`. */
interface Seg {
  from: number;
  to: number;
  type: string | null;
  /** This stretch opens an HTML comment the line does not close. */
  opens?: boolean;
}

/** Add `[from, to)`, merged into the stretch before it where it can be, and
 *  with any gap before it plain: a line's stretches are handed out one
 *  after another, and one that does not start where the last ended is
 *  taken for a new line's. */
function push(out: Seg[], from: number, to: number, type: string | null) {
  if (to <= from) return;
  let last = out[out.length - 1];
  if (last && last.to < from) {
    push(out, last.to, from, null);
    last = out[out.length - 1];
  }
  if (last && last.to === from && last.type === type && !last.opens) {
    last.to = to;
  } else {
    out.push({ from, to, type });
  }
}

const PUNCTUATION = /[!-/:-@[-`{-~]/;
const SPACE = /\s/;
const ALNUM = /[\p{L}\p{N}]/u;

/** Where the backtick run of length `n` that closes a code span starts, or -1. */
function codeSpanEnd(text: string, from: number, to: number, n: number) {
  let i = from;
  while (i < to) {
    const at = text.indexOf('`', i);
    if (at < 0 || at >= to) return -1;
    let j = at;
    while (j < to && text[j] === '`') j++;
    if (j - at === n) return at;
    i = j;
  }
  return -1;
}

/**
 * What one line's inline pass knows of the whole line, worked out once so
 * that no construct costs a scan of the rest of the line per opener — a
 * line of `[a ` or `*a ` repeated was quadratic in its length.
 */
interface LineFacts {
  /** The `]` or `)` that balances each `[` and `(`, by the opener's index,
   *  code spans and backslash escapes passed over. */
  close: Map<number, number>;
  /** For each delimiter (`*2`, `_1`, …) and end of range, the least start
   *  from which no closer was found: none will be from a later one. */
  unclosed: Map<string, number>;
}

function factsOf(text: string): LineFacts {
  const close = new Map<number, number>();
  const square: number[] = [];
  const round: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\\') {
      i++;
    } else if (ch === '`') {
      let j = i;
      while (j < text.length && text[j] === '`') j++;
      const end = codeSpanEnd(text, j, text.length, j - i);
      i = end < 0 ? j - 1 : end + (j - i) - 1;
    } else if (ch === '[') {
      square.push(i);
    } else if (ch === '(') {
      round.push(i);
    } else if (ch === ']' || ch === ')') {
      const open = (ch === ']' ? square : round).pop();
      if (open !== undefined) close.set(open, i);
    }
  }
  return { close, unclosed: new Map() };
}

/** The `]` or `)` balancing the opener at `open`, before `to`, or -1. */
function closerOf(facts: LineFacts, open: number, to: number): number {
  const at = facts.close.get(open);
  return at !== undefined && at < to ? at : -1;
}

/**
 * Where a delimiter run of `n` × `ch` opened at `from` closes — the start of
 * a run of exactly `n` that can close (no space before it, and for `_` no
 * letter after) — or -1.
 */
function emphasisEnd(
  text: string,
  from: number,
  to: number,
  ch: string,
  n: number,
  facts: LineFacts,
): number {
  // a closer is one by its own neighbours, whichever opener asks, so none
  // from `from` means none from anywhere after it
  const key = `${ch}${n}:${to}`;
  const none = facts.unclosed.get(key);
  if (none !== undefined && none <= from) return -1;
  const at = closerAfter(text, from, to, ch, n);
  if (at < 0) facts.unclosed.set(key, from);
  return at;
}

function closerAfter(
  text: string,
  from: number,
  to: number,
  ch: string,
  n: number,
): number {
  let i = from;
  while (i < to) {
    const at = text.indexOf(ch, i);
    if (at < 0 || at >= to) return -1;
    if (text[at - 1] === '\\') {
      i = at + 1;
      continue;
    }
    let j = at;
    while (j < to && text[j] === ch) j++;
    const len = j - at;
    const before = text[at - 1];
    const after = text[j];
    if (
      len === n &&
      at > from &&
      !SPACE.test(before) &&
      (ch !== '_' || after === undefined || !ALNUM.test(after))
    ) {
      return at;
    }
    i = j;
  }
  return -1;
}

const TAG_NAME = /[A-Za-z][\w.:-]*/y;
const ATTR_NAME = /[A-Za-z_:@][\w:.-]*/y;
const AUTOLINK =
  /<(?:[A-Za-z][A-Za-z0-9+.-]{1,31}:[^\s<>]*|[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+)>/y;
const BARE_URL = /(?:https?:\/\/|www\.)[^\s<]*[^\s<.,:;"')\]*_~?!]/y;
const ENTITY =
  /&(?:#\d{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z][A-Za-z0-9]{1,31});/y;

function stickyAt(re: RegExp, text: string, at: number): string | null {
  re.lastIndex = at;
  const m = re.exec(text);
  return m ? m[0] : null;
}

/** An HTML (or JSX) tag that closes on the line, as segments, or null. */
function tag(text: string, from: number, to: number): Seg[] | null {
  let i = from + 1;
  const closing = text[i] === '/';
  if (closing) i++;
  const name = stickyAt(TAG_NAME, text, i);
  if (!name) return null;
  const parts: Seg[] = [
    { from, to: i, type: 'punctuation' },
    {
      from: i,
      to: i + name.length,
      // a lowercase name is an element, anything else a component (JSX)
      type: /^[a-z][\w-]*$/.test(name) ? 'typeName' : 'className',
    },
  ];
  i += name.length;
  for (;;) {
    let j = i;
    while (j < to && SPACE.test(text[j])) j++;
    if (j >= to) return null;
    if (text[j] === '>' || text.startsWith('/>', j)) {
      parts.push({
        from: j,
        to: text[j] === '>' ? j + 1 : j + 2,
        type: 'punctuation',
      });
      return parts;
    }
    if (closing || j === i) return null; // an attribute needs a space first
    const attr = stickyAt(ATTR_NAME, text, j);
    if (!attr) return null;
    parts.push({ from: j, to: j + attr.length, type: 'propertyName' });
    i = j + attr.length;
    if (text[i] !== '=') continue;
    parts.push({ from: i, to: i + 1, type: 'operator' });
    i++;
    const q = text[i];
    if (q === '"' || q === "'") {
      const end = text.indexOf(q, i + 1);
      if (end < 0 || end >= to) return null;
      parts.push({ from: i, to: end + 1, type: 'string' });
      i = end + 1;
    } else {
      let k = i;
      while (k < to && !/[\s"'=<>`]/.test(text[k])) k++;
      if (k === i) return null;
      parts.push({ from: i, to: k, type: 'string' });
      i = k;
    }
  }
}

/**
 * Segment `text[from, to)` — what is inside a link's text or an emphasis
 * span as much as a whole line. Plain text is `base` (`'quote'` in a block
 * quote, `'strong'` inside `**…**`, else null).
 */
function inline(
  text: string,
  from: number,
  to: number,
  base: string | null,
  table: boolean,
  out: Seg[],
  facts: LineFacts,
): void {
  let plain = from;
  const flush = (at: number) => {
    push(out, plain, at, base);
  };
  let i = from;
  while (i < to) {
    const ch = text[i];

    if (ch === '\\' && i + 1 < to && PUNCTUATION.test(text[i + 1])) {
      flush(i);
      push(out, i, i + 2, 'escape');
      plain = i = i + 2;
      continue;
    }

    if (ch === '`') {
      let j = i;
      while (j < to && text[j] === '`') j++;
      const n = j - i;
      const end = codeSpanEnd(text, j, to, n);
      if (end < 0) {
        i = j; // a run nothing closes is text
        continue;
      }
      flush(i);
      push(out, i, j, 'punctuation');
      push(out, j, end, 'monospace');
      push(out, end, end + n, 'punctuation');
      plain = i = end + n;
      continue;
    }

    if (ch === '<') {
      if (text.startsWith('<!--', i)) {
        flush(i);
        const close = text.indexOf('-->', i + 4);
        if (close >= 0 && close + 3 <= to) {
          push(out, i, close + 3, 'comment');
          plain = i = close + 3;
          continue;
        }
        out.push({ from: i, to, type: 'comment', opens: true });
        return;
      }
      const auto = stickyAt(AUTOLINK, text, i);
      if (auto && i + auto.length <= to) {
        flush(i);
        push(out, i, i + 1, 'punctuation');
        push(out, i + 1, i + auto.length - 1, 'url');
        push(out, i + auto.length - 1, i + auto.length, 'punctuation');
        plain = i = i + auto.length;
        continue;
      }
      const parts = tag(text, i, to);
      if (parts) {
        flush(i);
        for (const p of parts) push(out, p.from, p.to, p.type);
        plain = i = parts[parts.length - 1].to;
        continue;
      }
      i++;
      continue;
    }

    if (ch === '&') {
      const entity = stickyAt(ENTITY, text, i);
      if (entity) {
        flush(i);
        push(out, i, i + entity.length, 'escape');
        plain = i = i + entity.length;
        continue;
      }
    }

    if (ch === '[' || (ch === '!' && text[i + 1] === '[')) {
      const open = ch === '!' ? i + 1 : i;
      const close = closerOf(facts, open, to);
      if (close > open) {
        const after = text[close + 1];
        if (text[open + 1] === '^' && after !== '(') {
          // a footnote reference
          flush(i);
          push(out, i, open + 2, 'punctuation');
          push(out, open + 2, close, 'labelName');
          push(out, close, close + 1, 'punctuation');
          plain = i = close + 1;
          continue;
        }
        if (after === '(') {
          const end = closerOf(facts, close + 1, to);
          if (end > close) {
            flush(i);
            push(out, i, open + 1, 'punctuation');
            inline(text, open + 1, close, 'link', false, out, facts);
            push(out, close, close + 2, 'punctuation');
            // the destination, then an optional title
            let d = close + 2;
            while (d < end && SPACE.test(text[d])) d++;
            let e = d;
            if (text[d] === '<') {
              const gt = text.indexOf('>', d);
              e = gt >= 0 && gt < end ? gt + 1 : end;
            } else {
              while (e < end && !SPACE.test(text[e])) e++;
            }
            push(out, close + 2, e, 'url');
            push(out, e, end, 'string');
            push(out, end, end + 1, 'punctuation');
            plain = i = end + 1;
            continue;
          }
        }
        if (after === '[') {
          const end = text.indexOf(']', close + 2);
          if (end > close + 1 && end < to) {
            flush(i);
            push(out, i, open + 1, 'punctuation');
            inline(text, open + 1, close, 'link', false, out, facts);
            push(out, close, close + 2, 'punctuation');
            push(out, close + 2, end, 'labelName');
            push(out, end, end + 1, 'punctuation');
            plain = i = end + 1;
            continue;
          }
        }
      }
      i++;
      continue;
    }

    if (ch === '*' || ch === '_' || ch === '~') {
      let j = i;
      while (j < to && text[j] === ch) j++;
      const run = j - i;
      const prev = text[i - 1];
      const next = text[j];
      const opens =
        next !== undefined &&
        !SPACE.test(next) &&
        (ch !== '_' || prev === undefined || !ALNUM.test(prev)) &&
        (ch !== '~' || run === 2);
      const n = ch === '~' ? 2 : Math.min(run, 3);
      const end = opens
        ? emphasisEnd(text, j, to, ch, n === 3 ? run : n, facts)
        : -1;
      if (end < 0) {
        i = j;
        continue;
      }
      flush(i);
      push(out, i, j, 'punctuation');
      const kind = ch === '~' ? base : n === 1 ? 'emphasis' : 'strong';
      inline(text, j, end, kind, false, out, facts);
      push(out, end, end + (j - i), 'punctuation');
      plain = i = end + (j - i);
      continue;
    }

    if (ch === '|' && table) {
      flush(i);
      push(out, i, i + 1, 'punctuation');
      plain = i = i + 1;
      continue;
    }

    if ((ch === 'h' || ch === 'w') && (i === 0 || !ALNUM.test(text[i - 1]))) {
      const url = stickyAt(BARE_URL, text, i);
      if (url && i + url.length <= to) {
        flush(i);
        push(out, i, i + url.length, 'url');
        plain = i = i + url.length;
        continue;
      }
    }

    i++;
  }
  flush(to);
}

// One line's inline segments, worked out at the first inline token of the
// line and handed out a token at a time after. Keyed by the stream: the
// engine makes one per line it runs, so a new one is a new line.
let memoStream: StringStream | null = null;
let memo: Seg[] = [];
let memoAt = 0;

const QUOTE_LINE = /^ {0,3}>/;
const TABLE_LINE = /^\s*\|/;

function inlineToken(
  stream: StringStream,
  state: MarkdownState,
): string | null {
  if (
    memoStream !== stream ||
    memoAt >= memo.length ||
    memo[memoAt].from !== stream.pos
  ) {
    const text = stream.string;
    memo = [];
    inline(
      text,
      stream.pos,
      text.length,
      QUOTE_LINE.test(text) ? 'quote' : null,
      TABLE_LINE.test(text),
      memo,
      factsOf(text),
    );
    memoStream = stream;
    memoAt = 0;
  }
  const seg = memo[memoAt++];
  if (!seg) {
    stream.skipToEnd();
    return null;
  }
  stream.pos = seg.to;
  if (seg.opens) state.comment = true;
  return seg.type;
}

// --- blocks ----------------------------------------------------------------

const FENCE_OPEN = /^(\s*)(`{3,}|~{3,})/;
const ATX = /^ {0,3}#{1,6}(?=\s|$)/;
const SETEXT = /^ {0,3}(=+|-+)\s*$/;
const BREAK = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const LIST = /^\s*(?:[-*+]|\d{1,9}[.)])(?:[ \t]+|$)/;
const TASK = /^\[[ xX]\](?=\s|$)/;
const DEFINITION = /^ {0,3}\[[^\]]+\]:/;
const TABLE_DELIMITER = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)+\|?\s*$/;

/** The fence that closes the open one: same character, at least as long. */
function closesFence(text: string, state: MarkdownState): boolean {
  let i = 0;
  while (i < text.length && (text[i] === ' ' || text[i] === '\t')) i++;
  if (i > state.fenceIndent + 3) return false;
  const ch = state.fence[0];
  let j = i;
  while (j < text.length && text[j] === ch) j++;
  if (j - i < state.fence.length) return false;
  return text.slice(j).trim() === '';
}

/** One line of YAML front matter, roughly: keys, scalars, comments. */
function frontToken(stream: StringStream, state: MarkdownState): string | null {
  if (stream.sol() && stream.match(/^(?:---|\.\.\.)\s*$/)) {
    state.front = 2;
    return 'meta';
  }
  if (stream.eatSpace()) return null;
  if (stream.match(/^#.*/)) return 'comment';
  if (stream.match(/^- /)) return 'punctuation';
  const before = stream.string.slice(0, stream.pos);
  if (
    !before.includes(':') &&
    stream.match(/^[^:#\s][^:#]*?(?=\s*:(?:\s|$))/)
  ) {
    return 'propertyName';
  }
  if (stream.eat(':')) return 'punctuation';
  if (stream.match(/^"(?:[^"\\]|\\.)*"?/) || stream.match(/^'[^']*'?/)) {
    return 'string';
  }
  if (stream.match(/^-?\d[\d_.]*(?=\s|$)/)) return 'number';
  if (stream.match(/^(?:true|false|null|yes|no|~)(?=\s|$)/)) return 'atom';
  stream.match(/^[^#]*?(?=\s#|$)/);
  if (stream.pos === stream.start) stream.next();
  return 'string';
}

function token(stream: StringStream, state: MarkdownState): string | null {
  if (state.front === 1) return frontToken(stream, state);

  if (state.fence) {
    if (stream.sol()) {
      if (closesFence(stream.string, state)) {
        stream.skipToEnd();
        state.fence = '';
        state.lang = '';
        state.para = false;
        return 'meta';
      }
      stream.skipToEnd();
      return NESTED;
    }
    // the rest of the opening line: the language, then the info string
    if (stream.eatSpace()) return null;
    const lang = stream.match(/^[^\s`{]+/);
    if (lang && stream.string.slice(0, stream.start).trim() === state.fence) {
      return 'labelName';
    }
    if (!lang) stream.next();
    stream.skipToEnd();
    return null;
  }

  if (state.comment) {
    const close = stream.string.indexOf('-->', stream.pos);
    if (close < 0) {
      stream.skipToEnd();
    } else {
      stream.pos = close + 3;
      state.comment = false;
    }
    return 'comment';
  }

  if (stream.sol()) {
    const text = stream.string;
    const para = state.para;
    state.para = false;
    if (state.front === 0) {
      state.front = 2;
      if (/^---\s*$/.test(text)) {
        state.front = 1;
        stream.skipToEnd();
        return 'meta';
      }
    }
    const fence = FENCE_OPEN.exec(text);
    if (
      fence &&
      !(fence[2][0] === '`' && text.indexOf('`', fence[0].length) >= 0)
    ) {
      state.fence = fence[2];
      state.fenceIndent = fence[1].length;
      const info = text.slice(fence[0].length).trim();
      state.lang = /^[^\s`{]*/.exec(info)![0];
      stream.pos = fence[0].length;
      return 'meta';
    }
    if (ATX.test(text)) {
      stream.skipToEnd();
      return 'heading';
    }
    if (para && SETEXT.test(text)) {
      stream.skipToEnd();
      return 'heading';
    }
    if (BREAK.test(text)) {
      stream.skipToEnd();
      return 'meta';
    }
    if (TABLE_DELIMITER.test(text) && text.includes('|')) {
      stream.skipToEnd();
      return 'meta';
    }
    const quote = QUOTE_LINE.exec(text);
    if (quote) {
      stream.match(/^ {0,3}>(?:[ \t]*>)*/);
      state.para = true;
      return 'quote';
    }
    const list = stream.match(LIST);
    if (list) {
      state.para = false;
      return 'keyword';
    }
    if (DEFINITION.test(text)) {
      const m = /^( {0,3}\[)([^\]]+)(\]:)/.exec(text)!;
      // the label, then the destination and its title, as tokens of the
      // definition rather than of a paragraph
      memoStream = stream;
      memoAt = 0;
      memo = [];
      push(memo, 0, m[1].length, 'punctuation');
      push(memo, m[1].length, m[1].length + m[2].length, 'labelName');
      let i = m[0].length;
      push(memo, i - 2, i, 'punctuation');
      while (i < text.length && SPACE.test(text[i])) i++;
      let e = i;
      while (e < text.length && !SPACE.test(text[e])) e++;
      push(memo, m[0].length, e, 'url');
      push(memo, e, text.length, 'string');
      return inlineToken(stream, state);
    }
    if (text.trim() !== '') state.para = true;
  } else if (
    stream.peek() === '[' &&
    TASK.test(stream.string.slice(stream.pos)) &&
    LIST.test(stream.string) &&
    /^\s*(?:[-*+]|\d{1,9}[.)])\s+$/.test(stream.string.slice(0, stream.pos))
  ) {
    stream.pos += 3;
    return 'atom';
  }

  return inlineToken(stream, state);
}

function blankLine(state: MarkdownState): void {
  state.para = false;
  if (state.front === 0) state.front = 2;
}

export interface MarkdownOptions {
  /**
   * A `Language` for a fence tag, consulted before the built-in tags — the
   * same chain `<Code resolveLanguage>` and `<Markdown resolveLanguage>`
   * take, so a fence in the source looks as it does rendered. Null for a
   * tag it does not know. A language that cannot tokenize a line at a time
   * (highlight.js, Lezer) cannot be nested, and gives way to a built-in
   * language for the same tag where there is one.
   */
  resolveLanguage?: (tag: string) => Language | null;
}

function build(resolve: MarkdownOptions['resolveLanguage']): Language {
  return streamLanguage<MarkdownState>({
    name: 'markdown',
    startState: () => ({
      fence: '',
      fenceIndent: 0,
      lang: '',
      front: 0,
      comment: false,
      para: false,
    }),
    token,
    blankLine,
    innerLanguage: (state) => (state.fence ? state.lang : null),
    resolveLanguage(tag) {
      const own = resolve?.(tag) ?? null;
      if (own && tokenizesByLine(own)) return own;
      return languageForTag(tag) ?? own;
    },
  });
}

// One Language per resolver, made the first time it is asked for: a render
// that writes `language={markdown()}` inline hands the editor the same
// object each time, where a new one meant a new tokenizer and every line in
// view laid out again, on every keystroke of a controlled editor.
let plain: Language | undefined;
let byResolver:
  | WeakMap<NonNullable<MarkdownOptions['resolveLanguage']>, Language>
  | undefined;

/** Markdown, with each fenced code block highlighted in its language. */
export function markdown(options: MarkdownOptions = {}): Language {
  const resolve = options.resolveLanguage;
  if (!resolve) return (plain ??= build(undefined));
  byResolver ??= new WeakMap();
  let language = byResolver.get(resolve);
  if (!language) {
    language = build(resolve);
    byResolver.set(resolve, language);
  }
  return language;
}
