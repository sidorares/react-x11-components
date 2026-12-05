// A slide deck changed a slide at a time, as a reader clicks "Next": the
// frames of each transition, and what the element spent on them. The deck
// is a local page whose slides are radio buttons and labels, each change an
// opacity and a transform transition on two whole slides.
//
//   npm run build
//   NODE_ENV=production REACT_X11_BACKEND=cocoa \
//     node scripts/bench/sweep/htmlslides.mjs path/to/index.html
//
//   STEPS    slide changes (default 6)
//   GAP      ms each change is watched for (default 1200)
//   W, H     the window, logical pixels (default 1280×800)
//   PROFILE  a directory: one CPU profile of all the changes
//   STATES   after each change, the slides shown, by computed style
//   IDLE     ms: no changes; the first slide at rest, its loops running
//   OFF      `;`-separated selectors whose animations are held off, to
//            price each (`OFF=.hl IDLE=4000`)
//   JS=1     the page's scripts on, as the browser runs a tab: a whole
//            document, and a realm (run node with --experimental-vm-modules)
//   START    the slide shown first, with every quiz answered so that
//            "Next" goes on past it (`START=11`)
//
// A line a change: frames in its first 800 ms, the longest of the window's
// flushes, and the element's calls over 8 ms by when they began. A
// `<Frame>` pane on macOS lifts nothing onto layers, which a window does:
// `REACT_X11_COCOA_PROMOTE=0` draws as the browser example's tabs did before
// core lifted a pane's layers too; `PANE=1` runs the deck in a real pane.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { Session } from 'node:inspector/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import React from 'react';

process.env.REACT_X11_NO_AUTORUN = '1';
const { createRoot, ThemeProvider, Frame } = await import('react-x11');
const { WindowNode } = await import('react-x11/node');
const ROOT =
  process.env.BENCH_ROOT ??
  fileURLToPath(new URL('../../../', import.meta.url));
const { Html, HtmlViewNode } = await import(join(ROOT, 'dist/html/index.js'));

const h = React.createElement;
const FILE = resolve(process.argv[2] ?? 'examples/browser/melbcss/index.html');
const STEPS = Number(process.env.STEPS ?? 6);
const GAP = Number(process.env.GAP ?? 1200);
const W = Number(process.env.W ?? 1280);
const H = Number(process.env.H ?? 800);
const PROFILE = process.env.PROFILE ?? '';

