// The form controls' React half: the widgets mounted at the rectangles
// layout reserved for them, what a press on a `<button>`, a `<label>` or an
// image button does, and a form's submission — checked, encoded, and handed
// to `onSubmit`.
//
// Every widget here is a **core** one rather than something drawn: a
// `<select>` in a document drops the same menu as a `<Select>` in the window
// around it, a `<textinput>` gets the same caret, the same IME and the same
// edit menu, and all of them join the window's focus order. What the
// document draws itself is a `<button>`, whose content is the page's, and an
// image button, which is a picture; a press on either reaches the element,
// which is why this also watches the document's own presses — a summary's
// too, which opens its details.
//
// What the markup cannot say — what was typed, what a reset puts back — is
// `FormState`'s (form.ts), one per `<Html>`, and what a submission carries
// and where it goes is form.ts's too. This is the half that has a React
// tree.
import React from 'react';
import type { ReactElement, ReactNode } from 'react';
import { drawCorner } from './resizer.js';
import type { MarkContext } from './resizer.js';
import {
  Button,
  Checkbox,
  Icon,
  ProgressBar,
  Radio,
  RadioGroup,
  Select,
  ThemeProvider,
  useTheme,
} from 'react-x11';
import type {
  DrawnNode,
  TextInputNode,
  Theme,
  KeyboardEvent as X11KeyboardEvent,
  MouseEvent as X11MouseEvent,
} from 'react-x11';
import type { Node as ElementNode } from 'react-x11/node';
import type { Style } from 'react-x11/style';

import type {} from 'react-x11/jsx-runtime';
import {
  XK_DOWN,
  XK_END,
  XK_ESCAPE,
  XK_HOME,
  XK_LEFT,
  XK_PAGE_DOWN,
  XK_PAGE_UP,
  XK_RIGHT,
  XK_UP,
} from 'react-x11/keysyms';

import { codeUnitOffsets } from '../internal/text.js';
import { cancelLater, later } from '../internal/timers.js';
import { controlAnswers } from './control-state.js';
import { connected, transformText } from './layout/boxes.js';
import { findAll } from 'domutils';

import { hx } from './hx.js';
import {
  attr,
  autofocusProcessed,
  isDropDown,
  BASE_PICKERS,
  BASE_SELECTS,
  baseListBoxOf,
  isBaseDropDown,
  inPicker,
  isPickerOpen,
  isElement,
  isCheckable,
  isInputButton,
  showsMediaControls,
  setPickerOpen,
  HTML_NAMESPACE,
  namespaceOf,
  tagOf,
} from './dom.js';
import type { Document, Element, HtmlChange } from './dom.js';
import { directionOf } from './direction.js';
import type { HtmlFile, HtmlPickFiles } from './files.js';
import type { HtmlViewNode } from './node.js';
import { browserSystemColor, rgbaOf } from './css/color.js';
import type { RootLook } from './css/style.js';
import {
  AT_VIEWPORT,
  CUT_AT_VIEWPORT,
  MOVES_COVER,
  RING_REACH,
  FOLLOWS_CONTROL,
  HELD_AT_VIEWPORT,
  SIZES_CONTROL,
  between,
  optionsOf,
  selectedOption,
} from './controls.js';
import type { BareField, ControlRect } from './controls.js';
import { fireDomEvent, modifiersOf } from './dom-events.js';
import type {
  DomEventHandler,
  DomEventInit,
  HtmlDomEventType,
} from './dom-events.js';
import { loadEncodings, loadedEncodings } from './encoding.js';
import {
  FormState,
  buttonType,
  chooseFiles,
  chosenFiles,
  controlChange,
  controlsOf,
  firstInvalid,
  formOwner,
  formEncoding,
  formSubmission,
  implicitSubmission,
  inputType,
  isDisabled,
  isMultiple,
  labeledControl,
  lengthLimited,
  optionDisabled,
  optionElements,
  optionShown,
  optionValue,
  radioGroup,
  radioGroupInOrder,
  rangeValue,
  selectOf,
  selectedOptions,
  setIndeterminate,
  selectNone,
  setSelectedness,
  setUserValidity,
  shownText,
  steppedNumber,
} from './form.js';
import type { FieldSelection, FormSubmission, SubmittedEntry } from './form.js';
import {
  focusableElement,
  hasSummary,
  isEditingHost,
  isSummaryOf,
  tabIndexOf,
} from './focus.js';
import { RangeWidget } from './range.js';
import { SwitchWidget } from './switch.js';
import { isDateFieldType } from './date-fields.js';
import { DateField } from './date-picker.js';
import { SB_AUTOMATIC, SB_FORMS } from './scripts/sandbox.js';
import type { TopLayer } from './top-layer.js';

const h = React.createElement;

/** A point in CSS pixels, from an element's top left. */
type Point = { x: number; y: number };

export interface FormsOptions {
  /** The element, for the document's base, its geometry and its window. */
  view: React.RefObject<HtmlViewNode | null>;
  /** The URL the document came from: an empty `action` is it. */
  baseUrl: string | null | undefined;
  /** The label of the document's encoding, which its forms are sent in. */
  charset?: string;
  onControlChange?: (element: Element, value: string | boolean) => void;
  onSubmit?: (submission: FormSubmission) => void;
  /** Ask the user for files, for a file input: `HtmlProps.onPickFiles`. */
  onPickFiles?: HtmlPickFiles;
  /** A press on a number field's spin buttons, where a page's scripts run:
   *  true where its realm steps the field and tells of it. */
  onStep?: (element: Element, up: boolean) => boolean;
  /** What happened, before what it does: `onDomEvent` (`dom-events.ts`). */
  onDomEvent?: DomEventHandler;
  /** A text area's text scrolled: `HtmlProps.onElementScroll`. */
  onElementScroll?: (element: Element) => void;
  /** Hold core's focus for the document while the page is told something
   *  has it that nothing mounted holds (`FocusStops.hold`). */
  hold?: () => void;
  /** Restyle and lay out again: a change a selector can see, told as
   *  what it did to the document where that is known. */
  touch: (changes?: readonly HtmlChange[]) => void;
  /** The document's sandboxing flags (`./scripts/sandbox.ts`): with no
   *  `allow-forms` a form is sent nowhere and asked nothing, and with no
   *  `allow-scripts` nothing is focused by `autofocus`. */
  sandbox?: number;
  /** What a button's `popovertarget` and `commandfor` reach, and what a
   *  `<form method="dialog">` closes, where no script engine runs the
   *  document (`top-layer.ts`); null where one does, whose DOM does it. */
  topLayer?: TopLayer | null;
  /** Move the focus to an element, as a script's `focus()` does, owed
   *  where nothing is mounted to take it yet: an option of a picker just
   *  opened. `visible` is whether its focus shows, as FocusOptions'
   *  `focusVisible` says it. */
  focus?: (el: Element, visible?: boolean) => void;
}

/** Where a text field's widget draws a range of what it holds, and where
 *  the widget is, in logical window pixels (`Forms.rangeRects`). */
export interface FieldRangeRects {
  rects: { x: number; y: number; width: number; height: number }[];
  box: { x: number; y: number; width: number; height: number };
}

export interface Forms {
  /** The document's own presses: its `<button>`s, `<label>`s, image
   *  buttons and summaries. */
  onMouseDown: (ev: X11MouseEvent<DrawnNode>) => void;
  onMouseUp: (ev: X11MouseEvent<DrawnNode>) => void;
  /** A release, heard in the capture phase: what it is on, taken before
   *  anything its own defaults change — a popover a light dismiss hides
   *  — which `onMouseUp` presses. */
  noteRelease: (ev: X11MouseEvent<DrawnNode>) => void;
  /** The click a press made on a control whose widget tells its own
   *  (`CLICKS_ITSELF`), noted as the press ends and before the widget
   *  hears it: where the pointer was, which that click carries. */
  pointedClick: (el: Element, init: DomEventInit) => void;
  /** The widgets for the rectangles layout reported, each at its rect's
   *  index — null where a rect has none — and the message of a form that
   *  would not submit. */
  render(
    rects: readonly ControlRect[],
    look: RootLook,
  ): { widgets: ReactNode[]; message: ReactNode };
  /** Give a control's widget the focus; false where it has none mounted. */
  focusControl(el: Element): boolean;
  /** An arrow key on a radio button: the next one of its group, or the
   *  one before, focused and checked. False where it is no radio's. */
  radioStep(el: Element, forward: boolean): boolean;
  /** Enter on a control: its form's implicit submission. */
  submitFrom(el: Element): void;
  /** The control whose widget `node` is, or is in, or null. */
  controlOf(node: DrawnNode | null): Element | null;
  /** Something the document draws, activated from the keyboard: a
   *  `<button>` or an image button pressed, a summary's details opened or
   *  closed. False where it does nothing. */
  activate(el: Element, byKey?: boolean): boolean;
  /** A customizable drop-down's picker opened, shut or turned over from
   *  the keyboard; false where `el` is none, or nothing changed. */
  selectPicker(el: Element, to: 'open' | 'close' | 'toggle'): boolean;
  /** A key on what an open customizable drop-down's picker holds: true where
   *  it walked the picker, chose the option or shut the picker. */
  pickerKey(
    el: Element,
    ev: X11KeyboardEvent<DrawnNode>,
    activates: boolean,
  ): boolean;
  /** Tab on an option of a picker of options alone, which shuts it: the
   *  select, which Tab goes on from, or null where it is none. */
  pickerTab(el: Element): Element | null;
  /** An option chosen by its access key. */
  commandOption(el: Element): boolean;
  /** A key on a list box: true where it is one that moves its selection. */
  listKey(el: Element, ev: X11KeyboardEvent<DrawnNode>): boolean;
  /** A file input's dialog, under a press of its own or a script's
   *  `click()`: nothing where the host handed `onPickFiles` none. */
  pickFiles(el: Element): void;
  /** Set what a file input holds, as a script's `files` does: no event. */
  setFiles(el: Element, files: readonly HtmlFile[]): void;
  /**
   * Something of the document's took the focus, or gave it up: the element
   * it is the document's `:focus` (`HtmlViewNode.setFocus`). A blur is
   * told a microtask later, so that a move from one to the next is one
   * change to the document.
   */
  focused(el: Element, on: boolean): void;
  /** `el` took the focus with no widget or stop mounted yet to hold it: told
   *  as `focused` tells it, and owed before the page hears, whose listeners
   *  find it is the document's `activeElement` and may let it go. It is what
   *  `owed` answers until something takes it, or the focus goes elsewhere.
   *  Whether it still is once they have run. */
  focusedOwed(el: Element): boolean;
  /** What has the document's focus loses it now, told at once where a blur
   *  is told a microtask later: core's focus went to what is no element of
   *  the document's, as a modal dialog with nothing to focus gives it to
   *  the document, and a focus given back in the same task is news. */
  letGo(): void;
  /** `el`, taken out of its document with the focus, has it no more, and
   *  no event says so (HTML's removing steps): what still holds it lets go
   *  quietly, so a focus given to it again is a focus. */
  forget(el: Element): void;
  /** What the page has been told has the focus that nothing has taken yet,
   *  or null: `activeElement`, and what the next render hands on. */
  owed(): Element | null;
  /** What had the focus lost what took it for it — its stop or its widget
   *  went, as one disabled, hidden or no longer focusable does — and the
   *  focus is owed to it as `focusedOwed` owes it, until the rendering update's
   *  focus fixup asks (`lost`, HTML 8.1.7.3): the page has it focused till
   *  then, as a browser's does. */
  lose(el: Element): void;
  /** What `lose` was told, while the focus is still owed to it and it is in
   *  the document, or null. */
  lost(): Element | null;
  /** What the user last did in the document, heard before anything else
   *  hears it: a press, or a key that is not a modifier's or a chord's. */
  userInput(kind: 'pointer' | 'keyboard'): void;
  /** The press under way landed on nothing that takes the focus: a
   *  script's focus after it shows, as one after no input does. */
  pressedNothing(): void;
  /**
   * A script asks for `el` to take the focus (`HtmlHandle.focus`), or,
   * given null, takes back an ask that came to nothing. The focus it gives
   * shows, `:focus-visible`, where the last focus the user moved was not a
   * press's on something that takes the focus, as Chrome, Firefox and
   * WebKit decide it: a menu a click opens and a script focuses the first
   * link of draws no ring round it, where Tab and Enter, a click on the
   * page's background, or no input at all, draw one. Where the page said
   * (`visible`, FocusOptions' `focusVisible`), it shows as the page said,
   * a field's too. Where the page asked (`placed`), its own steps scroll to
   * the element or leave the page where it is, and core's scroll to what
   * takes the focus does not (`HtmlViewNode.keepPaneScroll`).
   */
  scriptFocus(el: Element | null, visible?: boolean, placed?: boolean): void;
  /** What a control holds, as a script reads `value` or `checked`: typed
   *  text, the option a `<select>` shows, whether a box is ticked. Null for
   *  what is no control. */
  value(el: Element): string | boolean | null;
  /** Set what a control holds as a script sets it: no event, and a field's
   *  widget shows it where it is, caret and focus kept. False for what is
   *  no control. */
  setValue(
    el: Element,
    value: string | boolean,
    /** Takes what a tick changed, for the caller to say; without it the
     *  document is told at once. */
    tell?: (changes: readonly HtmlChange[]) => void,
  ): boolean;
  /** The widgets rendered again, for a select left with no option selected
   *  or showing its first again, which no option's change says. */
  showSelection(): void;
  /** A text field's selection, as a script reads `selectionStart`,
   *  `selectionEnd` and `selectionDirection`: its widget's, where one is
   *  mounted that says, and else what was last set or kept of it — a caret
   *  at the end of its text where nothing was. Null for what is no text
   *  field. */
  selection(el: Element): FieldSelection | null;
  /** The offset in a text field's text nearest a logical window point,
   *  where a press there would put the caret, as its mounted widget says;
   *  null for what is no text field or has no widget. */
  indexAt(el: Element, x: number, y: number): number | null;
  /** Where `[start, end)` of what a text field shows is drawn, in logical
   *  window pixels, a rectangle a line, as its mounted widget lays it out:
   *  an `OpaqueRange`'s rectangles. Null for what is no text field or has
   *  no widget. */
  rangeRects(el: Element, start: number, end: number): FieldRangeRects | null;
  /** Select in a text field as a script's `setSelectionRange` does, its
   *  offsets clamped to its text: no event, and its widget shows it where
   *  one is mounted that takes it — as it does the next one mounted. False
   *  for what is no text field. */
  setSelection(el: Element, selection: FieldSelection): boolean;
  /** Scroll a text area's widget as a page's `scrollLeft` and `scrollTop`
   *  do, to `x` and `y` from its start, each left as it is where it is
   *  undefined: false where no widget that scrolls is mounted for it. */
  scrollField(el: Element, x?: number, y?: number): boolean;
  /** How far a text field's widget has scrolled what it holds, in logical
   *  pixels from its start: `along` its lines, and `down` them in a text
   *  area. Null for what is no text field or has no widget. */
  scrolled(el: Element): { along: number; down: number } | null;
  /** Drop a `<select>`'s menu as a script's `showPicker()` does, where its
   *  widget can be asked to (`holdsOpen`): false where nothing opens — a
   *  list box, a disabled one, what has no picker here. */
  showPicker(el: Element): boolean;
  /** Shut the picker that is down, if one is: an auto popover or a dialog
   *  the page shows hides it, as HTML's "hide all popovers until" hides a
   *  customizable select's picker, which is an auto popover. */
  hidePickers(but?: Element): void;
  /** HTML's interactive validation: true where the form may go, and else
   *  false, with the reason shown at the first control that is wrong. */
  validate(
    form: Element,
    submitter: Element | null,
    attempt?: boolean,
  ): boolean;
  /** Send a form as `form.submit()` does: no validation, no `submit`. */
  submitNow(
    form: Element,
    submitter: Element | null,
    entries?: readonly SubmittedEntry[],
  ): void;
  /** Put a form back as `form.reset()` does, after its `reset` event. */
  resetNow(form: Element): void;
}

/** How far a press may travel and still be a click — `useLinkClicks`'s
 *  rule, so a link and a button in one document agree about it. */
export const CLICK_SLOP = 4;

/** Whether core's window has a node focused, where the element is in one:
 *  its event manager is on its `root`, which core's declarations leave out. */
function coreFocused(view: HtmlViewNode | null): DrawnNode | null {
  const root = (view as unknown as { root?: unknown } | null)?.root as
    | { events?: { focused?: (DrawnNode & { destroyed?: boolean }) | null } }
    | null
    | undefined;
  // what it has just taken down is still said to have it
  const focused = root?.events?.focused;
  return focused && !focused.destroyed ? focused : null;
}

/** How long a validation message stays, as a browser's bubble does. */
const MESSAGE_MS = 5000;

/** A press that turns an option of several over, and picks one of one. */
const TOGGLES = { shiftKey: false, ctrlKey: true, metaKey: false };

const byFinger = (ev: X11MouseEvent<DrawnNode>): boolean =>
  (ev.nativeEvent as { pointerType?: string } | undefined)?.pointerType ===
  'touch';

/** How long what was typed in a picker is added to by the next character. */
const SEEK_MS = 1000;

