// A page's GLSL as tokens, with its macros expanded and its conditionals
// decided, for `glsl-bounds.ts` to read. GLSL ES 1.00 and 3.00, chapter 3.
//
// What comes out has to be what the driver reads in the source, or a shader is
// checked as one thing and compiled as another. So a name the source does not
// define is asked of the driver (`GlslEnvironment`), and where a reading is
// known to differ between drivers the source is `rewritten`: the driver is
// handed the tokens this made, which hold nothing left to decide.

/** What a driver says of a name no source defines, as `GL_ES`,
 *  `__VERSION__` or an extension's: whether `#ifdef` finds it, and what it
 *  stands for, null for nothing. A Mac's has a `__VERSION__` that `#ifdef` does
 *  not find. */
export type GlslEnvironment = (
  name: string,
  version: 100 | 300,
) => { defined: boolean; value: number | null };

export interface Token {
  text: string;
  kind: 'name' | 'number' | 'mark';
  line: number;
  /** The macros it came out of, which it is not expanded as again. */
  from?: readonly string[];
}
/** A directive the driver is to have, as it was written. */
export interface Directive {
  text: string;
  line: number;
  /** Before which token. */
  at: number;
}
export interface Tokens {
  /** GLSL ES's version. */
  version: 100 | 300;
  tokens: Token[];
  directives: Directive[];
  /** Whether the driver is to be handed the tokens and not the source. */
  rewritten: boolean;
}

/** A source this side does not read, with its line. */
export class GlslError extends Error {
  constructor(
    message: string,
    readonly line: number,
  ) {
    super(message);
  }
}

interface Macro {
  name: string;
  params: string[] | null;
  body: Token[];
}

const TOKEN =
  /[A-Za-z_]\w*|0[xX][\da-fA-F]+\w*|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?\w*|<<=|>>=|[-+*/%&|^<>=!]=|&&|\|\||\^\^|\+\+|--|<<|>>|[^\s\w]/g;
/** Every mark GLSL ES has: another is none a driver should be handed. */
const MARK =
  /^(?:[-+*/%&|^<>=!]=|<<=|>>=|&&|\|\||\^\^|\+\+|--|<<|>>|[-+*/%&|^~<>=!?:.,;(){}[\]])$/;
/** What a driver may define, by its shape. */
const RESERVED = /^(?:GL_|__)/;
/** How many tokens a source may come to: macros grow it without end. */
const MOST = 1 << 20;

function tokenize(text: string, line: number): Token[] {
  const tokens: Token[] = [];
  for (const [t] of text.matchAll(TOKEN)) {
    const c = t.charCodeAt(0);
    const digit = c >= 48 && c <= 57;
    const kind =
      digit || (c === 46 && t.length > 1)
        ? 'number'
        : c === 95 || ((c | 32) - 97) >>> 0 < 26
          ? 'name'
          : 'mark';
    if (kind === 'mark' && !MARK.test(t)) {
      throw new GlslError(`'${t}' : invalid character`, line);
    }
    tokens.push({ text: t, kind, line });
  }
  return tokens;
}

/** The source with its comments as spaces and its continued lines joined, each
 *  with as many lines as it had. */
function plain(source: string): { text: string; joined: boolean } {
  if (source.includes('\0')) throw new GlslError('invalid character', 1);
  // what ends a line or parts two words is not one thing to every driver
  let joined = /\r(?!\n)|[\v\f]/.test(source);
  let text = source.replace(/\r\n?/g, '\n');
  if (text.includes('\\')) {
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      const whole = [lines[i]];
      while (whole.at(-1)!.endsWith('\\') && i + whole.length < lines.length) {
        const next = lines[i + whole.length];
        whole.push(whole.pop()!.slice(0, -1), next);
        lines[i + whole.length - 1] = '';
      }
      if (whole.length > 1) {
        joined = true;
        lines[i] = whole.join('');
        i += whole.length - 1;
      }
    }
    text = lines.join('\n');
  }
  if (text.includes('/')) {
    const out: string[] = [];
    let at = 0;
    // what the line under way starts with, and the lines a directive's comment
    // ran over, owed after the directive
    let start = '';
    let owed = 0;
    const put = (piece: string): void => {
      const end = piece.indexOf('\n');
      if (end < 0) {
        if (start.length < 80) start += piece;
        out.push(piece);
        return;
      }
      start = piece.slice(piece.lastIndexOf('\n') + 1);
      out.push(piece.slice(0, end), '\n'.repeat(owed), piece.slice(end));
      owed = 0;
    };
    for (const found of text.matchAll(/\/\/[^\n]*|\/\*[^]*?(?:\*\/|$)/g)) {
      const [comment] = found;
      put(text.slice(at, found.index));
      at = found.index + comment.length;
      if (comment[1] === '/') continue;
      if (comment.length < 4 || !comment.endsWith('*/')) {
        const line = text.slice(0, found.index).split('\n').length;
        throw new GlslError('unterminated comment', line);
      }
      const lines = comment.split('\n').length - 1;
      put(' ');
      if (!lines) continue;
      if (/^\s*#/.test(start)) {
        owed += lines;
        joined = true;
      } else put('\n'.repeat(lines));
    }
    put(text.slice(at));
    text = out.join('');
  }
  const odd = text.search(/[^\t\n\v\f -~]/);
  if (odd >= 0) {
    throw new GlslError(
      'invalid character',
      text.slice(0, odd).split('\n').length,
    );
  }
  return { text, joined };
}

