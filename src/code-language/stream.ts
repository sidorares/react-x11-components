// The built-in tokenizing engine: line-state stream tokenization.
//
// A mode reads one line through a `StringStream` and carries a small state
// across line boundaries — the shape CodeMirror 5 ran on for a decade and
// VS Code's Monarch still runs on. It was chosen over a parse-tree engine
// for the out-of-the-box languages because it matches how the editor paints
// (per line, lazily, only the visible window), it makes incremental
// re-tokenization after an edit almost free (recompute from the edited line,
// stop at the first line whose entry state is unchanged), and it costs zero
// dependencies. Real parsers plug in through the same `Language` interface —
// see `./lezer.ts`.

import type {
  Language,
  LanguageData,
  LineEdit,
  Token,
  Tokenizer,
  TokenizerHost,
} from './types.js';
import { spliceAll } from '../internal/splice.js';
import { startTimeout, stopTimeout, type TimerId } from './timers.js';

/**
 * One line of text with a cursor, the surface a mode's `token()` reads
 * through. The mode consumes some characters and names their token type;
 * the engine turns (start, pos] into a `Token`.
 */
export class StringStream {
  /** Where the current token started. The engine resets it between calls. */
  start = 0;
  pos = 0;

  constructor(readonly string: string) {}

  sol(): boolean {
    return this.pos === 0;
  }
  eol(): boolean {
    return this.pos >= this.string.length;
  }
  peek(): string | undefined {
    return this.string.charAt(this.pos) || undefined;
  }
  next(): string | undefined {
    if (this.pos < this.string.length) return this.string.charAt(this.pos++);
    return undefined;
  }
  /** Consume the next character when it matches (a string or a RegExp). */
  eat(match: string | RegExp | ((ch: string) => boolean)): string | undefined {
    const ch = this.string.charAt(this.pos);
    if (!ch) return undefined;
    const ok =
      typeof match === 'string'
        ? ch === match
        : match instanceof RegExp
          ? match.test(ch)
          : match(ch);
    if (!ok) return undefined;
    this.pos++;
    return ch;
  }
  eatWhile(match: RegExp | ((ch: string) => boolean)): boolean {
    const from = this.pos;
    while (this.eat(match) !== undefined) {
      /* consumed in the condition */
    }
    return this.pos > from;
  }
  eatSpace(): boolean {
    return this.eatWhile(/[\s ]/);
  }
  skipToEnd(): void {
    this.pos = this.string.length;
  }
  /**
   * Match at the cursor. A string compares directly; a RegExp is applied to
   * the rest of the line and must match at its start (anchor with `^`).
   * Consumes on success unless `consume` is `false`.
   */
  match(
    pattern: string | RegExp,
    consume = true,
  ): boolean | RegExpMatchArray | null {
    if (typeof pattern === 'string') {
      if (!this.string.startsWith(pattern, this.pos)) return null;
      if (consume) this.pos += pattern.length;
      return true;
    }
    const m = pattern.exec(this.string.slice(this.pos));
    if (!m || m.index! > 0) return null;
    if (consume) this.pos += m[0].length;
    return m;
  }
  backUp(n: number): void {
    this.pos -= n;
  }
  current(): string {
    return this.string.slice(this.start, this.pos);
  }
}

/**
 * What a mode's `token` returns for text written in another language: the
 * stretch it consumed is handed to the language {@link StreamMode.innerLanguage}
 * names, whose tokens go in its place. See `innerLanguage` for the rest.
 */
export const NESTED = '\u0000nested';

/**
 * What a nested stretch paints as when its language cannot tokenize it —
 * a name nothing resolves, a resolver that threw, or a `Language` that does
 * not tokenize line by line (Lezer, highlight.js): one token over the whole
 * stretch, which the built-in palettes leave plain.
 */
export const NESTED_FALLBACK = 'monospace';