export function useForms(options: FormsOptions): Forms {
  const {
    view,
    baseUrl,
    charset,
    onControlChange,
    onSubmit,
    onPickFiles,
    onStep,
    onDomEvent,
    onElementScroll,
    touch,
    sandbox: sandboxed = 0,
    topLayer = null,
  } = options;
  /** Tell the host what happened; whether the default goes on. */
  // The pointer's click on a control a widget tells, which carries where
  // the pointer was, as a browser's does: told with no point, a box ticked
  // by a press was a trusted click at (0, 0), and Turnstile's checkbox
  // failed its challenge for it (600010). Taken once, by its element's
  // click alone, and let go at the next press.
  const pointed = React.useRef<{ el: Element; init: DomEventInit } | null>(
    null,
  );
  const fire = (
    type: HtmlDomEventType,
    target: Element,
    init?: DomEventInit,
  ): boolean => {
    const at = pointed.current;
    if (type === 'click' && at?.el === target) {
      pointed.current = null;
      init = { ...at.init, ...init };
    }
    return fireDomEvent(onDomEvent, type, target, init);
  };

  // What the controls hold that the markup does not, for the widgets'
  // next mount, a submission and a reset.
  const forms = React.useMemo(() => new FormState(), []);
  const live = (el: Element) => forms.typed(el);
  const [invalid, setInvalid] = React.useState<{
    element: Element;
    message: string;
  } | null>(null);

  // Each element's widget is keyed by the element, not by where it is: a
  // field that layout moves — a stylesheet arriving, an image above it
  // loading, a resize — is the same widget, and keeps its focus, its caret
  // and its undo. Keyed by position, each move mounted a new one, and a
  // page whose stylesheet landed while someone was typing lost the field
  // from under them. Nor by how many resets there have been: see `press`.
  // The elements whose widget went with the focus in it this commit, which
  // one that comes for them takes (`gone`, `came`).
  const swapping = React.useRef(new Set<Element>()).current;
  const widgets = React.useMemo(
    () =>
      new WidgetBoxes({
        gone: (el) => {
          // a field that unmounts with the focus is forgotten rather than
          // blurred, and the document is told it went — but for one whose
          // widget goes for another in the same commit, as a change of its
          // `type` swaps it: the one that comes takes the focus with
          // nothing told (`came`, then `settleFocus`). Which it is, only
          // the end of the commit says, since a ref's `null` comes before
          // the next one's node
          const node = view.current;
          if (node?.focusedElement === el && connected(el)) {
            swapping.add(el);
            void Promise.resolve().then(() => {
              if (swapping.delete(el) && view.current?.focusedElement === el) {
                // where a page hears of it, its focus is owed to the element
                // until the rendering update's fixup blurs it (HTML 8.1.7.3),
                // `:focus` and all: a field a `:focus` rule made `display:
                // none` heard no `blur`, and let go of at once, its `:focus`
                // showed it again before the fixup could find it hidden
                // (WPT's focus-shadowhost-display-none). Only where core's
                // focus went with the widget: one a script moved on to
                // another control, whose `blur` swapped this one's widget,
                // is that control's (WPT's no-autofocus-on-changing-input-type)
                if (options.onDomEvent && !coreFocused(view.current)) {
                  owedTo.current = el;
                  lostTo.current = el;
                  options.hold?.();
                } else view.current.setFocus(null);
              }
            });
          } else if (node?.focusedElement === el) node.setFocus(null);
          // and a select's menu goes with its widget, but where the
          // document came to draw both: a picker shown as the class that
          // makes it customizable goes on is the document's
          if (picker.current === el && !isBaseDropDown(el)) {
            pickerChanged(el, false);
          }
        },
        // A field's selection outlives its widget, as an input's outlives
        // a `display: none`: what the widget had as it went is kept, and
        // the next one mounted for the element starts from it, or from
        // what a script set while none was.
        leaving: (el) => {
          const field = selectingField(widgets.fieldOf(el));
          if (field) forms.keepSelection(el, selectionOf(field));
        },
        came: (el) => {
          // a widget that came for one that went with the focus in it
          // takes the focus, owed to the element (`gone`)
          if (swapping.delete(el)) {
            owedTo.current = el;
            lostTo.current = null;
          }
          // A menu a script asked for before its widget was mounted, by a
          // core whose select turns out to keep its menu to itself: no
          // menu is down, and `:open` says so.
          if (
            picker.current === el &&
            isDropDown(el) &&
            holdsOpen(widgets.triggerOf(el)) === false
          ) {
            pickerChanged(el, false);
          }
          const kept = forms.selection(el);
          const field = kept && selectingField(widgets.fieldOf(el));
          if (!field) return;
          field.setSelectionRange(kept.start, kept.end, kept.direction);
          seen.current.set(el, selectionOf(field));
        },
      }),
    [view, forms],
  );

  // Each range's and each date field's way to show what `forms` holds: what
  // it holds moves with a drag or a pick, with a script's `value` and with a
  // reset, each of which reaches one widget and no render of the
  // document's.
  const ranges = React.useMemo(() => new Map<Element, () => void>(), []);

  // Whose picker is open: the `<select>` whose menu is down, as its widget
  // tells it (`onOpenChange`) or a script's `showPicker()` asks for it. The
  // widget's `open` is this (`renderControl`), so its menu follows, and so
  // does `:open` (`isPickerOpen`), told as a change of an attribute nothing
  // has: a restyle in place where it only inks, as a hover is. One menu is
  // down at a time, as a popup that grabs the pointer has it.
  const picker = React.useRef<Element | null>(null);
  /** Whether the picker open is a customizable drop-down's, as it opened:
   *  one whose select's or `::picker(select)`'s appearance turns it into
   *  the other kind shuts (HTML 4.10.7). */
  const pickerBase = React.useRef(false);
  const [, setPicker] = React.useState<Element | null>(null);
  const tellPicker = (el: Element, open: boolean) => {
    if (!setPickerOpen(el, open)) return;
    view.current?.touchDocument([
      { type: 'attributes', target: el, attributeName: '-rx-picker-open' },
      // a customizable drop-down's picker is a box of the document's,
      // which the boxes make or take away (`_baseDropDown`)
      ...(isBaseDropDown(el)
        ? [
            {
              type: 'attributes' as const,
              target: el,
              attributeName: '-rx-select-picker',
            },
          ]
        : []),
    ]);
  };
  /** The enabled options of a customizable drop-down, in tree order. */
  const pickable = (select: Element) =>
    optionElements(select).filter((o) => !optionDisabled(o));
  const pickerChanged = (el: Element, open: boolean) => {
    const was = picker.current;
    if (open ? was === el : was !== el) return;
    // a disabled control's picker never opens, a press on a customizable
    // drop-down's own button included (WPT's select-disabled)
    if (open && isDisabled(el)) return;
    // where the focus is in the picker that goes: back to its select
    const focused = view.current?.focusedElement ?? owedTo.current;
    picker.current = open ? el : null;
    pickerBase.current = open && BASE_PICKERS.has(el);
    if (was && was !== el) tellPicker(was, false);
    tellPicker(el, open);
    setPicker(picker.current);
    // one its own `:open` rule turns into the other kind shuts at once, and
    // not a render later (WPT's switch-picker-appearance)
    if (open && pickerBase.current) {
      view.current?.computedStyle(el);
      if (!BASE_PICKERS.has(el)) {
        pickerChanged(el, false);
        return;
      }
    }
    if (!isBaseDropDown(el)) return;
    if (open) {
      // the selected option takes the focus as the picker opens, else the
      // first that can (HTML 4.10.7, customizable select)
      const shown = (o: Element) =>
        view.current?.computedStyle(o)?.display !== 'none';
      const choices = pickable(el);
      // but one that holds more than options is a dialog, and its first
      // focusable area has it
      const to = holdsMore(el)
        ? pickerAreas(el).find(shown)
        : (choices.find((o) => attr(o, 'selected') !== undefined && shown(o)) ??
          choices.find(shown));
      // and shows it only where the keyboard opened it: one a press or a
      // script's showPicker() opened is drawn with no ring, as Chrome
      // draws it (WPT's select-appearance-fallback-*)
      if (to) {
        options.focus?.(to, lastInput.current === 'keyboard');
        // which a picker of many scrolls to
        void Promise.resolve().then(() => view.current?.showOption(el, to));
      }
    } else if (focused && focused !== el && inPicker(el, focused)) {
      options.focus?.(el);
    }
  };
  /** What may have the focus in a customizable drop-down's picker, in tree
   *  order: its enabled options, and what else it holds. */
  const pickerAreas = (select: Element) =>
    (
      findAll(
        (n) =>
          tagOf(n as Element) === 'option'
            ? !optionDisabled(n as Element)
            : focusableElement(n as Element),
        select.children,
      ) as Element[]
    ).filter((el) => inPicker(select, el));
  const holdsMore = (select: Element) =>
    pickerAreas(select).some((el) => tagOf(el) !== 'option');
  /** The open customizable drop-down whose picker holds an element. */
  const pickerAround = (el: Element): Element | null => {
    const open = picker.current;
    return open && el !== open && isBaseDropDown(open) && inPicker(open, el)
      ? open
      : null;
  };
  // what was typed in an open picker, which finds the option it starts
  const sought = React.useRef({
    text: '',
    at: 0,
    in: null as Element | null,
  }).current;
  /** The option a character typed in a picker goes to: the next that starts
   *  with what was typed of late, a character typed again going on from one
   *  to the next that starts with it. */
  const seek = (
    select: Element,
    list: readonly Element[],
    at: number,
    char: string,
  ) => {
    const now = Date.now();
    if (now - sought.at > SEEK_MS || sought.in !== select) sought.text = '';
    sought.in = select;
    sought.at = now;
    sought.text += char.toLowerCase();
    const again = [...sought.text].every((c) => c === sought.text[0]);
    const text = again ? sought.text[0] : sought.text;
    const from = again ? at + 1 : Math.max(at, 0);
    for (let i = 0; i < list.length; i += 1) {
      const option = list[(from + i) % list.length];
      if (optionShown(option).toLowerCase().startsWith(text)) return option;
    }
    return null;
  };

  // a picker whose select's appearance, or its `::picker(select)`'s, made
  // it the other kind since it opened shuts: what drew it is gone, a
  // native menu for the document's boxes or the other way round. Each
  // render follows a restyle that reached a control (WPT's
  // switch-picker-appearance)
  React.useEffect(() => {
    const open = picker.current;
    if (open && pickerBase.current !== BASE_PICKERS.has(open)) {
      pickerChanged(open, false);
    }
  });

  // What each field's selection was last seen as, by a script's setting it
  // or a gesture's end: a key, a press or a release in the field that
  // leaves another range selected is its `select`, as Chrome tells one
  // (HTML 4.10.5.2.10, "user agents should fire select"), and one that
  // only moves a caret is none. Looked at a microtask after the event, when
  // core's default action has moved the selection.
  const seen = React.useRef(new WeakMap<Element, FieldSelection>());
  const watchSelection = (el: Element) => {
    void Promise.resolve().then(() => {
      const field = selectingField(widgets.fieldOf(el));
      if (!field) return;
      const now = selectionOf(field);
      const was = seen.current.get(el);
      seen.current.set(el, now);
      // the caret or the selection moved: `selectionchange` at the field,
      // collapsed or not (Selection API 4.1)
      if (was && (was.start !== now.start || was.end !== now.end)) {
        fire('selectionchange', el);
      }
      if (now.start === now.end) return;
      if (was && was.start === now.start && was.end === now.end) return;
      fire('select', el);
    });
  };

  // Which element's field holds the focus, for `:focus` and its kin
  // (`HtmlViewNode.setFocus`). A blur is told a microtask later, and only
  // where no field took the focus in the meantime: core blurs one field
  // and then focuses the next, and a move from one to the other is one
  // change to the document, not two.
  //
  // The host hears it as the DOM tells it: `focusout` on the one that had
  // it, then `focusin` on the one that took it, each naming the other —
  // so a move tells the one leaving first, though core's blur comes to
  // this after the focus. And a text field that lost the focus with
  // another value than it took it with has a `change` (HTML 4.10.5.5).
  const blurred = React.useRef<Element | null>(null);
  /** The field a page's script last selected in. */
  const pageSelected = React.useRef<Element | null>(null);
  const holder = React.useRef<Element | null>(null);
  // What a script focused before a widget or a stop was there to take it,
  // which may be a good while on a page still loading (`focusedOwed`). The page was
  // told it has the focus and goes by that: Monaco, believing it, asks for
  // nothing when it is pressed, so a focus let go of here was never had.
  const owedTo = React.useRef<Element | null>(null);
  // what lost its stop or its widget with the focus (`lose`)
  const lostTo = React.useRef<Element | null>(null);
  // the user's last input in the document, and the element a script last
  // asked to focus with whether its focus shows (`scriptFocus`)
  const lastInput = React.useRef<'pointer' | 'keyboard' | null>(null);
  // whether the last focus the user moved, or kept, was a press's on a
  // focusable area: a script's focus after it shows no ring, where one
  // after a press on nothing that takes the focus shows one, as Chrome,
  // Firefox and WebKit decide it (WPT's focus-visible-script-focus tests)
  const pressFocused = React.useRef(false);
  // the element a page's `focus()` asked for, which has scrolled to it as
  // it was asked to (`HtmlViewNode.keepPaneScroll`), until it has it
  const placedFocus = React.useRef<Element | null>(null);
  const asked = React.useRef<{
    el: Element;
    visible: boolean;
    said: boolean;
  } | null>(null);
  const leave = (el: Element, to: Element | null, user = false) => {
    // what the user typed in it shows from here: while they type, a field
    // is not told off for what they have not finished (HTML 4.10.18.5)
    if (forms.takeEdited(el)) showValidity(el);
    commit(el);
    // what a script asked of it while it had the focus already is over, or
    // the user's next focus of it is taken for that one
    if (asked.current?.el === el) asked.current = null;
    fire('focusout', el, { relatedTarget: to, user });
  };
  // Each field has a selection of its own, where core keeps one range lit in
  // a window and lets a field's go, its caret left where the range ended, as
  // another's is: what a field had as it lost the focus, or a script gave it
  // then, is its until either of them moves.
  const rangesHad = React.useRef(
    new WeakMap<Element, FieldSelection>(),
  ).current;
  const noteRange = (el: Element): void => {
    const field = isTextField(el) ? selectingField(widgets.fieldOf(el)) : null;
    const now = field && selectionOf(field);
    if (now && now.start !== now.end) rangesHad.set(el, now);
    else rangesHad.delete(el);
  };
  const lostRange = (el: Element): FieldSelection | null => {
    const had = rangesHad.get(el);
    const field = had && selectingField(widgets.fieldOf(el));
    if (!had || !field) return null;
    const now = selectionOf(field);
    const caret = had.direction === 'backward' ? had.start : had.end;
    return now.start === caret && now.end === caret ? had : null;
  };
  const focused = (el: Element, on: boolean, owing = false) => {
    // what takes a page's focus is scrolled to by the page's own steps
    if (!owing) {
      if (on && placedFocus.current === el) view.current?.keepPaneScroll();
      if (on || placedFocus.current === el) placedFocus.current = null;
    }
    if (on) {
      const first = !SELECTED_IN.has(el);
      SELECTED_IN.add(el);
      blurred.current = null;
      owedTo.current = owing ? el : null;
      if (owing) lostTo.current = null;
      const was = holder.current;
      holder.current = el;
      // what accepts typing shows however it took the focus (Selectors 4,
      // 9.4); what a script focused, as its ask said, and a range, a box
      // and a radio as a button would, which a press lights no ring on
      const ask = asked.current;
      if (ask?.el === el) asked.current = null;
      // an owed focus its widget or its stop took at last shows as it did
      // when it was told: a control in a dialog a press opened lights no
      // ring as it is mounted
      const kept =
        was === el && ask?.el !== el && view.current?.focusedElement === el;
      // and the cascade has it before the page hears of it: a `focus`
      // listener reads `:focus` and `:focus-visible` in a computed style
      if (!kept) {
        const visible =
          ask?.el === el && ask.said
            ? ask.visible
            : isTextField(el) ||
              isDateField(el) ||
              isEditingHost(el) ||
              (ask?.el === el
                ? ask.visible
                : !(isRange(el) || isCheckable(el)) ||
                  lastInput.current !== 'pointer');
        view.current?.setFocus(el, visible);
      }
      if (was !== el) {
        const user = !owing && ask?.el !== el;
        if (was) leave(was, el, user);
        if (isTextField(el)) {
          values.current.set(el, forms.value(el));
          userEdited.current.delete(el);
          // a field nothing has selected in yet has its caret at its start
          // as it takes the focus, as every engine has it, where core's
          // widget mounts with it at the end; a press puts it where it lands
          // and one core let a range of go has it again
          const at = first ? AT_START : lostRange(el);
          const field = selectingField(widgets.fieldOf(el));
          if (at && (ask?.el === el || lastInput.current !== 'pointer')) {
            if (first) forms.keepSelection(el, at);
            field?.setSelectionRange(at.start, at.end, at.direction);
            if (field) seen.current.set(el, selectionOf(field));
          }
        }
        pageSelected.current = null;
        fire('focusin', el, { relatedTarget: was, user });
        // a field that selects its text as it hears of the focus keeps it
        // selected through the press that brought it, as in Chromium and
        // Gecko: core's press puts its caret there after this
        if (pageSelected.current === el && lastInput.current === 'pointer') {
          const chosen = forms.selection(el);
          void Promise.resolve().then(() => {
            const field = selectingField(widgets.fieldOf(el));
            if (!chosen || !field || holder.current !== el) return;
            field.setSelectionRange(chosen.start, chosen.end, chosen.direction);
            seen.current.set(el, selectionOf(field));
          });
        }
      }
      return;
    }
    blurred.current = el;
    noteRange(el);
    void Promise.resolve().then(() => {
      if (blurred.current !== el) return;
      blurred.current = null;
      // its widget let the focus go to what holds it for the element while
      // it is owed (`hold`): the element has it still
      if (owedTo.current === el) return;
      if (holder.current === el) {
        holder.current = null;
        leave(el, null);
      }
      const node = view.current;
      if (node?.focusedElement === el) node.setFocus(null);
    });
  };

  const letGo = () => {
    const el = holder.current;
    owedTo.current = null;
    if (!el) return;
    blurred.current = null;
    holder.current = null;
    // the document's `:focus` goes before the page hears `blur`, which may
    // read a style its focus decided
    const node = view.current;
    if (node?.focusedElement === el) node.setFocus(null);
    leave(el, null);
  };

  /** The direction a field of `dir=auto` had before a change of its text
   *  (`answers`), to tell whether the change turned it. */
  const directionsBefore = React.useRef(new WeakMap<Element, string>()).current;
  /** What a rule can read of a control, to tell whether a change moved it:
   *  nothing where no rule reads any, so a keystroke in a document with
   *  none works nothing out. */
  const answers = (el: Element): number => {
    if (attr(el, 'dir')?.toLowerCase() === 'auto') {
      directionsBefore.set(el, directionOf(el));
    }
    return view.current?.readsControls ? controlAnswers(el) : 0;
  };
  /** The change to tell of a control, where what a rule reads of it is not
   *  what it was: no refresh for a keystroke that moved no answer. And a
   *  field of `dir=auto` whose text turned its direction, which its style
   *  takes from it (`autoDirected`). */
  const answersMoved = (
    el: Element,
    was: number,
  ): readonly HtmlChange[] | null => {
    // every way a field's text is set comes here after it: a field
    // `field-sizing: content` sizes takes the size of what it holds now
    view.current?.fieldChanged(el);
    const out: HtmlChange[] = [];
    if (view.current?.readsControls && controlAnswers(el) !== was) {
      out.push(controlChange(el));
    }
    const before = directionsBefore.get(el);
    if (before !== undefined) {
      directionsBefore.delete(el);
      if (directionOf(el) !== before) {
        out.push({ type: 'attributes', target: el, attributeName: '-rx-dir' });
      }
    }
    return out.length ? out : null;
  };
  /** A control's validity is the user's to see from now: `:user-valid` and
   *  `:user-invalid`. */
  const showValidity = (el: Element) => {
    if (setUserValidity(el, true) && view.current?.readsControls) {
      touch([controlChange(el)]);
    }
  };

  // What each text field held when it took the focus, or at its last
  // `change`: a field that leaves the focus, or is submitted from, with
  // something else has a `change`.
  const values = React.useRef(new WeakMap<Element, string>());
  /** The text fields whose last change was the user's, since they took
   *  the focus: a change is told on a blur only where it was (Chromium's
   *  `last_change_was_user_edit_`), and a value a script sets while the
   *  field has the focus makes it no change the user made. */
  const userEdited = React.useRef(new WeakSet<Element>());
  const commit = (el: Element) => {
    if (!isTextField(el)) return;
    const was = values.current.get(el);
    const now = forms.value(el);
    if (was === undefined || was === now || !userEdited.current.has(el)) {
      return;
    }
    values.current.set(el, now);
    fire('change', el);
  };

  React.useEffect(() => {
    if (!invalid) return;
    const timer = later(() => setInvalid(null), MESSAGE_MS);
    return () => cancelLater(timer);
  }, [invalid]);

  /** A form that would send what its own constraints refuse says why, at
   *  the first control that is wrong, and sends nothing. */
  const validate = (form: Element, submitter: Element | null): boolean => {
    const wrong = firstInvalid(form, submitter, live);
    if (wrong) {
      setInvalid(wrong);
      widgets.focus(wrong.element);
      return false;
    }
    setInvalid(null);
    return true;
  };

  /** The entry list, built as the form is now, and sent. */
  const send = (
    form: Element,
    submitter: Element | null,
    point?: Point,
    entries?: readonly SubmittedEntry[],
  ) => {
    if (!onSubmit || sandboxed & SB_FORMS) return;
    // what a form names in `accept-charset` is the first its document asks
    // for, and `<Html>` has loaded nothing for it
    if (formEncoding(form, charset) !== 'UTF-8' && !loadedEncodings()) {
      void loadEncodings().then(() => send(form, submitter, point, entries));
      return;
    }
    const node = view.current;
    const submission = formSubmission(form, submitter, {
      base: node?.documentBase ?? baseUrl ?? null,
      documentUrl: baseUrl ?? null,
      live,
      point,
      encoding: charset,
      entries,
    });
    if (submission) onSubmit(submission);
  };

  /** A form the user tried to send shows what is wrong with all of it, a
   *  form with `novalidate` too (HTML 4.10.21.3). */
  const attempted = (form: Element) => {
    const moved = controlsOf(form).filter((el) => setUserValidity(el, true));
    if (moved.length && view.current?.readsControls) {
      touch(moved.map(controlChange));
    }
  };

  /**
   * HTML's order (4.10.21.3, "form submission algorithm"): the form is
   * validated, then its `submit` is asked about, and the entry list is
   * built after it — so a handler that fills in a hidden field has it
   * sent. Built before, as it was, the field went empty.
   */
  const submit = (form: Element, submitter: Element | null, point?: Point) => {
    // a sandbox's form is no form to send, before it is anything else (HTML
    // 4.10.21.3, step 3)
    if (sandboxed & SB_FORMS) return;
    attempted(form);
    // a dialog's form closes its dialog, whoever hears of it
    if (!onSubmit && !onDomEvent && !topLayer?.sendsToDialog(form, submitter)) {
      return;
    }
    if (!validate(form, submitter)) return;
    if (!fire('submit', form, { submitter })) return;
    if (topLayer?.submitted(form, submitter, point)) return;
    send(form, submitter, point);
  };

  /** Put a form back as its markup has it (HTML 4.10.21.5). */
  const resetNow = (form: Element) => {
    if (!forms.reset(form)) return;
    setInvalid(null);
    // A field's text is its widget's, which the markup only starts it
    // with, so a reset sets it in place, as a browser's sets each field's
    // value; the rest follow the attributes the reset put back. Mounting
    // the widgets again instead, by a count of resets in every key, took
    // the focus from the button pressed, and the caret, the scroll and the
    // undo from every field in the document, other forms' included.
    for (const el of controlsOf(form)) {
      const field = widgets.fieldOf(el);
      if (field) field.value = forms.value(el);
      ranges.get(el)?.();
    }
    touch();
  };

  /** A button's activation behaviour (HTML 4.10.6): a submit button
   *  submits its form, a reset button resets it, and any other runs its
   *  `commandfor`'s command or shows its `popovertarget`'s popover, where
   *  that is the document's to do. Reported first, as a pressed widget
   *  is. */
  const press = (button: Element, point?: Point) => {
    onControlChange?.(button, attr(button, 'value') ?? '');
    const kind = buttonType(button);
    const form = kind && kind !== 'button' ? formOwner(button) : null;
    if (!form) {
      topLayer?.activate(button);
      return;
    }
    if (kind === 'submit') submit(form, button, point);
    else if (fire('reset', form)) resetNow(form);
  };

  /** A control's value changed: tell the application, and let a message
   *  about it go. */
  const changed = (
    el: Element,
    value: string | boolean,
    restyle: readonly HtmlChange[] | null,
  ) => {
    onControlChange?.(el, value);
    // a field's change lets its own message go, and a radio's its group's
    if (
      invalid &&
      (invalid.element === el ||
        (tagOf(el) === 'input' &&
          inputType(el) === 'radio' &&
          radioGroup(el).includes(invalid.element)))
    ) {
      setInvalid(null);
    }
    if (restyle) touch(restyle);
  };

  const tick = (el: Element, checked: boolean): HtmlChange => {
    const oldValue = attr(el, 'checked') ?? null;
    forms.remember(el);
    if (checked) el.attribs.checked = '';
    else delete el.attribs.checked;
    return {
      type: 'attributes',
      target: el,
      attributeName: 'checked',
      oldValue,
    };
  };

  /**
   * A box ticked or unticked as a click does it (HTML 4.10.5.1.15): the
   * box changes first, then the click is asked about, and a cancelled click
   * puts it back — the widget shown as it was. One that was not is an
   * `input` and a `change`.
   */
  const setChecked = (el: Element, checked: boolean, init?: DomEventInit) => {
    const was = attr(el, 'checked') !== undefined;
    const mixed = setIndeterminate(el, false);
    const ticked = tick(el, checked);
    if (!fire('click', el, { detail: 1, ...init })) {
      if (mixed) setIndeterminate(el, true);
      touch([ticked, tick(el, was)]);
      return;
    }
    setUserValidity(el, true);
    changed(el, checked, [ticked]);
    fire('input', el);
    fire('change', el);
  };

  // Core's radio is a group member and HTML's is a free-standing input that
  // happens to share a `name`. Each one is therefore its own one-member
  // `RadioGroup`, and the exclusivity that makes it a group is done where
  // HTML keeps it: in the DOM, across the radios of its name in its form.
  // Checked first and asked about after, as a box is, and a cancelled click
  // checks the one that was again (HTML 4.10.5.1.18).
  const checkRadio = (el: Element, init?: DomEventInit) => {
    const own = attr(el, 'checked') !== undefined;
    const before = radioGroup(el).filter(
      (other) => attr(other, 'checked') !== undefined,
    );
    const ticked = before.map((other) => tick(other, false));
    ticked.push(tick(el, true));
    if (!fire('click', el, { detail: 1, ...init })) {
      ticked.push(tick(el, own));
      for (const other of before) ticked.push(tick(other, true));
      touch(ticked);
      return;
    }
    setUserValidity(el, true);
    changed(el, attr(el, 'value') ?? 'on', ticked);
    if (own) return;
    fire('input', el);
    fire('change', el);
  };

  /** A click on what a click activates, asked about first: what is run
   *  only where it was not cancelled. */
  const click = (el: Element, init: DomEventInit, then: () => void) => {
    if (fire('click', el, { detail: 1, ...init })) then();
  };

  // What a control shows that changes with no render of the document's,
  // which only a render of the widgets shows: a file input's label as its
  // dialog's answer comes, and the option a select shows as a script sets
  // its value (`setValue`).
  const [, setShown] = React.useState(0);
  // A file input's dialog.
  const asking = React.useRef(new WeakSet<Element>());
  const setFiles = (el: Element, files: readonly HtmlFile[]) => {
    const was = answers(el);
    chooseFiles(el, files);
    const moved = answersMoved(el, was);
    if (moved) touch(moved);
    setShown((n) => n + 1);
  };
  /** The input's picker (HTML 4.10.5.1.17): one at a time, and what comes
   *  of it is told as `input` and `change`, or, where nothing changed by
   *  it, as `cancel`. */
  const pickFiles = (el: Element) => {
    if (!onPickFiles || isDisabled(el) || asking.current.has(el)) return;
    asking.current.add(el);
    const multiple = attr(el, 'multiple') !== undefined;
    const accept = (attr(el, 'accept') ?? '')
      .split(',')
      .map((token) => token.trim().toLowerCase())
      .filter(Boolean);
    const answered = (files: readonly HtmlFile[] | null) => {
      asking.current.delete(el);
      if (!view.current) return;
      const chosen = multiple ? files : files?.slice(0, 1);
      if (!chosen || sameFiles(chosen, chosenFiles(el))) {
        fire('cancel', el);
        return;
      }
      setUserValidity(el, true);
      setFiles(el, chosen);
      onControlChange?.(el, chosen[0]?.name ?? '');
      fire('input', el);
      fire('change', el);
    };
    onPickFiles({ element: el, multiple, accept }).then(answered, () =>
      answered(null),
    );
  };

  // the option a list box was last pressed on, which a Shift-press runs from
  const anchors = React.useRef(new WeakMap<Element, Element>()).current;
  // and the one it was last pressed on or walked to, which a key goes on from
  const ends = React.useRef(new WeakMap<Element, Element>()).current;
  /**
   * A press on an option of a list box (HTML 4.10.7): it alone is selected,
   * or, in one that takes many, a Ctrl- or Cmd-press toggles it and a
   * Shift-press selects the options from the one last pressed to it. What
   * changed is an `input` and a `change`.
   */
  const pickOption = (
    select: Element,
    option: Element,
    ev: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean },
  ) => {
    // what a reset puts back, before anything changes it
    forms.remember(select);
    const options = optionElements(select);
    const several = isMultiple(select);
    const from = several && ev.shiftKey ? anchors.get(select) : undefined;
    const span =
      from && options.includes(from)
        ? [options.indexOf(from), options.indexOf(option)].sort((a, b) => a - b)
        : null;
    const toggle = several && !span && (ev.ctrlKey || ev.metaKey);
    if (!span) anchors.set(select, option);
    ends.set(select, option);
    // each option's content attribute kept apart, and what the user
    // chose dirty (`setSelectedness`)
    const changes: HtmlChange[] = [];
    // the option a drop-down shows already, by its markup or for being its
    // first, is no change of it
    const same = !several && selectedOptions(select)[0] === option;
    const wanted = options.map((o, i) => {
      const was = attr(o, 'selected') !== undefined;
      // a disabled one among those a Shift-press runs over is left as it is
      return span
        ? optionDisabled(o)
          ? was
          : i >= span[0] && i <= span[1]
        : o === option
          ? !toggle || !was
          : toggle && was;
    });
    options.forEach((o, i) => {
      if (!wanted[i]) changes.push(...setSelectedness(o, false, o === option));
    });
    options.forEach((o, i) => {
      if (wanted[i]) changes.push(...setSelectedness(o, true, o === option));
    });
    if (!changes.length) return;
    if (same) {
      touch(changes);
      return;
    }
    showValidity(select);
    changed(select, optionValue(option), changes);
    fire('input', select);
    fire('change', select);
  };

  /** An option of a customizable list box selected, or no more: with those
   *  selected beside it in one that takes many. */
  const turnOver = (select: Element, option: Element) => {
    if (optionDisabled(option)) return;
    const alone = !isMultiple(select) && attr(option, 'selected') !== undefined;
    if (!alone) {
      pickOption(select, option, TOGGLES);
      return;
    }
    forms.remember(select);
    showValidity(select);
    changed(select, '', setSelectedness(option, false, true));
    fire('input', select);
    fire('change', select);
  };

  /** An option of an open picker pressed: chosen, and the picker shut, or
   *  turned over in one that takes many, which stays down. */
  const chooseInPicker = (
    select: Element,
    option: Element,
    ev: X11MouseEvent<DrawnNode>,
  ) => {
    if (isMultiple(select)) pickOption(select, option, TOGGLES);
    else {
      pickOption(select, option, ev);
      pickerChanged(select, false);
    }
  };

  /** A list box scrolled as little as shows one of its options whole. */
  const showOption = (select: Element, option: Element) => {
    const node = view.current;
    const port = node?.elementRect(select);
    const at = node?.elementRect(option);
    const now = node?.scrollStateOf(select);
    if (!node || !port || !at || !now) return;
    const by = (start: number, end: number, from: number, room: number) =>
      start < from ? start - from : Math.max(0, end - from - room);
    const x = port.x + now.clientLeft;
    const y = port.y + now.clientTop;
    const dx = by(at.x, at.x + at.width, x, now.clientWidth);
    const dy = by(at.y, at.y + at.height, y, now.clientHeight);
    if (dx || dy)
      node.scrollElementTo(select, { x: now.x + dx, y: now.y + dy });
  };

  /** The arrows that go on and back along a select's rows, which go across
   *  the page in a vertical writing mode. */
  const rowKeys = (select: Element): [number, number] => {
    const mode = view.current?.computedStyle(select)?.['writing-mode'];
    return !mode || mode === 'horizontal-tb'
      ? [XK_DOWN, XK_UP]
      : mode.endsWith('-rl')
        ? [XK_LEFT, XK_RIGHT]
        : [XK_RIGHT, XK_LEFT];
  };

  /**
   * The keys that move a list box's selection, as Blink's do: the arrows
   * along its rows, which go across the page in a vertical writing mode,
   * Page Up and Down by as many rows as it shows less one, and Home and
   * End. The option it comes to is selected alone, or with Shift, in one
   * that takes many, with those from the one last picked to it. One with
   * none selected starts at the end the key goes from.
   */
  const listKey = (select: Element, ev: X11KeyboardEvent<DrawnNode>) => {
    if (tagOf(select) !== 'select' || isDropDown(select)) return false;
    if (isDisabled(select) || ev.ctrlKey || ev.altKey || ev.metaKey) {
      return false;
    }
    const node = view.current;
    const [next, back] = rowKeys(select);
    const rows = optionElements(select).filter(
      (o) => !optionDisabled(o) && node?.elementRect(o),
    );
    const key = ev.keysym;
    const forward = key === next || key === XK_PAGE_DOWN;
    // from the one the last key or press came to, while it is selected, or
    // else the last selected in the way the key goes
    const chosen = rows.filter((o) => attr(o, 'selected') !== undefined);
    const end = ends.get(select);
    const from =
      end && chosen.includes(end)
        ? end
        : chosen[forward ? chosen.length - 1 : 0];
    const at = from ? rows.indexOf(from) : forward ? -1 : rows.length;
    const size = parseInt(attr(select, 'size') ?? '', 10);
    const page = Math.max(1, (size > 1 ? size : 4) - 1);
    const to =
      key === next
        ? at + 1
        : key === back
          ? at - 1
          : key === XK_PAGE_DOWN
            ? at + page
            : key === XK_PAGE_UP
              ? at - page
              : key === XK_HOME
                ? 0
                : key === XK_END
                  ? rows.length - 1
                  : null;
    if (to === null) return false;
    const option = rows[Math.min(Math.max(to, 0), rows.length - 1)];
    if (!option) return true;
    // where a Shift-key runs from, which a script's choice moves
    const anchor = anchors.get(select);
    if (from && !(anchor && chosen.includes(anchor))) anchors.set(select, from);
    pickOption(select, option, {
      shiftKey: ev.shiftKey,
      ctrlKey: false,
      metaKey: false,
    });
    showOption(select, option);
    return true;
  };

  /** A summary's activation behaviour (HTML 4.11.2): its details open, or
   *  close. The attribute is the state, as `checked` is a checkbox's, and
   *  `details[open]` a selector a sheet styles by. */
  const toggleDetails = (summary: Element) => {
    const details =
      tagOf(summary) === 'details' ? summary : (summary.parent as Element);
    const oldValue = attr(details, 'open') ?? null;
    if (oldValue !== null) delete details.attribs.open;
    else details.attribs.open = '';
    touch([
      { type: 'attributes', target: details, attributeName: 'open', oldValue },
    ]);
    fire('toggle', details);
  };

  /** A press on a `<label>` is a click on its control (HTML 4.10.4): a
   *  box is toggled, a radio checked, a button pressed, and a field
   *  focused — each after a click on the control the host may cancel. */
  const activateLabel = (control: Element) => {
    if (isDisabled(control)) return;
    const tag = tagOf(control);
    const type = tag === 'input' ? inputType(control) : '';
    if (type === 'checkbox') {
      setChecked(control, attr(control, 'checked') === undefined);
    } else if (type === 'radio') {
      if (attr(control, 'checked') === undefined) checkRadio(control);
      else fire('click', control, { detail: 1 });
    } else if (tag === 'button' || buttonType(control) !== null) {
      click(control, {}, () =>
        press(control, type === 'image' ? { x: 0, y: 0 } : undefined),
      );
    } else if (type === 'file') {
      click(control, {}, () => pickFiles(control));
    } else if (fire('click', control, { detail: 1 })) {
      // a host whose root delegates its focus, a form-associated custom
      // element's among them, is focused through its focus delegate
      // and a customizable list box through the option Tab would come to
      const list =
        tag === 'select' && BASE_SELECTS.has(control) && !isDropDown(control)
          ? pickable(control)
          : null;
      const to = list
        ? (list.find((o) => attr(o, 'selected') !== undefined) ?? list[0])
        : (view.current?.focusDelegate(control) ?? control);
      if (list && to) options.focus?.(to);
      else if (to) widgets.focus(to);
      // and a drop-down's picker drops, as Chrome's does
      if (
        isDropDown(control) &&
        holdsOpen(widgets.triggerOf(control)) !== false
      ) {
        pickerChanged(control, true);
      }
    }
  };

  // The document's own presses. A press and a release on the same thing,
  // close together: a click, not a drag.
  const pressed = React.useRef<{ at: Pressable; x: number; y: number } | null>(
    null,
  );
  // The press that dropped a customizable drop-down's picker, which may be
  // dragged to an option and released there.
  const dropped = React.useRef<{
    select: Element;
    x: number;
    y: number;
  } | null>(null);
  const onMouseDown = (ev: X11MouseEvent<DrawnNode>) => {
    pressed.current = null;
    pointed.current = null;
    dropped.current = null;
    if (ev.button !== 1) return;
    const at = pressableAt(ev);
    // a customizable drop-down's picker goes on a press anywhere but on it
    // or its select, as a popover's light dismiss has it
    const open = picker.current;
    // and one that is shut drops as the button goes down on it, as every
    // drop-down does, where the page let the press go; its release is over
    // the button still, and shuts nothing. Once the press is over, which
    // moves the focus: an option of the picker has it then
    if (
      at?.kind === 'picker' &&
      !at.inside &&
      !ev.defaultPrevented &&
      !isPickerOpen(at.element)
    ) {
      const { element } = at;
      if (open && isBaseDropDown(open)) pickerChanged(open, false);
      dropped.current = { select: element, x: ev.x, y: ev.y };
      void Promise.resolve().then(() => pickerChanged(element, true));
      return;
    }
    if (
      open &&
      isBaseDropDown(open) &&
      at?.element !== open &&
      // a field's widget in it is its element's
      !inPicker(
        open,
        widgets.elementOf(ev.target as DrawnNode) ?? elementAt(ev),
      )
    ) {
      pickerChanged(open, false);
    }
    // a list box takes its option as the button goes down, as Blink's
    // does, where the page let the press go; a drop-down's picker, a
    // customizable list box and a finger, whose press may be a pan's, take
    // theirs as it comes up, as Chrome's do
    if (
      at?.kind === 'option' &&
      !isDropDown(at.control) &&
      !BASE_SELECTS.has(at.control) &&
      !byFinger(ev)
    ) {
      if (!ev.defaultPrevented) pickOption(at.control, at.element, ev);
    } else if (at) pressed.current = { at, x: ev.x, y: ev.y };
  };
  // What a release lands on, taken before anything it does changes what
  // is there: a light dismiss hides a popover as the button goes up, before
  // the click, and the popover's exit transition can leave it over the
  // button the click is for (`noteRelease`).
  const released = React.useRef<{
    ev: X11MouseEvent<DrawnNode>;
    at: Pressable | null;
  } | null>(null);
  const noteRelease = (ev: X11MouseEvent<DrawnNode>) => {
    released.current =
      pressed.current && ev.button === 1 ? { ev, at: pressableAt(ev) } : null;
  };
  const onMouseUp = (ev: X11MouseEvent<DrawnNode>) => {
    const start = pressed.current;
    const noted = released.current?.ev === ev ? released.current : null;
    pressed.current = null;
    released.current = null;
    const from = dropped.current;
    if (from && ev.button === 1) {
      dropped.current = null;
      // released on an option it was dragged to, the press that dropped the
      // picker chooses it, as a menu's does (HTML 4.10.7: an option is chosen
      // as the button comes up). One that never moved is the click that
      // opened it, whatever option the picker put under it
      const to =
        Math.abs(ev.x - from.x) > CLICK_SLOP ||
        Math.abs(ev.y - from.y) > CLICK_SLOP
          ? pressableAt(ev)
          : null;
      if (
        to?.kind === 'option' &&
        to.control === from.select &&
        isPickerOpen(from.select)
      ) {
        chooseInPicker(to.control, to.element, ev);
      }
      return;
    }
    if (!start || ev.button !== 1) return;
    if (
      Math.abs(ev.x - start.x) > CLICK_SLOP ||
      Math.abs(ev.y - start.y) > CLICK_SLOP
    ) {
      return;
    }
    const at = noted ? noted.at : pressableAt(ev);
    if (!at || at.element !== start.at.element) return;
    if (at.kind === 'label') {
      // a label is text, and a drag that selected some of it was reading
      // it; a button is pressed however many times it is clicked
      if (!(ev.currentTarget?.textSelection?.isCollapsed ?? true)) return;
      activateLabel(at.control);
    } else if (at.kind === 'summary') {
      // its text, as a label's is, and read the same way
      if (!(ev.currentTarget?.textSelection?.isCollapsed ?? true)) return;
      toggleDetails(at.element);
    } else if (at.kind === 'media') {
      view.current?.togglePlayback(at.element);
    } else if (at.kind === 'image')
      press(at.element, imagePoint(at.element, ev));
    else if (at.kind === 'check') activateLabel(at.element);
    // a customizable drop-down opens and shuts its picker, and an option in
    // its picker is chosen and shuts it
    else if (at.kind === 'picker') {
      if (!at.inside) pickerChanged(at.element, false);
    } else if (at.kind === 'option') {
      if (isDropDown(at.control)) {
        chooseInPicker(at.control, at.element, ev);
      } else {
        // one of several is turned over, and the rest stay as they are
        pickOption(at.control, at.element, TOGGLES);
      }
    } else press(at.element);
  };

  /** Where in an image button a press landed, in its own CSS pixels. */
  const imagePoint = (el: Element, ev: X11MouseEvent<DrawnNode>): Point => {
    const node = view.current;
    const rect = node?.elementRect(el);
    const origin = node?.getClientRects()[0];
    if (!rect || !origin) return { x: 0, y: 0 };
    return {
      x: Math.max(0, ev.x - origin.x - rect.x),
      y: Math.max(0, ev.y - origin.y - rect.y),
    };
  };

  // `autofocus`: the first control that asks for the focus gets it once a
  // document is up — where nothing else in the window holds it. A page
  // never takes the keyboard from the application around it.
  const autofocused = React.useRef<Document | null>(null);
  const autofocus = (rects: readonly ControlRect[]) => {
    const document = view.current?.document ?? null;
    if (!document || autofocused.current === document) return;
    // what happens by itself, which a sandbox with no `allow-scripts` has
    // none of (HTML 6.6.5, "flush autofocus candidates")
    if (sandboxed & SB_AUTOMATIC) return;
    // nor where a dialog's focusing steps have done with it
    if (autofocusProcessed(document)) return;
    const wants = rects.find((r) => attr(r.element, 'autofocus') !== undefined);
    if (!wants) return;
    // nor while a style sheet blocks scripts, whose rules may hide the
    // candidate (HTML 6.6.5, step 2): the controls are reported again once
    // it is in, and asked again then
    if (view.current?.scriptsBlocked()) return;
    autofocused.current = document;
    let top: DrawnNode | null = view.current as unknown as DrawnNode;
    while (top?.parent) top = top.parent as DrawnNode;
    if (top?.focusWithin) return;
    widgets.focus(wants.element);
  };

  /** How far a text field's widget has scrolled what it holds. */
  // Where a page scrolled a text area with no widget yet, which it is put at
  // once it is laid out.
  const scrollOwed = React.useMemo(
    () => new Map<Element, { x?: number; y?: number }>(),
    [],
  );
  const fieldScrolled: Forms['scrolled'] = (el) => {
    if (!isTextField(el)) return null;
    // `contentBox` is core's `Node`'s, which its `TextInputNode` declares
    // nothing of
    const field = widgets.fieldOf(el) as
      (TextInputNode & Pick<ElementNode, 'contentBox'>) | null;
    const area = tagOf(el) === 'textarea';
    const owed = area ? scrollOwed.get(el) : undefined;
    if (owed || !field) {
      // where the widget will be put, no further than the text reaches
      const box = owed && view.current?.clientBoxOf(el);
      if (!box) return null;
      const reach = (to = 0, far = 0): number =>
        Math.max(0, Math.min(Math.abs(to), far));
      return {
        along: reach(owed.x, (box.scrollWidth ?? box.width) - box.width),
        down: reach(owed.y, (box.scrollHeight ?? box.height) - box.height),
      };
    }
    // core keeps how far it has scrolled to itself, and says where it draws
    // what the field holds: past the start edge by as far as it scrolled
    const rects = field.textRangeRects(
      0,
      area ? 1 : (field.textContent() ?? '').length,
    );
    if (!rects.length) return { along: 0, down: 0 };
    const { x, y, width } = field.contentBox();
    const over =
      field.direction === 'rtl'
        ? Math.max(...rects.map((r) => r.x + r.width)) - x - width
        : x - Math.min(...rects.map((r) => r.x));
    const scale = field.scale || 1;
    // and an `<input>` goes to its caret as it paints, and to its start once
    // it has lost the focus: where that paint will have it is where it is to
    // a page, whose frame may come before the window's
    let chased = over;
    const caret = selectingField(field);
    if (!area && coreFocused(view.current) !== field) chased = 0;
    else if (!area && caret) {
      const { start, end, direction } = selectionOf(caret);
      const value = field.textContent() ?? '';
      const to = value.slice(0, direction === 'backward' ? start : end);
      const at = field.textCaretRect([...to].length);
      // core keeps two pixels for the caret itself
      const room = width - 2 * scale;
      const from = at && at.x - x;
      if (from !== null && (from < 0 || from > room)) {
        const by = from < 0 ? from : from - room;
        chased += field.direction === 'rtl' ? -by : by;
      }
    }
    return {
      along: Math.max(0, chased / scale),
      down: area ? Math.max(0, (y - rects[0].y) / scale) : 0,
    };
  };
  /** The text area a page's script is scrolling, whose widget comes to its
   *  place in two steps: what moved is told once they are over. */
  const scrolling = React.useRef<Element | null>(null);

  const ctx: ControlContext = {
    view,
    forms,
    widgets,
    ranges,
    picker: picker.current,
    pickerChanged,
    answers,
    answersMoved,
    pickFiles,
    changed,
    setChecked,
    checkRadio,
    press,
    click,
    scrollOwed: (el) => {
      if (!scrollOwed.has(el)) return undefined;
      return () => {
        const owed = scrollOwed.get(el);
        if (!scrollOwed.delete(el)) return;
        scrollField(el, owed?.x, owed?.y);
      };
    },
    textScrolled: (el) => {
      if (scrolling.current !== el) onElementScroll?.(el);
    },
    focused,
    input: (el) => {
      fire('input', el);
      // after its listeners, whose value sets are the page's
      userEdited.current.add(el);
    },
    watchSelection,
    step: (el, up) => {
      if (onStep?.(el, up)) return;
      const next = steppedNumber(el, up);
      if (next === null) return;
      const was = answers(el);
      forms.setTyped(el, next);
      const field = widgets.fieldOf(el);
      if (field) field.value = next;
      const moved = answersMoved(el, was);
      if (moved) touch(moved);
      onControlChange?.(el, next);
      fire('input', el);
      fire('change', el);
    },
    selected: (el) => {
      showValidity(el);
      fire('input', el);
      fire('change', el);
    },
    settled: (el) => {
      showValidity(el);
      fire('change', el);
    },
    submitFrom: (field) => {
      // what was typed is committed before the form goes, as Enter
      // commits it in a browser
      commit(field);
      const plan = implicitSubmission(field);
      if (plan) submit(plan.form, plan.submitter);
    },
  };

  const rendered = React.useRef<readonly ControlRect[]>([]);
  React.useEffect(() => autofocus(rendered.current));

  const scrollField: Forms['scrollField'] = (el, x, y) => {
    if (!isTextField(el)) return false;
    // core's `<textarea>` scrolls by an amount and keeps where it is to
    // itself, so a place is the start and then that far on
    // (`scrollBy({ x, y })`, logical, `x` only where it does not wrap)
    const field = widgets.fieldOf(el) as {
      scrollBy?(by: { x?: number; y?: number }): void;
    } | null;
    if (!field && tagOf(el) === 'textarea') {
      // none mounted yet: where its widget starts
      scrollOwed.set(el, {
        ...scrollOwed.get(el),
        ...(x !== undefined && { x }),
        ...(y !== undefined && { y }),
      });
      return true;
    }
    if (typeof field?.scrollBy !== 'function') return false;
    const far = 1e9;
    const was = fieldScrolled(el);
    scrolling.current = el;
    try {
      field.scrollBy({
        x: x === undefined ? 0 : -far,
        y: y === undefined ? 0 : -far,
      });
      field.scrollBy({ x: x ?? 0, y: y ?? 0 });
    } finally {
      scrolling.current = null;
    }
    const now = fieldScrolled(el);
    if (was?.along !== now?.along || was?.down !== now?.down) {
      ctx.textScrolled(el);
    }
    return true;
  };

  return {
    onMouseDown,
    onMouseUp,
    noteRelease,
    pointedClick: (el, init) => {
      pointed.current = { el, init };
    },
    render: (rects, look) => {
      rendered.current = rects;
      return {
        widgets: rects.map((rect) => renderControl(rect, look, ctx)),
        message: invalid
          ? renderMessage(invalid, rects, view.current, look)
          : null,
      };
    },
    focusControl: (el) => widgets.focus(el),
    // HTML 4.10.5.1.18 leaves the keys to the platform; every engine moves
    // through the group in tree order, wrapping, past what is disabled,
    // and checks what it lands on with a click
    submitFrom: ctx.submitFrom,
    radioStep: (el, forward) => {
      if (tagOf(el) !== 'input' || inputType(el) !== 'radio') return false;
      const group = radioGroupInOrder(el);
      const at = group.indexOf(el);
      if (at < 0 || group.length < 2) return false;
      for (let i = 1; i < group.length; i += 1) {
        const next =
          group[(at + (forward ? i : group.length - i)) % group.length];
        if (attr(next, 'disabled') !== undefined || isDisabled(next)) continue;
        widgets.focus(next);
        checkRadio(next, { detail: 0 });
        return true;
      }
      return false;
    },
    controlOf: (node) => widgets.elementOf(node),
    value: (el) => controlState(el, forms),
    showSelection: () => setShown((n) => n + 1),
    setValue: (el, value, tell) => {
      const tag = tagOf(el);
      const type = tag === 'input' ? inputType(el) : '';
      if (type === 'checkbox' || type === 'radio') {
        const on = value === true || value === 'true';
        const ticked =
          on && type === 'radio'
            ? radioGroup(el).map((other) => tick(other, false))
            : [];
        ticked.push(tick(el, on));
        if (tell) tell(ticked);
        else touch(ticked);
        return true;
      }
      // a boolean is a checkedness, which no other control shows: never
      // its text, which `String(false)` would have made it
      if (typeof value === 'boolean') return false;
      if (tag === 'select') {
        forms.remember(el);
        touch(setSelectedOption(el, String(value)));
        // and its widget, which reads the option it shows as it renders, is
        // rendered again: `touch` tells the document and renders nothing
        setShown((n) => n + 1);
        return true;
      }
      if (isRange(el)) {
        const was = answers(el);
        forms.setTyped(el, rangeValue(el, String(value)), true);
        ranges.get(el)?.();
        const moved = answersMoved(el, was);
        if (moved) touch(moved);
        return true;
      }
      // a date field's segments show what the form holds, sanitized: what
      // is no value of its type is none
      if (isDateField(el)) {
        const was = answers(el);
        forms.setTyped(el, String(value), true);
        ranges.get(el)?.();
        const moved = answersMoved(el, was);
        if (moved) touch(moved);
        return true;
      }
      if (!isTextField(el)) return false;
      const text = String(value);
      const was = answers(el);
      const before = forms.value(el);
      forms.setTyped(el, text, true);
      // what a script sets is what the field shows once its value
      // sanitization has run (HTML 4.10.5.4, `value`'s setter): an email's
      // white space at its ends, a number's bad input, a line break
      const shown = forms.value(el);
      if (shown !== text) forms.setTyped(el, shown, true);
      // a value that changes moves the caret to its end, unselected (HTML
      // 4.10.5.4, `value`'s setter); one set again leaves it where it was
      const moves = shown !== before;
      if (moves) {
        const end = shown.length;
        forms.keepSelection(el, { start: end, end, direction: 'none' });
        SELECTED_IN.add(el);
      }
      // a value set is no change the user made, and what the field held
      // when it took the focus stays what a later edit of the user's is
      // compared with (WPT's change-set-value): set back to it in an
      // `input` listener and then to what was typed, it is still a change
      userEdited.current.delete(el);
      const field = widgets.fieldOf(el);
      if (field) field.value = shown;
      if (moves) {
        const end = shown.length;
        selectingField(field)?.setSelectionRange(end, end, 'none');
      }
      const moved = answersMoved(el, was);
      if (moved) touch(moved);
      return true;
    },
    selection: (el) => {
      if (!isTextField(el)) return null;
      // a field nothing has selected in, focused or given a new value has
      // its caret at its start, as a browser's has, whatever core's widget
      // mounted with: that caret is where a user's focus puts it
      if (!SELECTED_IN.has(el)) return AT_START;
      const lost = holder.current === el ? null : lostRange(el);
      if (lost) return lost;
      const field = selectingField(widgets.fieldOf(el));
      if (field) return selectionOf(field);
      const end = shownText(el).length;
      return forms.selection(el) ?? { start: end, end, direction: 'none' };
    },
    indexAt: (el, x, y) => {
      if (!isTextField(el)) return null;
      const field = widgets.fieldOf(el);
      if (!field) return null;
      // core's accessors are code points and device pixels, and the
      // page's offsets UTF-16 units of what the widget shows
      const scale = field.scale || 1;
      const offsets = codeUnitOffsets(field.textContent() ?? '');
      const at = field.textIndexAt(x * scale, y * scale);
      const end = shownText(el).length;
      return Math.min(
        offsets[Math.max(0, Math.min(at, offsets.length - 1))],
        end,
      );
    },
    rangeRects: (el, start, end) => {
      if (!isTextField(el)) return null;
      const field = widgets.fieldOf(el);
      if (!field) return null;
      // the page's offsets are UTF-16 units, and core's accessors code
      // points and device pixels
      const scale = field.scale || 1;
      const offsets = codeUnitOffsets(field.textContent() ?? '');
      const point = (unit: number): number => {
        let i = 0;
        while (i + 1 < offsets.length && offsets[i + 1] <= unit) i++;
        return i;
      };
      const logical = (r: {
        x: number;
        y: number;
        width: number;
        height: number;
      }) => ({
        x: r.x / scale,
        y: r.y / scale,
        width: r.width / scale,
        height: r.height / scale,
      });
      return {
        rects: field.textRangeRects(point(start), point(end)).map(logical),
        // and where the widget is, which a widget mounted in this render
        // and not laid out yet is not
        box: logical(field.abs),
      };
    },
    setSelection: (el, selection) => {
      if (!isTextField(el)) return false;
      SELECTED_IN.add(el);
      pageSelected.current = el;
      // offsets into what its widget shows, an email's white space and all
      const length = shownText(el).length;
      const end = clampOffset(selection.end, length);
      const kept: FieldSelection = {
        start: clampOffset(selection.start, end),
        end,
        direction: selection.direction,
      };
      forms.keepSelection(el, kept);
      const field = selectingField(widgets.fieldOf(el));
      if (field) field.setSelectionRange(kept.start, kept.end, kept.direction);
      seen.current.set(el, field ? selectionOf(field) : kept);
      noteRange(el);
      return true;
    },
    scrollField,
    scrolled: fieldScrolled,
    showPicker: (el) => {
      // a date field's picker is the widget's own popup, dropped from its
      // first render where its widget is still to mount
      if (isDateField(el)) {
        if (isDisabled(el) || attr(el, 'readonly') !== undefined) return false;
        pickerChanged(el, true);
        return true;
      }
      if (!isDropDown(el) || isDisabled(el)) return false;
      // Asked before its widget is mounted — a select just shown — it is
      // down from the widget's first commit, where the core's select takes
      // `open`; `came` finds out where it does not.
      if (holdsOpen(widgets.triggerOf(el)) === false) return false;
      pickerChanged(el, true);
      return true;
    },
    hidePickers: (but) => {
      const open = picker.current;
      // a popover or a dialog in an option is shown over the picker it is
      // in, which is an ancestor of it (HTML 6.12, "hide all popovers until")
      if (open && !(but && holds(open, but))) {
        pickerChanged(open, false);
      }
    },
    validate: (form, submitter, attempt) => {
      if (attempt) attempted(form);
      return validate(form, submitter);
    },
    submitNow: (form, submitter, entries) => {
      if (!topLayer?.submitted(form, submitter)) {
        send(form, submitter, undefined, entries);
      }
    },
    resetNow,
    activate: (el, byKey) => {
      const tag = tagOf(el);
      // a key on one with no summary is on the user agent's (`hasSummary`)
      if (byKey && tag === 'details' && !hasSummary(el)) {
        toggleDetails(el);
        return true;
      }
      if (tag === 'summary') {
        // the first of its details' alone (HTML 4.11.2)
        if (!isSummaryOf(el)) return false;
        toggleDetails(el);
        return true;
      }
      if (showsMediaControls(el, tag)) {
        view.current?.togglePlayback(el);
        return true;
      }
      if (isDisabled(el)) return false;
      if (tag === 'button' || isInputButton(el)) {
        press(el);
        return true;
      }
      // ticked before its click is told, which this tells (HTML's legacy
      // pre-activation behaviour)
      if (isCheckable(el)) {
        activateLabel(el);
        return true;
      }
      if (tag === 'input' && inputType(el) === 'image') {
        // from the keyboard, as a browser's: at the image's corner
        press(el, { x: 0, y: 0 });
        return true;
      }
      return false;
    },
    pickerKey: (el, ev, activates) => {
      const listBox = tagOf(el) === 'option' ? baseListBoxOf(el) : null;
      const select = listBox ?? pickerAround(el);
      if (!select || (listBox && isDisabled(listBox))) return false;
      const { keysym } = ev;
      if (keysym === XK_ESCAPE) {
        if (listBox) return false;
        pickerChanged(select, false);
        return true;
      }
      if (activates) {
        // what is in an option beside its text has its own
        if (tagOf(el) !== 'option') return false;
        // in a list box it is turned over, as one of several or the only
        // one, and so is one of several in a picker, which stays down
        if (listBox || isMultiple(select)) {
          turnOver(select, el);
          return true;
        }
        if (!optionDisabled(el)) {
          pickOption(select, el, {
            shiftKey: false,
            ctrlKey: false,
            metaKey: false,
          });
        }
        pickerChanged(select, false);
        return true;
      }
      const node = view.current;
      const list = pickable(select).filter((o) => node?.elementRect(o));
      let option: Element | null = el;
      while (option && option !== select && tagOf(option) !== 'option') {
        option = option.parent as Element | null;
      }
      const at = option ? list.indexOf(option) : -1;
      const last = list.length - 1;
      const [next, back] = rowKeys(select);
      const plain = !ev.ctrlKey && !ev.altKey && !ev.metaKey;
      const char =
        plain && ev.key?.length === 1 && (ev.codepoint ?? 0) > 32
          ? ev.key
          : null;
      const to =
        // down the page and up it too where the rows go across it
        keysym === next || keysym === XK_DOWN
          ? list[Math.min(at + 1, last)]
          : keysym === back || keysym === XK_UP
            ? list[Math.max(at - 1, 0)]
            : keysym === XK_HOME
              ? list[0]
              : keysym === XK_END
                ? list[last]
                : keysym === XK_PAGE_DOWN || keysym === XK_PAGE_UP
                  ? node?.pageOption(select, list, at, keysym === XK_PAGE_DOWN)
                  : char
                    ? (seek(select, list, at, char) ?? undefined)
                    : null;
      if (to === null) return false;
      if (to && to !== el) {
        options.focus?.(to, true);
        node?.showOption(select, to);
      }
      return true;
    },
    pickerTab: (el) => {
      const select = pickerAround(el);
      // in one that holds more than options Tab goes from one to the next
      if (!select || holdsMore(select)) return null;
      pickerChanged(select, false);
      return select;
    },
    commandOption: (el) => {
      const select = selectOf(el);
      if (!select || isDisabled(select) || optionDisabled(el)) return false;
      // one of several is turned over
      pickOption(select, el, TOGGLES);
      return true;
    },
    selectPicker: (el, to) => {
      if (!isBaseDropDown(el) || isDisabled(el)) return false;
      const open = isPickerOpen(el);
      const want = to === 'toggle' ? !open : to === 'open';
      if (want === open) return false;
      pickerChanged(el, want);
      return true;
    },
    listKey,
    pickFiles,
    setFiles,
    focused: (el, on) => focused(el, on),
    focusedOwed: (el) => {
      focused(el, true, true);
      return owedTo.current === el;
    },
    letGo,
    forget: (el) => {
      if (holder.current === el) holder.current = null;
      if (blurred.current === el) blurred.current = null;
      if (owedTo.current === el) owedTo.current = null;
    },
    lose: (el) => {
      owedTo.current = el;
      lostTo.current = el;
    },
    lost: () => {
      const el = lostTo.current;
      return el && el === owedTo.current && connected(el) ? el : null;
    },
    // not one taken out since, or in what was taken out, which nothing
    // will come for
    owed: () =>
      owedTo.current && connected(owedTo.current) ? owedTo.current : null,
    userInput: (kind) => {
      lastInput.current = kind;
      // a press is taken to land on what takes the focus until
      // `pressedNothing` says it did not
      pressFocused.current = kind === 'pointer';
      // and the keyboard used while something has the focus shows it
      // (Selectors 4, 9.4): a ring comes round a field a press focused
      // once a key is typed in it
      const node = view.current;
      const el = node?.focusedElement;
      if (kind === 'keyboard' && el && !node.focusShows)
        node.setFocus(el, true);
    },
    pressedNothing: () => {
      pressFocused.current = false;
    },
    scriptFocus: (el, visible, placed) => {
      placedFocus.current = placed ? el : null;
      asked.current = el
        ? {
            el,
            visible: visible ?? !pressFocused.current,
            said: visible !== undefined,
          }
        : null;
    },
  };
}

