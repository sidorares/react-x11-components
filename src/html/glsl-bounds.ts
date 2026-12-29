// No index in a page's shader reaches outside what it indexes. GLSL leaves one
// that does undefined, and a driver may answer with whatever is beside the
// array: on a Mac the uniforms of another page's context, where two share a
// process. A browser has its shader translator hold each to its array, and so
// does this: an index that is not known to be in range goes through a function
// that puts it there, `u[i]` as `u[within((i), 4)]`.
//
// For that it reads the shader: its types, its scopes and what each expression
// comes to. It reads GLSL ES as it is written and not what a driver takes
// besides, and **what it cannot read does not compile**: a source passed on as
// it was would be the way round. One with nothing to put right is handed over
// byte for byte.
import { GlslError, readTokens, wholeNumber } from './glsl-tokens.js';
import type { GlslEnvironment, Token } from './glsl-tokens.js';

export type { GlslEnvironment };

/** How many there are of something: a number, or as the shader writes one
 *  only the driver knows (`gl_MaxDrawBuffers`). */
type Size = number | string | null;
interface Type {
  /** `float`, `int`, `uint`, `bool`, a sampler's name, `void`, or `struct`. */
  base: string;
  /** A vector's components, a matrix's rows, or 1. */
  rows: number;
  /** A matrix's columns, or 0. */
  columns: number;
  /** An array's sizes, the outermost first. */
  sizes: Size[];
  fields?: Map<string, Type>;
}
/** The least and the most a number may be, where that is known. */
type Range = readonly [number, number] | null;
interface Value {
  type: Type | null;
  range: Range;
}
interface Variable {
  type: Type;
  range: Range;
  /** Whether it is a loop's count. */
  counts?: boolean;
}
interface Overload {
  returns: Type;
  params: Type[];
  /** Whether it writes to a whole number of its caller's. */
  writes: boolean;
}

const scalar = (base: string): Type => ({ base, rows: 1, columns: 0, sizes: [] }); // prettier-ignore
const vector = (base: string, rows: number): Type => ({ base, rows, columns: 0, sizes: [] }); // prettier-ignore
const FLOAT = scalar('float');
const INT = scalar('int');
const UINT = scalar('uint');
const BOOL = scalar('bool');
const VEC4 = vector('float', 4);

const TYPES = new Map<string, Type>([
  ['void', scalar('void')],
  ['float', FLOAT],
  ['int', INT],
  ['uint', UINT],
  ['bool', BOOL],
]);
for (const [prefix, base] of [
  ['', 'float'],
  ['i', 'int'],
  ['u', 'uint'],
  ['b', 'bool'],
]) {
  for (const n of [2, 3, 4]) TYPES.set(`${prefix}vec${n}`, vector(base, n));
}
for (const c of [2, 3, 4]) {
  TYPES.set(`mat${c}`, { base: 'float', rows: c, columns: c, sizes: [] });
  for (const r of [2, 3, 4]) {
    TYPES.set(`mat${c}x${r}`, {
      base: 'float',
      rows: r,
      columns: c,
      sizes: [],
    });
  }
}
for (const prefix of ['', 'i', 'u']) {
  for (const kind of ['2D', '3D', 'Cube', '2DArray', 'ExternalOES']) {
    TYPES.set(`${prefix}sampler${kind}`, scalar(`${prefix}sampler${kind}`));
  }
}
for (const kind of ['2D', 'Cube', '2DArray']) {
  TYPES.set(`sampler${kind}Shadow`, scalar(`sampler${kind}Shadow`));
}
const QUALIFIERS = new Set([
  ...['const', 'in', 'out', 'inout', 'uniform', 'attribute', 'varying'],
  ...['centroid', 'flat', 'smooth', 'invariant', 'highp', 'mediump', 'lowp'],
]);
const depthRange: Type = {
  ...scalar('struct'),
  fields: new Map([['near', FLOAT], ['far', FLOAT], ['diff', FLOAT]]), // prettier-ignore
};
const GIVEN = new Map<string, Type>([
  ['gl_Position', VEC4],
  ['gl_PointSize', FLOAT],
  ['gl_FragCoord', VEC4],
  ['gl_FragColor', VEC4],
  ['gl_FrontFacing', BOOL],
  ['gl_PointCoord', vector('float', 2)],
  ['gl_VertexID', INT],
  ['gl_InstanceID', INT],
  ['gl_FragDepth', FLOAT],
  ['gl_FragDepthEXT', FLOAT],
  ['gl_DepthRange', depthRange],
  ['gl_FragData', { ...VEC4, sizes: ['gl_MaxDrawBuffers'] }],
]);
/** The driver's own constants, whole numbers all. */
const LIMIT = /^gl_M(?:ax|in)\w+$/;

