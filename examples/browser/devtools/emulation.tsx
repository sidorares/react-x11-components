// The Emulation panel: what Chrome spreads over its Sensors panel, the
// device toolbar and the Rendering panel's media emulation, in one place —
// the reader's colour scheme and motion, a turned or folding screen, where
// the device is, how it is held, its battery and how hard it is working.
//
// It changes the tab's `Emulation` (`../emulation.ts`) a field at a time,
// the record a remote debugging client changes too, so each sees the
// other's. A page is told at once: `<Html>` reads the screen and the media
// it is handed, and the devices a page asks are the tab's emulated ones,
// whose watchers hear each change.
//
// Each section says whether it overrides the machine, and a field left at
// "No override" is the machine's own answer, which for the devices is that
// it has none of them.
import { useEffect, useState } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { Button, Checkbox, Select, Slider, useTheme } from 'react-x11';
import { interpolate } from 'react-x11/style';

import type {
  HtmlDisplay,
  HtmlHandle,
  HtmlPressureState,
  HtmlScreenOrientation,
} from '../../../src/html/index.js';
import { orientationAngle } from '../../../src/html/index.js';
import {
  ATTITUDES,
  LOCATIONS,
  ORIENTATIONS,
  PRESSURE_STATES,
  overrides,
} from '../emulation.js';
import type { Attitude, Emulation } from '../emulation.js';
import { worldRings } from './world-outline.js';

export interface EmulationPanelProps {
  handle: HtmlHandle;
  emulation: Emulation;
  onEmulate: (change: Partial<Emulation>) => void;
}

const LABEL_WIDTH = 132;
const OFF = '';

export function EmulationPanel({
  handle,
  emulation: e,
  onEmulate,
}: EmulationPanelProps): ReactElement {
  const count = overrides({
    ...e,
    scriptsDisabled: undefined,
    userAgent: undefined,
  });
  return (
    <box style={{ flexGrow: 1, minHeight: 0, overflow: 'scroll' }}>
      <box style={{ padding: 10, gap: 14 }}>
        <box style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <text style={{ fontSize: 12, color: '$textMuted', flexGrow: 1 }}>
            {count
              ? `${count} override${count === 1 ? '' : 's'} in force for this tab`
              : 'Everything is the machine’s own: nothing is emulated.'}
          </text>
          <Button
            variant="ghost"
            size="small"
            disabled={!count}
            onPress={() =>
              onEmulate({
                colorScheme: undefined,
                reducedMotion: undefined,
                screenOrientation: undefined,
                foldingScreen: undefined,
                geolocation: undefined,
                attitude: undefined,
                battery: undefined,
                pressure: undefined,
              })
            }
          >
            Reset all
          </Button>
        </box>
        <AppearanceSection e={e} onEmulate={onEmulate} />
        <ScreenSection e={e} onEmulate={onEmulate} handle={handle} />
        <LocationSection e={e} onEmulate={onEmulate} />
        <AttitudeSection e={e} onEmulate={onEmulate} />
        <BatterySection e={e} onEmulate={onEmulate} />
        <PressureSection e={e} onEmulate={onEmulate} />
      </box>
    </box>
  );
}

// --- the layout -------------------------------------------------------------

/** A titled group of rows, marked where it overrides the machine, with a
 *  picture beside it where it has one. */
function Section({
  title,
  active,
  onReset,
  picture,
  children,
}: {
  title: string;
  active: boolean;
  onReset: () => void;
  picture?: ReactNode;
  children: ReactNode;
}): ReactElement {
  return (
    <box
      style={{
        borderRadius: 6,
        borderWidth: 1,
        borderColor: active ? '$accent' : '$border',
        backgroundColor: '$surface',
        padding: 10,
        gap: 8,
      }}
    >
      <box style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <box
          style={{
            width: 7,
            height: 7,
            borderRadius: 4,
            backgroundColor: active ? '$accent' : '$border',
          }}
        />
        <text style={{ fontWeight: 600, fontSize: 13, flexGrow: 1 }}>
          {title}
        </text>
        {active ? (
          <Button variant="ghost" size="small" onPress={onReset}>
            Reset
          </Button>
        ) : null}
      </box>
      <box style={{ flexDirection: 'row', gap: 16 }}>
        <box style={{ gap: 6, flexGrow: 1, flexShrink: 1 }}>{children}</box>
        {picture ?? null}
      </box>
    </box>
  );
}

