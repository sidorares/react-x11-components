// Resource Timing 2 as a page's scripts see it: `PerformanceEntry`,
// `PerformanceResourceTiming`, `PerformanceServerTiming` and the
// `Performance` interface their `performance` is, with the resource timing
// buffer — its size limit, its secondary buffer and the
// `resourcetimingbufferfull` event that empties it (Resource Timing 2, 4.4,
// 4.5).
//
// **This function is source text**, as `installDom` is (`dom.ts`): the
// engine hands it to the context through `Function.prototype.toString()`,
// so it closes over nothing.
//
// What an entry says is the host's to work out (`../resource-timing.ts`):
// it arrives as the record of its attributes, worked out where the response
// was, under the rules of what another origin lets a page see of it.

/** What `installDom` hands this. */
export interface ResourceTimingDeps {
  EventTarget: unknown;
  Event: unknown;
  /** Sets a target's `on<type>` handler (HTML 8.1.8.1). */
  setHandler(target: unknown, type: string, value: unknown): void;
  getHandler(target: unknown, type: string): unknown;
  /** Dispatches an event the user agent fires. */
  fire(target: unknown, event: unknown): void;
  /** A task the page cannot see or cancel. */
  later(fn: () => void, ms: number): void;
  /** Hands an entry to the observers that watch its type (Performance
   *  Timeline 2, "queue a PerformanceEntry"). */
  queue(entry: unknown): void;
  /** The realm's high resolution time. */
  now(): number;
  /** A value structured-serialized and deserialized in this realm, or the
   *  `DataCloneError` it throws. */
  clone(value: unknown): unknown;
  /** Whether the global is a `Window`, where the names of
   *  `PerformanceTiming`'s attributes are its and not a mark's. */
  /** The document's navigation id now, 0 in a worker. */
  navigationId(): number;
  inWindow(): boolean;
  /** `performance.timing[name]`, a time since the epoch or 0. */
  timing(name: string): number;
  /** The performance entry buffer the marks and measures are kept in,
   *  which `mark` and `measure` add to and the clears take from. */
  entries(): unknown[];
  /** A `DOMException` of this realm. */
  error(message: string, name: string): unknown;
}

/** An interaction as its entries read it (`soft-navigation.ts`). */
export interface SoftContext {
  id: number;
  start: number;
  url: string | null;
  type: string;
  largest: unknown;
}