/** Whether `inner` is `outer` or in it. */
function holds(outer: Element, inner: Element): boolean {
  for (let at: Element['parent'] = inner; at; at = at.parent) {
    if (at === outer) return true;
  }
  return false;
}

/** HTML's interactive content (3.2.5.2.7), a press on which in a `<label>`
 *  is no press of the label's. */
function isInteractiveContent(el: Element): boolean {
  // HTML's own: an SVG `<details>` is only a name
  if (namespaceOf(el) !== HTML_NAMESPACE) return false;
  const tag = tagOf(el);
  if (tag === 'a') return attr(el, 'href') !== undefined;
  if (tag === 'audio' || tag === 'video') {
    return attr(el, 'controls') !== undefined;
  }
  if (tag === 'img') return attr(el, 'usemap') !== undefined;
  if (tag === 'input') return inputType(el) !== 'hidden';
  return INTERACTIVE_TAGS.has(tag);
}
const INTERACTIVE_TAGS = new Set([
  'button',
  'details',
  'embed',
  'iframe',
  'label',
  'select',
  'textarea',
]);

/** What a press in the document can be a press of. */
type Pressable =
  | { kind: 'button'; element: Element }
  | { kind: 'image'; element: Element }
  | { kind: 'check'; element: Element }
  | { kind: 'option'; element: Element; control: Element }
  | { kind: 'summary'; element: Element }
  /** An `<audio>`'s controls: a `<video>`'s press is its player's. */
  | { kind: 'media'; element: Element }
  /** A customizable drop-down, whose press opens and shuts its picker. */
  /** A customizable drop-down: its button, or `inside` its picker, which a
   *  press opens and shuts nothing on. */
  | { kind: 'picker'; element: Element; inside?: boolean }
  | { kind: 'label'; element: Element; control: Element };