/**
 * A stream mode: `startState` before line 0, `token` consuming one token at
 * the stream's cursor (return its type, or `null` for plain text), the state
 * mutated in place as it goes.
 *
 * States must be flat bags of primitives (strings, numbers, booleans) —
 * that is what the default `copyState`/`stateEquals` handle, and what makes
 * the stop-early check on re-tokenization cheap. A mode with a stack encodes
 * it as a string (see the JavaScript mode's `ctx`).
 */
export interface StreamMode<S> {
  name: string;
  languageData?: LanguageData;
  startState(): S;
  token(stream: StringStream, state: S): string | null;
  /** Override when a state is not a flat bag of primitives. */
  copyState?(state: S): S;
  /** Override alongside `copyState`, and keep the two consistent. */
  stateEquals?(a: S, b: S): boolean;
  /**
   * Called for an empty line, which `token` never sees: where a mode ends
   * what a blank line ends — a markdown paragraph, say.
   */
  blankLine?(state: S): void;
  /**
   * The language the stretch the state is in is written in — a markdown
   * fence's body, a `<style>` element's — or `null` outside one. A string
   * is a name, resolved by {@link resolveLanguage}; a `Language` is used as
   * it is.
   *
   * It names the span; `token` marks its text, by consuming it and
   * returning {@link NESTED}. A fence's body is a line at a time —
   * `stream.skipToEnd(); return NESTED` — and the line that closes it
   * returns a type of its own, and leaves the state saying `null` again.
   *
   * The engine carries the inner language's state beside the mode's, from
   * the first stretch to the last, so a string or a comment open at the end
   * of one line of a fence is still open on the next; copies and compares
   * it with the mode's, so an edit inside a fence re-tokenizes from there
   * and stops where the two converge; and drops it as this answers `null`,
   * or another language. An empty line inside a span is the inner
   * language's too, which the mode's `token` never sees.
   *
   * A name nothing resolves, and a `Language` that does not tokenize line
   * by line, paint each stretch as one {@link NESTED_FALLBACK} token.
   */
  innerLanguage?(state: S): Language | string | null;
  /**
   * Turns a name {@link innerLanguage} answered into a `Language`, or null
   * for one it does not know. `languageForTag` is the built-in tags'
   * (`jsx`, `ts`, `sh`, …); a chain of an app's own in front of it is the
   * same shape `<Code resolveLanguage>` takes. With none, every name paints
   * as {@link NESTED_FALLBACK}. Asked once per span, not once a line.
   */
  resolveLanguage?(name: string): Language | null;
}

/**
 * What the engine actually runs on: a whole-line tokenizer with carried
 * state. `streamLanguage` builds one from a character-level `StreamMode`;
 * the TextMate adapter builds one directly, because its grammars tokenize
 * whole lines natively. Both get the same caching and convergence.
 */
export interface LineMode<S> {
  name: string;
  languageData?: LanguageData;
  startState(): S;
  runLine(text: string, state: S): Token[];
  copyState?(state: S): S;
  stateEquals?(a: S, b: S): boolean;
}

/**
 * How much of one line is tokenized; the rest of a longer one is drawn
 * unstyled, and the next line starts from the state where this one was cut.
 * CodeMirror's `maxHighlightLength`, and for the same reason: a line is
 * tokenized again whole on every edit to it, and a minified file is one
 * line — a keystroke at the end of a million characters ran the language
 * over all of them. A construct that opens past the cut and closes on a
 * later line is the price, on lines no one reads by their colours.
 */
export const TOKENIZE_LIMIT = 10_000;

/**
 * How far past the frontier a request walks it on the spot. Further than
 * that — the end of a file opened a moment ago, a line a search jumped to —
 * the line is tokenized from a guessed state, and the frontier is walked
 * there in the background, `SLICE_LINES` a turn, with the host told where a
 * guess was wrong. CodeMirror 5's answer to the same jump, for the same
 * reason: tokenizing a 50,000-line file is a fifth of a second, spent on
 * lines no one is looking at. Decided by the distance rather than by trying:
 * the lines a guess would take from the cache are the ones the walk would
 * have found converged, and trying first is the cost this exists to avoid.
 */
