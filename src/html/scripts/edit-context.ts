// The EditContext API (W3C Editing): an element whose text is the page's own,
// drawn by the page on a canvas or out of elements it makes, which takes the
// user's typing as an editing host does and has none of it put in its DOM.
//
// **This function is source text**, as `installDom` is (`dom.ts`), and runs
// only once a page touches one of its interfaces. What a key comes to is
// `dom.ts`'s, which tells the host element a `beforeinput` and hands the edit
// over (`input`): the text and the selection here are changed, and the page
// told with a `textupdate`.

export interface EditContextDeps {
  /** The realm's own, whatever a page has put in its place since. */
  Event: unknown;
  EventTarget: unknown;
  DOMRect: unknown;
  CompositionEvent: unknown;
  Segmenter: unknown;
  str(value: unknown): string;
  /** An event as the user agent's own. */
  trusted(event: unknown): unknown;
  dispatch(target: unknown, event: unknown): boolean;
  /** `on…` attributes of an event target's. */
  handlers(proto: unknown, types: readonly string[]): void;
  /** An interface's members as Web IDL has them. */
  attributes(Interface: unknown): void;
  operations(Interface: unknown, required: Record<string, number>): void;
}

export interface EditContextInternals {
  classes: Record<string, unknown>;
  isContext(value: unknown): boolean;
  /** The element a context is of, and setting it. */
  elementOf(context: unknown): unknown;
  attach(context: unknown, element: unknown): void;
  /** What a key or a paste comes to, as `inputType` names it: nothing for a
   *  type that is no text typed and no text deleted. */
  input(context: unknown, inputType: string, text: string | null): void;
  /** Text still being typed: a composition's start, its text so far and its
   *  end. */
  compose(context: unknown, type: string, data: string): void;
}

