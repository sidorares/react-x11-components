// The Rendering panel: Chrome's of that name, for what `<Html>` and core
// do to draw a page — paint flashing, what became of each scroll's blit
// and why, where layouts moved boxes, and which animations a presenter
// lifted onto layers against those the document's clock paints. The probe
// is `render-probe.ts`, the overlay over the page `render-overlay.tsx`; a
// remote client switches the same probes with `Overlay.setShowPaintRects`
// and its kin (`remote/agent.ts`).
import { useEffect, useState, useSyncExternalStore } from 'react';
import type { ReactElement } from 'react';
import { Button, Checkbox } from 'react-x11';

import { describeFrame } from './render-probe.js';
import type {
  FrameTiming,
  ProbeFrame,
  ProbeSwitches,
  RenderProbe,
} from './render-probe.js';
import { FLASH_COLOURS, LAYER_COLOURS } from './render-overlay.js';

/** How often the log is drawn again while a probe is on: drawing it on
 *  every frame would be a frame of its own each time. */
const LOG_MS = 250;
/** The most lines shown. */
const LINES = 40;

const PROBES: { key: keyof ProbeSwitches; label: string; hint: string }[] = [
  {
    key: 'paint',
    label: 'Paint flashing',
    hint: 'Each frame’s damage, green where it repainted, blue for a scroll blit’s exposed strip, purple for pinned furniture, orange for what changed under a blit; red outlines a repaint of the whole window.',
  },
  {
    key: 'blit',
    label: 'Scrolling performance issues',
    hint: 'What became of each scroll’s blit: copied, poisoned by a claim of the viewport (with the claim’s stack), or declined by a gate — and the furniture it pins, dashed purple.',
  },
  {
    key: 'animation',
    label: 'Layer borders',
    hint: 'Animations a presenter lifted onto layers of their own (cyan) against those the document’s clock paints (orange); frames that rebuilt against those restyled in place, in the log.',
  },
  {
    key: 'fps',
    label: 'Frame rendering stats',
    hint: 'Frames a second that repainted the page, and how long each took to lay out and paint, as a chart of the last few seconds: a bar a frame, over the 16.7 ms line red. Frames that drew only these tools are grey and not counted.',
  },
  {
    key: 'shifts',
    label: 'Layout shift regions',
    hint: 'Where a layout moved or reshaped boxes, light blue.',
  },
];

export function RenderingPanel({
  probe,
}: {
  probe: RenderProbe;
}): ReactElement {
  const switches = useSyncExternalStore(
    probe.subscribe,
    () => probe.switches,
    () => probe.switches,
  );
  const [frames, setFrames] = useState<readonly ProbeFrame[]>([]);
  const [open, setOpen] = useState<number | null>(null);
  const on = probe.on;
  useEffect(() => {
    if (!on) {
      setFrames([]);
      return;
    }
    let seen = -1;
    const timer = setInterval(() => {
      const last = probe.frames[probe.frames.length - 1]?.seq ?? -1;
      if (last === seen) return;
      seen = last;
      setFrames(probe.frames.slice(-LINES));
    }, LOG_MS);
    return () => clearInterval(timer);
  }, [probe, on]);

  const blits = frames.filter((f) => f.blit);
  const count = (result: string) =>
    blits.filter((f) => f.blit!.result === result).length;
  const anim = frames.reduce(
    (sum, f) => {
      if (f.animation) {
        sum.restyled += f.animation.restyled;
        sum.rebuilt += f.animation.rebuilt;
      }
      return sum;
    },
    { restyled: 0, rebuilt: 0 },
  );
  const lifted = on && switches.animation ? probe.animations() : null;

  return (
    <box style={{ flexGrow: 1, minHeight: 0, padding: 8, gap: 8 }}>
      <box style={{ gap: 4 }}>
        {PROBES.map(({ key, label, hint }) => (
          <box key={key} style={{ gap: 1 }}>
            <Checkbox
              label={label}
              checked={switches[key]}
              onChange={(ev) => probe.set({ [key]: !!ev.target.checked })}
            />
            <text style={{ fontSize: 11, color: '$textMuted', marginLeft: 22 }}>
              {hint}
            </text>
          </box>
        ))}
      </box>
      {switches.fps ? <FrameChart probe={probe} /> : null}
      {on ? (
        <box style={{ flexDirection: 'row', gap: 12, flexWrap: 'wrap' }}>
          {switches.blit ? (
            <text style={{ fontSize: 12 }}>
              {`Blits: ${count('blitted')} copied, ${count('poisoned')} poisoned, ${count('declined')} declined`}
            </text>
          ) : null}
          {switches.animation ? (
            <text style={{ fontSize: 12 }}>
              {`Animation frames: ${anim.restyled} in place, ${anim.rebuilt} rebuilt · ${lifted?.lifted.length ?? 0} lifted, ${lifted?.clocked.length ?? 0} on the clock`}
            </text>
          ) : null}
          <Legend />
          <Button
            variant="ghost"
            size="small"
            onPress={() => {
              probe.frames.length = 0;
              setFrames([]);
            }}
          >
            Clear
          </Button>
        </box>
      ) : null}
      <box style={{ flexGrow: 1, minHeight: 0, overflow: 'scroll' }}>
        {[...frames].reverse().map((frame) => {
          const bad =
            frame.blit && frame.blit.result !== 'blitted' ? frame.blit : null;
          return (
            <box key={frame.seq} style={{ paddingTop: 1, paddingBottom: 1 }}>
              <text
                onClick={() => setOpen(open === frame.seq ? null : frame.seq)}
                style={{
                  fontFamily: '$monoFamily',
                  fontSize: 11,
                  color: bad
                    ? bad.result === 'poisoned'
                      ? '#ff4136'
                      : '#ff851b'
                    : frame.damage === null
                      ? '#ff4136'
                      : '$text',
                }}
              >
                {describeFrame(frame)}
              </text>
              {open === frame.seq && bad?.claim ? (
                <text
                  style={{
                    fontFamily: '$monoFamily',
                    fontSize: 10,
                    color: '$textMuted',
                    marginLeft: 12,
                  }}
                >
                  {`${bad.claim.byOverlay ? '(the overlay’s own claim) ' : ''}${bad.claim.source} ${JSON.stringify(bad.claim.rect)}\n${bad.claim.stack.split('\n').slice(1, 14).join('\n')}`}
                </text>
              ) : null}
            </box>
          );
        })}
      </box>
    </box>
  );
}