export const SYNC_LINES = 1_000;
const SLICE_LINES = 500;

/** How far above a guessed line to look for a state to start from: one a
 *  guess left, or else the least indented line, taken to be at the top
 *  level (CodeMirror's `findStartLine`). */
const GUESS_LOOKBACK = 100;

function cut(text: string): string {
  return text.length > TOKENIZE_LIMIT ? text.slice(0, TOKENIZE_LIMIT) : text;
}

function indentOf(text: string): number {
  let n = 0;
  while (n < text.length && (text[n] === ' ' || text[n] === '\t')) n++;
  return n;
}

function sameTokens(a: readonly Token[], b: readonly Token[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (x.from !== y.from || x.to !== y.to || x.type !== y.type) return false;
  }
  return true;
}

function defaultCopy<S>(state: S): S {
  if (state === null || typeof state !== 'object') return state;
  return { ...(state as object) } as S;
}

function defaultEquals(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (
    a === null ||
    b === null ||
    typeof a !== 'object' ||
    typeof b !== 'object'
  ) {
    return false;
  }
  const ka = Object.keys(a as object);
  const kb = Object.keys(b as object);
  if (ka.length !== kb.length) return false;
  for (const k of ka) {
    if (
      (a as Record<string, unknown>)[k] !== (b as Record<string, unknown>)[k]
    ) {
      return false;
    }
  }
  return true;
}

/**
 * The engine. Caches, per line, the state *entering* it (`states[i]`) and
 * the tokens it produced (`tokens[i]`), the two written together so a cached
 * pair is always self-consistent. `edit()` splices the caches to the new
 * line numbering, leaving `undefined` holes exactly where text changed; the
 * next `lineTokens()` re-tokenizes forward from the edit and stops as soon
 * as a freshly computed entry state equals a cached one — the classic
 * convergence trick, and the reason typing at the top of a 10k-line file
 * re-tokenizes until the edit stops mattering (usually one line), not 10k
 * lines. The `undefined` holes are also what makes convergence sound across
 * multiple pending edits: the fast-forward below can never skip over a line
 * whose text changed, because that line's cache is a hole.
 *
 * A guess (`guess`) is one more such pair past the frontier: tokens run
 * from a state that was not reached from line 0. Convergence is what makes
 * that safe as well — the frontier's walk takes the rest of a guessed run
 * as it is where it arrives with the same state, and tokenizes it again
 * where it does not.
 */
class StreamTokenizer<S> implements Tokenizer {
  private lines: readonly string[] = [''];
  /** states[i] = state entering line i. Trusted for i <= frontier; a
   * defined entry beyond that is a pre-edit value or a guess, used only as
   * a convergence candidate. Past the frontier every defined `tokens[i]` was
   * run from the `states[i]` beside it. */
  private states: (S | undefined)[] = [];
  private tokens: (Token[] | undefined)[] = [];
  /** Lines `[0, frontier)` have trusted tokens. */
  private frontier = 0;
  /** The furthest line answered from a guess that the frontier has not
   *  reached; -1 when there is none. While there is one, every line past
   *  the frontier is answered the same way. */
  private guessedTo = -1;
  private worker: TimerId = null;
  /** The first line whose trusted tokens differed from the ones it had —
   *  what the host is told after a turn of the walk. */
  private changedFrom = -1;
  /**
   * Tokens taken out of `tokens` because the state entering their line was
   * replaced — kept, by line, for the comparison `run` makes when the line
   * is run again, and out of the array so that nothing takes them as the
   * line's meanwhile. See `edit` for how a line gets here.
   */
  private stale = new Map<number, Token[]>();

  constructor(
    private readonly mode: LineMode<S>,
    private readonly host: TokenizerHost | null = null,
  ) {}

