// What happens to a document, told to the host before `<Html>` does what it
// does about it: a click before a link is followed, a submit before a form
// is sent, a key before a field types it. `onDomEvent` is one synchronous
// callback, and a `false` from it is the page's `preventDefault()`.
//
// Nothing here dispatches to anything. A document has no listeners, since
// nothing runs in it; the host that has some — a script engine over the DOM,
// an application wiring behaviour onto a document with `domutils` — is
// handed what happened and where, and answers whether the default goes on.
// The order the events come in is HTML's and UI Events', and where a default
// changes state before it is asked about — a checkbox ticked, then the click
// — a cancelled event puts the state back, as a browser's does.
//
// The pure half is here: the event's shape, the DOM's names for a key, and
// the button numbering. Where each event is raised is the component's
// (`index.ts`, `widgets.ts`, `stops.ts`).
import type {
  DrawnNode,
  KeyboardEvent as X11KeyboardEvent,
  MouseEvent as X11MouseEvent,
} from 'react-x11';

import { ctrlChordLetter, primaryModifierHeld } from 'react-x11/keysyms';

import type { HtmlClipboardData } from './clipboard.js';
import type { Element } from './dom.js';
import type { HtmlDragData } from './drag.js';
import { markerPlace } from './marker-stand-ins.js';

/** What can happen to a document that `<Html>` tells its host about. */
export type HtmlDomEventType =
  | 'click'
  // a click of any button but the main one
  | 'auxclick'
  | 'dblclick'
  | 'mousedown'
  | 'mouseup'
  // the pointer's moves over what the document draws, the wheel turned
  // over it, and the menu a secondary press asks for — what a page drawing
  // on a `<canvas>` listens for
  | 'mousemove'
  // a finger's press that the user's pan took over: the page hears no
  // more of it (Pointer Events 3, 5.1.4)
  | 'pointercancel'
  // a finger's move that would start a pan, told first as the page's
  // `touchmove`, which a page cancels to keep the finger from panning
  | 'touchmove'
  // what is under a pointer that did not move changed, and the pointer left
  // the document
  | 'mouseover'
  | 'mouseleave'
  | 'wheel'
  | 'contextmenu'
  | 'keydown'
  | 'keyup'
  // the user's chord for the clipboard, told before it does anything
  | 'copy'
  | 'cut'
  | 'paste'
  // text still being typed, which a dead key, the Compose key or an input
  // method makes
  | 'compositionstart'
  | 'compositionupdate'
  | 'compositionend'
  | 'input'
  | 'change'
  | 'submit'
  | 'reset'
  | 'focusin'
  | 'focusout'
  // a details opened or closed, and a popover or a dialog shown or hidden,
  // with `oldState` and `newState`; `beforetoggle` before a popover or a
  // dialog is, which may cancel one being shown
  | 'beforetoggle'
  | 'toggle'
  // a file input's dialog dismissed, with nothing changed by it; and a
  // dialog asked to close — Escape, a `request-close` command, a press
  // outside one whose `closedby` is `any` — which may keep it open
  | 'cancel'
  // a dialog closed, with its `returnValue` where it was given one
  | 'close'
  // a button's `command` at the element its `commandfor` names, with
  // `command` and `source`, before what it does
  | 'command'
  // a drag of what the document draws, or of something over it
  | 'dragstart'
  | 'drag'
  | 'dragenter'
  | 'dragover'
  | 'dragleave'
  | 'drop'
  | 'dragend'
  // a text field's text selected, by a key, a press or a release in it
  | 'select'
  // a text field's selection or caret moved by the user (Selection API 4.1)
  | 'selectionchange'
  // a press that is about to start a selection of what the document draws
  | 'selectstart'
  // told after the fact: a `<link rel=stylesheet>`'s sheet applied, or not
  // to be had
  | 'load'
  | 'error';

/**
 * Something that happened to a document, before `<Html>` does what it does
 * about it. `target` is the element in the DOM; a press on a form control's
 * widget is a press on its element.
 */