/** A label and its control on one line. */
function Row({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}): ReactElement {
  return (
    <box style={{ gap: 2 }}>
      <box style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <text style={{ width: LABEL_WIDTH, fontSize: 12 }}>{label}</text>
        <box
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 8,
            flexGrow: 1,
            flexShrink: 1,
          }}
        >
          {children}
        </box>
      </box>
      {hint ? (
        <text
          style={{
            fontSize: 11,
            color: '$textMuted',
            marginLeft: LABEL_WIDTH + 8,
          }}
        >
          {hint}
        </text>
      ) : null}
    </box>
  );
}

/** A number typed in, taken when Enter is pressed or the field is left. */
function NumberField({
  value,
  onCommit,
  width = 96,
  disabled,
  label,
}: {
  value: number | null;
  onCommit: (n: number) => void;
  width?: number;
  disabled?: boolean;
  label: string;
}): ReactElement {
  const shown = value === null ? '' : String(value);
  const [text, setText] = useState(shown);
  useEffect(() => setText(shown), [shown]);
  const commit = () => {
    const n = Number(text);
    if (text.trim() && Number.isFinite(n)) onCommit(n);
    else setText(shown);
  };
  return (
    <textinput
      aria-label={label}
      value={text}
      disabled={disabled}
      onChange={(ev) => setText(ev.value)}
      onSubmit={commit}
      onBlur={commit}
      style={{
        width,
        height: 22,
        paddingLeft: 6,
        paddingRight: 6,
        borderRadius: 4,
        borderWidth: 1,
        borderColor: '$border',
        backgroundColor: '$background',
        fontSize: 12,
        color: disabled ? '$textMuted' : '$text',
      }}
    />
  );
}

// --- appearance -------------------------------------------------------------

function AppearanceSection({
  e,
  onEmulate,
}: {
  e: Emulation;
  onEmulate: (change: Partial<Emulation>) => void;
}): ReactElement {
  return (
    <Section
      title="Appearance"
      active={e.colorScheme !== undefined || e.reducedMotion !== undefined}
      onReset={() =>
        onEmulate({ colorScheme: undefined, reducedMotion: undefined })
      }
    >
      <Row label="prefers-color-scheme">
        <Select<string>
          value={e.colorScheme ?? OFF}
          options={[
            { value: OFF, label: 'No override' },
            { value: 'light', label: 'light' },
            { value: 'dark', label: 'dark' },
          ]}
          onChange={(ev) =>
            onEmulate({
              colorScheme:
                ev.value === 'light' || ev.value === 'dark'
                  ? ev.value
                  : undefined,
            })
          }
          style={{ width: 180 }}
        />
      </Row>
      <Row label="prefers-reduced-motion">
        <Select<string>
          value={
            e.reducedMotion === undefined
              ? OFF
              : e.reducedMotion
                ? 'reduce'
                : 'no-preference'
          }
          options={[
            { value: OFF, label: 'No override' },
            { value: 'no-preference', label: 'no-preference' },
            { value: 'reduce', label: 'reduce' },
          ]}
          onChange={(ev) =>
            onEmulate({
              reducedMotion:
                ev.value === OFF ? undefined : ev.value === 'reduce',
            })
          }
          style={{ width: 180 }}
        />
      </Row>
    </Section>
  );
}

// --- the screen -------------------------------------------------------------

