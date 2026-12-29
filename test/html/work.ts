// What `<Html>` does for a change, counted: the half of a slowdown that is the
// same on every machine. A time says nothing on a shared runner, and a page's
// size says nothing about what a change to it costs; how much was styled,
// built, laid out and painted again for one small change does.
//
// `work-budgets.test.ts` holds the budgets. This is the counting, apart, so
// that a fuzz or a new test can ask the same questions of a document of its
// own.
import { act } from 'react-x11/test';
import { startTrace } from 'react-x11/debug';
import type { TraceStats } from 'react-x11/debug';
import { HtmlViewNode } from '../../src/html/index.js';
import { boxLayoutsMade } from '../../src/html/layout/block.js';
import { boxesMade } from '../../src/html/layout/boxes.js';
import { inkWalked, layersWalked } from '../../src/html/paint.js';

export interface Work {
  /** Elements whose style was worked out. */
  styles: number;
  /** Steps the selector matcher took through the tree: what a selector
   *  costs, where `styles` says how many elements asked. */
  matches: number;
  /** Boxes built. */
  boxes: number;
  /** Boxes laid out. */
  laid: number;
  /** Boxes whose ink was worked out, and walks of the layers. */
  ink: number;
  layers: number;
  /** Text layouts asked of the engine: a layout kept asks for none. */
  texts: number;
  /** Paints of the element, and the device pixels they covered. */
  paints: number;
  area: number;
  /** What a paint that draws nothing new should not have to do again on the
   *  X server: surfaces made and images sent to it. */
  pixmaps: number;
  uploads: number;
}

const none = (): Work => ({
  styles: 0,
  matches: 0,
  boxes: 0,
  laid: 0,
  ink: 0,
  layers: 0,
  texts: 0,
  paints: 0,
  area: 0,
  pixmaps: 0,
  uploads: 0,
});

/** What walking the tree, the matcher asks its adapter. */
const STEPS = [
  'getParent',
  'getChildren',
  'getSiblings',
  'getAttributeValue',
  'hasAttrib',
  'getName',
] as const;

/** A trace a connection, attached once and read by difference: `stop()`
 *  would print a line of its own into the test's output. */
const traced = new WeakMap<object, TraceStats>();
function statsOf(app: object): TraceStats {
  let stats = traced.get(app);
  if (!stats) {
    stats = startTrace({ app, sink: 'summary' }).stats;
    traced.set(app, stats);
  }
  return stats;
}

function requests(stats: TraceStats): { pixmaps: number; uploads: number } {
  const sent = (name: string) => stats.byOpcode.get(name) ?? 0;
  return { pixmaps: sent('CreatePixmap'), uploads: sent('PutImage') };
}

interface Rect {
  width: number;
  height: number;
}

/**
 * The work `el` does while `run` runs, the frame after it included: a change
 * told to the element is built and laid out as its frame is drawn.
 */
export async function workOf(
  el: HtmlViewNode,
  app: unknown,
  run: () => unknown,
): Promise<Work> {
  const work = none();
  const undo: (() => void)[] = [];
  const wrap = (
    target: Record<string, unknown>,
    name: string,
    count: (self: never) => void,
  ) => {
    const original = target[name] as (...args: unknown[]) => unknown;
    const own = Object.hasOwn(target, name);
    target[name] = function (this: never, ...args: unknown[]) {
      count(this);
      return original.apply(this, args);
    };
    undo.push(() => {
      if (own) target[name] = original;
      else delete target[name];
    });
  };

  const inner = el as unknown as {
    _cascade: Record<string, unknown> & {
      _adapter: Record<string, unknown>;
    };
  };
  const cascade = inner._cascade;
  // the prototype's, so a cascade made again for a new sheet counts too
  wrap(Object.getPrototypeOf(cascade), '_computeStyle', () => {
    work.styles += 1;
  });
  for (const step of STEPS) {
    if (typeof cascade._adapter[step] === 'function') {
      wrap(cascade._adapter, step, () => {
        work.matches += 1;
      });
    }
  }
  const fonts = (app as { fonts: Record<string, unknown> }).fonts;
  wrap(fonts, 'layout', () => {
    work.texts += 1;
  });
  wrap(
    HtmlViewNode.prototype as unknown as Record<string, unknown>,
    'paint',
    (self: { paintDamage(): Rect | null; abs: Rect; root?: { abs: Rect } }) => {
      work.paints += 1;
      const damage = self.paintDamage() ?? self.abs;
      const window = self.root?.abs ?? damage;
      work.area +=
        Math.min(damage.width, window.width) *
        Math.min(damage.height, window.height);
    },
  );

  const stats = statsOf(app as object);
  const before = {
    boxes: boxesMade(),
    laid: boxLayoutsMade(),
    ink: inkWalked(),
    layers: layersWalked(),
    ...requests(stats),
  };
  try {
    await run();
    await act();
  } finally {
    for (const put of undo.reverse()) put();
  }
  const after = requests(stats);
  work.boxes = boxesMade() - before.boxes;
  work.laid = boxLayoutsMade() - before.laid;
  work.ink = inkWalked() - before.ink;
  work.layers = layersWalked() - before.layers;
  work.pixmaps = after.pixmaps - before.pixmaps;
  work.uploads = after.uploads - before.uploads;
  return work;
}