export interface HtmlDomEvent {
  type: HtmlDomEventType;
  target: Element;
  /** Whether returning `false` from `onDomEvent` stops what follows: a
   *  link followed, a form sent, a key typed, a box ticked. */
  cancelable: boolean;
  /** Where the pointer was, in the document's coordinates in logical pixels
   *  — `elementRect`'s space. A click the keyboard made is at the middle of
   *  the element's first fragment. */
  x?: number;
  y?: number;
  /** Where the pointer was on the screen, in logical pixels. */
  screenX?: number;
  screenY?: number;
  /** A move's samples since the last one told, oldest first, the last the
   *  move itself: each `[x, y, ms]`, `ms` how long before the move it was.
   *  Motion is told once a frame, and a drawing tool reads what is between
   *  (`PointerEvent.getCoalescedEvents`). */
  samples?: [number, number, number][];
  /** `'touch'` where a finger pressed, moved or let go, which the backend
   *  says of it (core's `nativeEvent.pointerType`); a mouse's says nothing. */
  pointerType?: 'touch';
  /** Where a finger is in the window, in logical pixels, which says what it
   *  is on in the page's other documents (`DomHost._fingerMoves`). */
  windowX?: number;
  windowY?: number;
  /** A finger's event told in a document it came to from another, where its
   *  press was. */
  carried?: boolean;
  /** A finger's release, where it had gone past the touch slop: the end of a
   *  swipe the page kept to itself, and no tap. */
  swiped?: boolean;
  /** A finger's `pointercancel` for a pan of nothing: the touch goes on, its
   *  moves and its end told, where a pan's ends with a `touchcancel`. */
  touchGoesOn?: boolean;
  /** What the backend says of a finger's contact: its size in logical
   *  pixels and its pressure, from 0 to 1 (Pointer Events 3). */
  width?: number;
  height?: number;
  pressure?: number;
  /** The locks and shifts on, as `LOCK_` bits. */
  locks?: number;
  /** The DOM's numbering: 0 the main button, 1 the middle, 2 the other. */
  button?: number;
  /** The buttons held, as the DOM's mask: 1 the main, 2 the other, 4 the
   *  middle. */
  buttons?: number;
  /** A wheel's turn, in pixels: positive right and down. */
  deltaX?: number;
  deltaY?: number;
  /** A click's count: 1, 2 for the second of a double click, 0 for one the
   *  keyboard or the page made. */
  detail?: number;
  /** A key's `KeyboardEvent.key` and `code`, as the DOM names them. */
  key?: string;
  code?: string;
  /** Whether a key is down and has been: its own repeat. */
  repeat?: boolean;
  /** What a composition is at. */
  data?: string;
  shiftKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  /** A submit's button, or null for an implicit submission or one with no
   *  button. */
  submitter?: Element | null;
  /** For `focusin` the element losing the focus, for `focusout` the one
   *  taking it, where it is the document's. */
  relatedTarget?: Element | null;
  /** For `focusin` and `focusout`, whether a key or a press of the user's
   *  moved the focus, where a script's moves it with no device. */
  user?: boolean;
  /** The pseudo-element of the target's a press, a release or a click is
   *  on, as `pseudo()` names it with no `::` — `after`,
   *  `scroll-button(inline-end)` — which a page reads as its
   *  `pseudoTarget`. */
  pseudo?: string;
  /** For a click, whether a carousel's marker or button takes it: it
   *  scrolls, and follows no link the scroller is in. */
  scrolls?: boolean;
  /** For a `paste`, what was on the clipboard, where the host handed a
   *  clipboard and it was read first. */
  clipboard?: HtmlClipboardData;
  /** For a drag's events, what it carries: a host writes to it, as a page's
   *  `dataTransfer` does, at `dragstart` and `dragover`. */
  drag?: HtmlDragData;
  /** For `beforetoggle` and `toggle` of a popover or a dialog, the state
   *  it goes from and to. */
  oldState?: 'open' | 'closed';
  newState?: 'open' | 'closed';
  /** For `command`, the command — one of HTML's, or a custom one, which
   *  starts with `--` — and the button that ran it. */
  command?: string;
  source?: Element;
  /** For a dialog's `close`, the return value it was closed with: a
   *  `<form method="dialog">`'s submitter's value, a `close` command's
   *  button's. */
  returnValue?: string;
}

/** `onDomEvent`: false cancels a cancelable event. */
export type DomEventHandler = (event: HtmlDomEvent) => boolean | void;

/** The modifiers of an event that has none to give. */
export const NO_MODIFIERS = {
  shiftKey: false,
  ctrlKey: false,
  altKey: false,
  metaKey: false,
} as const;

