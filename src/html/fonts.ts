// `@font-face`: the families a document brings with it.
//
// A face is a resource like an image — asked for through `onResource`, as
// `{ kind: 'font' }`, and handed back as the file's bytes — and nothing loads
// without the host, as nothing else does. What is particular to fonts is
// where one goes once it has loaded: into the connection's font manager,
// where the text engine finds a family by name. That manager is the whole
// application's, so three rules keep a document's fonts the document's.
//
// **A face is registered under a name nothing else has.** A page that
// declares `font-family: Inter` must not change what `Inter` means to the
// window around it, to the next tab, or to a page that ships another file
// under the same name — an icon font called `Icons` on two sites is two sets
// of glyphs. So each group of faces is registered as `html webfont <letters>`
// and the cascade's `font-family` lists are rewritten to it (`map`). The name
// is keyed by the family, the unicode range and every face's URLs, weight and
// slant: two documents that declare a family the same way share one
// registration, and a document that declares it differently gets its own.
// (Letters only, because the name also reaches fontconfig, where `-12` would
// read as a size.)
//
// **A face loads when the page uses it, as a browser loads one.** A Google
// Fonts sheet declares a family seven times over, once per script, and a
// self-hosted family often declares every weight it has. The cascade reports
// each computed style (`note`), and after the boxes are built a face is asked
// for only if some style wants its family at its width, weight and slant
// and some character of the document falls in its `unicode-range`
// (`request`). The matching is CSS Fonts 4's (5.2): the width first, then
// the slant, then the nearest weight in the direction the spec prefers, and
// a face that fails to load is passed over for the next.
//
// **Until a face has loaded, its family is not in the list** of the text that
// asks for it (`mapFor`), whichever other faces of the family are in. The text
// is set in the next family the author named, and the list changes when the
// face arrives — which is what tells every cache keyed by a family list, the text
// layouts', the metrics', ntk's, that the text has to be set again. **For a
// face's block period that text draws nothing** (`BLOCK_MS`,
// `HIDDEN_FAMILY`): an icon font's ligatures are words, and `font-display:
// block` is how a page keeps `chevron_right` off the screen until the face
// that makes it a chevron is in.
//
// **A face the text engine cannot set is not registered.** A face is drawn by
// the engine, and an engine can read a file it cannot draw every weight of:
// ntk cuts an instance out of a variable face for the weight and the size a
// style asks for, and fontkit, which does the cutting, could not cut one out
// of a WOFF2 — the container nearly every variable web font is served in.
// The throw came out of the first text layout in the family, and the
// document it took down was nextjs.org's blog, for Geist. So a face is asked
// for an instance once, before it is registered (`refusal`), and one the
// engine refuses is a source that did not load: the next is tried, and with
// none left the family stays out of the list and the text is set in the
// next one, as a browser sets it when it cannot use a font.
//
// **A WOFF2 an engine does not take is handed over as the font inside it.**
// The web serves a font as WOFF2 and as little else, and not every engine
// reads one: CoreText reads an sfnt and nothing more, so react-x11's
// `loadFont` throws for a WOFF2 on macOS, and the fontkit ntk cuts a
// variable face with cut nothing out of one. Either way the page was set in
// its fallback — nextjs.org in Arial, the family its `local()` names, where
// a browser sets it in Geist. So the sfnt a WOFF2 wraps is rebuilt
// (`woff2.ts`) and offered in its place (`_register`), and the file as it
// was served only where none can be rebuilt — a collection, a runtime with
// no Brotli. Nothing asks which engine it is. And **a WOFF2 that breaks the
// format's rules is a source that did not load**, before any engine sees
// it: a browser refuses one, and fontkit, which reads the container on
// X11, reads every such file it can make sense of.
//
// **A variable face is set at the weight and the width its rule has for a
// style's.** The weight a style asks for is a place on the face's `wght`
// axis and its `font-stretch` one on its `wdth` axis, each clamped to the
// range its `@font-face` declares (CSS Fonts 4, 7.2), and the rule is the
// document's: the values are said here (`setting`) and handed to the engine
// with the run (`layout/axes.ts`). Left alone, ntk moves the weight axis to
// the style's weight whatever the rule declared, and CoreText, for a face
// react-x11 registered, does not move it — every weight of Geist was its
// regular on macOS. Neither engine has a width at all: bun.sh's headings,
// in Archivo at 62%, were set at its normal width, half again as wide as a
// browser sets them.
//
// **A family's faces of several widths are a name for each width.** The
// font manager picks among one name's faces by weight and slant, and CSS
// picks the width first, so a family that declares a condensed face beside
// its normal one registers the two under names of their own, and the run
// is handed the list with its width's name first (`setting`). `map` puts
// the name nearest the normal width first, which is what a list with no
// width to say is set in.
//
// A family split by `unicode-range` is registered a name per range, since the
// font manager picks among one name's faces by weight and slant alone, and
// the range that holds the most of the document's characters goes first: the
// first family is the one a run is set in, and the others are reached through
// the fallback for the characters it lacks.
//
// **A family the document declares is never the system's by that name.**
// CSS Fonts 4 (5.2) has a family defined by `@font-face` with no face
// present treated as missing, and forbids matching a platform font of the
// same name. That holds for a family whose sources are all `local()`s too,
// which is the one that used to get past: next/font declares
// `"GeistSans Fallback"` as `src: local("Arial")`, the rule was dropped for
// having no `url()`, and the name went to the text engine as written —
// where fontconfig's nearest guess for a family nobody has was Hiragino Sans
// at 400 and Gill Sans Ultra Bold at 450.
//
// A `local()` is a source like a `url()`, tried in the order `src` lists
// them, and what it comes to is **an alias**: a face the system has goes
// into the list as its family's name (`localFamily`), in the place of the
// document's, and nothing is registered. A font manager has no lookup by a
// face's name — it answers any family with its best guess — so the question
// is put as a match, and the answer is believed only when the face that
// comes back says it is the one named.
//
// What stays the application's: registering a face adds it to ntk's
// fallback chain, where it can supply a glyph no other face has to text
// anywhere in the app (react-x11's `loadFont` says so), and nothing is ever
// unregistered — the font manager has no way to. A session that visits many
// sites keeps their faces, one registration per distinct declaration.
import { loadFont, openFont } from 'react-x11';
import { faceDescriptor } from './css/font-face-descriptors.js';
import type { Element } from 'domhandler';

import {
  QUOTED_GENERIC,
  faceUpdated,
  withoutQuotedGenerics,
} from './css/parse.js';
import type { FontFaceInit, FontFaceRule } from './css/parse.js';
import type { ComputedStyle } from './css/style.js';
import type { ResourceRequest, ResourceResult } from './resources.js';
import { isWoff2, readWoff2 } from './woff2.js';
import { hasTable } from './font-tables.js';

/** The runtime's own clock, under every runtime this runs on. */
declare const performance: { now(): number };

/** What the cascade asks of the document's families (`Cascade`). */
export interface FontFamilies {
  /** A computed `font-family` list, as the text engine should see it. */
  map(list: string): string;
  /** The list a style's text is set in, by the face its weight, slant and
   *  width ask for: `map`'s, less each family whose face for it is on its
   *  way. With `hides` false, for text the document does not draw, which no
   *  block period hides (`HIDDEN_FAMILY`). */
  mapFor?(style: ComputedStyle, hides?: boolean): string;
  /** A style was computed: its family, weight and slant are wanted. */
  note(style: ComputedStyle): void;
  /** A list `map` came to is wanted upright at the regular weight: what a
   *  drawing's rule names for its text, which no computed style holds. */
  want?(mapped: string): void;
  /** Whether a `font-family` or a `font`, as it is written, may name a
   *  family of the document's: cheaply, and yes for more than do. */
  mayName?(written: string): boolean;
}

/** A `@font-face` rule, and the element whose sheet declared it — the one a
 *  request names. */
export interface DeclaredFace {
  rule: FontFaceRule;
  element: Element;
  /** The `FontFace` a page's script made it with, by the number it has. */
  script?: number;
}

/** A face `new FontFace` made (CSS Font Loading 3, 2.1), which only
 *  `document.fonts.add` puts among the document's. */
interface ScriptFace {
  rule: FontFaceRule;
  element: Element;
  added: boolean;
  /** Told what came of a load no `load()` asked for: text in it did. */
  done: (ok: boolean) => void;
  /** Told such a load started, before `done`: the face is loading, and
   *  its set with it (CSS Font Loading 3, 2.5). */
  started?: () => void;
}

type Ask = (
  request: ResourceRequest,
) => Promise<ResourceResult | null> | ResourceResult | null;

/** The formats a font manager reads. A source hinted as anything else — an
 *  `embedded-opentype` for old Internet Explorer, an `svg` font — is not
 *  asked for; one with no hint is. */
const READABLE = new Set([
  'woff2',
  'woff',
  'truetype',
  'opentype',
  'ttf',
  'otf',
  'collection',
  'woff2-variations',
  'woff-variations',
  'truetype-variations',
  'opentype-variations',
]);

export interface Face {
  rule: FontFaceRule;
  element: Element;
  /** The `FontFace` a page's script made it with, by the number it has. */
  script?: number;
  group: Group;
  family: Family;
  /** Where loading got to. `idle` has not been asked for. */
  state: 'idle' | 'loading' | 'ready' | 'failed';
  /** Whether a `ready` face came after its `font-display` lets text go over
   *  to it, and sets none in this document (`SWAP_MS`). */
  late?: boolean;
  /** The system's family a `ready` face came to through a `local()`, which
   *  the list names in place of the group's; null for a face registered
   *  from a file. */
  local: string | null;
  /** The name the face is registered under: its group's, or where the
   *  group's faces are of more than one width, its width's. */
  name: string;
  /** The range of the `wght` axis a `ready` face's file has, or null for a
   *  file with none: a static face, or the system's. */
  wght: [number, number] | null;
  /** The `wdth` axis a `ready` face's file has — its least, default and
   *  greatest — or null for a file with none. */
  wdth: [number, number, number] | null;
  /** The range of the `slnt` axis a `ready` face's file has, or null:
   *  where an oblique's angle sets it (`variationsOf`). */
  slnt?: [number, number] | null;
  /** Whether a `ready` face's file has an `ital` axis, which an italic
   *  sets at 1. */
  ital?: boolean;
}

/** The axes a registered face's file has that a style moves. */
interface FileAxes {
  wght: [number, number] | null;
  wdth: [number, number, number] | null;
  slnt?: [number, number] | null;
  ital?: boolean;
}

/** A family's faces for one unicode range, which CSS matches as one face
 *  (CSS Fonts 4, 5.2): one registered name, among whose faces the font
 *  manager picks by weight and slant — or one for each width its faces
 *  declare, where they declare more than one. */
interface Group {
  name: string;
  ranges: [number, number][] | null;
  faces: Face[];
  /** How many of the document's distinct code points the range holds. */
  coverage: number;
  order: number;
}

interface Family {
  groups: Group[];
  /** `weight|italic|width`s the styles asked for, and the ones already
   *  asked. */
  wants: Set<string>;
  asked: Set<string>;
}

/** What one connection has registered, shared by every document on it. */
interface Registry {
  next: number;
  /** A group's signature → the name it is registered under. */
  names: Map<string, string>;
  /** Faces registered, by `faceKey`. */
  ready: Set<string>;
  /** The ones among them that are the system's (`local()`), and registered
   *  under no name: the family each came to. */
  locals: Map<string, string>;
  /** The ones whose file is a variable font with a `wght` or a `wdth`
   *  axis, and the axes. */
  axes: Map<string, FileAxes>;
  /** Faces being loaded, by `faceKey`, so a second document waits for the
   *  first document's request rather than making its own. */
  pending: Map<string, Promise<boolean>>;
  /** Whether a face the engine refused has been said (`warnRefused`). */
  warned: boolean;
}

/** The families of the document's a list names, and whether every face of
 *  theirs has settled, so that the list is the same whatever a style asks. */
interface UsedFamilies {
  families: Family[];
  settled: boolean;
}

/** What a family has for what a style asks of it (`wantOf`): the ranges
 *  whose face for it is not here, and the face its text is hidden for. */
interface Selection {
  name: string;
  family: Family;
  want: string;
  waits: Set<Group>;
  hides: Face | null;
  /** The two, to tell one answer from another by. */
  sign: string;
}

const REGISTRIES = new WeakMap<object, Registry>();

function registryOf(app: object): Registry {
  let registry = REGISTRIES.get(app);
  if (!registry) {
    registry = {
      next: 0,
      names: new Map(),
      ready: new Set(),
      locals: new Map(),
      axes: new Map(),
      pending: new Map(),
      warned: false,
    };
    REGISTRIES.set(app, registry);
  }
  return registry;
}

/** A piece of a text, up to an offset in it, and the family list it is set
 *  in (`WebFonts.forText`). */
export interface TextPiece {
  end: number;
  family: string;
}

/** `0 → a`, `25 → z`, `26 → ba`: a counter as letters. */
function letters(n: number): string {
  let out = '';
  do {
    out = String.fromCharCode(97 + (n % 26)) + out;
    n = Math.floor(n / 26);
  } while (n > 0);
  return out;
}

/** What a drawing's text is wanted at (`want`). */
const REGULAR = '400|normal|100|';

