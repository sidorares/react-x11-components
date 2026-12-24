// The Web Speech API, in a page's realm: speech synthesis and recognition,
// neither of which reaches the machine.
//
// Synthesis speaks through nothing: there are no voices, and an utterance
// runs through the queue as one would — `start`, `pause` and `resume` as it
// is paused and resumed, `end` — with no sound, in tasks of its own. A first
// `speak()` with no user activation behind the page is refused with a
// `not-allowed` error, as Chromium refuses it.
//
// Recognition has no recognizer: `start()` ends in an `error` event, of
// `service-not-allowed`, and an `end`, and `available()` answers
// `unavailable` once its language tags are checked.
//
// Nothing crosses to the host.

/** What `installDom` hands this. */
export interface SpeechDeps {
  EventTarget: unknown;
  Event: unknown;
  DOMException: unknown;
  idlAttributes(Interface: unknown): void;
  handlerProperty(proto: unknown, type: string): void;
  /** Queue a task. */
  task(fn: () => void): void;
  /** Dispatch a trusted event. */
  fire(target: unknown, event: unknown): void;
  /** Whether the realm's document may use a policy-controlled feature. */
  allowed(feature: string): boolean;
  /** Whether the page has had the user's activation, now or before. */
  activated(): boolean;
  hasTransientActivation(): boolean;
  /** Milliseconds, on the realm's `performance.now()` clock. */
  now(): number;
}

/** What `installDom` has of this. */
export interface SpeechInternals {
  /** The interfaces of a window, secure or not. */
  interfaces(worker: boolean, secure: boolean): Record<string, unknown>;
  names: readonly string[];
  /** `window.speechSynthesis`, made once. */
  synthesis(): unknown;
}

