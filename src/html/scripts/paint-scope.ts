// What a paint worklet's global scope has besides what every worklet's does
// (`worklet-scope.ts`): `registerPaint`, the 2d context a painter draws on,
// and the values it reads of its style (CSS Painting API 1, 4 to 7).
//
// **This function is source text**, as `workletScope` is, and closes over
// nothing but what that hands it.
//
// **The context draws nothing.** It writes down each call and each property
// set, and `__paint` answers the list as a string, which the page's realm
// draws again on a canvas of its own (`paint-images.ts`): so a gradient, a
// filter and a shadow are the canvas's there is, and nothing of the page's
// or the host's is reachable here. What a property reads back is what was
// set, the transform is kept beside the list, and what would need the drawing
// itself — `isPointInPath` and its kin — is not here.

export function paintScope(scope: {
  names: [string, unknown[]][];
  has(name: string): boolean;
  define(name: string, value: unknown): void;
  hook(name: string, value: unknown): void;
  isConstructor(f: unknown): boolean;
  DOMException: unknown;
  args(): readonly unknown[];
}): void {
  'use strict';
  type Any = any;
  const { define, hook } = scope;
  const { stringify, parse } = JSON;
  const { construct, apply } = Reflect;
  const defineProperty = Object.defineProperty;
  const iterator = Symbol.iterator;

  // --- values (CSS Typed OM 1) --------------------------------------------------

  /** Each value's text, which `drawImage` names an image's by. */
  const TEXT = new WeakMap<object, string>();
  const CLASSES: Record<string, Any> = {};
  const value = (name: string, Base: Any): Any => {
    const Class = class extends Base {};
    defineProperty(Class, 'name', { value: name, configurable: true });
    define(name, Class);
    return (CLASSES[name] = Class);
  };
  const Value = value(
    'CSSStyleValue',
    class {
      toString(): string {
        return TEXT.get(this) ?? '';
      }
    },
  );
  for (const name of ['Image', 'Transform', 'Keyword', 'Unparsed']) {
    value(`CSS${name}Value`, Value);
  }
  const Numeric = value('CSSNumericValue', Value);
  value('CSSUnitValue', Numeric);
  const Sum = value('CSSMathValue', Numeric);
  for (const op of 'Sum Product Min Max Negate Invert Clamp'.split(' ')) {
    value(`CSSMath${op}`, Sum);
  }
  /** A value the page's realm described: its class, its text, and what it
   *  has of a `value` and a `unit`. */
  const valueOf = ([name, text, v, unit]: Any): Any => {
    const made = new (CLASSES[name] ?? Value)();
    TEXT.set(made, text);
    if (v != null) made.value = v;
    if (unit != null) made.unit = unit;
    return made;
  };
  class StylePropertyMapReadOnly extends Map<string, Any> {
    override get(name: Any): Any {
      return super.get(String(name))?.[0] ?? null;
    }
    getAll(name: Any): Any[] {
      return [...(super.get(String(name)) ?? [])];
    }
    override has(name: Any): boolean {
      return !!super.get(String(name))?.length;
    }
  }
  define('StylePropertyMapReadOnly', StylePropertyMapReadOnly);

  // --- the context (6) ----------------------------------------------------------

  /** What the painter under way has drawn: each a target's number, a name
   *  and arguments. 0 is the context, and one below it an object made. */
  let calls: Any[] = [];
  /** Each object of the context's a call may name, by its number. */
  const made = new WeakMap<object, number>();
  let count = 0;
  /** What each `CanvasFilter` was made of, which may be made before the
   *  painter draws. */
  const FILTERS = new WeakMap<object, Any>();
  /** An argument as the list has it: a number JSON has none of by its name,
   *  an object of the context's by its number, a value by its text, and any
   *  other object by its members. */
  const said = (v: Any): Any => {
    if (typeof v === 'number') return v - v === 0 ? v : { n: String(v) };
    if (v === null || typeof v === 'string' || typeof v === 'boolean') return v;
    if (typeof v !== 'object') return { n: 'NaN' };
    const at = made.get(v);
    if (at !== undefined) return { r: at };
    const text = TEXT.get(v);
    if (text !== undefined) return { v: text };
    const filter = FILTERS.get(v);
    if (filter !== undefined) return { f: filter };
    if (typeof v[iterator] === 'function') return Array.from(v, said);
    const o: Any = {};
    for (const key of Object.keys(v)) o[key] = said(v[key]);
    return { o };
  };
  /** A method that is written down: it answers nothing, or a new `Class`. */
  const writes = (on: Any, names: string, Class: Any = null): void => {
    for (const name of names.split(' ')) {
      const { [name]: method } = {
        [name](this: Any, ...args: Any[]): Any {
          const target = Class ? -(count += 1) : (made.get(this) ?? 0);
          calls.push([target, name, ...args.map(said)]);
          if (!Class) {
            const m = this._set && moved(this._set.m ?? IDENTITY, name, args);
            if (m) this._set.m = m;
            return undefined;
          }
          const object = Object.create(Class.prototype);
          made.set(object, count);
          return object;
        },
      };
      defineProperty(on.prototype, name, {
        value: method,
        writable: true,
        configurable: true,
        enumerable: true,
      });
    }
  };
  /** A 2d transform as `getTransform` answers it, which `setTransform`
   *  takes back. */
  class DOMMatrix {
    a = 1;
    b = 0;
    c = 0;
    d = 1;
    e = 0;
    f = 0;
    constructor(six: Any = null) {
      if (six) [this.a, this.b, this.c, this.d, this.e, this.f] = six;
    }
    get is2D(): boolean {
      return true;
    }
  }
  const IDENTITY = [1, 0, 0, 1, 0, 0];
  /** `m` with a method's transform after it, null for a method that makes
   *  none and for one whose numbers are not finite, which does nothing. */
  const moved = (m: number[], name: string, args: Any[]): Any => {
    const n = args.map(Number);
    const given = args[0];
    let by: Any = null;
    if (name === 'scale') by = [n[0], 0, 0, n[1], 0, 0];
    else if (name === 'translate') by = [1, 0, 0, 1, n[0], n[1]];
    else if (name === 'rotate') {
      const [cos, sin] = [Math.cos(n[0]), Math.sin(n[0])];
      by = [cos, sin, -sin, cos, 0, 0];
    } else if (name === 'transform') by = n.slice(0, 6);
    else if (name === 'resetTransform') return IDENTITY;
    else if (name === 'setTransform') {
      by =
        args.length > 1
          ? n.slice(0, 6)
          : IDENTITY.map((v, i) =>
              Number(given?.['abcdef'[i]] ?? given?.[NAMES[i]] ?? v),
            );
      return by.every(Number.isFinite) ? by : null;
    } else return null;
    if (!by.every(Number.isFinite)) return null;
    const [a, b, c, d, e, f] = m;
    return [
      a * by[0] + c * by[1],
      b * by[0] + d * by[1],
      a * by[2] + c * by[3],
      b * by[2] + d * by[3],
      a * by[4] + c * by[5] + e,
      b * by[4] + d * by[5] + f,
    ];
  };
  const NAMES = ['m11', 'm12', 'm21', 'm22', 'm41', 'm42'];
  class CanvasFilter {
    constructor(init: Any) {
      FILTERS.set(this, said(init));
    }
  }
  class CanvasGradient {}
  class CanvasPattern {}
  class Path2D {
    constructor(...args: Any[]) {
      calls.push([-(count += 1), 'Path2D', ...args.map(said)]);
      made.set(this, count);
    }
  }
  class PaintRenderingContext2D {
    /** What is set, and what `save` kept. */
    _set: Any = {};
    _kept: Any[] = [];
    save(): void {
      calls.push([0, 'save']);
      this._kept.push({ ...this._set });
    }
    restore(): void {
      calls.push([0, 'restore']);
      this._set = this._kept.pop() ?? this._set;
    }
    reset(): void {
      calls.push([0, 'reset']);
      this._set = {};
      this._kept = [];
    }
    getTransform(): DOMMatrix {
      return new DOMMatrix(this._set.m);
    }
    getLineDash(): number[] {
      return [...(this._set.dash ?? [])];
    }
    setLineDash(list: Any): void {
      const dash = Array.from(list, Number);
      calls.push([0, 'setLineDash', dash.map(said)]);
      this._set.dash = dash.length % 2 ? [...dash, ...dash] : dash;
    }
  }
  const PATH =
    'closePath moveTo lineTo quadraticCurveTo bezierCurveTo arcTo rect roundRect arc ellipse';
  writes(CanvasGradient, 'addColorStop');
  writes(CanvasPattern, 'setTransform');
  writes(Path2D, `${PATH} addPath`);
  writes(
    PaintRenderingContext2D,
    `${PATH} beginPath fill stroke clip clearRect fillRect strokeRect drawImage scale rotate translate transform setTransform resetTransform`,
  );
  writes(
    PaintRenderingContext2D,
    'createLinearGradient createRadialGradient createConicGradient',
    CanvasGradient,
  );
  writes(PaintRenderingContext2D, 'createPattern', CanvasPattern);
  const INITIAL: Any = {
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    imageSmoothingEnabled: true,
    imageSmoothingQuality: 'low',
    strokeStyle: '#000000',
    fillStyle: '#000000',
    filter: 'none',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    miterLimit: 10,
    lineDashOffset: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    shadowBlur: 0,
    shadowColor: 'rgba(0, 0, 0, 0)',
  };
  for (const name of Object.keys(INITIAL)) {
    defineProperty(PaintRenderingContext2D.prototype, name, {
      get(this: Any) {
        return this._set[name] ?? INITIAL[name];
      },
      set(this: Any, v: Any) {
        calls.push([0, '=', name, said(v)]);
        this._set[name] = v;
      },
      configurable: true,
      enumerable: true,
    });
  }
  for (const Class of [
    CanvasFilter,
    CanvasGradient,
    CanvasPattern,
    Path2D,
    PaintRenderingContext2D,
  ]) {
    define(Class.name, Class);
  }

  // --- registration (4) and painting (7) ----------------------------------------

  const painters = new Map<string, Any>();
  const strings = (list: Any): string[] => {
    if (list === undefined) return [];
    if (typeof list !== 'object' || typeof list?.[iterator] !== 'function') {
      throw new TypeError('The value is no sequence.');
    }
    return Array.from(list, String);
  };
  const isObject = (v: Any): boolean =>
    v !== null && (typeof v === 'object' || typeof v === 'function');
  define('registerPaint', function registerPaint(name: Any, ctor: Any) {
    name = String(name);
    if (name === '') throw new TypeError('The name of a painter is empty.');
    if (scope.has(name)) {
      throw new (scope.DOMException as Any)(
        `A painter named ${name} is registered already.`,
        'InvalidModificationError',
      );
    }
    if (typeof ctor !== 'function') {
      throw new TypeError('A painter is a class.');
    }
    const properties = strings(ctor.inputProperties);
    const inputs = strings(ctor.inputArguments);
    const options = ctor.contextOptions ?? {};
    if (!isObject(options)) {
      throw new TypeError("A painter's contextOptions are no dictionary.");
    }
    const alpha = !!(options.alpha ?? true);
    const prototype = scope.isConstructor(ctor) ? ctor.prototype : null;
    if (!isObject(prototype) || typeof prototype.paint !== 'function') {
      throw new TypeError('A painter is a constructor with a paint().');
    }
    painters.set(name, {
      ctor,
      paint: prototype.paint,
      reads: stringify({ properties, inputs, alpha }),
    });
    scope.names.push([name, []]);
  });
  let ratio = 1;
  defineProperty(globalThis, 'devicePixelRatio', { get: () => ratio });

  /** With a painter's name alone, what it reads; with what it is handed
   *  as well, what it drew. JSON either way, and `''` for a name none has
   *  and for a painter that threw. */
  hook('__paint', () => {
    const [name, text] = scope.args();
    const painter = painters.get(String(name));
    if (!painter || !text) return painter?.reads ?? '';
    const { width, height, scale, styles, inputs } = parse(String(text));
    calls = [];
    count = 0;
    ratio = scale;
    try {
      painter.instance ??= construct(painter.ctor, []);
      apply(painter.paint, painter.instance, [
        new PaintRenderingContext2D(),
        { width, height },
        new StylePropertyMapReadOnly(
          styles.map(([k, list]: Any) => [k, list.map(valueOf)]),
        ),
        inputs.map(valueOf),
      ]);
      return stringify(calls);
    } catch {
      return '';
    }
  });
}