export class WebFonts implements FontFamilies {
  private _app: object | null;
  private _ask: Ask;
  private _changed: () => void;
  private _fallback: string;
  private _families = new Map<string, Family>();
  /** Every face, in the order the sheets declared them. */
  private _faces: Face[] = [];
  /** What `setFaces` was last handed, to tell a restyle that changed no
   *  face from one that did. */
  private _declared = '';
  /** Lists as the author wrote them → as the engine should see them. */
  private _memo = new Map<string, string>();
  /** Lists as the engine sees them → the declared families they came from,
   *  for `note`, which is handed a computed style and so the second. Two
   *  lists that come to one string share an entry, which can ask for a face
   *  a little early; never for one nothing wants. */
  private _sources = new Map<string, Family[]>();
  /** The groups by the names they are registered under, each of a group's
   *  names where it has one for each width, which is how a list the engine
   *  is handed names one (`setting`). */
  private _groups = new Map<string, Group>();
  /** Lists → weight and slant → width → how text in them is set. */
  private _settings = new Map<
    string,
    Map<number | string, Map<number, FaceSetting | null>>
  >();
  /** Whether any loaded face has an axis to set, or a family faces of more
   *  than one width; null for not yet asked since the faces changed. */
  private _active: boolean | null = null;
  /** Whether any loaded group's `unicode-range` leaves out the space, so
   *  that it cannot be a list's first available font (`primary`); null for
   *  not yet asked since the faces changed. */
  private _spaceless: boolean | null = null;
  /** Lists → the list from its first available font on (`primary`). */
  private _primaries = new Map<string, string>();
  /** A list's families, each as the list from it on (`fallbacks`). */
  private _fallbacks = new Map<string, readonly string[]>();
  /** What `familyOf` came to, by name. */
  private _familyOf = new Map<string, string>();
  /** What `unscaled` came to, by list. */
  private _unscaled = new Map<string, string | null>();
  /** Whether any loaded group has a `unicode-range` (`forText`); null for
   *  not yet asked since the faces changed. */
  private _ranged: boolean | null = null;
  /** Lists → the families in them that have a `unicode-range`, and what
   *  `forText` has worked out of each; null for a list with none. */
  private _rangedIn = new Map<string, RangedList | null>();
  /** Registered names → whether the file under each has a character
   *  (`_fileHas`). */
  private _fileHas = new Map<string, Map<number, boolean>>();
  /** The document's characters, as the last `request` saw them. */
  private _text: string | null = null;
  private _seen = new Set<number>();
  private _points: Uint32Array = new Uint32Array(0);
  private _destroyed = false;
  /** The faces by key, for the faces `_declared` names (`_keyed`). */
  private _keys: { declared: string; faces: Map<string, Face> } | null = null;
  /** What `settled` handed out, resolved once nothing is loading. */
  private _waiting: (() => void)[] = [];
  /** The faces that came since `arrivals` was last asked. */
  private _arrived: Face[] = [];
  /** The families, by name, whose lists were mapped hidden and have not
   *  been told shown (`arrivals`), each with the timer that ends its block
   *  period. */
  private _hidden = new Map<string, unknown>();
  /** What `mapFor` came to, by a list and what a style asks of its faces. */
  private _memoFor = new Map<string, Map<string, string>>();
  /** The document's families in a list, by the list as written. */
  private _usedIn = new Map<string, UsedFamilies>();
  /** What each of them has for what a style asks (`_select`). */
  private _selected = new Map<string, Selection>();
  /** The faces that failed since `arrivals` was asked, where text goes
   *  over to another for it. */
  private _failed: Face[] = [];
  /** The families whose block period is over: the document's from then on. */
  private _blockOver = new Set<string>();
  /** What the sheets declare, and what a page's scripts made. */
  private _sheetFaces: DeclaredFace[] = [];
  private _scripted = new Map<number, ScriptFace>();
  /** Told, by its key, that a face of the sheets' started to load and then
   *  what came of it, for `document.fonts`'s `loading`, `loadingdone` and
   *  `loadingerror` (CSS Font Loading 3, 2.5): null as it starts, then
   *  whether it loaded. A face a page's script made is told its own way. */
  faceEvents: ((key: string, ok: boolean | null) => void) | null = null;

  /** Whether the document's policies refuse a font at a URL: one another
   *  document of the app loaded is then asked for all the same, to be
   *  refused and told of, where taking it at once passed the policy over. */
  refuses: ((url: string) => boolean) | null = null;

  /** Whether the document's policies refuse any file a rule names. */
  private _refused(rule: FontFaceRule): boolean {
    const { refuses } = this;
    return !!refuses && rule.sources.some((s) => 'url' in s && refuses(s.url));
  }

  constructor(app: unknown, ask: Ask, changed: () => void, fallback: string) {
    this._app = app !== null && typeof app === 'object' ? app : null;
    this._ask = ask;
    this._changed = changed;
    this._fallback = fallback;
  }

  /** A set of faces of its own over the same font manager, which asks the
   *  host for nothing: a worker's `fonts`, whose faces arrive as bytes
   *  (`CanvasText.forWorker`). */
  apart(): WebFonts {
    return new WebFonts(
      this._app,
      () => null,
      () => {},
      this._fallback,
    );
  }

  /** The family a list comes to when every name in it was the document's
   *  own and none has loaded — the document's default. */
  setFallback(family: string): void {
    if (family === this._fallback) return;
    this._fallback = family;
    this._forget();
  }

  /**
   * The faces the document's sheets declare, after a restyle — in sheet
   * order, the ones whose `@media` holds. A face declared as it was keeps
   * what it had loaded, and so does one another document on the connection
   * declared the same way.
   */
  setFaces(sheets: DeclaredFace[]): void {
    this._sheetFaces = sheets;
    const declared = [...sheets];
    for (const [script, face] of this._scripted) {
      if (face.added) {
        declared.push({ rule: face.rule, element: face.element, script });
      }
    }
    const signature = declared
      .map(
        (d) => `${d.rule.family.toLowerCase()}\u0001${faceSignature(d.rule)}`,
      )
      .join('\u0002');
    if (signature === this._declared) {
      // the same faces, in elements a re-parse made again
      this._faces.forEach((face, i) => (face.element = declared[i].element));
      return;
    }
    this._declared = signature;
    this._keys = null;

    // a family's faces, by range, in the order they were declared
    const byFamily = new Map<string, Map<string, DeclaredFace[]>>();
    for (const face of declared) {
      const key = face.rule.family.toLowerCase();
      let ranges = byFamily.get(key);
      if (!ranges) byFamily.set(key, (ranges = new Map()));
      const range = rangeKey(face.rule.unicodeRange);
      let list = ranges.get(range);
      if (!list) ranges.set(range, (list = []));
      list.push(face);
    }
    const registry = this._app ? registryOf(this._app) : null;
    const previous = this._families;
    const families = new Map<string, Family>();
    const made = new Map<DeclaredFace, Face>();
    let order = 0;
    for (const [key, ranges] of byFamily) {
      const before = previous.get(key);
      const family: Family = {
        groups: [],
        // what the styles wanted is still wanted, and asked for again: under
        // another name it is another registration
        wants: before ? before.wants : new Set(),
        asked: new Set(),
      };
      for (const [range, members] of ranges) {
        const groupSignature = `${key}\u0001${range}\u0001${members
          .map((m) => faceSignature(m.rule))
          .join('\u0002')}`;
        let name = registry?.names.get(groupSignature);
        if (!name) {
          name = `html webfont ${letters(registry ? registry.next++ : order)}`;
          registry?.names.set(groupSignature, name);
        }
        const group: Group = {
          name,
          ranges: members[0].rule.unicodeRange,
          faces: [],
          coverage: members[0].rule.unicodeRange ? 0 : Infinity,
          order: order++,
        };
        // a name for each width where there is more than one, the first
        // width's the group's: the engine picks among a name's faces by
        // weight and slant alone
        const sloped = members.some((m) => m.rule.oblique);
        // and one for each range of weights where a face declares one beside
        // faces of others: the engine has one weight a face, so text at 430
        // went past a face of `420 440`, registered at 420, to one of 450
        const weighed =
          members.some((m) => m.rule.weight[0] < m.rule.weight[1]) &&
          new Set(members.map((m) => m.rule.weight.join('-'))).size > 1;
        const nameKey = (rule: FontFaceRule) =>
          (sloped ? `${widthKey(rule)}/${slantKey(rule)}` : widthKey(rule)) +
          (weighed ? `/${rule.weight.join('-')}` : '');
        const widths = new Map<string, string>();
        for (const m of members) widths.set(nameKey(m.rule), name);
        if (widths.size > 1) {
          let first = true;
          for (const width of widths.keys()) {
            if (first) {
              first = false;
              continue;
            }
            const signature = `${groupSignature}\u0003${width}`;
            let named = registry?.names.get(signature);
            if (!named) {
              named = `html webfont ${letters(registry ? registry.next++ : order++)}`;
              registry?.names.set(signature, named);
            }
            widths.set(width, named);
          }
        }
        for (const m of members) {
          const face: Face = {
            rule: m.rule,
            element: m.element,
            ...(m.script === undefined ? null : { script: m.script }),
            group,
            family,
            state: 'idle',
            local: null,
            name: widths.get(nameKey(m.rule))!,
            wght: null,
            wdth: null,
          };
          const at = faceKey(face.name, m.rule);
          if (registry?.ready.has(at) && !this._refused(m.rule)) {
            arrive(face, registry);
            face.late = this._late.has(at);
          }
          group.faces.push(face);
          made.set(m, face);
        }
        family.groups.push(group);
      }
      families.set(key, family);
    }
    this._families = families;
    this._groups.clear();
    for (const family of families.values()) {
      for (const group of family.groups) {
        for (const face of group.faces) this._groups.set(face.name, group);
      }
    }
    this._faces = declared.map((d) => made.get(d)!);
    // the ranges are new, and so is what they cover
    if (this._text !== null) this._measure(this._text, true);
    this._forget();
  }

  mayName(written: string): boolean {
    if (!this._families.size) return false;
    const text = written.toLowerCase();
    for (const name of this._families.keys()) {
      // an escape in it is not read here, and may spell any
      if (text.includes(name) || text.includes('\\')) return true;
    }
    return false;
  }

  map(list: string): string {
    if (!this._families.size) return withoutQuotedGenerics(list);
    let mapped = this._memo.get(list);
    if (mapped === undefined) {
      mapped = this._mapList(list, null);
      this._memo.set(list, mapped);
    }
    return mapped;
  }

  /**
   * The list a style's text is set in. The face is matched among all a
   * family declares, whichever of them are in, and while the one matched is
   * on its way the family sets none of the text: it goes to the next family
   * of the list, and is hidden for the face's block period (CSS Fonts 4,
   * 4.9). A family's regular is no stand-in for its bold, in any engine. One
   * that failed is no face of the family (5.2), and the next best is
   * matched; one that came too late for its `font-display` leaves the text
   * where it was.
   */
  mapFor(style: ComputedStyle, hides = true): string {
    const list = style.familyWritten;
    if (!list || !this._families.size) return style.fontFamily;
    const used = this._used(list);
    if (used.settled) return this.map(list);
    const want = wantOf(style);
    let known = this._memoFor.get(list);
    if (!known) this._memoFor.set(list, (known = new Map()));
    let mapped = known.get(want);
    if (mapped === undefined) {
      mapped = this._mapList(list, want);
      known.set(want, mapped);
    }
    return hides ? mapped : unhidden(mapped);
  }

  /** The document's families a list names. */
  private _used(list: string): UsedFamilies {
    let used = this._usedIn.get(list);
    if (!used) {
      used = { families: [], settled: true };
      for (const raw of list.split(',')) {
        const family = this._families.get(raw.trim().toLowerCase());
        if (!family) continue;
        used.families.push(family);
        used.settled &&= family.groups.every((g) =>
          g.faces.every((f) => isReady(f) || f.state === 'failed'),
        );
      }
      this._usedIn.set(list, used);
    }
    return used;
  }

  /** What a family has for a style's text (`Selection`). */
  private _select(name: string, family: Family, want: string): Selection {
    const key = `${name}\u0001${want}`;
    let known = this._selected.get(key);
    if (!known) {
      known = this._selection(name, family, want);
      this._selected.set(key, known);
    }
    return known;
  }

  private _selection(name: string, family: Family, want: string): Selection {
    const all = family.groups.flatMap((g) => g.faces);
    const best = matchWant(all.filter(present), want);
    const waits = new Set<Group>();
    let hides: Face | null = null;
    if (best) {
      const matched = matchedAs(best.rule);
      for (const group of family.groups) {
        const face = matchWant(
          group.faces.filter(
            (f) => present(f) && matchedAs(f.rule) === matched,
          ),
          want,
        );
        if (!face || isReady(face)) continue;
        waits.add(group);
        if (
          !face.late &&
          blockMs(face.rule) > 0 &&
          (this._text === null || group.coverage > 0)
        ) {
          hides ??= face;
        }
      }
      // the text is drawn in the next family once its own face has failed,
      // whatever is asked for after it; and a range of the family that is in
      // sets its characters, and cannot be told from one that is not here
      if (
        hides &&
        (this._blockOver.has(blockKey(name, hides)) ||
          matchWant(all, want)?.state === 'failed' ||
          family.groups.some((g) => !waits.has(g) && g.faces.some(isReady)))
      ) {
        hides = null;
      }
    }
    const sign = `${family.groups.map((g) => (waits.has(g) ? 1 : 0)).join('')}${
      hides ? matchedAs(hides.rule) : ''
    }`;
    return { name, family, want, waits, hides, sign };
  }

