// A page's shaders, with each index held to what it indexes (`glsl-bounds.ts`).
// It needs no GPU: what a shader comes to is worked out here, over arrays that
// say when they are read past their end.
import assert from 'node:assert/strict';
import test from 'node:test';

import { boundShader } from '../../src/html/glsl-bounds.js';
import { GpuContext } from '../../src/html/webgl.js';
import { mulberry32 } from '../mulberry32.js';

const DEFINED: Record<string, number> = { GL_ES: 1, __VERSION__: 300 };
const environment = (name: string) => ({
  defined: name in DEFINED,
  value: DEFINED[name] ?? null,
});
const HEAD = `#version 300 es
precision highp float;
struct S { float a[3]; mat3 m; };
uniform vec4 u[4]; uniform int i; uniform uint k; uniform S s[2];
uniform sampler2D t; uniform B { vec4 w[8]; mat4x3 z; } b;
uniform C { vec2 bare[5]; };
in vec4 v[2]; out vec4 o;
float f(in float q[2], int n) { return q[n]; }
`;
/** What the reader makes of a source, without its spaces. */
function held(source: string): string {
  const made = boundShader(source, environment);
  assert.ok('source' in made, 'log' in made ? made.log : '');
  return made.source.replace(/\s+/g, '');
}
const body = (code: string): string => `${HEAD}void main() {\n${code}\n}`;

