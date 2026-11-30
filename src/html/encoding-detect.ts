// HTML's "encoding sniffing algorithm", step 8: what a user agent may make of
// a document that names no encoding by looking at its bytes. Browsers do it —
// Firefox with chardetng, Chrome with CED — and a page in GBK or KOI8-U served
// with a bare `text/html` is read as windows-1252 by anything that does not.
//
// This is chardetng's shape over this package's own decoders: each candidate
// encoding decodes the bytes, and the text it comes to is scored for how much
// it reads like a language that encoding is written in. A letter the language
// has scores by how often it is written; a letter it has not, a symbol inside
// a word, a C1 control, a run of accented letters with nothing plain between
// them and a capital in the middle of a word cost. The best score wins, and
// windows-1252, the fallback, wins every tie and anything that scores
// nothing. UTF-8 is detected only where browsers detect it: a page that is
// valid UTF-8 and whose first byte past ASCII is past its first kilobyte, which
// a browser has rendered none of before it sees one. A page in UTF-8 that is
// not ASCII from the start is in a legacy encoding, as every browser has it.
//
// It is reached only through `encoding-codecs.ts`, so it loads with the
// decoders it needs, and only for a document whose bytes are not all ASCII
// and that named nothing: a UTF-8 page that says so never comes here.
import { decoderFor } from './encoding-codecs.js';

/** How far into a document the scoring reads: enough of any page's text to
 *  say which script it is in, and no more of a long one. */
const READ = 64 * 1024;

/** How far into a document a browser looks before it renders: a page that is
 *  ASCII so far and then valid UTF-8 is UTF-8. */
const LATE = 1024;

declare const TextDecoder: new (
  label?: string,
  options?: { fatal?: boolean },
) => { decode(bytes?: Uint8Array, options?: { stream?: boolean }): string };

/** Bytes that are valid UTF-8 as far as they go. */
function validUtf8(bytes: Uint8Array, cut: boolean): boolean {
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: cut });
    return true;
  } catch {
    return false;
  }
}

/** A language's letters past ASCII, lower case, by how often each is written:
 *  three is common, one is rare. */
interface Language {
  letters: Map<string, number>;
  /** Not the Latin script, so its letters do not stand beside ASCII ones. */
  own: boolean;
  /** Its letters have case. */
  cased: boolean;
  /** Hebrew written in visual order, its final letters at a word's start. */
  visual?: boolean;
  /** Letters it writes only at a word's start, which cost anywhere else. */
  initial?: string;
}

function language(tiers: [string, string, string], own = false, cased = true) {
  const letters = new Map<string, number>();
  tiers.forEach((tier, i) => {
    for (const c of tier.replace(/ /g, '')) letters.set(c, 3 - i);
  });
  return { letters, own, cased };
}

const L = {
  fr: language(['éèà', 'êçùâôî', 'ûëïüœÿæ']),
  de: language(['äöüß', '', 'é']),
  es: language(['áéíóúñ', '', 'ü']),
  it: language(['àèéòù', 'ì', 'íóúî']),
  pt: language(['ãáéíóçõ', 'âêôàú', 'ü']),
  ca: language(['àèéíòóúç', 'ïü', '']),
  nl: language(['', 'éëï', 'öèü']),
  sv: language(['åäö', '', 'é']),
  da: language(['æøå', '', 'é']),
  fi: language(['äö', '', 'åšž']),
  // Icelandic's þ starts a word, where Turkish's ş, the same byte, is in
  // the middle of one
  is: { ...language(['áéíóúýþæöð', '', '']), initial: 'þ' },
  ga: language(['áéíóú', '', '']),
  et: language(['õäöü', '', 'šž']),
  pl: language(['ąćęłńóśźż', '', '']),
  cs: language(['áčéěíóřšúůýž', 'ďňť', '']),
  sk: language(['áčéíóšýž', 'äďľňôťú', 'ĺŕ']),
  hu: language(['áéíóöőúüű', '', '']),
  sl: language(['čšž', '', 'ćđ']),
  hr: language(['čćđšž', '', '']),
  ro: language(['ăâîşţ', '', '']),
  lt: language(['ąčęėįšųūž', '', '']),
  lv: language(['āčēģīķļņšūž', '', '']),
  tr: language(['çğıöşü', '', 'âîû']),
  vi: language(['ăâđêôơư', 'àáãèéìíòóõùúý', 'ỳỹ']),
  ru: language(['оеаинтсрвлк', 'мдпуяыьгзбчй', 'хжшюцщэфъё'], true),
  uk: language(['оанівтерсклдмпу', 'язьбгчхжйшюцщ', 'єїфґ'], true),
  bg: language(['оаеинтрсвлкдпм', 'ъзгяубчйщжх', 'шцюфь'], true),
  sr: language(['оаеинрстјувкдлпм', 'згбчшћцњжхљђџ', 'ф'], true),
  el: language(['αειονςτσηκρυπ', 'μλάέίόήώύδγ', 'θχφβωξψζϊϋΐΰ'], true),
  he: language(['אהוילמרתב', 'נשעדקכחפגסטזצךםןףץ', 'װױײ'], true, false),
  ar: language(['اليمونهربتة', 'عدسفكقحجأإى', 'شطصذخثضزغظءآؤئـ'], true, false),
  fa: language(
    ['اینرمدوهتب', 'سلکشزگپچجفخقعحیيك', 'صطضظذثغژآءئؤأ'],
    true,
    false,
  ),
  th: language(
    ['กนรอยมงลวทสดคหบเาะ', 'ตปจพชขผถฟศษซญฐฒณภฮฬฝฌฉฎฏแโใไ', 'ฃฅฆฤฦ'],
    true,
    false,
  ),
} satisfies Record<string, Language>;

