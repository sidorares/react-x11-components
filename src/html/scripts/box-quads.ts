// CSSOM View's GeometryUtils: `getBoxQuads()` and the `convert…FromNode()`
// methods of an element, a text and a document.
//
// **This function is source text**, as `installDom` is (`dom.ts`), and runs
// only once a page calls one of them.
//
// Everything is one map a node: from the space of its first border box, in
// CSS pixels from its corner, to the viewport of its document, a projection
// the host works out through every transform on the way
// (`HtmlViewNode.boxSpace`). A node's quads are its boxes through its own map,
// and one node's space in another's is the one's map and then the other's
// undone, by way of a document they share.

export interface BoxQuadsDeps {
  /** A node's boxes as the host has them: its map and, for each kind of box,
   *  four numbers a fragment; null where it has no box. */
  space(node: unknown): BoxSpace | null;
  /** The element that shows a document in the one around it, null for a
   *  window's own or behind another origin. */
  frameOf(doc: unknown): unknown;
  classes(): Record<string, unknown>;
  /** A node of this realm or of one it is linked to, which answers for its
   *  own space. */
  isNode(value: unknown): boolean;
  error(message: string, name: string): unknown;
}

/** A 3 by 3 matrix, a row at a time. */
export type SpaceMap = readonly number[];

export interface BoxSpace {
  map: SpaceMap;
  boxes: Record<string, number[]>;
}

export interface BoxQuads {
  quads(node: unknown, options: unknown): unknown[];
  convert(
    to: unknown,
    kind: 'Quad' | 'Rect' | 'Point',
    what: unknown,
    from: unknown,
    options: unknown,
  ): unknown;
}