function ScreenSection({
  e,
  onEmulate,
  handle,
}: {
  e: Emulation;
  onEmulate: (change: Partial<Emulation>) => void;
  handle: HtmlHandle;
}): ReactElement {
  const o = e.screenOrientation;
  const fold = e.foldingScreen;
  const feature = fold?.features?.[0];
  /** The width the document is laid out at, which a hinge is put in the
   *  middle of. */
  const width = (): number => {
    const root = handle.document?.children.find(
      (c): c is Extract<typeof c, { type: 'tag' }> => c.type === 'tag',
    );
    return (root && handle.elementRect(root)?.width) || 800;
  };
  const setFold = (next: HtmlDisplay | undefined) =>
    onEmulate({ foldingScreen: next });
  return (
    <Section
      title="Screen"
      active={!!o || !!fold}
      onReset={() =>
        onEmulate({ screenOrientation: undefined, foldingScreen: undefined })
      }
      picture={
        <ScreenGlyph
          orientation={o ?? null}
          fold={feature?.orientation ?? null}
        />
      }
    >
      <Row
        label="Orientation"
        hint={
          o
            ? `screen.orientation reads ${o.type} at ${orientationAngle(o)}°`
            : 'A desktop’s display: landscape-primary at 0°.'
        }
      >
        <Select<string>
          value={o?.type ?? OFF}
          options={[
            { value: OFF, label: 'No override' },
            ...ORIENTATIONS.map((t) => ({ value: t, label: t })),
          ]}
          onChange={(ev) =>
            onEmulate({
              screenOrientation:
                ev.value === OFF
                  ? undefined
                  : {
                      type: ev.value as HtmlScreenOrientation['type'],
                      natural: o?.natural ?? 'portrait',
                    },
            })
          }
          style={{ width: 200 }}
        />
        <Select<string>
          value={o?.natural ?? 'portrait'}
          options={[
            { value: 'portrait', label: 'Natural: portrait' },
            { value: 'landscape', label: 'Natural: landscape' },
          ]}
          onChange={(ev) =>
            o &&
            onEmulate({
              screenOrientation: {
                ...o,
                natural: ev.value === 'landscape' ? 'landscape' : 'portrait',
              },
            })
          }
          style={{ width: 160, opacity: o ? 1 : 0.5 }}
        />
      </Row>
      <Row
        label="Folding screen"
        hint="device-posture, viewport segments and navigator.devicePosture follow it."
      >
        <Select<string>
          value={fold ? (fold.posture ?? 'continuous') : OFF}
          options={[
            { value: OFF, label: 'No override (flat)' },
            { value: 'continuous', label: 'continuous' },
            { value: 'folded', label: 'folded' },
          ]}
          onChange={(ev) =>
            setFold(
              ev.value === OFF
                ? undefined
                : {
                    posture: ev.value === 'folded' ? 'folded' : 'continuous',
                    features: fold?.features ?? [],
                  },
            )
          }
          style={{ width: 180 }}
        />
        <Select<string>
          value={feature?.orientation ?? OFF}
          options={[
            { value: OFF, label: 'No hinge' },
            { value: 'vertical', label: 'Vertical hinge' },
            { value: 'horizontal', label: 'Horizontal hinge' },
          ]}
          onChange={(ev) => {
            const posture = fold?.posture ?? 'continuous';
            if (ev.value === OFF) {
              setFold({ posture, features: [] });
              return;
            }
            const vertical = ev.value === 'vertical';
            const extent = vertical ? width() : width() * 0.75;
            setFold({
              posture,
              features: [
                {
                  orientation: vertical ? 'vertical' : 'horizontal',
                  offset: Math.round(extent / 2) - 10,
                  maskLength: 20,
                },
              ],
            });
          }}
          style={{ width: 170 }}
        />
      </Row>
    </Section>
  );
}

/** A screen turned as the orientation says, its top marked, with a hinge
 *  across it where there is one. */