const VISUAL_HE: Language = { ...L.he, visual: true };

/** The candidates in the order a tie is settled, windows-1252 first. */
const SINGLE: [string, Language[]][] = [
  [
    'windows-1252',
    [L.fr, L.de, L.es, L.it, L.pt, L.ca, L.nl, L.sv, L.da, L.fi, L.is, L.ga],
  ],
  ['windows-1250', [L.pl, L.cs, L.sk, L.hu, L.sl, L.hr, L.ro]],
  ['ISO-8859-2', [L.pl, L.cs, L.sk, L.hu, L.sl, L.hr, L.ro]],
  ['windows-1257', [L.lt, L.lv, L.et]],
  ['windows-1254', [L.tr]],
  ['windows-1258', [L.vi]],
  ['windows-1251', [L.ru, L.uk, L.bg, L.sr]],
  ['KOI8-U', [L.ru, L.uk]],
  ['ISO-8859-5', [L.ru, L.uk, L.bg, L.sr]],
  ['IBM866', [L.ru, L.uk]],
  ['ISO-8859-7', [L.el]],
  ['windows-1253', [L.el]],
  ['windows-1255', [L.he]],
  ['ISO-8859-8', [VISUAL_HE]],
  ['windows-1256', [L.ar, L.fa]],
  ['ISO-8859-6', [L.ar]],
  ['windows-874', [L.th]],
];

const FINALS = 'ךםןףץ';

/** Punctuation a language writes past ASCII, which says nothing either way. */
const NEUTRAL = new Set('\u00a0’‘“”„‚–—…«»‹›•·°€£¥©®™¿¡§ªº،؛؟״׳־'.split(''));
const ORDINAL = new Set('ªº');
/** What may stand between two letters of a word. */
const IN_WORD = new Set('’·־״׳\u00ad'.split(''));

const isAsciiLetter = (c: string): boolean => /^[A-Za-z]$/.test(c);
// the ordinal indicators are letters to Unicode and punctuation to a writer
const isLetter = (c: string): boolean => /^\p{L}$/u.test(c) && !ORDINAL.has(c);
const isMark = (c: string): boolean => /^\p{M}$/u.test(c);

function lower(c: string): string {
  if (c === 'İ') return 'i';
  return c.toLowerCase();
}

/**
 * How much `text` reads like `lang`: a letter it writes scores by how often,
 * and everything that marks a wrong decoding costs. A text with nothing past
 * ASCII scores 0 in every language.
 */