export function installEditContext(
  deps: EditContextDeps,
): EditContextInternals {
  'use strict';
  type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
  const D: Any = deps;
  const { Event, EventTarget, DOMRect, CompositionEvent, str } = D;

  interface State {
    text: string;
    start: number;
    end: number;
    element: Any;
    /** Asked to be told of anew before the next edit (`invalidate()`). */
    stale: boolean;
    /** What is being composed, or null. */
    composing: [number, number] | null;
    control: Any;
    selection: Any;
    bounds: Any[];
    boundsStart: number;
  }
  const STATES = new WeakMap<object, State>();
  const stateOf = (context: Any): State => {
    const state = STATES.get(context);
    if (!state) throw new TypeError('Illegal invocation');
    return state;
  };
  // Web IDL 3.2.4.6, with no `[EnforceRange]`
  const ulong = (value: Any): number => Number(value) >>> 0;
  const rect = (value: Any, method: string): Any => {
    if (!(value instanceof DOMRect)) {
      throw new TypeError(
        `Failed to execute '${method}' on 'EditContext': parameter is not of type 'DOMRect'.`,
      );
    }
    return DOMRect.fromRect(value);
  };
  const needs = (given: number, count: number, method: string): void => {
    if (given >= count) return;
    throw new TypeError(
      `Failed to execute '${method}' on 'EditContext': ${count} argument${count > 1 ? 's' : ''} required, but only ${given} present.`,
    );
  };
  const member = (init: Any, name: string): Any =>
    init === undefined || init === null ? undefined : init[name];
  const dictionary = (init: Any, of: string): Any => {
    if (
      init !== undefined &&
      init !== null &&
      typeof init !== 'object' &&
      typeof init !== 'function'
    ) {
      throw new TypeError(
        `Failed to construct '${of}': The provided value is not of type '${of}Init'.`,
      );
    }
    return init;
  };

  class EditContext extends EventTarget {
    constructor(options: Any = undefined) {
      super();
      dictionary(options, 'EditContext');
      // a dictionary's members in order, each read once (Web IDL 3.2.17)
      const end = member(options, 'selectionEnd');
      const start = member(options, 'selectionStart');
      const given = member(options, 'text');
      const text = given === undefined ? '' : str(given);
      const within = (at: Any): number =>
        at === undefined ? 0 : Math.min(ulong(at), text.length);
      STATES.set(this, {
        text,
        start: within(start),
        end: within(end),
        element: null,
        stale: false,
        composing: null,
        control: new DOMRect(),
        selection: new DOMRect(),
        bounds: [],
        boundsStart: 0,
      });
    }
    get text(): string {
      return stateOf(this).text;
    }
    get selectionStart(): number {
      return stateOf(this).start;
    }
    get selectionEnd(): number {
      return stateOf(this).end;
    }
    get characterBoundsRangeStart(): number {
      return stateOf(this).boundsStart;
    }
    updateText(rangeStart: Any, rangeEnd: Any, text: Any): void {
      const state = stateOf(this);
      const from = ulong(rangeStart);
      const to = ulong(rangeEnd);
      replace(state, Math.min(from, to), Math.max(from, to), str(text));
    }
    updateSelection(start: Any, end: Any): void {
      const state = stateOf(this);
      const from = ulong(start);
      const to = ulong(end);
      state.start = Math.min(from, state.text.length);
      state.end = Math.min(to, state.text.length);
    }
    updateControlBounds(controlBounds: Any): void {
      stateOf(this).control = rect(controlBounds, 'updateControlBounds');
    }
    updateSelectionBounds(selectionBounds: Any): void {
      stateOf(this).selection = rect(selectionBounds, 'updateSelectionBounds');
    }
    updateCharacterBounds(rangeStart: Any, characterBounds: Any): void {
      const state = stateOf(this);
      needs(arguments.length, 2, 'updateCharacterBounds');
      const from = ulong(rangeStart);
      if (typeof characterBounds?.[Symbol.iterator] !== 'function') {
        throw new TypeError(
          "Failed to execute 'updateCharacterBounds' on 'EditContext': The provided value cannot be converted to a sequence.",
        );
      }
      const bounds: Any[] = [];
      for (const each of characterBounds) {
        bounds[bounds.length] = rect(each, 'updateCharacterBounds');
      }
      state.boundsStart = from;
      state.bounds = bounds;
    }
    attachedElements(): Any[] {
      const { element } = stateOf(this);
      return element ? [element] : [];
    }
    characterBounds(): Any[] {
      return stateOf(this).bounds.slice();
    }
    invalidate(): void {
      stateOf(this).stale = true;
    }
  }

  /** The text between two places replaced. */
  const replace = (
    state: State,
    from: number,
    to: number,
    text: string,
  ): void => {
    state.text = state.text.slice(0, from) + text + state.text.slice(to);
  };

  class TextUpdateEvent extends Event {
    constructor(type: Any, init: Any = undefined) {
      super(type, init);
      const at = (name: string): number => {
        const value = member(init, name);
        return value === undefined ? 0 : ulong(value);
      };
      const text = member(init, 'text');
      UPDATES.set(this, {
        text: text === undefined ? '' : str(text),
        updateRangeStart: at('updateRangeStart'),
        updateRangeEnd: at('updateRangeEnd'),
        selectionStart: at('selectionStart'),
        selectionEnd: at('selectionEnd'),
      });
    }
    get updateRangeStart(): number {
      return slot(UPDATES, this).updateRangeStart;
    }
    get updateRangeEnd(): number {
      return slot(UPDATES, this).updateRangeEnd;
    }
    get text(): string {
      return slot(UPDATES, this).text;
    }
    get selectionStart(): number {
      return slot(UPDATES, this).selectionStart;
    }
    get selectionEnd(): number {
      return slot(UPDATES, this).selectionEnd;
    }
  }
  const UPDATES = new WeakMap<object, Any>();
  const slot = (of: WeakMap<object, Any>, at: Any): Any => {
    const held = of.get(at);
    if (!held) throw new TypeError('Illegal invocation');
    return held;
  };

  const FORMATS = new WeakMap<object, Any>();
  const keyword = (value: Any, of: string, among: string[]): string => {
    if (value === undefined) return 'none';
    const text = str(value);
    if (among.includes(text)) return text;
    throw new TypeError(
      `Failed to construct 'TextFormat': Failed to read the '${of}' property from 'TextFormatInit': The provided value '${text}' is not a valid enum value.`,
    );
  };
  class TextFormat {
    constructor(options: Any = undefined) {
      dictionary(options, 'TextFormat');
      const end = member(options, 'rangeEnd');
      const start = member(options, 'rangeStart');
      FORMATS.set(this, {
        rangeStart: start === undefined ? 0 : ulong(start),
        rangeEnd: end === undefined ? 0 : ulong(end),
        underlineStyle: keyword(
          member(options, 'underlineStyle'),
          'underlineStyle',
          ['none', 'solid', 'dotted', 'dashed', 'wavy'],
        ),
        underlineThickness: keyword(
          member(options, 'underlineThickness'),
          'underlineThickness',
          ['none', 'thin', 'thick'],
        ),
      });
    }
    get rangeStart(): number {
      return slot(FORMATS, this).rangeStart;
    }
    get rangeEnd(): number {
      return slot(FORMATS, this).rangeEnd;
    }
    get underlineStyle(): string {
      return slot(FORMATS, this).underlineStyle;
    }
    get underlineThickness(): string {
      return slot(FORMATS, this).underlineThickness;
    }
  }

  class TextFormatUpdateEvent extends Event {
    constructor(type: Any, init: Any = undefined) {
      super(type, init);
      const given = member(init, 'textFormats');
      const formats: Any[] = [];
      if (given !== undefined) {
        for (const each of given) {
          if (!FORMATS.has(each)) {
            throw new TypeError(
              "Failed to construct 'TextFormatUpdateEvent': Failed to convert value to 'TextFormat'.",
            );
          }
          formats[formats.length] = each;
        }
      }
      UPDATES.set(this, { formats });
    }
    getTextFormats(): Any[] {
      return slot(UPDATES, this).formats.slice();
    }
  }

  class CharacterBoundsUpdateEvent extends Event {
    constructor(type: Any, init: Any = undefined) {
      super(type, init);
      const start = member(init, 'rangeStart');
      const end = member(init, 'rangeEnd');
      UPDATES.set(this, {
        rangeStart: start === undefined ? 0 : ulong(start),
        rangeEnd: end === undefined ? 0 : ulong(end),
      });
    }
    get rangeStart(): number {
      return slot(UPDATES, this).rangeStart;
    }
    get rangeEnd(): number {
      return slot(UPDATES, this).rangeEnd;
    }
  }

  D.handlers(EditContext.prototype, [
    'textupdate',
    'textformatupdate',
    'characterboundsupdate',
    'compositionstart',
    'compositionend',
    'contextrequest',
  ]);
  const classes: Record<string, Any> = {
    EditContext,
    TextUpdateEvent,
    TextFormat,
    TextFormatUpdateEvent,
    CharacterBoundsUpdateEvent,
  };
  for (const Interface of Object.values(classes)) D.attributes(Interface);
  D.operations(EditContext, {
    updateText: 3,
    updateSelection: 2,
    updateControlBounds: 1,
    updateSelectionBounds: 1,
    updateCharacterBounds: 2,
  });
  D.operations(TextFormatUpdateEvent, {});

  // --- what the user does ------------------------------------------------------

  const tell = (context: Any, event: Any): void => {
    D.dispatch(context, D.trusted(event));
  };
  /** Text in the place of a range, the caret after it, and the page told. */
  const change = (
    context: Any,
    state: State,
    from: number,
    to: number,
    text: string,
  ): void => {
    replace(state, from, to, text);
    state.start = state.end = from + text.length;
    tell(
      context,
      new TextUpdateEvent('textupdate', {
        text,
        updateRangeStart: from,
        updateRangeEnd: to,
        selectionStart: state.start,
        selectionEnd: state.end,
      }),
    );
  };
  /** The selection in order, held to the text a page may have shortened
   *  under it; asked for again first where the page said it was stale. */
  const selected = (context: Any, state: State): [number, number] => {
    if (state.stale) {
      state.stale = false;
      tell(context, new Event('contextrequest'));
    }
    const start = Math.min(state.start, state.text.length);
    const end = Math.min(state.end, state.text.length);
    return start < end ? [start, end] : [end, start];
  };
  /** The place a character, or a word, before or after one ends. */
  const stepped = (
    text: string,
    at: number,
    back: boolean,
    word: boolean,
  ): number => {
    const parts = [
      ...new D.Segmenter(undefined, {
        granularity: word ? 'word' : 'grapheme',
      }).segment(text),
    ] as Any[];
    // a word takes the white space between it and the caret with it
    const passes = (part: Any): boolean => word && !part.segment.trim();
    if (back) {
      for (let i = parts.length - 1; i >= 0; i -= 1) {
        if (parts[i].index < at && !passes(parts[i])) return parts[i].index;
      }
      return 0;
    }
    for (const part of parts) {
      const end = part.index + part.segment.length;
      if (end > at && !passes(part)) return end;
    }
    return text.length;
  };

  const input = (context: Any, type: string, text: string | null): void => {
    const state = stateOf(context);
    const deletes = type.startsWith('delete') && type !== 'deleteByCut';
    if (!deletes && !text) return;
    let [from, to] = selected(context, state);
    if (!deletes) {
      change(context, state, from, to, text!);
      return;
    }
    if (from === to) {
      const back = type.endsWith('Backward');
      const at = stepped(state.text, from, back, type.startsWith('deleteWord'));
      if (back) from = at;
      else to = at;
      if (from === to) return;
    }
    change(context, state, from, to, '');
  };

  const compose = (context: Any, type: string, data: string): void => {
    const state = stateOf(context);
    if (type === 'compositionstart') {
      state.composing = selected(context, state);
      tell(context, new CompositionEvent(type, { data }));
      return;
    }
    const [from, to] = state.composing ?? selected(context, state);
    const end = Math.min(to, state.text.length);
    const start = Math.min(from, end);
    if (state.text.slice(start, end) !== data) {
      change(context, state, start, end, data);
    }
    if (type === 'compositionend') {
      state.composing = null;
      tell(context, new CompositionEvent(type, { data }));
      return;
    }
    state.composing = [start, start + data.length];
    // where the letters are is the page's to say, for a window of candidates
    tell(
      context,
      new CharacterBoundsUpdateEvent('characterboundsupdate', {
        rangeStart: start,
        rangeEnd: start + data.length,
      }),
    );
  };

  return {
    classes,
    isContext: (value: Any) =>
      typeof value === 'object' && value !== null && STATES.has(value),
    elementOf: (context: Any) => stateOf(context).element,
    attach: (context: Any, element: Any) => {
      const state = stateOf(context);
      state.element = element;
      state.composing = null;
    },
    input,
    compose,
  };
}
