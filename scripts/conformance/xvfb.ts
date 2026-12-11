// A real X server for `testharness.tsx` in place of the in-process one:
// `WPT_DISPLAY=:N` connects to a server already running there, and
// `interop.ts --xvfb` starts an Xvfb for each of its jobs. What the harness
// asks of the in-process server — moving the pointer, pressing a button or a
// key, finding the keycode a keysym is on — goes through the XTEST extension
// instead, on the window's own connection, so a fake event is ordered after
// every request the page's paint made before it, as an injected one is.

import { existsSync, readFileSync } from 'node:fs';
import { spawn, type ChildProcess } from 'node:child_process';
import type { TestServer } from 'react-x11/test';

type X11Client = {
  require(name: 'xtest', cb: (err: Error | null, ext: XTest) => void): void;
  GetKeyboardMapping(
    first: number,
    count: number,
    cb: (err: Error | null, rows: number[][]) => void,
  ): void;
  SetInputFocus(window: number, revert: number): void;
  QueryKeymap(cb: (err: Error | null, bits: Buffer) => void): void;
  QueryPointer(
    window: number,
    cb: (err: Error | null, p: { keyMask: number }) => void,
  ): void;
  display: { min_keycode: number; max_keycode: number };
};
type XTest = {
  KeyPress: number;
  KeyRelease: number;
  ButtonPress: number;
  ButtonRelease: number;
  MotionNotify: number;
  FakeInput(
    type: number,
    detail: number,
    time: number,
    window: number,
    x: number,
    y: number,
  ): void;
};

/** An ntk connection to `display` that sets text in the same faces the
 *  in-process harness registers: `fonts` maps a family to its file. */
export async function connectDisplay(
  display: string,
  fonts: Record<string, string>,
): Promise<unknown> {
  // ntk ships no declarations, and react-x11/ntk re-exports none of these
  const specifier = 'ntk';
  const ntk = (await import(specifier)) as {
    StaticFontSource: new () => {
      add(bytes: Buffer, o: { family: string }): void;
      alias(family: string, to: string): void;
    };
    createClient(o: Record<string, unknown>): Promise<unknown>;
  };
  const fontSource = new ntk.StaticFontSource();
  for (const [family, file] of Object.entries(fonts)) {
    // what react-x11/test's own server app registers, so a family is the
    // same file on either server
    const registered = `react-x11-test:${family}`;
    fontSource.add(readFileSync(file), { family: registered });
    fontSource.alias(family, registered);
  }
  return ntk.createClient({ display, fontSource });
}

/** The in-process server's input surface over XTEST on `X`, with the
 *  keyboard mapping read from the server once. */
export async function xtestServer(
  X: X11Client,
  focus: number,
): Promise<TestServer> {
  const ext = await new Promise<XTest>((ok, fail) =>
    X.require('xtest', (err, e) => (err ? fail(err) : ok(e))),
  );
  const min = X.display.min_keycode;
  const max = X.display.max_keycode;
  const rows = await new Promise<number[][]>((ok, fail) =>
    X.GetKeyboardMapping(min, max - min + 1, (err, r) =>
      err ? fail(err) : ok(r),
    ),
  );
  const syms: number[][] = [];
  rows.forEach((row, i) => (syms[min + i] = row));
  // a child killed in the middle of a test leaves what it held down held
  // down on a server that outlives it, which the next test would type with
  const keys = await new Promise<Buffer>((ok, fail) =>
    X.QueryKeymap((err, bits) => (err ? fail(err) : ok(bits))),
  );
  for (let kc = min; kc <= max; kc++) {
    if (keys[kc >> 3]! & (1 << (kc & 7))) {
      ext.FakeInput(ext.KeyRelease, kc, 0, 0, 0, 0);
    }
  }
  const { keyMask } = await new Promise<{ keyMask: number }>((ok, fail) =>
    X.QueryPointer(focus, (err, p) => (err ? fail(err) : ok(p))),
  );
  for (let button = 1; button <= 5; button++) {
    if (keyMask & (0x80 << button)) {
      ext.FakeInput(ext.ButtonRelease, button, 0, 0, 0, 0);
    }
  }
  // no window manager gives the window the keyboard, as in the in-process
  // harness, which sets it at the mount
  X.SetInputFocus(focus, 2 /* RevertToParent */);
  return {
    width: 0,
    height: 0,
    keymap: {
      minKeycode: min,
      maxKeycode: max,
      syms,
      modifiers: [],
      // the in-process keymap's rule: the unshifted column first, then any
      keycodeForKeysym(keysym: number): number {
        for (let kc = min; kc <= max; kc++)
          if (syms[kc]?.[0] === keysym) return kc;
        for (let kc = min; kc <= max; kc++) {
          if (syms[kc]?.includes(keysym)) return kc;
        }
        return 0;
      },
    },
    injectPointerMove(x, y) {
      // detail 0: absolute, on the root of the default screen
      ext.FakeInput(ext.MotionNotify, 0, 0, 0, x, y);
    },
    injectButton(button, isPress) {
      ext.FakeInput(
        isPress ? ext.ButtonPress : ext.ButtonRelease,
        button,
        0,
        0,
        0,
        0,
      );
    },
    injectKey(keycode, isPress) {
      ext.FakeInput(
        isPress ? ext.KeyPress : ext.KeyRelease,
        keycode,
        0,
        0,
        0,
        0,
      );
    },
  };
}

/** Where an Xvfb binary is: XQuartz's on a Mac, else the one on `PATH`. */
export function xvfbBinary(): string {
  return existsSync('/opt/X11/bin/Xvfb') ? '/opt/X11/bin/Xvfb' : 'Xvfb';
}

/** An Xvfb on `:n`, resolved once its socket is there. The screen is
 *  larger than the test's window, as the in-process harness's is, since a
 *  window a test opens is laid out beside it. */
export async function startXvfb(n: number): Promise<ChildProcess> {
  const socket = `/tmp/.X11-unix/X${n}`;
  const child = spawn(
    xvfbBinary(),
    [`:${n}`, '-screen', '0', '2400x1800x24', '-nolisten', 'tcp', '-ac'],
    { stdio: 'ignore', detached: false },
  );
  for (let i = 0; i < 200; i++) {
    if (child.exitCode !== null) {
      throw new Error(`Xvfb :${n} exited (${child.exitCode})`);
    }
    if (existsSync(socket)) return child;
    await new Promise((r) => setTimeout(r, 25));
  }
  child.kill();
  throw new Error(`Xvfb :${n} did not start`);
}
