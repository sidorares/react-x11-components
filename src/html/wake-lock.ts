// What keeps the screen on for a page: the seam `<Html scripts>` asks when a
// page holds a screen wake lock (Screen Wake Lock API).
//
// A page does not keep a reader's screen on by itself. With no
// `scripts.wakeLock`, `navigator.wakeLock.request()` is refused as a browser
// refuses it where the platform has none: `NotAllowedError`. Behind the seam
// stand the `screen-wake-lock` permission and its Permissions Policy feature,
// which a host's `scripts.permissions` answers, and a page that is hidden or
// not fully active is refused whatever it says.
//
// `useHtmlWakeLock()` is one, over core's `keepAwake()`: it inhibits screen
// blanking only, through `SetThreadExecutionState` on Windows and the portal,
// the screensaver service or the X server's on Linux, and nothing it does
// stops a suspend. It has no rung on a Mac yet, and hands back a release that
// does nothing there, as for a desktop that ignored the ask.
import { useMemo } from 'react';
import { keepAwake, useApp } from 'react-x11';

/**
 * Keep the screen from blanking for a page that holds a screen wake lock, and
 * resolve with what lets it go. Asked as the page's first lock is taken, and
 * the release called as its last is let go, or its document goes.
 */
export type HtmlWakeLock = (type: 'screen') => Promise<() => void>;

/** The machine's: core's `keepAwake()` for the app the page is shown in. */
export function useHtmlWakeLock(): HtmlWakeLock {
  const app = useApp();
  return useMemo(
    () => () =>
      keepAwake({ reason: 'A page asked to keep the screen on', app }),
    [app],
  );
}
