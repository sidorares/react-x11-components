// A page's sessions with the headset an application handed in
// (`HtmlDevices.xr`): the host's half of `webxr.ts`, which asks by the `xr` op
// and is told by the `__xr` entry.
//
// **What a page may be told is decided here, and not only in its realm**, which
// a page can talk round: the permissions policy, the press behind an immersive
// session, and which of the device's features a session has. What the user is
// asked is the application's (`HtmlXRDevice.open`).

import type {
  HtmlXR,
  HtmlXRMode,
  HtmlXRPicture,
  HtmlXRSession,
  HtmlXRView,
} from '../webxr.js';
import type { HtmlGLContext } from '../webgl.js';

import { FACADE } from './stacks.js';
import { XR_INTERFACES, installWebXR } from './webxr.js';

type Drawn = ReturnType<NonNullable<HtmlGLContext['layer']>>;

export interface XRSeams {
  xr(): HtmlXR | undefined;
  /** Whether the document may use `xr-spatial-tracking`. */
  allowed(): boolean;
  /** Whether the user pressed something just now. */
  activated(): boolean;
  origin(): string;
  /** A finished frame of a layer's framebuffer. */
  layer(context: number, object: number): Drawn;
  tell(message: Record<string, unknown>): void;
}

/** The realm's source, which it compiles as a page first asks for any of it.
 *  tsx keeps a function's name with a helper of its own (`__name`). */
const source = (): string => `(function () {
  'use strict';
  const __name = (target) => target;
  return (${installWebXR.toString()});
})()
//# sourceURL=${FACADE}`;

export class PageXR {
  private readonly _sessions = new Map<number, HtmlXRSession>();
  private _unwatch: (() => void) | null = null;

  constructor(private readonly _seams: XRSeams) {}

  op(what: string, id: number, a: string, b: string): string | boolean | null {
    const xr = this._seams.xr();
    if (!xr) return null;
    const session = this._sessions.get(id);
    switch (what) {
      case 'names':
        return JSON.stringify(XR_INTERFACES);
      case 'source':
        return source();
      case 'watch':
        this._unwatch ??=
          xr.watch?.(() =>
            this._soon(() => this._seams.tell({ what: 'devicechange' })),
          ) ?? null;
        return null;
      case 'compatible':
        return this._seams.allowed() && !!xr.device();
      case 'device': {
        const device = this._seams.allowed() ? xr.device() : null;
        if (!device) return null;
        const { modes, features, scale = 1 } = device;
        const { blendMode = 'opaque', interactionMode = 'world-space' } =
          device;
        return JSON.stringify({
          modes,
          features,
          scale,
          blendMode,
          interactionMode,
        });
      }
      case 'open':
        void this._open(id, a as HtmlXRMode, JSON.parse(b) as string[]);
        return null;
      case 'frame':
        return session ? JSON.stringify(session.frame()) : null;
      case 'next':
        session?.next(() =>
          this._soon(() => {
            if (this._sessions.get(id) !== session) return;
            this._seams.tell({ id, what: 'frame', state: session.frame() });
          }),
        );
        return null;
      case 'submit':
        if (session?.submit) this._submit(session, JSON.parse(a) as Submitted);
        return null;
      case 'end':
        this._sessions.delete(id);
        session?.end();
        return null;
    }
    return null;
  }

  /** The device may answer from inside the op that asked it: the page is
   *  entered after it. */
  private _soon(tell: () => void): void {
    void Promise.resolve().then(tell);
  }

  private async _open(
    id: number,
    mode: HtmlXRMode,
    asked: string[],
  ): Promise<void> {
    const { allowed, activated, origin, tell } = this._seams;
    const device = this._seams.xr()?.device();
    let session: HtmlXRSession | null = null;
    if (device?.modes.includes(mode) && allowed() && activated()) {
      const features = asked.filter(
        (f) =>
          f === 'viewer' ||
          (f === 'local' && mode !== 'inline') ||
          device.features.includes(f),
      );
      const known = (): boolean => this._sessions.get(id) === session;
      try {
        session = await device.open(mode, features, origin(), {
          visibility: (state) =>
            this._soon(() => {
              if (known()) tell({ id, what: 'visibility', state });
            }),
          ended: () =>
            this._soon(() => {
              if (known()) tell({ id, what: 'ended' });
            }),
        });
      } catch {
        // a device that would not start: the page is told as of a refusal
      }
    } else await null;
    if (this._disposed) {
      session?.end();
      return;
    }
    if (session) this._sessions.set(id, session);
    tell({ id, what: 'opened', state: session?.frame() ?? null });
  }

  private _submit(session: HtmlXRSession, said: Submitted): void {
    const drawn = this._seams.layer(said.ctx, said.object);
    let over = false;
    const picture: HtmlXRPicture = {
      width: said.width,
      height: said.height,
      views: said.views,
      surface: drawn?.surface ?? null,
      read: () => (over || !drawn ? null : drawn.read()),
    };
    session.submit?.(picture);
    over = true;
  }

  /** The document is put away: each session is over, and the page is told
   *  once it is shown again. */
  letGo(): void {
    for (const id of [...this._sessions.keys()]) {
      this._seams.tell({ id, what: 'ended' });
      this._sessions.get(id)?.end();
      this._sessions.delete(id);
    }
  }

  private _disposed = false;
  dispose(): void {
    this._disposed = true;
    this._unwatch?.();
    this._unwatch = null;
    for (const session of this._sessions.values()) session.end();
    this._sessions.clear();
  }
}

/** What the realm says of a finished frame. */
interface Submitted {
  ctx: number;
  object: number;
  width: number;
  height: number;
  views: (Pick<HtmlXRView, 'eye'> & {
    x: number;
    y: number;
    width: number;
    height: number;
  })[];
}
