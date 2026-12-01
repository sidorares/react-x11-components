// The offset properties a passive record keeps (`passive-properties.ts`)
// that an animation or a transition runs (CSS Motion Path 1, 3): each entry
// of the record mixed and added by its own type, in the computed form the
// record keeps it in, which is what a page reads back. The record is one
// field of a style (`passive`), so what mixes is the record, an entry at a
// time, and it runs as a whole only where every entry that differs does.

/** The passive properties whose entries run here. */
export const MIXED_PASSIVE: ReadonlySet<string> = new Set([
  'offset-distance',
  'offset-rotate',
  'offset-anchor',
  'offset-position',
]);

/** A length-percentage, computed: CSS pixels and a percentage. */
interface LengthPct {
  px: number;
  pct: number;
  /** Whether a percentage was written, which keeps one in what it reads. */
  hasPct: boolean;
}

const NUMBER = '[+-]?(?:\\d+(?:\\.\\d+)?|\\.\\d+)(?:e[+-]?\\d+)?';
const PX = new RegExp(`^(${NUMBER})px$`, 'i');
const PCT = new RegExp(`^(${NUMBER})%$`);
const CALC = new RegExp(`^calc\\((${NUMBER})% ([+-]) (${NUMBER})px\\)$`, 'i');

function lengthPct(text: string): LengthPct | null {
  const t = text.trim();
  if (t === '0') return { px: 0, pct: 0, hasPct: false };
  let m = PX.exec(t);
  if (m) return { px: Number(m[1]), pct: 0, hasPct: false };
  m = PCT.exec(t);
  if (m) return { px: 0, pct: Number(m[1]), hasPct: true };
  m = CALC.exec(t);
  if (m) {
    const px = Number(m[3]);
    return { px: m[2] === '-' ? -px : px, pct: Number(m[1]), hasPct: true };
  }
  return null;
}

/** A number as a computed value says it: three places at most. */
function num(n: number): string {
  const r = Math.round(n * 1000) / 1000;
  return Object.is(r, -0) ? '0' : String(r);
}

function lengthPctText(v: LengthPct): string {
  if (!v.hasPct) return `${num(v.px)}px`;
  if (!v.px) return `${num(v.pct)}%`;
  const sign = v.px < 0 ? '-' : '+';
  return `calc(${num(v.pct)}% ${sign} ${num(Math.abs(v.px))}px)`;
}

function mixLength(a: LengthPct, b: LengthPct, q: number): LengthPct {
  return {
    px: a.px + (b.px - a.px) * q,
    pct: a.pct + (b.pct - a.pct) * q,
    hasPct: a.hasPct || b.hasPct,
  };
}

function addLength(a: LengthPct, b: LengthPct): LengthPct {
  return { px: a.px + b.px, pct: a.pct + b.pct, hasPct: a.hasPct || b.hasPct };
}

/** A `<position>`, computed: two length-percentages. */
function position(text: string): [LengthPct, LengthPct] | null {
  const parts = topLevelWords(text);
  if (parts.length !== 2) return null;
  const x = lengthPct(parts[0]);
  const y = lengthPct(parts[1]);
  return x && y ? [x, y] : null;
}

function topLevelWords(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let word = '';
  for (const ch of text.trim()) {
    if (ch === '(') depth += 1;
    else if (ch === ')') depth -= 1;
    if (/\s/.test(ch) && depth === 0) {
      if (word) out.push(word);
      word = '';
    } else word += ch;
  }
  if (word) out.push(word);
  return out;
}

/** `offset-rotate`, computed: `auto` or not, and an angle in degrees. */
function rotation(text: string): { auto: boolean; deg: number } | null {
  let auto = false;
  let deg = 0;
  for (const w of topLevelWords(text)) {
    if (w === 'auto') auto = true;
    else {
      const m = new RegExp(`^(${NUMBER})deg$`, 'i').exec(w);
      if (!m) return null;
      deg = Number(m[1]);
    }
  }
  return { auto, deg };
}

function rotationText(r: { auto: boolean; deg: number }): string {
  if (!r.auto) return `${num(r.deg)}deg`;
  return r.deg ? `auto ${num(r.deg)}deg` : 'auto';
}