function ScreenGlyph({
  orientation,
  fold,
}: {
  orientation: HtmlScreenOrientation | null;
  fold: 'vertical' | 'horizontal' | null;
}): ReactElement {
  const theme = useTheme();
  const angle = orientationAngle(orientation) ?? 0;
  const natural = orientation?.natural ?? 'landscape';
  return (
    <canvas
      style={{ width: 72, height: 72 }}
      onDraw={(ctx, info) => {
        const s = info.width / 72;
        ctx.save();
        ctx.translate(36 * s, 36 * s);
        // the screen turned by the angle, as it is held
        ctx.rotate((-angle * Math.PI) / 180);
        const [w, h] = natural === 'portrait' ? [30, 52] : [52, 30];
        ctx.fillStyle = theme.background;
        ctx.strokeStyle = orientation ? theme.accent : theme.textMuted;
        ctx.lineWidth = 2 * info.scale;
        ctx.beginPath();
        ctx.roundRect(-(w / 2) * s, -(h / 2) * s, w * s, h * s, 4 * s);
        ctx.fill();
        ctx.stroke();
        // its natural top
        ctx.fillStyle = ctx.strokeStyle;
        ctx.fillRect(-6 * s, -(h / 2 - 3) * s, 12 * s, 2.5 * s);
        ctx.restore();
        if (fold) {
          ctx.strokeStyle = theme.textMuted;
          ctx.setLineDash([3 * s, 2 * s]);
          ctx.lineWidth = info.scale;
          ctx.beginPath();
          if (fold === 'vertical') {
            ctx.moveTo(36 * s, 8 * s);
            ctx.lineTo(36 * s, 64 * s);
          } else {
            ctx.moveTo(8 * s, 36 * s);
            ctx.lineTo(64 * s, 36 * s);
          }
          ctx.stroke();
        }
      }}
    />
  );
}

// --- location ---------------------------------------------------------------

const CUSTOM = 'custom';
const UNAVAILABLE = 'unavailable';

function LocationSection({
  e,
  onEmulate,
}: {
  e: Emulation;
  onEmulate: (change: Partial<Emulation>) => void;
}): ReactElement {
  const g = e.geolocation;
  const at = g && g !== 'unavailable' ? g : null;
  const preset =
    g === undefined
      ? OFF
      : g === 'unavailable'
        ? UNAVAILABLE
        : (LOCATIONS.find(
            (l) => l.latitude === g.latitude && l.longitude === g.longitude,
          )?.name ?? CUSTOM);
  const set = (latitude: number, longitude: number, accuracy?: number) =>
    onEmulate({
      geolocation: {
        latitude: Math.max(-90, Math.min(90, latitude)),
        longitude: ((((longitude + 180) % 360) + 360) % 360) - 180,
        accuracy: Math.max(0, accuracy ?? at?.accuracy ?? 150),
      },
    });
  return (
    <Section
      title="Location"
      active={g !== undefined}
      onReset={() => onEmulate({ geolocation: undefined })}
      picture={<WorldGlyph at={at} unavailable={g === 'unavailable'} />}
    >
      <Row
        label="Position"
        hint={
          g === undefined
            ? 'The machine has no location service: a granted request is POSITION_UNAVAILABLE.'
            : g === 'unavailable'
              ? 'A granted request is POSITION_UNAVAILABLE.'
              : 'navigator.geolocation hands this over, and watches hear each change.'
        }
      >
        <Select<string>
          value={preset}
          options={[
            { value: OFF, label: 'No override' },
            { value: UNAVAILABLE, label: 'Location unavailable' },
            ...LOCATIONS.map((l) => ({ value: l.name, label: l.name })),
            { value: CUSTOM, label: 'Custom…' },
          ]}
          onChange={(ev) => {
            if (ev.value === OFF) onEmulate({ geolocation: undefined });
            else if (ev.value === UNAVAILABLE) {
              onEmulate({ geolocation: 'unavailable' });
            } else if (ev.value === CUSTOM) {
              set(at?.latitude ?? 0, at?.longitude ?? 0);
            } else {
              const l = LOCATIONS.find((each) => each.name === ev.value)!;
              set(l.latitude, l.longitude);
            }
          }}
          style={{ width: 200 }}
        />
      </Row>
      <Row label="Latitude, longitude">
        <NumberField
          label="Latitude"
          value={at?.latitude ?? null}
          disabled={!at}
          onCommit={(n) => at && set(n, at.longitude)}
        />
        <NumberField
          label="Longitude"
          value={at?.longitude ?? null}
          disabled={!at}
          onCommit={(n) => at && set(at.latitude, n)}
        />
      </Row>
      <Row label="Accuracy (m)">
        <NumberField
          label="Accuracy in metres"
          value={at?.accuracy ?? null}
          disabled={!at}
          onCommit={(n) => at && set(at.latitude, at.longitude, n)}
        />
      </Row>
    </Section>
  );
}

