// The host's half of the file pickers (File System Access): what the user
// picked for a page, and everything the page then asks of it.
//
// **A page names a grant and never a place.** What `HtmlFilePickers` answers
// is kept here under a number, and a page's ask is that number with names
// under it, which are walked from the entry the user picked through the
// host's own `get`: a name with a separator in it, `.` and `..` are refused
// before the host hears one. So nothing the user did not pick is in reach,
// whatever a page does to its realm. And no place is told: an entry is its
// last name, and what a host throws, which may say a path, is never handed on.
//
// A write is asked of the host apart from the pick (`mayWrite`), once for each
// pick and behind a press. What a page writes is kept in memory until its
// stream closes, as the private file system's is, and replaces the file then.

import type {
  HtmlFilePickers,
  HtmlPickedDirectory,
  HtmlPickedEntry,
  HtmlPickerRequest,
} from '../devices.js';
import { safeFilename } from '../download.js';
import type { HtmlFile } from '../files.js';
import { FsError, openLoose, takeLoose } from './opfs.js';

interface Grant {
  entry: HtmlPickedEntry;
  write: 'prompt' | 'granted' | 'denied';
}
/** What a page names: a grant and the names under it. */
interface Place {
  r: number;
  p: string[];
}
export interface PickedSeams {
  pickers(): HtmlFilePickers | undefined;
  activated(): boolean;
  topOrigin(): boolean;
  origin(): string;
  /** Who holds the streams it opens (`opfs.ts`). */
  owner(): string;
  /** A file as the page's realm is told of one (`hostFile`). */
  told(file: HtmlFile): object;
}

const notFound = () =>
  new FsError(
    'NotFoundError',
    'A requested file or directory could not be found at the time an operation was processed.',
  );
const refused = () =>
  new FsError(
    'NotAllowedError',
    'The request is not allowed by the user agent or the platform in the current context.',
  );
/** The last name of whatever a host calls an entry. */
const nameOf = (entry: HtmlPickedEntry): string =>
  entry.name.slice(
    Math.max(entry.name.lastIndexOf('/'), entry.name.lastIndexOf('\\')) + 1,
  );
const named = (name: string): string => {
  if (/^\.{0,2}$|[/\\\0]/.test(name)) throw refused();
  return name;
};

export class PickedFiles {
  private readonly _grants: Grant[] = [];
  /** Where each open stream's bytes go, by its token. */
  private readonly _streams = new Map<string, [Grant, HtmlPickedEntry]>();
  private _showing = false;
  private _gone = false;

  constructor(private readonly _seams: PickedSeams) {}

  dispose(): void {
    this._gone = true;
    this._grants.length = 0;
    this._streams.clear();
  }

  /** What a page asked, or an `FsError` that says nothing of the host's. */
  async ask(what: string, given: unknown): Promise<unknown> {
    try {
      const value = await this._ask(what, given as Place);
      if (this._gone) throw refused();
      return value;
    } catch (error) {
      if (error instanceof FsError) throw error;
      throw new FsError('NotReadableError', 'The entry could not be reached.');
    }
  }