/** The document's element under a press. */
function elementAt(ev: X11MouseEvent<DrawnNode>): Element | null {
  const target = ev.target as {
    elementAtPoint?: (x: number, y: number) => Element | null;
  } | null;
  return typeof target?.elementAtPoint === 'function'
    ? target.elementAtPoint(ev.x, ev.y)
    : null;
}

/** The generated box a press is on, and the element it is of. */
function pseudoAt(
  ev: X11MouseEvent<DrawnNode>,
): { element: Element; which: string } | null {
  const target = ev.target as {
    pseudoAtPoint?: (
      x: number,
      y: number,
    ) => { element: Element; which: string } | null;
  } | null;
  return target?.pseudoAtPoint?.(ev.x, ev.y) ?? null;
}

/**
 * The thing a press lands on: the nearest `<button>`, image button,
 * `<label>` or details' summary around the element under it. A link inside
 * one is the link's, and a disabled button is pressed by nobody; a label
 * with nothing to label is only text.
 */
function pressableAt(ev: X11MouseEvent<DrawnNode>): Pressable | null {
  const pressed = elementAt(ev);
  let node = pressed;
  let interactive = false;
  for (
    ;
    node;
    node = node.parent?.type === 'tag' ? (node.parent as Element) : null
  ) {
    const tag = tagOf(node);
    if (tag === 'a' && attr(node, 'href') !== undefined) return null;
    if (tag === 'audio' && showsMediaControls(node, tag)) {
      return { kind: 'media', element: node };
    }
    // a `<button>`, and an input button the document draws, which a press
    // on its palette widget would not reach here
    if (tag === 'button' || isInputButton(node)) {
      // but a customizable drop-down's own button, which is its content
      // and nothing of a button's (`select > button:first-child`)
      const up = node.parent as Element | null;
      if (!(tag === 'button' && up && isBaseDropDown(up))) {
        return isDisabled(node) ? null : { kind: 'button', element: node };
      }
    }
    if (tag === 'select' && isBaseDropDown(node)) {
      if (isDisabled(node)) return null;
      // on its picker, and not on an option in it, is no press of its
      // button: it shuts nothing, as a press there is no light dismiss
      const on = pseudoAt(ev);
      const inside =
        inPicker(node, pressed) ||
        (on?.element === node && on.which === 'picker');
      return { kind: 'picker', element: node, ...(inside && { inside }) };
    }
    if (tag === 'input' && inputType(node) === 'image') {
      return isDisabled(node) ? null : { kind: 'image', element: node };
    }
    // a checkbox or a radio button the document draws (`drawnControl`)
    if (isCheckable(node)) {
      return isDisabled(node) ? null : { kind: 'check', element: node };
    }
    // an option of a list box, which the document draws
    if (tag === 'option') {
      const select = selectOf(node);
      // a copy of one in a `<selectedcontent>` is its button's content
      if (!select) continue;
      if (isDropDown(select) && !isBaseDropDown(select)) return null;
      return isDisabled(select) || optionDisabled(node)
        ? null
        : { kind: 'option', element: node, control: select };
    }
    if (tag === 'label') {
      // on interactive content in it, the press is that content's (HTML
      // 4.10.4)
      const control = interactive ? null : labeledControl(node);
      return control ? { kind: 'label', element: node, control } : null;
    }
    // nor of a summary around an `<embed>`, an image map or a control in it
    if (tag === 'summary' && !interactive && isSummaryOf(node)) {
      return { kind: 'summary', element: node };
    }
    if (
      tag === 'details' &&
      node === pressed &&
      pseudoAt(ev)?.which === 'default-summary'
    ) {
      return { kind: 'summary', element: node };
    }
    if (isInteractiveContent(node)) interactive = true;
  }
  return null;
}

