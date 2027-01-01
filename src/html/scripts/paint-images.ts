// A `paint()` image made in the page's realm (CSS Painting API 1, 7): the
// painter handed its size, its styles and its arguments, and what it drew
// drawn again on a canvas no page holds.
//
// `installPaintImages` is source text, as `installDom` is, and does nothing
// until the host asks it for an image, which no page without a `paint()`
// does.

/** What `installDom` hands this. */
export interface PaintImageDeps {
  /** A bridge call. */
  host(op: string, ...args: unknown[]): unknown;
  /** The number of the page's paint worklet's scope, where it has one with
   *  a painter of the name; 0 for none. */
  scopeOf(name: string): number;
  /** An element's, or its pseudo-element's, computed values of a property,
   *  reified. */
  values(element: unknown, pseudo: string, name: string): unknown[];
  /** A `paint()`'s argument reified by the syntax it is declared with; null
   *  where it is no value of it. */
  argument(text: string, syntax: string): unknown[] | null;
  /** A canvas no page holds, its context and its pixels, straight RGBA. */
  canvas(
    width: number,
    height: number,
    alpha: boolean,
  ): { context: unknown; pixels(): string };
  Path2D: unknown;
  CanvasFilter: unknown;
  Matrix: unknown;
  /** An image for a url, made to be drawn. */
  image(url: string, loaded: () => void): unknown;
}

export function installPaintImages(deps: PaintImageDeps) {
  'use strict';
  type Any = any;
  const { host } = deps;

  /** A value as the worklet's scope makes it again: its class, its text,
   *  and a number and its unit. */
  const said = (v: Any): Any[] => [
    v.constructor.name,
    String(v),
    v.value,
    v.unit,
  ];
  /** The images painters draw, by their urls. */
  const images = new Map<string, Any>();
  /** Moves as one of them comes, so that what drew without it is made
   *  again. */
  let came = 0;
  const imageOf = (text: string): Any => {
    const url = /^url\((["']?)(.*)\1\)$/.exec(text.trim())?.[2];
    if (!url) return null;
    let image = images.get(url);
    if (!image) {
      image = deps.image(url, () => {
        came += 1;
        host('paintAgain');
      });
      images.set(url, image);
    }
    if (image.complete && image.naturalWidth) return image;
    // drawn without it, and again once it is here
    if (!image.complete) host('paintAgain', 'missing');
    return null;
  };

  /** What a painter wrote down, drawn. The canvas is in device pixels, so
   *  what puts its matrix back puts it back to the scale. */
  const draw = (ctx: Any, calls: Any[], sx: number, sy: number): void => {
    const objects: Any[] = [ctx];
    const arg = (v: Any): Any => {
      if (v === null || typeof v !== 'object') return v;
      if (Array.isArray(v)) return v.map(arg);
      if ('r' in v) return objects[v.r];
      if ('n' in v) return Number(v.n);
      if ('v' in v) return imageOf(v.v);
      if ('f' in v) return new (deps.CanvasFilter as Any)(arg(v.f));
      const o: Any = {};
      for (const key of Object.keys(v.o)) o[key] = arg(v.o[key]);
      return o;
    };
    ctx.scale(sx, sy);
    for (const [target, name, ...rest] of calls) {
      try {
        const args = rest.map(arg);
        if (target < 0) {
          objects[-target] =
            name === 'Path2D'
              ? new (deps.Path2D as Any)(...args)
              : ctx[name](...args);
        } else if (name === '=') {
          ctx[args[0]] = args[1];
        } else if (target > 0) {
          objects[target]?.[name](...args);
        } else if (name === 'setTransform') {
          // the matrix the canvas reads the arguments as, over the scale;
          // one that is not finite is not taken
          const m = new (deps.Matrix as Any)(
            args.length > 1 ? args : undefined,
          );
          if (args.length === 1) Object.assign(m, args[0]);
          const six = [m.a, m.b, m.c, m.d, m.e, m.f];
          if (!six.every(Number.isFinite)) continue;
          ctx.setTransform(sx, 0, 0, sy, 0, 0);
          ctx.transform(...six);
        } else {
          ctx[name](...args);
          if (name === 'reset' || name === 'resetTransform') {
            ctx.setTransform(sx, 0, 0, sy, 0, 0);
          }
        }
      } catch {
        // a call the canvas refuses draws nothing
      }
    }
  };

  /** The picture the host asks for: handed back by `paintPut`, with none
   *  where there is none to draw, and not at all where it would be made of
   *  what the last was. */
  const paint = (
    element: Any,
    pseudo: string,
    name: string,
    texts: string[],
    width: number,
    height: number,
    scale: number,
    from: string,
  ): void => {
    const none = (why: string): void => {
      if (from !== why) host('paintPut', why, '', '');
    };
    const id = deps.scopeOf(name);
    if (!id) return none('?');
    const painter = JSON.parse(
      String(host('paintWorklet', id, name) || 'null'),
    );
    if (!painter) return none('?');
    const inputs: Any[] = [];
    if (texts.length < painter.inputs.length) return none('!');
    for (let i = 0; i < painter.inputs.length; i += 1) {
      const got = deps.argument(texts[i], painter.inputs[i]);
      if (!got) return none('!');
      inputs.push(...got.map(said));
    }
    const styles = painter.properties.map((p: string) => [
      p,
      deps.values(element, pseudo, p).map(said),
    ]);
    const given = JSON.stringify({ width, height, scale, styles, inputs });
    const now = `${name}|${images.size ? came : 0}|${given}`;
    if (now === from) return;
    const drawn = String(host('paintWorklet', id, name, given) || '');
    if (!drawn) return none(now);
    const w = Math.max(1, Math.round(width * scale));
    const h = Math.max(1, Math.round(height * scale));
    const canvas = deps.canvas(w, h, painter.alpha);
    draw(canvas.context, JSON.parse(drawn), w / width, h / height);
    host('paintPut', now, `${w},${h}`, canvas.pixels());
  };
  return { paint };
}
