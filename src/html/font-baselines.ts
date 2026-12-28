// The baselines a font's file names (OpenType's BASE table), in em above the
// origin its glyphs are set on: read off the file the engine's face holds,
// since no engine reports them.

/** The slice of a face's font file this reads, where the engine's face
 *  holds one (ntk's fontkit font): structural, and absent elsewhere. */
export interface BaseFace {
  fk?: {
    unitsPerEm?: number;
    BASE?: {
      horizAxis?: {
        baseTagList?: readonly string[];
        baseScriptList?: readonly {
          tag?: string;
          script?: {
            baseValues?: {
              baseCoords?: readonly { coordinate?: number }[];
            } | null;
          };
        }[];
      } | null;
    } | null;
  };
}

/** What a BASE table says, each absent where it does not. */
export interface FileBaselines {
  alphabetic?: number;
  /** The em box's bottom and its top, which the central baseline is half
   *  way between. */
  ideographic?: number;
  ideographicOver?: number;
  /** The bottom and the top of what an ideograph inks (`ideographic-ink`). */
  ideographicInk?: number;
  ideographicInkOver?: number;
  mathematical?: number;
  hanging?: number;
}

const NONE: FileBaselines = {};

/** A face's baselines as its file has them. */
export function fileBaselines(face: BaseFace): FileBaselines {
  const em = face.fk?.unitsPerEm;
  if (!(typeof em === 'number' && em > 0)) return NONE;
  const axis = face.fk!.BASE?.horizAxis;
  const tags = axis?.baseTagList;
  if (!tags) return NONE;
  const scripts = axis!.baseScriptList ?? [];
  const script = (scripts.find((s) => s.tag === 'DFLT') ?? scripts[0])?.script;
  const coords = script?.baseValues?.baseCoords ?? [];
  const at = (tag: string): number | undefined => {
    const v = coords[tags.indexOf(tag)]?.coordinate;
    return typeof v === 'number' ? v / em : undefined;
  };
  return {
    alphabetic: at('romn'),
    ideographic: at('ideo'),
    ideographicOver: at('idtp'),
    ideographicInk: at('icfb'),
    ideographicInkOver: at('icft'),
    mathematical: at('math'),
    hanging: at('hang'),
  };
}