/** One entry `q` of the way from `a` to `b`, or undefined where the two
 *  are not of a type that runs (`auto` beside a position, `auto` beside an
 *  angle alone). */
function mixEntry(
  name: string,
  a: string,
  b: string,
  q: number,
): string | undefined {
  switch (name) {
    case 'offset-distance': {
      const x = lengthPct(a);
      const y = lengthPct(b);
      return x && y ? lengthPctText(mixLength(x, y, q)) : undefined;
    }
    case 'offset-rotate': {
      const x = rotation(a);
      const y = rotation(b);
      if (!x || !y || x.auto !== y.auto) return undefined;
      return rotationText({ auto: x.auto, deg: x.deg + (y.deg - x.deg) * q });
    }
    case 'offset-anchor':
    case 'offset-position': {
      const x = position(a);
      const y = position(b);
      if (!x || !y) return undefined;
      return `${lengthPctText(mixLength(x[0], y[0], q))} ${lengthPctText(
        mixLength(x[1], y[1], q),
      )}`;
    }
  }
  return undefined;
}

/** One entry added onto the one under it (Web Animations 1, 5.4.4), or
 *  undefined where the two do not add, and it replaces it. */
function addEntry(
  name: string,
  under: string,
  value: string,
): string | undefined {
  switch (name) {
    case 'offset-distance': {
      const x = lengthPct(under);
      const y = lengthPct(value);
      return x && y ? lengthPctText(addLength(x, y)) : undefined;
    }
    case 'offset-rotate': {
      const x = rotation(under);
      const y = rotation(value);
      if (!x || !y || x.auto !== y.auto) return undefined;
      return rotationText({ auto: x.auto, deg: x.deg + y.deg });
    }
    case 'offset-anchor':
    case 'offset-position': {
      const x = position(under);
      const y = position(value);
      if (!x || !y) return undefined;
      return `${lengthPctText(addLength(x[0], y[0]))} ${lengthPctText(
        addLength(x[1], y[1]),
      )}`;
    }
  }
  return undefined;
}

type Record_ = Readonly<Record<string, string>>;

/** The initial value of each entry, which an entry no record holds is. */
const INITIAL: Record_ = {
  'offset-distance': '0px',
  'offset-rotate': 'auto',
  'offset-anchor': 'auto',
  'offset-position': 'normal',
};

/** A passive record `q` of the way from `a` to `b`: every entry that is
 *  the same at both ends kept, and every one that differs mixed, or
 *  undefined where one that differs does not run, and the record goes over
 *  as a whole. */
export function mixPassive(
  a: Record_ | undefined,
  b: Record_ | undefined,
  q: number,
): Record_ | undefined {
  const x = a ?? {};
  const y = b ?? {};
  const out: Record<string, string> = { ...x };
  for (const name of new Set([...Object.keys(x), ...Object.keys(y)])) {
    const u = x[name] ?? INITIAL[name];
    const v = y[name] ?? INITIAL[name];
    if (u === v) {
      if (y[name] !== undefined) out[name] = v;
      continue;
    }
    if (!MIXED_PASSIVE.has(name) || u === undefined || v === undefined) {
      return undefined;
    }
    const mixed = mixEntry(name, u, v, q);
    if (mixed === undefined) return undefined;
    out[name] = mixed;
  }
  return out;
}

/** A passive record whose entry `name` is added onto the same entry of the
 *  record under it, the rest of it as it is: the property an animation runs
 *  is the one that adds, and the record's other entries are the element's
 *  own at both ends. Undefined where the entry does not add, and it
 *  replaces the one under it. */
export function addPassive(
  under: Record_ | undefined,
  value: Record_ | undefined,
  name: string,
): Record_ | undefined {
  if (!MIXED_PASSIVE.has(name)) return undefined;
  const v = value?.[name] ?? INITIAL[name];
  const below = under?.[name] ?? INITIAL[name];
  const added = addEntry(name, below, v);
  if (added === undefined) return undefined;
  return { ...(value ?? {}), [name]: added };
}
