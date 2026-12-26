// A stroke that does not scale with its shape (`vector-effect:
// non-scaling-stroke`, SVG 2, 13.6 "Vector effects").
//
// Such a stroke's outline is worked out in the host coordinate space, the
// one the outermost `<svg>`'s viewport is in, and the shape's fill in its
// own. `SvgView` read nothing of the property before sidorares/ntk#608, and
// one that does measures the stroke in the box it is drawn in, which is
// device pixels here, so the drawing's copy (`copyTree` in svg.ts) says it
// in what `SvgView` always read and leaves the property off. Where the
// matrix from the shape to the host turns and scales it evenly, its stroke's
// lengths are divided by the scale. Where it does not, no stroke of the
// shape's own is the host's: the outline is laid down in host coordinates
// and drawn back through the matrix's inverse, over the shape's fill and
// under its markers.
import { Element } from 'domhandler';
import type { ChildNode } from 'domhandler';
import * as ntk from 'react-x11/ntk';
import { invert } from './css/transform.js';
import type { Matrix } from './css/transform.js';

/** The value of `vector-effect` that keeps a stroke's width. */
const NON_SCALING = 'non-scaling-stroke';

/** The elements with a stroke of their own. */
const STROKED = new Set([
  'path',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
  'text',
]);

/** A property in a `style`, its last declaration, or undefined. */
function declared(style: string | undefined, name: string): string | undefined {
  if (!style || !style.includes(name)) return undefined;
  let found: string | undefined;
  for (const declaration of style.split(';')) {
    const colon = declaration.indexOf(':');
    if (colon < 0) continue;
    if (declaration.slice(0, colon).trim().toLowerCase() !== name) continue;
    found = declaration
      .slice(colon + 1)
      .replace(/!\s*important\s*$/i, '')
      .trim();
  }
  return found;
}

/** Whether an element or anything in it says its stroke does not scale, by
 *  an attribute or in its `style`. */
export function holdsNonScaling(el: Element): boolean {
  if (saysNonScaling(el.attribs)) return true;
  for (const child of el.children) {
    if (child.type === 'tag' && holdsNonScaling(child as Element)) return true;
  }
  return false;
}

function saysNonScaling(attribs: Readonly<Record<string, string>>): boolean {
  const said = declared(attribs.style, 'vector-effect');
  return (
    (said ?? attribs['vector-effect'])?.trim().toLowerCase() === NON_SCALING
  );
}

/** Attributes with no `vector-effect`, by a `style` or not: those of a shape
 *  whose stroke is worked out, which `SvgView` is not to do again. */
function workedOut(attribs: Record<string, string>): Record<string, string> {
  const out = { ...attribs };
  delete out['vector-effect'];
  if (declared(out.style, 'vector-effect') !== undefined) {
    out.style += ';vector-effect:none';
  }
  return out;
}

/** The scale of a matrix that turns, flips and scales evenly, or null for
 *  one that skews or scales one way more than another. */
export function evenScale([a, b, c, d]: Matrix): number | null {
  const along = Math.hypot(a, b);
  const across = Math.hypot(c, d);
  const far = Math.max(along, across);
  if (!(far > 0)) return null;
  if (Math.abs(along - across) > far * 1e-4) return null;
  if (Math.abs(a * c + b * d) > far * far * 1e-4) return null;
  return (along + across) / 2;
}

/** The least a matrix scales a length by, whichever way it runs. */
export function leastScale([a, b, c, d]: Matrix): number {
  const sum = a * a + b * b + c * c + d * d;
  const det = Math.abs(a * d - b * c);
  const far = Math.sqrt(
    (sum + Math.sqrt(Math.max(0, sum * sum - 4 * det * det))) / 2,
  );
  return far > 0 ? det / far : 0;
}

const n = (value: number): string => String(+value.toFixed(6));