/**
 * The box each element's widget is mounted in, by element: the key the
 * widget is mounted under, and where to find it to give it the focus.
 */
class WidgetBoxes {
  private _ids = new WeakMap<Element, number>();
  private _next = 0;
  private _boxes = new Map<Element, DrawnNode>();
  private _elements = new WeakMap<DrawnNode, Element>();
  private _refs = new WeakMap<Element, (node: DrawnNode | null) => void>();

  /** `came` hears of each element whose widget's box mounted, with the
   *  widget in it; `leaving` of each whose box is unmounting, while the
   *  widget can still be found; `gone` of it once it has. */
  constructor(
    private readonly _hooks: {
      came: (el: Element) => void;
      leaving: (el: Element) => void;
      gone: (el: Element) => void;
    },
  ) {}

  idOf(el: Element): number {
    let id = this._ids.get(el);
    if (id === undefined) this._ids.set(el, (id = ++this._next));
    return id;
  }

  /** A ref for the box of `el`'s widget, the same one every render. */
  refOf(el: Element): (node: DrawnNode | null) => void {
    let ref = this._refs.get(el);
    if (!ref) {
      ref = (node) => {
        if (node) {
          this._boxes.set(el, node);
          this._elements.set(node, el);
          this._hooks.came(el);
        } else if (this._boxes.get(el)) {
          this._hooks.leaving(el);
          this._boxes.delete(el);
          this._hooks.gone(el);
        }
      };
      this._refs.set(el, ref);
    }
    return ref;
  }

  /** The element whose widget's box `node` is, or is inside. */
  elementOf(node: DrawnNode | null): Element | null {
    for (let at = node; at; at = at.parent as DrawnNode | null) {
      const el = this._elements.get(at);
      if (el) return this._boxes.get(el) === at ? el : null;
    }
    return null;
  }

  /** The text field `el`'s widget is, where it is one and is mounted: the
   *  `<textinput>` or `<textarea>` in its box. */
  fieldOf(el: Element): TextInputNode | null {
    const box = this._boxes.get(el);
    const stack: DrawnNode[] = box ? [box] : [];
    while (stack.length) {
      const node = stack.pop()!;
      if (node.kind === 'textinput' || node.kind === 'textarea') {
        return node as TextInputNode;
      }
      stack.push(...(node.children as DrawnNode[]));
    }
    return null;
  }

  /** The trigger of `el`'s widget, where it is a `<Select>` and is
   *  mounted: the node in its box that is the combobox. */
  triggerOf(el: Element): DrawnNode | null {
    const box = this._boxes.get(el);
    const stack: DrawnNode[] = box ? [box] : [];
    while (stack.length) {
      const node = stack.pop()!;
      const props = (node as unknown as { props: Record<string, unknown> })
        .props;
      if (props.role === 'combobox') return node;
      stack.push(...(node.children as DrawnNode[]));
    }
    return null;
  }

  /** Focus `el`'s widget: the first node in its box that takes the focus. */
  focus(el: Element): boolean {
    const box = this._boxes.get(el);
    // one its element has no more use for, its `type` made a button's, is
    // still mounted until the next render: the focus is owed to the stop
    // that comes, or a key before then goes into the field that was (WPT's
    // pointerevent_click_is_a_pointerevent)
    if (!box || isInputButton(el)) return false;
    const stack: DrawnNode[] = [box];
    while (stack.length) {
      const node = stack.shift()!;
      if (takesFocus(node)) {
        node.focus();
        return true;
      }
      stack.unshift(...(node.children as DrawnNode[]));
    }
    return false;
  }
}

/**
 * Whether a press, a release or a click is one core made up rather than a
 * pointer's: what Space or Enter on a widget does, and an assistive
 * technology's activation (`synthesizeClick`), whose native event is a
 * point, the key's modifiers and time, and a button of 1 — and nothing else
 * a real event of any backend carries.
 */