test('an index that may be past what it indexes is held to it', () => {
  // each index held, and to how many
  for (const [code, ...wanted] of [
    ['o = u[i];', 'u[rx_within((i),4)]'],
    ['o = u[k];', 'u[rx_within((k),4)]'],
    ['o[i] = 1.0;', 'o[rx_within((i),4)]'],
    ['o.xy[i] += 1.0;', 'o.xy[rx_within((i),2)]'],
    ['o.x = s[i].a[i + 1];', 's[rx_within((i),2)].a[rx_within((i+1),3)]'],
    ['o.x = s[1].m[i][i];', 's[1].m[rx_within((i),3)][rx_within((i),3)]'],
    ['o = b.w[i];', 'b.w[rx_within((i),8)]'],
    ['o.x = b.z[i][i];', 'b.z[rx_within((i),4)][rx_within((i),3)]'],
    ['o.xy = bare[i];', 'bare[rx_within((i),5)]'],
    ['o = v[i];', 'v[rx_within((i),2)]'],
    ['o.x = texture(t, o.xy)[i];', 'texture(t,o.xy)[rx_within((i),4)]'],
    ['o.x = (b.z * o)[i];', '(b.z*o)[rx_within((i),3)]'],
    ['o.x = (vec3(1) * b.z)[i];', '(vec3(1)*b.z)[rx_within((i),4)]'],
    ['o.x = vec3(1)[i];', 'vec3(1)[rx_within((i),3)]'],
    ['o.x = float[](1.0, 2.0, 3.0)[i];', 'float[](1.0,2.0,3.0)[rx_within((i),3)]'], // prettier-ignore
    ['float[2] c = float[2](1.0, 2.0); c[i]++;', 'c[rx_within((i),2)]++'],
    ['float c[] = float[](1.0, 2.0); c[i]++;', 'c[rx_within((i),2)]++'],
    ['vec2 c[3]; o.x = c[i][i];', 'c[rx_within((i),3)][rx_within((i),2)]'],
    ['float c[2][3]; o.x = c[i][i];', 'c[rx_within((i),2)][rx_within((i),3)]'],
    ['const int n = 2 * 3; float c[n + 1]; o.x = c[i];', 'c[rx_within((i),7)]'],
    ['o = u[int(b.w[i].x)];', 'u[rx_within((int(b.w[rx_within((i),8)].x)),4)]'],
    ['int j; o = u[j = i, j++];', 'u[rx_within((j=i,j++),4)]'],
    ['o.x = transpose(b.z)[i].x;', 'transpose(b.z)[rx_within((i),3)]'],
    ['int u[3]; o.x = float(u[i]);', 'u[rx_within((i),3)]'],
    ['{ int u[3]; } o = u[i];', 'o=u[rx_within((i),4)]'],
    ['int u = u[i].x > 0.0 ? 1 : 0; o.x = float(u);', 'u[rx_within((i),4)]'],
    ['o = u[i & -1];', 'u[rx_within((i&-1),4)]'],
    ['o = u[((k % 2u) - 1u) / 2u];', 'u[rx_within((((k%2u)-1u)/2u),4)]'],
    ['float, c[2]; o.x = c[i];', 'c[rx_within((i),2)]'],
    ['o = u[-i & 7];', 'u[rx_within((-i&7),4)]'],
    ['for (int j = 0; j <= 4; j++) o = u[j];', 'u[rx_within((j),4)]'],
    ['for (int j = 0; j < 4; j++) { o = u[j]; j += 9; }', 'u[rx_within((j),4)]'], // prettier-ignore
    ['for (int j = 0; j < 4; j++) { o = u[j]; (j) = 9; }', 'u[rx_within((j),4)]'], // prettier-ignore
    ['for (int j = 0; j < 4; j++) { int j = i; o = u[j]; }', 'u[rx_within((j),4)]'], // prettier-ignore
    ['for (int j = 0; j < 1; j++) { o = u[j + 9]; }', 'u[rx_within((j+9),4)]'],
    [
      'for (int j = 0; j < (j += 3, 4); j++) { o = u[j]; }',
      'u[rx_within((j),4)]',
    ],
    [
      'for (int j = 0; j < 4; j += (j -= 9, 1)) { o = u[j]; }',
      'u[rx_within((j),4)]',
    ],
    [
      'for (int j = 0; j < 4; j++) { u[j = i]; o = u[j]; }',
      'o=u[rx_within((j),4)]',
    ],
    ['for (uint j = 3u; j >= 0u; j--) { o = u[j]; }', 'u[rx_within((j),4)]'],
  ]) {
    assert.ok(held(body(code)).includes(wanted[0]), `${code}\n${held(body(code))}`); // prettier-ignore
  }
  // a parameter's array is held as well
  assert.match(held(body('')), /returnq\[rx_within\(\(n\),2\)\]/);
  // a function that may write to its caller's count
  const writes = body('for (int j = 0; j < 4; j++) { bump(j); o = u[j]; }').replace('void main', 'void bump(inout int n) { n += 9; }\nvoid main'); // prettier-ignore
  assert.match(held(writes), /u\[rx_within\(\(j\),4\)\]/);
  // GLSL ES 1.00's, by the driver's own constant
  const one = 'precision mediump float; uniform int i; void main() { gl_FragData[i] = vec4(1.0); }'; // prettier-ignore
  assert.match(held(one), /gl_FragData\[rx_within\(\(i\),gl_MaxDrawBuffers\)\]/); // prettier-ignore
  assert.doesNotMatch(held(one), /uint/);
});

