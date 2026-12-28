// The OpenType language system a language is set in, which a font's `locl`
// forms and its language-specific lookups go by: Turkish keeps its dotted i
// out of an `fi` ligature. A canvas's text asks it of the context's `lang`,
// and a document's of the element's language or its
// `font-language-override` (`runFor`).

/**
 * The OpenType language system a BCP 47 tag is set in, which a font's
 * `locl` forms go by — Turkish keeps its dotted i out of an `fi` ligature —
 * or null for a language no font is likely to have a system of its own
 * for, which is set as the script's default. The common ones of
 * HarfBuzz's table (`hb-ot-tag-table.hh`), by the tag's language subtag.
 *
 * Chinese goes by its script first and by its region where it names none:
 * `zh-Hans-HK` is simplified, and `zh-Hant-HK` Hong Kong's. ntk picks the
 * font Chinese falls back to by this as well, so a region read first set
 * simplified text in a traditional font.
 */
export function openTypeLanguage(tag: string | undefined): string | null {
  if (!tag) return null;
  const parts = tag.toLowerCase().split(/[-_]/);
  const lang = parts[0];
  if (lang === 'zh' || lang === 'cmn' || lang === 'yue') {
    if (parts.includes('hans')) return 'ZHS ';
    if (parts.includes('hk') || parts.includes('mo')) return 'ZHH ';
    if (parts.includes('hant') || parts.includes('tw')) return 'ZHT ';
    return lang === 'yue' ? 'ZHH ' : 'ZHS ';
  }
  return OPENTYPE_LANGUAGES[lang] ?? null;
}

const OPENTYPE_LANGUAGES: Record<string, string> = {
  af: 'AFK ',
  am: 'AMH ',
  ar: 'ARA ',
  az: 'AZE ',
  ba: 'BSH ',
  be: 'BEL ',
  bg: 'BGR ',
  bn: 'BEN ',
  bo: 'TIB ',
  bs: 'BOS ',
  ca: 'CAT ',
  crh: 'CRT ',
  cs: 'CSY ',
  cv: 'CHU ',
  cy: 'WEL ',
  da: 'DAN ',
  de: 'DEU ',
  dz: 'DZN ',
  el: 'ELL ',
  en: 'ENG ',
  eo: 'NTO ',
  es: 'ESP ',
  et: 'ETI ',
  eu: 'EUQ ',
  fa: 'FAR ',
  fi: 'FIN ',
  fo: 'FOS ',
  fr: 'FRA ',
  ga: 'IRI ',
  gd: 'GAE ',
  gl: 'GAL ',
  gu: 'GUJ ',
  ha: 'HAU ',
  he: 'IWR ',
  hi: 'HIN ',
  hr: 'HRV ',
  hu: 'HUN ',
  hy: 'HYE ',
  id: 'IND ',
  is: 'ISL ',
  it: 'ITA ',
  ja: 'JAN ',
  ka: 'KAT ',
  kk: 'KAZ ',
  km: 'KHM ',
  kn: 'KAN ',
  ko: 'KOR ',
  ku: 'KUR ',
  ky: 'KIR ',
  la: 'LAT ',
  lo: 'LAO ',
  lt: 'LTH ',
  lv: 'LVI ',
  mk: 'MKD ',
  ml: 'MAL ',
  mn: 'MNG ',
  mo: 'MOL ',
  mr: 'MAR ',
  ms: 'MLY ',
  mt: 'MTS ',
  my: 'BRM ',
  nb: 'NOR ',
  ne: 'NEP ',
  nl: 'NLD ',
  nn: 'NYN ',
  no: 'NOR ',
  pa: 'PAN ',
  pl: 'PLK ',
  ps: 'PAS ',
  pt: 'PTG ',
  ro: 'ROM ',
  ru: 'RUS ',
  sa: 'SAN ',
  sah: 'YAK ',
  sd: 'SND ',
  si: 'SNH ',
  sk: 'SKY ',
  sl: 'SLV ',
  sq: 'SQI ',
  sr: 'SRB ',
  sv: 'SVE ',
  sw: 'SWK ',
  ta: 'TAM ',
  te: 'TEL ',
  tg: 'TAJ ',
  th: 'THA ',
  tr: 'TRK ',
  tt: 'TAT ',
  uk: 'UKR ',
  ur: 'URD ',
  uz: 'UZB ',
  vi: 'VIT ',
  xh: 'XHS ',
  yo: 'YBA ',
  zu: 'ZUL ',
};