  private async _ask(what: string, given: Place): Promise<unknown> {
    if (what === 'show') return this._show(given as never);
    if (what === 'close') {
      const { t } = given as unknown as { t: string };
      const to = this._streams.get(t);
      this._streams.delete(t);
      const bytes = takeLoose(t, this._seams.owner());
      if (to?.[0].write !== 'granted' || to[1].kind !== 'file') throw refused();
      await to[1].write(bytes);
      return null;
    }
    const grant = this._grants[given.r];
    if (!grant) throw notFound();
    const path = given.p.map((name) => named(String(name)));
    if (what === 'permission') {
      const { mode, ask } = given as Place & { mode: string; ask: boolean };
      if (mode !== 'readwrite') return 'granted';
      if (ask && grant.write === 'prompt') {
        if (!this._seams.activated()) {
          throw new FsError(
            'SecurityError',
            'User activation is required to request permissions.',
          );
        }
        await this._mayWrite(grant);
      }
      return grant.write;
    }
    const name = String((given as Place & { name?: string }).name ?? '');
    const option = (given as Place & { option?: string }).option ?? '';
    const entry = await this._at(grant, path);
    switch (what) {
      case 'list':
        return (await directory(entry).entries()).map((e) => [
          nameOf(e),
          e.kind,
        ]);
      case 'get': {
        const dir = directory(entry);
        const kind = option.startsWith('file') ? 'file' : 'directory';
        let found = await dir.get(named(name));
        if (!found && option.endsWith('+')) {
          await this._writes(grant);
          found = await dir.create(name, kind);
        }
        if (!found) throw notFound();
        if (found.kind !== kind) throw mismatch();
        return null;
      }
      case 'remove': {
        const dir = directory(entry);
        await this._writes(grant);
        const going = await dir.get(named(name));
        if (!going) throw notFound();
        const all = option.startsWith('recursive');
        if (!all && going.kind === 'directory') {
          if ((await going.entries()).length) {
            throw new FsError(
              'InvalidModificationError',
              'The object can not be modified in this way.',
            );
          }
        }
        await dir.remove(name, all);
        return null;
      }
      case 'file': {
        if (entry.kind !== 'file') throw mismatch();
        const { type, bytes, lastModified } = await entry.read();
        const name = nameOf(entry);
        return this._seams.told({ name, type, lastModified, bytes });
      }
      case 'open': {
        if (entry.kind !== 'file') throw mismatch();
        await this._writes(grant);
        const kept = option ? (await entry.read()).bytes : new Uint8Array(0);
        if (this._gone) throw refused();
        const token = openLoose(this._seams.owner(), kept);
        this._streams.set(token, [grant, entry]);
        return token;
      }
    }
    throw refused();
  }

  /** The entry a page named, walked from what the user picked. */
  private async _at(grant: Grant, path: string[]): Promise<HtmlPickedEntry> {
    let at = grant.entry;
    for (const name of path) {
      const next: HtmlPickedEntry | null = await directory(at).get(name);
      if (!next) throw notFound();
      at = next;
    }
    return at;
  }

  private async _mayWrite(grant: Grant): Promise<void> {
    const yes = await this._seams
      .pickers()
      ?.mayWrite(grant.entry, this._seams.origin());
    grant.write = yes === true ? 'granted' : 'denied';
  }
  /** Holds a change to the user's leave, asked for where a press is behind it
   *  and nobody has answered yet. */
  private async _writes(grant: Grant): Promise<void> {
    if (grant.write === 'prompt' && this._seams.activated()) {
      await this._mayWrite(grant);
    }
    if (grant.write !== 'granted') throw refused();
  }

  private async _show(
    asked: Omit<HtmlPickerRequest, 'startIn'> & {
      startIn?: string | Place;
    },
  ): Promise<unknown> {
    const s = this._seams;
    const pickers = s.pickers();
    if (!pickers || !s.topOrigin() || !s.activated()) {
      throw new FsError(
        'SecurityError',
        'Must be handling a user gesture to show a file picker.',
      );
    }
    if (this._showing) {
      throw new FsError('NotAllowedError', 'File picker already active.');
    }
    this._showing = true;
    try {
      const { startIn } = asked;
      const from =
        typeof startIn === 'object'
          ? this._grants[startIn.r]?.entry
          : (startIn as HtmlPickerRequest['startIn']);
      const answer = await pickers.show(
        {
          ...asked,
          startIn: from,
          ...(asked.suggestedName !== undefined && {
            suggestedName: safeFilename(asked.suggestedName),
          }),
        },
        s.origin(),
      );
      const kind = asked.kind === 'directory' ? 'directory' : 'file';
      const picked = (answer ?? [])
        .filter((entry) => entry.kind === kind)
        .slice(0, asked.multiple ? undefined : 1);
      if (!picked.length) {
        throw new FsError('AbortError', 'The user aborted a request.');
      }
      const given = picked.map((entry) => {
        let r = this._grants.findIndex((g) => g.entry === entry);
        if (r < 0) r = this._grants.push({ entry, write: 'prompt' }) - 1;
        return { r, k: kind, n: nameOf(entry) };
      });
      if (asked.mode === 'readwrite') {
        const grant = this._grants[given[0].r];
        if (grant.write !== 'granted') await this._mayWrite(grant);
        if (grant.write !== 'granted') {
          throw new FsError('AbortError', 'The user aborted a request.');
        }
      }
      return given;
    } finally {
      this._showing = false;
    }
  }
}

const mismatch = () =>
  new FsError(
    'TypeMismatchError',
    'The path supplied exists, but was not an entry of requested type.',
  );
const directory = (entry: HtmlPickedEntry): HtmlPickedDirectory => {
  if (entry.kind !== 'directory') throw mismatch();
  return entry;
};