export function installBoxQuads(deps: BoxQuadsDeps): BoxQuads {
  'use strict';
  type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
  const D: Any = deps;
  const BOXES = ['margin', 'border', 'padding', 'content'];
  const IDENTITY: SpaceMap = [1, 0, 0, 0, 1, 0, 0, 0, 1];

  const times = (m: SpaceMap, n: SpaceMap): number[] => {
    const out: number[] = [];
    for (let r = 0; r < 9; r += 3) {
      for (let c = 0; c < 3; c += 1) {
        out[r + c] = m[r] * n[c] + m[r + 1] * n[c + 3] + m[r + 2] * n[c + 6];
      }
    }
    return out;
  };
  const moved = (x: number, y: number): SpaceMap => [1, 0, x, 0, 1, y, 0, 0, 1];
  /** A map undone, or null where it draws its box as a line or a point. */
  const undone = (m: SpaceMap): number[] | null => {
    const [a, b, c, d, e, f, g, h, i] = m;
    const A = e * i - f * h;
    const B = f * g - d * i;
    const C = d * h - e * g;
    const det = a * A + b * B + c * C;
    if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return null;
    return [
      ...[A, c * h - b * i, b * f - c * e],
      ...[B, a * i - c * g, c * d - a * f],
      ...[C, b * g - a * h, a * e - b * d],
    ].map((v) => v / det);
  };

  const boxNamed = (value: Any, name: string): string => {
    if (value === undefined) return 'border';
    const box = `${value}`;
    if (BOXES.includes(box)) return box;
    throw new TypeError(
      `Failed to read the '${name}' property: The provided value '${box}' is not a valid enum value of type CSSBoxType.`,
    );
  };
  const nodeGiven = (value: Any, name: string): Any => {
    if (D.isNode(value)) return value;
    throw new TypeError(`${name} is not of type 'GeometryNode'.`);
  };
  const documentOf = (node: Any): Any =>
    node.nodeType === 9 ? node : (node.ownerDocument ?? node._documentOf());

  /** The map from a document's viewport to each around it, its own first. */
  const around = (doc: Any): { doc: Any; map: SpaceMap }[] => {
    const out = [{ doc, map: IDENTITY }];
    for (let frame = D.frameOf(doc); frame; frame = D.frameOf(doc)) {
      const space = D.space(frame);
      if (!space) break;
      const [x, y] = space.boxes.content;
      doc = documentOf(frame);
      out.push({
        doc,
        map: times(times(space.map, moved(x, y)), out[out.length - 1].map),
      });
    }
    return out;
  };
  /** The map from one node's space to another's, null where the other's is
   *  no space a point can be taken into. */
  const between = (from: Any, a: BoxSpace, to: Any, b: BoxSpace) => {
    const own = documentOf(from);
    const other = documentOf(to);
    let map: SpaceMap = a.map;
    let back: SpaceMap = b.map;
    if (own !== other) {
      const up = around(own);
      const down = around(other);
      const shared = up.find((u) => down.some((d) => d.doc === u.doc));
      if (!shared) {
        throw D.error(
          'The two nodes are in no document both may reach.',
          'SecurityError',
        );
      }
      map = times(shared.map, map);
      back = times(down.find((d) => d.doc === shared.doc)!.map, back);
    }
    const inverse = undone(back);
    return inverse && times(inverse, map);
  };

  const point = (m: SpaceMap | null, x: number, y: number): Any => {
    const { DOMPoint } = D.classes();
    if (!m) return new DOMPoint(0, 0);
    const w = m[6] * x + m[7] * y + m[8];
    return new DOMPoint(
      (m[0] * x + m[1] * y + m[2]) / w,
      (m[3] * x + m[4] * y + m[5]) / w,
    );
  };
  const quadOf = (m: SpaceMap | null, corners: readonly Any[]): Any => {
    const [a, b, c, d] = corners.map((p) => point(m, p.x, p.y));
    return new (D.classes().DOMQuad)(a, b, c, d);
  };
  const cornersOf = (x: number, y: number, w: number, h: number): Any[] => [
    { x, y },
    { x: x + w, y },
    { x: x + w, y: y + h },
    { x, y: y + h },
  ];

  return {
    quads(node: Any, options: Any) {
      const box = boxNamed(options?.box, 'box');
      const to = options?.relativeTo;
      if (to !== undefined) nodeGiven(to, 'relativeTo');
      const space = D.space(node);
      if (!space) return [];
      let map: SpaceMap | null = space.map;
      if (to !== undefined) {
        const other = D.space(to);
        if (!other) return [];
        map = between(node, space, to, other);
      }
      const n = space.boxes[box];
      const out: Any[] = [];
      for (let i = 0; i + 3 < n.length; i += 4) {
        out.push(quadOf(map, cornersOf(n[i], n[i + 1], n[i + 2], n[i + 3])));
      }
      return out;
    },
    convert(to: Any, kind, what: Any, from: Any, options: Any) {
      nodeGiven(from, 'from');
      const fromBox = boxNamed(options?.fromBox, 'fromBox');
      const toBox = boxNamed(options?.toBox, 'toBox');
      const { DOMQuad, DOMPoint, DOMRect } = D.classes();
      const given =
        kind === 'Quad'
          ? DOMQuad.fromQuad(what)
          : kind === 'Rect'
            ? DOMRect.fromRect(what)
            : DOMPoint.fromPoint(what);
      const a = D.space(from);
      const b = D.space(to);
      if (!a || !b) {
        // a pseudo-element need not be generated, and is an object all the
        // same
        if ((!a && from._documentOf) || (!b && to._documentOf)) return null;
        throw D.error('The node has no box to convert with.', 'NotFoundError');
      }
      let map = between(from, a, to, b);
      if (map) {
        const [fx, fy] = a.boxes[fromBox];
        const [tx, ty] = b.boxes[toBox];
        map = times(times(moved(-tx, -ty), map), moved(fx, fy));
      }
      if (kind === 'Point') {
        const out = point(map, given.x, given.y);
        out.z = given.z;
        out.w = given.w;
        return out;
      }
      return quadOf(
        map,
        kind === 'Quad'
          ? [given.p1, given.p2, given.p3, given.p4]
          : cornersOf(given.x, given.y, given.width, given.height),
      );
    },
  };
}