const sameBody = (a: Macro, b: Macro): boolean =>
  `${a.params}` === `${b.params}` &&
  a.body.map((t) => t.text).join(' ') === b.body.map((t) => t.text).join(' ');

export function readTokens(
  source: string,
  environment: GlslEnvironment,
): Tokens {
  const { text, joined } = plain(source);
  const result: Tokens = {
    version: 100,
    tokens: [],
    directives: [],
    rewritten: joined,
  };
  const { tokens, directives } = result;
  const macros = new Map<string, Macro>();
  /** The conditionals open: whether each is being read, and has been. */
  const open: { reads: boolean; read: boolean; around: boolean; last: boolean }[] = []; // prettier-ignore
  let reads = true;
  let numbered = false;
  let started = false;
  let grown = 0;
  /** What was read since the last directive, not yet expanded. */
  let waiting: Token[] = [];

  const defined = (name: string): boolean =>
    macros.has(name) ||
    (RESERVED.test(name) && environment(name, result.version).defined);

  /** What a name no source defined stands for, where the driver has it. */
  const given = (token: Token): Token | null => {
    if (!RESERVED.test(token.text)) return null;
    if (token.text === '__LINE__') {
      result.rewritten = true;
      if (numbered) throw new GlslError('__LINE__ after #line', token.line);
      return { text: `${token.line}`, kind: 'number', line: token.line };
    }
    if (token.text === '__FILE__') {
      result.rewritten = true;
      return { text: '0', kind: 'number', line: token.line };
    }
    const { value } = environment(token.text, result.version);
    return value === null
      ? null
      : { text: `${value}`, kind: 'number', line: token.line };
  };

  const expand = (list: Token[], whole: boolean): Token[] => {
    if (!list.some((t) => t.kind === 'name' && (macros.has(t.text) || RESERVED.test(t.text)))) return list; // prettier-ignore
    const out: Token[] = [];
    const left = list.slice().reverse();
    while (left.length) {
      if ((grown += 1) > MOST) {
        throw new GlslError('macros expand to too much', left.at(-1)!.line);
      }
      const token = left.pop()!;
      const macro = token.kind === 'name' ? macros.get(token.text) : undefined;
      if (!macro) {
        out.push((token.kind === 'name' && given(token)) || token);
        continue;
      }
      if (token.from?.includes(macro.name)) {
        // one inside itself, which drivers are known to differ on
        result.rewritten = true;
        out.push(token);
        continue;
      }
      const from = [...(token.from ?? []), macro.name];
      let body = macro.body;
      if (macro.params) {
        const next = left.at(-1);
        if (!next && whole) {
          throw new GlslError(
            `'${macro.name}' : macro call runs into a directive`,
            token.line,
          );
        }
        if (next?.text !== '(') {
          out.push(token);
          continue;
        }
        left.pop();
        const args: Token[][] = [[]];
        for (let deep = 1; ;) {
          const one = left.pop();
          if (!one) {
            throw new GlslError(
              `'${macro.name}' : unterminated macro call`,
              token.line,
            );
          }
          if (one.text === '(') deep += 1;
          else if (one.text === ')' && (deep -= 1) === 0) break;
          if (one.text === ',' && deep === 1) args.push([]);
          else args.at(-1)!.push(one);
        }
        if (!macro.params.length && args.length === 1 && !args[0].length) {
          args.pop();
        }
        if (args.length !== macro.params.length) {
          throw new GlslError(
            `'${macro.name}' : macro called with ${args.length} arguments, and takes ${macro.params.length}`,
            token.line,
          );
        }
        const full = args.map((arg) => expand(arg, false));
        body = macro.body.flatMap((t) => {
          const at = t.kind === 'name' ? macro.params!.indexOf(t.text) : -1;
          return at < 0 ? t : full[at];
        });
      }
      if ((grown += body.length) > MOST) {
        throw new GlslError('macros expand to too much', token.line);
      }
      for (let i = body.length - 1; i >= 0; i -= 1) {
        const one = body[i];
        left.push({
          ...one,
          line: token.line,
          from: one.from ? [...from, ...one.from] : from,
        });
      }
    }
    return out;
  };
  const flush = (whole: boolean): void => {
    if (!waiting.length) return;
    for (const token of expand(waiting, whole)) tokens.push(token);
    waiting = [];
    if (tokens.length > MOST) throw new GlslError('too long', 0);
  };

  /** An `#if`'s expression, in whole numbers of 32 bits. */
  const decide = (rest: string, line: number): boolean => {
    const raw = tokenize(rest, line);
    const asked: Token[] = [];
    for (let i = 0; i < raw.length; i += 1) {
      if (raw[i].text !== 'defined') {
        asked.push(raw[i]);
        continue;
      }
      const wrapped = raw[i + 1]?.text === '(';
      const name = raw[i + (wrapped ? 2 : 1)];
      if (name?.kind !== 'name' || (wrapped && raw[i + 3]?.text !== ')')) {
        throw new GlslError("'defined' : syntax error", line);
      }
      asked.push({
        text: defined(name.text) ? '1' : '0',
        kind: 'number',
        line,
      });
      i += wrapped ? 3 : 1;
    }
    const all = expand(asked, false);
    let at = 0;
    const primary = (live: boolean): number => {
      const token = all[at];
      at += 1;
      if (!token) throw new GlslError('#if : syntax error', line);
      if (token.text === '(') {
        const value = binary(0, live);
        if (all[at]?.text !== ')') throw new GlslError('#if : syntax error', line); // prettier-ignore
        at += 1;
        return value;
      }
      if (token.kind === 'mark') {
        if (token.text === '!') return primary(live) ? 0 : 1;
        if (token.text === '-') return -primary(live) | 0;
        if (token.text === '+') return primary(live);
        if (token.text === '~') return ~primary(live);
        throw new GlslError('#if : syntax error', line);
      }
      if (token.kind === 'name') {
        if (token.text === 'defined') {
          throw new GlslError("'defined' : comes out of a macro", line);
        }
        if (live) {
          throw new GlslError(`'${token.text}' : undefined in #if`, line);
        }
        return 0;
      }
      const value = wholeNumber(token.text);
      if (value === null) throw new GlslError(`'${token.text}' : not a whole number`, line); // prettier-ignore
      return value | 0;
    };
    const binary = (least: number, live: boolean): number => {
      let left = primary(live);
      for (;;) {
        const op = all[at]?.text;
        const rank = op === undefined ? undefined : RANKS[op];
        if (rank === undefined || rank < least) return left;
        at += 1;
        const needed =
          live && !(op === '&&' && !left) && !(op === '||' && left);
        const right = binary(rank + 1, needed);
        left = OPERATIONS[op!](left, right);
        if (Number.isNaN(left)) {
          if (live) throw new GlslError('#if : division by zero', line);
          left = 0;
        }
      }
    };
    const value = binary(0, true);
    if (at !== all.length) throw new GlslError('#if : syntax error', line);
    return value !== 0;
  };

  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const line = i + 1;
    const found = /^\s*#\s*(\w*)(.*)$/.exec(lines[i]);
    if (!found) {
      if (reads && /\S/.test(lines[i])) {
        started = true;
        for (const token of tokenize(lines[i], line)) waiting.push(token);
      }
      continue;
    }
    const [, name, rest] = found;
    // a macro's call may not run over what could change it
    if (reads || name === 'else' || name === 'elif' || name === 'endif') {
      flush(true);
    }
    switch (name) {
      case 'if':
      case 'ifdef':
      case 'ifndef': {
        let read = false;
        if (reads) {
          if (name === 'if') read = decide(rest, line);
          else {
            const asked = tokenize(rest, line);
            if (asked[0]?.kind !== 'name') throw new GlslError(`#${name} : syntax error`, line); // prettier-ignore
            if (asked.length > 1) result.rewritten = true;
            read = defined(asked[0].text) === (name === 'ifdef');
          }
        }
        open.push({ reads: read, read, around: reads, last: false });
        reads = read;
        break;
      }
      case 'elif':
      case 'else': {
        const one = open.at(-1);
        if (!one || one.last)
          throw new GlslError(`#${name} : unexpected`, line);
        const wants = one.around && !one.read;
        one.reads = wants && (name === 'else' || decide(rest, line));
        one.read ||= one.reads;
        one.last = name === 'else';
        reads = one.reads;
        if (name === 'else' && /\S/.test(rest)) result.rewritten = true;
        break;
      }
      case 'endif': {
        const one = open.pop();
        if (!one) throw new GlslError('#endif : unexpected', line);
        reads = one.around;
        if (/\S/.test(rest)) result.rewritten = true;
        break;
      }
      default:
        if (!reads) break;
        switch (name) {
          case '':
            if (/\S/.test(rest)) throw new GlslError('# : invalid directive', line); // prettier-ignore
            break;
          case 'define': {
            const made = /^\s+([A-Za-z_]\w*)(?:\(([^()]*)\)|(?!\S))(.*)$/.exec(rest); // prettier-ignore
            if (!made) throw new GlslError('#define : syntax error', line);
            const [, word, list, value] = made;
            if (/^(?:GL_|defined$|__(?:LINE|FILE|VERSION)__$)/.test(word)) {
              throw new GlslError(`'${word}' : a reserved name is not defined`, line); // prettier-ignore
            }
            const params =
              list === undefined
                ? null
                : /\S/.test(list)
                  ? list.split(',').map((p) => p.trim())
                  : [];
            if (
              params?.some((p) => !/^[A-Za-z_]\w*$/.test(p)) ||
              new Set(params).size !== (params?.length ?? 0)
            ) {
              // prettier-ignore
              throw new GlslError('#define : syntax error', line);
            }
            const macro = { name: word, params, body: tokenize(value, line) };
            // one whose brackets close past it takes a Mac's compiler down
            const count = (mark: string): number =>
              macro.body.filter((t) => t.text === mark).length;
            if (count('(') !== count(')')) result.rewritten = true;
            const before = macros.get(word);
            if (before && !sameBody(before, macro)) {
              throw new GlslError(`'${word}' : macro redefined`, line);
            }
            // a driver may have one of the name already
            if (word.startsWith('__')) result.rewritten = true;
            macros.set(word, macro);
            break;
          }
          case 'undef': {
            const word = /^\s+([A-Za-z_]\w*)\s*$/.exec(rest)?.[1];
            if (!word || RESERVED.test(word)) throw new GlslError('#undef : syntax error', line); // prettier-ignore
            macros.delete(word);
            break;
          }
          case 'error':
            throw new GlslError(`'#error' : ${rest.trim()}`, line);
          case 'version': {
            const said = /^\s+(\d+)(?:\s+(\w+))?\s*$/.exec(rest);
            const known = said && (said[1] === '300' ? said[2] === 'es' : said[1] === '100' && !said[2]); // prettier-ignore
            if (!known) throw new GlslError('#version : unsupported', line);
            if (started || directives.length || macros.size) {
              throw new GlslError(
                '#version : must come before anything else',
                line,
              );
            }
            result.version = said![1] === '300' ? 300 : 100;
            directives.push({ text: lines[i].trim(), line, at: 0 });
            break;
          }
          case 'line':
            if (!/^\s+\d+(?:\s+\d+)?\s*$/.test(rest)) throw new GlslError('#line : syntax error', line); // prettier-ignore
            numbered = true;
            directives.push({ text: lines[i].trim(), line, at: tokens.length });
            break;
          case 'extension':
          case 'pragma':
            directives.push({ text: lines[i].trim(), line, at: tokens.length });
            break;
          default:
            throw new GlslError(`#${name} : invalid directive`, line);
        }
    }
  }
  flush(false);
  if (open.length) throw new GlslError('#if : no #endif', lines.length);
  return result;
}