  private _mapList(list: string, want: string | null): string {
    const out: string[] = [];
    const used: Family[] = [];
    // the system's families in it that stand for a face as it is, which is
    // every character of theirs: one marked below is a face's at another
    // size or for a range, and the same family after it is there again
    const whole = new Set<string>();
    let hidden = false;
    for (const raw of list.split(',')) {
      const name = raw.trim();
      if (!name) continue;
      const key = name.toLowerCase();
      const family = this._families.get(key);
      if (!family) {
        // a generic family's name a string gave, which no face of the
        // document's takes, is a name nobody has (`QUOTED_GENERIC`)
        if (!name.startsWith(QUOTED_GENERIC)) out.push(name);
        continue;
      }
      used.push(family);
      const selection = want === null ? null : this._select(key, family, want);
      // only where nothing ahead of it in the list could set the text
      if (!out.length && selection?.hides) {
        hidden = true;
        this._block(blockKey(key, selection.hides), selection.hides);
      }
      for (const group of orderedGroups(family)) {
        if (selection?.waits.has(group)) continue;
        // the names its files are registered under, the width nearest the
        // normal one first, then the families its `local()`s came to
        const ready = group.faces.filter(isReady);
        for (const name of namesOf(ready)) out.push(name);
        for (const face of ready) {
          if (face.local !== null && !whole.has(face.local)) {
            if (metricsOf(face.rule) || group.ranges) {
              if (out.includes(face.name)) continue;
            } else whole.add(face.local);
            out.push(face.local);
            // and a face that sets the alias at another size or its lines
            // at another height says so by its group's name after it,
            // which no engine has, and `setting` takes out again; so does
            // one declared for a range, which is the alias's only under
            // this rule (`rangedAt`)
            if (!whole.has(face.local)) out.push(face.name);
          }
        }
      }
    }
    let mapped = out.length ? out.join(', ') : this._fallback;
    // A list with a family of the document's in it stands apart from the
    // generic `monospace` alone while that family loads, though both come to
    // the same face: `want` finds the families a drawing's text wants by the
    // list it came to, and the bare generic, the UA sheet's code as often as
    // not, is no reason to load a face of the document's. `monospace,
    // monospace` is that face, normalize.css's spelling of it. The size the
    // generic alone is set at goes by the list as written
    // (`genericMonospace`), so it does not change as the family arrives.
    if (used.length && /^monospace$/i.test(mapped)) {
      mapped = 'monospace, monospace';
    }
    if (used.length && want === null) {
      const sources = this._sources.get(mapped);
      if (!sources) this._sources.set(mapped, [...used]);
      else for (const f of used) if (!sources.includes(f)) sources.push(f);
    }
    return hidden ? `${mapped}, ${HIDDEN_FAMILY}` : mapped;
  }

  /**
   * What the faces that came since this was last asked change, where any
   * did: a question to ask of each style that text is set in. Yes where a
   * face that came is the one CSS matches for it in its range (CSS Fonts 4,
   * 5.2), or one that failed was. A family's bold coming changes no
   * paragraph of its regular, and its regular none of its bold, and the
   * Guardian's eleven faces come one after another.
   */
  arrivals(): ((style: ComputedStyle) => boolean) | null {
    const arrived = [...this._arrived, ...this._failed];
    // and the faces whose text is to be drawn now, whatever came of them
    const shown = new Set<string>();
    for (const [key, timer] of this._hidden) {
      const over = this._blockOver.has(key);
      if (!over && this._waited(key)) continue;
      fontClock.disarm(timer);
      this._hidden.delete(key);
      if (over) shown.add(key);
    }
    if (!arrived.length && !shown.size) return null;
    this._arrived = [];
    this._failed = [];
    const known = new Map<string, boolean>();
    return (style) => {
      const list = style.familyWritten;
      if (!list) return false;
      const want = wantOf(style);
      const key = `${want}|${list}`;
      let answer = known.get(key);
      if (answer === undefined) {
        answer = this._nearest(list, arrived, shown, want);
        known.set(key, answer);
      }
      return answer;
    };
  }

  /** Whether one of `faces`, which came or failed, is the one matched in
   *  its range for what a style asks of a family of `list`, or the face
   *  matched is one whose block period is over (`shown`). */
  private _nearest(
    list: string,
    faces: readonly Face[],
    shown: ReadonlySet<string>,
    want: string,
  ): boolean {
    for (const raw of list.split(',')) {
      const name = raw.trim().toLowerCase();
      const family = this._families.get(name);
      if (!family) continue;
      const all = family.groups.flatMap((g) => g.faces);
      if (shown.size) {
        const best = matchWant(all.filter(present), want);
        if (best && shown.has(blockKey(name, best))) return true;
      }
      for (const face of faces) {
        if (face.family !== family) continue;
        const was = (f: Face): boolean => f === face || present(f);
        const best = matchWant(all.filter(was), want)!;
        const matched = matchedAs(best.rule);
        const here = face.group.faces;
        const pool = here.some((f) => was(f) && matchedAs(f.rule) === matched)
          ? here.filter(was)
          : // a range with no face as the family's best is: any that is in
            here.filter((f) => f === face || isReady(f));
        if (matchWant(pool, want) === face) return true;
      }
    }
    return false;
  }

  /** Whether the text hidden for a face (`blockKey`) still waits for it. */
  private _waited(key: string): boolean {
    for (const [name, family] of this._families) {
      for (const group of family.groups) {
        for (const face of group.faces) {
          if (
            (face.state === 'loading' ||
              (face.state === 'idle' && group.coverage > 0)) &&
            blockKey(name, face) === key
          ) {
            return true;
          }
        }
      }
    }
    return false;
  }

  want(mapped: string): void {
    const families = this._sources.get(mapped);
    if (!families) return;
    let more = false;
    for (const family of families) {
      if (family.wants.has(REGULAR)) continue;
      family.wants.add(REGULAR);
      more = true;
    }
    // asked for from a paint, where the text was asked for already: asked
    // again once it is over, and a face answered at once is news as one
    // that comes later is
    if (more && !this._wantAsked) {
      this._wantAsked = true;
      void Promise.resolve().then(() => {
        this._wantAsked = false;
        if (this._destroyed) return;
        if (this.request(this._text ?? '')) this._changed();
      });
    }
  }

  /** Whether a request for what drawings want is on its way (`want`). */
  private _wantAsked = false;

  note(style: ComputedStyle): void {
    if (!style.familyWritten || !this._families.size) return;
    const { families } = this._used(style.familyWritten);
    if (!families.length) return;
    const want = wantOf(style);
    for (const family of families) family.wants.add(want);
  }

  /** Whether any face the document has loaded has an axis a style moves —
   *  a weight axis its rule declares a weight on, or a width axis — or is
   *  one of a family's faces of several widths: whether `setting` has
   *  anything to say. */
  get active(): boolean {
    if (this._active === null) {
      this._active = false;
      for (const group of this._groups.values()) {
        for (const face of group.faces) {
          if (!isReady(face)) continue;
          if (
            metricsOf(face.rule) ||
            face.rule.features ||
            face.rule.variations
          ) {
            this._active = true;
          }
          // a `local()` face of a range is marked in its lists, as one of
          // other metrics is, and the mark is `setting`'s to take out
          if (face.local !== null && group.ranges) this._active = true;
          if (face.local !== null) continue;
          if (
            ranged(face) ||
            face.wdth ||
            face.slnt ||
            face.ital ||
            face.name !== group.name
          ) {
            this._active = true;
          }
        }
      }
    }
    return this._active;
  }

  /**
   * A family list — one `map` made — from its first available font on (CSS
   * Fonts 4, 5.1): the first family whose `unicode-range` does not leave
   * out U+0020, the space. What a font is measured by is that one's — an
   * `ex`, a `ch`, the strut and a `normal` line height — and not a face
   * declared for a few characters, which leads the list only for them:
   * `font-family: Icons, Body` with `Icons` at `unicode-range: U+E000-F8FF`
   * is measured in `Body`. The list itself where its first family may be
   * it, which is every list of a document that declares no such range.
   */
  primary(list: string): string {
    if (this._spaceless === null) {
      this._spaceless = false;
      for (const group of this._groups.values()) {
        if (!holdsSpace(group) && group.faces.some(isReady)) {
          this._spaceless = true;
        }
      }
    }
    if (!this._spaceless) return list;
    let from = this._primaries.get(list);
    if (from === undefined) {
      const names = list.split(',').map((n) => n.trim());
      let first = 0;
      while (first < names.length) {
        // a family under its own name, or the system's and the name after
        // it that marks it as a `local()` face's
        const own = this._rangedAt(names, first);
        const marked = own ? null : this._rangedAt(names, first + 1);
        const group = own?.group ?? (marked?.alias ? marked.group : null);
        if (!group || holdsSpace(group)) break;
        first += own ? 1 : 2;
      }
      // every family left it out: the list as it is, which the engine
      // then falls back from
      from =
        first > 0 && first < names.length
          ? names.slice(first).join(', ')
          : list;
      this._primaries.set(list, from);
    }
    return from;
  }

  /**
   * A family list — one `map` made — from each of its families on: where a
   * character is set where the families before it have no glyph for it,
   * which `font-size-adjust` measures a face of (`layout/axes.ts`). A name
   * that only marks the one before it as a `local()` face's is no family
   * of its own, and goes with that one.
   */
  fallbacks(list: string): readonly string[] {
    let known = this._fallbacks.get(list);
    if (known === undefined) {
      const names = list
        .split(',')
        .map((n) => n.trim())
        .filter(Boolean);
      const lists: string[] = [];
      for (let i = 0; i < names.length; i += 1) {
        if (i > 0 && this._rangedAt(names, i)?.alias) continue;
        lists.push(names.slice(i).join(', '));
      }
      this._fallbacks.set(list, (known = lists));
    }
    return known;
  }

  /** The family a name of a list — one `map` made — is a face of, as the
   *  document names it, in lower case: the name itself where it is none of
   *  the document's. */
  familyOf(name: string): string {
    let known = this._familyOf.get(name);
    if (known === undefined) {
      known = name.toLowerCase();
      for (const [key, family] of this._families) {
        const here = family.groups.some((group) =>
          group.faces.some(
            (f) => isReady(f) && (f.name === name || f.local === name),
          ),
        );
        if (here) known = key;
      }
      this._familyOf.set(name, known);
    }
    return known;
  }

  /**
   * A family list — one `map` made — without the families a `size-adjust`
   * sets at another size than the text, or null where it has none: what a
   * character none of the list's faces has is looked for a font by, since
   * the descriptor is the face's own (CSS Fonts 5, 4.11) and scales no font
   * the engine falls back to.
   */
  unscaled(list: string): string | null {
    let known = this._unscaled.get(list);
    if (known === undefined) {
      const scales = (face: Face): boolean =>
        face.state === 'ready' && (face.rule.sizeAdjust ?? 1) !== 1;
      const names = list.split(',').map((n) => n.trim());
      const kept = names.filter((name, i) => {
        const at = this._groups.get(name);
        if (at?.faces.some((f) => f.name === name && scales(f))) return false;
        // a `local()`'s system family, which the name after it marks
        const next = this._groups.get(names[i + 1]);
        return !next?.faces.some((f) => f.local === name && scales(f));
      });
      known =
        kept.length === names.length ? null : kept.join(', ') || this._fallback;
      this._unscaled.set(list, known);
    }
    return known;
  }

  /** Whether any loaded family's faces are for a `unicode-range`: whether
   *  `forText` has anything to leave out. */
  get ranged(): boolean {
    if (this._ranged === null) {
      this._ranged = false;
      for (const group of this._groups.values()) {
        if (group.ranges && group.faces.some(isReady)) this._ranged = true;
      }
    }
    return this._ranged;
  }

  /**
   * The family list — one `map` made — a text is set in, or the pieces of
   * it that are set in different ones: a family is no face for a character
   * its `unicode-range` leaves out (CSS Fonts 4, 4.5), and an engine knows
   * a file and not its rule, so it sets any character the file has in the
   * first family that has it. `font-family: Swash, Body` with `Swash`
   * declared for U+0026 alone set the whole of "This & That" in its file.
   *
   * A family is taken out of the list only for the characters its file has
   * and its range leaves out, so a document whose ranges are subsets, each
   * a file of its own characters, as a font service serves them, is set in
   * the lists it had, in the runs it had. A mark, a joiner or a format
   * character goes with the character before it, and brings no family in
   * by itself: an engine shapes a run a font at a time, and a joiner set
   * in a font of its own joins nothing (WPT's `shaping-join-002`).
   */
  forText(list: string, text: string): string | TextPiece[] {
    if (!this.ranged || !text) return list;
    let known = this._rangedIn.get(list);
    if (known === undefined) {
      const names = list.split(',').map((n) => n.trim());
      const ranged = names.map((name, i): RangedFamily | null => {
        const at = this._rangedAt(names, i);
        if (!at?.group.ranges) return null;
        return {
          ranges: inOrder(at.group.ranges),
          has: this._hasGlyphs(at.alias ? names[i - 1] : name),
          alias: at.alias,
        };
      });
      known = ranged.some(Boolean)
        ? { list, names, ranged, left: new Map(), without: new Map() }
        : null;
      this._rangedIn.set(list, known);
    }
    if (!known) return list;
    let pieces: TextPiece[] | null = null;
    // the piece being gathered: where it starts, which families its
    // characters leave out, and whether a follower is in it
    let start = 0;
    let key: string | null = null;
    let follows = false;
    let at = 0;
    while (at < text.length) {
      const point = text.codePointAt(at)!;
      const size = point > 0xffff ? 2 : 1;
      if (isFollower(point)) {
        follows = true;
        at += size;
        continue;
      }
      let left = known.left.get(point);
      if (left === undefined) {
        left = '';
        for (let i = 0; i < known.ranged.length; i += 1) {
          const family = known.ranged[i];
          if (family && !within(family.ranges, point) && family.has(point)) {
            left += `${i},`;
          }
        }
        known.left.set(point, left);
      }
      if (key !== null && left !== key) {
        const family = listWithout(known, key, follows, text, start, at);
        const last = pieces?.[pieces.length - 1];
        if (last && last.family === family) last.end = at;
        else (pieces ??= []).push({ end: at, family });
        start = at;
        follows = false;
      }
      key = left;
      at += size;
    }
    const family = listWithout(known, key ?? '', follows, text, start, at);
    if (!pieces) return family;
    const last = pieces[pieces.length - 1];
    if (last.family === family) last.end = at;
    else pieces.push({ end: at, family });
    return pieces.length === 1 ? pieces[0].family : pieces;
  }