  setLines(lines: readonly string[]): void {
    this.lines = lines;
    this.states = new Array(lines.length + 1);
    this.tokens = new Array(lines.length);
    this.states[0] = this.mode.startState();
    this.frontier = 0;
    this.guessedTo = -1;
    this.stale.clear();
    this.stopWorker();
  }

  edit({ fromLine, removed, inserted }: LineEdit): void {
    // Align the caches below the edit with the new line numbering (their
    // contents may still be right — convergence will decide), and punch
    // `undefined` holes for the lines whose text actually changed.
    //
    // …all but one: the state entering the first line after the edit is
    // put back at that line's new number. It is what convergence compares
    // the edit's outgoing state with, paired with the tokens that line
    // still has — punched out with the rest, every edit re-tokenized the
    // line after it too, and handed back a new token array for text that
    // had not changed.
    const after = this.states[fromLine + removed];
    spliceAll(this.states, fromLine + 1, removed, new Array(inserted));
    if (inserted > 0) this.states[fromLine + inserted] = after;
    spliceAll(this.tokens, fromLine, removed, new Array(inserted));
    const shift = inserted - removed;
    if (this.stale.size > 0) {
      const moved = new Map<number, Token[]>();
      for (const [line, held] of this.stale) {
        if (line < fromLine) moved.set(line, held);
        else if (line >= fromLine + removed) moved.set(line + shift, held);
      }
      this.stale = moved;
    }
    // A walk that stops leaves the frontier's line with the state it gave
    // it and the tokens it had before, from another: harmless while the
    // frontier is there, since that line is the first one run. An edit
    // above it moves the frontier back past it, and convergence would then
    // take its tokens as the line's — the line under the view, once a
    // comment opened in it, kept its colours from before and showed them
    // the moment it was scrolled to. They are set aside instead.
    const frontier = this.frontier;
    if (fromLine < frontier && frontier >= fromLine + removed) {
      this.setAside(frontier + shift);
    }
    this.frontier = Math.min(this.frontier, fromLine);
    if (this.guessedTo >= fromLine) {
      this.guessedTo = Math.max(fromLine, this.guessedTo + inserted - removed);
    }
  }

  lineTokens(line: number): readonly Token[] {
    if (line < 0 || line >= this.lines.length) return [];
    if (line >= this.frontier) {
      if (this.guessedTo >= 0 || line - this.frontier > SYNC_LINES) {
        return this.guess(line);
      }
      this.ensure(line);
      // the caller has the tokens: nobody else was holding the old ones
      this.changedFrom = -1;
    }
    return this.tokens[line] ?? [];
  }

  dispose(): void {
    this.stopWorker();
  }

  /**
   * Walk the frontier to `line`, tokenizing at most `budget` lines on the
   * way (a converged run skipped is free). False when the budget ran out
   * first.
   */
  private ensure(line: number, budget = Infinity): boolean {
    const copy = this.mode.copyState ?? defaultCopy;
    const equals = this.mode.stateEquals ?? defaultEquals;
    let spent = 0;
    while (this.frontier <= line) {
      if (spent++ >= budget) return false;
      const i = this.frontier;
      // `states[i]` is trusted here: it is either below the old frontier or
      // was written by the previous iteration. Copy before running — the
      // mode mutates in place, and the cached entry must stay pristine.
      const state = copy(this.states[i] as S);
      this.tokens[i] = this.run(i, state);
      const cached = this.states[i + 1];
      if (
        cached !== undefined &&
        this.tokens[i + 1] !== undefined &&
        equals(state, cached)
      ) {
        // Converged: the cached suffix is still right (same entry state,
        // and every cached pair was computed from the text it sits beside —
        // an edit would have punched a hole). Fast-forward to the next hole
        // and resume tokenizing for real there, if the caller needs it.
        let f = i + 1;
        while (
          f < this.lines.length &&
          this.tokens[f] !== undefined &&
          this.states[f + 1] !== undefined
        ) {
          f++;
        }
        this.frontier = f;
        continue;
      }
      this.states[i + 1] = state;
      this.frontier = i + 1;
    }
    return true;
  }