export function madeUpByCore(ev: unknown): boolean {
  const native = (ev as { nativeEvent?: Record<string, unknown> | null })
    .nativeEvent;
  if (!native || native.keycode !== 1) return false;
  const keys = Object.keys(native);
  return (
    keys.length === 5 &&
    ['x', 'y', 'buttons', 'keycode', 'time'].every((k) => k in native)
  );
}

/**
 * Whether a node takes the focus: core's rule, which it keeps to itself
 * (`isFocusable` in its a11y.js) — `focusable` or a `tabIndex` where the
 * props say, and else the element's own default (a `<textinput>`'s) or a
 * selectable surface, and never when disabled. `focus()` itself focuses
 * any node it is asked to, the box a widget sits in included.
 */
function takesFocus(node: DrawnNode): boolean {
  const { props, focusableByDefault } = node as unknown as {
    props: Record<string, unknown>;
    focusableByDefault?: boolean;
  };
  if (props.disabled) return false;
  if (typeof props.focusable === 'boolean') return props.focusable;
  if (props.tabIndex != null) return true;
  return (focusableByDefault ?? false) || props.selectable === true;
}

// --- the widgets ------------------------------------------------------------

/** What every mounted control shares: the live state, and what to do when
 *  one changes or is pressed. */
interface ControlContext {
  /** The element, which a widget's box asks the size of its control. */
  view: React.RefObject<HtmlViewNode | null>;
  forms: FormState;
  widgets: WidgetBoxes;
  /** What asks each range's or date field's widget to show what it holds. */
  ranges: Map<Element, () => void>;
  /** The `<select>` whose menu is down, or the date field whose picker
   *  is, or null. */
  picker: Element | null;
  /** A `<select>`'s widget says its menu went down, or came up, or a date
   *  field's its picker. */
  pickerChanged: (el: Element, open: boolean) => void;
  /** What a rule can read of a control, and the change to tell of it where
   *  that moved since. */
  answers: (el: Element) => number;
  answersMoved: (el: Element, was: number) => readonly HtmlChange[] | null;
  changed: (
    el: Element,
    value: string | boolean,
    restyle: readonly HtmlChange[] | null,
  ) => void;
  setChecked: (el: Element, checked: boolean) => void;
  checkRadio: (el: Element) => void;
  /** A button was pressed: what it does to its form. */
  press: (button: Element) => void;
  /** A file input's button was pressed. */
  pickFiles: (el: Element) => void;
  /** A click on a widget, asked about before `then` runs. */
  click: (el: Element, init: DomEventInit, then: () => void) => void;
  /** A field's widget took the focus, or gave it up. */
  focused: (el: Element, on: boolean) => void;
  /** A text area's widget scrolled its text: its `scroll`. */
  /** What puts a text area at where a page scrolled it before it had a
   *  widget, once that is laid out; none where nothing did. */
  scrollOwed: (el: Element) => (() => void) | undefined;
  textScrolled: (el: Element) => void;
  /** Something was typed into a field: its `input`. */
  input: (el: Element) => void;
  /** A key, a press or a release in a field, whose selection it may have
   *  changed: its `select`, where it did. */
  watchSelection: (el: Element) => void;
  /** A `<select>` was given another option: its `input` and `change`. */
  selected: (el: Element) => void;
  /** A number field's spin button was pressed. */
  step: (el: Element, up: boolean) => void;
  /** What a range was moved to is settled: its `change`. */
  settled: (el: Element) => void;
  /** Enter in a text field: its form's implicit submission. */
  submitFrom: (field: Element) => void;
}

/** How wide a number field's spin buttons are, as Chromium's. */
const SPIN_WIDTH = 15;

/**
 * A number field with its spin buttons at its line's end, which come as the
 * pointer is over it, as Chrome draws them, over the end of a value that
 * reaches so far. A press steps the field, on the press, and the field
 * takes the focus.
 */
function SpinField(props: {
  on: boolean;
  /** At the field's left: its lines run right to left. */
  start: boolean;
  ink: string | undefined;
  step: (up: boolean) => void;
  children?: ReactNode;
}): ReactElement {
  const theme = useTheme();
  const [over, setOver] = React.useState(false);
  const button = (up: boolean): ReactNode =>
    hx(
      'box',
      {
        key: up ? 'up' : 'down',
        'aria-hidden': true,
        style: {
          flexGrow: 1,
          flexBasis: 0,
          minHeight: 0,
          alignItems: 'center',
          justifyContent: 'center',
          cursor: 'default',
          ':active': { backgroundColor: theme.surfaceActive },
        },
        onMouseDown: (ev: X11MouseEvent<DrawnNode>) => {
          if (ev.button !== 1 || ev.defaultPrevented) return;
          // the press is the button's: it moves no caret, and the focus goes
          // to the field and not to the document around it
          ev.preventDefault();
          ev.stopPropagation();
          props.step(up);
        },
      },
      h(Icon, {
        name: up ? 'chevronUp' : 'chevronDown',
        size: 8,
        color: props.ink ?? theme.textMuted,
      }),
    );
  return hx(
    'box',
    {
      style: { flexGrow: 1 },
      onMouseEnter: () => setOver(true),
      onMouseLeave: () => setOver(false),
    },
    props.children,
    props.on && over
      ? hx(
          'box',
          {
            key: 'spin',
            style: {
              position: 'absolute',
              top: 0,
              bottom: 0,
              ...(props.start ? { left: 2 } : { right: 2 }),
              width: SPIN_WIDTH,
            },
          },
          button(true),
          button(false),
        )
      : null,
  );
}

/** One form control, as a real widget at the rectangle layout reserved for
 *  it. */
function renderControl(
  rect: ControlRect,
  look: RootLook,
  ctx: ControlContext,
): ReactNode {
  const { forms } = ctx;
  const el = rect.element;
  // a number's field has its spin buttons beside it, so one whose `type`
  // comes to be a number's is another widget: one box for both kept the box
  // and lost the field in it, and the focus with it, unheard (`gone`)
  const spun = tagOf(el) === 'input' && inputType(el) === 'number';
  const key = `${rect.kind}${spun ? '-spun' : ''}:${ctx.widgets.idOf(el)}`;
  const disabled = isDisabled(el);
  const readOnly = attr(el, 'readonly') !== undefined;
  // The element's, handed to each widget: core shows the deepest node's, and
  // a widget names its own, last in the style it is handed but for the
  // caller's. `<Radio>` takes no style, and a native `<Button>` or `<Select>`
  // has it on the box around the one that names `pointer`, so those three
  // show their own.
  const { cursor } = rect;
  // a field whose box the document draws takes its content box
  const at = rect.bare ?? rect;
  const left = Math.round(at.x);
  const top = Math.round(at.y);
  const width = Math.round(at.width);
  const height = Math.round(at.height);
  // What the widget shows through: its own rectangle, or where the
  // document cuts the element, what the cut leaves of it — out to where a
  // focus ring reaches, which a clip around the element cuts as it cuts
  // the element, and one that leaves the box whole does not. Where a
  // scroll moves boxes over it, the document's cut alone: the widget cuts
  // itself by those (`cutWindows`).
  const clip = rect.cuts ? rect.cuts.clip : rect.clip;
  const port = clip
    ? between(clip, {
        x: left - RING_REACH,
        y: top - RING_REACH,
        width: width + 2 * RING_REACH,
        height: height + 2 * RING_REACH,
      })
    : { x: left, y: top, width, height };
  // Whether the widget shows through all of its box, which is then laid
  // out at the size the control's box has in the document's layout, in the
  // pass that laid it out (`SIZES_CONTROL`). A cut one is the rect's size.
  const sized = !clip && (!!rect.follow || !!rect.held);
  // the windows that cut it reach past its box as far as its ring does,
  // and take a ring with them only where they cut
  const reach = rect.cuts ? RING_REACH : 0;
  const frame: Style = {
    position: 'absolute',
    ...(sized
      ? { left: reach, top: reach, right: reach, bottom: reach }
      : {
          left: left - port.x + reach,
          top: top - port.y + reach,
          width,
          height,
        }),
    // The face and the size the box was measured in, the element's: the
    // palette's from the UA sheet, or the page's where it set its own. A
    // field inherits them, and so does a `<Button>`'s or a `<Select>`'s
    // caption — named here because the text cascade takes the palette's
    // from the window, and a provider inside it that names a face or a size
    // reaches `useTheme` and not the cascade.
    fontFamily: rect.fontFamily,
    fontSize: rect.fontSize,
    // for what in the widget names no cursor of its own, which is all of a
    // disabled one: past this box is the document's root, whose I-beam says
    // its text can be taken
    cursor,
    // core's `opacity` is CSS's: the widget faded as a group, and at 0 not
    // drawn and still hit
    ...(rect.opacity !== undefined && { opacity: rect.opacity }),
  };
  // The scheme the control is drawn in, where it is not the palette's: a
  // browser's control in that scheme, as the page around it is a
  // browser's page in it (`BROWSER_CONTROLS`).
  const browser =
    rect.colorScheme && rect.colorScheme !== look.colorScheme
      ? rect.colorScheme
      : null;
  const field = rect.bare
    ? bareField(rect.bare)
    : fieldChrome(look, browser, rect);
  const order = tabOrder(el);
  // what an assistive technology is told the control is called: its
  // accessible name, a `<label>`'s or an `aria-label`'s, which core's own
  // widget would take from its caption or its hint alone
  const name = ctx.view.current?.accessibleNow(el)?.name;
  const named = name ? { 'aria-label': name } : null;
  // A button or a select whose font the page set is the drawn control: a
  // native bezel sets its title at AppKit's size, whatever it is handed,
  // in a bezel only as tall as that title, where the box was measured for
  // the page's.
  const ownFont = !paletteFont(rect, look);
  // A text edit restyles only where it moved what a rule reads: the value
  // lives in the widget and in `forms`, and neither changes any box, while
  // a restyle per keystroke would re-run the cascade and lay the document
  // out each time. Typing updates the value, not the attribute selectors
  // match against, so `:invalid`, `:placeholder-shown` and their kin are
  // told as a change of an attribute nothing has, when their answer turns.
  // The checkables do restyle, because `:checked` is a selector documents
  // really use.
  const typed = (value: string) => {
    const was = ctx.answers(el);
    forms.setTyped(el, value);
    ctx.changed(el, value, ctx.answersMoved(el, was));
    ctx.input(el);
  };
  // what may leave a field's text selected: a key, Shift+arrow or Ctrl+A;
  // a press, a double click's word; a release, a drag's end
  const watch = () => ctx.watchSelection(el);
  const selectionWatch = {
    onKeyDown: watch,
    onMouseDown: watch,
    onMouseUp: watch,
  };

  let widget: ReactNode;
  switch (rect.kind) {
    case 'checkbox':
      if (rect.switchFlow) {
        widget = h(SwitchWidget, {
          element: el,
          disabled,
          flow: rect.switchFlow,
          size: { width, height },
          ...order,
          ...(name && { 'aria-label': name }),
          cursor,
          onClick: () => ctx.setChecked(el, attr(el, 'checked') === undefined),
        });
        break;
      }
      widget = h(Checkbox, {
        checked: attr(el, 'checked') !== undefined,
        disabled,
        ...order,
        ...named,
        // the element's whole box takes the press, as it does in a browser:
        // a page that sizes one over its label, invisible, means the label
        style: { width: '100%', height: '100%', cursor },
        onChange: (ev) => ctx.setChecked(el, ev.value),
        // the page hears its focus and blur, which core's passes on after
        // its own (react-x11 3.9.0)
        onFocus: () => ctx.focused(el, true),
        onBlur: () => ctx.focused(el, false),
      });
      break;
    case 'radio': {
      const value = attr(el, 'value') ?? 'on';
      // No `tabindex` reaches a radio: core's `<Radio>` takes no props for
      // the node it draws, as the other widgets do, and the group's box is
      // not the one that takes the focus.
      widget = h(
        RadioGroup,
        {
          value: attr(el, 'checked') !== undefined ? value : undefined,
          onChange: () => ctx.checkRadio(el),
        },
        h(
          Radio,
          {
            key: 'r',
            value,
            disabled,
            onFocus: () => ctx.focused(el, true),
            onBlur: () => ctx.focused(el, false),
          },
          // The element's whole box takes the press, as it does in a
          // browser: a page lays a transparent one over its label. Core's
          // `<Radio>` takes no style, so a box as tall as the element's is
          // its label, which its row is then as tall as; the row is as wide
          // as the widget's frame already.
          height > RADIO_WELL
            ? h('box', { style: { width: 0, height } })
            : null,
        ),
      );
      break;
    }
    case 'file': {
      const several = attr(el, 'multiple') !== undefined;
      const choose = (ev: Partial<X11MouseEvent<DrawnNode>>) =>
        ctx.click(el, modifiersOf(ev), () => ctx.pickFiles(el));
      widget = hx(
        'box',
        {
          style: {
            flexDirection: 'row',
            alignItems: 'center',
            width: '100%',
            height: '100%',
          },
          // all of it is the button: a page lays a file input over what it
          // draws, transparent, and means all of it, and a native button is
          // no taller than its bezel
          onClick: disabled ? undefined : choose,
        },
        h(Button, {
          key: 'choose',
          label: several ? 'Choose Files' : 'Choose File',
          disabled,
          ...order,
          ...((ownFont || rect.buttonLook) && { native: false }),
          style: { cursor: rect.buttonCursor, ...rect.buttonLook },
          // the keyboard's, and a press on it, which goes no further
          onPress: (ev) => {
            ev.stopPropagation?.();
            choose(ev);
          },
        }),
        hx(
          'text',
          {
            key: 'chosen',
            style: {
              ...(rect.bare && { color: rect.bare.fill ?? rect.bare.color }),
              flexGrow: 1,
              flexShrink: 1,
              flexBasis: 0,
              paddingLeft: 6,
              textWrap: 'nowrap',
              textOverflow: 'ellipsis',
            },
          },
          filesLabel(el, several),
        ),
      );
      break;
    }
    case 'range': {
      const content = rect.bare!;
      widget = h(RangeWidget, {
        element: el,
        look: rect.range!,
        forms,
        disabled,
        ...order,
        cursor,
        size: { width: content.width, height: content.height },
        reach: {
          top: content.y - rect.y,
          right: rect.x + rect.width - content.x - content.width,
          bottom: rect.y + rect.height - content.y - content.height,
          left: content.x - rect.x,
        },
        moved: typed,
        settled: () => ctx.settled(el),
        focused: (on) => ctx.focused(el, on),
        redraws: ctx.ranges,
      });
      break;
    }
    // a gauge the page styled is drawn by the document (`paintGauge`)
    case 'gauge': {
      const gauge = rect.gauge!;
      if (rect.bare) return null;
      // half as thick as its box and across the middle of it, as a
      // browser's native bar is, filling from its inline start: down the
      // page in a vertical writing mode of its own (`Gauge.flow`)
      const flow = gauge.flow ?? 'row';
      const down = flow === 'column' || flow === 'column-reverse';
      const thick = down ? width : height;
      const bar = Math.max(1, Math.round(thick / 2));
      const inset = Math.floor((thick - bar) / 2);
      widget = h(ProgressBar, {
        value: gauge.share ?? 0,
        indeterminate: gauge.share === null,
        height: bar,
        ...(gauge.region &&
          gauge.region !== 'optimum' && { color: METER_INK[gauge.region] }),
        style: down
          ? {
              flexDirection: flow,
              width: bar,
              height: '100%',
              marginLeft: inset,
            }
          : { flexDirection: flow, width: '100%', marginTop: inset },
      });
      break;
    }
    case 'select': {
      const options = optionsOf(el);
      widget = h(Select, {
        // in the select's `text-transform`, as Blink shows them
        options: options.map((o) => ({
          value: o.value,
          label: rect.textTransform
            ? transformText(o.label, rect.textTransform)
            : o.label,
        })),
        value: selectedOption(el) ?? undefined,
        // a `<select>` with nothing selected has no options, and shows
        // none: core's "Select…" is an application's prompt, not a page's
        placeholder: '',
        // The platform's own menu, where the backend drops one (macOS), for
        // every select, styled or not: a page restyles a select's box, and
        // its list is still the menu Safari and Chrome drop there. Core's
        // default would keep a drawn menu under the drawn trigger a styled
        // select gets.
        nativeMenu: true,
        // Whether the menu is down is the document's, so `showPicker()`
        // drops it and `:open` follows it: what the user does asks, and is
        // told back (`pickerChanged`). A core whose select takes neither
        // hands both to its trigger's box, where `holdsOpen` sees them —
        // and declares neither, so they are spread past its types.
        ...({
          open: ctx.picker === el,
          onOpenChange: (open: boolean) => ctx.pickerChanged(el, open),
        } as object),
        disabled,
        ...order,
        // not named: core's combo box has no value but its name, which is
        // the option chosen, and a label in its place would hide the choice
        style: rect.bare
          ? [BARE_TRIGGER, { width: '100%', height: '100%', cursor }]
          : { width: '100%', height: '100%', cursor },
        // the slots choose the drawn trigger on every backend, and put the
        // caption and the arrow in the page's ink
        ...(rect.bare && {
          labelStyle: {
            color: rect.bare.fill ?? rect.bare.color,
            fontFamily: rect.fontFamily,
            fontSize: rect.fontSize,
          },
          chevronStyle: rect.bare.chevron
            ? { color: rect.bare.color }
            : { display: 'none' },
        }),
        // and so does a caption in the page's font, whose size the chevron
        // is read back from: it is as tall as the capitals beside it, or in
        // its colour, where it set one other than its field's text (WPT's
        // select-sizing-001 hides a select's text with `transparent`)
        ...(!rect.bare &&
          (ownFont || ownInk(rect, look, browser)) && {
            labelStyle: {
              fontFamily: rect.fontFamily,
              fontSize: rect.fontSize,
              ...(ownInk(rect, look, browser) && { color: rect.ink }),
            },
          }),
        onChange: (ev) => {
          const next = String(ev.value ?? '');
          forms.remember(el);
          ctx.changed(el, next, setSelectedOption(el, next));
          ctx.selected(el);
        },
      });
      break;
    }
    case 'textarea':
      // Uncontrolled on purpose: the widget owns the live text the way a
      // browser's does, and one mounted again — its element hidden and
      // shown — starts from what `forms` kept of it. A reset sets the text
      // of the one mounted (`press`).
      widget = hx('textarea', {
        defaultValue: forms.value(el),
        // a text area's hint keeps its line breaks (HTML 4.10.11)
        placeholder: attr(el, 'placeholder')?.replace(/\r\n?/g, '\n'),
        placeholderColor: rect.placeholderColor,
        maxLength: maxLength(el),
        ...order,
        ...named,
        // the page's custom highlights over its value, its `OpaqueRange`s
        // (`HtmlViewNode._fieldHighlights`), drawn by core under its
        // selection
        ...(rect.highlights && { highlights: rect.highlights }),
        // its caret is the field's text colour, as a text input's is, but
        // where its `caret-color` says another
        ...(rect.bare && { caretColor: rect.bare.color }),
        ...(rect.caret && { caretColor: rect.caret }),
        // no thumb where the page hides a bar
        ...(rect.scrollbar !== undefined && { scrollbar: rect.scrollbar }),
        style: [
          field,
          // a line of one that does not wrap is set flush by core
          rect.bare && rect.direction === 'rtl' && !rect.noWrap
            ? RTL_FIELD_BOX
            : FIELD_BOX,
          {
            cursor,
            ...(rect.textAlign && { textAlign: rect.textAlign }),
            ...(rect.direction && { direction: rect.direction }),
            ...(rect.noWrap && { textWrap: 'nowrap' as const }),
            ...(rect.keepsWords && { overflowWrap: 'normal' as const }),
            ...(rect.breakSpaces && {
              whiteSpaceCollapse: 'break-spaces' as const,
            }),
            // each line wider than what shows of it cut in a mark while
            // nobody is editing it, as an input's is
            ...(rect.textOverflow && { textOverflow: rect.textOverflow }),
          },
        ],
        onChange: readOnly ? undefined : (ev) => typed(ev.value),
        ...selectionWatch,
        onFocus: () => ctx.focused(el, true),
        onBlur: () => ctx.focused(el, false),
        onLayout: ctx.scrollOwed(el),
        onScroll: () => ctx.textScrolled(el),
      });
      break;
    case 'input': {
      const type = inputType(el);
      if (isDateFieldType(type)) {
        widget = h(DateField, {
          element: el,
          type,
          forms,
          disabled,
          readOnly,
          order,
          style: [field, FIELD_BOX, { cursor }],
          ink: rect.bare?.color,
          bare: !!rect.bare,
          fontSize: rect.fontSize,
          open: ctx.picker === el,
          onOpenChange: (open) => ctx.pickerChanged(el, open),
          // the form holds it from here, and the page hears an `input` and
          // a `change` at once, as Chrome tells a date field's
          picked: (value) => {
            const was = ctx.answers(el);
            forms.setTyped(el, value);
            ctx.changed(el, value, ctx.answersMoved(el, was));
            ctx.selected(el);
          },
          focused: (on) => ctx.focused(el, on),
          submit: () => ctx.submitFrom(el),
          redraws: ctx.ranges,
        });
        break;
      }
      widget = hx('textinput', {
        defaultValue: forms.value(el),
        // a field's hint is one line, its breaks taken out (HTML
        // 4.10.5.3.10)
        placeholder: attr(el, 'placeholder')?.replace(/[\r\n]/g, ''),
        placeholderColor: rect.placeholderColor,
        maxLength: maxLength(el),
        ...order,
        ...named,
        ...(rect.highlights && { highlights: rect.highlights }),
        // Core's word for a password field: nothing in it reaches a
        // selection, PRIMARY included.
        sensitive: type === 'password',
        // …and what it shows is a bullet a character, as Chrome draws its
        // `-webkit-text-security: disc` (HTML 4.10.5.1.3: obscured so
        // nobody else can see it)
        mask: type === 'password' ? '•' : undefined,
        // a browser's caret is the field's text colour (`caret-color:
        // auto`), which is the page's where the page drew the field — the
        // palette's own field keeps the palette's caret — and not what its
        // glyphs are filled with, which `-webkit-text-fill-color` may hide.
        // One it names is its caret's either way, `transparent` for none
        ...(rect.bare && { caretColor: rect.bare.color }),
        ...(rect.caret && { caretColor: rect.caret }),
        style: [
          field,
          rect.bare && rect.direction === 'rtl' ? RTL_FIELD_BOX : FIELD_BOX,
          {
            cursor,
            ...(rect.textAlign && { textAlign: rect.textAlign }),
            ...(rect.direction && { direction: rect.direction }),
            // its line cut in a mark while nobody is editing it
            ...(rect.textOverflow && { textOverflow: rect.textOverflow }),
          },
        ],
        // What is typed is the field's value and not its `value`
        // attribute, which is its default (HTML 4.10.5.4): a script tells
        // `value` from `defaultValue`, and `[value=…]` matches the markup.
        // An application reads it with the handle's `controlValue`.
        onChange: readOnly ? undefined : (ev) => typed(ev.value),
        // Enter submits the field's form, as it does in a browser
        onSubmit: () => ctx.submitFrom(el),
        ...selectionWatch,
        onFocus: () => ctx.focused(el, true),
        onBlur: () => ctx.focused(el, false),
      });
      if (type === 'number') {
        widget = h(
          SpinField,
          {
            on: !!rect.spins,
            start: rect.direction === 'rtl',
            ink: rect.bare?.color,
            step: (up: boolean) => {
              ctx.step(el, up);
              ctx.widgets.focus(el);
            },
          },
          widget,
        );
      }
      break;
    }
    default:
      return null;
  }
  // Two boxes, always: the one the widget shows through, and in it the
  // element's. A widget the document comes to cut, or stops cutting, is
  // the same widget in the same place in the tree, and keeps its focus
  // and its caret.
  //
  // Three, laid out by core as the document is: a box the element's width
  // and of no height, which lays the next out at the rect's place and its
  // control's size; that one, which core moves after the pass with the box
  // it follows, to the viewport or with a sticky box (`controlPosition`);
  // and the widget's own. Reported, the rect is a render behind the layout
  // that moved the control, and a centred dialog's fields were drawn where
  // the last step of a window's edge had them, and as wide.
  const mounted = hx(
    'box',
    {
      key,
      selectable: false,
      style: {
        position: 'absolute',
        left: 0,
        right: 0,
        top: 0,
        pointerEvents: 'box-none',
        layout: {
          name: SIZES_CONTROL,
          view: ctx.view,
          element: el,
          bare: !!rect.bare,
          sized,
          x: port.x,
          y: port.y,
          width: port.width,
          height: port.height,
          // a name core's declarations do not list, registered by
          // `registerHtmlView`
        } as unknown as Style['layout'],
      },
    },
    hx(
      'box',
      {
        selectable: false,
        style: {
          position: controlPosition(rect),
          // cut to it, and nothing itself: a press beside the widget is the
          // document's
          ...(clip && { overflow: 'hidden', pointerEvents: 'box-none' }),
          ...(rect.passedOver && { pointerEvents: 'none' }),
        },
      },
      cutWindows(
        el,
        !!rect.cuts,
        reach,
        { flexGrow: 1 },
        hx(
          'box',
          {
            ref: ctx.widgets.refOf(el),
            style: frame,
            selectable: false,
            // a control the page keeps from assistive technology is kept from
            // it here: core leaves the node, and the widget in it, out of the
            // accessibility tree
            ...(ariaHidden(el) && { 'aria-hidden': true }),
          },
          browser || rect.accent
            ? h(
                ThemeProvider,
                {
                  value: accented(browser && BROWSER_CONTROLS[browser], rect),
                  ...(browser && { colorScheme: browser }),
                  style: FILL,
                },
                widget,
              )
            : widget,
          rect.corner && cornerMark(rect.corner),
        ),
      ),
    ),
  );
  return mounted;
}