/** The world's land on a grid of meridians and parallels, the position a
 *  dot. */
function WorldGlyph({
  at,
  unavailable,
}: {
  at: { latitude: number; longitude: number } | null;
  unavailable: boolean;
}): ReactElement {
  const theme = useTheme();
  return (
    <canvas
      style={{ width: 176, height: 88 }}
      onDraw={(ctx, info) => {
        const w = info.width;
        const h = info.height;
        ctx.fillStyle = theme.background;
        ctx.fillRect(0, 0, w, h);
        // the land, under the grid: each country filled and stroked in one
        // opaque colour, so the seams between neighbours simplified apart
        // close and no border shows where two overlap
        const land = String(
          interpolate(theme.background, theme.textMuted, 0.45),
        );
        ctx.fillStyle = land;
        ctx.strokeStyle = land;
        ctx.beginPath();
        for (const ring of worldRings()) {
          ring.forEach(([lon, lat], i) => {
            const x = ((lon + 180) / 360) * w;
            const y = ((90 - lat) / 180) * h;
            if (i) ctx.lineTo(x, y);
            else ctx.moveTo(x, y);
          });
          ctx.closePath();
        }
        ctx.fill();
        ctx.lineWidth = info.scale;
        ctx.lineJoin = 'round';
        ctx.stroke();
        ctx.strokeStyle = theme.border;
        ctx.globalAlpha = 0.6;
        ctx.lineWidth = info.scale;
        ctx.beginPath();
        for (let lon = -150; lon <= 150; lon += 30) {
          const x = ((lon + 180) / 360) * w;
          ctx.moveTo(x, 0);
          ctx.lineTo(x, h);
        }
        for (let lat = -60; lat <= 60; lat += 30) {
          const y = ((90 - lat) / 180) * h;
          ctx.moveTo(0, y);
          ctx.lineTo(w, y);
        }
        ctx.stroke();
        ctx.globalAlpha = 1;
        ctx.strokeStyle = theme.textMuted;
        ctx.strokeRect(0.5, 0.5, w - 1, h - 1);
        if (at) {
          const x = ((at.longitude + 180) / 360) * w;
          const y = ((90 - at.latitude) / 180) * h;
          ctx.fillStyle = theme.accent;
          ctx.beginPath();
          ctx.arc(x, y, 4 * info.scale, 0, Math.PI * 2);
          ctx.fill();
        } else if (unavailable) {
          ctx.strokeStyle = theme.textMuted;
          ctx.lineWidth = 2 * info.scale;
          ctx.beginPath();
          ctx.moveTo(w / 2 - 8 * info.scale, h / 2 - 8 * info.scale);
          ctx.lineTo(w / 2 + 8 * info.scale, h / 2 + 8 * info.scale);
          ctx.moveTo(w / 2 + 8 * info.scale, h / 2 - 8 * info.scale);
          ctx.lineTo(w / 2 - 8 * info.scale, h / 2 + 8 * info.scale);
          ctx.stroke();
        }
      }}
    />
  );
}

// --- how it is held ---------------------------------------------------------