test('a shader whose indexes are all in range is handed over as it is', () => {
  const plain = HEAD.replace(/float f\(.*\n/, '');
  for (const code of [
    'o = u[3] + v[1] + vec4(s[1].m[2][0]);',
    'const int n = 3; o = u[n] + u[n - 1] + u[0x2];',
    'for (int j = 0; j < 4; j++) o += u[j]; // u[i]',
    'for (int j = 3; j >= 0; --j) { o += u[j]; }',
    'for (highp int j = 0; j < 2; j += 1) { o += u[j * 2 + 1] + v[j]; }',
    'for (int j = 0; j < 4; ++j) for (int l = 0; l < 2; ++l) { o += v[l]; }',
    'o = u[i & 3] + u[k % 4u] + u[clamp(i, 0, 3)];',
    'o.x = float(u.length()); /* u[i] */',
    '\n#define AT(n) u[n]\n#if defined(GL_ES) && __VERSION__ >= 300\no = AT(2);\n#else\no = AT(i);\n#endif\n', // prettier-ignore
  ]) {
    const source = `${plain}void main() {\n${code}\n}`;
    const made = boundShader(source, environment);
    assert.deepEqual(made, { source }, code);
  }
});

test('a shader is read with its macros expanded and its conditionals decided', () => {
  for (const [code, wanted] of [
    ['#define AT(a, n) a[n]\no = AT(u, i);', 'o=u[rx_within((i),4)]'],
    ['#define OPEN [\no = u OPEN i];', 'o=u[rx_within((i),4)]'],
    ['#define N i + \\\n 1\no = u[N];', 'o=u[rx_within((i+1),4)]'],
    ['#ifdef NOPE\nfloat w[99];\n#else\nfloat w[2];\n#endif\no.x = w[i];', 'w[rx_within((i),2)]'], // prettier-ignore
    ['#if 1 + 1 == 3 || !defined GL_ES\nfloat w[99];\n#elif 010 == 8\nfloat w[2];\n#endif\no.x = w[i];', 'w[rx_within((i),2)]'], // prettier-ignore
    ['#define n 3\nfloat w[n];\n#undef n\nint n = 1;\no.x = w[n];', 'w[rx_within((n),3)]'], // prettier-ignore
    ['#define u v\no = u[i];', 'o=v[rx_within((i),2)]'],
    ['#define j(x) x\nint j = i; o = u[j];', 'u[rx_within((j),4)]'],
    ['/* a\n */ o = u[i /* ] */ ];', 'u[rx_within((i),4)]'],
    ['#define A 1 /* over\n two */\no = u[i + A];', 'u[rx_within((i+1),4)]'],
    ['// on \\\n o = u[99];\no = u[i];', 'o=u[rx_within((i),4)]'],
  ] as const) {
    const source = body(`\n${code}`);
    const out = held(source);
    assert.ok(out.includes(wanted), `${code}\n${out}`);
    assert.doesNotMatch(out, /#(?:define|if|undef)/);
  }
});

test('what is rewritten keeps each word on its line', () => {
  const lines = [
    ...['#version 300 es', '// one', 'precision highp float;'],
    ...['#define AT(a, n) \\', '  a[n]', '#extension GL_A : enable'],
    ...['uniform vec4 u[4]; /*', '*/ uniform int i;', 'out vec4 o;'],
    ...['#line 40', 'void main() {', '  o = AT(u,', '    i);', '  bad;', '}'],
  ];
  const made = boundShader(lines.join('\n'), environment);
  assert.ok('source' in made);
  const out = made.source.split('\n').map((line) => line.replace(/\s+/g, ' ').trim()); // prettier-ignore
  assert.equal(out[0], '#version 300 es');
  assert.match(out[2], /precision highp float ;$/);
  assert.equal(out[5], '#extension GL_A : enable');
  assert.match(out[7], /^uniform int i ;$/);
  assert.equal(out[9], '#line 40');
  assert.match(out[11], /^o = u \[/);
  assert.equal(out[13], 'bad ;');
  assert.equal(out.length, lines.length);
  // a name the page has is not taken
  const taken = `${HEAD}int rx_within;void main() { o = u[i]; }`;
  assert.match(held(taken), /u\[rx_within0\(\(i\),4\)\]/);
});

test('a shader this does not read compiles nowhere, and says where', () => {
  for (const [code, log] of [
    ['o = u[4];', /0:10: Index 4 beyond bounds \(size 4\)/],
    ['o = u[2 * 3 - 7];', /Index -1 beyond bounds/],
    ['o = nothing[i];', /no known size/],
    ['float w[]; o.x = w[i];', /no known size/],
    ['o.x = i[i];', /no elements/],
    ['float w[i]; o.x = w[i];', /constant/],
    ['double d; o = u[i];', /syntax error|undeclared/],
    ['unknown(o); o = u[i];', /no matching overloaded function/],
    ['o = u[i]; ` ', /invalid character/],
    ['o = u[i]; é', /invalid character/],
    ['o = u[i]; /* on', /unterminated comment/],
    ['\n#if 1\no = u[i];', /#endif/],
    ['\n#if 1 / 0\n#endif\no = u[i];', /division/],
    ['\n#error no more\no = u[i];', /0:11: '#error' : no more/],
    ['\n#define CAT(a, b) a ## b\no = u[i];', /'#' : invalid character/],
    ['\n#include <a>\no = u[i];', /invalid directive/],
    ['\n#version 300 es\no = u[i];', /#version/],
    ['\n#define A(x) x\n#define B A(\no = u[B i];', /unterminated|syntax/],
    ['\n#define A A2 A2\n#define A2 A3 A3\n' + Array.from({ length: 30 }, (_, n) => `#define A${n + 3} A${n + 4} A${n + 4}\n`).join('') + 'o = u[A];', /too much/], // prettier-ignore
    [`o = u[${'('.repeat(5000)}i${')'.repeat(5000)}];`, /too deep/],
    ['o = u[i]', /syntax error/],
    ['const int n = 1; const int n = 9; o = u[n];', /redefinition/],
    ['float w[2]; float w[9]; o.x = w[i];', /redefinition/],
  ] as const) {
    const made = boundShader(body(code), environment);
    assert.ok('log' in made, code.slice(0, 80));
    assert.match(made.log, /^ERROR: 0:\d+: .*\n$/);
    assert.match(made.log, log, code.slice(0, 80));
  }
  for (const version of ['310 es', '430 core', '120', '300']) {
    const made = boundShader(`#version ${version}\nvoid main() {}`, environment); // prettier-ignore
    assert.ok('log' in made, version);
  }
});

test('what takes a compiler down is not handed to it', () => {
  const struct = (code: string): string => `precision mediump float;
struct R { sampler2D t[2]; }; struct S { float f; R r; }; struct F { float f; };
uniform S a, b[2]; uniform F c, d;
bool f(S x) { ${code} return true; }
void main() { gl_FragColor = vec4(0.0); }`;
  for (const code of [
    'if (a == x) {}',
    'bool y = b[0] != b[1];',
    'a.r == x.r;',
  ]) {
    // prettier-ignore
    const made = boundShader(struct(code), environment);
    assert.ok('log' in made, code);
    assert.match(made.log, /0:4: '[=!]=' : a sampler is not compared/);
  }
  const fine = struct('bool y = c == d;');
  assert.deepEqual(boundShader(fine, environment), { source: fine });
  // a macro whose call closes past it is expanded here
  const uneven = `#define call(x) x
#define opens call((1.0)
precision mediump float;
void main() { gl_FragColor = vec4(opens)); }`;
  const made = boundShader(uneven, environment);
  assert.ok('source' in made);
  assert.doesNotMatch(made.source, /define|opens|call/);
  assert.match(
    made.source.replace(/\s+/g, ''),
    /gl_FragColor=vec4\(\(1\.0\)\);/,
  );
});

// --- a model ---------------------------------------------------------------------

/** What an index past an array's end does: throws, or comes to its nearest. */
type Ends = 'thrown' | 'held';
type Cells = number[] | Cells[];
function cells(ends: Ends, sizes: number[], fill: () => number): Cells {
  const [size, ...rest] = sizes;
  const all = Array.from({ length: size }, () =>
    rest.length ? cells(ends, rest, fill) : fill(),
  );
  const at = (key: string | symbol): number => {
    const n = Number(key);
    if (n >= 0 && n < size) return n;
    if (ends === 'thrown') throw new RangeError(`${String(key)} of ${size}`);
    return n < 0 ? 0 : size - 1;
  };
  return new Proxy(all, {
    get: (all, key) => (key === 'all' ? all : all[at(key)]),
    set: (all, key, value) => ((all[at(key)] = value), true),
  }) as Cells;
}

/** The programs this makes up, as JavaScript. */
function javascript(source: string): string {
  return source
    .replace(/^#.*$/gm, '')
    .replace(
      /\b(?:precision|uniform|out|struct)\b[^;{]*(?:\{[^}]*\}[^;]*)?;/g,
      '',
    ) // prettier-ignore
    .replace(/int rx_within\w*\(.*?\{.*?\}/g, '')
    .replace(/\b(?:const|highp)\b/g, '')
    .replace(/\b(?:int|void)\s+(\w+)\s*\(([^()]*)\)\s*\{/g, (_, name, list) => {
      const names = list.replace(/\bint\s+(\w+)\s*(?:\[[^\]]*\])?/g, '$1');
      return `function ${name}(${names}) {`;
    })
    .replace(/\bint\s+(\w+)\s*=/g, 'let $1 =')
    .replace(
      /\b(int|ivec(\d))\s+(\w+)\s*((?:\[[^\]]*\]\s*)*);/g,
      (_, _type, rows, name, sizes) => {
        const all = sizes.replace(/\]\s*\[/g, ',').replace(/[[\]]/g, '');
        return `let ${name} = made([${all}${rows ? `${all ? ',' : ''}${rows}` : ''}]);`; // prettier-ignore
      },
    );
}

/** What a source has put an index in range with, for an `int` and a `uint`. */
function holds(source: string): ((i: number, n: number) => number)[] {
  return ['int', 'uint'].map((type) => {
    const found = new RegExp(`int rx_within\\(${type} i,int n\\)\\{(.*?)\\}`).exec(source); // prettier-ignore
    const code = found?.[1].replace(/u?int\((\w)\)/g, '$1') ?? '';
    return new Function('i', 'n', code) as (i: number, n: number) => number;
  });
}

interface Named {
  name: string;
  sizes: number[];
  writes: boolean;
}
/** A program of whole numbers that indexes all it can, right or wrong: as it
 *  is, and with macros, comments and what is not compiled. */
function program(random: () => number): { source: string; plain: string } {
  const pick = <T>(list: T[]): T => list[Math.floor(random() * list.length)];
  const upTo = (n: number): number => Math.floor(random() * n);
  const NAMES = ['a', 'b', 'c', 'd', 'e'];
  // the marks that part the two are put in here, and taken out at the end
  const AT = (of: string, index: string): string => {
    const way = upTo(6);
    if (way === 0)
      return `\u0001AT(${of}, ${index})\u0002${of}[${index}]\u0003`;
    if (way === 1) return `${of}\u0001 OPEN \u0002[\u0003${index}]`;
    if (way === 2) return `${of}[\u0001/* ] */\u0002\u0003${index}]`;
    return `${of}[${index}]`;
  };
  const scopes: { own: Named[]; used: Set<string>; counts: string[] }[] = [
    {
      own: [
        { name: 'g', sizes: [4], writes: false },
        { name: 'h', sizes: [2, 3], writes: false },
        { name: 'n', sizes: [], writes: false },
        { name: 'a', sizes: [5], writes: false },
      ],
      used: new Set(),
      counts: [],
    },
  ];
  const seen = (): Named[] => {
    const all = new Map<string, Named>();
    for (const { own } of scopes) for (const one of own) all.set(one.name, one);
    return [...all.values()];
  };
  const use = (one: Named): Named => {
    for (const { used } of scopes.slice(1)) used.add(one.name);
    return one;
  };
  /** One whole number out of a variable. */
  const cell = (one: Named, deep: number): string => {
    let out = use(one).name;
    for (const size of one.sizes) {
      out = AT(out, random() < 0.2 ? `${upTo(size)}` : moving(deep - 1));
    }
    return out;
  };
  /** An expression that is no constant. */
  const moving = (deep: number): string => {
    const named = seen();
    if (deep <= 0) {
      return use(pick(named.filter((one) => !one.sizes.length))).name;
    }
    const other = (): string =>
      random() < 0.5 ? `${upTo(9)}` : moving(deep - 1);
    switch (upTo(8)) {
      case 0:
        return `(${moving(deep - 1)} ${pick(['+', '-', '*'])} ${other()})`;
      case 1:
        return `(${other()} - ${moving(deep - 1)})`;
      case 2:
        return `(${moving(deep - 1)} % ${1 + upTo(6)})`;
      case 3:
        return `(${moving(deep - 1)} & ${upTo(8)})`;
      case 4:
        return `(${moving(deep - 1)} < ${other()} ? ${other()} : ${moving(deep - 1)})`; // prettier-ignore
      case 5: {
        const may = named.filter((one) => one.writes && !one.sizes.length);
        if (!may.length) return `f(${moving(deep - 1)})`;
        const { name } = use(pick(may));
        return pick([`${name}++`, `--${name}`, `(${name} += 1, ${name})`]);
      }
      default:
        return cell(pick(named), deep);
    }
  };
  const fresh = (): string | null => {
    const { own, used } = scopes.at(-1)!;
    const may = NAMES.filter((n) => !used.has(n) && !own.some((o) => o.name === n)); // prettier-ignore
    return may.length ? pick(may) : null;
  };
  const statement = (deep: number): string => {
    const scope = scopes.at(-1)!;
    switch (upTo(deep > 0 ? 7 : 4)) {
      case 0: {
        const name = fresh();
        if (!name) return ';';
        // what it is given is of the scope around, and names nothing of its
        const value = moving(2);
        if (scope.used.has(name)) return `r = r + ${value};`;
        scope.own.push({ name, sizes: [], writes: true });
        return `int ${name} = ${value};`;
      }
      case 1: {
        const name = fresh();
        if (!name) return ';';
        const [x, y] = [1 + upTo(5), 2 + upTo(3)];
        const [text, sizes] = pick<[string, number[]]>([
          [`int ${name}[${x}];`, [x]],
          [`int ${name}[K + ${x}];`, [3 + x]],
          [`ivec${y} ${name};`, [y]],
          [`ivec${y} ${name}[${x}];`, [x, y]],
          [`int ${name}[${x}][${y}];`, [x, y]],
        ]);
        scope.own.push({ name, sizes, writes: true });
        return text;
      }
      case 2:
      case 3: {
        const may = seen().filter((one) => one.writes);
        if (!may.length) return `r = r * 3 + ${moving(3)};`;
        return `${cell(pick(may), 2)} ${pick(['=', '+=', '-='])} ${moving(3)};`;
      }
      case 4: {
        const [open, close] = [`{\n`, `\n}`];
        scopes.push({ own: [], used: new Set(), counts: [] });
        const all = Array.from({ length: 3 }, () => statement(deep - 1));
        scopes.pop();
        return `${open}${all.join('\n')}${close}`;
      }
      default: {
        const name = fresh();
        if (!name) return ';';
        const most = 1 + upTo(5);
        const start = upTo(2);
        const own = { name, sizes: [], writes: false };
        scopes.push({ own: [own], used: new Set(), counts: [name] });
        scopes.push({ own: [], used: new Set([name]), counts: [] });
        const all = Array.from({ length: 3 }, () => statement(deep - 1));
        all.push(`r = r * 3 + ${cell(pick(seen().filter((o) => o.sizes.length)), 1)};`); // prettier-ignore
        // one that writes to its own count, which only goes up
        if (random() < 0.3) all.splice(upTo(4), 0, `${name} += (n & 3);`);
        scopes.pop();
        scopes.pop();
        const test = pick([`${name} < ${most}`, `${name} <= ${most}`]);
        const step = pick([`${name}++`, `++${name}`, `${name} += 2`]);
        return `for (int ${name} = ${start}; ${test}; ${step}) {\n${all.join('\n')}\n}`; // prettier-ignore
      }
    }
  };
  scopes.push({ own: [], used: new Set(), counts: [] });
  const all = Array.from({ length: 6 }, () => statement(2));
  const text = `#version 300 es
precision highp float;\u0001
#define AT(x, y) x[y]
#define OPEN [
#ifndef GL_ES
uniform int g[99];
#endif\u0002\u0003
const int K = 1 + 2;
uniform int g[4]; uniform ivec3 h[2]; uniform int n; uniform int a[5];
out ivec4 o;
int f(int x) { return a[x] + g[x + 1]; }
int main1() {
int r = 0;
${all.join('\n')}
return r;
}`;
  const side = (from: RegExp): string => {
    let out = text;
    // the innermost first, since one may be in another
    for (let was = ''; was !== out;) {
      was = out;
      out = out.replace(from, (_, a, b) => (from === LEFT ? a : b));
    }
    return out;
  };
  return { source: side(LEFT), plain: side(RIGHT) };
}
const LEFT = /\u0001([^\u0001\u0002\u0003]*)\u0002([^\u0001\u0002\u0003]*)\u0003/g; // prettier-ignore
const RIGHT = new RegExp(LEFT);

test('an index is put at the nearest there is', () => {
  const made = boundShader(body('o = u[i];'), environment);
  assert.ok('source' in made);
  const [int, uint] = holds(made.source);
  for (const [i, wanted] of [
    [-(2 ** 31), 0],
    [-1, 0],
    [0, 0],
    [3, 3],
    [4, 3],
    [2 ** 31 - 1, 3],
  ]) {
    // prettier-ignore
    assert.equal(int(i, 4), wanted, `${i}`);
  }
  for (const [i, wanted] of [
    [0, 0],
    [3, 3],
    [4, 3],
    [2 ** 32 - 1, 3],
  ]) {
    assert.equal(uint(i, 4), wanted, `${i}u`);
  }
});

test('generated shaders index nothing past its end, and come to what a held index comes to', () => {
  const seeds = Number(process.env.GLSL_SEEDS ?? 300);
  const start = Number(process.env.GLSL_FROM ?? 1);
  let [reached, whole] = [0, 0];
  for (let seed = start; seed < start + seeds; seed += 1) {
    const why = `GLSL_FROM=${seed} GLSL_SEEDS=1`;
    const { source, plain } = program(mulberry32(seed));
    const made = boundShader(source, environment);
    assert.ok(
      'source' in made,
      `${why}: ${'log' in made && made.log}${source}`,
    );
    const run = (code: string, ends: Ends): string => {
      const random = mulberry32(seed + 1);
      const value = (): number => Math.floor(random() * 13) - 4;
      let steps = 0;
      const made = (sizes: number[]): Cells => {
        if ((steps += 1) > 1e5) throw new Error('too long');
        return cells(ends, sizes, () => 0);
      };
      const [within] = holds(code);
      const all = [cells(ends, [4], value), cells(ends, [2, 3], value), value(), cells(ends, [5], value)]; // prettier-ignore
      const main = new Function('g', 'h', 'n', 'a', 'made', 'rx_within', `${javascript(code)}\nreturn main1();`); // prettier-ignore
      return String(main(...all, made, within));
    };
    const wanted = run(plain, 'held');
    let past = false;
    try {
      run(plain, 'thrown');
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      past = true;
    }
    reached += past ? 1 : 0;
    whole += Number.isFinite(Number(wanted)) ? 1 : 0;
    assert.equal(run(made.source, 'thrown'), wanted, `${why}\n${source}\n${made.source}`); // prettier-ignore
  }
  // the programs are worth asking: most would have read past something
  if (seeds >= 100) {
    assert.ok(reached > seeds / 3, `${reached} of ${seeds} read past an end`);
    assert.ok(whole > seeds / 3, `${whole} of ${seeds} came to a number`);
  }
});

// --- the host --------------------------------------------------------------------

/** A driver that compiles what has no `#error` in force, by what it defines. */
function context(defines: Record<string, number>, core = false, hides = '') {
  const shaders = new Map<number, { source: string; kind: number; ok: boolean }>(); // prettier-ignore
  let names = 0;
  let asked = 0;
  const has: Record<string, (...args: never[]) => unknown> = {
    createShader: (kind: number) => {
      shaders.set((names += 1), { source: '', kind, ok: false });
      return names;
    },
    shaderSource: (name: number, source: string) => {
      shaders.get(name)!.source = source;
    },
    compileShader: (name: number) => {
      asked += 1;
      const one = shaders.get(name)!;
      const found = /#(ifndef|if) (\w+)(?: != (\d+))?\n#error/.exec(one.source); // prettier-ignore
      one.ok = !one.source.includes('#error');
      if (found) one.ok = found[1] === 'ifndef' ? found[2] in defines && found[2] !== hides : defines[found[2]] === Number(found[3]); // prettier-ignore
    },
    getShaderParameter: (name: number, what: number) =>
      what === 0x8b4f ? shaders.get(name)!.kind : shaders.get(name)!.ok,
    getShaderInfoLog: () => 'the driver',
    deleteShader: (name: number) => void shaders.delete(name),
  };
  const gl = new Proxy({} as Record<string, unknown>, {
    get: (_, name: string) => has[name] ?? (() => 1),
  });
  const options = {
    ...{ version: 2 as const, width: 4, height: 4, alpha: true },
    ...{ depth: false, stencil: false, antialias: false },
    premultipliedAlpha: true,
  };
  const made = new GpuContext(
    gl,
    () => {},
    () => {},
    core,
    options,
  );
  return {
    shaders,
    asked: () => asked,
    compile(source: string, kind = 0x8b30): [boolean, string, string] {
      made.run([['createShader', 90, kind], ['shaderSource', ['o', 90], source]]); // prettier-ignore
      const name = [...shaders.keys()].at(-1)!;
      const log = (): string => String(JSON.stringify(made.run([['getShaderInfoLog', ['o', 90]]]))); // prettier-ignore
      assert.doesNotMatch(log(), /ERROR/, 'told before it was compiled');
      made.run([['compileShader', ['o', 90]]]);
      const ok = made.run([['getShaderParameter', ['o', 90], 0x8b81]]);
      return [!!ok, log(), shaders.get(name)!.source];
    },
  };
}

test('the host holds a shader before the driver has it, and gives it none it does not read', () => {
  const { compile, asked } = context({ GL_ES: 1, __VERSION__: 410 }, true);
  const [ok, , given] = compile(body('o = u[i];'));
  assert.ok(ok, 'a shader it holds compiles');
  assert.match(given, /^#version 410 core\n/);
  assert.match(given, /rx_within\(\(i\),4\)/);
  // one it does not read is never the driver's to see
  const [not, log, none] = compile(body('o = secret[i];'));
  assert.equal(not, false);
  assert.match(log, /ERROR: 0:10: an index into what has no known size/);
  assert.doesNotMatch(none, /secret/);
  // and what a driver defines is asked of it, once
  const which = (name: string): string =>
    body(`\n#ifdef ${name}\nfloat w[2];\n#else\nfloat w[3];\n#endif\no.x = w[i];`); // prettier-ignore
  assert.match(compile(which('GL_ES'))[2], /w \[ rx_within\(\(i\),2\) \]/);
  assert.match(compile(which('GL_other'))[2], /w \[ rx_within\(\(i\),3\) \]/);
  const before = asked();
  compile(which('GL_ES'));
  assert.equal(asked(), before + 1, 'only its own compile');
  const version = body('\n#if __VERSION__ == 410\no = u[i];\n#endif');
  assert.match(compile(version)[2], /rx_within/);
  // a Mac's `#ifdef` does not find the version it has
  const mac = context({ __VERSION__: 410 }, true, '__VERSION__');
  assert.match(mac.compile(version)[2], /rx_within/);
  assert.match(
    mac.compile(which('__VERSION__'))[2],
    /w \[ rx_within\(\(i\),3\) \]/,
  );
});
