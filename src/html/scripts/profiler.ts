// A page's `Profiler` (JS Self-Profiling): its own thread's JavaScript,
// sampled by the runtime, and cut to what the page may know of it.
//
// The samples are `node:inspector`'s, through a session inside the process:
// no port is opened, and each ask is answered before it returns. The runtime
// samples the thread, so what it hands over has every frame on the stack: the
// host's modules by their paths, the facade's, and those of every other realm
// of the process, another origin's among them. **Nothing of those may reach
// the page**, a name or a position as little as a path, so a frame is kept
// only where its script is known to be the page's, and dropped for anything
// this cannot say:
//
//   - **Whose a script is, its context says, and never its URL**, which two
//     origins may share. The runtime lists its scripts with the context each
//     ran in, and the realm's own is the one a script of this module's ran in
//     (`engine:profiled-…`). That stands on V8's compilation cache being off,
//     as `engine.ts` has it: with it on, one text at one URL in two realms is
//     one script, and one realm's frames read as the other's.
//   - **What it is called is what the host compiled it as** (`embedderName`),
//     never what its `//# sourceURL` claims: nothing of the facade's is the
//     page's, and a script of another origin's that ran with no CORS is not
//     either (`muted`), whatever either says of itself.
//   - **What a page evaluated has no name of its own**, and once such a
//     script has run in the realm nobody can say whose it is, so it goes too.
//   - **A built-in is a name alone**, and only straight above a kept frame.
//
// A sample none of whose frames is kept has no stack, which says that the
// thread was busy or idle and not which.
//
// Bun's inspector lists its scripts only through a port, so nothing there
// says whose a frame is, and a page on it has no profiler.
import { builtinModule, isBun } from './platform.js';
import type { ClearTimeout, SetTimeout } from './platform.js';

declare const performance: { now(): number };
declare const setTimeout: SetTimeout;
declare const clearTimeout: ClearTimeout;

interface Session {
  connect(): void;
  disconnect(): void;
  post(
    method: string,
    params: object,
    answered?: (error: unknown, result: unknown) => void,
  ): void;
  on(
    event: 'Debugger.scriptParsed',
    listener: (message: { params: ScriptParsed }) => void,
  ): void;
}
interface ScriptParsed {
  scriptId: string;
  executionContextId: number;
  url: string;
  embedderName?: string;
}
interface ProfileNode {
  id: number;
  callFrame: {
    functionName: string;
    scriptId: string;
    lineNumber: number;
    columnNumber: number;
  };
  children?: number[];
}
interface Profile {
  nodes: ProfileNode[];
  startTime: number;
  samples?: number[];
  timeDeltas?: number[];
}

/** What a profiler asks of the realm it is of (`ScriptEngine.profiled`). */
export interface ProfiledRealm {
  /** Runs a script of no effect in the realm under a name, and answers what
   *  keeps the runtime from collecting it. */
  mark(name: string): unknown;
  /** Whether a script of this name ran with its errors muted. */
  muted(name: string): boolean;
  /** Whether any did. */
  ranMuted(): boolean;
}

export interface ProfilerTrace {
  resources: string[];
  frames: {
    name: string;
    resourceId?: number;
    line?: number;
    column?: number;
  }[];
  stacks: { parentId?: number; frameId: number }[];
  /** With the host's clock for the time of each. */
  samples: { timestamp: number; stackId?: number; marker?: string }[];
}

/** The least time between two samples, in ms, as Chrome has it. */
const LEAST_INTERVAL = 10;
/** The most samples a trace holds, whatever the page says of its buffer. */
const MOST_SAMPLES = 60_000;
/** The most profilers the process runs at once. */
const MOST_PROFILERS = 8;
let running = 0;
let marks = 0;

/** What the host compiles of its own into a realm. */
const HOSTS = /^(engine:|node:|evalmachine\.)/;
/** A script that came from somewhere, which is a resource of the trace. */
const RESOURCE = /^(https?|file|blob|data|about):/i;

export class RealmProfiler {
  /** The time between two samples, in ms. */
  readonly interval: number;
  private readonly _session: Session;
  private readonly _most: number;
  private readonly _from: number;
  private readonly _name: string;
  private readonly _mark: unknown;
  private _timer: unknown = null;
  private _trace: ProfilerTrace | null = null;

  /** A profiler of a realm, under way; null where there can be none. */
  static start(
    realm: ProfiledRealm,
    interval: number,
    most: number,
    full: () => void,
  ): RealmProfiler | null {
    if (isBun() || running >= MOST_PROFILERS) return null;
    const inspector = builtinModule<{ Session?: new () => Session } | null>(
      'inspector',
    );
    return inspector?.Session
      ? new RealmProfiler(
          realm,
          new inspector.Session(),
          Math.max(LEAST_INTERVAL, interval),
          Math.min(most, MOST_SAMPLES),
          full,
        )
      : null;
  }