function AttitudeSection({
  e,
  onEmulate,
}: {
  e: Emulation;
  onEmulate: (change: Partial<Emulation>) => void;
}): ReactElement {
  const a = e.attitude;
  const preset = !a
    ? OFF
    : (ATTITUDES.find(
        (p) =>
          p.attitude.alpha === a.alpha &&
          p.attitude.beta === a.beta &&
          p.attitude.gamma === a.gamma,
      )?.name ?? CUSTOM);
  const set = (change: Partial<Attitude>) =>
    onEmulate({
      attitude: { ...(a ?? { alpha: 0, beta: 90, gamma: 0 }), ...change },
    });
  const axis = (
    key: keyof Attitude,
    label: string,
    min: number,
    max: number,
  ) => (
    <Row label={label}>
      <Slider
        value={a?.[key] ?? 0}
        min={min}
        max={max}
        step={1}
        disabled={!a}
        onChange={(ev) => set({ [key]: Math.round(ev.value) })}
        style={{ flexGrow: 1, maxWidth: 260 }}
      />
      <NumberField
        label={label}
        value={a ? a[key] : null}
        width={56}
        disabled={!a}
        onCommit={(n) => set({ [key]: Math.max(min, Math.min(max, n)) })}
      />
    </Row>
  );
  return (
    <Section
      title="Device orientation"
      active={!!a}
      onReset={() => onEmulate({ attitude: undefined })}
      picture={<PhoneGlyph attitude={a ?? null} />}
    >
      <Row
        label="Held"
        hint={
          a
            ? 'The orientation sensors, and deviceorientation, read this.'
            : 'The machine has no orientation sensor: deviceorientation hears nulls.'
        }
      >
        <Select<string>
          value={preset}
          options={[
            { value: OFF, label: 'No override (no sensor)' },
            ...ATTITUDES.map((p) => ({ value: p.name, label: p.name })),
            { value: CUSTOM, label: 'Custom…' },
          ]}
          onChange={(ev) => {
            if (ev.value === OFF) onEmulate({ attitude: undefined });
            else if (ev.value === CUSTOM) set({});
            else {
              onEmulate({
                attitude: ATTITUDES.find((p) => p.name === ev.value)!.attitude,
              });
            }
          }}
          style={{ width: 200 }}
        />
      </Row>
      {axis('alpha', 'α, about z', 0, 360)}
      {axis('beta', 'β, front to back', -180, 180)}
      {axis('gamma', 'γ, left to right', -90, 90)}
    </Section>
  );
}

/** A phone held as the attitude says, drawn in perspective from in front
 *  of a screen lying face up: its screen lit, its back dark. */
function PhoneGlyph({ attitude }: { attitude: Attitude | null }): ReactElement {
  const theme = useTheme();
  return (
    <canvas
      style={{ width: 96, height: 96 }}
      onDraw={(ctx, info) => {
        const s = info.width / 96;
        const { alpha, beta, gamma } = attitude ?? {
          alpha: 0,
          beta: 90,
          gamma: 0,
        };
        const r = (d: number) => (d * Math.PI) / 180;
        // the device's frame in the world's: Z(α) · X(β) · Y(γ)
        const [ca, sa] = [Math.cos(r(alpha)), Math.sin(r(alpha))];
        const [cb, sb] = [Math.cos(r(beta)), Math.sin(r(beta))];
        const [cg, sg] = [Math.cos(r(gamma)), Math.sin(r(gamma))];
        const m = [
          [ca * cg - sa * sb * sg, -cb * sa, ca * sg + cg * sa * sb],
          [cg * sa + ca * sb * sg, ca * cb, sa * sg - ca * cg * sb],
          [-cb * sg, sb, cb * cg],
        ];
        const world = (x: number, y: number, z: number) => [
          m[0][0] * x + m[0][1] * y + m[0][2] * z,
          m[1][0] * x + m[1][1] * y + m[1][2] * z,
          m[2][0] * x + m[2][1] * y + m[2][2] * z,
        ];
        // looked at from the south, from 35° above: right is x, up the
        // picture is y and z seen at that angle
        const e = r(35);
        const project = ([x, y, z]: number[]) => [
          48 * s + x * 26 * s,
          50 * s - (y * Math.sin(e) + z * Math.cos(e)) * 26 * s,
        ];
        const corners = [
          [-1, -2],
          [1, -2],
          [1, 2],
          [-1, 2],
        ].map(([x, y]) => project(world(x * 0.5, y * 0.5, 0)));
        const normal = world(0, 0, 1);
        const facing = normal[2] * Math.sin(e) - normal[1] * Math.cos(e) > 0;
        ctx.fillStyle = theme.background;
        ctx.fillRect(0, 0, info.width, info.height);
        ctx.beginPath();
        corners.forEach(([x, y], i) =>
          i ? ctx.lineTo(x, y) : ctx.moveTo(x, y),
        );
        ctx.closePath();
        ctx.fillStyle = !attitude
          ? theme.border
          : facing
            ? theme.accent
            : theme.textMuted;
        ctx.fill();
        ctx.strokeStyle = theme.text;
        ctx.lineWidth = info.scale;
        ctx.stroke();
        // its top edge, so a turn reads which way it went
        ctx.strokeStyle = theme.background;
        ctx.lineWidth = 2 * info.scale;
        ctx.beginPath();
        const top = [world(-0.2, 0.85, 0), world(0.2, 0.85, 0)].map(project);
        ctx.moveTo(top[0][0], top[0][1]);
        ctx.lineTo(top[1][0], top[1][1]);
        ctx.stroke();
      }}
    />
  );
}