/** The builtin functions whose type is not their widest argument's. */
const RETURNS: Record<string, (args: (Type | null)[]) => Type | null> = {
  length: () => FLOAT,
  distance: () => FLOAT,
  dot: () => FLOAT,
  determinant: () => FLOAT,
  any: () => BOOL,
  all: () => BOOL,
  cross: () => vector('float', 3),
  transpose: ([m]) => m && { ...m, rows: m.columns, columns: m.rows },
  outerProduct: ([c, r]) =>
    c && r && { ...FLOAT, rows: c.rows, columns: r.rows },
  floatBitsToInt: ([v]) => v && { ...v, base: 'int' },
  floatBitsToUint: ([v]) => v && { ...v, base: 'uint' },
  intBitsToFloat: ([v]) => v && { ...v, base: 'float' },
  uintBitsToFloat: ([v]) => v && { ...v, base: 'float' },
  isnan: ([v]) => v && { ...v, base: 'bool' },
  isinf: ([v]) => v && { ...v, base: 'bool' },
  packSnorm2x16: () => UINT,
  packUnorm2x16: () => UINT,
  packHalf2x16: () => UINT,
  unpackSnorm2x16: () => vector('float', 2),
  unpackUnorm2x16: () => vector('float', 2),
  unpackHalf2x16: () => vector('float', 2),
  textureSize: ([s]) => s && vector('int', /3D|Array/.test(s.base) ? 3 : 2),
};
for (const name of [
  'lessThan',
  'lessThanEqual',
  'greaterThan',
  'greaterThanEqual',
  'equal',
  'notEqual',
]) {
  // prettier-ignore
  RETURNS[name] = ([v]) => v && { ...v, base: 'bool' };
}
const WIDEST = new Set([
  ...['radians', 'degrees', 'sin', 'cos', 'tan', 'asin', 'acos', 'atan'],
  ...['sinh', 'cosh', 'tanh', 'asinh', 'acosh', 'atanh', 'pow', 'exp', 'log'],
  ...['exp2', 'log2', 'sqrt', 'inversesqrt', 'abs', 'sign', 'floor', 'trunc'],
  ...['round', 'roundEven', 'ceil', 'fract', 'mod', 'modf', 'min', 'max'],
  ...['clamp', 'mix', 'step', 'smoothstep', 'normalize', 'faceforward'],
  ...['reflect', 'refract', 'matrixCompMult', 'inverse', 'not', 'dFdx', 'dFdy'],
  'fwidth',
]);
const TEXTURE =
  /^(?:texture(?:2D|Cube|3D)(?:Proj)?(?:Lod|Grad)?(?:EXT)?|texelFetch(?:Offset)?|texture(?:Proj)?(?:Lod|Grad)?(?:Offset)?)$/;
/** Past this a sum may come round, in the 16 bits `mediump` may have. */
const FAR = 2 ** 15 - 1;

const within = (lo: number, hi: number): Range =>
  lo >= -FAR && hi <= FAR ? [lo, hi] : null;
const same = (a: Type, b: Type): boolean =>
  a.base === b.base &&
  a.rows === b.rows &&
  a.columns === b.columns &&
  a.fields === b.fields &&
  `${a.sizes}` === `${b.sizes}`;

/** What an index into a type comes to. */
function element(type: Type): Type | null {
  if (type.sizes.length) return { ...type, sizes: type.sizes.slice(1) };
  if (type.columns) return { ...type, columns: 0 };
  return type.rows > 1 ? { ...type, rows: 1 } : null;
}

/** A shader read through once, noting each index to be held. */
class Reader {
  /** What is to go before and after which token. */
  readonly before = new Map<number, string>();
  readonly after = new Map<number, string>();
  private _at = 0;
  private readonly _scopes: Map<string, Variable | Type>[] = [new Map()];
  private readonly _functions = new Map<string, Overload[]>();
  private _deep = 0;
  /** Whether what is read was read before, and is noted already. */
  private _noted = false;
  /** Whether what was read since a `[` names anything but a constant: one past
   *  the end is a shader no driver takes, and another is held. */
  private _loose = false;

  constructor(
    private readonly _tokens: Token[],
    private readonly _within: string,
  ) {}

  // --- tokens ------------------------------------------------------------------

  private _text(ahead = 0): string {
    return this._tokens[this._at + ahead]?.text ?? '';
  }

  private _is(text: string): boolean {
    return this._tokens[this._at]?.text === text;
  }

  private _fail(message: string, at = this._at): never {
    const token = this._tokens[Math.min(at, this._tokens.length - 1)];
    throw new GlslError(message, token?.line ?? 1);
  }

  private _unexpected(): never {
    const text = this._text();
    this._fail(text ? `'${text}' : syntax error` : 'unexpected end of source');
  }

  private _take(text: string): boolean {
    if (!this._is(text)) return false;
    this._at += 1;
    return true;
  }

  private _need(text: string): void {
    if (!this._take(text)) this._unexpected();
  }

  private _name(): string {
    const token = this._tokens[this._at];
    if (token?.kind !== 'name') this._unexpected();
    this._at += 1;
    return token.text;
  }

  /** The bracket that closes the one at `from`. */
  private _closing(from: number): number {
    let deep = 0;
    for (let i = from; i < this._tokens.length; i += 1) {
      const { text } = this._tokens[i];
      if (text === '(' || text === '[' || text === '{') deep += 1;
      else if (text === ')' || text === ']' || text === '}') {
        deep -= 1;
        if (!deep) return i;
      }
    }
    return this._fail('unexpected end of source', from);
  }

  // --- scopes ------------------------------------------------------------------

  private _found(name: string): Variable | Type | undefined {
    for (let i = this._scopes.length - 1; i >= 0; i -= 1) {
      const found = this._scopes[i].get(name);
      if (found) return found;
    }
    return undefined;
  }