/** A stroke length in user units, with a `px` or none; NaN for another. */
const userLength = (value: string): number =>
  Number(value.trim().replace(/px$/i, '') || NaN);

/** A shape's outline as path data, from its attributes as the copy has
 *  worked them out, mapped through `m`; null for one with none here. */
function outlineThrough(
  local: string,
  attribs: Readonly<Record<string, string>>,
  m: Matrix,
): string | null {
  const parse = (ntk as unknown as Record<string, unknown>).parseSvgPath as
    ((d: string) => Readonly<Record<string, number | string>>[]) | undefined;
  if (typeof parse !== 'function') return null;
  const at = (name: string): number => Number(attribs[name] ?? 0);
  let d: string;
  switch (local) {
    case 'path':
      d = attribs.d ?? '';
      break;
    case 'line':
      d = `M${at('x1')} ${at('y1')}L${at('x2')} ${at('y2')}`;
      break;
    case 'polyline':
    case 'polygon': {
      const points = (attribs.points ?? '').split(/[\s,]+/).filter(Boolean);
      if (points.length < 4) return null;
      const even = points.slice(0, points.length & ~1);
      d = `M${even.join(' ')}${local === 'polygon' ? 'Z' : ''}`;
      break;
    }
    case 'circle':
    case 'ellipse': {
      const cx = at('cx');
      const cy = at('cy');
      const rx = local === 'circle' ? at('r') : at('rx');
      const ry = local === 'circle' ? rx : at('ry');
      if (!(rx > 0 && ry > 0)) return null;
      d =
        `M${cx + rx} ${cy}A${rx} ${ry} 0 0 1 ${cx} ${cy + ry}` +
        `A${rx} ${ry} 0 0 1 ${cx - rx} ${cy}` +
        `A${rx} ${ry} 0 0 1 ${cx} ${cy - ry}` +
        `A${rx} ${ry} 0 0 1 ${cx + rx} ${cy}Z`;
      break;
    }
    case 'rect': {
      const x = at('x');
      const y = at('y');
      const w = at('width');
      const h = at('height');
      if (!(w > 0 && h > 0)) return null;
      const rx = Math.min(Number(attribs.rx ?? attribs.ry ?? 0) || 0, w / 2);
      const ry = Math.min(Number(attribs.ry ?? attribs.rx ?? 0) || 0, h / 2);
      if (!(rx > 0 && ry > 0)) {
        d = `M${x} ${y}H${x + w}V${y + h}H${x}Z`;
        break;
      }
      const arc = `A${rx} ${ry} 0 0 1 `;
      d =
        `M${x + rx} ${y}H${x + w - rx}${arc}${x + w} ${y + ry}` +
        `V${y + h - ry}${arc}${x + w - rx} ${y + h}` +
        `H${x + rx}${arc}${x} ${y + h - ry}` +
        `V${y + ry}${arc}${x + rx} ${y}Z`;
      break;
    }
    default:
      return null;
  }
  let out = '';
  const point = (x: number, y: number): string =>
    `${n(m[0] * x + m[2] * y + m[4])} ${n(m[1] * x + m[3] * y + m[5])} `;
  try {
    for (const c of parse(d)) {
      out += c.type;
      for (const [x, y] of [
        ['x1', 'y1'],
        ['x2', 'y2'],
        ['x', 'y'],
      ]) {
        if (typeof c[x] === 'number' && typeof c[y] === 'number') {
          out += point(c[x], c[y]);
        }
      }
    }
  } catch {
    return null;
  }
  return out;
}

const MARKERS = ['marker', 'marker-start', 'marker-mid', 'marker-end'];

/** What draws an outline's own look, which goes with the stroke. */
const PLACED = new Set([
  'id',
  'x',
  'y',
  'width',
  'height',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'x1',
  'y1',
  'x2',
  'y2',
  'd',
  'points',
  'transform',
  'pathLength',
  'pathlength',
]);

