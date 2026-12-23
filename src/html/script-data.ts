/**
 * What htmlparser2's tokenizer reads otherwise than HTML's in a `<script>`'s
 * text and in an end tag, put right on a tokenizer as it is made.
 *
 * - A script's text is read as HTML 13.2.5.15 to 13.2.5.32 have it: `<!--`
 *   escapes it, a `<script` in that escapes it again, and `</script` ends
 *   the element only where the text is not escaped twice; `-->` ends both.
 *   htmlparser2 takes the first `</script` for the end, so
 *   `<script><!--<script></script>--></script>` ended at the first one.
 * - An end tag's attributes are read as attributes, so a quoted `>` in one
 *   ends nothing (13.2.5.33 on): htmlparser2 skips to the first `>`.
 *
 * Its states are none of its exports, so what is read is told from the
 * methods it calls: `stateInSpecialTag` for a raw text element's text and
 * `stateAfterClosingTagName` for the rest of an end tag. Each still ends as
 * htmlparser2's own does, by calling the method it replaced at the place it
 * would have.
 */

interface ScriptTokenizer {
  buffer: string;
  offset: number;
  index: number;
  sectionStart: number;
  isSpecial: boolean;
  currentSequence: Uint8Array;
  sequenceIndex: number;
  cbs: { ontext(start: number, end: number): void };
  enterTagBody(): void;
  fastForwardTo(c: number): boolean;
  stateInSpecialTag(c: number): void;
  stateInClosingTagName(c: number): void;
  stateAfterClosingTagName(c: number): void;
  handleTrailingData(): void;
}

const SCRIPT_END = '</script';
const DATA = 0;
const ESCAPED = 1;
const DOUBLE = 2;

/** What ends a tag name: white space, `/` or `>` (13.2.5.17 and on). */
function endsName(c: number): boolean {
  return (
    c === 0x20 ||
    c === 0x09 ||
    c === 0x0a ||
    c === 0x0c ||
    c === 0x2f ||
    c === 0x3e
  );
}

/** Whether a sequence is htmlparser2's `</script`. */
function isScriptEnd(seq: Uint8Array): boolean {
  if (seq.length !== SCRIPT_END.length) return false;
  for (let i = 0; i < seq.length; i++) {
    if (seq[i] !== SCRIPT_END.charCodeAt(i)) return false;
  }
  return true;
}

export function followScriptData(tokenizer: unknown): void {
  const t = tokenizer as ScriptTokenizer;
  const special = t.stateInSpecialTag;
  const afterClosing = t.stateAfterClosingTagName;
  const enter = t.enterTagBody;
  // where in a script's text the tokenizer is
  let mode = DATA;
  let dashes = 0;
  // what follows the last `<`, while it may still be a sequence that
  // matters, else null
  let tail: string | null = null;
  // in an end tag's attributes: the quote a value is in, and whether an
  // `=` came last, which a quote opens a value after
  let quote = 0;
  let afterEquals = false;

  t.enterTagBody = function (this: ScriptTokenizer) {
    enter.call(this);
    mode = DATA;
    dashes = 0;
    tail = null;
  };

  t.stateInSpecialTag = function (this: ScriptTokenizer, c: number) {
    if (!isScriptEnd(this.currentSequence)) {
      special.call(this, c);
      return;
    }
    if (tail !== null) {
      const ch = String.fromCharCode(c | (c >= 0x41 && c <= 0x5a ? 0x20 : 0));
      const next = tail + ch;
      if (mode === DATA && next === '!--') {
        mode = ESCAPED;
        dashes = 2;
        tail = null;
        this.sequenceIndex = 0;
        return;
      }
      if (next.length === 8 && next.startsWith('/script')) {
        if (endsName(c)) {
          tail = null;
          this.sequenceIndex = 0;
          if (mode !== DOUBLE) {
            // the end tag, as htmlparser2's own ends it
            const endOfText = this.index - SCRIPT_END.length;
            if (this.sectionStart < endOfText) {
              const at = this.index;
              this.index = endOfText;
              this.cbs.ontext(this.sectionStart, endOfText);
              this.index = at;
            }
            this.isSpecial = false;
            this.sectionStart = endOfText + 2;
            this.stateInClosingTagName(c);
            return;
          }
          mode = ESCAPED;
          dashes = 0;
          return;
        }
      } else if (
        mode === ESCAPED &&
        next.length === 7 &&
        next.startsWith('script')
      ) {
        if (endsName(c)) {
          mode = DOUBLE;
          dashes = 0;
          tail = null;
          this.sequenceIndex = 0;
          return;
        }
      } else if (
        '/script'.startsWith(next) ||
        (mode === DATA && '!--'.startsWith(next)) ||
        (mode === ESCAPED && 'script'.startsWith(next))
      ) {
        tail = next;
        return;
      }
      // no sequence: the character is read as itself
      tail = null;
      this.sequenceIndex = 0;
    }
    if (mode === DATA && c !== 0x3c) {
      // nothing in a script's plain text matters but a `<`
      if (!this.fastForwardTo(0x3c)) return;
      c = 0x3c;
    }
    if (c === 0x3c) {
      tail = '';
      dashes = 0;
      // not 0, so a chunk's end emits none of what may be an end tag
      this.sequenceIndex = 1;
    } else if (c === 0x2d) {
      if (mode !== DATA) dashes += 1;
    } else if (c === 0x3e) {
      if (mode !== DATA && dashes >= 2) mode = DATA;
      dashes = 0;
    } else {
      dashes = 0;
    }
  };

  // an end tag the input ends in is dropped (13.2.5.33 on, EOF), where
  // htmlparser2 has what is left of it be text
  const trailing = t.handleTrailingData;
  let inEndTag = false;
  t.handleTrailingData = function (this: ScriptTokenizer) {
    if (!inEndTag) trailing.call(this);
  };

  t.stateAfterClosingTagName = function (this: ScriptTokenizer, c: number) {
    inEndTag = c !== 0x3e || quote !== 0;
    if (quote) {
      if (c === quote) quote = 0;
      return;
    }
    if (c === 0x3e) {
      afterEquals = false;
      afterClosing.call(this, c);
    } else if (c === 0x3d) {
      afterEquals = true;
    } else if (afterEquals && (c === 0x22 || c === 0x27)) {
      quote = c;
      afterEquals = false;
    } else if (!(
      c === 0x20 ||
      c === 0x09 ||
      c === 0x0a ||
      c === 0x0c ||
      c === 0x0d
    )) {
      afterEquals = false;
    }
  };
}
