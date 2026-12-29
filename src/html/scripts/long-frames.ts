// <Html scripts> — Long Animation Frames: what a document's tasks since its
// last rendering update ran and how long they took, up to the end of the
// next update or of a task that asked for none. A realm has one of these
// only once a page observes `long-animation-frame` (`ScriptRunner.noteFrames`),
// and the facade notes no callback before then.

/** A script the page was entered by, as the page is told of it. */
export interface ScriptNote {
  /** An `invokerType`. */
  type: string;
  invoker: string;
  start: number;
  end: number;
  /** When it began to run, after it was compiled. */
  execution: number;
  /** '' where nothing says which file it is in: the runtime tells no
   *  function's. */
  url: string;
  /** Its function's name; '' for none, or for one a page may not read. */
  fn: string;
  /** Microtasks of a rendering update's, which run once the rest of it has:
   *  time of the last callback's, and not next to it. */
  extra?: number;
}

export interface LongFrame {
  start: number;
  duration: number;
  /** 0 where the frame ended with a task and drew nothing. */
  renderStart: number;
  styleStart: number;
  style: number;
  layout: number;
  blocking: number;
  uiEvent: number;
  scripts: (ScriptNote & { style: number; layout: number; pause: number })[];
}

/** The least a frame takes to be told of, and a script in it. */
const LONG_FRAME_MS = 50;
const SCRIPT_MS = 5;
/** What is kept of a frame that never ends, one whose page is not drawn. */
const MOST = 1000;

export class LongFrames {
  private _from = -1;
  private _tasks: number[] = [];
  private _notes: ScriptNote[] = [];
  /** The first of the notes that the task under way made. */
  private _taskNotes = 0;
  private _work: [from: number, style: number, layout: number][] = [];
  private _pauses: [from: number, took: number][] = [];
  private _owed = false;
  private _next = false;
  private _render = 0;
  private _style = 0;
  /** When the update's callbacks were through, in the task that ends it. */
  private _done = 0;
  private _rendering = false;
  private _uiEvent = 0;
  private _rejects = false;

  constructor(private readonly _tell: (frame: LongFrame) => void) {}

  /** A script ran. One inside another is that one's time, and one that began
   *  before anything was noted (`start` -1) began with its task (`task`). */
  note(note: ScriptNote): void {
    while (
      this._notes.length > this._taskNotes &&
      this._notes[this._notes.length - 1].start >= note.start
    ) {
      this._notes.pop();
    }
    this._notes.push(note);
  }

  /** The view styled and laid out, for a script or for the update. */
  worked(from: number, style: number, layout: number): void {
    this._work.push([from, style, layout]);
  }

  paused(from: number, took: number): void {
    this._pauses.push([from, took]);
  }

  /** The task under way rejects a promise of the page's, where it would
   *  resolve one. */
  rejects(): void {
    this._rejects = true;
  }

  /** What the page's realm says as it happens: a rendering update asked
   *  for, begun, come to its style and layout, and over; the time of a
   *  user's event. */
  at(what: string, time: number): void {
    if (what === 'owed') {
      // one asked for as an update ends is the next frame's
      if (this._done) this._next = true;
      else this._owed = true;
    } else if (what === 'render') {
      this._render ||= time;
      this._rendering = true;
    } else if (what === 'style') {
      this._style = time;
      this._rendering = true;
    } else if (what === 'done') this._done = time;
    else if (what === 'event') this._uiEvent ||= time;
  }

  /** A task of the realm's ended. */
  task(from: number, took: number): void {
    const end = from + took;
    const last =
      this._notes.length > this._taskNotes
        ? this._notes[this._notes.length - 1]
        : null;
    const first = this._notes[this._taskNotes];
    if (first?.start === -1) first.start = first.execution = from;
    if (this._from < 0) {
      this._from = Math.min(from, this._notes[0]?.start ?? from);
    }
    if (last) {
      // its microtasks, which run as the task ends
      if (this._done) last.extra = end - this._done;
      else if (!this._rendering) last.end = end;
    } else if (took >= SCRIPT_MS && !this._rendering) {
      // nothing called back: what ran is the reactions of a promise
      this._notes.push({
        type: this._rejects ? 'reject-promise' : 'resolve-promise',
        invoker: this._rejects ? 'Promise.catch' : 'Promise.then',
        start: from,
        end,
        execution: from,
        url: '',
        fn: '',
      });
    }
    const rendered = this._done > 0;
    if (!this._rendering) this._tasks.push(took);
    this._rejects = false;
    this._rendering = false;
    this._done = 0;
    if (rendered || !this._owed) this._close(end, rendered);
    else {
      // what is too short to be told of is not kept for a frame to come
      this._notes = this._notes.filter((n) => tookOf(n) >= SCRIPT_MS);
      if (this._tasks.length > MOST) this._reset();
    }
    this._taskNotes = this._notes.length;
  }

  private _reset(): void {
    this._from = -1;
    this._tasks = [];
    this._notes = [];
    this._work = [];
    this._pauses = [];
    this._render = this._style = this._uiEvent = 0;
    this._owed = this._next;
    this._next = false;
  }

  private _close(end: number, rendered: boolean): void {
    const start = this._from;
    const render = rendered ? end - (this._render || start) : 0;
    let busy = render;
    for (const took of this._tasks) busy += took;
    // and one that only waited for its update is not long: the clock that
    // brings an update here is slower than a browser's
    if (end - start < LONG_FRAME_MS || busy < LONG_FRAME_MS) {
      this._reset();
      return;
    }
    // the longest task's with the update's added (3.3, blockingDuration)
    const tasks = this._tasks.length ? this._tasks : [0];
    tasks[tasks.indexOf(Math.max(...tasks))] += render;
    let blocking = 0;
    for (const took of tasks) blocking += Math.max(0, took - LONG_FRAME_MS);
    const scripts = this._notes
      .filter((n) => tookOf(n) >= SCRIPT_MS)
      .map((n) => ({
        ...n,
        ...this._workIn(n.start, n.end),
        pause: this._pauses.reduce(
          (sum, [at, took]) => sum + (at >= n.start && at <= n.end ? took : 0),
          0,
        ),
      }));
    const own = { style: 0, layout: 0 };
    if (rendered && this._style) {
      for (const [at, style, layout] of this._work) {
        if (at < this._style) continue;
        if (this._notes.some((n) => at >= n.start && at <= n.end)) continue;
        own.style += style;
        own.layout += layout;
      }
    }
    const frame: LongFrame = {
      start,
      duration: end - start,
      renderStart: rendered ? this._render : 0,
      styleStart: rendered ? this._style : 0,
      ...own,
      blocking,
      uiEvent: this._uiEvent,
      scripts,
    };
    this._reset();
    this._tell(frame);
  }

  private _workIn(
    start: number,
    end: number,
  ): { style: number; layout: number } {
    const sum = { style: 0, layout: 0 };
    for (const [at, style, layout] of this._work) {
      if (at < start || at > end) continue;
      sum.style += style;
      sum.layout += layout;
    }
    return sum;
  }
}

function tookOf(note: ScriptNote): number {
  return note.end - note.start + (note.extra ?? 0);
}
