// Which tab's page starts when: the one shown first, the rest after it.
//
// Each tab's page runs in a process of its own (`browser.tsx`'s `TabPage`),
// and a restored session's tabs, mounted in one render, started together:
// six tabs forked six processes at once, each loading `page.tsx`, fetching
// its page, laying it out and running its scripts, and the tab shown waited
// behind the ones nobody could see — it was not even the first to ask for
// its page. So a restored tab that is not shown is held: its page is not
// mounted, and it starts once the tabs starting before it have loaded, one
// at a time, nearest the shown tab first. A tab that is shown starts at
// once, whatever is waiting, and a tab the user opens is not held.
//
// A tab's first load ends at its first `finish` — its document has all
// arrived — or `stop`, its process ending or the user stopping it. What a
// page does after its bytes are in, laying them out, its images and its
// scripts, is what the gap before the next tab is for (`WAKE_GAP_MS`), and
// a page that never finishes holds the rest no longer than `START_MOST_MS`.

/** Where a tab's page is: not started, on its first load, or past it. */
export type PageStart = 'held' | 'starting' | 'running';

export interface Startable {
  id: string;
  page: PageStart;
}

/** How long after the last tab starting has loaded the next one starts. */
export const WAKE_GAP_MS = 1000;

/** How long a tab on its first load holds the next one back, at most. */
export const START_MOST_MS = 10_000;

function withPage<T extends Startable>(
  tabs: T[],
  id: string,
  page: PageStart,
): T[] {
  return tabs.map((tab) => (tab.id === id ? { ...tab, page } : tab));
}

/** The tabs with the one shown started, where it was held. */
export function shown<T extends Startable>(tabs: T[], active: string): T[] {
  const tab = tabs.find((t) => t.id === active);
  return tab?.page === 'held' ? withPage(tabs, active, 'starting') : tabs;
}

/** The held tab to start next: the nearest the one shown, the one after it
 *  before the one before it, or null where none is held. */
export function nextHeld(
  tabs: readonly Startable[],
  active: string,
): string | null {
  const at = Math.max(
    0,
    tabs.findIndex((t) => t.id === active),
  );
  for (let by = 0; by < tabs.length; by++) {
    for (const i of [at + by, at - by]) {
      if (tabs[i]?.page === 'held') return tabs[i].id;
    }
  }
  return null;
}

/** The tabs with the next held one started. */
export function wakeNext<T extends Startable>(tabs: T[], active: string): T[] {
  const id = nextHeld(tabs, active);
  return id ? withPage(tabs, id, 'starting') : tabs;
}

/** A tab whose first load has ended. */
export function started<T extends Startable>(tab: T): T {
  return tab.page === 'starting' ? { ...tab, page: 'running' } : tab;
}

/** How long from now the next held tab starts: the gap where nothing is
 *  starting, or the most a tab starting holds it back; null where none is
 *  held. Measured from the last change to which tabs are starting. */
export function wakeAfter(tabs: readonly Startable[]): number | null {
  if (!tabs.some((t) => t.page === 'held')) return null;
  return tabs.some((t) => t.page === 'starting') ? START_MOST_MS : WAKE_GAP_MS;
}