/** The corner a text area is resized by, over its widget: the mark, and the
 *  cursor there. Its press is `<Html>`'s (`HtmlViewNode.resizeAt`). */
function cornerMark(corner: NonNullable<ControlRect['corner']>): ReactNode {
  return hx('canvas', {
    key: 'corner',
    style: {
      position: 'absolute',
      width: corner.width,
      height: corner.height,
      bottom: corner.bottom,
      ...(corner.left ? { left: corner.side } : { right: corner.side }),
      cursor: corner.cursor as Style['cursor'],
    },
    onDraw: (ctx, box) =>
      drawCorner(
        ctx as unknown as MarkContext,
        { x: 0, y: 0, width: box.width, height: box.height },
        corner.left,
        box.width / corner.width,
        corner.dark,
      ),
  });
}

/**
 * The palette a control's widget is drawn in where it is not the palette in
 * force: a browser's for the other colour scheme, and the element's
 * `accent-color` as its accent (CSS UI 4, 6.1), which a checkbox, a radio
 * button and a range draw what is checked or filled in. Ignored, every
 * checkbox was the palette's blue (WPT's css-ui/accent-color-checkbox-
 * checked-001).
 */
function accented(
  palette: BrowserPalette | false | null,
  rect: ControlRect,
): Partial<Theme> {
  if (!rect.accent) return palette || {};
  return {
    ...(palette || {}),
    accent: rect.accent,
    accentHover: rect.accent,
    accentActive: rect.accent,
  };
}

/**
 * Where core moves the box a control's widget shows through
 * (`FOLLOWS_CONTROL`): with the box it follows (`ControlRect.follow`), to
 * where the viewport is for one fixed to it, by a sticky box's hold for one
 * held — or nowhere. One object for an element and what it says, as
 * `heldPosition` keeps one, since a new one at each render would be a new
 * style for the box. Always the same three boxes, with only this changing:
 * a field a page makes fixed or sticky is the same widget, and keeps its
 * focus and its caret.
 */
function controlPosition(rect: ControlRect): Style['position'] {
  const follow = rect.follow;
  if (!follow && !rect.atViewport && !rect.held) return 'relative';
  const key = `${follow ? `${follow.x},${follow.y}` : '-'}|${
    rect.atViewport ? 1 : 0
  }${rect.held ? 1 : 0}`;
  const kept = CONTROL_POSITIONS.get(rect.element);
  if (kept && kept.key === key && kept.anchor === follow?.element) {
    return kept.position;
  }
  const position = {
    name: FOLLOWS_CONTROL,
    element: heldWeakly(
      rect.held ? rect.element : (follow?.element ?? rect.element),
    ),
    follows: !!follow && !rect.held,
    x: follow?.x ?? 0,
    y: follow?.y ?? 0,
    atViewport: rect.atViewport === true,
    held: rect.held === true,
  } as unknown as Style['position'];
  CONTROL_POSITIONS.set(rect.element, {
    key,
    anchor: follow?.element,
    position,
  });
  return position;
}

/**
 * An element as a position core is handed holds it: weakly. In development
 * core keeps each `position` value its layout took, up to 256 of them for as
 * long as the process runs, so one that held its element held the element's
 * document, and the realm of a frame it was in: a page that went through
 * frames with form controls in them ran its tab out of memory. One to an
 * element, so that two positions of the same values are the same to core.
 * react-x11#1153 has core keep no object, and this holds it off for the
 * cores before that one.
 */
function heldWeakly(element: Element): WeakRef<Element> {
  let ref = WEAK_ELEMENTS.get(element);
  if (!ref) WEAK_ELEMENTS.set(element, (ref = new WeakRef(element)));
  return ref;
}

const WEAK_ELEMENTS = new WeakMap<Element, WeakRef<Element>>();

const CONTROL_POSITIONS = new WeakMap<
  Element,
  { key: string; anchor: Element | undefined; position: Style['position'] }
>();

/**
 * What is mounted for a control, kept where the document draws it: a
 * control in a box fixed to the viewport (`ControlRect.atViewport`) has its
 * rect where layout put it, at the document's top, and the document draws
 * the box where the viewport is. So its widget goes in a box of no size
 * that core keeps there (`AT_VIEWPORT`), as it keeps a sticky header, and
 * lands with the box in the frame the pane scrolls. Mounted at its rect
 * beside the element, a fixed header's search field scrolled away with the
 * text and left the header behind.
 *
 * A position moves a box laid out in the flow, and a pane reaches as far
 * as its content is laid out, not as far as it was moved: after the
 * element in the flow, the box is at the document's foot, and the pane
 * scrolled that much past it to the widget. In a box at the element's
 * corner, the widget is laid out where it was.
 */
function atViewport(
  fixed: boolean,
  key: string,
  node: ReactElement,
): ReactElement {
  if (!fixed) return node;
  return placed(AT_VIEWPORT as Style['position'], key, node);
}

/**
 * What is mounted for a control, kept with the box it is drawn in: at the
 * viewport (`atViewport`), or, in a sticky box the viewport keeps
 * (`ControlRect.held`), as far from where the flow has it as the box is
 * held. Mounted at its rect beside the element and told again as it was
 * painted, MDN's filter over its sticky sidebar was drawn a step of the
 * scroll up from the box around it at every frame of one, and put back at
 * the next.
 */
function keptWithBox(
  rect: ControlRect | undefined,
  key: string,
  node: ReactElement,
): ReactElement {
  if (!rect?.held) {
    const followed = rect?.follow
      ? placed(followPosition(rect.follow), key, node)
      : node;
    return atViewport(rect?.atViewport === true, key, followed);
  }
  return placed(heldPosition(rect.element, false), key, node);
}

/** The position that moves a widget with the box it follows
 *  (`ControlRect.follow`): one object for an element and a place, as
 *  `heldPosition` keeps one, since a new one at each render would be a new
 *  style for the box it is in. */
function followPosition(
  follow: NonNullable<ControlRect['follow']>,
): Style['position'] {
  const kept = FOLLOW_POSITIONS.get(follow.element);
  if (kept && kept.x === follow.x && kept.y === follow.y) return kept.position;
  const position = {
    name: FOLLOWS_CONTROL,
    element: heldWeakly(follow.element),
    follows: true,
    x: follow.x,
    y: follow.y,
  } as unknown as Style['position'];
  FOLLOW_POSITIONS.set(follow.element, { x: follow.x, y: follow.y, position });
  return position;
}

const FOLLOW_POSITIONS = new WeakMap<
  Element,
  { x: number; y: number; position: Style['position'] }
>();

/**
 * What is mounted for an embedded element or a video, kept with the box it
 * is drawn in, as a control's widget is. Always in these two boxes, with
 * only the position changing: a page that stops a box being sticky at a
 * breakpoint, or makes it fixed, does not make this another node, which
 * would be a new document in an `<iframe>`, its scripts started again, and
 * a video playing from its start. Where nothing moves it, the box is
 * where the mount is, and nothing is placed.
 */
export function keptMount(
  rect: { element: Element; atViewport?: true; held?: true },
  key: string,
  ...nodes: ReactNode[]
): ReactElement {
  const position = rect.held
    ? heldPosition(rect.element, true)
    : rect.atViewport
      ? (AT_VIEWPORT as Style['position'])
      : 'relative';
  return placed(position, key, ...nodes);
}

/**
 * What is mounted for an element — a frame, a player, a control's widget —
 * cut in the pass a scroll runs by the boxes fixed to the viewport and the
 * sticky ones it holds (`CUT_AT_VIEWPORT`): a window whose top left moves
 * to what they leave showing, and one whose bottom right does, each with a
 * box inside moving what it holds back. The boxes are always there, as
 * `keptMount`'s are, so a mount that comes to be cut is no new node; where
 * nothing can cut it they are in the flow and clip nothing. `reach` is how
 * far past `size` the windows stand, for a focus ring.
 */
export function cutWindows(
  element: Element,
  cuts: boolean,
  reach: number,
  size: Style,
  node: ReactNode,
): ReactElement {
  let out = node;
  // from the inside: the far window's box back, the window, the near one's
  for (const [far, back] of CUT_LAYERS) {
    out = hx(
      'box',
      {
        selectable: false,
        style: {
          position: cuts ? cutPosition(element, far, back) : 'relative',
          ...size,
          ...(!far && !back && reach && { margin: -reach }),
          ...(cuts && !back && { overflow: 'hidden' as const }),
          pointerEvents: 'box-none',
        },
      },
      out,
    );
  }
  return out as ReactElement;
}

const CUT_LAYERS = [
  [true, true],
  [true, false],
  [false, true],
  [false, false],
] as const;

/** The position of the canvas a box is painted on over an element's player
 *  (`MOVES_COVER`): one object for the two, as `heldPosition`'s is for an
 *  element. */
export function coverPosition(
  element: Element,
  box: object,
): Style['position'] {
  let of = COVER_POSITIONS.get(box);
  if (!of) COVER_POSITIONS.set(box, (of = new WeakMap()));
  let position = of.get(element);
  if (!position) {
    position = {
      name: MOVES_COVER,
      element: heldWeakly(element),
      box: new WeakRef(box),
    } as unknown as Style['position'];
    of.set(element, position);
  }
  return position;
}

const COVER_POSITIONS = new WeakMap<
  object,
  WeakMap<Element, Style['position']>
>();

/** One object for an element's window, as `heldPosition`'s is. */
function cutPosition(
  element: Element,
  far: boolean,
  back: boolean,
): Style['position'] {
  let positions = CUT_POSITIONS.get(element);
  if (!positions) CUT_POSITIONS.set(element, (positions = new Map()));
  const key = (far ? 2 : 0) + (back ? 1 : 0);
  let position = positions.get(key);
  if (!position) {
    position = {
      name: CUT_AT_VIEWPORT,
      element: heldWeakly(element),
      far,
      back,
    } as unknown as Style['position'];
    positions.set(key, position);
  }
  return position;
}

const CUT_POSITIONS = new WeakMap<Element, Map<number, Style['position']>>();

/** The position that keeps a mount with its sticky box. `drawn` says it is
 *  placed where the document draws its element, which a scale around the
 *  box moves, as a frame or a player is, where a widget goes where its box
 *  was laid out. One object for an element, since a new one at each render
 *  of the document would be a new style for the box it is in. */