type Modifiers = Pick<
  HtmlDomEvent,
  'shiftKey' | 'ctrlKey' | 'altKey' | 'metaKey'
>;

/** An event's modifiers, where it has them. */
export function modifiersOf(
  ev: Partial<Modifiers> | null | undefined,
): Modifiers {
  return {
    shiftKey: !!ev?.shiftKey,
    ctrlKey: !!ev?.ctrlKey,
    altKey: !!ev?.altKey,
    metaKey: !!ev?.metaKey,
  };
}

/** What a page may cancel (UI Events, HTML): what has a default to stop.
 *  `input`, `change`, the focus's, `toggle`, `load` and `error` report
 *  what is done. */
const CANCELABLE = new Set<HtmlDomEventType>([
  'selectstart',
  'compositionstart',
  'click',
  'auxclick',
  'dblclick',
  'mousedown',
  'mouseup',
  'wheel',
  // the move that would make a finger a pan
  'touchmove',
  'contextmenu',
  'keydown',
  'keyup',
  'copy',
  'cut',
  'paste',
  'dragstart',
  'drag',
  'dragenter',
  'dragover',
  'drop',
  'submit',
  'reset',
  'command',
]);

/** What an event carries besides its type, its target and whether it can
 *  be cancelled, which is the type's. */
export type DomEventInit = Partial<
  Omit<HtmlDomEvent, 'type' | 'target' | 'cancelable'>
>;

/**
 * Tell the host, and answer whether the default goes on: true unless the
 * event is cancelable and the host returned false. With no host, it does.
 * Whether it is cancelable is its type's, but where one type is both: a
 * `beforetoggle` as something opens and not as it closes, a dialog's
 * `cancel` and not a file input's.
 */
/** The events of a focus moving. */
const FOCUS_TYPES: ReadonlySet<string> = new Set([
  'focus',
  'blur',
  'focusin',
  'focusout',
]);

export function fireDomEvent(
  handler: DomEventHandler | undefined,
  type: HtmlDomEventType,
  target: Element,
  init: DomEventInit = {},
  cancelable: boolean = CANCELABLE.has(type),
): boolean {
  if (!handler) return true;
  // a `::scroll-marker` is no node of the page's: what happens at one is
  // the page's at its scroll container, the active element while a marker
  // has the focus (CSS Overflow 5, 7.1), and a focus moved between two
  // markers of one scroller is none the page can see
  const marker = markerPlace(target);
  const related = markerPlace(init.relatedTarget);
  if (marker || related) {
    if (marker) target = marker.scroller;
    if (related) init = { ...init, relatedTarget: related.scroller };
    if (FOCUS_TYPES.has(type) && init.relatedTarget === target) return true;
  }
  const answer = handler({
    ...NO_MODIFIERS,
    ...init,
    type,
    target,
    cancelable,
  });
  return !(cancelable && answer === false);
}

/** The clipboard event a key is the chord of, on this backend's primary
 *  modifier: Ctrl on X11, Cmd on a Mac. With Shift too, V is a paste of the
 *  clipboard's text alone (`'pasteText'`), as Chromium and Gecko have
 *  Ctrl+Shift+V, and with Alt as well, as Safari has Cmd+Alt+Shift+V. */
export function clipboardChord(
  ev: X11KeyboardEvent<DrawnNode>,
  app: Parameters<typeof primaryModifierHeld>[1],
): 'copy' | 'cut' | 'paste' | 'pasteText' | null {
  if (!primaryModifierHeld(ev, app)) return null;
  if (ev.shiftKey) return ctrlChordLetter(ev) === 0x76 ? 'pasteText' : null;
  if (ev.altKey) return null;
  const letter = ctrlChordLetter(ev);
  return letter === 0x63
    ? 'copy'
    : letter === 0x78
      ? 'cut'
      : letter === 0x76
        ? 'paste'
        : null;
}

/** A core button's number as the DOM numbers it: X's 1, 2, 3 are the
 *  DOM's 0, 1, 2, and its back and forward 8 and 9 the DOM's 3 and 4 (UI
 *  Events 5.2.3). */
export function domButton(button: number): number {
  return button === 2
    ? 1
    : button === 3
      ? 2
      : button === 8
        ? 3
        : button === 9
          ? 4
          : 0;
}

