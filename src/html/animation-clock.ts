// The clock the document's animations run on, a module of its own so that
// the script host, which a worker's thread loads as well, reaches it without
// loading the renderer.

const timers = globalThis as {
  setTimeout?(fn: () => void, ms: number): unknown;
  clearTimeout?(id: unknown): void;
};

/**
 * The clock the document's animations run on, as `hoverClock` is a held
 * hover's: through `globalThis`, unref'd, and exported for a test to hold.
 */
export const animationClock = {
  now(): number {
    return Date.now();
  },
  arm(step: () => void, ms: number): unknown {
    const handle = timers.setTimeout?.(step, ms) ?? null;
    (handle as { unref?(): void } | null)?.unref?.();
    return handle;
  },
  disarm(handle: unknown): void {
    timers.clearTimeout?.(handle);
  },
};