/**
 * What draws a shape whose stroke does not scale, given the matrix from its
 * user space to the host's: the shape, its stroke's lengths divided by the
 * matrix's scale and its `vector-effect` left off, or null for one to draw as
 * it is. `inherited` is what each element around it hands on, root first,
 * which its stroke may come from.
 */
export function nonScalingStroke(
  name: string,
  local: string,
  attribs: Record<string, string>,
  children: ChildNode[],
  matrix: Matrix,
  inherited: readonly Readonly<Record<string, string>>[],
  /** The attributes the shape draws with, and those its group is drawn
   *  with (`splitAfterFilter`). */
  split: (
    attribs: Record<string, string>,
  ) => [Record<string, string>, Record<string, string>],
): Element | null {
  if (!STROKED.has(local) || !saysNonScaling(attribs)) return null;
  const property = (prop: string): string | undefined => {
    const own = declared(attribs.style, prop) ?? attribs[prop];
    if (own !== undefined && own.trim() !== 'inherit') return own;
    for (let i = inherited.length - 1; i >= 0; i -= 1) {
      const up = declared(inherited[i].style, prop) ?? inherited[i][prop];
      if (up !== undefined && up.trim() !== 'inherit') return up;
    }
    return undefined;
  };
  const stroke = property('stroke')?.trim();
  if (!stroke || stroke === 'none') return null;
  attribs = workedOut(attribs);
  const even = evenScale(matrix);
  const back = invert(matrix);
  if (even === null && back) {
    // a paint server is of the shape's own box and space, which the stroke
    // laid down in the host's would not be: it is scaled as near as may be
    const d = /url\(/i.test(stroke)
      ? null
      : outlineThrough(local, attribs, matrix);
    if (d !== null) {
      const [own, group] = split(attribs);
      const look: Record<string, string> = {};
      for (const prop in own) if (!PLACED.has(prop)) look[prop] = own[prop];
      const said = (over: string): string =>
        `${own.style ? `${own.style};` : ''}${over}`;
      const bare = MARKERS.map((m) => `${m}:none`).join(';');
      const parts: ChildNode[] = [
        new Element(name, { ...own, style: said(`stroke:none;${bare}`) }, []),
        new Element(
          'g',
          { transform: `matrix(${back.map((v) => String(v)).join(' ')})` },
          [
            new Element(
              'path',
              { ...look, d, style: said(`fill:none;${bare}`) },
              [],
            ),
          ],
        ),
      ];
      const marked = MARKERS.some((m) => {
        const value = property(m)?.trim();
        return value !== undefined && value !== 'none';
      });
      if (marked) {
        parts.push(
          new Element(
            name,
            { ...own, style: said('fill:none;stroke-opacity:0') },
            [],
          ),
        );
      }
      return new Element('g', group, parts);
    }
  }
  const scale =
    even ?? Math.sqrt(Math.abs(matrix[0] * matrix[3] - matrix[1] * matrix[2]));
  if (!(scale > 0)) return null;
  const width = userLength(property('stroke-width') ?? '1');
  if (!Number.isFinite(width) || Math.abs(scale - 1) < 1e-6) {
    return new Element(name, attribs, children);
  }
  let over = `stroke-width:${width / scale}`;
  const dashes = property('stroke-dasharray')?.trim();
  if (dashes && dashes !== 'none') {
    const parts = dashes
      .split(/[\s,]+/)
      .filter(Boolean)
      .map((v) => userLength(v) / scale);
    if (parts.every(Number.isFinite)) {
      over += `;stroke-dasharray:${parts.join(' ')}`;
    }
  }
  const offset = userLength(property('stroke-dashoffset') ?? '0') / scale;
  if (offset && Number.isFinite(offset)) over += `;stroke-dashoffset:${offset}`;
  const style = attribs.style ? `${attribs.style};${over}` : over;
  return new Element(name, { ...attribs, style }, children);
}
