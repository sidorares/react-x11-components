// The page process of `htmlslides.mjs` with `PANE=1`: the deck rendered by
// `<Html>` in a `<Frame>` pane, as the browser example runs a tab, measured
// from inside the pane, where its frames are painted. It clicks "Next" by
// its own window's events, and writes what it measured to `out` as JSON,
// with a `started` file first, so the host can time its own process over
// the same stretch.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import React from 'react';

const { WindowNode } = await import('react-x11/node');
const ROOT =
  process.env.BENCH_ROOT ??
  fileURLToPath(new URL('../../../', import.meta.url));
const { Html, HtmlViewNode } = await import(join(ROOT, 'dist/html/index.js'));
const h = React.createElement;

const frames = [];
let windowNode = null;
{
  const inner = WindowNode.prototype._flushFrame;
  WindowNode.prototype._flushFrame = function (...args) {
    windowNode = this;
    const start = performance.now();
    const painted = inner.apply(this, args);
    if (painted) frames.push({ start, end: performance.now() });
    return painted;
  };
}
const spent = {};
for (const name of ['paint', '_restyleInPlace', '_update', '_rebuildFrame']) {
  const inner = HtmlViewNode.prototype[name];
  HtmlViewNode.prototype[name] = function (...args) {
    const start = performance.now();
    try {
      return inner.apply(this, args);
    } finally {
      const e = (spent[name] ??= { ms: 0, calls: 0, max: 0 });
      const ms = performance.now() - start;
      e.ms += ms;
      e.calls += 1;
      e.max = Math.max(e.max, ms);
    }
  };
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const q = (xs, p) => {
  const v = [...xs].sort((a, b) => a - b);
  return v.length ? v[Math.min(v.length - 1, Math.floor(p * v.length))] : NaN;
};
const r1 = (v) => Math.round(v * 10) / 10;

const findView = (n) => {
  if (!n) return null;
  if (n instanceof HtmlViewNode) return n;
  for (const c of n.children ?? []) {
    const found = findView(c);
    if (found) return found;
  }
  return null;
};

/** The shown slide's "next" label: the one a press at its centre hits. */
const nextLabel = (node) => {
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
        if (hit) return { x, y };
      }
    }
    for (let i = (at.children?.length ?? 0) - 1; i >= 0; i -= 1)
      stack.push(at.children[i]);
  }
  return null;
};

async function measure({ out, steps, gap, idle }) {
  await wait(2500);
  const node = findView(windowNode);
  if (!node) {
    writeFileSync(out, JSON.stringify({ failed: 'no <Html> in the pane' }));
    return;
  }
  const win = windowNode.window ?? windowNode;
  const s = windowNode.scale ?? node.scale ?? 1;
  const emit = (type, x, y) =>
    win.emit(type, {
      x: Math.round(x * s),
      y: Math.round(y * s),
      rootx: 0,
      rooty: 0,
      keycode: 1,
      buttons: type === 'mouseup' ? 256 : 0,
      time: Date.now() & 0x7fffffff,
    });
  for (const k of Object.keys(spent)) delete spent[k];
  writeFileSync(`${out}.started`, '');
  const from = frames.length;
  const c0 = process.cpuUsage();
  const t0 = performance.now();
  const perStep = [];
  if (idle) {
    await wait(idle);
  } else {
    for (let i = 0; i < steps; i += 1) {
      const at = nextLabel(node);
      if (!at) break;
      const f0 = frames.length;
      emit('mousedown', at.x, at.y);
      emit('mouseup', at.x, at.y);
      await wait(gap);
      const run = frames.slice(f0);
      perStep.push({
        painted: run.length,
        max: r1(Math.max(0, ...run.map((f) => f.end - f.start))),
      });
    }
  }
  const wall = performance.now() - t0;
  const c = process.cpuUsage(c0);
  const run = frames.slice(from);
  const d = run.map((f) => f.end - f.start);
  const line = {
    seconds: r1(wall / 1000),
    painted: r1(run.length / (wall / 1000)),
    frame50: r1(q(d, 0.5)),
    frame95: r1(q(d, 0.95)),
    frameMax: r1(Math.max(0, ...d)),
    paneCpu: Math.round(((c.user + c.system) / 1000 / wall) * 100),
    steps: perStep,
  };
  for (const [k, e] of Object.entries(spent))
    line[k] =
      `${e.calls}×${r1(e.ms / Math.max(1, e.calls))} (max ${r1(e.max)})`;
  writeFileSync(out, JSON.stringify(line));
}

export default function Deck({
  file,
  out,
  steps = 4,
  gap = 1200,
  idle = 0,
  js = false,
  start = '',
}) {
  const source = React.useMemo(() => {
    const text = readFileSync(file, 'utf8');
    return start
      ? text
          .replace('id="slide-1" checked>', 'id="slide-1">')
          .replace(`id="slide-${start}">`, `id="slide-${start}" checked>`)
          .replace(
            /(<input type="radio" name="q\d+" id="q\d+-a" class="correct")>/g,
            '$1 checked>',
          )
      : text;
  }, [file, start]);
  React.useEffect(() => {
    void measure({ out, steps, gap, idle });
  }, [out, steps, gap, idle]);
  const resource = (request) => {
    let bytes;
    try {
      const u = new URL(request.url);
      if (u.protocol !== 'file:') return Promise.resolve(null);
      bytes = new Uint8Array(readFileSync(fileURLToPath(u)));
    } catch {
      return Promise.resolve(null);
    }
    if (request.kind === 'stylesheet')
      return Promise.resolve({ kind: 'stylesheet', bytes, url: request.url });
    if (request.kind === 'font' || request.kind === 'image')
      return Promise.resolve({ kind: request.kind, bytes });
    return Promise.resolve(null);
  };
  return h(
    'box',
    { style: { flexGrow: 1, overflow: 'scroll', flexDirection: 'column' } },
    h(Html, {
      source,
      baseUrl: pathToFileURL(file).href,
      partial: false,
      animate: true,
      ...(js && { scripts: true }),
      onResource: resource,
    }),
  );
}
