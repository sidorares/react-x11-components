// The Chrome DevTools Protocol's input, as the window's own: what
// `Input.dispatchMouseEvent` and `Input.dispatchKeyEvent` name, made into
// the events a backend's window emits — ntk's shape, which react-x11's
// event layer reads on every backend (`events.js`).
//
// Emitted on the window rather than injected into a server, so it reaches
// the page the same way under X11, the native macOS backend, Windows and
// Wayland, and in a `<Frame>` pane: the window object is what the event
// layer listens to wherever it came from. What that skips is the server's
// own part — a grab, which window has the keyboard — which a page in a tab
// does not see.
import { keysymOf } from 'react-x11/keysyms';

/** react-x11's modifier mask (X's state field): `MOD` in `react-x11/test`. */
const SHIFT = 1;
const CONTROL = 4;
const ALT = 8;
const SUPER = 64;

/** How far one notch of a wheel moves, in logical pixels (`events.js`'s
 *  `WHEEL_NOTCH_PX`): a CDP wheel's pixels are divided by it. */
export const WHEEL_NOTCH_PX = 48;

/** CDP's modifiers (Alt 1, Ctrl 2, Meta 4, Shift 8) as react-x11's mask. */
export function modifierMask(modifiers = 0): number {
  return (
    (modifiers & 1 ? ALT : 0) |
    (modifiers & 2 ? CONTROL : 0) |
    (modifiers & 4 ? SUPER : 0) |
    (modifiers & 8 ? SHIFT : 0)
  );
}

/** A CDP button's name as the window's button number. */
export function buttonNumber(button: string | undefined): number {
  switch (button) {
    case 'left':
      return 1;
    case 'middle':
      return 2;
    case 'right':
      return 3;
    case 'back':
      return 8;
    case 'forward':
      return 9;
    default:
      return 0;
  }
}

/** The keysyms of the keys with names: what `key` says, as a page's
 *  `KeyboardEvent.key` names them. */
const NAMED: Record<string, number> = {
  Enter: 0xff0d,
  Tab: 0xff09,
  Backspace: 0xff08,
  Escape: 0xff1b,
  Delete: 0xffff,
  Insert: 0xff63,
  Home: 0xff50,
  End: 0xff57,
  PageUp: 0xff55,
  PageDown: 0xff56,
  ArrowLeft: 0xff51,
  ArrowUp: 0xff52,
  ArrowRight: 0xff53,
  ArrowDown: 0xff54,
  Shift: 0xffe1,
  Control: 0xffe3,
  Alt: 0xffe9,
  Meta: 0xffeb,
  CapsLock: 0xffe5,
  ContextMenu: 0xff67,
};
for (let n = 1; n <= 12; n++) NAMED[`F${n}`] = 0xffbe + n - 1;

/** What a key's `code` types with no modifier, where `key` was not given:
 *  `KeyA` is `a`, `Digit1` is `1`. */
function keyOfCode(code: string): string | null {
  const letter = /^Key([A-Z])$/.exec(code);
  if (letter) return letter[1].toLowerCase();
  const digit = /^(?:Digit|Numpad)(\d)$/.exec(code);
  if (digit) return digit[1];
  if (code === 'Space') return ' ';
  return null;
}

/** `Input.dispatchKeyEvent`'s parameters, the part read here. */
export interface CdpKeyEvent {
  type: 'keyDown' | 'keyUp' | 'rawKeyDown' | 'char';
  modifiers?: number;
  text?: string;
  unmodifiedText?: string;
  key?: string;
  code?: string;
  windowsVirtualKeyCode?: number;
}

/** A key event as a window emits it: the name, and its fields. */
export interface NativeKey {
  name: 'keydown' | 'keyup';
  event: Record<string, unknown>;
}

/**
 * The window's events for a CDP key event: a `keyDown` with its text types
 * it, a `rawKeyDown` presses the key and types nothing, a `keyUp` lets it
 * go, and a `char` types its text with no key — as `Input.insertText` does,
 * a composition committed. Null for a key nothing here knows.
 */
export function nativeKeys(params: CdpKeyEvent): NativeKey[] | null {
  const buttons = modifierMask(params.modifiers);
  if (params.type === 'char') {
    return params.text ? textInput(params.text, buttons) : [];
  }
  const key =
    params.key ??
    (params.code ? keyOfCode(params.code) : null) ??
    params.text ??
    null;
  if (!key) return null;
  const named = NAMED[key];
  const char = named === undefined ? [...key] : null;
  if (char && char.length !== 1) return null;
  const keysym = named ?? keysymOf(char![0]);
  // what a shortcut compares: the key as it is with no Shift, a letter in
  // lower case (`baseKeysym`)
  const unshifted = params.unmodifiedText ?? char?.[0].toLowerCase();
  const baseKeysym =
    named ?? (unshifted ? keysymOf(unshifted) : keysymOf(char![0]));
  const typed =
    params.type === 'keyDown'
      ? (params.text ?? (char && !(buttons & (CONTROL | SUPER)) ? key : ''))
      : '';
  const codepoint =
    typed && [...typed].length === 1 ? typed.codePointAt(0) : undefined;
  const event: Record<string, unknown> = {
    keycode: 0,
    keysym,
    baseKeysym,
    buttons,
    ...(codepoint !== undefined && codepoint >= 0x20 && { codepoint }),
    // Enter and Tab type a line and a tab where a key's text is them
    ...(named === undefined &&
      typed &&
      [...typed].length > 1 && { text: typed }),
  };
  return [
    {
      name: params.type === 'keyUp' ? 'keyup' : 'keydown',
      event,
    },
  ];
}

/** Text typed with no key behind it: a press that commits it, which the
 *  event layer hands the focused element as a composition's end. */
export function textInput(text: string, buttons = 0): NativeKey[] {
  return [
    {
      name: 'keydown',
      event: { keycode: 0, keysym: 0, baseKeysym: 0, buttons, text },
    },
    {
      name: 'keyup',
      event: { keycode: 0, keysym: 0, baseKeysym: 0, buttons },
    },
  ];
}
