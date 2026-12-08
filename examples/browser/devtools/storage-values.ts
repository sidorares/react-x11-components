// What IndexedDB keeps, read back for showing: the store keeps a record's
// key as its encoding (`idb-codec.ts`) and its value as the realm's text
// (`serializeClone` in `src/html/scripts/dom.ts`), and the Storage panel
// shows them as the values they were — a number key as the number, an
// object as an object a tree opens — rather than as that text.
import { installIdbKeys } from '../../../src/html/scripts/idb-codec.js';

const codec = installIdbKeys();

/** A key from its encoding: a date as its ISO text and bytes as a word
 *  about them, which JSON can show. */
export function decodeKey(text: string): unknown {
  const shown = (key: unknown): unknown =>
    key instanceof Date
      ? key.toISOString()
      : key instanceof ArrayBuffer
        ? `(${key.byteLength} bytes)`
        : Array.isArray(key)
          ? key.map(shown)
          : key;
  try {
    return shown(codec.decode(text));
  } catch {
    return text;
  }
}

/** A value, from the realm's structured clone: objects, arrays, maps,
 *  sets, dates and the like as plain values JSON can show, what it cannot
 *  show — a blob, a view of bytes — as a word about it. */
export function decodeValue(text: string): unknown {
  const seen = new Map<number, unknown>();
  const walk = (v: unknown): unknown => {
    if (v === null || typeof v !== 'object') return v;
    const node = v as Record<string, unknown>;
    if ('u' in node) return undefined;
    if ('n' in node && Object.keys(node).length === 1) return Number(node.n);
    if ('g' in node) return `${node.g}n`;
    if ('r' in node) return seen.get(node.r as number) ?? '(cycle)';
    const index = node.i as number;
    const entries = (node.e ?? []) as unknown[];
    let out: unknown;
    switch (node.t) {
      case 'O': {
        const o: Record<string, unknown> = {};
        seen.set(index, o);
        for (const [k, x] of entries as [string, unknown][]) o[k] = walk(x);
        out = o;
        break;
      }
      case 'A': {
        const a: unknown[] = [];
        seen.set(index, a);
        for (const [k, x] of entries as [string, unknown][])
          a[Number(k)] = walk(x);
        out = a;
        break;
      }
      case 'M':
        out = Object.fromEntries(
          (entries as [unknown, unknown][]).map(([k, x]) => [
            String(walk(k)),
            walk(x),
          ]),
        );
        break;
      case 'S':
        out = (entries as unknown[]).map(walk);
        break;
      case 'D':
        out = new Date(node.v as number).toISOString();
        break;
      case 'R':
        out = `/${node.s}/${node.f}`;
        break;
      case 'P':
        out = walk(node.v);
        break;
      case 'E':
        out = `${node.n}: ${node.m}`;
        break;
      default:
        out = `(${node.t === 'L' ? 'a Blob' : node.t === 'B' || node.t === 'V' ? 'bytes' : 'an object'})`;
    }
    if (index !== undefined && !seen.has(index)) seen.set(index, out);
    return out;
  };
  try {
    return walk(JSON.parse(text));
  } catch {
    return text;
  }
}