  /**
   * The group a name of a list — one `map` made — is a family of, and
   * whether the name only marks the one before it as that family: a face
   * from a file is registered under the group's name, and one from a
   * `local()` is the system's family, under the system's name, with the
   * group's after it (`map`). Null for any other name.
   */
  private _rangedAt(
    names: string[],
    i: number,
  ): { group: Group; alias: boolean } | null {
    const name = names[i];
    const group = name === undefined ? undefined : this._groups.get(name);
    if (!group) return null;
    let alias = false;
    for (const face of group.faces) {
      if (!isReady(face)) continue;
      if (face.local === null) {
        if (face.name === name) return { group, alias: false };
      } else if (i > 0 && face.local === names[i - 1]) alias = true;
    }
    return alias ? { group, alias } : null;
  }

  /** Whether the file registered under a name has a character, kept: a
   *  face of the engine's is asked once a character. False where the
   *  engine cannot say, which leaves the family in every list. */
  private _hasGlyphs(name: string): (point: number) => boolean {
    let known = this._fileHas.get(name);
    if (!known) this._fileHas.set(name, (known = new Map()));
    const answers = known;
    let face: { hasGlyph?(point: number): boolean } | null | undefined;
    return (point) => {
      let has = answers.get(point);
      if (has === undefined) {
        if (face === undefined) {
          try {
            const fonts = (this._app as { fonts?: FontLookup }).fonts;
            face = fonts?.match?.(name, { weight: 400, style: 'normal' });
          } catch {
            face = null;
          }
        }
        try {
          has = face?.hasGlyph?.(point) === true;
        } catch {
          has = false;
        }
        answers.set(point, has);
      }
      return has;
    };
  }

  /**
   * How text in a family list — one `map` made — is set at a weight, slant
   * and width: in which list, and where on its face's axes. Null where
   * none of it is this document's to say, and the run is set as it is.
   *
   * The face is the one CSS matches (CSS Fonts 4, 5.2), among the faces
   * registered under the list's first family, which is the one text is set
   * in: the width first, then the slant, then the weight. Where it is of
   * another width than the faces under that name, its own name leads the
   * list, since the engine picks among a name's faces by weight and slant.
   *
   * CSS has the weight and the width a style asks for applied to a
   * variable face's `wght` and `wdth` axes, clamped to the ranges its
   * `@font-face` rule declares (CSS Fonts 4, 7.2): `font-weight: 100 900`
   * is every weight the file has, and under `font-weight: 400 700` text at
   * 900 is set at 700. The rule is the document's, so the values are said
   * here and handed to the engine with the run (`layout/axes.ts`). An
   * engine left to itself either moves the weight axis to the style's
   * weight, past what the rule declared — ntk — or not at all: a face
   * react-x11 registers with CoreText is drawn at its file's default, and
   * every weight of Geist on macOS was the regular. The width axis neither
   * moves.
   *
   * A single weight is a range of one, so a face declared at 700 is set at
   * 700: Gmail declares its family at 400, 500 and 700, each the same
   * variable file, and on macOS every one of them was its file's regular.
   * Only where a browser would embolden the face instead (`emboldened`) is
   * a single weight left as the engine sets it, and under
   * `font-synthesis-weight: none` a browser would not (WPT's
   * matching/style-ranges-over-weight-direction).
   * The width is said wherever the file has the axis and the value is not
   * its default, since no engine moves it: a rule's `auto` clamps it to
   * nothing narrower than the file's own range, as `auto` has it (4.4).
   */
  setting(
    list: string,
    weight: number,
    italic: boolean | Slant,
    stretch: number,
    /** An oblique's angle, in degrees, where the slant is one: what a face
     *  with a `slnt` axis is set at (`variationsOf`). */
    angle: number | null = null,
    /** False under `font-synthesis-weight: none`, which makes no bold of a
     *  face declared at a lighter weight (`emboldened`). */
    emboldens = true,
  ): FaceSetting | null {
    if (!this.active) return null;
    let byFace = this._settings.get(list);
    if (!byFace) this._settings.set(list, (byFace = new Map()));
    // the upright and the italic by the weight's sign, as most runs ask;
    // an oblique, or an italic that takes no oblique face, by its name, and
    // so is a run no bold is made for
    const slanted = !emboldens
      ? `${italic}|${weight}|${angle}|none`
      : italic === true || italic === 'italic'
        ? -weight
        : italic === false || italic === 'normal'
          ? weight
          : `${italic}|${weight}|${angle}`;
    let byWidth = byFace.get(slanted);
    if (!byWidth) byFace.set(slanted, (byWidth = new Map()));
    let setting = byWidth.get(stretch);
    if (setting === undefined) {
      setting = null;
      const names = list.split(',').map((n) => n.trim());
      const first = names[0];
      const face = bestFace(
        // the faces registered under the name, or the group's other widths
        this._groups
          .get(first)
          ?.faces.filter((f) => isReady(f) && f.local === null) ?? [],
        weight,
        italic,
        stretch,
        angle,
      );
      if (face) {
        const family = face.name === first ? list : leading(face.name, list);
        const variations = variationsOf(
          face,
          weight,
          stretch,
          italic,
          angle,
          emboldens,
        );
        const metrics = metricsOf(face.rule);
        const features = face.rule.features ?? null;
        if (family !== list || variations || metrics || features) {
          setting = { family, variations, metrics, features };
        }
      } else if (names.length > 1 && this._groups.has(names[1])) {
        // the system's family a `local()` came to, and after it the name
        // `map` marked it with: the face's metrics, and the list without
        // the name
        const local = bestFace(
          this._groups
            .get(names[1])!
            .faces.filter((f) => isReady(f) && f.local === first),
          weight,
          italic,
          stretch,
          angle,
        );
        const metrics = local && metricsOf(local.rule);
        if (metrics || local?.group.ranges) {
          setting = {
            family: names.filter((_, i) => i !== 1).join(', '),
            variations: null,
            metrics: metrics || null,
          };
        }
      }
      byWidth.set(stretch, setting);
    }
    return setting;
  }

  /**
   * Ask for the faces the styles noted since the last call want, for the
   * characters `text` holds — the document's own. True when the lists the
   * boxes were styled with are out of date already: a host that answers at
   * once registered a face before this returned, or the document's text
   * changed which range of a family should lead. The caller builds its boxes
   * again.
   */
  request(text: string): boolean {
    if (!this._families.size || this._destroyed) return false;
    let stale = text !== this._text && this._measure(text, false);
    for (const family of this._families.values()) {
      for (const want of family.wants) {
        if (family.asked.has(want)) continue;
        family.asked.add(want);
        const [weight, italic, stretch, angle] = want.split('|');
        // CSS matches the width, the slant and the weight over all of a
        // family's faces before it looks at their ranges (CSS Fonts 4, 5.2):
        // a face of another width supplies no character, whatever its range
        // holds, so only the faces described as the best one is are asked for
        const best = bestFace(
          family.groups.flatMap((g) =>
            g.faces.filter((f) => f.state !== 'failed'),
          ),
          Number(weight),
          italic as Slant,
          Number(stretch),
          angle ? Number(angle) : null,
        );
        const matched = best ? matchedAs(best.rule) : null;
        for (const group of family.groups) {
          if (group.coverage <= 0) continue;
          if (
            this._pick(
              group,
              Number(weight),
              italic as Slant,
              Number(stretch),
              angle ? Number(angle) : null,
              matched,
            )
          ) {
            stale = true;
          }
        }
      }
    }
    // a list made for a face that has failed since, or hidden for one no
    // character of the document is in the range of, is made again
    for (const { name, family, want, sign } of this._selected.values()) {
      if (this._selection(name, family, want).sign !== sign) stale = true;
    }
    if (stale) this._forget();
    return stale;
  }

  /** Start a face's block period, where it does not run already: from when
   *  text is first set without it. */
  private _block(key: string, face: Face): void {
    if (this._hidden.has(key)) return;
    const over = (): void => {
      if (this._destroyed) return;
      this._blockOver.add(key);
      this._forget();
      this._changed();
    };
    this._hidden.set(key, fontClock.arm(over, blockMs(face.rule)));
  }

  /**
   * The document's faces, in the order its sheets declared them, as
   * `document.fonts` lists them (CSS Font Loading 3, 2.1): each rule's
   * descriptors, as the `FontFace` attributes serialize them, and where its
   * loading got to.
   */
  faces(): DocumentFontFace[] {
    const keyed = this._keyed();
    const out: DocumentFontFace[] = [];
    for (const [key, face] of keyed) {
      const { rule } = face;
      out.push({
        key,
        family: rule.family.replace(QUOTED_GENERIC, ''),
        style: writtenAs('font-style', rule.written?.style) ?? rule.style,
        weight:
          writtenAs('font-weight', rule.written?.weight) ??
          spanText(rule.weight, ''),
        stretch:
          writtenAs('font-stretch', rule.written?.stretch) ??
          (rule.stretch ? spanText(rule.stretch, '%') : 'normal'),
        unicodeRange: rule.unicodeRange
          ? rule.unicodeRange.map(([lo, hi]) => rangeText(lo, hi)).join(', ')
          : 'U+0-10FFFF',
        display: writtenAs('font-display', rule.written?.display) ?? 'auto',
        featureSettings:
          writtenAs('font-feature-settings', rule.written?.featureSettings) ??
          'normal',
        variationSettings:
          writtenAs(
            'font-variation-settings',
            rule.written?.variationSettings,
          ) ?? 'normal',
        sizeAdjust:
          writtenAs('size-adjust', rule.written?.sizeAdjust) ?? '100%',
        ascentOverride:
          writtenAs('ascent-override', rule.written?.ascentOverride) ??
          'normal',
        descentOverride:
          writtenAs('descent-override', rule.written?.descentOverride) ??
          'normal',
        lineGapOverride:
          writtenAs('line-gap-override', rule.written?.lineGapOverride) ??
          'normal',
        status: STATUS[face.state],
        ...(face.script === undefined ? null : { script: face.script }),
      });
    }
    return out;
  }

  /** How a face of the sheets' is told to `faceEvents`, by its key; none
   *  where nothing listens. */
  private _ruleTold(face: Face): Pick<ScriptFace, 'done' | 'started'> | null {
    const tell = this.faceEvents;
    if (!tell) return null;
    let key: string | null = null;
    for (const [k, f] of this._keyed()) {
      if (f === face) {
        key = k;
        break;
      }
    }
    if (key === null) return null;
    const at = key;
    return { started: () => tell(at, null), done: (ok) => tell(at, ok) };
  }

  /** Whether a page's script has put a face among the document's. */
  get scripted(): boolean {
    for (const face of this._scripted.values()) if (face.added) return true;
    return false;
  }

  /** A face `new FontFace` made. Nothing is asked for yet. */
  makeFace(
    id: number,
    rule: FontFaceRule,
    element: Element,
    done: (ok: boolean) => void,
    started?: () => void,
  ): void {
    this._scripted.set(id, { rule, element, added: false, done, started });
  }

  /** What a page set on a face after making it — its family, how it is
   *  matched, its `unicode-range` — which it is set by from then on (CSS
   *  Font Loading 3, 2.1). A value that is none is left out, as nothing can
   *  match it. Whether that changed the document's faces. */
  setFace(id: number, family: string, init: FontFaceInit): boolean {
    const face = this._scripted.get(id);
    const rule = face && faceUpdated(face.rule, family, init);
    if (!face || !rule) return false;
    face.rule = rule;
    if (face.added) this._takeScripted();
    return face.added;
  }

  /**
   * Load a face `new FontFace` made, in the document's faces or not yet:
   * its sources tried in order, and what the first that loads comes to
   * kept as the font, so that `document.fonts.add` after it registers
   * what came. Settles with whether one did.
   */
  async loadFace(id: number): Promise<boolean> {
    const face = this._scripted.get(id);
    if (!face || !this._app) return false;
    for (const source of face.rule.sources) {
      if ('local' in source) {
        if (localFamily(this._app, source.local, face.rule) === null) continue;
        return true;
      }
      let bytes: Uint8Array | null = null;
      if ('bytes' in source) bytes = source.bytes;
      else if (source.format === null || READABLE.has(source.format)) {
        const url = source.url;
        const answer = await Promise.resolve(
          this._ask({ url, kind: 'font', element: face.element }),
        ).catch(() => null);
        if (answer?.kind === 'font') bytes = answer.bytes;
      }
      const font = bytes && (await this._readable(bytes));
      if (!font || this._destroyed) continue;
      face.rule = { ...face.rule, sources: [{ bytes: font }] };
      if (face.added) this._takeScripted();
      return true;
    }
    return false;
  }