  /**
   * Tokens for a line past the frontier, where the frontier is too far to
   * walk to now: walked from the furthest state up the `GUESS_LOOKBACK`
   * lines above it — the frontier's, when it is that close, or one a guess
   * or an edit left — or, when there is none, from the language's start
   * state at the least indented of those lines. The walk runs what has no
   * tokens and passes over what has, so an edit's line is run again and the
   * lines under it follow, the way the frontier walks after an edit; a line
   * whose entering state it changes loses its tokens, since they ran from
   * the state it replaced. What it writes are pairs like any other past the
   * frontier, which the frontier's walk, started here, takes or tokenizes
   * again when it arrives.
   */
  private guess(line: number): readonly Token[] {
    this.guessedTo = Math.max(this.guessedTo, line);
    this.schedule();
    const floor = Math.max(this.frontier, line - GUESS_LOOKBACK);
    let from = floor;
    while (from < line && this.states[from] === undefined) from++;
    if (this.states[from] === undefined) {
      let least = Infinity;
      for (let i = line; i >= floor; i--) {
        const text = this.lines[i];
        const indent = indentOf(text);
        if (indent === text.length) continue; // blank says nothing
        if (indent < least) {
          least = indent;
          from = i;
        }
      }
      this.states[from] = this.mode.startState();
      this.tokens[from] = undefined;
    }
    const copy = this.mode.copyState ?? defaultCopy;
    const equals = this.mode.stateEquals ?? defaultEquals;
    // whether the state entering line `i` was just replaced, so its tokens
    // ran from another and it is run again, beside what it had
    let moved = false;
    for (let i = from; i <= line; i++) {
      // a pair past the frontier ran from the state beside it; the
      // frontier's may be from before the walk replaced its state
      if (
        !moved &&
        i > this.frontier &&
        this.tokens[i] !== undefined &&
        this.states[i + 1] !== undefined
      ) {
        continue;
      }
      const state = copy(this.states[i] as S);
      this.tokens[i] = this.run(i, state);
      const next = this.states[i + 1];
      moved = next === undefined || !equals(state, next);
      if (moved) this.states[i + 1] = state;
    }
    // past the line asked about, what ran from a replaced state is set
    // aside: run again when asked for, and compared with what it had then
    if (moved) this.setAside(line + 1);
    return this.tokens[line] ?? [];
  }

  /**
   * Run line `i` from `state`, which it leaves as the line leaves it. The
   * tokens it had, when they come out the same, are kept rather than
   * replaced — an editor holds a line's layout by them — and where they do
   * not, the line is noted for the host.
   */
  private run(i: number, state: S): Token[] {
    let had = this.tokens[i];
    if (had === undefined && this.stale.size > 0) {
      had = this.stale.get(i);
      this.stale.delete(i);
    }
    const tokens = this.mode.runLine(cut(this.lines[i]), state);
    if (had === undefined) return tokens;
    if (sameTokens(had, tokens)) return had;
    this.noteChange(i);
    return tokens;
  }

  /** Take line `i`'s tokens out: the state entering it was replaced. */
  private setAside(i: number): void {
    const held = this.tokens[i];
    if (held === undefined) return;
    this.tokens[i] = undefined;
    this.stale.set(i, held);
  }

  private noteChange(i: number): void {
    if (this.changedFrom < 0 || i < this.changedFrom) this.changedFrom = i;
  }

  private schedule(): void {
    if (this.worker != null) return;
    this.worker = startTimeout(() => this.work(), 0);
  }