  private _typeNamed(name: string): Type | undefined {
    const found = this._found(name);
    if (found) return 'base' in found ? found : undefined;
    return TYPES.get(name);
  }

  private _declare(name: string, what: Variable | Type): void {
    const scope = this._scopes.at(-1)!;
    const before = scope.get(name);
    if (before) {
      // the same again is what a shader put together from parts has, and a
      // driver has its own word on; another of one name has two readings
      const a = 'base' in before ? before : before.type;
      const b = 'base' in what ? what : what.type;
      const [p, q] = [before, what].map((v) =>
        'range' in v ? `${v.range}` : '',
      );
      if (p !== q || 'base' in before !== 'base' in what || !same(a, b)) {
        this._fail(`'${name}' : redefinition`, this._at - 1);
      }
    }
    scope.set(name, what);
  }

  // --- declarations --------------------------------------------------------------

  shader(): void {
    while (this._at < this._tokens.length) {
      if (!this._take(';')) this._external();
    }
  }

  private _external(): void {
    if (this._precision()) return;
    const { constant } = this._qualifiers();
    if (this._take(';')) return;
    const token = this._tokens[this._at];
    // `invariant gl_Position;`, of what is declared already
    if (
      token?.kind === 'name' &&
      !this._typeNamed(token.text) &&
      token.text !== 'struct'
    ) {
      if (this._text(1) === '{') return this._block();
      do this._name();
      while (this._take(','));
      return this._need(';');
    }
    const type = this._type();
    if (this._take(';')) return;
    if (this._text(1) === '(') return this._function(type);
    this._declarators(type, constant);
  }

  private _precision(): boolean {
    if (!this._take('precision')) return false;
    this._name();
    this._name();
    this._need(';');
    return true;
  }

  private _qualifiers(): { constant: boolean; writes: boolean } {
    let constant = false;
    let writes = false;
    for (;;) {
      const text = this._text();
      if (text === 'layout') {
        this._at += 1;
        if (!this._is('(')) this._unexpected();
        const end = this._closing(this._at);
        for (let i = this._at + 1; i < end; i += 1) {
          if (!/^(?:\w+|[,=])$/.test(this._tokens[i].text)) this._fail(`'${this._tokens[i].text}' : syntax error`, i); // prettier-ignore
        }
        this._at = end + 1;
      } else if (QUALIFIERS.has(text)) {
        this._at += 1;
        constant ||= text === 'const';
        writes ||= text === 'out' || text === 'inout';
      } else return { constant, writes };
    }
  }

  /** `[4]`, `[N]`, `[]`: each size there is. */
  private _sizes(): Size[] {
    const sizes: Size[] = [];
    while (this._take('[')) {
      if (this._take(']')) {
        sizes.push(null);
        continue;
      }
      const from = this._at;
      const { range } = this._conditional();
      const to = this._at;
      this._need(']');
      if (range && range[0] === range[1] && range[0] > 0) {
        sizes.push(range[0]);
        continue;
      }
      const words = this._tokens.slice(from, to).map((t) => t.text);
      if (!words.every((w) => LIMIT.test(w) || /^(?:\d+|[-+*/()])$/.test(w))) {
        this._fail('array size must be a constant above 0', from);
      }
      sizes.push(words.length > 1 ? `(${words.join(' ')})` : words[0]);
    }
    return sizes;
  }

  private _type(): Type {
    if (this._is('struct')) return this._struct();
    const at = this._at;
    const type = this._typeNamed(this._name());
    if (!type) this._fail(`'${this._tokens[at].text}' : undeclared type`, at);
    const sizes = this._sizes();
    return sizes.length ? { ...type, sizes: [...sizes, ...type.sizes] } : type;
  }

  private _struct(): Type {
    this._need('struct');
    const name = this._is('{') ? null : this._name();
    this._need('{');
    const type: Type = { ...scalar('struct'), fields: this._fields() };
    if (name) this._declare(name, type);
    return type;
  }

  private _fields(): Map<string, Type> {
    const fields = new Map<string, Type>();
    while (!this._take('}')) {
      this._qualifiers();
      // `layout(row_major) uniform;` in a block says nothing of a field
      const type = this._type();
      do {
        const name = this._name();
        if (fields.has(name)) this._fail(`'${name}' : redefinition`, this._at - 1); // prettier-ignore
        fields.set(name, this._sized(type));
      } while (this._take(','));
      this._need(';');
    }
    return fields;
  }

  /** A type with the sizes after a name put before its own. */
  private _sized(type: Type): Type {
    const sizes = this._sizes();
    return sizes.length ? { ...type, sizes: [...sizes, ...type.sizes] } : type;
  }

  /** `uniform B { … } name[2];`, whose fields are names of their own where it
   *  has none. */
  private _block(): void {
    this._name();
    this._need('{');
    const fields = this._fields();
    if (this._take(';')) {
      for (const [name, type] of fields) this._declare(name, { type, range: null }); // prettier-ignore
      return;
    }
    const name = this._name();
    const type = this._sized({ ...scalar('struct'), fields });
    this._need(';');
    this._declare(name, { type, range: null });
  }