  /** Put a face `new FontFace` made among the document's, or take it out.
   *  Whether that changed anything. */
  addFace(id: number, added: boolean): boolean {
    const face = this._scripted.get(id);
    if (!face || face.added === added) return false;
    face.added = added;
    this._takeScripted();
    return true;
  }

  /** The faces as a script left them, and every font it has handed over
   *  registered at once: nothing is left to wait for. A face beside another
   *  may come to be registered under another name, which leaves the ones that
   *  were in to be registered again too. */
  private _takeScripted(): void {
    this.setFaces(this._sheetFaces);
    for (const face of this._faces) {
      if (
        face.script !== undefined &&
        face.state === 'idle' &&
        'bytes' in face.rule.sources[0]
      ) {
        this._load(face);
      }
    }
  }

  /** The bytes as the engine takes them, or the font inside a WOFF2 where
   *  it takes that (`_register`), or null for no font it can set text in. */
  private async _readable(bytes: Uint8Array): Promise<Uint8Array | null> {
    const app = this._app as Parameters<typeof loadFont>[0];
    const opens = (font: Uint8Array): boolean => {
      try {
        return refusal(app, openFont(app, font), this._fallback) === null;
      } catch {
        return false;
      }
    };
    if (!isWoff2(bytes)) return opens(bytes) ? bytes : null;
    const { sfnt, invalid } = await readWoff2(bytes);
    if (invalid) return null;
    const font = sfnt ?? bytes;
    return opens(font) ? font : null;
  }

  /**
   * CSS Font Loading 3's "find the matching font faces" (2.6), by key: in
   * each of `families` the document has faces of, the face CSS matches at
   * `weight`, `italic` and `stretch` (CSS Fonts 4, 5.2) in each of the
   * family's unicode ranges, less those whose range holds no character of
   * `text`. `found` is whether any matched before the ranges were asked.
   */
  match(
    families: readonly string[],
    weight: number,
    italic: boolean,
    stretch: number,
    text: string,
  ): FontMatch {
    const keys = new Map<Face, string>();
    for (const [key, face] of this._keyed()) keys.set(face, key);
    const points = codePoints(text);
    const matched: string[] = [];
    let found = false;
    for (const name of families) {
      const family = this._families.get(name.toLowerCase());
      if (!family) continue;
      for (const group of family.groups) {
        const face = bestFace(group.faces, weight, italic, stretch);
        if (!face) continue;
        found = true;
        const key = keys.get(face)!;
        if (matched.includes(key)) continue;
        if (
          !group.ranges ||
          points.some((p) =>
            group.ranges!.some(([lo, hi]) => p >= lo && p <= hi),
          )
        ) {
          matched.push(key);
        }
      }
    }
    return { keys: matched, found };
  }

  /**
   * Load faces by key, as `FontFace.load()` does (CSS Font Loading 3,
   * 2.1.3): each one's sources tried in order, as a style's wanting it
   * would, and the boxes built again once it is in. Settles with whether
   * each loaded — false for one the document no longer declares.
   */
  load(keys: readonly string[]): Promise<boolean[]> {
    const keyed = this._keyed();
    let arrived = false;
    const each = keys.map((key): boolean | Promise<boolean> => {
      const face = keyed.get(key);
      if (!face || this._destroyed) return false;
      const idle = face.state === 'idle';
      const state = idle ? this._load(face) : face.state;
      if (state === 'ready') {
        if (idle) arrived = true;
        return true;
      }
      if (state === 'failed') return false;
      const pending =
        this._app &&
        registryOf(this._app).pending.get(faceKey(face.name, face.rule));
      return pending ? pending.then(() => face.state === 'ready') : false;
    });
    // one registered before this returned changes the lists at once, as
    // one a style asked for does (`request`)
    if (arrived) {
      this._forget();
      this._changed();
    }
    return Promise.all(each);
  }

  /** Settles once no face of the document is on its way: what
   *  `document.fonts.ready` waits for. */
  settled(): Promise<void> {
    if (!this.loading || this._destroyed) return Promise.resolve();
    return new Promise((resolve) => this._waiting.push(resolve));
  }

  /** The faces by a key each keeps while the sheets declare it as they do:
   *  its family and its rule, and how many declared it so before it. */
  private _keyed(): Map<string, Face> {
    if (this._keys?.declared === this._declared) return this._keys.faces;
    const faces = new Map<string, Face>();
    const seen = new Map<string, number>();
    for (const face of this._faces) {
      const base = `${face.rule.family.toLowerCase()}\u0001${faceSignature(face.rule)}`;
      const n = seen.get(base) ?? 0;
      seen.set(base, n + 1);
      faces.set(`${base}\u0001${n}`, face);
    }
    this._keys = { declared: this._declared, faces };
    return faces;
  }

  destroy(): void {
    this._destroyed = true;
    for (const timer of this._hidden.values()) fontClock.disarm(timer);
    this._hidden.clear();
    this._families.clear();
    this._groups.clear();
    this._forget();
    for (const resolve of this._waiting.splice(0)) resolve();
  }

  /** Every list mapped before this is stale: a face arrived, or the faces
   *  changed. */
  /** Moves wherever what a family comes to may have, for what keeps a
   *  string set in one outside a build (`canvas-text.ts`). */
  generation = 0;

  private _forget(): void {
    this.generation += 1;
    this._memo.clear();
    this._memoFor.clear();
    this._usedIn.clear();
    this._selected.clear();
    this._sources.clear();
    this._settings.clear();
    this._active = null;
    this._spaceless = null;
    this._primaries.clear();
    this._fallbacks.clear();
    this._familyOf.clear();
    this._unscaled.clear();
    this._ranged = null;
    this._rangedIn.clear();
    this._fileHas.clear();
  }

  /**
   * Load the face in a group that best matches a weight, slant and width,
   * passing over the ones that failed. True when one registered before
   * this returned.
   */
  private _pick(
    group: Group,
    weight: number,
    italic: Slant,
    stretch: number,
    angle: number | null = null,
    matched: string | null = null,
  ): boolean {
    for (;;) {
      const face = bestFace(
        group.faces.filter(
          (f) =>
            f.state !== 'failed' &&
            (matched === null || matchedAs(f.rule) === matched),
        ),
        weight,
        italic,
        stretch,
        angle,
      );
      if (!face) return false;
      this._wanted(face);
      if (face.state !== 'idle') return false;
      const outcome = this._load(face);
      if (outcome !== 'failed') return outcome === 'ready';
    }
  }

  /**
   * Count what of the document each group's range holds, for a new text.
   * An append — a stream — only reads what it appended. True when a family's
   * loaded ranges come in another order than they did.
   */
  private _measure(text: string, rescan: boolean): boolean {
    const before = rescan ? '' : this._readyOrder();
    const from =
      !rescan && this._text !== null && text.startsWith(this._text)
        ? this._text.length
        : 0;
    if (from === 0) this._seen.clear();
    const seen = this._seen;
    // a family's first available font is the one whose range has the space
    // (CSS Fonts 4, 5.1), and holds its lines open whether or not a space
    // is drawn: one at a line's start is collapsed out of the text
    if (text) seen.add(0x20);
    const size = seen.size;
    for (let i = from; i < text.length; i += 1) {
      const code = text.charCodeAt(i);
      if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
        const low = text.charCodeAt(i + 1);
        if (low >= 0xdc00 && low <= 0xdfff) {
          seen.add(((code - 0xd800) << 10) + (low - 0xdc00) + 0x10000);
          i += 1;
          continue;
        }
      }
      seen.add(code);
    }
    this._text = text;
    if (seen.size !== size || from === 0) {
      this._points = Uint32Array.from(seen).sort();
      for (const family of this._families.values()) {
        for (const group of family.groups) {
          if (!group.ranges) continue;
          let count = 0;
          for (const [lo, hi] of group.ranges) {
            count += countBetween(this._points, lo, hi);
          }
          // a range the text has reached only now — the Cyrillic further
          // down a streamed page — is asked for with the weights the
          // family was asked at before it was reached
          if (group.coverage <= 0 && count > 0) family.asked.clear();
          group.coverage = count;
        }
      }
    }
    return !rescan && this._readyOrder() !== before;
  }

  /** The loaded groups' names, family by family, in the order `map` puts
   *  them. */
  private _readyOrder(): string {
    let out = '';
    for (const family of this._families.values()) {
      for (const group of orderedGroups(family)) {
        if (group.faces.some(isReady)) out += `${group.name},`;
      }
      out += ';';
    }
    return out;
  }

  /** When a style first asked for each face that has only so long to come
   *  (`SWAP_MS`), and those that came later, by `faceKey`: the document's,
   *  whatever its sheets do to the faces after. */
  private readonly _asked = new Map<string, number>();
  private readonly _late = new Set<string>();

  /** A style wants a face, whose time to come starts then. */
  private _wanted(face: Face): void {
    if (face.state === 'ready' || !(swapMs(face.rule) < Infinity)) return;
    const key = faceKey(face.name, face.rule);
    if (!this._asked.has(key)) this._asked.set(key, fontClock.now());
  }

  /** A face is in: whether text goes over to it. */
  private _arrive(face: Face, registry: Registry): void {
    const key = faceKey(face.name, face.rule);
    const asked = this._asked.get(key);
    if (asked !== undefined && face.state === 'loading') {
      if (fontClock.now() - asked > swapMs(face.rule)) this._late.add(key);
    }
    arrive(face, registry);
    face.late = this._late.has(key);
    if (!face.late) this._arrived.push(face);
  }

  /** A face came to nothing: text that waited for it goes to the best of
   *  the others. */
  private _fail(face: Face): void {
    face.state = 'failed';
    this._failed.push(face);
  }

  /** Load a face, trying its sources in order: registered before this
   *  returned, waiting on the host, or failed with nothing left to try. */
  private _load(face: Face): 'ready' | 'loading' | 'failed' {
    const app = this._app;
    if (!app) {
      face.state = 'failed';
      return 'failed';
    }
    const registry = registryOf(app);
    const key = faceKey(face.name, face.rule);
    const scripted =
      face.script === undefined
        ? this._ruleTold(face)
        : this._scripted.get(face.script);
    const refused = this._refused(face.rule);
    if (registry.ready.has(key) && !refused) {
      this._arrive(face, registry);
      scripted?.started?.();
      scripted?.done(true);
      return 'ready';
    }
    face.state = 'loading';
    const waiting = registry.pending.get(key);
    if (waiting && !refused) {
      scripted?.started?.();
      void waiting.then((ok) => this._settled(face, ok));
      return 'loading';
    }
    let settle!: (ok: boolean) => void;
    registry.pending.set(
      key,
      new Promise<boolean>((resolve) => (settle = resolve)),
    );
    const finish = (ok: boolean): void => {
      registry.pending.delete(key);
      if (ok) registry.ready.add(key);
      settle(ok);
    };

    const sources = face.rule.sources.filter(
      (s) =>
        'local' in s ||
        'bytes' in s ||
        s.format === null ||
        READABLE.has(s.format),
    );
    let i = 0;
    let sync = true;
    /** Ask for the next source. `'ready'` registered it, `'waiting'` is
     *  waiting on the host, `'none'` has no source left. */
    const next = (): 'ready' | 'waiting' | 'none' => {
      while (i < sources.length) {
        const source = sources[i++];
        if ('local' in source) {
          // nothing to ask the host for, and nothing to wait on
          const family = this._destroyed
            ? null
            : localFamily(app, source.local, face.rule);
          if (family === null) continue;
          registry.locals.set(key, family);
          finish(true);
          if (sync) {
            this._arrive(face, registry);
          } else this._settled(face, true);
          return 'ready';
        }
        if ('bytes' in source) {
          const result = { kind: 'font' as const, bytes: source.bytes };
          const registered = this._register(face, result, face.rule.family);
          if (isPromise(registered)) {
            registered.then(after, () => after(false));
            return 'waiting';
          }
          if (!registered) continue;
          finish(true);
          if (sync) {
            this._arrive(face, registry);
          } else this._settled(face, true);
          return 'ready';
        }
        let answer: ReturnType<Ask>;
        try {
          answer = this._ask({
            url: source.url,
            kind: 'font',
            element: face.element,
          });
        } catch {
          continue;
        }
        if (isPromise(answer)) {
          answer
            .then((result) => this._register(face, result, source.url))
            .then(after, () => after(false));
          return 'waiting';
        }
        const registered = this._register(face, answer, source.url);
        if (isPromise(registered)) {
          // a WOFF2 being handed over as the font inside it
          registered.then(after, () => after(false));
          return 'waiting';
        }
        if (registered) {
          finish(true);
          if (sync) {
            this._arrive(face, registry);
          } else this._settled(face, true);
          return 'ready';
        }
      }
      return 'none';
    };
    const after = (registered: boolean): void => {
      if (registered) {
        finish(true);
        this._settled(face, true);
      } else if (next() === 'none') {
        finish(false);
        this._settled(face, false);
      }
    };
    // a face a page's script made hears that its load started, and what
    // came of one that settled before this returns, as one that settles
    // later hears it from `_settled`
    scripted?.started?.();
    const outcome = next();
    sync = false;
    if (outcome === 'none') {
      finish(false);
      this._fail(face);
      scripted?.done(false);
      return 'failed';
    }
    if (outcome === 'ready') scripted?.done(true);
    return outcome === 'ready' ? 'ready' : 'loading';
  }

  /**
   * Register a face's bytes under its name. False when the host
   * declined, or the font manager could not read them — a file that is not
   * a font — or read them and cannot set text in them (`refusal`), and the
   * next source is tried.
   *
   * A WOFF2 is handed over as the font inside it (`woff2.ts`), and the
   * answer is then a promise: CoreText reads no such container, so
   * react-x11's `loadFont` refuses every one on macOS, and an ntk whose
   * fontkit cuts no instance out of one cuts it out of the sfnt. One that
   * breaks the format's rules is refused here, as a browser refuses it, and
   * one this rebuilds no sfnt for is offered as the web served it.
   */
  private _register(
    face: Face,
    result: ResourceResult | null,
    url: string,
  ): boolean | Promise<boolean> {
    // registered already, by a document whose policies let it: this one's
    // was asked for to be held to its own (`_load`), and came or did not
    if (this._app) {
      const { ready } = registryOf(this._app);
      if (ready.has(faceKey(face.name, face.rule))) {
        return result?.kind === 'font';
      }
    }
    if (this._destroyed || !this._app || result?.kind !== 'font') return false;
    if (!isWoff2(result.bytes)) {
      const refused = this._set(face, result.bytes);
      return refused === null || this._declined(url, refused);
    }
    const bytes = result.bytes;
    return readWoff2(bytes).then(({ sfnt, invalid }) => {
      if (this._destroyed || !this._app) return false;
      if (invalid) {
        return this._declined(url, 'the file breaks WOFF 2.0 rules');
      }
      const refused = this._set(face, sfnt ?? bytes);
      return refused === null || this._declined(url, refused);
    });
  }

  /** Hand a font file to the font manager, under a face's name.
   *  Null when it registered; otherwise why the engine cannot set text in
   *  it (`refusal`), or `''` for bytes it could not read at all. */
  private _set(face: Face, bytes: Uint8Array): string | null {
    const { weight, style } = face.rule;
    const app = this._app as Parameters<typeof loadFont>[0];
    try {
      // `loadFont` opens the file first too, and finds this one opened
      const opened: OpenedFace = openFont(app, bytes);
      const refused = refusal(app, opened, this._fallback);
      if (refused !== null) return refused;
      loadFont(app, bytes, {
        family: face.name,
        // a range is registered at the weight nearest regular in it: the
        // font manager picks among a group's faces by distance from one
        // weight, and a variable face is then set at the weight asked for
        weight: Math.max(weight[0], Math.min(400, weight[1])),
        style,
      });
      const wght = opened.variationAxes?.wght;
      const wdth = opened.variationAxes?.wdth;
      const slnt = opened.variationAxes?.slnt;
      const ital = opened.variationAxes?.ital;
      const axes: FileAxes = {
        wght: wght && wght.min < wght.max ? [wght.min, wght.max] : null,
        wdth:
          wdth && wdth.min < wdth.max
            ? [wdth.min, wdth.default, wdth.max]
            : null,
        slnt: slnt && slnt.min < slnt.max ? [slnt.min, slnt.max] : null,
        ital: !!ital && ital.min < ital.max,
      };
      if (axes.wght || axes.wdth || axes.slnt || axes.ital) {
        registryOf(this._app!).axes.set(faceKey(face.name, face.rule), axes);
      }
      return null;
    } catch {
      return '';
    }
  }

  /** A source did not register, and the one the engine refused is said. */
  private _declined(url: string, why: string): false {
    if (why && this._app) warnRefused(registryOf(this._app), url, why);
    return false;
  }

  /** A face arrived, or will not. Either way the boxes are built again: an
   *  arrival changes the lists, and a failure has the next face asked for,
   *  by a family that has to be asked again to ask it. */
  /** Whether the document declares a family of its own. */
  get any(): boolean {
    return this._families.size > 0;
  }

  /** Whether a face is on its way: asked for, and not yet registered or
   *  given up on (`HtmlViewNode`'s `onLoaded`). */
  get loading(): boolean {
    return this._faces.some((face) => face.state === 'loading');
  }

  private _settled(face: Face, ok: boolean): void {
    if (this._destroyed) return;
    if (ok && this._app) this._arrive(face, registryOf(this._app));
    else this._fail(face);
    if (!ok) face.family.asked.clear();
    if (face.script !== undefined) this._scripted.get(face.script)?.done(ok);
    else this._ruleTold(face)?.done(ok);
    this._forget();
    this._changed();
    if (!this.loading) for (const resolve of this._waiting.splice(0)) resolve();
  }
}