import type { LongFrame } from './long-frames.js';
export function installResourceTiming(D: ResourceTimingDeps): {
  interfaces: Record<string, unknown>;
  internals: {
    /** A `performance` object, with no members of its own yet. */
    makePerformance(): unknown;
    /** The resource timing buffer, in the order entries came. */
    buffer(): unknown[];
    dropped(): number;
    /** A document's navigation entry, whose attributes are `record`'s as it
     *  stands, and what kept the document from being shown as it was. */
    navigation(record: Record<string, unknown>, kept: unknown): unknown;
    /** An entry of a fetch, as the host recorded it, in no buffer. */
    made(record: Record<string, unknown>): unknown;
    /** An entry the host made of a fetch the document made. */
    add(record: Record<string, unknown>): void;
    /** A Paint Timing entry, `first-paint` or `first-contentful-paint`,
     *  marked at a rendering update's time. */
    paint(name: string, paintTime: number): unknown;
    /** The document shown again from the back-forward cache (Performance
     *  Timeline 2's navigation ids, tentative). */
    restoration(record: {
      startTime: number;
      pageshowEventStart: number;
      pageshowEventEnd: number;
    }): unknown;
    /** A `VisibilityStateEntry` (HTML 6.2). */
    visibility(name: string, startTime: number): unknown;
    /** A Largest Contentful Paint entry, at a rendering update's time:
     *  `element` answers the element while it is connected in a fully active
     *  document, and null after. */
    largestPaint(record: {
      paintTime: number;
      loadTime: number;
      size: number;
      id: string;
      url: string;
      element: () => unknown;
    }): unknown;
    /** What an interaction painted that is larger than what it had (Soft
     *  Navigations), `lcp` the entry that says what. */
    interactionPaint(context: SoftContext, lcp: unknown, at: number): unknown;
    /** A same-document navigation an interaction made and painted for. */
    softNavigation(context: SoftContext, at: number): unknown;
    /** An Event Timing entry, `event` or `first-input`: `target` answers
     *  the event's target while it is connected in its document, outside
     *  any shadow tree, and null after; `interactionId` reads what it holds
     *  then, which a pointerdown has only once its pointerup comes. */
    eventTiming(record: {
      entryType: string;
      name: string;
      startTime: number;
      duration: number;
      processingStart: number;
      processingEnd: number;
      cancelable: boolean;
      paintTime: number;
      target: () => unknown;
      /** What names the target (Event Timing 1, 4.3), worked out as the
       *  entry is made. */
      targetSelector: string;
      interactionId: () => number;
    }): unknown;
    /** An Element Timing entry, an element's image or its text painted for
     *  the first time: `element` as `largestPaint`'s is. */
    elementTiming(record: {
      name: 'image-paint' | 'text-paint';
      renderTime: number;
      loadTime: number;
      intersectionRect: unknown;
      identifier: string;
      naturalWidth: number;
      naturalHeight: number;
      id: string;
      url: string;
      element: () => unknown;
    }): unknown;
    /** A Container Timing entry: what an element with a `containertiming`
     *  attribute has painted so far, its elements as `largestPaint`'s are. */
    containerTiming(record: {
      startTime: number;
      firstRenderTime: number;
      identifier: string;
      size: number;
      intersectionRect: unknown;
      rootElement: () => unknown;
      lastPaintedElement: () => unknown;
    }): unknown;
    /** A Long Tasks entry: `name` whose task it was to this document, and
     *  the element that holds the frame it was of, where that is this
     *  document's to know. */
    longTask(record: {
      name: string;
      startTime: number;
      duration: number;
      containerType: string;
      containerSrc: string;
      containerId: string;
      containerName: string;
    }): unknown;
    /** A Layout Instability entry: each source's `node` answers it while it
     *  is connected in a fully active document, and null after. */
    layoutShift(record: {
      startTime: number;
      value: number;
      hadRecentInput: boolean;
      lastInputTime: number;
      sources: {
        node: () => unknown;
        previousRect: unknown;
        currentRect: unknown;
      }[];
    }): unknown;
    /** A long animation frame's, as the host found it (`LongFrame`), with
     *  whose its scripts are to this document and their window. */
    longFrame(record: LongFrame, whose: string, window: () => unknown): unknown;
    /** A response's `Server-Timing` metrics as an entry hands them out. */
    serverTimings(records: unknown[] | null | undefined): unknown;
  };
} {
  'use strict';
  type Any = any;
  const KEY = Symbol('made');
  const illegal = (): never => {
    throw new TypeError('Illegal constructor');
  };
  /** What a member called on something else throws (Web IDL 3.7.6). */
  const notOne = (): never => {
    throw new TypeError('Illegal invocation');
  };
  /** Each entry's attributes, kept where no page reaches them. */
  const slots = new WeakMap<object, Record<string, Any>>();
  const slotOf = (self: Any, name: string): Record<string, Any> => {
    const slot = slots.get(self);
    if (!slot) {
      throw new TypeError(
        `Failed to read the '${name}' property: Illegal invocation`,
      );
    }
    return slot;
  };
  const reader = (proto: object, names: string[]): void => {
    for (const name of names) {
      const get = function (this: Any) {
        return slotOf(this, name)[name];
      };
      // an IDL attribute's getter is named for it (WebIDL 3.7.6)
      Object.defineProperty(get, 'name', { value: `get ${name}` });
      Object.defineProperty(proto, name, {
        get,
        enumerable: true,
        configurable: true,
      });
    }
  };
  const tag = (proto: object, name: string): void => {
    Object.defineProperty(proto, Symbol.toStringTag, {
      value: name,
      configurable: true,
    });
  };

  /** Each entry's number and its navigation's, apart from its slot, since a
   *  largest contentful paint has an `id` of its own. Entries are numbered
   *  from somewhere, a few apart, so that no page counts them (Performance
   *  Timeline 2, "generate a Performance Entry id"). */
  const numbers = new WeakMap<object, { id: number; navigationId: number }>();
  let lastId = 100 + Math.floor(Math.random() * 9900);
  const numbered = (): { id: number; navigationId: number } => ({
    id: (lastId += 7),
    navigationId: D.navigationId(),
  });
  const numberOf = (self: Any, name: 'id' | 'navigationId'): number => {
    slotOf(self, name);
    return numbers.get(self)![name];
  };
  /** Performance Timeline 2's base of every entry. */
  class PerformanceEntry {
    constructor(token?: Any) {
      if (token !== KEY) illegal();
      numbers.set(this, numbered());
    }
    get id(): Any {
      return numberOf(this, 'id');
    }
    get navigationId(): number {
      return numberOf(this, 'navigationId');
    }
    toJSON(this: Any): Any {
      slotOf(this, 'toJSON');
      return {
        id: this.id,
        navigationId: this.navigationId,
        name: this.name,
        entryType: this.entryType,
        startTime: this.startTime,
        duration: this.duration,
      };
    }
  }
  reader(PerformanceEntry.prototype, [
    'name',
    'entryType',
    'startTime',
    'duration',
  ]);
  for (const name of ['id', 'navigationId', 'toJSON']) {
    Object.defineProperty(PerformanceEntry.prototype, name, {
      enumerable: true,
    });
  }
  Object.defineProperty(PerformanceEntry, 'length', { value: 0 });
  tag(PerformanceEntry.prototype, 'PerformanceEntry');

  const RESOURCE = [
    'initiatorType',
    'deliveryType',
    'nextHopProtocol',
    'workerStart',
    'redirectStart',
    'redirectEnd',
    'fetchStart',
    'domainLookupStart',
    'domainLookupEnd',
    'connectStart',
    'connectEnd',
    'secureConnectionStart',
    'requestStart',
    'finalResponseHeadersStart',
    'firstInterimResponseStart',
    'responseStart',
    'responseEnd',
    'workerRouterEvaluationStart',
    'workerCacheLookupStart',
    'workerMatchedRouterSource',
    'workerFinalRouterSource',
    'transferSize',
    'encodedBodySize',
    'decodedBodySize',
    'responseStatus',
    'renderBlockingStatus',
    'contentType',
    'contentEncoding',
    'initiatorUrl',
  ];

  class PerformanceResourceTiming extends PerformanceEntry {
    constructor(token?: Any) {
      super(token);
    }
    get serverTiming(): Any {
      return slotOf(this, 'serverTiming').serverTiming;
    }
    override toJSON(this: Any): Any {
      const json = super.toJSON();
      for (const name of RESOURCE) json[name] = this[name];
      json.serverTiming = this.serverTiming;
      return json;
    }
  }
  reader(PerformanceResourceTiming.prototype, RESOURCE);
  for (const name of ['serverTiming', 'toJSON']) {
    Object.defineProperty(PerformanceResourceTiming.prototype, name, {
      enumerable: true,
    });
  }
  Object.defineProperty(PerformanceResourceTiming, 'length', { value: 0 });
  tag(PerformanceResourceTiming.prototype, 'PerformanceResourceTiming');

  /** An interface whose attributes are what its slot holds, with the default
   *  `toJSON` of them (Web IDL 3.7.7.1). */
  const plain = (name: string, fields: string[]): Any => {
    const Interface = {
      [name]: class {
        constructor(token?: Any) {
          if (token !== KEY) illegal();
        }
        toJSON(this: Any): Any {
          slotOf(this, 'toJSON');
          const json: Any = {};
          for (const field of fields) json[field] = this[field];
          return json;
        }
      },
    }[name];
    reader(Interface.prototype, fields);
    Object.defineProperty(Interface.prototype, 'toJSON', { enumerable: true });
    Object.defineProperty(Interface, 'length', { value: 0 });
    tag(Interface.prototype, name);
    return Interface;
  };
  const NotRestoredReasonDetails = plain('NotRestoredReasonDetails', [
    'reason',
  ]);
  const NotRestoredReasons = plain('NotRestoredReasons', [
    'src',
    'id',
    'name',
    'url',
    'reasons',
    'children',
  ]);
  const PerformanceTimingConfidence = plain('PerformanceTimingConfidence', [
    'randomizedTriggerRate',
    'value',
  ]);
  const slotted = (Interface: Any, slot: Record<string, Any>): Any => {
    const made = new Interface(KEY);
    slots.set(made, slot);
    return made;
  };
  /** What kept a document from being shown again as it was (HTML 7.4.1). */
  const notRestored = (said: Any): Any =>
    slotted(NotRestoredReasons, {
      ...said,
      reasons:
        said.reasons &&
        Object.freeze(
          said.reasons.map((reason: string) =>
            slotted(NotRestoredReasonDetails, { reason }),
          ),
        ),
      children: said.children && Object.freeze(said.children.map(notRestored)),
    });

  const NAVIGATION = [
    'unloadEventStart',
    'unloadEventEnd',
    'domInteractive',
    'domContentLoadedEventStart',
    'domContentLoadedEventEnd',
    'domComplete',
    'loadEventStart',
    'loadEventEnd',
    'type',
    'redirectCount',
    'criticalCHRestart',
    'activationStart',
    'notRestoredReasons',
    'confidence',
  ];
  /** Navigation Timing 2: a document's `navigation` entry, which says how
   *  it came to be shown (`type`) and when its parse and its load got
   *  where. Its slot is the document's to fill in as they do. */
  class PerformanceNavigationTiming extends PerformanceResourceTiming {
    constructor(token?: Any) {
      super(token);
    }
    override toJSON(this: Any): Any {
      const json = super.toJSON();
      for (const name of NAVIGATION) json[name] = this[name];
      return json;
    }
  }
  reader(PerformanceNavigationTiming.prototype, NAVIGATION);
  Object.defineProperty(PerformanceNavigationTiming.prototype, 'toJSON', {
    enumerable: true,
  });
  Object.defineProperty(PerformanceNavigationTiming, 'length', { value: 0 });
  tag(PerformanceNavigationTiming.prototype, 'PerformanceNavigationTiming');

  /** Server Timing's one metric. */
  class PerformanceServerTiming {
    constructor(token?: Any) {
      if (token !== KEY) illegal();
    }
    toJSON(this: Any): Any {
      return {
        name: this.name,
        duration: this.duration,
        description: this.description,
      };
    }
  }
  reader(PerformanceServerTiming.prototype, [
    'name',
    'duration',
    'description',
  ]);
  Object.defineProperty(PerformanceServerTiming.prototype, 'toJSON', {
    enumerable: true,
  });
  Object.defineProperty(PerformanceServerTiming, 'length', { value: 0 });
  tag(PerformanceServerTiming.prototype, 'PerformanceServerTiming');

  // --- the resource timing buffer (Resource Timing 2, 4.4) -------------------

  const primary: Any[] = [];
  const secondary: Any[] = [];
  let limit = 250;
  let fullPending = false;
  /** How many entries found no room, the full event told of or not. */
  let dropped = 0;
  let performanceObject: Any = null;

  const canAdd = (): boolean => primary.length < limit;
  const copySecondary = (): void => {
    while (secondary.length && canAdd()) primary.push(secondary.shift());
  };
  /** "fire a buffer full event". */
  const fireFull = (): void => {
    while (secondary.length) {
      const before = secondary.length;
      if (!canAdd() && performanceObject) {
        const Ev = D.Event as Any;
        D.fire(performanceObject, new Ev('resourcetimingbufferfull'));
      }
      copySecondary();
      if (before <= secondary.length) {
        dropped += secondary.length;
        secondary.length = 0;
        break;
      }
    }
    fullPending = false;
  };
  /** "add a PerformanceResourceTiming entry". */
  const addToBuffer = (entry: Any): void => {
    if (canAdd() && !fullPending) {
      primary.push(entry);
      return;
    }
    if (!fullPending) {
      fullPending = true;
      D.later(fireFull, 0);
    }
    secondary.push(entry);
  };

  // User Timing 3: `PerformanceMark`, `PerformanceMeasure`, and the
  // `Performance` operations that make and clear them.
  /** `PerformanceTiming`'s read-only attributes, which in a window are no
   *  mark's names (User Timing 3, 3.1.1 and 3.1.3). */
  const TIMING = new Set([
    'navigationStart',
    'unloadEventStart',
    'unloadEventEnd',
    'redirectStart',
    'redirectEnd',
    'fetchStart',
    'domainLookupStart',
    'domainLookupEnd',
    'connectStart',
    'connectEnd',
    'secureConnectionStart',
    'requestStart',
    'responseStart',
    'responseEnd',
    'domLoading',
    'domInteractive',
    'domContentLoadedEventStart',
    'domContentLoadedEventEnd',
    'domComplete',
    'loadEventStart',
    'loadEventEnd',
  ]);
  const required = (call: string, count: number, needed: number): void => {
    if (count < needed) {
      throw new TypeError(
        `${call}: ${needed} argument${needed > 1 ? 's' : ''} required, but only ${count} present.`,
      );
    }
  };
  /** WebIDL's conversion to a dictionary: an object, or nothing. */
  const dictionary = (value: Any, call: string): Any => {
    if (value === undefined || value === null) return {};
    if (typeof value !== 'object' && typeof value !== 'function') {
      throw new TypeError(
        `Failed to execute '${call}': The provided value is not of type 'Performance${call === 'mark' || call === 'PerformanceMark' ? 'Mark' : 'Measure'}Options'.`,
      );
    }
    return value;
  };
  /** WebIDL's `DOMHighResTimeStamp`, a `double`: a finite number. */
  const timeStamp = (value: Any): number => {
    const n = Number(value);
    if (!Number.isFinite(n)) {
      throw new TypeError('The provided double value is non-finite.');
    }
    return n;
  };
  /** User Timing 3, 3.1.1, "create a PerformanceMark": its slot. */
  const markSlot = (name: Any, options: Any): Record<string, Any> => {
    const markName = String(name);
    if (D.inWindow() && TIMING.has(markName)) {
      throw D.error(
        `Failed to execute 'mark' on 'Performance': '${markName}' is part of the PerformanceTiming interface, and cannot be used as a mark name.`,
        'SyntaxError',
      );
    }
    const dict = dictionary(options, 'mark');
    // a dictionary's members are read in order: detail, startTime
    const detail = dict.detail;
    const given = dict.startTime;
    let startTime: number;
    if (given !== undefined) {
      startTime = timeStamp(given);
      if (startTime < 0) {
        throw new TypeError(
          `Failed to execute 'mark' on 'Performance': '${markName}' cannot have a negative start time.`,
        );
      }
    } else {
      startTime = D.now();
    }
    return {
      name: markName,
      entryType: 'mark',
      startTime,
      duration: 0,
      detail: detail === undefined || detail === null ? null : D.clone(detail),
    };
  };
  class PerformanceMark extends PerformanceEntry {
    constructor(markName?: Any, markOptions?: Any) {
      super(KEY);
      if (markName === KEY) return;
      required("Failed to construct 'PerformanceMark'", arguments.length, 1);
      slots.set(this, markSlot(markName, markOptions));
    }
    get detail(): Any {
      return slotOf(this, 'detail').detail;
    }
  }
  Object.defineProperty(PerformanceMark.prototype, 'detail', {
    enumerable: true,
  });
  tag(PerformanceMark.prototype, 'PerformanceMark');
  Object.defineProperty(PerformanceMark, 'length', { value: 1 });
  class PerformanceMeasure extends PerformanceEntry {
    constructor(token?: Any) {
      super(token);
    }
    get detail(): Any {
      return slotOf(this, 'detail').detail;
    }
  }
  Object.defineProperty(PerformanceMeasure.prototype, 'detail', {
    enumerable: true,
  });
  tag(PerformanceMeasure.prototype, 'PerformanceMeasure');
  Object.defineProperty(PerformanceMeasure, 'length', { value: 0 });

  /** HTML 6.2: the document's visibility state from its `startTime` on. */
  class VisibilityStateEntry extends PerformanceEntry {
    constructor(token?: Any) {
      super(token);
    }
  }
  tag(VisibilityStateEntry.prototype, 'VisibilityStateEntry');
  Object.defineProperty(VisibilityStateEntry, 'length', { value: 0 });

  /** Paint Timing 1: a first paint or a first contentful paint, with the
   *  PaintTimingMixin's times. Its `presentationTime` is null, since
   *  nothing says when the window server shows a frame, so its
   *  `startTime` is its `paintTime`. */
  class PerformancePaintTiming extends PerformanceEntry {
    constructor(token?: Any) {
      super(token);
    }
    get paintTime(): number {
      return slotOf(this, 'paintTime').paintTime;
    }
    get presentationTime(): number | null {
      return slotOf(this, 'presentationTime').presentationTime;
    }
    override toJSON(this: Any): Any {
      const json = super.toJSON();
      json.paintTime = this.paintTime;
      json.presentationTime = this.presentationTime;
      return json;
    }
  }
  for (const name of ['paintTime', 'presentationTime', 'toJSON']) {
    Object.defineProperty(PerformancePaintTiming.prototype, name, {
      enumerable: true,
    });
  }
  tag(PerformancePaintTiming.prototype, 'PerformancePaintTiming');
  Object.defineProperty(PerformancePaintTiming, 'length', { value: 0 });

  /** Largest Contentful Paint 1, 2.1: the largest image or text painted so
   *  far, with the PaintTimingMixin's times. Its `renderTime` is the
   *  rendering update's, as its `paintTime` is, and its `presentationTime`
   *  null, as a paint timing entry's is. */
  class LargestContentfulPaint extends PerformanceEntry {
    constructor(token?: Any) {
      super(token);
    }
    get element(): Any {
      return slotOf(this, 'element').element();
    }
    override toJSON(this: Any): Any {
      const json = super.toJSON();
      // the element is no part of its JSON
      for (const name of LCP_FIELDS) {
        if (name !== 'element') json[name] = this[name];
      }
      return json;
    }
  }
  const LCP_FIELDS = [
    'renderTime',
    'loadTime',
    'size',
    'id',
    'url',
    'element',
    'paintTime',
    'presentationTime',
  ];
  reader(
    LargestContentfulPaint.prototype,
    LCP_FIELDS.filter((n) => n !== 'element'),
  );
  for (const name of ['element', 'toJSON']) {
    Object.defineProperty(LargestContentfulPaint.prototype, name, {
      enumerable: true,
    });
  }
  tag(LargestContentfulPaint.prototype, 'LargestContentfulPaint');
  Object.defineProperty(LargestContentfulPaint, 'length', { value: 0 });

  /** What an entry's interface has beside `PerformanceEntry`'s: a getter
   *  for each field, enumerable, and a `toJSON` with them all but those in
   *  `unsaid`. A field a class has a getter of its own for keeps it. */
  const entryInterface = (
    Interface: Any,
    name: string,
    fields: string[],
    unsaid: string[] = [],
  ): void => {
    const proto = Interface.prototype;
    reader(
      proto,
      fields.filter((f) => !Object.hasOwn(proto, f)),
    );
    for (const member of [...fields, 'toJSON']) {
      Object.defineProperty(proto, member, { enumerable: true });
    }
    tag(proto, name);
    Object.defineProperty(Interface, 'length', { value: 0 });
    jsonFields.set(
      proto,
      fields.filter((f) => !unsaid.includes(f)),
    );
  };
  const jsonFields = new WeakMap<object, string[]>();
  const withFields = (proto: object, self: Any, json: Any): Any => {
    for (const name of jsonFields.get(proto)!) json[name] = self[name];
    return json;
  };

  /** Container Timing: what an element with a `containertiming` attribute
   *  has painted, once for each frame that painted more of it. */
  class PerformanceContainerTiming extends PerformanceEntry {
    constructor(token?: Any) {
      super(token);
    }
    get rootElement(): Any {
      return slotOf(this, 'rootElement').rootElement();
    }
    get lastPaintedElement(): Any {
      return slotOf(this, 'lastPaintedElement').lastPaintedElement();
    }
    override toJSON(this: Any): Any {
      const json = super.toJSON();
      delete json.id;
      return withFields(PerformanceContainerTiming.prototype, this, json);
    }
  }
  entryInterface(
    PerformanceContainerTiming,
    'PerformanceContainerTiming',
    [
      'identifier',
      'intersectionRect',
      'size',
      'firstRenderTime',
      'rootElement',
      'lastPaintedElement',
      'renderTime',
      'paintTime',
      'presentationTime',
    ],
    ['rootElement', 'lastPaintedElement'],
  );

  /** Element Timing 1: when an element with an `elementtiming` attribute
   *  first showed its image or its text. Its times are the
   *  PaintTimingMixin's, as a largest contentful paint's are. */
  class PerformanceElementTiming extends PerformanceEntry {
    constructor(token?: Any) {
      super(token);
    }
    get element(): Any {
      return slotOf(this, 'element').element();
    }
    override toJSON(this: Any): Any {
      const json = super.toJSON();
      return withFields(PerformanceElementTiming.prototype, this, json);
    }
  }
  entryInterface(
    PerformanceElementTiming,
    'PerformanceElementTiming',
    [
      'renderTime',
      'loadTime',
      'intersectionRect',
      'identifier',
      'naturalWidth',
      'naturalHeight',
      'id',
      'element',
      'url',
      'paintTime',
      'presentationTime',
    ],
    ['element'],
  );

  /** Long Tasks 1: a task of 50 ms or more, of this document or of another
   *  of its page, and whose frame it was. */
  class PerformanceLongTaskTiming extends PerformanceEntry {
    constructor(token?: Any) {
      super(token);
    }
    override toJSON(this: Any): Any {
      const json = super.toJSON();
      return withFields(PerformanceLongTaskTiming.prototype, this, json);
    }
  }
  entryInterface(PerformanceLongTaskTiming, 'PerformanceLongTaskTiming', [
    'attribution',
  ]);
  /** Layout Instability 1: how much of the viewport moved, and what did. */
  class LayoutShift extends PerformanceEntry {
    constructor(token?: Any) {
      super(token);
    }
    override toJSON(this: Any): Any {
      const json = super.toJSON();
      return withFields(LayoutShift.prototype, this, json);
    }
  }
  entryInterface(
    LayoutShift,
    'LayoutShift',
    ['value', 'hadRecentInput', 'lastInputTime', 'sources'],
    [],
  );
  class LayoutShiftAttribution {
    constructor(token?: Any) {
      if (token !== KEY) illegal();
    }
    get node(): Any {
      return slotOf(this, 'node').node();
    }
    toJSON(this: Any): Any {
      slotOf(this, 'toJSON');
      return { previousRect: this.previousRect, currentRect: this.currentRect };
    }
  }
  reader(LayoutShiftAttribution.prototype, ['previousRect', 'currentRect']);
  for (const member of ['node', 'toJSON']) {
    Object.defineProperty(LayoutShiftAttribution.prototype, member, {
      enumerable: true,
    });
  }
  tag(LayoutShiftAttribution.prototype, 'LayoutShiftAttribution');
  Object.defineProperty(LayoutShiftAttribution, 'length', { value: 0 });
  /** Long Animation Frames: what a page's tasks since its last rendering
   *  update took, with the update they came before, and the scripts in it. */
  /** Soft Navigations (WICG), 4.1: a paint of an interaction's. */
  class InteractionContentfulPaint extends PerformanceEntry {
    constructor(token?: Any) {
      super(token);
    }
    override toJSON(this: Any): Any {
      const json = super.toJSON();
      return withFields(InteractionContentfulPaint.prototype, this, json);
    }
  }
  entryInterface(InteractionContentfulPaint, 'InteractionContentfulPaint', [
    'largestContentfulPaint',
    'interactionId',
    'paintTime',
    'presentationTime',
  ]);
  /** 5.1: a soft navigation, from its interaction to its first paint. */
  class PerformanceSoftNavigation extends PerformanceEntry {
    constructor(token?: Any) {
      super(token);
    }
    getLargestInteractionContentfulPaint(): Any {
      return slotOf(this, 'context').context.largest;
    }
    override toJSON(this: Any): Any {
      const json = super.toJSON();
      return withFields(PerformanceSoftNavigation.prototype, this, json);
    }
  }
  entryInterface(PerformanceSoftNavigation, 'PerformanceSoftNavigation', [
    'navigationType',
    'interactionId',
    'paintTime',
    'presentationTime',
  ]);
  Object.defineProperty(
    PerformanceSoftNavigation.prototype,
    'getLargestInteractionContentfulPaint',
    { enumerable: true },
  );

  /** When a document came back from the back-forward cache, and how long
   *  its `pageshow` took. */
  class BackForwardCacheRestoration extends PerformanceEntry {
    constructor(token?: Any) {
      super(token);
    }
    override toJSON(this: Any): Any {
      const json = super.toJSON();
      return withFields(BackForwardCacheRestoration.prototype, this, json);
    }
  }
  entryInterface(BackForwardCacheRestoration, 'BackForwardCacheRestoration', [
    'pageshowEventStart',
    'pageshowEventEnd',
  ]);

  class PerformanceLongAnimationFrameTiming extends PerformanceEntry {
    constructor(token?: Any) {
      super(token);
    }
    override toJSON(this: Any): Any {
      const json = super.toJSON();
      const proto = PerformanceLongAnimationFrameTiming.prototype;
      return withFields(proto, this, json);
    }
  }
  entryInterface(
    PerformanceLongAnimationFrameTiming,
    'PerformanceLongAnimationFrameTiming',
    [
      'renderStart',
      'styleAndLayoutStart',
      'styleDuration',
      'layoutDuration',
      'blockingDuration',
      'firstUIEventTimestamp',
      'scripts',
      'paintTime',
      'presentationTime',
    ],
  );
  class PerformanceScriptTiming extends PerformanceEntry {
    constructor(token?: Any) {
      super(token);
    }
    get window(): Any {
      return slotOf(this, 'window').window();
    }
    override toJSON(this: Any): Any {
      const json = super.toJSON();
      return withFields(PerformanceScriptTiming.prototype, this, json);
    }
  }
  entryInterface(
    PerformanceScriptTiming,
    'PerformanceScriptTiming',
    [
      'invokerType',
      'invoker',
      'executionStart',
      'sourceURL',
      'sourceFunctionName',
      'sourceCharPosition',
      'sourceLine',
      'sourceColumn',
      'pauseDuration',
      'forcedStyleAndLayoutDuration',
      'forcedStyleDuration',
      'forcedLayoutDuration',
      'window',
      'windowAttribution',
    ],
    ['window'],
  );
  class TaskAttributionTiming extends PerformanceEntry {
    constructor(token?: Any) {
      super(token);
    }
    override toJSON(this: Any): Any {
      const json = super.toJSON();
      return withFields(TaskAttributionTiming.prototype, this, json);
    }
  }
  entryInterface(TaskAttributionTiming, 'TaskAttributionTiming', [
    'containerType',
    'containerSrc',
    'containerId',
    'containerName',
  ]);

  /** Event Timing 1, 4.1: how long a user's event took, from its time stamp
   *  to the rendering update after its listeners ran. Its `paintTime` is
   *  that update's, and its `presentationTime` null, as a paint timing
   *  entry's is. */
  class PerformanceEventTiming extends PerformanceEntry {
    constructor(token?: Any) {
      super(token);
    }
    get target(): Any {
      return slotOf(this, 'target').target();
    }
    get interactionId(): number {
      return slotOf(this, 'interactionId').interactionId();
    }
    override toJSON(this: Any): Any {
      const json = super.toJSON();
      for (const name of EVENT_FIELDS) {
        if (name !== 'target') json[name] = this[name];
      }
      return json;
    }
  }
  const EVENT_FIELDS = [
    'processingStart',
    'processingEnd',
    'cancelable',
    'target',
    'targetSelector',
    'interactionId',
    'paintTime',
    'presentationTime',
  ];
  reader(
    PerformanceEventTiming.prototype,
    EVENT_FIELDS.filter((n) => n !== 'target' && n !== 'interactionId'),
  );
  for (const name of ['target', 'interactionId', 'toJSON']) {
    Object.defineProperty(PerformanceEventTiming.prototype, name, {
      enumerable: true,
    });
  }
  tag(PerformanceEventTiming.prototype, 'PerformanceEventTiming');
  Object.defineProperty(PerformanceEventTiming, 'length', { value: 0 });

  /** User Timing 3, 3.1.3, "convert a mark to a timestamp". */
  const markTime = (mark: Any): number => {
    if (typeof mark === 'number') {
      if (mark < 0) {
        throw new TypeError(
          "Failed to execute 'measure' on 'Performance': a timestamp cannot be negative.",
        );
      }
      return mark;
    }
    const name = String(mark);
    if (TIMING.has(name)) {
      if (!D.inWindow()) {
        throw new TypeError(
          `Failed to execute 'measure' on 'Performance': '${name}' is not a mark of this global.`,
        );
      }
      const value = D.timing(name);
      if (value === 0) {
        throw D.error(
          `Failed to execute 'measure' on 'Performance': '${name}' is empty: either the event hasn't happened yet, or it would provide cross-origin timing information.`,
          'InvalidAccessError',
        );
      }
      return value - D.timing('navigationStart');
    }
    const list = D.entries() as Any[];
    for (let i = list.length - 1; i >= 0; i -= 1) {
      const e = list[i];
      if (e instanceof PerformanceMark && (e as Any).name === name) {
        return (e as Any).startTime;
      }
    }
    throw D.error(
      `Failed to execute 'measure' on 'Performance': The mark '${name}' does not exist.`,
      'SyntaxError',
    );
  };
  /** A member of a `PerformanceMeasureOptions`: `(DOMString or
   *  DOMHighResTimeStamp)`. */
  const startOrEnd = (value: Any): Any =>
    typeof value === 'number' ? timeStamp(value) : String(value);
  const clearOf = (type: string, name: Any): void => {
    const list = D.entries() as Any[];
    const only = name === undefined ? null : String(name);
    for (let i = list.length - 1; i >= 0; i -= 1) {
      const e = list[i];
      if (e.entryType === type && (only === null || e.name === only)) {
        list.splice(i, 1);
      }
    }
  };
  const add = (entry: Any): Any => {
    (D.entries() as Any[]).push(entry);
    D.queue(entry);
    return entry;
  };

  const ET = D.EventTarget as Any;
  /** HTML's `Performance`, whose `performance` object is the one instance:
   *  what Resource Timing adds to it is here, the rest the facade's own. */
  class Performance extends ET {
    constructor(token?: Any) {
      if (token !== KEY) illegal();
      super();
    }
    clearResourceTimings(): void {
      if (!(this instanceof Performance)) notOne();
      primary.length = 0;
    }
    setResourceTimingBufferSize(maxSize: Any): void {
      if (!(this instanceof Performance)) notOne();
      if (arguments.length < 1) {
        throw new TypeError(
          "Failed to execute 'setResourceTimingBufferSize' on 'Performance': 1 argument required, but only 0 present.",
        );
      }
      // `unsigned long`'s conversion
      const n = Number(maxSize);
      // the limit and nothing more (Resource Timing 2, 4.4): what waits in
      // the secondary buffer is copied once the buffer full event is
      // dispatched (`fireFull`), and not by this, inside its listener
      limit = Number.isFinite(n) ? Math.trunc(n) >>> 0 : 0;
    }
    mark(markName?: Any, markOptions?: Any): Any {
      required(
        "Failed to execute 'mark' on 'Performance'",
        arguments.length,
        1,
      );
      const entry = new PerformanceMark(KEY);
      slots.set(entry, markSlot(markName, markOptions));
      return add(entry);
    }
    clearMarks(markName?: Any): void {
      clearOf('mark', markName);
    }
    measure(measureName?: Any, startOrOptions?: Any, endMark?: Any): Any {
      required(
        "Failed to execute 'measure' on 'Performance'",
        arguments.length,
        1,
      );
      const name = String(measureName);
      // `(DOMString or PerformanceMeasureOptions)`, a dictionary where
      // it is nothing or an object
      const isOptions =
        startOrOptions === undefined ||
        startOrOptions === null ||
        typeof startOrOptions === 'object' ||
        typeof startOrOptions === 'function';
      let options: Any = null;
      let startMark: Any;
      if (isOptions) {
        const dict = dictionary(startOrOptions, 'measure');
        // in order: detail, duration, end, start
        const detail = dict.detail;
        const duration = dict.duration;
        const end = dict.end;
        const start = dict.start;
        options = {
          detail,
          duration: duration === undefined ? undefined : timeStamp(duration),
          end: end === undefined ? undefined : startOrEnd(end),
          start: start === undefined ? undefined : startOrEnd(start),
        };
      } else {
        startMark = String(startOrOptions);
      }
      const end = endMark === undefined ? undefined : String(endMark);
      if (
        options &&
        (options.start !== undefined ||
          options.end !== undefined ||
          options.duration !== undefined ||
          options.detail !== undefined)
      ) {
        if (end !== undefined) {
          throw new TypeError(
            "Failed to execute 'measure' on 'Performance': If a non-empty PerformanceMeasureOptions object was passed, |end_mark| must not be passed.",
          );
        }
        if (options.start === undefined && options.end === undefined) {
          throw new TypeError(
            "Failed to execute 'measure' on 'Performance': If a non-empty PerformanceMeasureOptions object was passed, at least one of its 'start' or 'end' properties must be present.",
          );
        }
        if (
          options.start !== undefined &&
          options.duration !== undefined &&
          options.end !== undefined
        ) {
          throw new TypeError(
            "Failed to execute 'measure' on 'Performance': If a non-empty PerformanceMeasureOptions object was passed, it must not have all of its 'start', 'duration', and 'end' properties defined",
          );
        }
      }
      let endTime: number;
      if (end !== undefined) endTime = markTime(end);
      else if (options?.end !== undefined) endTime = markTime(options.end);
      else if (options?.start !== undefined && options.duration !== undefined) {
        endTime = markTime(options.start) + options.duration;
      } else endTime = D.now();
      let startTime: number;
      if (options?.start !== undefined) startTime = markTime(options.start);
      else if (options?.duration !== undefined && options.end !== undefined) {
        startTime = endTime - options.duration;
      } else if (startMark !== undefined) startTime = markTime(startMark);
      else startTime = 0;
      const detail = options?.detail;
      const entry = new PerformanceMeasure(KEY);
      slots.set(entry, {
        name,
        entryType: 'measure',
        startTime,
        duration: endTime - startTime,
        detail:
          detail === undefined || detail === null ? null : D.clone(detail),
      });
      return add(entry);
    }
    clearMeasures(measureName?: Any): void {
      clearOf('measure', measureName);
    }
    get onresourcetimingbufferfull(): Any {
      if (!(this instanceof Performance)) notOne();
      return D.getHandler(this, 'resourcetimingbufferfull');
    }
    set onresourcetimingbufferfull(value: Any) {
      if (!(this instanceof Performance)) notOne();
      D.setHandler(this, 'resourcetimingbufferfull', value);
    }
  }
  tag(Performance.prototype, 'Performance');
  // an IDL operation is enumerable, where a class's method is not
  for (const name of [
    'mark',
    'clearMarks',
    'measure',
    'clearMeasures',
    'clearResourceTimings',
    'setResourceTimingBufferSize',
    'onresourcetimingbufferfull',
  ]) {
    Object.defineProperty(Performance.prototype, name, { enumerable: true });
  }

  /** A response's `Server-Timing` metrics, as an entry hands them out:
   *  frozen, one `PerformanceServerTiming` a metric. */
  const serverTimings = (records: Any[] | null | undefined): Any =>
    Object.freeze(
      (records ?? []).map((m: Any) => {
        const one = new PerformanceServerTiming(KEY);
        slots.set(one, {
          name: String(m.name),
          duration: Number(m.duration) || 0,
          description: String(m.description ?? ''),
        });
        return one;
      }),
    );

  return {
    interfaces: {
      BackForwardCacheRestoration,
      InteractionContentfulPaint,
      PerformanceSoftNavigation,
      Performance,
      PerformanceEntry,
      PerformanceMark,
      PerformanceMeasure,
      PerformanceNavigationTiming,
      PerformanceTimingConfidence,
      NotRestoredReasons,
      NotRestoredReasonDetails,
      PerformancePaintTiming,
      VisibilityStateEntry,
      LargestContentfulPaint,
      PerformanceElementTiming,
      PerformanceContainerTiming,
      PerformanceLongTaskTiming,
      TaskAttributionTiming,
      PerformanceLongAnimationFrameTiming,
      PerformanceScriptTiming,
      LayoutShift,
      LayoutShiftAttribution,
      PerformanceEventTiming,
      PerformanceResourceTiming,
      PerformanceServerTiming,
    },
    internals: {
      makePerformance() {
        performanceObject = new Performance(KEY);
        return performanceObject;
      },
      buffer: () => primary,
      // one waiting for room is dropped until a full event's listener makes it
      dropped: () => dropped + secondary.length,
      serverTimings,
      navigation(record, kept) {
        const entry = new PerformanceNavigationTiming(KEY);
        record.entryType = 'navigation';
        record.notRestoredReasons = kept && notRestored(kept);
        // nothing here makes one document's times stand for less than
        // another's, and nothing is randomized
        record.confidence = slotted(PerformanceTimingConfidence, {
          randomizedTriggerRate: 0,
          value: 'high',
        });
        slots.set(entry, record);
        return entry;
      },
      made(record) {
        const entry = new PerformanceResourceTiming(KEY);
        const metrics = serverTimings(record.serverTiming as Any[]);
        slots.set(entry, {
          workerRouterEvaluationStart: 0,
          workerCacheLookupStart: 0,
          workerMatchedRouterSource: '',
          workerFinalRouterSource: '',
          ...record,
          entryType: 'resource',
          serverTiming: metrics,
        });
        return entry;
      },
      add(record) {
        const entry = this.made(record);
        addToBuffer(entry);
        D.queue(entry);
      },
      paint(name, paintTime) {
        const entry = new PerformancePaintTiming(KEY);
        slots.set(entry, {
          name,
          entryType: 'paint',
          startTime: paintTime,
          duration: 0,
          paintTime,
          presentationTime: null,
        });
        return entry;
      },
      interactionPaint(context, lcp, at) {
        const entry = new InteractionContentfulPaint(KEY);
        slots.set(entry, {
          name: '',
          entryType: 'interaction-contentful-paint',
          startTime: context.start,
          duration: at - context.start,
          largestContentfulPaint: lcp,
          interactionId: context.id,
          paintTime: at,
          presentationTime: null,
        });
        return entry;
      },
      softNavigation(context, at) {
        const entry = new PerformanceSoftNavigation(KEY);
        slots.set(entry, {
          name: context.url,
          entryType: 'soft-navigation',
          startTime: context.start,
          duration: at - context.start,
          context,
          navigationType: context.type,
          interactionId: context.id,
          paintTime: at,
          presentationTime: null,
        });
        return entry;
      },
      restoration(record) {
        const entry = new BackForwardCacheRestoration(KEY);
        slots.set(entry, {
          name: '',
          entryType: 'back-forward-cache-restoration',
          duration: 0,
          ...record,
        });
        return entry;
      },
      visibility(name, startTime) {
        const entry = new VisibilityStateEntry(KEY);
        slots.set(entry, {
          name,
          entryType: 'visibility-state',
          startTime,
          duration: 0,
        });
        return entry;
      },
      eventTiming(record) {
        const entry = new PerformanceEventTiming(KEY);
        slots.set(entry, { ...record, presentationTime: null });
        return entry;
      },
      elementTiming(record) {
        const entry = new PerformanceElementTiming(KEY);
        slots.set(entry, {
          ...record,
          entryType: 'element',
          startTime: record.renderTime,
          duration: 0,
          paintTime: record.renderTime,
          presentationTime: null,
        });
        return entry;
      },
      containerTiming(record) {
        const entry = new PerformanceContainerTiming(KEY);
        slots.set(entry, {
          ...record,
          name: '',
          entryType: 'container',
          duration: 0,
          renderTime: record.startTime,
          paintTime: record.startTime,
          presentationTime: null,
        });
        return entry;
      },
      longFrame(record, whose, window) {
        const scripts = record.scripts.map((one) => {
          const entry = new PerformanceScriptTiming(KEY);
          // a file starts at its first character, and where a function does
          // the runtime does not say
          const at = one.url ? 1 : -1;
          slots.set(entry, {
            name: 'script',
            entryType: 'script',
            startTime: one.start,
            duration: one.end - one.start + (one.extra ?? 0),
            invokerType: one.type,
            invoker: one.invoker,
            executionStart: one.execution,
            sourceURL: one.url,
            sourceFunctionName: one.fn,
            sourceCharPosition: one.url ? 0 : -1,
            sourceLine: at,
            sourceColumn: at,
            pauseDuration: one.pause,
            forcedStyleAndLayoutDuration: one.style + one.layout,
            forcedStyleDuration: one.style,
            forcedLayoutDuration: one.layout,
            window,
            windowAttribution: whose,
          });
          return entry;
        });
        const entry = new PerformanceLongAnimationFrameTiming(KEY);
        slots.set(entry, {
          name: 'long-animation-frame',
          entryType: 'long-animation-frame',
          startTime: record.start,
          duration: record.duration,
          renderStart: record.renderStart,
          styleAndLayoutStart: record.styleStart,
          styleDuration: record.style,
          layoutDuration: record.layout,
          blockingDuration: record.blocking,
          firstUIEventTimestamp: record.uiEvent,
          scripts: Object.freeze(scripts),
          paintTime: record.renderStart ? record.start + record.duration : 0,
          presentationTime: null,
        });
        return entry;
      },
      layoutShift({ sources, ...record }) {
        const entry = new LayoutShift(KEY);
        slots.set(entry, {
          ...record,
          name: '',
          entryType: 'layout-shift',
          duration: 0,
          sources: Object.freeze(
            sources.map((source) => {
              const made = new LayoutShiftAttribution(KEY);
              slots.set(made, source as Any);
              return made;
            }),
          ),
        });
        return entry;
      },
      longTask({ name, startTime, duration, ...container }) {
        const task = new TaskAttributionTiming(KEY);
        slots.set(task, {
          name: 'unknown',
          entryType: 'taskattribution',
          startTime: 0,
          duration: 0,
          ...container,
        });
        const entry = new PerformanceLongTaskTiming(KEY);
        slots.set(entry, {
          name,
          entryType: 'longtask',
          startTime,
          duration,
          attribution: Object.freeze([task]),
        });
        return entry;
      },
      largestPaint(record) {
        const entry = new LargestContentfulPaint(KEY);
        slots.set(entry, {
          name: '',
          entryType: 'largest-contentful-paint',
          startTime: record.paintTime,
          duration: 0,
          renderTime: record.paintTime,
          loadTime: record.loadTime,
          size: record.size,
          id: record.id,
          url: record.url,
          element: record.element,
          paintTime: record.paintTime,
          presentationTime: null,
        });
        return entry;
      },
    },
  };
}
