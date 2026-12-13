// What a page's small navigator interfaces ask of the machine it is shown on:
// the seam `<Html scripts>` asks for `navigator.devicePosture`,
// `navigator.getBattery()`, `navigator.keyboard.getLayoutMap()` and
// `navigator.share()` (`scripts/navigator-apis.ts`).
//
// Nothing here is a default a host gets without asking: with no
// `scripts.devices` a page is told what a machine with none of these answers
// — a screen that does not fold, a battery whose status cannot be told
// (Battery Status API 4.1's default values), a keyboard layout nobody named
// and no share target. A host that hands one says what it knows, and only
// that: each member is optional, and one left out is that thing unknown.

/** A battery's status (Battery Status API, 4). A time that is not known is
 *  null, which a page reads as +Infinity. */
export interface HtmlBatteryStatus {
  charging: boolean;
  /** Seconds until full, 0 where it is full, null where it is not known. */
  chargingTime: number | null;
  /** Seconds until empty, null where it is not known or it is charging. */
  dischargingTime: number | null;
  /** From 0 to 1. A page is told it to two places at most. */
  level: number;
}

/** What a page shares (Web Share API, `ShareData`), its URL resolved. */
export interface HtmlShareData {
  title?: string;
  text?: string;
  url?: string;
  /** Each file shared, with its bytes. */
  files?: { name: string; type: string; bytes: Uint8Array }[];
}

export interface HtmlDevices {
  /** How a foldable screen is held now (Device Posture API). Absent, it is
   *  one that does not fold: `continuous`. */
  posture?(): 'continuous' | 'folded';
  /** The battery's status now. Absent, or null, it cannot be told. */
  battery?(): HtmlBatteryStatus | null;
  /** The keyboard's layout (Keyboard Map): each physical key's `code` and
   *  what it types, `{ KeyA: 'a', … }`. Absent, nobody named one, and a page
   *  is handed an empty map. */
  keyboardLayout?(): Readonly<Record<string, string>>;
  /** Share what a page asked to, with a press of the user's behind it:
   *  resolves once shared, rejects where the user cancelled. Absent, there is
   *  no share target, and every share is aborted. */
  share?(data: HtmlShareData, origin: string): Promise<void>;
  /** Be told that the posture or the battery moved. Answers how to stop. */
  watch?(listener: (what: 'posture' | 'battery') => void): () => void;
}