/** A face of the document's, as `document.fonts` hands it to a page
 *  (`WebFonts.faces`). */
export interface DocumentFontFace {
  /** What it is asked for by (`WebFonts.load`), which it keeps while the
   *  document declares it as it does. */
  key: string;
  family: string;
  style: string;
  weight: string;
  stretch: string;
  unicodeRange: string;
  /** The rule's other descriptors, as `FontFace`'s attributes serialize
   *  them, their initial values where it says none. */
  display: string;
  featureSettings: string;
  variationSettings: string;
  sizeAdjust: string;
  ascentOverride: string;
  descentOverride: string;
  lineGapOverride: string;
  status: 'unloaded' | 'loading' | 'loaded' | 'error';
  /** The `FontFace` a page's script made it with, by the number it has. */
  script?: number;
}

/** The faces a `font` matches (`WebFonts.match`). */
export interface FontMatch {
  keys: string[];
  found: boolean;
}

const STATUS: Readonly<Record<Face['state'], DocumentFontFace['status']>> = {
  idle: 'unloaded',
  loading: 'loading',
  ready: 'loaded',
  failed: 'error',
};

/** A descriptor's range as `FontFace` serializes it: one value where both
 *  ends are one. */
/** A matching descriptor as a rule wrote it, serialized as `FontFace`'s
 *  attribute is: its bounds in the order written. */
function writtenAs(name: string, value: string | undefined): string | null {
  if (value === undefined) return null;
  return faceDescriptor(name, value) ?? null;
}

function spanText([lo, hi]: [number, number], unit: string): string {
  return lo === hi ? `${lo}${unit}` : `${lo}${unit} ${hi}${unit}`;
}

/** A `unicode-range` entry as `FontFace.unicodeRange` serializes it. */
function rangeText(lo: number, hi: number): string {
  const hex = (n: number) => n.toString(16).toUpperCase();
  return lo === hi ? `U+${hex(lo)}` : `U+${hex(lo)}-${hex(hi)}`;
}

/** A string's code points. */
function codePoints(text: string): number[] {
  const out: number[] = [];
  for (const ch of text) out.push(ch.codePointAt(0)!);
  return out;
}

/** How long a rule's face may take to come (`SWAP_MS`). */
function swapMs(rule: FontFaceRule): number {
  const display = rule.written?.display?.trim().toLowerCase();
  return (display && SWAP_MS[display]) || Infinity;
}

/** A rule's block period (`BLOCK_MS`). */
function blockMs(rule: FontFaceRule): number {
  const display = rule.written?.display?.trim().toLowerCase();
  return (display ? BLOCK_MS[display] : undefined) ?? BLOCK_MS.auto;
}

/** A registered face is the document's to use: what the connection knows
 *  of it — the family a `local()` came to, the axes its file has — is the
 *  face's. */
function arrive(face: Face, registry: Registry): void {
  const key = faceKey(face.name, face.rule);
  const axes = registry.axes.get(key);
  face.state = 'ready';
  face.local = registry.locals.get(key) ?? null;
  face.wght = axes?.wght ?? null;
  face.wdth = axes?.wdth ?? null;
  face.slnt = axes?.slnt ?? null;
  face.ital = axes?.ital ?? false;
}

/** How text in a family list is set (`WebFonts.setting`): the list it is
 *  handed to the engine as, the point on its face's axes, as an engine
 *  takes one with a run — its `variations` — or null for none, and the
 *  size and the line metrics its rule gives it, or null or absent for its
 *  own. */
export interface FaceSetting {
  family: string;
  variations: Variations | null;
  metrics?: FaceMetrics | null;
  /** The features the face's rule sets text with (`font-feature-settings`
   *  in `@font-face`), which a run's own go over (`axes.ts`). */
  features?: Readonly<Record<string, number>> | null;
}

/**
 * What a `@font-face` rule says of its face's size and lines (CSS Fonts 5,
 * 4.11, 4.12): `size-adjust`, what the face is drawn at for a size — its
 * glyphs, its advances and its metrics, overridden ones too — and the
 * ascent, the descent and the line gap, each a fraction of the size in the
 * place of the face's own, or null for its own.
 */
export interface FaceMetrics {
  scale: number;
  ascent: number | null;
  descent: number | null;
  lineGap: number | null;
}

/** One object a rule: what keys a face's setting keeps it by identity. */
const FACE_METRICS = new WeakMap<FontFaceRule, FaceMetrics | null>();

/** A rule's size and line metrics, or null where it gives the face its
 *  own. */
export function metricsOf(rule: FontFaceRule): FaceMetrics | null {
  let metrics = FACE_METRICS.get(rule);
  if (metrics === undefined) {
    const scale = rule.sizeAdjust ?? 1;
    metrics =
      scale !== 1 ||
      rule.ascentOverride !== undefined ||
      rule.descentOverride !== undefined ||
      rule.lineGapOverride !== undefined
        ? {
            scale,
            ascent: rule.ascentOverride ?? null,
            descent: rule.descentOverride ?? null,
            lineGap: rule.lineGapOverride ?? null,
          }
        : null;
    FACE_METRICS.set(rule, metrics);
  }
  return metrics;
}

/** A point on a face's weight and width axes. */
export type Variations = Readonly<Record<string, number>>;

/** One object a point: ntk tells two runs' variations apart by identity,
 *  and would set two runs at one weight as two. */
const POINTS = new Map<string, Variations>();

/** Where on its axes a face is set at a weight and a width, or null where
 *  neither axis is the document's to move. */
export function variationsOf(
  face: Face,
  weight: number,
  stretch: number,
  italic: boolean | Slant = false,
  angle: number | null = null,
  emboldens = true,
): Variations | null {
  const range = ranged(face);
  const wght =
    range && !(emboldens && emboldened(face, weight))
      ? Math.max(range[0], Math.min(weight, range[1]))
      : undefined;
  let wdth: number | undefined;
  if (face.wdth) {
    const [least, initial, most] = face.wdth;
    const [lo, hi] = face.rule.stretch ?? [least, most];
    const value = Math.max(
      least,
      Math.min(Math.max(lo, Math.min(stretch, hi)), most),
    );
    if (value !== initial) wdth = value;
  }
  const { slnt, ital } = slantAxes(face, italic, angle);
  // and over what the style sets, the point the face's rule names (CSS
  // Fonts 4, 7.2), which a page's own `font-variation-settings` goes over
  const own = face.rule.variations;
  if (
    wght === undefined &&
    wdth === undefined &&
    slnt === undefined &&
    ital === undefined &&
    !own
  ) {
    return null;
  }
  const made: Record<string, number> = {};
  if (wght !== undefined) made.wght = wght;
  if (wdth !== undefined) made.wdth = wdth;
  if (slnt !== undefined) made.slnt = slnt;
  if (ital !== undefined) made.ital = ital;
  if (own) Object.assign(made, own);
  const key = Object.keys(made)
    .sort()
    .map((tag) => `${tag}=${made[tag]}`)
    .join(',');
  let point = POINTS.get(key);
  if (!point) {
    point = Object.freeze(made) as Variations;
    POINTS.set(key, point);
  }
  return point;
}

/** The angle an `oblique` with none says (CSS Fonts 4, 2.4). */
const OBLIQUE = 14;

/**
 * Where a face's `slnt` and `ital` axes are set for a slant (CSS Fonts 4,
 * 7.2): an italic sets `ital` at 1 where the file has the axis, and is
 * otherwise an oblique of 14deg; an oblique's angle is held to what the
 * face's rule declares, then to the file's axis, and `slnt` is its
 * negation, since the axis runs the other way. An upright is an oblique
 * of 0deg: nothing where the face's rule declares it, which the file's
 * defaults draw, and the nearest angle it declares where an upright fell
 * to an oblique face (`slantDistance`), as an engine holds the slope it
 * asks for to the face's range (WPT's matching/fixed-stretch-style-over-
 * weight).
 */
function slantAxes(
  face: Face,
  italic: boolean | Slant,
  angle: number | null,
): { slnt?: number; ital?: number } {
  const slanted =
    italic === true ||
    italic === 'italic' ||
    italic === 'italic-only' ||
    italic === 'oblique';
  if (!slanted) {
    const range = face.slnt ? obliqueRange(face.rule.written?.style) : null;
    if (!range || (range[0] <= 0 && 0 <= range[1])) return {};
    const held = range[0] > 0 ? range[0] : range[1];
    const [least, most] = face.slnt!;
    return { slnt: Math.max(least, Math.min(-held, most)) };
  }
  const oblique = italic === 'oblique';
  if (!oblique && face.ital) return { ital: 1 };
  if (!face.slnt) return {};
  const asked = oblique ? (angle ?? OBLIQUE) : OBLIQUE;
  const range = obliqueRange(face.rule.written?.style);
  const held = range ? Math.max(range[0], Math.min(asked, range[1])) : asked;
  const [least, most] = face.slnt;
  // an oblique is no italic, whatever the file is by default
  const ital = oblique && face.ital ? { ital: 0 } : null;
  return { slnt: Math.max(least, Math.min(-held, most)), ...ital };
}

