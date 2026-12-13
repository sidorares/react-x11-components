// What the Rendering panel draws over the page: each frame's damage
// flashed in the colour of what it was for, the furniture a scroll blit
// pins, where layouts moved boxes, and the animations a presenter lifted
// onto layers against those the document's clock paints.
//
// Like the element highlight beside it (`dock.tsx`), it is boxes mounted
// in the pane that scrolls the document, over it, taking no pointer: so a
// scroll carries an outline with the page, and nothing here draws into the
// window outside React. It renders nothing, and listens to nothing but the
// probe's switches, while every probe is off, so a page whose tools never
// switch one on pays a hook and a comparison per render of the page.
//
// It is not free when on: its boxes are claims of their own. The probe
// knows them by `overlayRoot`, leaves a frame that only redrew them out of
// its log, and says so of a blit they poisoned; the flashes are held for
// `FLASH_MS` and taken away together, a few times a second, so a scroll
// meets them at most that often.
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ReactElement } from 'react';

import type { HtmlHandle } from '../../../src/html/index.js';
import type {
  DamageKind,
  ProbeFrame,
  ProbeRect,
  RenderProbe,
} from './render-probe.js';

/** How long a flash stays. */
const FLASH_MS = 500;
/** How often the overlay looks again: flashes that have run out, outlines
 *  of elements that moved. */
const TICK_MS = 200;

/** Paint flashing's colours, as Chrome's Rendering panel has them where it
 *  has one: an ordinary repaint green. */
export const FLASH_COLOURS: Record<DamageKind | 'shift' | 'whole', string> = {
  repaint: '#2ecc40',
  strip: '#0074d9',
  pin: '#b10dc9',
  ledger: '#ff851b',
  bar: '#aaaaaa',
  shift: '#7fdbff',
  whole: '#ff4136',
};

/** The outlines of animations: on a layer of its own, and on the clock. */
export const LAYER_COLOURS = { lifted: '#39cccc', clocked: '#ff851b' };

interface Flash extends ProbeRect {
  colour: string;
  fill: boolean;
  until: number;
}

interface Outline extends ProbeRect {
  colour: string;
  dashed: boolean;
}

/** A document's device rect in the overlay's own logical coordinates: the
 *  overlay stands where the document does. */
function local(r: ProbeRect, origin: ProbeRect, scale: number): ProbeRect {
  return {
    x: (r.x - origin.x) / scale,
    y: (r.y - origin.y) / scale,
    width: r.width / scale,
    height: r.height / scale,
  };
}

export function RenderOverlay({
  probe,
  handle,
}: {
  probe: RenderProbe;
  handle: HtmlHandle;
}): ReactElement | null {
  const switches = useSyncExternalStore(
    probe.subscribe,
    () => probe.switches,
    () => probe.switches,
  );
  // a remote client's LayerTree records and draws nothing
  if (
    !switches.paint &&
    !switches.blit &&
    !switches.animation &&
    !switches.shifts
  ) {
    return null;
  }
  return <Overlay probe={probe} handle={handle} switches={switches} />;
}

function Overlay({
  probe,
  handle,
  switches,
}: {
  probe: RenderProbe;
  handle: HtmlHandle;
  switches: RenderProbe['switches'];
}): ReactElement {
  const root = useRef<unknown>(null);
  const flashes = useRef<Flash[]>([]);
  const [, redraw] = useState(0);
  const outlines = useRef<Outline[]>([]);

  useEffect(() => {
    const off = probe.onFrame((frame: ProbeFrame) => {
      const doc = probe.document as {
        abs?: ProbeRect;
        scale?: number;
      } | null;
      if (!doc?.abs) return;
      const scale = doc.scale ?? 1;
      const until = performance.now() + FLASH_MS;
      const add = (r: ProbeRect, colour: string, fill: boolean) =>
        flashes.current.push({
          ...local(r, doc.abs!, scale),
          colour,
          fill,
          until,
        });
      if (switches.paint) {
        if (frame.damage === null) {
          add(doc.abs, FLASH_COLOURS.whole, false);
        } else {
          for (const d of frame.damage) add(d, FLASH_COLOURS[d.kind], true);
        }
      }
      if (switches.shifts) {
        if (frame.shifts === null) add(doc.abs, FLASH_COLOURS.shift, false);
        else for (const r of frame.shifts) add(r, FLASH_COLOURS.shift, true);
      }
    });
    return off;
  }, [probe, switches]);

  useEffect(() => {
    probe.overlayRoot = root.current;
    let shown = '';
    const tick = () => {
      probe.follow();
      const now = performance.now();
      flashes.current = flashes.current.filter((f) => f.until > now);
      const next: Outline[] = [];
      if (switches.animation && handle.document) {
        const { lifted, clocked } = probe.animations();
        for (const [list, colour] of [
          [lifted, LAYER_COLOURS.lifted],
          [clocked, LAYER_COLOURS.clocked],
        ] as const) {
          for (const { el, pseudo } of list) {
            const rect = handle.elementRect(el as never);
            if (rect) next.push({ ...rect, colour, dashed: pseudo !== '' });
          }
        }
      }
      if (switches.blit) {
        const doc = probe.document as {
          abs?: ProbeRect;
          scale?: number;
        } | null;
        if (doc?.abs) {
          for (const pin of probe.pins()) {
            next.push({
              ...local(pin, doc.abs, doc.scale ?? 1),
              colour: FLASH_COLOURS.pin,
              dashed: true,
            });
          }
        }
      }
      outlines.current = next;
      // a render only where what is drawn changed: each one is a claim
      const key = JSON.stringify([flashes.current.length, next]);
      if (key !== shown || flashes.current.length) {
        shown = key;
        redraw((n) => n + 1);
      }
    };
    const timer = setInterval(tick, TICK_MS);
    tick();
    return () => {
      clearInterval(timer);
      if (probe.overlayRoot === root.current) probe.overlayRoot = null;
    };
  }, [probe, handle, switches]);

  const px = (n: number) => Math.round(n * 100) / 100;
  return (
    <box
      ref={(node: unknown) => void (root.current = node)}
      style={{
        position: 'absolute',
        left: 0,
        top: 0,
        right: 0,
        bottom: 0,
        pointerEvents: 'none',
      }}
    >
      {flashes.current.map((f, i) => (
        <box
          key={`f${i}`}
          style={{
            position: 'absolute',
            left: px(f.x),
            top: px(f.y),
            width: px(f.width),
            height: px(f.height),
            borderWidth: 1,
            borderColor: f.colour,
            backgroundColor: f.fill ? `${f.colour}40` : undefined,
            pointerEvents: 'none',
          }}
        />
      ))}
      {outlines.current.map((o, i) => (
        <box
          key={`o${i}`}
          style={{
            position: 'absolute',
            left: px(o.x),
            top: px(o.y),
            width: px(o.width),
            height: px(o.height),
            borderWidth: o.dashed ? 1 : 2,
            borderStyle: o.dashed ? 'dashed' : 'solid',
            borderColor: o.colour,
            pointerEvents: 'none',
          }}
        />
      ))}
    </box>
  );
}