function Legend(): ReactElement {
  const swatch = (colour: string, label: string) => (
    <box
      key={label}
      style={{ flexDirection: 'row', gap: 3, alignItems: 'center' }}
    >
      <box style={{ width: 9, height: 9, backgroundColor: colour }} />
      <text style={{ fontSize: 11 }}>{label}</text>
    </box>
  );
  return (
    <box style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
      {swatch(FLASH_COLOURS.repaint, 'repaint')}
      {swatch(FLASH_COLOURS.strip, 'blit strip')}
      {swatch(FLASH_COLOURS.pin, 'pin')}
      {swatch(FLASH_COLOURS.ledger, 'under a blit')}
      {swatch(FLASH_COLOURS.whole, 'whole window')}
      {swatch(LAYER_COLOURS.lifted, 'lifted')}
      {swatch(LAYER_COLOURS.clocked, 'clock')}
    </box>
  );
}

/** How often the chart is drawn again: each drawing is a frame of the
 *  tools' own, which the chart counts apart from the page's. */
const CHART_MS = 500;
/** How much time the chart spans. */
const CHART_SPAN_MS = 5000;
/** The duration at the chart's top. */
const CHART_TOP_MS = 50;

/**
 * Chrome's FPS meter, in the panel rather than over the page: drawn over
 * the page it would be a claim in the pane twice a second, which a scroll's
 * blit would meet. The frame rate over the last second, a frame's median,
 * 95th percentile and worst time, and a bar a frame for the last five
 * seconds, as tall as the frame took.
 */
function FrameChart({ probe }: { probe: RenderProbe }): ReactElement {
  const [view, setView] = useState<{
    timings: FrameTiming[];
    now: number;
  }>({ timings: [], now: performance.now() });
  useEffect(() => {
    const tick = () =>
      setView({ timings: probe.timings.slice(), now: performance.now() });
    tick();
    const timer = setInterval(tick, CHART_MS);
    return () => clearInterval(timer);
  }, [probe]);
  const stats = probe.frameStats(1000, view.now);
  const ms = (n: number) => n.toFixed(1);
  return (
    <box style={{ gap: 3 }}>
      <text style={{ fontFamily: '$monoFamily', fontSize: 12 }}>
        {`${stats.fps.toFixed(0)} fps (${stats.allFps.toFixed(0)} with the tools) · median ${ms(stats.median)} ms · p95 ${ms(stats.p95)} ms · worst ${ms(stats.worst)} ms · ${stats.slow} over 16.7 ms`}
      </text>
      <canvas
        style={{ height: 60, alignSelf: 'stretch' }}
        onDraw={(ctx, info) => {
          const w = info.width;
          const h = info.height;
          ctx.fillStyle = '#1e1e1e';
          ctx.fillRect(0, 0, w, h);
          const y = (d: number) =>
            h - (Math.min(d, CHART_TOP_MS) / CHART_TOP_MS) * h;
          const bar = Math.max(info.scale, 2 * info.scale);
          for (const t of view.timings) {
            const age = view.now - t.at;
            if (age > CHART_SPAN_MS) continue;
            const x = w - (age / CHART_SPAN_MS) * w;
            ctx.fillStyle = !t.page
              ? '#666666'
              : t.ms > 1000 / 60
                ? '#ff4136'
                : '#2ecc40';
            ctx.fillRect(x - bar, y(t.ms), bar, h - y(t.ms));
          }
          // the budget of a frame at 60 Hz
          ctx.fillStyle = '#ffdc00';
          ctx.fillRect(0, Math.round(y(1000 / 60)), w, info.scale);
        }}
      />
    </box>
  );
}