  private constructor(
    private readonly _realm: ProfiledRealm,
    session: Session,
    interval: number,
    most: number,
    full: () => void,
  ) {
    this._session = session;
    this.interval = interval;
    this._most = most;
    this._name = `engine:profiled-${(marks += 1)}`;
    this._mark = _realm.mark(this._name);
    session.connect();
    session.post('Profiler.enable', {});
    session.post('Profiler.setSamplingInterval', {
      interval: Math.round(interval * 1000),
    });
    this._from = performance.now();
    session.post('Profiler.start', {});
    running += 1;
    // it is full once there has been time for one more sample than it holds
    this._timer = setTimeout(
      () => {
        this._timer = null;
        this._end();
        full();
      },
      interval * (most + 1),
    );
    (this._timer as { unref?(): void }).unref?.();
  }

  /** What it sampled, until now or until its buffer was full. */
  stop(): ProfilerTrace {
    return this._end();
  }

  private _end(): ProfilerTrace {
    if (this._trace) return this._trace;
    if (this._timer) clearTimeout(this._timer);
    running -= 1;
    const until = performance.now();
    let profile: Profile | null = null;
    this._session.post('Profiler.stop', {}, (error, result) => {
      if (!error) profile = (result as { profile: Profile }).profile;
    });
    const scripts = new Map<string, ScriptParsed>();
    let own: number | null = null;
    this._session.on('Debugger.scriptParsed', ({ params }) => {
      scripts.set(params.scriptId, params);
      if (params.embedderName === this._name) own = params.executionContextId;
    });
    this._session.post('Debugger.enable', {});
    this._session.disconnect();
    void this._mark;
    return (this._trace = this._cut(profile, scripts, own, until));
  }

  /** A script's name where the page may know of it, '' for one it may know
   *  the functions of alone, and null for any other. */
  private _nameOf(
    script: ScriptParsed | undefined,
    own: number | null,
  ): string | null {
    if (!script || own === null || script.executionContextId !== own) {
      return null;
    }
    const name = script.embedderName;
    // a runtime that does not say what it was compiled as says nothing
    if (name === undefined || HOSTS.test(name) || HOSTS.test(script.url)) {
      return null;
    }
    if (RESOURCE.test(name)) return this._realm.muted(name) ? null : name;
    return this._realm.ranMuted() ? null : '';
  }

  private _cut(
    profile: Profile | null,
    scripts: Map<string, ScriptParsed>,
    own: number | null,
    until: number,
  ): ProfilerTrace {
    const trace: ProfilerTrace = {
      resources: [],
      frames: [],
      stacks: [],
      samples: [],
    };
    if (!profile) return trace;
    /** The place of a thing in a table, put there the first time. */
    const placed = <T>(table: T[], places: Map<string, number>, thing: T) => {
      const key = JSON.stringify(thing);
      let at = places.get(key);
      if (at === undefined) places.set(key, (at = table.push(thing) - 1));
      return at;
    };
    const resources = new Map<string, number>();
    const frames = new Map<string, number>();
    const stacks = new Map<string, number>();
    const nodes = new Map(profile.nodes.map((node) => [node.id, node]));
    /** The stack each node is, of what was kept, and the collector's. */
    const stackOf = new Map<number, number | undefined>();
    const collecting = new Set<number>();
    const walk: [ProfileNode, number | undefined, boolean][] = profile.nodes
      .slice(0, 1)
      .map((root) => [root, undefined, false]);
    for (let next = walk.pop(); next; next = walk.pop()) {
      const [node, parentId, above] = next;
      const { functionName, scriptId, lineNumber, columnNumber } =
        node.callFrame;
      if (functionName === '(garbage collector)') collecting.add(node.id);
      const script = scripts.get(scriptId);
      // the built-in a page's function called, where no script is named
      const builtin = above && scriptId === '0' && /^[^(]/.test(functionName);
      const name = this._nameOf(script, own);
      let stackId = parentId;
      if (builtin || name !== null) {
        const frame: ProfilerTrace['frames'][number] = { name: functionName };
        if (name) {
          frame.resourceId = placed(trace.resources, resources, name);
        }
        if (name !== null && lineNumber >= 0) {
          frame.line = lineNumber + 1;
          frame.column = columnNumber + 1;
        }
        stackId = placed(trace.stacks, stacks, {
          ...(parentId !== undefined && { parentId }),
          frameId: placed(trace.frames, frames, frame),
        });
      }
      stackOf.set(node.id, stackId);
      for (const child of node.children ?? []) {
        walk.push([nodes.get(child)!, stackId, builtin || name !== null]);
      }
    }
    // the runtime's clock starts elsewhere, and at one rate with the host's
    let elapsed = 0;
    const taken = (profile.samples ?? []).map((id, i) => {
      elapsed += (profile.timeDeltas?.[i] ?? 0) / 1000;
      return { id, elapsed };
    });
    // and its samples come from two queues, so one may be listed after a
    // later one, by a delta of less than nothing
    taken.sort((a, b) => a.elapsed - b.elapsed);
    for (const { id, elapsed } of taken.slice(0, this._most)) {
      const stackId = stackOf.get(id);
      const marker = collecting.has(id)
        ? 'gc'
        : stackId !== undefined
          ? 'script'
          : null;
      trace.samples.push({
        timestamp: Math.min(until, Math.max(this._from, this._from + elapsed)),
        ...(stackId !== undefined && { stackId }),
        ...(marker && { marker }),
      });
    }
    return trace;
  }
}