  private _declarators(type: Type, constant: boolean): void {
    do {
      // `float, a;`, whose first declares nothing
      if (this._is(',')) continue;
      const name = this._name();
      const own = this._sized(type);
      let range: Range = null;
      if (this._take('=')) {
        const value = this._assignment();
        if (constant && own.rows === 1 && !own.sizes.length) {
          range = value.range;
        }
        if (own.sizes.includes(null)) {
          const given = value.type?.sizes;
          if (!given || given.length !== own.sizes.length) {
            this._fail(`'${name}' : array of no known size`);
          }
          own.sizes = own.sizes.map((size, i) => size ?? given[i]);
        }
      }
      // what it is given is read before there is one of its name
      this._declare(name, { type: own, range });
    } while (this._take(','));
    this._need(';');
  }

  private _function(returns: Type): void {
    const name = this._name();
    this._need('(');
    const params: { type: Type; name: string | null; writes: boolean }[] = [];
    if (this._is('void') && this._text(1) === ')') this._at += 1;
    while (!this._take(')')) {
      const { writes } = this._qualifiers();
      const type = this._type();
      const word =
        this._tokens[this._at]?.kind === 'name' ? this._name() : null;
      params.push({ type: this._sized(type), name: word, writes });
      if (!this._is(')')) this._need(',');
    }
    const types = params.map((p) => p.type);
    let list = this._functions.get(name);
    if (!list) this._functions.set(name, (list = []));
    const writes = params.some(
      (p) => p.writes && (p.type.base === 'int' || p.type.base === 'uint'),
    );
    const told = list.find(
      (one) =>
        one.params.length === types.length &&
        one.params.every((t, i) => same(t, types[i])),
    );
    if (told) told.writes ||= writes;
    else list.push({ returns, params: types, writes });
    if (this._take(';')) return;
    this._need('{');
    this._scopes.push(new Map());
    for (const { type, name: word } of params) {
      if (word) this._declare(word, { type, range: null });
    }
    this._scopes.push(new Map());
    this._statements();
    this._scopes.pop();
    this._scopes.pop();
  }

  // --- statements ----------------------------------------------------------------

  private _statements(): void {
    while (!this._take('}')) {
      if (this._at >= this._tokens.length) this._unexpected();
      this._statement();
    }
  }

  private _scoped(): void {
    this._scopes.push(new Map());
    this._statement();
    this._scopes.pop();
  }

  private _statement(): void {
    switch (this._text()) {
      case '{':
        this._at += 1;
        this._scopes.push(new Map());
        this._statements();
        this._scopes.pop();
        return;
      case ';':
        this._at += 1;
        return;
      case 'if':
        this._at += 1;
        this._need('(');
        this._expression();
        this._need(')');
        this._scoped();
        if (this._take('else')) this._scoped();
        return;
      case 'for':
        return this._for();
      case 'while':
        this._at += 1;
        this._need('(');
        this._scopes.push(new Map());
        this._condition();
        this._need(')');
        this._scoped();
        this._scopes.pop();
        return;
      case 'do':
        this._at += 1;
        this._scoped();
        this._need('while');
        this._need('(');
        this._expression();
        this._need(')');
        return this._need(';');
      case 'switch':
        this._at += 1;
        this._need('(');
        this._expression();
        this._need(')');
        if (!this._is('{')) this._unexpected();
        return this._statement();
      case 'case':
        this._at += 1;
        this._expression();
        return this._need(':');
      case 'default':
        this._at += 1;
        return this._need(':');
      case 'return':
        this._at += 1;
        if (!this._is(';')) this._expression();
        return this._need(';');
      case 'break':
      case 'continue':
      case 'discard':
        this._at += 1;
        return this._need(';');
    }
    if (this._precision()) return;
    if (this._declares()) {
      const { constant } = this._qualifiers();
      const type = this._type();
      if (this._take(';')) return;
      return this._declarators(type, constant);
    }
    this._expression();
    this._need(';');
  }

  /** Whether a statement declares: it starts with a qualifier, or a type that
   *  a name comes after and not what makes one. */
  private _declares(): boolean {
    const token = this._tokens[this._at];
    if (token?.kind !== 'name') return false;
    if (QUALIFIERS.has(token.text) || token.text === 'struct') return true;
    if (!this._typeNamed(token.text)) return false;
    let i = this._at + 1;
    while (this._tokens[i]?.text === '[') i = this._closing(i) + 1;
    const next = this._tokens[i];
    return next?.kind === 'name' || next?.text === ';' || next?.text === ',';
  }

  private _condition(): void {
    if (!this._declares()) {
      this._expression();
      return;
    }
    this._qualifiers();
    const type = this._type();
    const name = this._name();
    this._need('=');
    this._assignment();
    this._declare(name, { type, range: null });
  }

  private _for(): void {
    this._at += 1;
    this._need('(');
    this._scopes.push(new Map());
    const from = this._at;
    if (!this._take(';')) {
      if (this._declares()) {
        const { constant } = this._qualifiers();
        this._declarators(this._type(), constant);
      } else {
        this._expression();
        this._need(';');
      }
    }
    const condition = this._at;
    if (!this._is(';')) this._condition();
    this._need(';');
    const step = this._at;
    if (!this._is(')')) this._expression();
    const end = this._at;
    this._need(')');
    const counts = this._counts(from, condition, step, end);
    if (counts) {
      counts.variable.range = counts.range;
      counts.variable.counts = true;
    }
    this._scoped();
    if (counts) counts.variable.range = null;
    this._scopes.pop();
  }