/** The angles a `@font-face`'s `font-style` declares an oblique face for,
 *  least first, or null for any its file has: `auto`, or none written. */
function obliqueRange(written: string | undefined): [number, number] | null {
  const words = (written ?? '').trim().toLowerCase().split(/\s+/);
  if (words[0] === 'normal') return [0, 0];
  if (words[0] !== 'oblique') return null;
  if (words.length === 1) return [OBLIQUE, OBLIQUE];
  const angles = words.slice(1).map(degrees);
  if (angles.some((a) => a === null)) return null;
  const [a, b = a] = angles as number[];
  return a <= b ? [a, b] : [b, a];
}

/** An angle in degrees, or null for none. */
function degrees(word: string): number | null {
  const m = /^(-?[\d.]+(?:e-?\d+)?)(deg|grad|rad|turn)?$/.exec(word);
  if (!m) return null;
  const n = Number(m[1]);
  if (!Number.isFinite(n)) return null;
  switch (m[2]) {
    case 'grad':
      return (n * 360) / 400;
    case 'rad':
      return (n * 180) / Math.PI;
    case 'turn':
      return n * 360;
    default:
      return n;
  }
}

/** A family list with `name` first, and the rest of it as it was. */
function leading(name: string, list: string): string {
  const rest = list
    .split(',')
    .map((n) => n.trim())
    .filter((n) => n && n !== name);
  return [name, ...rest].join(', ');
}

/** The names a group's ready faces are registered under, the width nearest
 *  the normal one first (`bestFace`), and none of the system's. */
function namesOf(ready: Face[]): string[] {
  const names: string[] = [];
  const own = ready.filter((f) => f.local === null);
  for (;;) {
    const face = bestFace(
      own.filter((f) => !names.includes(f.name)),
      400,
      false,
      100,
    );
    if (!face) return names;
    names.push(face.name);
  }
}

/** What tells a face's width from another's in a group, as written: the
 *  faces of one key are registered under one name. */
function widthKey(rule: FontFaceRule): string {
  return rule.stretch ? rule.stretch.join('-') : 'auto';
}

/** The weights a loaded face's axis is set within: the range its rule
 *  declares — a single weight a range of one — inside the one its file
 *  has. Null for a face with no axis, or none of it in that range. */
function ranged(face: Face): [number, number] | null {
  if (!isReady(face) || !face.wght) return null;
  // a rule that names no weight is `auto`: every weight its file has
  if (face.rule.weightUnset) return face.wght;
  const lo = Math.max(face.rule.weight[0], face.wght[0]);
  const hi = Math.min(face.rule.weight[1], face.wght[1]);
  return lo <= hi ? [lo, hi] : null;
}

/** The least weight a browser sets text bold at, by emboldening a face
 *  that has nothing that heavy (Blink's `BoldThreshold()`). */
const BOLD = 600;

/**
 * Whether a face declared at one weight is asked for a bold it does not
 * have, which a browser draws by emboldening the face's outlines (CSS Fonts
 * 4, `font-synthesis-weight`). No engine here emboldens, and ntk, left
 * alone, sets the face's axis at the style's weight — the nearest it comes —
 * so the weight is left to the engine there.
 */
function emboldened(face: Face, weight: number): boolean {
  // a face of `auto` weight has every weight its file has
  if (face.rule.weightUnset && face.wght) return false;
  const [lo, hi] = face.rule.weight;
  return lo === hi && hi < BOLD && weight >= BOLD;
}

/** The slice of an opened face `refusal` reads: react-x11's `Font`. */
interface OpenedFace {
  variationAxes?: Record<string, { min: number; default: number; max: number }>;
  variation?(settings: Record<string, number>): unknown;
  /** A glyph's outline, which an engine that draws through it fills. */
  outline?(glyph: number, size: number): unknown;
}

/** The axes a style moves without naming one: ntk sets `wght` from the
 *  weight and `opsz` from the size (its `docs/fonts.md`), the document sets
 *  `wdth` from the width and `slnt` and `ital` from the slant (`setting`).
 *  A face with none of them is set as
 *  its file has it, whatever else varies in it but for what a page's
 *  `font-variation-settings` names, which a run hands over itself
 *  (`runFor`, `axes.ts`). */
const DRIVEN_AXES = ['wght', 'wdth', 'opsz', 'slnt', 'ital'];

/**
 * Why the text engine cannot set text in an opened face, or null when it
 * can: the face is asked for the instance a layout will ask it for, at the
 * far end of each axis a style moves, and the answer is the engine's own.
 * What it cost unasked was the document: ntk instantiates inside `match`,
 * so the throw came out of the first layout in the family, at whatever
 * weight was not the file's default.
 *
 * And a face of CFF outlines is asked for one glyph's, since they are all in
 * one table: where fontkit cannot decode it, as a small CJK subset fontTools
 * wrote is, every glyph throws as it is drawn, out of the document's paint.
 *
 * Only an engine that draws through the face is asked. CoreText and
 * DirectWrite move an axis themselves, and the face react-x11 opens there
 * is fontkit's, for an application to read: what it cannot do says nothing
 * about what they draw.
 */
export function refusal(
  app: object,
  font: OpenedFace,
  family: string,
): string | null {
  const unread = outlinesUnread(font);
  if (unread !== null && instantiates(app, family)) return unread;
  const axes = font.variationAxes;
  if (!axes || typeof font.variation !== 'function') return null;
  const settings: Record<string, number> = {};
  for (const tag of DRIVEN_AXES) {
    const axis = axes[tag];
    if (!axis) continue;
    const far = axis.max !== axis.default ? axis.max : axis.min;
    if (far !== axis.default) settings[tag] = far;
  }
  if (!Object.keys(settings).length) return null;
  try {
    font.variation(settings);
    return null;
  } catch (error) {
    return instantiates(app, family)
      ? String((error as Error)?.message ?? error)
      : null;
  }
}

/** Why no glyph of a face of CFF outlines can be drawn, or null where its
 *  first can, or its outlines are of another kind. */
function outlinesUnread(font: OpenedFace): string | null {
  if (typeof font.outline !== 'function') return null;
  if (!hasTable(font, 'CFF ') && !hasTable(font, 'CFF2')) return null;
  try {
    font.outline(0, 16);
    return null;
  } catch (error) {
    return String((error as Error)?.message ?? error);
  }
}

/** Whether the engine's faces are cut into instances as an opened one is:
 *  the face it matches a family with has `variation`, as ntk's has and a
 *  CoreText or DirectWrite one has not. An engine that cannot say — no
 *  family to match — is taken to, since what is at stake is the document. */
function instantiates(app: object, family: string): boolean {
  try {
    const fonts = (app as { fonts?: { match?(family: string): unknown } })
      .fonts;
    const face = fonts?.match?.(family) as OpenedFace | null | undefined;
    return !face || typeof face.variation === 'function';
  } catch {
    return true;
  }
}

/** Said once a connection, in development: a page set in its fallback
 *  family looks like a font that never loaded, and this says it did. */
function warnRefused(registry: Registry, url: string, why: string): void {
  if (registry.warned) return;
  registry.warned = true;
  const g = globalThis as {
    process?: { env?: Record<string, string | undefined> };
    console?: { warn(message: string): void };
  };
  if (g.process?.env?.NODE_ENV === 'production') return;
  g.console?.warn(
    `@react-x11/components: <Html> loaded the font at ${url} and the text ` +
      'engine cannot set text in it, so its family is left out and the text ' +
      'is set in the next one — as it is for every face the engine refuses. ' +
      `A variable font served as WOFF2 is the usual cause.\n${why}`,
  );
}

/** A face's identity within a registered name. */
function faceKey(name: string, rule: FontFaceRule): string {
  return `${name}\u0000${faceSignature(rule)}`;
}

/** A number for each font a page handed over, which a signature names it
 *  by: the bytes are no string to compare. */
const FONT_SERIALS = new WeakMap<Uint8Array, number>();
let fontSerial = 0;
function serialOf(bytes: Uint8Array): number {
  let serial = FONT_SERIALS.get(bytes);
  if (serial === undefined) {
    serial = fontSerial += 1;
    FONT_SERIALS.set(bytes, serial);
  }
  return serial;
}

function faceSignature(rule: FontFaceRule): string {
  const range = rangeKey(rule.unicodeRange);
  const sources = rule.sources.map((s) =>
    'local' in s
      ? `local(${s.local})`
      : 'bytes' in s
        ? `bytes(${serialOf(s.bytes)})`
        : s.url,
  );
  return `${sources.join(' ')}@${rule.weight.join('-')}${slantKey(rule)}~${widthKey(rule)}#${range}`;
}

/** What is asked of a font manager to find a `local()`: a match, and the
 *  names of the face it answers with. Both engines' faces carry them. */
interface FontLookup {
  match?(
    family: string,
    opts: { weight: number; style: string },
  ): {
    familyName?: string;
    postscriptName?: string;
    hasGlyph?(point: number): boolean;
  } | null;
}

/**
 * The family of the face a `local()` names, or null when the system has no
 * such face and the next source is tried.
 *
 * CSS Fonts 4 (4.3.1) has the name be one face's — its full name or its
 * PostScript name, never a family's, and never a platform's substitute for
 * it. A font manager has no lookup by either: it takes a family and answers
 * with its best guess, which for a name nobody has is some other font. So
 * the name is matched as a family, at the weight and slant the rule declares
 * its face to have, and the answer counts only when the face that comes back
 * says it is the one asked for: by its family, which is the full name of a
 * family's regular face and how `local()` is nearly always spelled
 * (`local(Arial)`), or by its PostScript name, where an engine finds a face
 * by one. A full name with a style in it (`local(Arial Bold)`) is no family,
 * and is not found.
 *
 * What comes back is the family and not the face: the list names it, and
 * the engine picks among its faces by the weight and slant of the text, as
 * it does for any family. Bold text in a family declared as the one face
 * `local(Arial)` is set in Arial's bold, where a browser emboldens the
 * regular.
 */
function localFamily(
  app: object,
  name: string,
  rule: FontFaceRule,
): string | null {
  const fonts = (app as { fonts?: FontLookup }).fonts;
  if (typeof fonts?.match !== 'function') return null;
  const [lo, hi] = rule.weight;
  try {
    const face = fonts.match(name, {
      weight: Math.max(lo, Math.min(400, hi)),
      style: rule.style,
    });
    const family = face?.familyName;
    if (!family) return null;
    const want = name.toLowerCase();
    return family.toLowerCase() === want ||
      face.postscriptName?.toLowerCase() === want
      ? family
      : null;
  } catch {
    // no fontconfig, or a name it could not read: not found
    return null;
  }
}

/** A family of a list that has a `unicode-range`: its ranges, in order
 *  (`inOrder`), and whether its file has a character. */
interface RangedFamily {
  ranges: [number, number][];
  has(point: number): boolean;
  /** Whether the family is the name before this one, which this one only
   *  marks (`WebFonts._rangedAt`): the two go together. */
  alias: boolean;
}

/** What `forText` knows of a list with such families in it. */
interface RangedList {
  list: string;
  names: string[];
  /** Each name's family, null where it has no range. */
  ranged: (RangedFamily | null)[];
  /** A character → the families that are no faces for it though their
   *  files have it, as the indexes of `ranged`: `"0,2,"`. */
  left: Map<number, string>;
  /** Such a key → the list without them. */
  without: Map<string, string>;
}

/** Ranges from the lowest up, with those that meet made one: what `within`
 *  searches. */
function inOrder(ranges: [number, number][]): [number, number][] {
  const sorted = ranges.slice().sort((a, b) => a[0] - b[0]);
  const out: [number, number][] = [];
  for (const [lo, hi] of sorted) {
    const last = out[out.length - 1];
    if (last && lo <= last[1] + 1) last[1] = Math.max(last[1], hi);
    else out.push([lo, hi]);
  }
  return out;
}

/** Whether a character is in one of the ranges, which are in order
 *  (`inOrder`): a subset of a CJK family is some hundred of them. */
function within(ranges: [number, number][], point: number): boolean {
  let lo = 0;
  let hi = ranges.length - 1;
  if (hi < 0 || point < ranges[0][0] || point > ranges[hi][1]) return false;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (point < ranges[mid][0]) hi = mid - 1;
    else if (point > ranges[mid][1]) lo = mid + 1;
    else return true;
  }
  return false;
}

const FOLLOWER = /[\p{M}\p{Cf}]/u;

/** Whether a character goes with the one before it and chooses no font: a
 *  combining mark, or a format character such as a joiner, a soft hyphen
 *  or a bidi control. */
function isFollower(point: number): boolean {
  return (
    (point === 0xad || point >= 0x300) &&
    FOLLOWER.test(String.fromCodePoint(point))
  );
}

/**
 * The list for a piece of a text whose characters leave out the families a
 * key names. A piece with a follower in it leaves out as well each family
 * whose range holds none of the piece's other characters and whose file
 * has one of its followers: the engine would set the follower in it, apart
 * from what it follows.
 */