function scoreText(text: string, lang: Language): number {
  let score = 0;
  // the letters of the word under way past ASCII, and whether it has an
  // ASCII letter in it at all
  let run = 0;
  let plain = false;
  // what the word under way has scored, which a word of one letter past
  // ASCII and nothing else gives back
  let word = 0;
  const seen = new Set<string>();
  let wordStart = true;
  let prevLetter = false;
  let prevLower = false;
  const endWord = (): void => {
    // a word of two letters or more all past ASCII is no Latin word
    if (!lang.own && run >= 2 && !plain) score -= 4 * run;
    if (run === 1 && !plain && word > 0) score -= word;
    run = 0;
    word = 0;
    plain = false;
    wordStart = true;
  };
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    const code = c.charCodeAt(0);
    if (code < 0x80) {
      if (isAsciiLetter(c)) {
        if (lang.own && run > 0) score -= 5;
        plain = true;
        prevLower = c >= 'a';
        prevLetter = true;
        wordStart = false;
      } else {
        if (/[0-9]/.test(c)) {
          prevLetter = false;
          continue;
        }
        endWord();
        prevLetter = false;
      }
      continue;
    }
    if (code >= 0x80 && code < 0xa0) {
      score -= 10;
      endWord();
      prevLetter = false;
      continue;
    }
    if (isLetter(c)) {
      const low = lower(c);
      const weight = lang.letters.get(low);
      if (weight === undefined || (lang.initial?.includes(low) && !wordStart)) {
        score -= 3;
      } else {
        score += weight;
        word += weight;
        seen.add(low);
      }
      if (lang.own && prevLetter && plain) score -= 5;
      if (lang.own && isAsciiLetter(text[i + 1] ?? '')) score -= 5;
      if (lang.cased && low !== c) {
        if (prevLetter && prevLower) score -= 3;
        else if (!wordStart) score -= 1;
      }
      if (lang.visual !== undefined && FINALS.includes(c)) {
        const atEnd = !isLetter(text[i + 1] ?? '');
        const ok = lang.visual ? wordStart : atEnd;
        score += ok ? 2 : -2;
      }
      run += 1;
      prevLower = low === c;
      prevLetter = true;
      wordStart = false;
      continue;
    }
    if (isMark(c)) {
      score += prevLetter ? 1 : -5;
      continue;
    }
    // punctuation or a symbol
    const between = prevLetter && isLetter(text[i + 1] ?? '');
    if (between && !IN_WORD.has(c)) {
      score -= 5;
    } else if (!NEUTRAL.has(c)) score -= 2;
    if (!IN_WORD.has(c)) endWord();
    prevLetter = false;
  }
  endWord();
  // a few letters of one kind are no evidence of a language: a run of
  // no-break spaces is a word of IBM866's а, and © is ISO-8859-2's Š
  return seen.size < 2 ? Math.min(score, 0) : score;
}

// The most written characters of each CJK script, which a wrong decoding
// lands on only by chance.
const HANS = new Set(
  (
    '的一是不了人我在有他这为之大来以个中上们到说国和地也子时道出而要于就下得可你' +
    '年生自会那后能对着事其里所去行过家十用发天如然作方成者多日都三小军二无同么经法' +
    '当起与好看学进种将还分此心前面又定见只主没公从已相现动开工长回实点问力理高情样' +
    '加机最新文本意物明体电通全外两部间制气关产业知手正加些手合很日政内由使接月由提' +
    '因员表结反向制水重但第被名区平通期全品部门次位等常建立系统数据信息今天北京海' +
    '中文汉语网页内容用户服务管理设计技术研究发展社会经济条件全部女儿子父母亲朋友' +
    '世界城市时间问题方法工作生活学习教育历史文化科学计算语言程序文件系统网络支持需' +
    '更少报告领导人民共产党政府美元美国日本中国台湾香港上海广州深圳省县村农民'
  ).split(''),
);
const HANT = new Set(
  (
    '的一是不了人我在有他這為之大來以個中上們到說國和地也子時道出而要於就下得可你' +
    '年生自會那後能對著事其裡所去行過家十用發天如然作方成者多日都三小軍二無同麼經法' +
    '當起與好看學進種將還分此心前面又定見只主沒公從已相現動開工長回實點問力理高情樣' +
    '加機最新文本意物明體電通全外兩部間制氣關產業知手正些合很政內由使接月提因員表結' +
    '反向水重但第被名區平期品門次位等常建立系統數據資訊今天北京海中文繁體條件全部' +
    '漢語網頁內容用戶服務管理設計技術研究發展社會經濟世界城市時間問題方法工作生活學習' +
    '教育歷史文化科學計算語言程式檔案網路支援需更少報告領導人民政府美元美國日本中國' +
    '台灣香港上海省縣村農民女兒父母親朋友'
  ).split(''),
);
const KANJI = new Set(
  (
    '日一国会人年大十二本中長出三同時政事自行社見月分議後前民生連五発間対上部東者党' +
    '地合市業内相方四定今回新場金員九入選立開手米力学問高代明実円関決子動京全目表戦' +
    '経通外最言氏現理調体化田当八六約主題下首意法不来作性的要用制治度務強気小七成期' +
    '公持野協取都和統以機平総加山思家話世受区領多県続進正安設保改数記院女初北午指権' +
    '心界支第産結百派点教報済書府活原先共得解名交資予川向際査勝面委告軍文反元重近千' +
    '考判認画海参売利組知案道信策集在件団別物側任引使求所次水半品昨論計死官増係感特' +
    '情投示変打男基私各始島直両朝革価式確村提運終挙果西勢減台広容必応演電歳住争談能' +
    '無再位置企真流格有疑口過局少放税検藤町常校料沢裁状工建語球営空職証土与急止送援' +
    '供可役構木割聞身費付施切由説転食比難防補車優夫研収断井何南石足違消境神番規術護' +
    '展態導鮮備宅害配副算視条幹独警宮究育席輸訪楽起万着乗店述残想線率病農州武声質念' +
    '待試族象銀域助労例衛然早張映限親額監環験追審商葉義伝働形景落欧担好退準賞訴辺造' +
    '英被株頭技低毎医復仕去姿味負閣韓渡失移差衆個門写評課末守若脳極種美岡影命含福蔵' +
    '量望松非撃佐核観察整段横融型白深字答夜製票況音申様財港識注呼渉達良響阪帰針専推' +
    '風'
  ).split(''),
);
const HANGUL = new Set(
  (
    '이의가에는을를은하고지기다서도로한으사리자대일수인시아어정나그해우주보부거전' +
    '것들내적제상니게라구중장소화세성여사오마요있없던여러면만와과할했되된서는까지' +
    '모문입니다것은합니다위해무엇결정사용하는일부한국서울정부대통령경제사회문화' +
    '어우리는더많은필요합니다국회민경문제말씀생각사람때년동안그런저희분들께서같' +
    '습니다였다까요죠네예아니오감사합니다안녕하세요학교회사집물건시간오늘내일' +
    '어제지금여기거기저기무슨어떤어떻게왜누구언제얼마좋아싫어먹다가다오다보다'
  ).split(''),
);