  /** One turn of the walk to the furthest guess, and the host told of the
   *  first line it found a guess wrong on. */
  private work(): void {
    this.worker = null;
    if (this.guessedTo < 0) return;
    const to = Math.min(this.guessedTo, this.lines.length - 1);
    const done = this.ensure(to, SLICE_LINES);
    const changed = this.changedFrom;
    this.changedFrom = -1;
    if (done) this.guessedTo = -1;
    else this.schedule();
    if (changed >= 0) this.host?.invalidate(changed);
  }

  private stopWorker(): void {
    stopTimeout(this.worker);
    this.worker = null;
  }
}

/** Run one line of a character-level mode, merging same-type runs. */
function runStreamLine<S>(
  mode: StreamMode<S>,
  text: string,
  state: S,
): Token[] {
  const out: Token[] = [];
  if (text.length === 0) {
    mode.blankLine?.(state);
    return out;
  }
  const stream = new StringStream(text);
  while (!stream.eol()) {
    stream.start = stream.pos;
    let type = mode.token(stream, state);
    if (stream.pos <= stream.start) {
      // A mode that consumes nothing would loop forever; skip a character
      // and paint it plain, which also makes mode bugs visible instead of
      // hanging the app.
      stream.pos = stream.start + 1;
    }
    // a stretch handed on with no `innerLanguage` to name its language
    if (type === NESTED) type = NESTED_FALLBACK;
    if (type) {
      const last = out[out.length - 1];
      if (last && last.to === stream.start && last.type === type) {
        last.to = stream.pos; // merge adjacent same-type runs
      } else {
        out.push({ from: stream.start, to: stream.pos, type });
      }
    }
  }
  return out;
}

// --- nesting ---------------------------------------------------------------
//
// A language nests another by carrying its state: the outer mode's own state
// and, while a span is open, the inner language's beside it, copied and
// compared together. So the inner language has to be one that runs a line
// from a state — a `LineMode` — and every `Language` made here is: the
// table below is how one is found again from the `Language` that wraps it.
// Lezer's and highlight.js's tokenize a whole document and cannot resume
// from a line, and are painted as `NESTED_FALLBACK`.

/** The `LineMode` under each `Language` made by `lineModeLanguage` — made
 *  the first time one is, so that importing this module does nothing. */
let lineModes: WeakMap<Language, LineMode<unknown>> | undefined;

function lineModeOf(language: Language): LineMode<unknown> | null {
  return lineModes?.get(language) ?? null;
}

/** Whether `language` can be nested — tokenizes a line at a time from a
 *  state, as every language `lineModeLanguage` and `streamLanguage` make
 *  does. */
export function tokenizesByLine(language: Language): boolean {
  return lineModeOf(language) !== null;
}

/** An open span: what named it, what tokenizes it, and its state. */
interface InnerSlot {
  /** What `innerLanguage` answered — a name or a `Language` — which is
   *  what says a span is still the same one. */
  key: Language | string;
  /** Null when `key` came to nothing that runs a line from a state. */
  mode: LineMode<unknown> | null;
  state: unknown;
}

/** The state a nesting mode runs on: the mode's, and the open span's. */
interface NestState<S> {
  s: S;
  inner: InnerSlot | null;
}

function openSlot<S>(mode: StreamMode<S>, key: Language | string): InnerSlot {
  let language: Language | null = null;
  if (typeof key !== 'string') language = key;
  else if (mode.resolveLanguage) {
    try {
      language = mode.resolveLanguage(key);
    } catch {
      // a resolver that throws is a name it does not know
      language = null;
    }
  }
  const inner = language ? lineModeOf(language) : null;
  return { key, mode: inner, state: inner ? inner.startState() : null };
}

/** The slot for the span `key` names, opened fresh if it is another. */
function slotFor<S>(
  mode: StreamMode<S>,
  w: NestState<S>,
  key: Language | string,
): InnerSlot {
  if (w.inner === null || w.inner.key !== key) w.inner = openSlot(mode, key);
  return w.inner;
}