/** A whole number as GLSL writes one, or null: `1`, `0x1f`, `017`, `3u`. */
export function wholeNumber(text: string): number | null {
  const found = /^(?:(0[xX][\da-fA-F]+)|(0[0-7]*)|([1-9]\d*))[uU]?$/.exec(text);
  if (!found) return null;
  if (found[1]) return parseInt(found[1], 16);
  return found[2] ? parseInt(found[2], 8) : parseInt(found[3], 10);
}

const RANKS: Record<string, number> = {
  ...{ '||': 0, '&&': 1, '|': 2, '^': 3, '&': 4, '==': 5, '!=': 5 },
  ...{ '<': 6, '>': 6, '<=': 6, '>=': 6, '<<': 7, '>>': 7 },
  ...{ '+': 8, '-': 8, '*': 9, '/': 9, '%': 9 },
};
const OPERATIONS: Record<string, (a: number, b: number) => number> = {
  '||': (a, b) => +(a !== 0 || b !== 0),
  '&&': (a, b) => +(a !== 0 && b !== 0),
  '|': (a, b) => a | b,
  '^': (a, b) => a ^ b,
  '&': (a, b) => a & b,
  '==': (a, b) => +(a === b),
  '!=': (a, b) => +(a !== b),
  '<': (a, b) => +(a < b),
  '>': (a, b) => +(a > b),
  '<=': (a, b) => +(a <= b),
  '>=': (a, b) => +(a >= b),
  '<<': (a, b) => a << b,
  '>>': (a, b) => a >> b,
  '+': (a, b) => (a + b) | 0,
  '-': (a, b) => (a - b) | 0,
  '*': (a, b) => Math.imul(a, b),
  '/': (a, b) => (b ? (a / b) | 0 : NaN),
  '%': (a, b) => (b ? (a % b) | 0 : NaN),
};