  /** What `for (int i = 0; i < 4; i++)` has `i` be in its body, where nothing
   *  there writes to it: most loops over an array are one, and each index of
   *  theirs is in range as it is. */
  private _counts(
    from: number,
    condition: number,
    step: number,
    end: number,
  ): { variable: Variable; range: Range } | null {
    const words = (a: number, b: number): string[] =>
      this._tokens.slice(a, b).map((t) => t.text);
    const start = words(from, condition - 1);
    while (/^(?:high|medium|low)p$/.test(start[0])) start.shift();
    const [type, name, equals] = start;
    if (equals !== '=' || (type !== 'int' && type !== 'uint')) return null;
    const variable = this._scopes.at(-1)!.get(name);
    if (!variable || 'base' in variable) return null;
    const test = words(condition, step - 1);
    const next = words(step, end);
    if (test[0] !== name || test.length < 3) return null;
    // `j < (j += 3, 4)`, whose body has another `j` than was compared
    if (
      test.includes(name, 1) ||
      next.indexOf(name) !== next.lastIndexOf(name)
    ) {
      return null;
    }
    // each is asked again for what it comes to
    const first = this._again(
      condition - 1 - (start.length - 3),
      condition - 1,
    );
    const last = this._again(condition + 2, step - 1);
    if (!first || !last || first[0] !== first[1] || last[0] !== last[1]) {
      return null;
    }
    let by = 0;
    if (next.length === 2) {
      const [a, b] = next[0] === name ? [next[1], ''] : [next[0], next[1]];
      if (b && b !== name) return null;
      by = a === '++' ? 1 : a === '--' ? -1 : 0;
    } else if (next[0] === name && (next[1] === '+=' || next[1] === '-=')) {
      const much = this._again(step + 2, end);
      if (much && much[0] === much[1] && much[0] > 0) {
        by = next[1] === '+=' ? much[0] : -much[0];
      }
    }
    // one that counts a uint down goes round at 0
    if (!by || (by < 0 && type === 'uint') || this._writes(name, end + 1)) {
      return null;
    }
    const op = test[1];
    let range: Range;
    if (by > 0 && op === '<')
      range = [first[0], Math.max(first[0], last[0] - 1)]; // prettier-ignore
    else if (by > 0 && op === '<=')
      range = [first[0], Math.max(first[0], last[0])]; // prettier-ignore
    else if (by < 0 && op === '>')
      range = [Math.min(first[0], last[0] + 1), first[0]]; // prettier-ignore
    else if (by < 0 && op === '>=')
      range = [Math.min(first[0], last[0]), first[0]]; // prettier-ignore
    else return null;
    return { variable, range: within(range[0], range[1] + Math.abs(by)) && range }; // prettier-ignore
  }

  /** The range of an expression already read, all of `from` to `to`. */
  private _again(from: number, to: number): Range {
    const at = this._at;
    this._at = from;
    this._noted = true;
    const { range } = this._conditional();
    this._noted = false;
    const whole = this._at === to;
    this._at = at;
    return whole ? range : null;
  }

  /** Whether the statement at `from` may write to a whole number `name`. */
  private _writes(name: string, from: number): boolean {
    let to = from;
    if (this._tokens[from]?.text === '{') to = this._closing(from);
    else {
      // one of no block is read to its `;`, and is no other statement's start
      while (to < this._tokens.length && this._tokens[to].text !== ';') to += 1;
      if (/^(?:for|while|do|if|switch)$/.test(this._tokens[from]?.text)) return true; // prettier-ignore
    }
    let calls = false;
    for (const list of this._functions.values()) calls ||= list.some((one) => one.writes); // prettier-ignore
    for (let i = from; i <= to; i += 1) {
      const token = this._tokens[i];
      if (!token || token.text !== name) continue;
      let a = i - 1;
      let b = i + 1;
      while (this._tokens[a]?.text === '(' && this._tokens[b]?.text === ')') {
        a -= 1;
        b += 1;
      }
      const [prior, next] = [this._tokens[a]?.text, this._tokens[b]?.text];
      if (prior === '++' || prior === '--') return true;
      if (/^(?:\+\+|--|(?:[-+*/%&|^]|<<|>>)?=)$/.test(next ?? '')) return true;
      // handed whole to a function that may write to it
      const handed = /^[(,]$/.test(this._tokens[i - 1]?.text) && /^[),]$/.test(this._tokens[i + 1]?.text); // prettier-ignore
      if (handed && calls) return true;
    }
    return false;
  }

  // --- expressions -----------------------------------------------------------------

  private _expression(): Value {
    let value = this._assignment();
    while (this._take(',')) value = this._assignment();
    return value;
  }

  private _assignment(): Value {
    const value = this._conditional();
    if (!/^(?:[-+*/%&|^]|<<|>>)?=$/.test(this._text())) return value;
    this._at += 1;
    this._assignment();
    return { type: value.type, range: null };
  }

