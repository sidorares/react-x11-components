// What `:is()` and `:where()` forgive (Selectors 4, 4.2), for the
// cascade's selectors and a page's queries alike: no React, no tree.

/** Where what opens at `at` closes in a selector, past strings, escapes and
 *  what opens inside it: the index after its closing character, or the
 *  text's end. A `[`'s holds no bracket of another kind, as CSS's block
 *  holds a stray token. */
function selectorBlockEnd(text: string, at: number): number {
  const close = text[at] === '[' ? ']' : ')';
  for (let i = at + 1; i < text.length; i += 1) {
    const c = text[i];
    if (c === '\\') i += 1;
    else if (c === '"' || c === "'") {
      i += 1;
      while (i < text.length && text[i] !== c) i += text[i] === '\\' ? 2 : 1;
    } else if (c === close) return i + 1;
    else if (c === '[' || (c === '(' && close === ')')) {
      i = selectorBlockEnd(text, i) - 1;
    }
  }
  return text.length;
}

/** A selector list's entries, at its commas outside what is open. */
function selectorEntries(text: string): string[] {
  const out: string[] = [];
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (c === '\\') i += 1;
    else if (c === '"' || c === "'" || c === '[' || c === '(') {
      if (c === '[' || c === '(') i = selectorBlockEnd(text, i) - 1;
      else {
        i += 1;
        while (i < text.length && text[i] !== c) i += text[i] === '\\' ? 2 : 1;
      }
    } else if (c === ',') {
      out.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  out.push(text.slice(start).trim());
  return out;
}

/**
 * A selector with what `:is()` and `:where()` forgive taken out of them
 * (Selectors 4, 4.2): each entry of theirs that is no selector — one that
 * does not compile (`valid`), or a `:has()` inside a `:has()` — is dropped,
 * and one left with none matches nothing. A `:has()` inside a `:has()`
 * outside them makes the selector none, null (Selectors 4, 14.1).
 */
export function forgivenSelector(
  text: string,
  valid: (entry: string) => boolean,
  insideHas = false,
): string | null {
  let out = '';
  for (let i = 0; i < text.length;) {
    const c = text[i];
    if (c === '\\') {
      out += text.slice(i, i + 2);
      i += 2;
      continue;
    }
    if (c === '"' || c === "'" || c === '[') {
      let end = i + 1;
      if (c === '[') end = selectorBlockEnd(text, i);
      else {
        while (end < text.length && text[end] !== c) {
          end += text[end] === '\\' ? 2 : 1;
        }
        end += 1;
      }
      out += text.slice(i, end);
      i = end;
      continue;
    }
    const fn = c === ':' ? /^:(is|where|has)\(/i.exec(text.slice(i)) : null;
    if (!fn) {
      out += c;
      i += 1;
      continue;
    }
    const name = fn[1].toLowerCase();
    const open = i + fn[0].length - 1;
    const close = selectorBlockEnd(text, open);
    const inner = text.slice(
      open + 1,
      text[close - 1] === ')' ? close - 1 : close,
    );
    if (name === 'has') {
      if (insideHas) return null;
      const arg = forgivenSelector(inner, valid, true);
      if (arg === null) return null;
      out += `:has(${arg})`;
    } else {
      const kept: string[] = [];
      for (const entry of selectorEntries(inner)) {
        const forgiven = forgivenSelector(entry, valid, insideHas);
        if (forgiven !== null && forgiven && valid(forgiven))
          kept.push(forgiven);
      }
      out += kept.length ? `:${name}(${kept.join(', ')})` : ':not(*)';
    }
    i = close;
  }
  return out;
}

/** Whether a selector says `:has(` more than once, which a `:has()` inside
 *  a `:has()` does (`forgivenSelector`). */
export const TWO_HAS = /:has\([\s\S]*:has\(/i;