// PANE=1: the deck in a `<Frame>` pane, as the browser example runs a tab,
// measured inside it (`htmlslides.pane.mjs`), and this, the host, timed over
// the same stretch: on macOS a pane's layers are the host's to make
if (process.env.PANE) {
  const { existsSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const out = join(tmpdir(), `htmlslides-${process.pid}.json`);
  rmSync(out, { force: true });
  rmSync(`${out}.started`, { force: true });
  const root = await createRoot();
  root.render(
    React.createElement(
      ThemeProvider,
      { colorScheme: 'dark' },
      React.createElement(
        'window',
        {
          width: Number(process.env.W ?? 1280),
          height: Number(process.env.H ?? 800),
          x: 20,
          y: 40,
          title: 'htmlslides pane',
        },
        React.createElement(Frame, {
          src: new URL('./htmlslides.pane.mjs', import.meta.url),
          props: {
            file: resolve(
              process.argv[2] ?? 'examples/browser/melbcss/index.html',
            ),
            out,
            steps: Number(process.env.STEPS ?? 4),
            gap: Number(process.env.GAP ?? 1200),
            idle: Number(process.env.IDLE ?? 0),
            js: process.env.JS === '1',
            start: process.env.START ?? '',
          },
          ...(process.env.JS === '1' && {
            execArgv: [
              '--experimental-vm-modules',
              '--disable-warning=ExperimentalWarning',
            ],
          }),
          env: {
            ...(process.env.BENCH_ROOT && {
              BENCH_ROOT: process.env.BENCH_ROOT,
            }),
          },
          style: { flexGrow: 1 },
        }),
      ),
    ),
  );
  const until = async (test) => {
    const by = Date.now() + 60_000;
    while (!test()) {
      if (Date.now() > by) throw new Error('the pane said nothing');
      await new Promise((r) => setTimeout(r, 20));
    }
  };
  await until(() => existsSync(`${out}.started`));
  const c0 = process.cpuUsage();
  const t0 = performance.now();
  await until(() => existsSync(out));
  const wall = performance.now() - t0;
  const c = process.cpuUsage(c0);
  const pane = JSON.parse(readFileSync(out, 'utf8'));
  console.log(
    'PANE ' +
      JSON.stringify({
        ...pane,
        hostCpu: Math.round(((c.user + c.system) / 1000 / wall) * 100),
      }),
  );
  process.exit(0);
}

const frames = [];
const flushes = [];
const longs = [];
let windowNode = null;
let layersPainted = 0;
{
  const inner = WindowNode.prototype._flushFrame;
  WindowNode.prototype._flushFrame = function (...args) {
    windowNode = this;
    const start = performance.now();
    layersPainted = 0;
    const painted = inner.apply(this, args);
    flushes.push({ start, end: performance.now(), painted: !!painted });
    if (painted || layersPainted)
      frames.push({ start, end: performance.now(), layers: layersPainted });
    return painted;
  };
}
const spent = {};
const note = (name, ms) => {
  if (ms > 8) longs.push({ name, ms, at: performance.now() - ms });
  const e = (spent[name] ??= { ms: 0, calls: 0, max: 0 });
  e.ms += ms;
  e.calls += 1;
  e.max = Math.max(e.max, ms);
};
const wrap = (proto, name, as = name) => {
  const inner = proto[name];
  if (typeof inner !== 'function') return;
  proto[name] = function (...args) {
    const start = performance.now();
    try {
      return inner.apply(this, args);
    } finally {
      note(as, performance.now() - start);
    }
  };
};
for (const m of (
  process.env.WRAP ??
  '_update,paint,_restyleInPlace,_rebuildFrame,sprites,_frame,_makeFrame'
).split(','))
  wrap(HtmlViewNode.prototype, m);
let parts = 0;
{
  const inner = HtmlViewNode.prototype.sprites;
  HtmlViewNode.prototype.sprites = function (...args) {
    const got = inner.apply(this, args);
    parts = Math.max(parts, got?.length ?? 0);
    for (const part of got ?? []) {
      const paint = part.paint;
      if (!paint) continue;
      part.paint = function (...a) {
        const start = performance.now();
        try {
          return paint.apply(this, a);
        } finally {
          layersPainted += 1;
          note('layerPaint', performance.now() - start);
        }
      };
    }
    return got;
  };
}
let builds = 0;
{
  const inner = HtmlViewNode.prototype._update;
  HtmlViewNode.prototype._update = function (...args) {
    const was = this._tree;
    try {
      return inner.apply(this, args);
    } finally {
      if (this._tree && this._tree !== was) builds += 1;
    }
  };
}

// OFF: selectors, `;`-separated, whose animations are held off, to price each
const OFF = (process.env.OFF ?? '').split(';').filter(Boolean);
const startAt = (text) =>
  process.env.START
    ? text
        .replace('id="slide-1" checked>', 'id="slide-1">')
        .replace(
          `id="slide-${process.env.START}">`,
          `id="slide-${process.env.START}" checked>`,
        )
        .replace(
          /(<input type="radio" name="q\d+" id="q\d+-a" class="correct")>/g,
          '$1 checked>',
        )
    : text;
const source =
  startAt(readFileSync(FILE, 'utf8')) +
  (OFF.length
    ? `<style>${OFF.map((sel) => `${sel}{animation:none!important}`).join('')}</style>`
    : '');
const baseUrl = pathToFileURL(FILE).href;
const resource = (request) => {
  let path;
  try {
    const u = new URL(request.url);
    if (u.protocol !== 'file:') return null;
    path = fileURLToPath(u);
  } catch {
    return null;
  }
  let bytes;
  try {
    bytes = new Uint8Array(readFileSync(path));
  } catch {
    return null;
  }
  if (request.kind === 'stylesheet')
    return { kind: 'stylesheet', bytes, url: request.url };
  if (request.kind === 'font' || request.kind === 'image')
    return { kind: request.kind, bytes };
  return null;
};

const root = await createRoot();
root.render(
  h(
    ThemeProvider,
    { colorScheme: 'dark' },
    h(
      'window',
      { width: W, height: H, x: 20, y: 40, title: 'htmlslides' },
      h(
        'box',
        { style: { flexGrow: 1, overflow: 'scroll', flexDirection: 'column' } },
        h(Html, {
          source,
          baseUrl,
          partial: false,
          animate: true,
          ...(process.env.JS === '1' && { scripts: true }),
          onResource: (request) => Promise.resolve(resource(request)),
        }),
      ),
    ),
  ),
);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
await wait(2500);
const findView = (n) => {
  if (!n) return null;
  if (n instanceof HtmlViewNode) return n;
  for (const c of n.children ?? []) {
    const found = findView(c);
    if (found) return found;
  }
  return null;
};
const node = findView(windowNode);
if (!node) throw new Error('no <Html> in the window');
const wnd = windowNode;
const cocoa = typeof wnd.app?._route === 'function';
const s = wnd.scale ?? node.scale ?? 1;
const tm = () => Date.now() & 0x7fffffff;
const emit = (type, x, y) =>
  cocoa
    ? wnd.app._route({
        type,
        handle: wnd.window?._key ?? wnd._key,
        x,
        y,
        gx: x,
        gy: y,
        button: 1,
        time: tm(),
      })
    : (wnd.window ?? wnd).emit(type, {
        x: Math.round(x * s),
        y: Math.round(y * s),
        rootx: 0,
        rooty: 0,
        keycode: 1,
        buttons: type === 'mouseup' ? 256 : 0,
        time: tm(),
      });

/** The visible slide's "next" label: the one a press at its centre hits. */
const nextLabel = () => {
  const origin = node.getClientRects()[0] ?? { x: 0, y: 0 };
  const stack = [...(node.document.children ?? [])].reverse();
  while (stack.length) {
    const at = stack.pop();
    if (at.type !== 'tag') continue;
    const cls = (at.attribs?.class ?? '').split(/\s+/);
    if (at.name === 'label' && cls.includes('next')) {
      const r = node.elementRect(at);
      if (r && r.width > 0) {
        const x = origin.x + r.x + r.width / 2;
        const y = origin.y + r.y + r.height / 2;
        let hit = node.elementAtPoint(x, y);
        while (hit && hit !== at) hit = hit.parent;
        if (hit) return { at, x, y };
      }
    }
    for (let i = (at.children?.length ?? 0) - 1; i >= 0; i -= 1)
      stack.push(at.children[i]);
  }
  return null;
};

const q = (xs, p) => {
  const v = [...xs].sort((a, b) => a - b);
  return v.length ? v[Math.min(v.length - 1, Math.floor(p * v.length))] : NaN;
};
const r1 = (v) => Math.round(v * 10) / 10;

let session = null;
if (PROFILE) {
  session = new Session();
  session.connect();
  await session.post('Profiler.enable');
  await session.post('Profiler.setSamplingInterval', { interval: 200 });
  await session.post('Profiler.start');
}
if (process.env.IDLE) {
  const ms = Number(process.env.IDLE);
  await wait(1000);
  const from = frames.length;
  const fromFlush = flushes.length;
  for (const k of Object.keys(spent)) delete spent[k];
  const c0 = process.cpuUsage();
  const t = performance.now();
  await wait(ms);
  const wall = performance.now() - t;
  const c = process.cpuUsage(c0);
  const run = frames.slice(from);
  const d = run.map((f) => f.end - f.start);
  const g = run.slice(1).map((f, k) => f.start - run[k].start);
  const line = {
    off: OFF.join(';') || '-',
    backend: cocoa ? 'cocoa' : 'x11',
    fps: r1(run.length / (wall / 1000)),
    flushes: flushes.length - fromFlush,
    frame50: r1(q(d, 0.5)),
    frame95: r1(q(d, 0.95)),
    gap50: r1(q(g, 0.5)),
    gapMax: r1(Math.max(0, ...g)),
    cpu: Math.round(((c.user + c.system) / 1000 / wall) * 100),
  };
  for (const [k, e] of Object.entries(spent))
    line[k] = `${e.calls}×${r1(e.ms / Math.max(1, e.calls))}`;
  console.log('IDLE ' + JSON.stringify(line));
  if (session) {
    const { profile } = await session.post('Profiler.stop');
    mkdirSync(PROFILE, { recursive: true });
    writeFileSync(join(PROFILE, 'idle.cpuprofile'), JSON.stringify(profile));
  }
  process.exit(0);
}
const all = [];
const gaps = [];
const cpu0 = process.cpuUsage();
const t0 = performance.now();
for (let i = 0; i < STEPS; i += 1) {
  const got = nextLabel();
  if (!got) {
    console.error('no next label');
    break;
  }
  const { x, y } = got;
  const from = frames.length;
  const fromFlush = flushes.length;
  const fromLong = longs.length;
  emit('mousedown', x, y);
  emit('mouseup', x, y);
  await wait(GAP);
  if (process.env.STATES) {
    const secs = [];
    const st = [...(node.document.children ?? [])];
    while (st.length) {
      const at = st.pop();
      if (at.type !== 'tag') continue;
      if (at.name === 'section') {
        const cs = node.computedStyle(at);
        secs.push(`${at.attribs.style}: ${cs?.visibility}/${cs?.opacity}`);
      }
      for (const c of at.children ?? []) st.push(c);
    }
    console.log(secs.filter((x) => !x.includes('hidden')).join('  '));
  }
  // frames of the transition proper: the first ~800 ms
  const run = frames.slice(from);
  const startAt = run[0]?.start ?? 0;
  const moving = run.filter((f) => f.start - startAt < 800);
  all.push(...moving.map((f) => f.end - f.start));
  for (let k = 1; k < moving.length; k += 1)
    gaps.push(moving[k].start - moving[k - 1].start);
  const fl = flushes.slice(fromFlush);
  const lg = longs.slice(fromLong);
  console.log(
    `  flushes ${fl.length} painted ${fl.filter((f) => f.painted).length}` +
      ` maxFlush ${r1(Math.max(0, ...fl.map((f) => f.end - f.start)))}` +
      ` long: ${lg.map((l) => `${l.name}@${Math.round(l.at - fl[0]?.start)}=${r1(l.ms)}`).join(' ')}`,
  );
  console.log(
    `step ${i + 1}: ${moving.length} frames in 800ms, ` +
      `p50 ${r1(
        q(
          moving.map((f) => f.end - f.start),
          0.5,
        ),
      )} ms, ` +
      `max ${r1(Math.max(0, ...moving.map((f) => f.end - f.start)))} ms`,
  );
}
const wall = performance.now() - t0;
const cpu = process.cpuUsage(cpu0);
if (session) {
  const { profile } = await session.post('Profiler.stop');
  mkdirSync(PROFILE, { recursive: true });
  writeFileSync(join(PROFILE, 'slides.cpuprofile'), JSON.stringify(profile));
}
const line = {
  backend: cocoa ? 'cocoa' : 'x11',
  scale: s,
  fps: r1(all.length / ((STEPS * 800) / 1000)),
  frame50: r1(q(all, 0.5)),
  frame95: r1(q(all, 0.95)),
  frameMax: r1(Math.max(0, ...all)),
  gap50: r1(q(gaps, 0.5)),
  gap95: r1(q(gaps, 0.95)),
  gapMax: r1(Math.max(0, ...gaps)),
  cpu: Math.round(((cpu.user + cpu.system) / 1000 / wall) * 100),
  builds,
  parts,
};
for (const [k, e] of Object.entries(spent))
  line[k] = `${e.calls}×${r1(e.ms / Math.max(1, e.calls))} (max ${r1(e.max)})`;
console.log('RESULT ' + JSON.stringify(line));
process.exit(0);