export function installSpeech(deps: SpeechDeps): SpeechInternals {
  'use strict';
  type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
  const D: Any = deps;
  const EventTarget: Any = D.EventTarget;
  const Event: Any = D.Event;
  const DOMException: Any = D.DOMException;
  const P: Any = Promise;

  const isObject = (v: Any): boolean =>
    v !== null && (typeof v === 'object' || typeof v === 'function');
  const domString = (v: Any): string => {
    if (typeof v === 'symbol') {
      throw new TypeError('Cannot convert a Symbol value to a string');
    }
    return String(v);
  };
  /** `float` (Web IDL 3.2.5): a finite number, or a TypeError. */
  const float = (v: Any, what: string): number => {
    const n = Math.fround(Number(v));
    if (!Number.isFinite(n)) {
      throw new TypeError(`${what}The provided float value is non-finite.`);
    }
    return n;
  };
  const ulong = (v: Any): number => {
    const n = Number(v);
    if (!Number.isFinite(n)) return 0;
    const t = Math.trunc(n) % 2 ** 32;
    return t < 0 ? t + 2 ** 32 : t;
  };
  const dict = (v: Any, type: string, where: string): Any => {
    if (v === undefined || v === null) return {};
    if (!isObject(v)) {
      throw new TypeError(
        `${where}The provided value is not of type '${type}'.`,
      );
    }
    return v;
  };

  const slots = new WeakMap<object, Any>();
  const slot = (self: Any): Any => {
    const s = slots.get(self);
    if (!s) throw new TypeError('Illegal invocation');
    return s;
  };

  // --- recognition -------------------------------------------------------------------

  // constructible, as Chromium's is, though the IDL names no constructor
  class SpeechGrammar {
    constructor() {
      slots.set(this, { src: '', weight: 1 });
    }
    get src(): string {
      return slot(this).src;
    }
    set src(v: Any) {
      slot(this).src = domString(v);
    }
    get weight(): number {
      return slot(this).weight;
    }
    set weight(v: Any) {
      slot(this).weight = float(
        v,
        "Failed to set the 'weight' property on 'SpeechGrammar': ",
      );
    }
  }
  const makeGrammar = (src: string, weight: number): Any => {
    const g = Object.create(SpeechGrammar.prototype);
    slots.set(g, { src, weight });
    return g;
  };
  class SpeechGrammarList {
    constructor() {
      slots.set(this, { grammars: [] });
    }
    get length(): number {
      return slot(this).grammars.length;
    }
    item(index?: Any): Any {
      if (!arguments.length) {
        throw new TypeError(
          "Failed to execute 'item' on 'SpeechGrammarList': 1 argument required, but only 0 present.",
        );
      }
      return slot(this).grammars[ulong(index)] ?? null;
    }
    addFromUri(src?: Any): void {
      if (!arguments.length) {
        throw new TypeError(
          "Failed to execute 'addFromUri' on 'SpeechGrammarList': 1 argument required, but only 0 present.",
        );
      }
      const weight =
        arguments[1] === undefined
          ? 1
          : float(
              arguments[1],
              "Failed to execute 'addFromUri' on 'SpeechGrammarList': ",
            );
      slot(this).grammars.push(makeGrammar(domString(src), weight));
    }
    addFromString(string?: Any): void {
      if (!arguments.length) {
        throw new TypeError(
          "Failed to execute 'addFromString' on 'SpeechGrammarList': 1 argument required, but only 0 present.",
        );
      }
      const weight =
        arguments[1] === undefined
          ? 1
          : float(
              arguments[1],
              "Failed to execute 'addFromString' on 'SpeechGrammarList': ",
            );
      slot(this).grammars.push(
        makeGrammar(
          `data:application/xml,${encodeURIComponent(domString(string))}`,
          weight,
        ),
      );
    }
  }

  class SpeechRecognitionPhrase {
    constructor(phrase?: Any) {
      if (!arguments.length) {
        throw new TypeError(
          "Failed to construct 'SpeechRecognitionPhrase': 1 argument required, but only 0 present.",
        );
      }
      const boost =
        arguments[1] === undefined
          ? 1
          : float(
              arguments[1],
              "Failed to construct 'SpeechRecognitionPhrase': ",
            );
      const text = domString(phrase);
      if (!text) {
        throw new DOMException('The phrase must not be empty.', 'SyntaxError');
      }
      if (boost < 0 || boost > 10) {
        throw new DOMException(
          'The boost must be between 0 and 10.',
          'SyntaxError',
        );
      }
      slots.set(this, { phrase: text, boost });
    }
    get phrase(): string {
      return slot(this).phrase;
    }
    get boost(): number {
      return slot(this).boost;
    }
  }

  const ERROR_CODES = [
    'no-speech',
    'aborted',
    'audio-capture',
    'network',
    'not-allowed',
    'service-not-allowed',
    'language-not-supported',
    'phrases-not-supported',
  ];
  class SpeechRecognitionErrorEvent extends Event {
    constructor(type: Any, init: Any) {
      const where = "Failed to construct 'SpeechRecognitionErrorEvent': ";
      if (arguments.length < 2) {
        throw new TypeError(
          `${where}2 arguments required, but only ${arguments.length} present.`,
        );
      }
      const d = dict(init, 'SpeechRecognitionErrorEventInit', where);
      if (d.error === undefined) {
        throw new TypeError(
          `${where}Failed to read the 'error' property from 'SpeechRecognitionErrorEventInit': Required member is undefined.`,
        );
      }
      const error = domString(d.error);
      if (!ERROR_CODES.includes(error)) {
        throw new TypeError(
          `${where}The provided value '${error}' is not a valid enum value of type SpeechRecognitionErrorCode.`,
        );
      }
      super(type, init);
      slots.set(this, {
        error,
        message: d.message === undefined ? '' : domString(d.message),
      });
    }
    get error(): string {
      return slot(this).error;
    }
    get message(): string {
      return slot(this).message;
    }
  }
  class SpeechRecognitionAlternative {
    constructor() {
      throw new TypeError('Illegal constructor');
    }
    get transcript(): string {
      return slot(this).transcript;
    }
    get confidence(): number {
      return slot(this).confidence;
    }
  }
  class SpeechRecognitionResult {
    constructor() {
      throw new TypeError('Illegal constructor');
    }
    get length(): number {
      return slot(this).items.length;
    }
    item(index?: Any): Any {
      return slot(this).items[ulong(index)] ?? null;
    }
    get isFinal(): boolean {
      return slot(this).isFinal;
    }
    get speechStartTime(): number {
      return slot(this).start;
    }
    get speechEndTime(): number {
      return slot(this).end;
    }
  }
  class SpeechRecognitionResultList {
    constructor() {
      throw new TypeError('Illegal constructor');
    }
    get length(): number {
      return slot(this).items.length;
    }
    item(index?: Any): Any {
      return slot(this).items[ulong(index)] ?? null;
    }
  }
  class SpeechRecognitionEvent extends Event {
    constructor(type: Any, init: Any) {
      const where = "Failed to construct 'SpeechRecognitionEvent': ";
      if (arguments.length < 2) {
        throw new TypeError(
          `${where}2 arguments required, but only ${arguments.length} present.`,
        );
      }
      const d = dict(init, 'SpeechRecognitionEventInit', where);
      if (d.results === undefined) {
        throw new TypeError(
          `${where}Failed to read the 'results' property from 'SpeechRecognitionEventInit': Required member is undefined.`,
        );
      }
      if (
        !slots.has(d.results) ||
        !(d.results instanceof SpeechRecognitionResultList)
      ) {
        throw new TypeError(
          `${where}Failed to read the 'results' property from 'SpeechRecognitionEventInit': Failed to convert value to 'SpeechRecognitionResultList'.`,
        );
      }
      super(type, init);
      slots.set(this, {
        resultIndex: d.resultIndex === undefined ? 0 : ulong(d.resultIndex),
        results: d.results,
      });
    }
    get resultIndex(): number {
      return slot(this).resultIndex;
    }
    get results(): Any {
      return slot(this).results;
    }
  }

  /** A BCP 47 language tag, as `Intl` reads one. */
  const validTag = (tag: string): boolean => {
    if (!tag) return false;
    try {
      Intl.getCanonicalLocales(tag);
      return true;
    } catch {
      return false;
    }
  };
  /** `SpeechRecognitionOptions`, its tags checked. */
  const optionsOf = (options: Any, method: string): Any => {
    const where = `Failed to execute '${method}' on 'SpeechRecognition': `;
    const d = dict(options, 'SpeechRecognitionOptions', where);
    if (d.langs === undefined) {
      throw new TypeError(
        `${where}Failed to read the 'langs' property from 'SpeechRecognitionOptions': Required member is undefined.`,
      );
    }
    if (!isObject(d.langs) || typeof d.langs[Symbol.iterator] !== 'function') {
      throw new TypeError(
        `${where}The provided value cannot be converted to a sequence.`,
      );
    }
    const langs = [...d.langs].map(domString);
    return { langs, processLocally: !!d.processLocally };
  };

  class SpeechRecognition extends EventTarget {
    constructor() {
      super();
      slots.set(this, {
        grammars: new SpeechGrammarList(),
        lang: '',
        continuous: false,
        interimResults: false,
        unspokenPunctuation: false,
        maxAlternatives: 1,
        processLocally: false,
        phrases: [],
        started: false,
      });
    }
    get grammars(): Any {
      return slot(this).grammars;
    }
    set grammars(v: Any) {
      if (!(v instanceof SpeechGrammarList)) {
        throw new TypeError(
          "Failed to set the 'grammars' property on 'SpeechRecognition': Failed to convert value to 'SpeechGrammarList'.",
        );
      }
      slot(this).grammars = v;
    }
    get lang(): string {
      return slot(this).lang;
    }
    set lang(v: Any) {
      slot(this).lang = domString(v);
    }
    get continuous(): boolean {
      return slot(this).continuous;
    }
    set continuous(v: Any) {
      slot(this).continuous = !!v;
    }
    get interimResults(): boolean {
      return slot(this).interimResults;
    }
    set interimResults(v: Any) {
      slot(this).interimResults = !!v;
    }
    get unspokenPunctuation(): boolean {
      return slot(this).unspokenPunctuation;
    }
    set unspokenPunctuation(v: Any) {
      slot(this).unspokenPunctuation = !!v;
    }
    get maxAlternatives(): number {
      return slot(this).maxAlternatives;
    }
    set maxAlternatives(v: Any) {
      slot(this).maxAlternatives = ulong(v);
    }
    get processLocally(): boolean {
      return slot(this).processLocally;
    }
    set processLocally(v: Any) {
      slot(this).processLocally = !!v;
    }
    get phrases(): Any {
      return slot(this).phrases;
    }
    set phrases(v: Any) {
      if (!isObject(v) || typeof v[Symbol.iterator] !== 'function') {
        throw new TypeError(
          "Failed to set the 'phrases' property on 'SpeechRecognition': The provided value cannot be converted to a sequence.",
        );
      }
      const list = [...v];
      for (const p of list) {
        if (!(p instanceof SpeechRecognitionPhrase)) {
          throw new TypeError(
            "Failed to set the 'phrases' property on 'SpeechRecognition': Failed to convert value to 'SpeechRecognitionPhrase'.",
          );
        }
      }
      slot(this).phrases = list;
    }
    /** `start()` (Web Speech, 4.1): with no recognizer, its session ends in
     *  an error at once. */
    start(): void {
      const s = slot(this);
      if (s.started) {
        throw new DOMException(
          'recognition has already started.',
          'InvalidStateError',
        );
      }
      s.started = true;
      D.task(() => {
        if (!s.started) return;
        D.fire(
          this,
          new SpeechRecognitionErrorEvent('error', {
            error: 'service-not-allowed',
            message: 'No speech recognition service is available.',
          }),
        );
        s.started = false;
        D.fire(this, new Event('end'));
      });
    }
    stop(): void {
      slot(this);
    }
    abort(): void {
      const s = slot(this);
      if (!s.started) return;
      s.started = false;
      D.task(() => {
        D.fire(
          this,
          new SpeechRecognitionErrorEvent('error', { error: 'aborted' }),
        );
        D.fire(this, new Event('end'));
      });
    }
    /** `available()`: nothing is installed or can be, so `unavailable`,
     *  once every language tag is one. */
    static available(options?: Any): Any {
      try {
        const o = optionsOf(options, 'available');
        if (o.langs.some((l: string) => !validTag(l))) {
          return P.reject(
            new DOMException('Invalid language tag.', 'SyntaxError'),
          );
        }
        return P.resolve('unavailable');
      } catch (error) {
        return P.reject(error);
      }
    }
    /** `install()`: nothing can be installed. */
    static install(options?: Any): Any {
      try {
        const o = optionsOf(options, 'install');
        if (o.langs.some((l: string) => !validTag(l))) {
          return P.reject(
            new DOMException('Invalid language tag.', 'SyntaxError'),
          );
        }
        if (!D.allowed('install-on-device-speech-recognition')) {
          return P.reject(
            new DOMException(
              "The 'install-on-device-speech-recognition' feature is not allowed.",
              'NotAllowedError',
            ),
          );
        }
        return P.resolve(false);
      } catch (error) {
        return P.reject(error);
      }
    }
  }
  for (const type of [
    'audiostart',
    'soundstart',
    'speechstart',
    'speechend',
    'soundend',
    'audioend',
    'result',
    'nomatch',
    'error',
    'start',
    'end',
  ]) {
    D.handlerProperty(SpeechRecognition.prototype, type);
  }

  // --- synthesis ---------------------------------------------------------------------

  class SpeechSynthesisVoice {
    constructor() {
      throw new TypeError('Illegal constructor');
    }
    get voiceURI(): string {
      return slot(this).voiceURI;
    }
    get name(): string {
      return slot(this).name;
    }
    get lang(): string {
      return slot(this).lang;
    }
    get localService(): boolean {
      return slot(this).localService;
    }
    get default(): boolean {
      return slot(this).default;
    }
  }

  class SpeechSynthesisUtterance extends EventTarget {
    constructor() {
      super();
      const text = arguments[0];
      slots.set(this, {
        text: text === undefined ? '' : domString(text),
        lang: '',
        voice: null,
        volume: 1,
        rate: 1,
        pitch: 1,
      });
    }
    get text(): string {
      return slot(this).text;
    }
    set text(v: Any) {
      slot(this).text = domString(v);
    }
    get lang(): string {
      return slot(this).lang;
    }
    set lang(v: Any) {
      slot(this).lang = domString(v);
    }
    get voice(): Any {
      return slot(this).voice;
    }
    set voice(v: Any) {
      if (v !== null && !(v instanceof SpeechSynthesisVoice)) {
        throw new TypeError(
          "Failed to set the 'voice' property on 'SpeechSynthesisUtterance': Failed to convert value to 'SpeechSynthesisVoice'.",
        );
      }
      slot(this).voice = v;
    }
    get volume(): number {
      return slot(this).volume;
    }
    set volume(v: Any) {
      slot(this).volume = float(
        v,
        "Failed to set the 'volume' property on 'SpeechSynthesisUtterance': ",
      );
    }
    get rate(): number {
      return slot(this).rate;
    }
    set rate(v: Any) {
      slot(this).rate = float(
        v,
        "Failed to set the 'rate' property on 'SpeechSynthesisUtterance': ",
      );
    }
    get pitch(): number {
      return slot(this).pitch;
    }
    set pitch(v: Any) {
      slot(this).pitch = float(
        v,
        "Failed to set the 'pitch' property on 'SpeechSynthesisUtterance': ",
      );
    }
  }
  for (const type of [
    'start',
    'end',
    'error',
    'pause',
    'resume',
    'mark',
    'boundary',
  ]) {
    D.handlerProperty(SpeechSynthesisUtterance.prototype, type);
  }

  /** `SpeechSynthesisEventInit`'s members, read in Web IDL's order. */
  const synthesisInit = (init: Any, where: string, error: boolean): Any => {
    const type = error
      ? 'SpeechSynthesisErrorEventInit'
      : 'SpeechSynthesisEventInit';
    const d = dict(init, type, where);
    const charIndex = d.charIndex === undefined ? 0 : ulong(d.charIndex);
    const charLength = d.charLength === undefined ? 0 : ulong(d.charLength);
    const elapsedTime =
      d.elapsedTime === undefined ? 0 : float(d.elapsedTime, where);
    const name = d.name === undefined ? '' : domString(d.name);
    if (d.utterance === undefined) {
      throw new TypeError(
        `${where}Failed to read the 'utterance' property from '${type}': Required member is undefined.`,
      );
    }
    if (!(d.utterance instanceof SpeechSynthesisUtterance)) {
      throw new TypeError(
        `${where}Failed to read the 'utterance' property from '${type}': Failed to convert value to 'SpeechSynthesisUtterance'.`,
      );
    }
    let code: string | undefined;
    if (error) {
      if (d.error === undefined) {
        throw new TypeError(
          `${where}Failed to read the 'error' property from '${type}': Required member is undefined.`,
        );
      }
      code = domString(d.error);
      if (!SYNTHESIS_ERRORS.includes(code)) {
        throw new TypeError(
          `${where}The provided value '${code}' is not a valid enum value of type SpeechSynthesisErrorCode.`,
        );
      }
    }
    return {
      utterance: d.utterance,
      charIndex,
      charLength,
      elapsedTime,
      name,
      error: code,
    };
  };
  const SYNTHESIS_ERRORS = [
    'canceled',
    'interrupted',
    'audio-busy',
    'audio-hardware',
    'network',
    'synthesis-unavailable',
    'synthesis-failed',
    'language-unavailable',
    'voice-unavailable',
    'text-too-long',
    'invalid-argument',
    'not-allowed',
  ];
  class SpeechSynthesisEvent extends Event {
    constructor(type: Any, init: Any) {
      const where = `Failed to construct '${new.target === SpeechSynthesisErrorEvent ? 'SpeechSynthesisErrorEvent' : 'SpeechSynthesisEvent'}': `;
      if (arguments.length < 2) {
        throw new TypeError(
          `${where}2 arguments required, but only ${arguments.length} present.`,
        );
      }
      const values = synthesisInit(
        init,
        where,
        new.target === SpeechSynthesisErrorEvent,
      );
      super(type, init);
      slots.set(this, values);
    }
    get utterance(): Any {
      return slot(this).utterance;
    }
    get charIndex(): number {
      return slot(this).charIndex;
    }
    get charLength(): number {
      return slot(this).charLength;
    }
    get elapsedTime(): number {
      return slot(this).elapsedTime;
    }
    get name(): string {
      return slot(this).name;
    }
  }
  class SpeechSynthesisErrorEvent extends SpeechSynthesisEvent {
    // its own, so that its length is 2
    constructor(type: Any, init: Any) {
      super(type, init);
    }
    get error(): string {
      return slot(this).error;
    }
  }

  /** The utterance queue (Web Speech, 5.2), spoken through nothing. */
  let makingSynthesis = false;
  class SpeechSynthesis extends EventTarget {
    constructor() {
      if (!makingSynthesis) throw new TypeError('Illegal constructor');
      super();
    }
    get pending(): boolean {
      const s = slot(this);
      return s.queue.length > (s.current ? 1 : 0);
    }
    get speaking(): boolean {
      return !!slot(this).current;
    }
    get paused(): boolean {
      return slot(this).paused;
    }
    speak(utterance?: Any): void {
      const s = slot(this);
      if (!(utterance instanceof SpeechSynthesisUtterance)) {
        throw new TypeError(
          "Failed to execute 'speak' on 'SpeechSynthesis': parameter 1 is not of type 'SpeechSynthesisUtterance'.",
        );
      }
      // a first speak() needs the user's activation, as Chromium has it
      if (!D.activated() && !D.hasTransientActivation()) {
        D.task(() => tell(utterance, 'error', 'not-allowed'));
        return;
      }
      s.queue.push(utterance);
      if (!s.current && !s.paused) next(this);
    }
    cancel(): void {
      const s = slot(this);
      const queue = s.queue;
      s.queue = [];
      const current = s.current;
      s.current = null;
      for (const u of queue) {
        if (u !== current) D.task(() => tell(u, 'error', 'canceled'));
      }
      if (current) D.task(() => tell(current, 'error', 'interrupted'));
    }
    pause(): void {
      const s = slot(this);
      if (s.paused || s.pausing) return;
      s.pausing = true;
      D.task(() => {
        s.pausing = false;
        s.paused = true;
        if (s.current) tell(s.current, 'pause');
      });
    }
    resume(): void {
      const s = slot(this);
      if (!s.paused) return;
      D.task(() => {
        s.paused = false;
        if (s.current) {
          tell(s.current, 'resume');
          if (s.endOwed) {
            s.endOwed = false;
            finish(this);
          }
        } else if (s.queue.length) next(this);
      });
    }
    getVoices(): Any[] {
      slot(this);
      return [];
    }
  }
  D.handlerProperty(SpeechSynthesis.prototype, 'voiceschanged');

  /** Tell an utterance one of its events, at the time it was spoken. */
  const tell = (utterance: Any, type: string, error?: string): void => {
    const init: Any = {
      utterance,
      charIndex: 0,
      elapsedTime: 0,
    };
    let event: Any;
    if (error) {
      init.error = error;
      event = new SpeechSynthesisErrorEvent(type, init);
    } else event = new SpeechSynthesisEvent(type, init);
    D.fire(utterance, event);
  };
  /** Speak the next utterance: `start` in a task, and `end` in the one after,
   *  unless it was paused between, which holds the end until it resumes. */
  const next = (synth: Any): void => {
    const s = slot(synth);
    const u = s.queue[0];
    if (!u) return;
    s.current = u;
    D.task(() => {
      if (s.current !== u) return;
      tell(u, 'start');
      D.task(() => {
        if (s.current !== u) return;
        if (s.paused || s.pausing) {
          s.endOwed = true;
          return;
        }
        finish(synth);
      });
    });
  };
  const finish = (synth: Any): void => {
    const s = slot(synth);
    const u = s.current;
    s.current = null;
    s.queue.shift();
    if (u) tell(u, 'end');
    if (!s.paused && s.queue.length) next(synth);
  };

  let synthesis: Any = null;

  const secureOnly = new Map<string, Any>([
    ['SpeechRecognition', SpeechRecognition],
    ['SpeechRecognitionErrorEvent', SpeechRecognitionErrorEvent],
    ['SpeechRecognitionAlternative', SpeechRecognitionAlternative],
    ['SpeechRecognitionResult', SpeechRecognitionResult],
    ['SpeechRecognitionResultList', SpeechRecognitionResultList],
    ['SpeechRecognitionEvent', SpeechRecognitionEvent],
    ['SpeechRecognitionPhrase', SpeechRecognitionPhrase],
  ]);
  const everywhere = new Map<string, Any>([
    ['SpeechGrammar', SpeechGrammar],
    ['SpeechGrammarList', SpeechGrammarList],
    ['SpeechSynthesis', SpeechSynthesis],
    ['SpeechSynthesisUtterance', SpeechSynthesisUtterance],
    ['SpeechSynthesisEvent', SpeechSynthesisEvent],
    ['SpeechSynthesisErrorEvent', SpeechSynthesisErrorEvent],
    ['SpeechSynthesisVoice', SpeechSynthesisVoice],
  ]);
  for (const Kind of [...secureOnly.values(), ...everywhere.values()]) {
    D.idlAttributes(Kind);
    Object.defineProperty(Kind.prototype, Symbol.toStringTag, {
      value: Kind.name,
      configurable: true,
    });
    for (const target of [Kind.prototype, Kind]) {
      for (const key of Object.getOwnPropertyNames(target)) {
        if (['constructor', 'prototype', 'length', 'name'].includes(key))
          continue;
        if (key.startsWith('_')) continue;
        const d = Object.getOwnPropertyDescriptor(target, key)!;
        Object.defineProperty(target, key, { ...d, enumerable: true });
      }
    }
  }

  return {
    names: [...secureOnly.keys(), ...everywhere.keys()],
    interfaces(worker: boolean, secure: boolean): Record<string, unknown> {
      const out: Record<string, unknown> = {};
      if (worker) return out;
      for (const [name, Kind] of everywhere) out[name] = Kind;
      if (secure) for (const [name, Kind] of secureOnly) out[name] = Kind;
      return out;
    },
    synthesis(): unknown {
      if (!synthesis) {
        makingSynthesis = true;
        try {
          synthesis = new SpeechSynthesis();
        } finally {
          makingSynthesis = false;
        }
        slots.set(synthesis, {
          queue: [],
          current: null,
          paused: false,
          pausing: false,
          endOwed: false,
        });
      }
      return synthesis;
    },
  };
}
