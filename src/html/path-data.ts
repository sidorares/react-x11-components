/**
 * SVG 2's path data error handling (9.5.4): a path is rendered up to, and
 * not including, the first error in its data. ntk's parser goes on past a
 * `z` followed by what is no command, pushing a close for good and running
 * the process out of heap (sidorares/ntk#591), so nothing of a `d` past its
 * first error is ever handed to it: `pathDataPrefix` cuts it there.
 */

/** How many numbers each command takes, by its lower-case letter. */
const ARGS: Record<string, number> = {
  m: 2,
  l: 2,
  h: 1,
  v: 1,
  c: 6,
  s: 4,
  q: 4,
  t: 2,
  a: 7,
  z: 0,
};

/** A number, which a point with no digit after it is none (SVG 2, 9.3.9):
 *  `23.` is an error, and the command it is in is not drawn. */
const NUMBER = /[-+]?(?:\d*\.\d+|\d+(?![\d.]))(?:[eE][-+]?\d+)?/y;

const isSpace = (c: string): boolean =>
  c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f';

/**
 * The longest leading part of `d` that has no error in it, ending at the end
 * of a whole command: `d` itself where it has none, and `''` where its first
 * command is no move. What a path's data comes to before anything draws it.
 */
export function pathDataPrefix(d: string): string {
  const n = d.length;
  let i = 0;
  /** Where the last whole command ended. */
  let good = 0;
  const space = (): void => {
    while (i < n && isSpace(d[i])) i += 1;
  };
  /** White space with at most one comma in it, between two numbers. */
  const separator = (): void => {
    space();
    if (d[i] === ',') {
      i += 1;
      space();
    }
  };
  const number = (): boolean => {
    NUMBER.lastIndex = i;
    const m = NUMBER.exec(d);
    if (!m) return false;
    i += m[0].length;
    return true;
  };
  const flag = (): boolean => {
    if (d[i] !== '0' && d[i] !== '1') return false;
    i += 1;
    return true;
  };
  /** One group of a command's numbers, the first at `i`. */
  const group = (cmd: string): boolean => {
    const count = ARGS[cmd];
    for (let k = 0; k < count; k += 1) {
      if (k > 0) separator();
      const ok = cmd === 'a' && (k === 3 || k === 4) ? flag() : number();
      if (!ok) return false;
    }
    return true;
  };
  let cmd = '';
  space();
  if (i >= n) return d;
  for (;;) {
    space();
    if (i >= n) return d;
    const c = d[i];
    const lower = c.toLowerCase();
    if (Object.hasOwn(ARGS, lower) && /[a-zA-Z]/.test(c)) {
      // a command letter: the first has to be a move
      if (!cmd && lower !== 'm') return '';
      cmd = lower;
      i += 1;
      if (cmd === 'z') {
        good = i;
        continue;
      }
      space();
      if (!group(cmd)) return d.slice(0, good);
      good = i;
      // the pairs after a move are lines
      if (cmd === 'm') cmd = 'l';
      continue;
    }
    // numbers that repeat the command before them, after a comma or none
    if (!cmd || cmd === 'z') return d.slice(0, good);
    if (d[i] === ',') {
      i += 1;
      space();
    }
    if (!group(cmd)) return d.slice(0, good);
    good = i;
  }
}
