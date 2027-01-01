// Where a Japanese text's phrases start, for `word-break: auto-phrase` (CSS
// Text 4, 6.1). A phrase, a bunsetsu, is a word that means something with the
// particles and endings that follow it, so its words are those
// `Intl.Segmenter`'s dictionary finds, and what is left is which of them
// start one: one with an ideograph or a katakana in it after hiragana, and no
// word of hiragana alone, but a long one after a particle. No model of the
// language, as Chrome has: where the two differ it is a line that ends a word
// early or late, and never one that ends inside a word. Pure: asserted with
// no display.

/** Text an `auto-phrase` may set by phrases: an ideograph or a kana. */
export const JAPANESE = /[\u3041-\u30ff\u3400-\u9fff\uf900-\ufaff]/;

/** Hiragana, and the mark that draws out a vowel. */
const HIRAGANA = /^[\u3041-\u309f\u30fc]+$/;
const ENDS_HIRAGANA = /[\u3041-\u309f]$/;
/** A particle a phrase ends on. */
const PARTICLE = /^[はがをにでとものへや]$/;
/** What goes with the word before it however long it is. */
const ENDING =
  /^(?:です|でし|でした|でしょ|ます|まし|ませ|だっ|だろ|である|なかっ|なけれ|ください|くださ|から|まで|より|だけ|ほど|など|くらい|ぐらい|ばかり|ながら|けれど|けど|ため|こと|もの|とき|ところ|つい|ついて|よっ|よって|よる|とって|おい|おいて|おける|という|たり|たち|さん|ちゃん|くん)/;
/** A prefix, which goes with the word after it. */
const PREFIX = /^[おご御]$/;
/** What a phrase ends at whatever follows it. */
const STOPS = /[\s\u3001\u3002\uff0c\uff0e\uff01\uff1f\u200b]$/;

let words: Intl.Segmenter | null = null;

/** The places in a text a phrase starts, the first aside. */
export function phraseStarts(text: string): Set<number> {
  words ??= new Intl.Segmenter('ja', { granularity: 'word' });
  const out = new Set<number>();
  let last = '';
  for (const { segment, index } of words.segment(text)) {
    if (last && startsPhrase(last, segment)) out.add(index);
    last = segment;
  }
  return out;
}

function startsPhrase(before: string, word: string): boolean {
  if (STOPS.test(before)) return true;
  if (!/[\p{L}\p{N}]/u.test(word)) return /^[\p{Ps}\p{Pi}]/u.test(word);
  if (HIRAGANA.test(word)) {
    return word.length > 2 && PARTICLE.test(before) && !ENDING.test(word);
  }
  return ENDS_HIRAGANA.test(before) && !PREFIX.test(before);
}