/** Bits of `HtmlDomEvent.locks`. */
export const LOCK_CAPS = 1;
export const LOCK_NUM = 2;
export const LOCK_ALT_GRAPH = 4;

/** What an event's X state mask says of the locks and of AltGr: X's Lock is
 *  Caps Lock, and Mod2 and Mod5 are Num Lock and ISO_Level3_Shift by the
 *  convention every toolkit ships, as core reads Mod1 and Mod4. */
export function domLocks(state: number): number {
  return (
    (state & 0x02 ? LOCK_CAPS : 0) |
    (state & 0x10 ? LOCK_NUM : 0) |
    (state & 0x80 ? LOCK_ALT_GRAPH : 0)
  );
}

/** The buttons an X state mask holds, as the DOM's mask: X's Button1Mask,
 *  Button2Mask and Button3Mask are the main, the middle and the other. */
export function domButtons(state: number): number {
  return (
    (state & 0x100 ? 1 : 0) | (state & 0x400 ? 2 : 0) | (state & 0x200 ? 4 : 0)
  );
}

/** A mouse event's point in a document's coordinates: the window's logical
 *  point less where the document's element is. */
export function documentPoint(
  ev: Pick<X11MouseEvent<DrawnNode>, 'x' | 'y'>,
  origin: { x: number; y: number } | undefined,
): { x: number; y: number } {
  return { x: ev.x - (origin?.x ?? 0), y: ev.y - (origin?.y ?? 0) };
}

/**
 * The keys the DOM names, by X keysym (UI Events KeyboardEvent key and
 * code values): `key` is what the key means, `code` where it is. A
 * printable key's `key` is the character it typed, which core hands over;
 * these are the rest.
 */
const NAMED: Record<number, [key: string, code: string]> = {
  0xff08: ['Backspace', 'Backspace'],
  0xff09: ['Tab', 'Tab'],
  0xfe20: ['Tab', 'Tab'], // ISO_Left_Tab, Shift+Tab
  0xff0d: ['Enter', 'Enter'],
  0xff8d: ['Enter', 'NumpadEnter'],
  0xff1b: ['Escape', 'Escape'],
  0xffff: ['Delete', 'Delete'],
  0xff63: ['Insert', 'Insert'],
  0xff50: ['Home', 'Home'],
  0xff57: ['End', 'End'],
  0xff55: ['PageUp', 'PageUp'],
  0xff56: ['PageDown', 'PageDown'],
  0xff51: ['ArrowLeft', 'ArrowLeft'],
  0xff52: ['ArrowUp', 'ArrowUp'],
  0xff53: ['ArrowRight', 'ArrowRight'],
  0xff54: ['ArrowDown', 'ArrowDown'],
  0xff67: ['ContextMenu', 'ContextMenu'],
  0xffe1: ['Shift', 'ShiftLeft'],
  0xffe2: ['Shift', 'ShiftRight'],
  0xffe3: ['Control', 'ControlLeft'],
  0xffe4: ['Control', 'ControlRight'],
  0xffe5: ['CapsLock', 'CapsLock'],
  0xff7f: ['NumLock', 'NumLock'],
  0xff14: ['ScrollLock', 'ScrollLock'],
  0xff13: ['Pause', 'Pause'],
  0xff61: ['PrintScreen', 'PrintScreen'],
  0xfe03: ['AltGraph', 'AltRight'], // ISO_Level3_Shift
  0xffe9: ['Alt', 'AltLeft'],
  0xffea: ['Alt', 'AltRight'],
  0xffe7: ['Meta', 'MetaLeft'],
  0xffe8: ['Meta', 'MetaRight'],
  0xffeb: ['Meta', 'MetaLeft'], // Super_L, the key a browser calls Meta
  0xffec: ['Meta', 'MetaRight'],
};

/** Where a printable key is, by its Latin keysym: the key a US layout has
 *  there, which is what `code` names whatever the layout typed. */
function printableCode(keysym: number): string | null {
  if (keysym >= 0x61 && keysym <= 0x7a) {
    return `Key${String.fromCharCode(keysym - 0x20)}`;
  }
  if (keysym >= 0x41 && keysym <= 0x5a) {
    return `Key${String.fromCharCode(keysym)}`;
  }
  if (keysym >= 0x30 && keysym <= 0x39) {
    return `Digit${String.fromCharCode(keysym)}`;
  }
  return PUNCTUATION[keysym] ?? null;
}