const CJK_PUNCT = new Set(
  '。，、；：？！「」『』（）《》“”・〜ー…　'.split(''),
);

const isHan = (c: number): boolean =>
  (c >= 0x4e00 && c <= 0x9fff) || (c >= 0x3400 && c <= 0x4dbf);
const isKana = (c: number): boolean => c >= 0x3041 && c <= 0x30ff;
const isHalfKana = (c: number): boolean => c >= 0xff61 && c <= 0xff9f;
const isHangul = (c: number): boolean => c >= 0xac00 && c <= 0xd7a3;

type Script = 'hans' | 'hant' | 'ja' | 'ko';

/** How much `text` reads like a CJK language, by its characters, with what
 *  its byte pairs say added (`scorePairs`), as single-byte letters' bytes. */
function scoreCjk(text: string, script: Script, pairs: number): number {
  let score = 0;
  const seen = new Set<string>();
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    const code = c.charCodeAt(0);
    if (code < 0x80) continue;
    seen.add(c);
    if (isHan(code)) {
      if (script === 'hans') score += HANS.has(c) ? 3 : 0;
      else if (script === 'hant') score += HANT.has(c) ? 3 : 0;
      else if (script === 'ja') score += KANJI.has(c) ? 2 : 0;
      else score -= 1;
    } else if (isKana(code)) {
      score += script === 'ja' ? 3 : -2;
    } else if (isHalfKana(code)) {
      score += script === 'ja' ? 1 : -2;
      if (
        isAsciiLetter(text[i - 1] ?? '') ||
        isAsciiLetter(text[i + 1] ?? '')
      ) {
        score -= 3;
      }
    } else if (isHangul(code)) {
      score += script === 'ko' ? (HANGUL.has(c) ? 2 : 0) : -3;
    } else if (CJK_PUNCT.has(c)) {
      score += 1;
    } else if (code >= 0xd800 && code <= 0xdfff) {
      score -= 2;
    } else score -= 1;
  }
  // a character is two bytes where a single-byte letter is one
  score = 2 * (score + pairs);
  return seen.size < 2 ? Math.min(score, 0) : score;
}

/** What each CJK encoding's byte pairs say of themselves: a pair in the part
 *  of the table a language writes in scores, one in an extension costs. */