  private _conditional(): Value {
    if ((this._deep += 1) > 200) this._fail('nested too deep');
    let value = this._binary(0);
    if (this._take('?')) {
      const a = this._assignment();
      this._need(':');
      const b = this._assignment();
      const { range: p } = a;
      const { range: q } = b;
      value = {
        type: a.type ?? b.type,
        range: p && q && [Math.min(p[0], q[0]), Math.max(p[1], q[1])],
      };
      if (a.type && b.type && !same(a.type, b.type)) value.type = null;
    }
    this._deep -= 1;
    return value;
  }

  private _binary(least: number): Value {
    let left = this._unary();
    for (;;) {
      const op = this._text();
      const rank = RANKS.get(op);
      if (rank === undefined || rank < least) return left;
      this._at += 1;
      const at = this._at - 1;
      const right = this._binary(rank + 1);
      if ((op === '==' || op === '!=') && left.type && samples(left.type)) {
        this._fail(`'${op}' : a sampler is not compared`, at);
      }
      left = {
        type: resultOf(op, left.type, right.type),
        range: rangeOf(op, left, right),
      };
    }
  }

  private _unary(): Value {
    const op = this._text();
    if (!/^(?:\+\+|--|[-+!~])$/.test(op)) return this._postfix();
    this._at += 1;
    if ((this._deep += 1) > 200) this._fail('nested too deep');
    const { type, range } = this._unary();
    this._deep -= 1;
    if (op === '+') return { type, range };
    if (op !== '-' || !range || type?.base === 'uint') {
      return { type, range: null };
    }
    return { type, range: [-range[1], -range[0]] };
  }

  private _postfix(): Value {
    let value = this._primary();
    for (;;) {
      if (this._is('[')) value = this._index(value);
      else if (this._take('.')) value = this._field(value);
      else if (this._is('++') || this._is('--')) {
        this._at += 1;
        value = { type: value.type, range: null };
      } else return value;
    }
  }

  /** `base[…]`: held to what it indexes, where it may be past it. */
  private _index({ type }: Value): Value {
    this._need('[');
    const from = this._at;
    const around = this._loose;
    this._loose = false;
    const { range } = this._expression();
    const to = this._at;
    this._need(']');
    const known = !this._loose && range && range[0] === range[1];
    this._loose ||= around;
    if (!type) {
      // something of the driver's: a component or a column by its number is
      // the driver's to check, and any other index nobody would
      if (!known || range[0] < 0 || range[0] > 3) {
        this._fail('an index into what has no known size', from);
      }
      return { type: null, range: null };
    }
    const of = element(type);
    if (!of) this._fail('an index into what has no elements', from);
    const size = type.sizes.length ? type.sizes[0] : type.columns || type.rows;
    if (size === null) this._fail('an index into an array of no known size', from); // prettier-ignore
    if (typeof size === 'number') {
      if (range && range[0] >= 0 && range[1] < size) return { type: of, range: null }; // prettier-ignore
      if (known) {
        this._fail(`Index ${range[0]} beyond bounds (size ${size})`, from);
      }
    } else if (known && range[0] === 0) return { type: of, range: null };
    if (this._noted) return { type: of, range: null };
    this.before.set(from, `${this._within}((${this.before.get(from) ?? ''}`);
    this.after.set(to - 1, `${this.after.get(to - 1) ?? ''}),${size})`);
    return { type: of, range: null };
  }

  private _field({ type }: Value): Value {
    const name = this._name();
    if (name === 'length' && this._is('(')) {
      this._need('(');
      this._need(')');
      const size = type?.sizes[0];
      return {
        type: INT,
        range: typeof size === 'number' ? [size, size] : null,
      };
    }
    if (!type || type.sizes.length || type.columns) return { type: null, range: null }; // prettier-ignore
    if (type.fields)
      return { type: type.fields.get(name) ?? null, range: null };
    if (!/^(?:[xyzw]{1,4}|[rgba]{1,4}|[stpq]{1,4})$/.test(name)) {
      return { type: null, range: null };
    }
    return { type: { ...type, rows: name.length }, range: null };
  }

  private _primary(): Value {
    const token = this._tokens[this._at];
    if (!token) this._unexpected();
    if (token.kind === 'number') {
      this._at += 1;
      return literal(token.text);
    }
    if (this._take('(')) {
      const value = this._expression();
      this._need(')');
      return value;
    }
    if (token.kind !== 'name') this._unexpected();
    if (token.text === 'true' || token.text === 'false') {
      this._at += 1;
      return { type: BOOL, range: null };
    }
    const named = this._typeNamed(token.text);
    if (named) return this._made();
    this._at += 1;
    if (this._is('(')) return this._call(token.text);
    const found = this._found(token.text);
    if (found && !('base' in found)) {
      if (!found.range || found.counts) this._loose = true;
      return { type: found.type, range: found.range };
    }
    if (LIMIT.test(token.text)) return { type: INT, range: null };
    this._loose = true;
    return { type: GIVEN.get(token.text) ?? null, range: null };
  }

  private _args(): Value[] {
    this._need('(');
    const args: Value[] = [];
    if (this._is('void') && this._text(1) === ')') this._at += 1;
    while (!this._take(')')) {
      args.push(this._assignment());
      if (!this._is(')')) this._need(',');
    }
    return args;
  }