const PUNCTUATION: Record<number, string> = {
  0x20: 'Space',
  0x2d: 'Minus',
  0x3d: 'Equal',
  0x5b: 'BracketLeft',
  0x5d: 'BracketRight',
  0x5c: 'Backslash',
  0x3b: 'Semicolon',
  0x27: 'Quote',
  0x60: 'Backquote',
  0x2c: 'Comma',
  0x2e: 'Period',
  0x2f: 'Slash',
};

/** A key on the numeric keypad, by its X keysym: a digit or an operator as
 *  it types, an arrow or the like with Num Lock off. */
const KEYPAD: Record<number, [key: string, code: string]> = {
  0xffaa: ['*', 'NumpadMultiply'],
  0xffab: ['+', 'NumpadAdd'],
  0xffad: ['-', 'NumpadSubtract'],
  0xffae: ['.', 'NumpadDecimal'],
  0xffaf: ['/', 'NumpadDivide'],
  0xff95: ['Home', 'Numpad7'],
  0xff96: ['ArrowLeft', 'Numpad4'],
  0xff97: ['ArrowUp', 'Numpad8'],
  0xff98: ['ArrowRight', 'Numpad6'],
  0xff99: ['ArrowDown', 'Numpad2'],
  0xff9a: ['PageUp', 'Numpad9'],
  0xff9b: ['PageDown', 'Numpad3'],
  0xff9c: ['End', 'Numpad1'],
  0xff9e: ['Insert', 'Numpad0'],
  0xff9f: ['Delete', 'NumpadDecimal'],
};

/** Whether a key is a modifier's alone — Shift, Control, Caps Lock, Alt,
 *  Meta, Super, Hyper, AltGr and its ISO kin, Mode_switch: X's keysyms for
 *  them, which the DOM names `Shift`, `Control` and the rest. */
export function isModifierKey(
  ev: Pick<X11KeyboardEvent<DrawnNode>, 'keysym'>,
): boolean {
  const k = ev.keysym;
  if (k === undefined) return false;
  return (
    (k >= 0xffe1 && k <= 0xffee) || (k >= 0xfe01 && k <= 0xfe0f) || k === 0xff7e
  );
}

/** What X's state mask leaves out of a key event: a modifier's own key is
 *  not in its press's mask and is in its release's, where the DOM has it
 *  down at the first and up at the second (UI Events 5.6.3). */
export function modifiersOfKey(
  mods: {
    shiftKey: boolean;
    ctrlKey: boolean;
    altKey: boolean;
    metaKey: boolean;
  },
  key: string,
  down: boolean,
): typeof mods {
  switch (key) {
    case 'Shift':
      return { ...mods, shiftKey: down };
    case 'Control':
      return { ...mods, ctrlKey: down };
    case 'Alt':
      return { ...mods, altKey: down };
    case 'Meta':
      return { ...mods, metaKey: down };
    default:
      return mods;
  }
}

/** A core key event's `key` and `code` as the DOM names them. A key the
 *  DOM has no name for is `Unidentified`, as it says. */
export function domKey(
  ev: Pick<X11KeyboardEvent<DrawnNode>, 'keysym' | 'key' | 'codepoint'>,
): { key: string; code: string } {
  const keysym = ev.keysym;
  const named =
    keysym === undefined ? undefined : (NAMED[keysym] ?? KEYPAD[keysym]);
  if (named) return { key: named[0], code: named[1] };
  if (keysym !== undefined && keysym >= 0xffb0 && keysym <= 0xffb9) {
    const digit = keysym - 0xffb0;
    return { key: `${digit}`, code: `Numpad${digit}` };
  }
  if (keysym !== undefined && keysym >= 0xffbe && keysym <= 0xffc9) {
    const n = `F${keysym - 0xffbe + 1}`;
    return { key: n, code: n };
  }
  const code = (keysym !== undefined && printableCode(keysym)) || '';
  const key =
    ev.key ??
    (ev.codepoint !== undefined && ev.codepoint >= 0x20
      ? String.fromCodePoint(ev.codepoint)
      : undefined);
  return { key: key ?? 'Unidentified', code: code || 'Unidentified' };
}
