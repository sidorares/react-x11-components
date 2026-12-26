// Shared memory that crosses realms and threads: a `SharedArrayBuffer`, and a
// shared `WebAssembly.Memory`, each made again where it lands as a new object
// over the same memory (HTML 2.7.3 and 2.7.4; WebAssembly JS API, 4.2).
//
// A message between realms is text, and text cannot carry memory. So what a
// message holds of it crosses as a token, and the value waits here, on the
// host, for the realm the message is read in. Where the message goes to
// another thread, the values its tokens name go beside it (`besideText`), and
// wait there (`arrived`).
//
// Nothing here decides who may share: a realm is asked for its agent cluster
// first (`EngineOptions.sharedMemory`), and one whose cluster is not
// "concrete" (HTML 7.1.2.1) has none, so it can neither leave a value here nor
// take one. What a value was left by is kept with it, and only a realm of that
// cluster takes it, whatever text it was handed.
import { nodeModule } from './platform.js';
import type {
  MessagePortLike,
  UtilModule,
  VmContext,
  WorkerThreadsModule,
} from './platform.js';

const { types } = await nodeModule<UtilModule>('util');
const threads = await nodeModule<WorkerThreadsModule>('worker_threads');
const { randomBytes } = await nodeModule<{
  randomBytes(size: number): { toString(encoding: 'hex'): string };
}>('crypto');

/**
 * Whether this runtime can make shared memory again in a page's realm: by a
 * port moved into the realm's context, whose messages are that realm's
 * objects from the start. Bun 1.4 has no such port, so its realms are at most
 * "logical", and no host's grant changes that.
 */
export const SHARES_MEMORY: boolean = (() => {
  if (typeof threads.moveMessagePortToContext !== 'function') return false;
  if ((globalThis as { Bun?: unknown }).Bun !== undefined) return false;
  return true;
})();

/** A value on its way: what it is, the agent cluster it was left by, and how
 *  many messages are on their way with it — or, where `kept`, any number,
 *  a `BroadcastChannel`'s. */
interface Waiting {
  value: object;
  cluster: string;
  messages: number;
  kept: boolean;
}

/** What crosses to another thread beside a message's text. */
export type Beside = [token: string, value: object, cluster: string][];

const waiting = new Map<string, Waiting>();
/** The token a value has while it waits, so one posted over and over is one
 *  entry. */
const tokens = new WeakMap<object, string>();
/** Values wait only until their message is read, and one whose message never
 *  is — its realm gone, its channel closed — is let go of as this many more
 *  have come after it. */
const MOST = 1024;
/** What a token starts with: this thread's own, and no page's to guess. */
const MARK = 'shared-memory:';
const PREFIX = `${MARK}${randomBytes(16).toString('hex')}:`;
const TOKEN = /shared-memory:[0-9a-f]{32}:\d+/g;
let count = 0;

const letGo = (token: string, at: Waiting): void => {
  waiting.delete(token);
  if (tokens.get(at.value) === token) tokens.delete(at.value);
};

const wait = (token: string, at: Waiting): void => {
  waiting.set(token, at);
  if (waiting.size <= MOST) return;
  const [first, oldest] = waiting.entries().next().value!;
  letGo(first, oldest);
};

/** `WebAssembly.Memory.prototype`'s `buffer`, the host's own, which reads any
 *  realm's. Asked of a memory that is not shared it could make the buffer the
 *  page has yet to read, in the host's realm, so only one that is is asked. */
const memoryBuffer = (
  globalThis as {
    WebAssembly?: { Memory: { prototype: object } };
  }
).WebAssembly
  ? Object.getOwnPropertyDescriptor(
      (
        globalThis as unknown as {
          WebAssembly: { Memory: { prototype: object } };
        }
      ).WebAssembly.Memory.prototype,
      'buffer',
    )?.get
  : undefined;

/** Whether what a message came to is a memory, by the getter that refuses
 *  everything else. */
const isMemory = (value: object): boolean => {
  if (!memoryBuffer) return false;
  try {
    return types.isSharedArrayBuffer(Reflect.apply(memoryBuffer, value, []));
  } catch {
    return false;
  }
};

/** One message more is on its way with `value`: the token it crosses as. */
export function leave(value: object, cluster: string, kept: boolean): string {
  const had = tokens.get(value);
  const at = had === undefined ? undefined : waiting.get(had);
  if (had !== undefined && at && at.cluster === cluster) {
    at.messages += 1;
    at.kept ||= kept;
    return had;
  }
  const token = `${PREFIX}${++count}`;
  tokens.set(value, token);
  wait(token, { value, cluster, messages: 1, kept });
  return token;
}

