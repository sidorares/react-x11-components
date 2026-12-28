// The list under the address bar: what Enter would do with what is typed,
// the other tabs that match it, and the pages in the history that do.
//
// A `<popup>` with no grab: an override-redirect window of its own, so it is
// over the page's pane — a real child window on X11, which nothing drawn in
// the browser's window can be — and the keyboard stays with the field, whose
// keys move the highlight. The highlighted row is what Enter does.
import type { ReactElement, ReactNode, RefObject } from 'react';
import { Icon } from 'react-x11';
import type { DrawnNode } from 'react-x11';

import type { TabIcon } from './favicon.js';
import { queryWords, matchPage, segments, shownUrl } from './history-match.js';
import type { Match, Range } from './history-match.js';
import type { BrowsingHistory } from './history.js';
import { SiteIcon } from './site-icon.js';

/** A tab the list may offer to switch to. */
export interface OpenTab {
  id: string;
  url: string;
  title: string;
}

export type Suggestion =
  | { kind: 'input'; key: string; url: string; text: string; search: boolean }
  | { kind: 'tab'; key: string; tab: string; match: Match }
  | { kind: 'page'; key: string; url: string; match: Match };

const MOST_TABS = 2;
const MOST_PAGES = 6;

/** What is offered for `text`, and which row is highlighted as it is typed:
 *  the first page whose address it is the start of, else the text itself. */
export function suggestionsFor(
  text: string,
  history: BrowsingHistory,
  tabs: readonly OpenTab[],
  urlFor: (text: string) => string | null,
): { rows: Suggestion[]; first: number } {
  const url = urlFor(text);
  const words = queryWords(text);
  if (!url || !words.length) return { rows: [], first: 0 };
  const rows: Suggestion[] = [];
  const now = Date.now();
  const taken = new Set<string>();
  for (const tab of tabs) {
    if (rows.length >= MOST_TABS) break;
    const match = matchPage(
      {
        url: tab.url,
        title: tab.title,
        visits: 0,
        typed: 0,
        lastVisit: now,
      },
      words,
      now,
    );
    if (!match) continue;
    taken.add(tab.url);
    rows.push({ kind: 'tab', key: `tab:${tab.id}`, tab: tab.id, match });
  }
  for (const match of history.search(text, MOST_PAGES + taken.size)) {
    if (taken.has(match.page.url)) continue;
    rows.push({
      kind: 'page',
      key: match.page.url,
      url: match.page.url,
      match,
    });
    if (rows.length >= MOST_PAGES + taken.size) break;
  }
  const completed = rows.findIndex(
    (row) => row.kind === 'page' && row.match.prefix,
  );
  const trimmed = text.trim();
  rows.unshift({
    kind: 'input',
    key: 'input',
    url,
    text: trimmed,
    // what is no address is a search, which `urlFor` wrote the engine's URL
    // for: the text is in it, encoded
    search: url.includes(encodeURIComponent(trimmed)) && !url.includes(trimmed),
  });
  return { rows, first: completed < 0 ? 0 : completed + 1 };
}

/** `text` with what matched in bold. */
function marked(text: string, ranges: readonly Range[]): ReactNode {
  return segments(text, ranges).map((part, i) =>
    part.hit ? (
      <text key={i} style={{ fontWeight: 'bold' }}>
        {part.text}
      </text>
    ) : (
      part.text
    ),
  );
}

const LINE = { fontSize: 13, maxLines: 1, textOverflow: 'ellipsis' } as const;

function Row({
  row,
  icon,
  selected,
  onPick,
}: {
  row: Suggestion;
  icon: TabIcon | null;
  selected: boolean;
  onPick: (row: Suggestion) => void;
}): ReactElement {
  const title =
    row.kind === 'input'
      ? row.text
      : marked(row.match.page.title || row.match.url, row.match.titleRanges);
  const detail =
    row.kind === 'input'
      ? row.search
        ? 'Search the web'
        : shownUrl(row.url)
      : marked(row.match.url, row.match.urlRanges);
  return (
    <box
      role="option"
      aria-selected={selected}
      // on the press: the field has the keyboard, and a release that came
      // after the list changed under it would pick another row
      onMouseDown={(ev) => {
        ev.preventDefault();
        onPick(row);
      }}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        height: 30,
        flexShrink: 0,
        paddingLeft: 12,
        paddingRight: 12,
        borderRadius: 6,
        backgroundColor: selected ? '$surfaceHover' : 'transparent',
        ':hover': { backgroundColor: '$surfaceHover' },
      }}
    >
      {row.kind === 'input' && row.search ? (
        <box style={{ width: 16, alignItems: 'center' }}>
          <Icon name="chevronRight" size={10} />
        </box>
      ) : (
        <SiteIcon icon={icon} />
      )}
      <text style={{ ...LINE, color: '$text', flexShrink: 1, maxWidth: '55%' }}>
        {title}
      </text>
      <text
        style={{ ...LINE, color: '$textMuted', flexGrow: 1, flexShrink: 1 }}
      >
        {detail}
      </text>
      {row.kind === 'tab' ? (
        <text style={{ fontSize: 11, color: '$textMuted', flexShrink: 0 }}>
          Switch to tab
        </text>
      ) : null}
    </box>
  );
}

export function Suggestions({
  anchor,
  width,
  rows,
  selected,
  history,
  onPick,
}: {
  anchor: RefObject<DrawnNode | null>;
  width: number;
  rows: readonly Suggestion[];
  selected: number;
  history: BrowsingHistory;
  onPick: (row: Suggestion) => void;
}): ReactElement {
  return (
    <popup
      anchor={{ to: anchor, placement: 'bottom', align: 'start', offset: 4 }}
      width={width}
      height={rows.length * 30 + 10}
      windowType="dropdown_menu"
      transparent
      style={{
        backgroundColor: '$surface',
        '@supports transparency': { backgroundColor: 'transparent' },
      }}
    >
      <box
        role="listbox"
        style={{
          flexGrow: 1,
          padding: 4,
          borderWidth: 1,
          borderColor: '$border',
          backgroundColor: '$surface',
          '@supports transparency': { borderRadius: 10 },
        }}
      >
        {rows.map((row, i) => (
          <Row
            key={row.key}
            row={row}
            icon={
              row.kind === 'input' ? null : history.iconFor(row.match.page.url)
            }
            selected={i === selected}
            onPick={onPick}
          />
        ))}
      </box>
    </popup>
  );
}