function listWithout(
  known: RangedList,
  key: string,
  follows: boolean,
  text: string,
  start: number,
  end: number,
): string {
  let left = key;
  if (follows) {
    const gone = new Set(key.split(','));
    left = '';
    for (let i = 0; i < known.ranged.length; i += 1) {
      const family = known.ranged[i];
      if (!family) continue;
      if (gone.has(`${i}`) || setsFollowerAlone(family, text, start, end)) {
        left += `${i},`;
      }
    }
  }
  if (!left) return known.list;
  let out = known.without.get(left);
  if (out === undefined) {
    const gone = new Set(left.split(','));
    // a `local()` face's family goes with the name that marks it
    known.ranged.forEach((family, i) => {
      if (family?.alias && gone.has(`${i}`)) gone.add(`${i - 1}`);
    });
    const kept = known.names.filter((_, i) => !gone.has(`${i}`));
    // every family left it out: the list as it is, for the engine to fall
    // back from
    out = kept.length ? kept.join(', ') : known.list;
    known.without.set(left, out);
  }
  return out;
}

/** Whether a family's range holds no character of a piece but followers,
 *  and its file has one of them. */
function setsFollowerAlone(
  family: RangedFamily,
  text: string,
  start: number,
  end: number,
): boolean {
  let sets = false;
  for (let at = start; at < end;) {
    const point = text.codePointAt(at)!;
    at += point > 0xffff ? 2 : 1;
    const held = within(family.ranges, point);
    if (!isFollower(point)) {
      if (held) return false;
    } else if (held || family.has(point)) {
      sets = true;
    }
  }
  return sets;
}

/** Whether a face has loaded and sets text. */
const isReady = (face: Face): boolean =>
  face.state === 'ready' && face.late !== true;

/**
 * How long after a style first asks for a face its `font-display` lets the
 * text it is for go over to it, in milliseconds (CSS Fonts 4, 4.9.1):
 * `optional` has a block period of a tenth of a second and no swap period,
 * and `fallback` one of three seconds after it. One that comes later is in
 * the store for the next document that asks, and this one keeps the family it
 * has been read in. The others swap whenever they come.
 */
const SWAP_MS: Readonly<Record<string, number>> = {
  optional: 100,
  fallback: 3100,
};

/**
 * How long a face may be on its way before the text waiting on it is drawn in
 * the next family, by its `font-display` (CSS Fonts 4, 4.9.1): the block
 * period, in which that text takes its room and draws nothing. `auto`, which
 * a rule with no descriptor is, is `block`, as every browser has it.
 */
const BLOCK_MS: Readonly<Record<string, number>> = {
  auto: 3000,
  block: 3000,
  fallback: 100,
  optional: 100,
  swap: 0,
};

/** A name no face and no system has, at the end of a list whose text is to
 *  draw nothing (`runFor`). Never first, where an engine would answer it with
 *  a guess. */
export const HIDDEN_FAMILY = 'html webfont-hidden';

/** A mapped list without the name that hides its text: what a canvas and a
 *  drawing, which draw no run of the document's, are handed. */
const unhidden = (list: string): string =>
  list.endsWith(HIDDEN_FAMILY)
    ? list.slice(0, -HIDDEN_FAMILY.length - 2)
    : list;

/** The clock a face's arrival is timed by, which a test holds. Through
 *  `globalThis`, and unref'd, as `owedClock` is. */
export const fontClock = {
  now: (): number => performance.now(),
  arm(step: () => void, ms: number): unknown {
    const handle = timers.setTimeout?.(step, ms) ?? null;
    (handle as { unref?(): void } | null)?.unref?.();
    return handle;
  },
  disarm(handle: unknown): void {
    timers.clearTimeout?.(handle);
  },
};

const timers = globalThis as {
  setTimeout?(fn: () => void, ms: number): unknown;
  clearTimeout?(id: unknown): void;
};

/** Whether a group's faces are for the space among their characters: no
 *  `unicode-range` at all, or one U+0020 is in. */
function holdsSpace(group: Group): boolean {
  return (
    !group.ranges || group.ranges.some(([lo, hi]) => lo <= 0x20 && hi >= 0x20)
  );
}

function rangeKey(ranges: [number, number][] | null): string {
  return ranges ? ranges.map(([a, b]) => `${a}-${b}`).join(',') : '*';
}

/** A family's groups, the one holding the most of the document first. */
function orderedGroups(family: Family): Group[] {
  if (family.groups.length < 2) return family.groups;
  return [...family.groups].sort(
    (a, b) => b.coverage - a.coverage || a.order - b.order,
  );
}

/**
 * The face CSS Fonts 4 (5.2) matches a width, weight and slant with: the
 * width first, inside the face's range or the nearest outside it in the
 * direction the spec prefers — narrower at or below normal, wider above it
 * — then the slant, then a weight inside the face's range, then the
 * nearest outside it in the direction the spec prefers — lighter below
 * 400, heavier above 500, and between them up to 500 before down. A face
 * whose width is `auto` is matched as a normal one (4.4).
 */
/** What CSS matches a face by: its widths, its slant and its weights. */
function matchedAs(rule: FontFaceRule): string {
  return `${rule.stretch?.join('-') ?? 'auto'}|${rule.style}|${
    rule.oblique ? slantKey(rule) : ''
  }|${rule.weight.join('-')}`;
}

export function bestFace<T extends { rule: FontFaceRule }>(
  faces: T[],
  weight: number,
  italic: boolean | Slant,
  stretch = 100,
  /** An oblique's angle, in degrees, where the slant is one: 14 where it
   *  says none. */
  angle: number | null = null,
): T | null {
  const slant: Slant =
    italic === true ? 'italic' : italic === false ? 'normal' : italic;
  let best: T | null = null;
  let bestWidth: [number, number] = [Infinity, Infinity];
  let bestSlant: [number, number] = [Infinity, Infinity];
  let bestWeight = Infinity;
  for (const face of faces) {
    const width = widthDistance(stretch, face.rule.stretch ?? NORMAL);
    const nearer = width[0] - bestWidth[0] || width[1] - bestWidth[1];
    if (nearer > 0) continue;
    const slanted = slantDistance(face.rule, slant, angle);
    const closer =
      nearer || slanted[0] - bestSlant[0] || slanted[1] - bestSlant[1];
    if (closer > 0) continue;
    const heavier = weightDistance(weight, face.rule.weight);
    if (closer < 0 || heavier < bestWeight) {
      best = face;
      bestWidth = width;
      bestSlant = slanted;
      bestWeight = heavier;
    }
  }
  return best;
}

const NORMAL: [number, number] = [100, 100];

/** What a style asks of a family's faces: its weight, slant and width, and
 *  the angle of an oblique, which picks among oblique faces. */
function wantOf(style: ComputedStyle): string {
  const slant = slantOf(style);
  const angle = slant === 'oblique' ? (style.fontStyleAngle ?? '') : '';
  return `${style.fontWeight}|${slant}|${style.fontStretch}|${angle}`;
}

/** The face of `faces` that is matched for it. */
function matchWant(faces: Face[], want: string): Face | null {
  const [weight, slant, stretch, angle] = want.split('|');
  return bestFace(
    faces,
    Number(weight),
    slant as Slant,
    Number(stretch),
    angle ? Number(angle) : null,
  );
}

/** Whether a face is one of its family's to match: not one that failed. */
function present(face: Face): boolean {
  return face.state !== 'failed';
}

/** What a face's block period is kept by, whatever its sheets do to the
 *  face after. */
function blockKey(name: string, face: Face): string {
  return `${name}\u0001${matchedAs(face.rule)}`;
}

/**
 * How text is slanted, as matching a face goes by it: `font-style`, and for
 * an italic whether `font-synthesis-style: oblique-only` keeps it off an
 * oblique face (csswg-drafts#9390). An engine knows only upright and
 * slanted, which is what a run's `style` says; the rest is the document's.
 */
export type Slant = 'normal' | 'italic' | 'oblique' | 'italic-only';

/** The slant a style's text is set at. */
export function slantOf(style: ComputedStyle): Slant {
  if (style.fontStyle === 'normal') return 'normal';
  if (style.fontStyle === 'oblique') return 'oblique';
  return style.passiveInherited['font-synthesis-style'] === 'oblique-only'
    ? 'italic-only'
    : 'italic';
}

/** What tells a face's slant from another's: its kind, and the angles of an
 *  oblique, since an engine tells two obliques under one name apart by the
 *  order they came in. */
function slantKey(rule: FontFaceRule): string {
  const kind = slantKind(rule);
  return kind === 'oblique' ? `oblique ${angleRange(rule).join('-')}` : kind;
}

/** What a face's rule declares it: upright, italic or oblique. */
function slantKind(rule: FontFaceRule): 'normal' | 'italic' | 'oblique' {
  return rule.style === 'normal'
    ? 'normal'
    : rule.oblique
      ? 'oblique'
      : 'italic';
}

/**
 * Where a face's slant comes in the order CSS tries slants in for the one
 * asked (CSS Fonts 4, 5.2): a tier, and within it how far the face's angles
 * are from the one asked, the nearest first. An upright face is an oblique
 * of 0deg, so an oblique falls back through the smaller angles to the
 * upright before any italic face (csswg-drafts#9389, WPT's
 * italic-oblique-fallback), and an upright through the oblique faces
 * before the italic ones.
 *
 * An oblique of 11deg or more tries the faces whose angles hold it, then
 * the steeper ones, the least steep first, then the shallower; one of
 * less than 11deg the shallower first, then the steeper. Only positive
 * angles are among those, so either goes next to 0deg, which is an upright
 * face's, and the obliques the other way, and last to the italic faces. A
 * negative angle is the same with the angles negated. An italic tries the
 * italic faces, then the obliques as an oblique of 14deg would, which every
 * engine sets an italic at where it has none, its italics left out; an
 * italic under `font-synthesis-style: oblique-only` the upright faces
 * before any oblique (csswg-drafts#9390), whose weight still chooses among
 * those that hold 14deg (WPT's oblique-last-resort-weight-selection).
 */
function slantDistance(
  rule: FontFaceRule,
  slant: Slant,
  angle: number | null,
): [number, number] {
  const kind = slantKind(rule);
  if (slant === 'italic-only') {
    if (kind === 'italic') return [0, 0];
    if (kind === 'normal') return [1, 0];
    return [2, obliqueDistance(angleRange(rule), OBLIQUE)[1]];
  }
  if (slant === 'italic') {
    if (kind === 'italic') return [0, 0];
    const [tier, by] = obliqueDistance(angleRange(rule), OBLIQUE);
    return [tier + 1, by];
  }
  if (kind === 'italic') return [4, 0];
  const asked = slant === 'oblique' ? (angle ?? OBLIQUE) : 0;
  return obliqueDistance(angleRange(rule), asked);
}

/** The angles a face that is no italic is for: an upright one 0deg, an
 *  oblique one the range its rule declares, or 14deg where it says none. */
function angleRange(rule: FontFaceRule): [number, number] {
  if (rule.style === 'normal') return [0, 0];
  return obliqueRange(rule.written?.style) ?? [OBLIQUE, OBLIQUE];
}

/** An oblique face's tier and distance for an angle asked (`slantDistance`):
 *  0 for the angles holding it, 1 and 2 for those on its side of 0deg,
 *  steeper and shallower in the order its steepness puts them, and 3 for
 *  0deg and the other side, nearest 0deg first. The italic faces are 4. */
function obliqueDistance(
  [lo, hi]: [number, number],
  asked: number,
): [number, number] {
  if (asked < 0) return obliqueDistance([-hi, -lo], -asked);
  if (lo <= asked && asked <= hi) return [0, 0];
  // only positive angles are tried before those of 0deg and below
  if (hi <= 0) return [3, -hi];
  const steeper = lo > asked;
  const by = steeper ? lo - asked : asked - hi;
  return [asked >= 11 === steeper ? 1 : 2, by];
}

/** How far a width is from a face's range, as the order CSS tries widths
 *  in: inside it, then the preferred direction by distance, then the other
 *  (CSS Fonts 4, 5.2). Two numbers, compared in turn, since a width has no
 *  greatest value to put the other direction past. */
function widthDistance(
  want: number,
  [lo, hi]: [number, number],
): [number, number] {
  if (want >= lo && want <= hi) return [0, 0];
  const narrower = hi < want;
  return want <= 100 === narrower
    ? [1, narrower ? want - hi : lo - want]
    : [2, narrower ? want - hi : lo - want];
}

function weightDistance(want: number, [lo, hi]: [number, number]): number {
  if (want >= lo && want <= hi) return 0;
  if (want >= 400 && want <= 500) {
    if (lo > want && lo <= 500) return lo - want;
    if (hi < want) return 1000 + (want - hi);
    return 2000 + (lo - want);
  }
  if (want < 400) return hi < want ? want - hi : 1000 + (lo - want);
  return lo > want ? lo - want : 1000 + (want - hi);
}

/** How many of the sorted `points` lie in `[lo, hi]`. */
function countBetween(points: Uint32Array, lo: number, hi: number): number {
  return lowerBound(points, hi + 1) - lowerBound(points, lo);
}

function lowerBound(points: Uint32Array, value: number): number {
  let a = 0;
  let b = points.length;
  while (a < b) {
    const mid = (a + b) >> 1;
    if (points[mid] < value) a = mid + 1;
    else b = mid;
  }
  return a;
}

function isPromise<T>(value: unknown): value is Promise<T> {
  return typeof (value as Promise<T> | null)?.then === 'function';
}
