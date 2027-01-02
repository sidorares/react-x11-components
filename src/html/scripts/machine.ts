// The host's half of `machine-apis.ts`: what a page asks of the machine and
// its user, handed to the host's seams (`HtmlDevices`) once what the realm
// checked is checked again here, since a page can talk its realm round. What
// crosses back is JSON of plain values, bytes as base64.

import type {
  HtmlAbortSignal,
  HtmlContact,
  HtmlContactProperty,
  HtmlDevices,
  HtmlLocalFont,
} from '../devices.js';
import type { HtmlFile } from '../files.js';
import { FsError } from './opfs.js';
import { PickedFiles } from './picked-files.js';

declare const AbortController: new () => {
  signal: HtmlAbortSignal;
  abort(): void;
};

/** What a page's document says of itself. */
export interface MachineSeams {
  devices(): HtmlDevices | undefined;
  granted(permission: string): boolean;
  allowed(feature: string): boolean;
  /** Whether a press or a key of the user's is behind the page now. */
  activated(): boolean;
  /** Whether the document is of its top-level document's origin. */
  topOrigin(): boolean;
  origin(): string;
  base64(bytes: Uint8Array): string;
  bytes(base64: string): Uint8Array;
  /** The `__machine` entry, with nothing told once the document has gone. */
  tell(message: object): void;
  /** Who holds the streams a page opens on what was picked (`opfs.ts`). */
  owner(): string;
  /** A file as the page's realm is told of one (`hostFile`). */
  told(file: HtmlFile): object;
}

const CONTACT: readonly HtmlContactProperty[] = [
  'address',
  'email',
  'icon',
  'name',
  'tel',
];

/** An error a page is told by its name. */
class Refused extends Error {
  constructor(
    readonly as: string,
    message: string,
  ) {
    super(message);
  }
}

export class PageMachine {
  /** What stops each thing under way, by the realm's number for it. */
  private readonly _stops = new Map<number, () => void>();
  /** The fonts a page was last told of, whose bytes it may ask for. */
  private _fonts: readonly HtmlLocalFont[] = [];

  private readonly _picked: PickedFiles;

  constructor(private readonly _seams: MachineSeams) {
    this._picked = new PickedFiles({
      ..._seams,
      pickers: () => _seams.devices()?.filePickers,
    });
  }

  dispose(): void {
    for (const stop of this._stops.values()) stop();
    this._stops.clear();
    this._picked.dispose();
  }

  /** The `machine` op. */
  op(what: string, id: number, given: string): string | boolean | null {
    const s = this._seams;
    const devices = s.devices();
    switch (what) {
      case 'stop':
        this._stops.get(id)?.();
        this._stops.delete(id);
        return null;
      case 'idle':
        this._idle(id, Number(given));
        return null;
      case 'badge': {
        if (!s.topOrigin()) return false;
        const badge: unknown = JSON.parse(given);
        if (badge === null || badge === 'flag' || typeof badge === 'number') {
          devices?.badge?.(badge, s.origin());
        }
        return true;
      }
      case 'extended':
        return (
          s.allowed('window-management') &&
          (devices?.screens?.().length ?? 1) > 1
        );
      case 'screens':
        return this._may('window-management')
          ? JSON.stringify(devices?.screens?.() ?? [])
          : null;
    }
    // the rest answer later, whatever comes of them
    void this._answer(what, id, JSON.parse(given)).then(
      (value) => s.tell({ id, value }),
      (error: unknown) =>
        s.tell({
          id,
          error:
            error instanceof Refused
              ? error.as
              : error instanceof FsError
                ? error.kind
                : 'OperationError',
          message: error instanceof Error ? error.message : String(error),
        }),
    );
    return null;
  }

  /** Whether the host has a seam a page can tell by an interface. */
  has(name: string): boolean {
    const devices = this._seams.devices();
    return (
      (name === 'idle' && !!devices?.idle) ||
      (name === 'eyeDropper' && !!devices?.eyeDropper) ||
      (name === 'contacts' && !!devices?.contacts) ||
      (name === 'filePickers' && !!devices?.filePickers) ||
      (name === 'faces' && !!devices?.shapes?.faces) ||
      (name === 'barcodes' && !!devices?.shapes?.barcodes) ||
      (name === 'text' && !!devices?.shapes?.text)
    );
  }

  private _may(feature: string): boolean {
    return this._seams.allowed(feature) && this._seams.granted(feature);
  }

