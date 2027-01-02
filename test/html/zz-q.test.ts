import { test } from 'node:test';
import fs from 'node:fs';
import { render, view } from './harness.js';
import { COLUMN_PIECES } from '../../src/html/layout/boxes.js';
test('q', async () => {
  const { node } = await render(fs.readFileSync(process.env.Q!, 'utf8'), 800);
  const el = view(node) as any;
  const seen = new Set<any>(); let n = 0; let c: any = null; const out: string[][] = [];
  const go = (b: any) => {
    if (b.el?.attribs?.class === 'c' && !seen.has(b.el) && seen.add(b.el)) { c = b; out.push([]); n++; }
    if (b.el?.attribs?.class === 't' && !seen.has(b.el) && seen.add(b.el) && b.kind !== 'text' && b.kind !== 'break') {
      const o = el.elementRect(c.el); const ps = el.elementRects(b.el) ?? [];
      out[n - 1].push(ps.map((q: any) => [q.x - o.x, q.y - o.y, q.width, q.height].map(Math.round).join(',')).join(' '));
    }
    for (const k of b.children) go(k);
  };
  go(el._tree.root);
  out.forEach((o, i) => console.log('OUT ' + i + ': ' + o.join(' | ')));
});