function heldPosition(element: Element, drawn: boolean): Style['position'] {
  let position = HELD_POSITIONS.get(element);
  if (!position) {
    position = {
      name: HELD_AT_VIEWPORT,
      element: heldWeakly(element),
      drawn,
    } as unknown as Style['position'];
    HELD_POSITIONS.set(element, position);
  }
  return position;
}

const HELD_POSITIONS = new WeakMap<Element, Style['position']>();

/** A box of no size at the element's corner, in a position core does not
 *  name, registered by `registerHtmlView`; `Style` takes one only where an
 *  app's declarations add it. */
function placed(
  position: Style['position'],
  key: string,
  ...nodes: ReactNode[]
): ReactElement {
  return hx(
    'box',
    { key, selectable: false, style: CORNER },
    hx(
      'box',
      {
        selectable: false,
        style: { position, width: 0, height: 0 },
      },
      ...nodes,
    ),
  );
}

const CORNER: Style = {
  position: 'absolute',
  left: 0,
  top: 0,
  width: 0,
  height: 0,
};

const FILL: Style = { width: '100%', height: '100%' };

/**
 * Chrome's own controls in each scheme, for a control whose scheme is not
 * the palette's: the system colours the document's are in that scheme
 * (`browserSystemColor`), and the hover and pressed fills and the accent
 * of Blink's native theme (`NativeThemeBase`'s control colours, light and
 * dark). A control that says nothing of its scheme in a dark application
 * is drawn as Chrome draws it on a dark desktop — light — on the page that
 * is light for the same reason, where the palette's would be a dark well
 * in it.
 *
 * Every colour a core widget reads is named, since what is left out is
 * the palette's, in the other scheme: a light button's hover would be the
 * dark palette's. The shape — radius, padding, the size of the text, the
 * focus ring — stays the palette's, as it does for every control here.
 * A `<Button>` with a native bezel takes its appearance from `scheme`.
 */
const BROWSER_CONTROLS: Record<'light' | 'dark', BrowserPalette> = {
  light: browserControls('light', {
    surfaceHover: '#e5e5e5',
    surfaceActive: '#f5f5f5',
    border: '#767676',
    accent: '#0075ff',
    accentHover: '#005cc8',
    accentActive: '#3793ff',
    accentText: '#ffffff',
  }),
  dark: browserControls('dark', {
    surfaceHover: '#7b7b7b',
    surfaceActive: '#616161',
    border: '#858585',
    accent: '#99c8ff',
    accentHover: '#d1e6ff',
    accentActive: '#61a9ff',
    accentText: '#3b3b3b',
  }),
};

/**
 * A palette with the scheme it is in. Every palette core builds has
 * `scheme`, and a native bezel reads its appearance from it, but core's
 * `Theme` declaration leaves it out — narrower than its runtime, so it is
 * written here rather than patched there.
 */
type BrowserPalette = Partial<Theme> & { scheme: 'light' | 'dark' };

function browserControls(
  scheme: 'light' | 'dark',
  native: Partial<Theme>,
): BrowserPalette {
  const text = browserSystemColor('buttontext', scheme);
  return {
    scheme,
    background: browserSystemColor('field', scheme),
    surface: browserSystemColor('buttonface', scheme),
    text,
    textMuted: browserSystemColor('graytext', scheme),
    textMutedActive: text,
    track: browserSystemColor('buttonface', scheme),
    hoverBackground: native.accent,
    hoverText: native.accentText,
    borderFocus: native.accent,
    selection: browserSystemColor('highlight', scheme),
    // `caret-color: auto`, the text's own
    caret: null,
    ...native,
  };
}

/**
 * What an element's `tabindex` says of its widget's place in the Tab order
 * (HTML 6.6.3): a negative one is focusable — by a press, by its label, by
 * `autofocus` — and not reached by Tab, which is core's `tabIndex={-1}`
 * too. Radix lays a native `<select tabindex="-1" aria-hidden="true">`
 * beside the picker it draws, cut to nothing: it was a stop the eye could
 * not find, and Space on it opened an empty menu.
 *
 * Nothing else is handed over. Zero is where a control already is, and a
 * positive one would put a page's control ahead of the application's own,
 * whose window it is: the order between a document and what is around it
 * is not the document's to set.
 */
function tabOrder(el: Element): { tabIndex: -1 } | undefined {
  const index = tabIndexOf(el);
  return index !== null && index < 0 ? { tabIndex: -1 } : undefined;
}

/** Whether an element is hidden from assistive technology: `aria-hidden`
 *  is true on it or on an element around it (WAI-ARIA 1.2, 6.6). */
function ariaHidden(el: Element): boolean {
  for (let at: Element | null = el; at;) {
    if (attr(at, 'aria-hidden')?.trim().toLowerCase() === 'true') return true;
    const parent: Element['parent'] = at.parent;
    at = isElement(parent) ? parent : null;
  }
  return false;
}

/** The height of the circle core's `<Radio>` draws, which its row is where
 *  it has no label. */
const RADIO_WELL = 16;

/** How far past its box a widget's focus ring is drawn, and then some. */
/** Where a text field nothing has selected in has its caret. */
const AT_START: FieldSelection = { start: 0, end: 0, direction: 'none' };
/** The text fields something selected in, focused, or gave a new value:
 *  by element, as a field's typed text is. */
const SELECTED_IN = new WeakSet<Element>();

/**
 * A text field's box: all of its frame, and no focus ring of its own. Its
 * ring is its element's `outline`, which the document draws round the
 * border box (the UA sheet's `:focus-visible`), so a page's
 * `outline: none` takes it away and a ring of the page's own replaces it,
 * as they do in a browser. Core's, drawn round the widget, stood inside the
 * border of a field the page drew, where the widget is only the content box.
 */
const FIELD_BOX: Style = { width: '100%', height: '100%', outlineWidth: 0 };

/**
 * A right-to-left field the page drew is its widget and the caret's room.
 * Core keeps two pixels at the right of such a field (`CARET_RESERVE`), where
 * its lines start and its caret is drawn, and wrapped and set them in the
 * rest: a text area `width: 3ch` held two letters a line. A browser draws the
 * caret over the padding, and so does this.
 */
const RTL_FIELD_BOX: Style = {
  position: 'absolute',
  left: 0,
  right: -2,
  top: 0,
  bottom: 0,
  width: 'auto',
  height: 'auto',
  outlineWidth: 0,
};

/** A field's `maxlength`, which the widget enforces as it is typed into:
 *  none where it does not apply, as to a number's (HTML 4.10.5). */
function maxLength(el: Element): number | undefined {
  if (!lengthLimited(el)) return undefined;
  const raw = attr(el, 'maxlength')?.trim();
  return raw && /^\d+$/.test(raw) ? Number(raw) : undefined;
}

/**
 * Why a form did not submit, under the control that stopped it — a
 * browser's validation bubble, in the palette's surface and border. Where
 * the control has no widget (a checkbox the page hid and drew its own), it
 * goes under the element's box; where it has neither, it is not shown, and
 * the form still does not submit, as in a browser.
 */
function renderMessage(
  invalid: { element: Element; message: string },
  rects: readonly ControlRect[],
  view: HtmlViewNode | null,
  look: RootLook,
): ReactNode {
  const control = rects.find((r) => r.element === invalid.element);
  const rect = control ?? view?.elementRect(invalid.element) ?? null;
  if (!rect) return null;
  const message = hx(
    'box',
    {
      key: 'form-message',
      selectable: false,
      style: {
        position: 'absolute',
        left: Math.round(rect.x),
        top: Math.round(rect.y + rect.height + 4),
        maxWidth: 320,
        paddingLeft: 10,
        paddingRight: 10,
        paddingTop: 6,
        paddingBottom: 6,
        backgroundColor: look.surface,
        borderWidth: look.controlBorder,
        borderColor: look.borderColor,
        borderRadius: look.controlRadius,
        zIndex: 1,
      },
    },
    hx(
      'text',
      {
        style: {
          color: look.color,
          fontFamily: look.fontFamily,
          fontSize: Math.round(look.fontSize * 0.9),
        },
      },
      invalid.message,
    ),
  );
  // under a field in a fixed or a sticky header, where the header is drawn
  return keptWithBox(control, 'form-message', message);
}

/**
 * The chrome a text field needs.
 *
 * `<textinput>` and `<textarea>` are core *elements* rather than components,
 * so they draw no frame of their own — an application supplies one, which is
 * why core's own `<Button>` and `<Select>` are components and these are not.
 * The values are the palette's, so a field in a document and a `<Select>`
 * beside it are the same height with the same corner and the same edge.
 * Its text is in the face and at the size of the frame around it, which
 * are the element's (`renderControl`). A field in the scheme that is not
 * the palette's keeps the palette's shape in Blink's colours for that
 * scheme: a `Field` ground, `FieldText` ink, and the grey edge Blink's
 * UA sheet gives a text area.
 */
function fieldChrome(
  look: RootLook,
  browser: 'light' | 'dark' | null,
  /** The box it fills, and what the page's own padding keeps clear in it. */
  { inset, width, height }: Pick<ControlRect, 'inset' | 'width' | 'height'>,
): Style {
  const palette = browser && BROWSER_CONTROLS[browser];
  const edges = look.controlBorder * 2;
  const [paddingLeft, paddingRight] = fitted(
    6 + (inset?.left ?? 0),
    6 + (inset?.right ?? 0),
    width - edges,
  );
  const [paddingTop, paddingBottom] = fitted(
    inset?.top ?? 0,
    inset?.bottom ?? 0,
    height - edges,
  );
  return {
    backgroundColor: palette ? palette.background : look.surface,
    borderWidth: look.controlBorder,
    borderColor: palette ? palette.border : look.borderColor,
    borderRadius: look.controlRadius,
    paddingLeft,
    paddingRight,
    ...(inset && { paddingTop, paddingBottom }),
    color: browser ? browserSystemColor('fieldtext', browser) : look.color,
  };
}

/** Two paddings on one axis, no more than there is room for: a box is as
 *  large as its paddings at least, and a frame would be larger than the
 *  element's. */
function fitted(a: number, b: number, room: number): [number, number] {
  const over = Math.max(1, (a + b) / Math.max(1, room));
  return [a / over, b / over];
}

/**
 * A text field whose box the author styled: the document draws the border
 * and the background, so the widget draws neither, and its text is the
 * element's colour, which the author chose to go on that background, rather
 * than the theme's — its glyphs' fill, where `-webkit-text-fill-color` sets
 * one. Its face and size are the frame's, as every field's are.
 */
function bareField(bare: BareField): Style {
  return {
    backgroundColor: 'transparent',
    borderWidth: 0,
    borderRadius: 0,
    paddingLeft: 0,
    paddingRight: 0,
    color: bare.fill ?? bare.color,
    // a text area's lines as far apart as the page's (react-x11 2.56.1)
    ...(bare.lineHeight !== undefined && { lineHeight: bare.lineHeight }),
  };
}

/**
 * Whether a control is set in the face and at the size the UA sheet gives
 * a button or a select, the palette's: the page left its font alone. The
 * size is compared loosely, since the rect's is a device size divided back
 * by the scale.
 */
/** Whether a select's colour is the page's own (`ControlRect.ink`): not
 *  the field text of the scheme its widget is drawn in, the palette's or a
 *  browser's, which the UA sheet gives it. */
function ownInk(
  rect: ControlRect,
  look: RootLook,
  browser: 'light' | 'dark' | null,
): boolean {
  if (rect.ink === undefined) return false;
  const field = browser ? browserSystemColor('fieldtext', browser) : look.color;
  const a = rgbaOf(rect.ink);
  const b = rgbaOf(field);
  if (!a || !b) return rect.ink !== field;
  return a.some((v, i) => Math.abs(v - b[i]) > 1 / 512);
}

function paletteFont(rect: ControlRect, look: RootLook): boolean {
  return (
    rect.fontFamily === (look.controlFontFamily ?? look.fontFamily) &&
    Math.abs(rect.fontSize - (look.controlFontSize ?? look.fontSize)) < 0.01
  );
}

/**
 * The trigger of a `<select>` whose box the page styled: no frame, no fill
 * and none of its own insets, and no wash under the pointer, since the box
 * it would tint is the document's. Core's focus ring still marks it for the
 * keyboard.
 */
const BARE_TRIGGER: Style = {
  paddingTop: 0,
  paddingBottom: 0,
  paddingLeft: 0,
  paddingRight: 0,
  borderWidth: 0,
  borderRadius: 0,
  backgroundColor: 'transparent',
  ':hover': { backgroundColor: 'transparent' },
  ':active': { backgroundColor: 'transparent' },
};

/** A meter's bar outside its optimum: Chrome's amber and red. */
const METER_INK = { suboptimum: '#e3a21a', 'even-less-good': '#d93025' };

/** Select the option of a `<select>` whose value is `value`, and no other
 *  (HTML 4.10.7, the `value` setter, and what the user picks): what that
 *  did to them. The one chosen is dirty from then on, and each option's
 *  content attribute is kept apart from its selectedness
 *  (`setSelectedness`). */
function setSelectedOption(el: Element, value: string): HtmlChange[] {
  const options = optionElements(el);
  const found = options.find((option) => optionValue(option) === value);
  const changes: HtmlChange[] = [];
  for (const option of options) {
    if (option !== found)
      changes.push(...setSelectedness(option, false, false));
  }
  if (found) changes.push(...setSelectedness(found, true, true));
  // and with none of the value, none is selected, which a drop-down box
  // shows as nothing (HTML 4.10.7, `value`'s setter)
  else selectNone(el);
  return changes;
}

/** Whether a control is a text field: one whose value is what is typed,
 *  and whose `change` is when it is left (HTML 4.10.5.5). */
function isTextField(el: Element): boolean {
  const tag = tagOf(el);
  if (tag === 'textarea') return true;
  if (tag !== 'input' || buttonType(el) !== null) return false;
  const type = inputType(el);
  return !CHECKABLE.has(type) && !isDateFieldType(type);
}

/** Whether a control is a date, a time, a month, a week or a
 *  `datetime-local`: a row of segments and a picker (`date-picker.ts`),
 *  not a text field. It has no selection a script reads (HTML 4.10.5.2.10
 *  applies to none of them), and its `change` comes as its value does,
 *  not as it is left. */
function isDateField(el: Element): boolean {
  return tagOf(el) === 'input' && isDateFieldType(inputType(el));
}

const CHECKABLE = new Set([
  'checkbox',
  'radio',
  'hidden',
  'file',
  'image',
  'range',
]);

/** Whether a control is a range, which holds what a field does and has a
 *  `change` of its own, as it is let go of (`range.ts`). */
function isRange(el: Element): boolean {
  return tagOf(el) === 'input' && inputType(el) === 'range';
}

/** What a file input says beside its button. */
function filesLabel(el: Element, several: boolean): string {
  const files = chosenFiles(el);
  if (!files.length) return several ? 'No files chosen' : 'No file chosen';
  return files.length === 1 ? files[0].name : `${files.length} files`;
}

/** Whether a dialog came back with what the input held already: no change,
 *  which a browser tells as a `cancel`. */
function sameFiles(a: readonly HtmlFile[], b: readonly HtmlFile[]): boolean {
  return (
    a.length === b.length &&
    a.every(
      (file, i) =>
        file.name === b[i].name &&
        file.lastModified === b[i].lastModified &&
        file.bytes.length === b[i].bytes.length,
    )
  );
}

/** A control's value as a script reads it (`Forms.value`). */
function controlState(el: Element, forms: FormState): string | boolean | null {
  const tag = tagOf(el);
  if (tag === 'select') return selectedOption(el) ?? '';
  if (tag === 'textarea') return forms.value(el);
  if (tag !== 'input') return null;
  const type = inputType(el);
  if (type === 'checkbox' || type === 'radio') {
    return attr(el, 'checked') !== undefined;
  }
  return forms.value(el);
}

/**
 * A field's selection API: core's `selectionStart`, `selectionEnd`,
 * `selectionDirection` and `setSelectionRange()` on `<textinput>` and
 * `<textarea>` (react-x11#1006), in UTF-16 code units as HTML's are. Asked
 * at run time, so a core without it still mounts a field: one that shows
 * nothing a script selects, whose selection is what `FormState` kept.
 */
interface SelectingField {
  readonly selectionStart: number;
  readonly selectionEnd: number;
  readonly selectionDirection: string;
  setSelectionRange(
    start: number,
    end: number,
    direction?: FieldSelection['direction'],
  ): void;
}

/** Whether core's `<Select>` takes `open` and tells `onOpenChange`, as
 *  learnt from the first trigger seen; null before one is. */
let selectsHoldOpen: boolean | null = null;

/**
 * Whether core's `<Select>` holds its menu as its owner says (react-x11
 * with `open` and `onOpenChange` on the select): one that does not passes
 * both on to its trigger's box with the rest of its props, so a trigger
 * that has an `onOpenChange` of its own is a select's that took none.
 * Every select is the same core's, so what one trigger says is kept for
 * the next asked before its widget is mounted.
 */
function holdsOpen(trigger: DrawnNode | null): boolean | null {
  if (trigger) {
    const props = (trigger as unknown as { props: Record<string, unknown> })
      .props;
    selectsHoldOpen = !('onOpenChange' in props);
  }
  return selectsHoldOpen;
}

function selectingField(node: TextInputNode | null): SelectingField | null {
  const field = node as (TextInputNode & Partial<SelectingField>) | null;
  return typeof field?.setSelectionRange === 'function'
    ? (field as SelectingField)
    : null;
}

function selectionOf(field: SelectingField): FieldSelection {
  const direction = field.selectionDirection;
  return {
    start: field.selectionStart,
    end: field.selectionEnd,
    direction:
      direction === 'forward' || direction === 'backward' ? direction : 'none',
  };
}

/** An offset a host hands in, as a whole number from 0 to `limit`. */
function clampOffset(offset: number, limit: number): number {
  const n = Math.trunc(offset);
  return Number.isNaN(n) ? 0 : Math.min(Math.max(0, n), limit);
}