function pushToken(out: Token[], from: number, to: number, type: string) {
  const last = out[out.length - 1];
  if (last && last.to === from && last.type === type) last.to = to;
  else out.push({ from, to, type });
}

/** Run one line of a nesting mode: the mode's tokens, and each stretch it
 *  marked `NESTED` tokenized by the open span's language in its place. */
function runNestingLine<S>(
  mode: StreamMode<S>,
  text: string,
  w: NestState<S>,
): Token[] {
  const inner = mode.innerLanguage!;
  const out: Token[] = [];
  if (text.length === 0) {
    // the mode sees no token on an empty line; the span's language does
    mode.blankLine?.(w.s);
    const key = inner(w.s);
    if (key == null) w.inner = null;
    else {
      const slot = slotFor(mode, w, key);
      slot.mode?.runLine('', slot.state);
    }
    return out;
  }
  const stream = new StringStream(text);
  while (!stream.eol()) {
    stream.start = stream.pos;
    const type = mode.token(stream, w.s);
    if (stream.pos <= stream.start) stream.pos = stream.start + 1;
    const from = stream.start;
    const to = stream.pos;
    const key = inner(w.s);
    if (key == null) w.inner = null;
    else if (w.inner !== null && w.inner.key !== key) w.inner = null;
    if (type !== NESTED) {
      if (type) pushToken(out, from, to, type);
      continue;
    }
    const slot = key == null ? null : slotFor(mode, w, key);
    if (!slot?.mode) {
      pushToken(out, from, to, NESTED_FALLBACK);
      continue;
    }
    for (const t of slot.mode.runLine(text.slice(from, to), slot.state)) {
      pushToken(out, t.from + from, t.to + from, t.type);
    }
  }
  return out;
}

/** The line mode a nesting stream mode runs as: its state and the open
 *  span's, copied and compared together. */
function nestingLineMode<S>(mode: StreamMode<S>): LineMode<NestState<S>> {
  const copy = mode.copyState ?? defaultCopy;
  const equals = mode.stateEquals ?? defaultEquals;
  return {
    name: mode.name,
    languageData: mode.languageData,
    startState: () => ({ s: mode.startState(), inner: null }),
    runLine: (text, state) => runNestingLine(mode, text, state),
    copyState: (w) => {
      const slot = w.inner;
      if (slot === null) return { s: copy(w.s), inner: null };
      const state = slot.mode
        ? (slot.mode.copyState ?? defaultCopy)(slot.state)
        : null;
      return { s: copy(w.s), inner: { key: slot.key, mode: slot.mode, state } };
    },
    stateEquals: (a, b) => {
      if (!equals(a.s, b.s)) return false;
      const x = a.inner;
      const y = b.inner;
      if (x === null || y === null) return x === y;
      if (x.key !== y.key) return false;
      if (x.mode === null || y.mode === null) return x.mode === y.mode;
      return (x.mode.stateEquals ?? defaultEquals)(x.state, y.state);
    },
  };
}

/** Wrap a whole-line {@link LineMode} as a {@link Language} — the seam the
 * TextMate adapter enters through. A language made so can be nested in
 * another: see {@link StreamMode.innerLanguage}. */
export function lineModeLanguage<S>(mode: LineMode<S>): Language {
  const language: Language = {
    name: mode.name,
    data: mode.languageData,
    createTokenizer: (host) => new StreamTokenizer(mode, host),
  };
  (lineModes ??= new WeakMap()).set(language, mode as LineMode<unknown>);
  return language;
}

/** Wrap a {@link StreamMode} as a {@link Language}. */
export function streamLanguage<S>(mode: StreamMode<S>): Language {
  if (mode.innerLanguage) return lineModeLanguage(nestingLineMode(mode));
  return lineModeLanguage({
    name: mode.name,
    languageData: mode.languageData,
    startState: mode.startState,
    runLine: (text, state) => runStreamLine(mode, text, state),
    copyState: mode.copyState,
    stateEquals: mode.stateEquals,
  });
}