  private _idle(id: number, threshold: number): void {
    const idle = this._seams.devices()?.idle;
    if (!idle || !(threshold >= 60000) || !this._may('idle-detection')) return;
    const stop = idle.watch(threshold, ({ user, screen }) => {
      // the host may tell from inside the op that asked, and a user who took
      // the permission back is told of no more
      void Promise.resolve().then(() => {
        if (this._stops.has(id) && this._may('idle-detection')) {
          this._seams.tell({ id, state: { user, screen } });
        }
      });
    });
    this._stops.set(id, stop);
  }

  private async _answer(
    what: string,
    id: number,
    given: unknown,
  ): Promise<unknown> {
    const s = this._seams;
    const devices = s.devices();
    if (what.startsWith('picked-'))
      return this._picked.ask(what.slice(7), given);
    switch (what) {
      case 'fonts': {
        if (!this._may('local-fonts')) {
          throw new Refused('NotAllowedError', 'Permission denied.');
        }
        this._fonts = (await devices?.fonts?.()) ?? [];
        return this._fonts.map(
          ({ postscriptName, fullName, family, style }) => ({
            postscriptName,
            fullName,
            family,
            style,
          }),
        );
      }
      case 'fontBytes': {
        const font = this._fonts.find((f) => f.postscriptName === given);
        if (!font || !this._may('local-fonts')) {
          throw new Refused('NotAllowedError', 'Permission denied.');
        }
        return s.base64(await font.bytes());
      }
      case 'eyeDropper': {
        const { eyeDropper } = devices ?? {};
        if (!eyeDropper || !s.activated()) {
          throw new Refused('NotAllowedError', 'A user gesture is required.');
        }
        const controller = new AbortController();
        this._stops.set(id, () => controller.abort());
        const colour = await eyeDropper.call(devices, controller.signal);
        this._stops.delete(id);
        if (colour === null || !/^#[\da-f]{6}$/i.test(colour)) {
          throw new Refused('AbortError', 'The user canceled the selection.');
        }
        return colour.toLowerCase();
      }
      case 'barcodeFormats':
        return (await devices?.shapes?.barcodes?.formats()) ?? [];
      case 'textReady': {
        const text = devices?.shapes?.text;
        return !!text && ((await text.ready?.()) ?? true);
      }
      case 'shapes': {
        const asked = given as {
          kind: 'faces' | 'barcodes' | 'text';
          width: number;
          height: number;
          data: string;
          options: never;
        };
        const data = s.bytes(asked.data);
        // a detector of the host's goes by the size it is told
        if (
          !(asked.width > 0 && asked.height > 0) ||
          data.length !== asked.width * asked.height * 4
        ) {
          throw new Refused('OperationError', 'The picture has no such size.');
        }
        const { width, height } = asked;
        const found = await devices?.shapes?.[asked.kind]?.detect(
          { width, height, data },
          asked.options,
        );
        return found ?? [];
      }
      case 'contactProperties':
        return devices?.contacts?.properties() ?? [];
      case 'contacts': {
        const { asked, multiple } = given as {
          asked: string[];
          multiple: boolean;
        };
        const contacts = devices?.contacts;
        if (!contacts || !s.activated()) {
          throw new Refused('SecurityError', 'A user gesture is required.');
        }
        const properties = CONTACT.filter((p) => asked.includes(p));
        const chosen = await contacts.select(
          properties,
          multiple === true,
          s.origin(),
        );
        return (
          chosen &&
          (multiple ? chosen : chosen.slice(0, 1)).map((c) =>
            contactJson(c, properties, s.base64),
          )
        );
      }
      case 'managed': {
        const keys = (given as unknown[]).map(String);
        const values = await devices?.managed?.(keys, s.origin());
        if (!values) {
          throw new Refused(
            'NotAllowedError',
            'Managed configuration is empty: this origin is not managed.',
          );
        }
        return Object.fromEntries(
          Object.entries(values).filter(([key]) => keys.includes(key)),
        );
      }
    }
    throw new Refused('NotSupportedError', 'Not supported.');
  }
}

/** What of a contact a page asked for, and nothing else the host named. */
function contactJson(
  contact: HtmlContact,
  properties: readonly HtmlContactProperty[],
  base64: (bytes: Uint8Array) => string,
): object {
  return Object.fromEntries(
    properties.map((p) => [
      p,
      p === 'icon'
        ? (contact.icon ?? []).map((i) => ({
            type: i.type,
            b: base64(i.bytes),
          }))
        : (contact[p] ?? []),
    ]),
  );
}