  /** `vec4(…)`, `float[3](…)`, `S(…)`. */
  private _made(): Value {
    const type = this._type();
    const args = this._args();
    let { sizes } = type;
    if (sizes[0] === null) sizes = [args.length, ...sizes.slice(1)];
    if (sizes.length > 1 && sizes.includes(null)) {
      sizes = sizes.map(
        (size, i) => size ?? args[0]?.type?.sizes[i - 1] ?? null,
      );
    }
    const made = { ...type, sizes };
    const [one] = args;
    const whole = !sizes.length && type.rows === 1 && args.length === 1;
    if (
      !whole ||
      !one.range ||
      !one.type ||
      one.type.sizes.length ||
      one.type.rows > 1
    ) {
      // prettier-ignore
      return { type: made, range: null };
    }
    const [lo, hi] = one.range;
    if (type.base === 'bool' || (type.base === 'uint' && lo < 0)) {
      return { type: made, range: null };
    }
    return { type: made, range: [lo, hi] };
  }

  private _call(name: string): Value {
    const at = this._at - 1;
    const args = this._args();
    const own = this._functions.get(name);
    const fits = own?.filter((one) => one.params.length === args.length);
    if (fits?.length) {
      const [first] = fits;
      const ours = !RETURNS[name] && !WIDEST.has(name) && !TEXTURE.test(name);
      if (ours && fits.every((one) => same(one.returns, first.returns))) {
        return { type: first.returns, range: null };
      }
      const exact = fits.filter((one) =>
        one.params.every((t, i) => {
          const given = args[i].type;
          return given && same(t, given);
        }),
      );
      return {
        type: exact.length === 1 ? exact[0].returns : null,
        range: null,
      };
    }
    const types = args.map((a) => a.type);
    if (RETURNS[name]) return { type: RETURNS[name](types), range: null };
    if (TEXTURE.test(name)) {
      const [of] = types;
      if (!of) return { type: null, range: null };
      if (of.base.endsWith('Shadow')) return { type: FLOAT, range: null };
      const base = { i: 'int', u: 'uint', s: 'float' }[of.base[0]];
      return { type: base ? vector(base, 4) : null, range: null };
    }
    // one a driver has besides may write to what it is handed, a loop's count
    // among it
    if (!WIDEST.has(name)) {
      this._fail(`'${name}' : no matching overloaded function found`, at);
    }
    if (types.includes(null)) return { type: null, range: null }; // prettier-ignore
    const type = (types as Type[]).reduce((a, b) => (b.rows > a.rows ? b : a));
    if (
      name === 'clamp' &&
      args.length === 3 &&
      (type.base === 'int' || type.base === 'uint')
    ) {
      // prettier-ignore
      const [, lo, hi] = args;
      if (lo.range && hi.range && lo.range[1] <= hi.range[0]) {
        return { type, range: [lo.range[0], hi.range[1]] };
      }
    }
    if ((name === 'min' || name === 'max') && args.length === 2) {
      const [p, q] = args.map((a) => a.range);
      if (p && q && type.rows === 1) {
        return {
          type,
          range: [Math[name](p[0], q[0]), Math[name](p[1], q[1])],
        };
      }
    }
    return { type, range: null };
  }
}

const RANKS = new Map<string, number>([
  ...(['||'] as const).map((op): [string, number] => [op, 0]),
  ...[['^^', 1], ['&&', 2], ['|', 3], ['^', 4], ['&', 5], ['==', 6], ['!=', 6]] as [string, number][], // prettier-ignore
  ...[['<', 7], ['>', 7], ['<=', 7], ['>=', 7], ['<<', 8], ['>>', 8]] as [string, number][], // prettier-ignore
  ...[['+', 9], ['-', 9], ['*', 10], ['/', 10], ['%', 10]] as [string, number][], // prettier-ignore
]);