/** What a token names, for a realm of `cluster` to make again: null for
 *  another cluster's, and where nothing waits under it. */
export function collect(token: string, cluster: string | null): object | null {
  const at = waiting.get(token);
  if (!at) return null;
  if (!at.kept) {
    at.messages -= 1;
    if (at.messages <= 0) letGo(token, at);
  }
  return cluster !== null && at.cluster === cluster ? at.value : null;
}

/** What a text's tokens name, to be posted to another thread beside it:
 *  undefined for the text of nearly every message, which has none. */
export function besideText(text: string): Beside | undefined {
  if (!waiting.size || !text.includes(MARK)) return undefined;
  const out: Beside = [];
  for (const token of new Set(text.match(TOKEN) ?? [])) {
    const at = waiting.get(token);
    if (!at) continue;
    out.push([token, at.value, at.cluster]);
    if (at.kept) continue;
    at.messages -= 1;
    if (at.messages <= 0) letGo(token, at);
  }
  return out.length ? out : undefined;
}

/** What came beside a message's text from another thread, until a realm of
 *  this one reads the message. */
export function arrived(beside: Beside | undefined, kept = false): void {
  for (const [token, value, cluster] of beside ?? []) {
    const at = waiting.get(token);
    if (at) {
      at.messages += 1;
      at.kept ||= kept;
    } else wait(token, { value, cluster, messages: 1, kept });
  }
}

/** How many values wait, for a test. */
export function memoryWaiting(): number {
  return waiting.size;
}

/**
 * What makes shared memory again in one realm: a port moved into its context,
 * whose messages the runtime makes there. So what comes of it was never the
 * host's, and reaches nothing of it.
 */
export class RealmMemory {
  private _ports: { to: MessagePortLike; from: MessagePortLike } | null = null;

  constructor(private readonly _context: VmContext) {}

  /**
   * A new object of the realm's over the memory of `value`, a
   * `SharedArrayBuffer` of any realm's or, where `memory`, a shared
   * `WebAssembly.Memory`: null for anything that is not one. The runtime has
   * no test for a `Memory`, and one that is not shared may not be asked for
   * its buffer (`memoryBuffer`), so it is told by its message: the runtime
   * throws for one that is not shared, and what comes of anything else is
   * asked, which no page has seen.
   */
  again(value: unknown, memory: boolean): object | null {
    if (typeof value !== 'object' || !value || types.isProxy(value)) {
      return null;
    }
    if (!memory && !types.isSharedArrayBuffer(value)) return null;
    this._ports ??= this._open();
    const { to, from } = this._ports;
    try {
      to.postMessage(value);
    } catch {
      return null;
    }
    const got = threads.receiveMessageOnPort(from)?.message;
    if (typeof got !== 'object' || !got) return null;
    return !memory || isMemory(got) ? got : null;
  }

  /** Whether each `WebAssembly.Memory` asked about is shared, and the
   *  buffer this realm has for each buffer of a shared one. */
  private readonly _shares = new WeakMap<object, boolean>();
  private readonly _buffers = new WeakMap<object, object>();

  /**
   * The `buffer` of a shared `WebAssembly.Memory`, as an object of this
   * realm's whichever realm the runtime made it in, and the same one until
   * the memory grows: null for a memory that is not shared, whose own getter
   * answers, and for anything else, which that getter refuses.
   */
  bufferOf(memory: unknown): object | null {
    if (typeof memory !== 'object' || !memory || !memoryBuffer) return null;
    let shares = this._shares.get(memory);
    if (shares === undefined) {
      shares = this.again(memory, true) !== null;
      this._shares.set(memory, shares);
    }
    if (!shares) return null;
    const own = Reflect.apply(memoryBuffer, memory, []) as object;
    let mine = this._buffers.get(own);
    if (!mine) {
      const again = this.again(own, false);
      if (!again) throw new Error('A shared memory has no buffer to share.');
      // frozen, as a shared memory's is (WebAssembly JS API, 5.3)
      mine = Object.freeze(again);
      this._buffers.set(own, mine);
    }
    return mine;
  }

  private _open(): { to: MessagePortLike; from: MessagePortLike } {
    const { port1, port2 } = new threads.MessageChannel();
    port1.unref?.();
    return {
      to: port1,
      from: threads.moveMessagePortToContext!(port2, this._context),
    };
  }

  dispose(): void {
    this._ports?.to.close();
    this._ports = null;
  }
}