// --- battery and pressure ---------------------------------------------------

const BATTERIES: readonly {
  name: string;
  battery: { level: number; charging: boolean };
}[] = [
  { name: 'Charging, full', battery: { level: 1, charging: true } },
  { name: 'Charging, half', battery: { level: 0.5, charging: true } },
  { name: 'On battery, half', battery: { level: 0.5, charging: false } },
  { name: 'On battery, low (10%)', battery: { level: 0.1, charging: false } },
];

function BatterySection({
  e,
  onEmulate,
}: {
  e: Emulation;
  onEmulate: (change: Partial<Emulation>) => void;
}): ReactElement {
  const b = e.battery;
  const preset = !b
    ? OFF
    : (BATTERIES.find(
        (p) => p.battery.level === b.level && p.battery.charging === b.charging,
      )?.name ?? CUSTOM);
  return (
    <Section
      title="Battery"
      active={!!b}
      onReset={() => onEmulate({ battery: undefined })}
    >
      <Row
        label="Status"
        hint={
          b
            ? 'navigator.getBattery() reads this, and hears each change.'
            : 'Cannot be told: getBattery() answers the specification’s defaults.'
        }
      >
        <Select<string>
          value={preset}
          options={[
            { value: OFF, label: 'No override' },
            ...BATTERIES.map((p) => ({ value: p.name, label: p.name })),
            { value: CUSTOM, label: 'Custom…' },
          ]}
          onChange={(ev) => {
            if (ev.value === OFF) onEmulate({ battery: undefined });
            else if (ev.value === CUSTOM) {
              onEmulate({ battery: b ?? { level: 0.75, charging: false } });
            } else {
              onEmulate({
                battery: BATTERIES.find((p) => p.name === ev.value)!.battery,
              });
            }
          }}
          style={{ width: 200 }}
        />
      </Row>
      <Row label="Level">
        <Slider
          value={(b?.level ?? 1) * 100}
          min={0}
          max={100}
          step={1}
          disabled={!b}
          onChange={(ev) =>
            b &&
            onEmulate({ battery: { ...b, level: Math.round(ev.value) / 100 } })
          }
          style={{ flexGrow: 1, maxWidth: 260 }}
        />
        <text style={{ fontSize: 12, width: 40 }}>
          {b ? `${Math.round(b.level * 100)}%` : '—'}
        </text>
        <Checkbox
          label="Charging"
          checked={!!b?.charging}
          disabled={!b}
          onChange={(ev) =>
            b && onEmulate({ battery: { ...b, charging: !!ev.target.checked } })
          }
        />
      </Row>
    </Section>
  );
}

function PressureSection({
  e,
  onEmulate,
}: {
  e: Emulation;
  onEmulate: (change: Partial<Emulation>) => void;
}): ReactElement {
  return (
    <Section
      title="Compute pressure"
      active={!!e.pressure}
      onReset={() => onEmulate({ pressure: undefined })}
    >
      <Row
        label="CPU"
        hint={
          e.pressure
            ? 'A PressureObserver of "cpu" is told this, and each change.'
            : 'No source: observe("cpu") rejects with NotSupportedError.'
        }
      >
        <Select<string>
          value={e.pressure ?? OFF}
          options={[
            { value: OFF, label: 'No override (no source)' },
            ...PRESSURE_STATES.map((p) => ({ value: p, label: p })),
          ]}
          onChange={(ev) =>
            onEmulate({
              pressure:
                ev.value === OFF ? undefined : (ev.value as HtmlPressureState),
            })
          }
          style={{ width: 200 }}
        />
      </Row>
    </Section>
  );
}

export default EmulationPanel;