function literal(text: string): Value {
  const whole = wholeNumber(text);
  if (whole !== null) {
    return { type: /u$/i.test(text) ? UINT : INT, range: within(whole, whole) };
  }
  const real = /^((?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)[fF]?$/.exec(text);
  if (!real) throw new GlslError(`'${text}' : not a number`, 0);
  // a fraction is not the same number in every precision
  const value = Number(real[1]);
  return {
    type: FLOAT,
    range: Number.isInteger(value) ? within(value, value) : null,
  };
}

/** What an operator's result is, by what it is between. */
function resultOf(op: string, a: Type | null, b: Type | null): Type | null {
  if (/^(?:\|\||&&|\^\^|[=!<>]=|[<>])$/.test(op)) return BOOL;
  if (!a || !b) return null;
  if (a.sizes.length || b.sizes.length || a.fields || b.fields) return null;
  if (op === '*' && (a.columns || b.columns)) {
    if (a.columns && b.columns) return { ...a, columns: b.columns };
    if (a.columns && b.rows > 1) return { ...a, columns: 0 };
    if (b.columns && a.rows > 1) return { ...b, columns: 0, rows: b.columns };
  }
  if (a.columns || b.columns) return a.columns ? a : b;
  return b.rows > a.rows ? b : a;
}

/** The least and the most an operator's result may be. */
function rangeOf(op: string, a: Value, b: Value): Range {
  const base = a.type?.base;
  if (!base || !b.type || base !== b.type.base) return null;
  if (a.type!.rows > 1 || b.type.rows > 1) return null;
  const whole = base === 'int' || base === 'uint';
  if (!whole && base !== 'float') return null;
  const [p, q] = [a.range, b.range];
  let out: Range = null;
  if (whole && op === '%' && q && q[0] === q[1] && q[0] > 0) {
    if (base === 'uint' || (p && p[0] >= 0)) out = [0, q[0] - 1];
  } else if (whole && op === '&') {
    const most = [p, q].filter((r) => r && r[0] >= 0).map((r) => r![1]);
    if (most.length) out = [0, Math.min(...most)];
  } else if (p && q) {
    if (op === '+') out = [p[0] + q[0], p[1] + q[1]];
    else if (op === '-') out = [p[0] - q[1], p[1] - q[0]];
    else if (op === '*') {
      const all = [p[0] * q[0], p[0] * q[1], p[1] * q[0], p[1] * q[1]];
      out = [Math.min(...all), Math.max(...all)];
    } else if (whole && op === '/' && q[0] === q[1] && q[0] > 0) {
      out = [Math.trunc(p[0] / q[0]), Math.trunc(p[1] / q[0])];
    } else if (op === '<<' && whole && p[0] >= 0 && q[0] >= 0 && q[1] < 31) {
      out = [p[0] * 2 ** q[0], p[1] * 2 ** q[1]];
    } else if (op === '>>' && whole && p[0] >= 0 && q[0] >= 0 && q[1] < 31) {
      out = [p[0] >> q[1], p[1] >> q[0]];
    }
  }
  // a uint below 0 is one past 2^31
  if (!out || (base === 'uint' && out[0] < 0)) return null;
  return within(out[0], out[1]);
}

/** Whether a source, its comments out, has what takes a Mac's compiler down
 *  with the process, so that it is read however few its indexes are: structs
 *  compared that may hold a sampler, which the reader refuses, and a macro
 *  whose brackets do not close in it, which it expands. */
function crashes(code: string): boolean {
  if (/\bstruct\b/.test(code) && /[=!]=/.test(code) && code.includes('sampler') && !/#\s*version\s+300/.test(code)) return true; // prettier-ignore
  for (const [line] of code.matchAll(/#[^\S\r\n]*define\b[^\r\n]*/g)) {
    let open = 0;
    for (const c of line) open += c === '(' ? 1 : c === ')' ? -1 : 0;
    if (open) return true;
  }
  return false;
}

/** Whether a sampler is in a type, which GLSL compares none of. */
const samples = (type: Type): boolean =>
  type.base.includes('sampler') ||
  [...(type.fields?.values() ?? [])].some(samples);

/** A shader the driver is to have, or why there is none to give it. */
export type BoundShader = { source: string } | { log: string };

/**
 * A page's shader with every index in it held to what it indexes. The same
 * string where none needs it, and a log in place of a source where it is not
 * one this reads.
 */
export function boundShader(
  source: string,
  environment: GlslEnvironment,
): BoundShader {
  // nothing is indexed, or nothing but by a number, which a driver checks
  if (!source.includes('\\') && /^[\t\n\r -~]*$/.test(source)) {
    const code = source.includes('/')
      ? source.replace(/\/\*[^]*?\*\/|\/\/[^\n\r]*/g, ' ')
      : source;
    if (
      !/\[(?!\s*\d+\s*\])|\/\*|##|\bbuffer\b/.test(code) &&
      !/#\s*version\b(?![ \t]+(?:100|300[ \t]+es)[ \t]*[\r\n])/.test(code) &&
      !crashes(code)
    ) {
      return { source };
    }
  }
  try {
    const read = readTokens(source, environment);
    const { tokens, version } = read;
    let name = 'rx_within';
    for (let n = 0; source.includes(name); n += 1) name = `rx_within${n}`;
    const reader = new Reader(tokens, name);
    reader.shader();
    if (!reader.before.size && !read.rewritten) return { source };
    let helper = '';
    if (reader.before.size) {
      helper = `int ${name}(int i,int n){return i<0?0:i<n?i:n-1;}`;
      if (version === 300) {
        helper += `int ${name}(uint i,int n){return i<uint(n)?int(i):n-1;}`;
      }
    }
    // each token on the line it was on, so that a driver's log says the
    // page's own lines
    let out = '';
    let line = 1;
    let fresh = true;
    const to = (next: number): void => {
      if (next <= line) return;
      out += '\n'.repeat(next - line);
      line = next;
      fresh = true;
    };
    let next = 0;
    const { directives } = read;
    for (let i = 0; i <= tokens.length; i += 1) {
      for (; next < directives.length && directives[next].at <= i; next += 1) {
        const one = directives[next];
        to(one.line);
        out += fresh ? one.text : `\n${one.text}`;
        out += '\n';
        line += 1;
        fresh = true;
      }
      const token = tokens[i];
      if (!token) break;
      to(token.line);
      if (helper) {
        out += helper;
        helper = '';
      }
      out += `${fresh ? '' : ' '}${reader.before.get(i) ?? ''}${token.text}${reader.after.get(i) ?? ''}`; // prettier-ignore
      fresh = false;
    }
    return { source: out };
  } catch (error) {
    if (error instanceof GlslError) {
      return { log: `ERROR: 0:${error.line || 1}: ${error.message}\n` };
    }
    if (error instanceof RangeError) {
      return { log: 'ERROR: 0:1: nested too deep\n' };
    }
    throw error;
  }
}