function scorePairs(bytes: Uint8Array, name: string): number {
  let score = 0;
  for (let i = 0; i < bytes.length; i += 1) {
    const lead = bytes[i];
    if (lead < 0x80) continue;
    const trail = bytes[i + 1] ?? 0;
    switch (name) {
      case 'GBK':
        if (lead >= 0xa1 && lead <= 0xa9 && trail >= 0xa1) score += 0;
        else if (lead >= 0xb0 && lead <= 0xd7 && trail >= 0xa1) score += 1;
        else if (lead >= 0xd8 && lead <= 0xf7 && trail >= 0xa1) score += 0;
        else score -= 2;
        i += 1;
        break;
      case 'Big5':
        if (lead >= 0xa1 && lead <= 0xa3) score += 0;
        else if (lead >= 0xa4 && lead <= 0xc6) score += 1;
        else if (lead >= 0xc9 && lead <= 0xf9) score += 0;
        else score -= 2;
        i += 1;
        break;
      case 'EUC-KR':
        if (lead >= 0xb0 && lead <= 0xc8 && trail >= 0xa1) score += 2;
        else if (lead === 0xa4) score -= 1;
        else if (lead >= 0xa1 && lead <= 0xaf && trail >= 0xa1) score += 0;
        else if (lead >= 0xca && lead <= 0xfd && trail >= 0xa1) score -= 1;
        else score -= 3;
        i += 1;
        break;
      case 'Shift_JIS':
        if (lead >= 0xa1 && lead <= 0xdf) break;
        if (lead >= 0xed) score -= 3;
        else if (lead >= 0x85 && lead <= 0x87) score -= 1;
        i += 1;
        break;
      case 'EUC-JP':
        if (lead === 0x8f) {
          score -= 2;
          i += 2;
        } else {
          if (lead < 0xa1 && lead !== 0x8e) score -= 3;
          i += 1;
        }
        break;
    }
  }
  return score;
}

const MULTI: [string, Script[]][] = [
  ['GBK', ['hans']],
  ['Big5', ['hant']],
  ['Shift_JIS', ['ja']],
  ['EUC-JP', ['ja']],
  ['EUC-KR', ['ko']],
];

/** Decoded with nothing that is no character in `name`, or null. */
function decodeAll(
  bytes: Uint8Array,
  name: string,
  cut: boolean,
): string | null {
  const decoder = decoderFor(name);
  return decoder ? decoder.decode(bytes, cut, true) : null;
}

/**
 * The encoding a document that names none reads best in, or null where its
 * bytes say nothing: all ASCII, or nothing reading better than windows-1252.
 * UTF-8 only where it starts past the first kilobyte.
 */
export function detectEncoding(all: Uint8Array): string | null {
  const cut = all.length > READ;
  const bytes = cut ? all.subarray(0, READ) : all;
  let first = -1;
  for (let i = 0; i < bytes.length; i += 1) {
    if (bytes[i] >= 0x80) {
      first = i;
      break;
    }
  }
  if (first < 0) return null;
  // valid UTF-8 is UTF-8 where a browser had seen a kilobyte of ASCII before
  // it, which it renders none of first: WPT's text-box-trim tests write a █
  // past their first kilobyte, which every browser draws. From the start it is
  // windows-1252, and no legacy encoding, which text in one is almost never
  // valid UTF-8 for and whose letters UTF-8's lead bytes would make up
  if (validUtf8(bytes, cut)) return first >= LATE ? 'UTF-8' : null;
  let best: string | null = null;
  let bestScore = -Infinity;
  const consider = (name: string, score: number): void => {
    if (score > bestScore) {
      best = name;
      bestScore = score;
    }
  };
  for (const [name, langs] of SINGLE) {
    const text = decodeAll(bytes, name, false);
    if (text === null) continue;
    let score = -Infinity;
    for (const lang of langs) score = Math.max(score, scoreText(text, lang));
    consider(name, score);
  }
  for (const [name, scripts] of MULTI) {
    const text = decodeAll(bytes, name, cut);
    if (text === null) continue;
    const pairs = scorePairs(bytes, name);
    let score = -Infinity;
    for (const script of scripts) {
      score = Math.max(score, scoreCjk(text, script, pairs));
    }
    consider(name, score);
  }
  // what reads no better than nothing is no evidence of anything: one █ in
  // UTF-8 is windows-1251's в–€, which scores nothing in any language
  return best === 'windows-1252' || bestScore <= 0 ? null : best;
}
