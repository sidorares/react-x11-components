// `about:history`: where the browser has been, by day, newest first, and by
// rank while something is typed into its search.
//
// Drawn by the browser rather than the tab's page: the history is this
// process's alone, and a page's process has no reason to read it.
import { useEffect, useMemo, useReducer, useState } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { Button, useTheme } from 'react-x11';
import type { DrawnNode } from 'react-x11';
import type { MouseEvent as X11MouseEvent } from 'react-x11';

import { segments, shownUrl } from './history-match.js';
import type { Range } from './history-match.js';
import type { BrowsingHistory } from './history.js';
import { SiteIcon } from './site-icon.js';

/** How many rows are built at first, and with each "Show more". */
const PAGE_OF = 200;

interface Item {
  key: string;
  url: string;
  title: string;
  time: number;
  urlRanges: Range[];
  titleRanges: Range[];
}

type Row =
  | { kind: 'day'; key: string; label: string }
  | { kind: 'item'; key: string; item: Item };

function dayLabel(time: number, now: number): string {
  const day = (t: number) => new Date(t).toDateString();
  if (day(time) === day(now)) return 'Today';
  if (day(time) === day(now - 24 * 60 * 60 * 1000)) return 'Yesterday';
  return new Date(time).toLocaleDateString(undefined, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

const clock = (time: number) =>
  new Date(time).toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
  });

/** The rows to show: a page's latest visit of each day, under its day; or
 *  what matches `query`, best first. `more` where there are others. */
export function historyRows(
  history: BrowsingHistory,
  query: string,
  limit: number,
  now = Date.now(),
): { rows: Row[]; more: boolean } {
  if (query.trim()) {
    const matches = history.search(query, limit + 1);
    return {
      more: matches.length > limit,
      rows: matches.slice(0, limit).map((match) => ({
        kind: 'item',
        key: match.page.url,
        item: {
          key: match.page.url,
          url: match.page.url,
          title: match.page.title,
          time: match.page.lastVisit,
          urlRanges: match.urlRanges,
          titleRanges: match.titleRanges,
        },
      })),
    };
  }
  const rows: Row[] = [];
  const seen = new Set<string>();
  let day = '';
  let items = 0;
  for (const visit of history.visits()) {
    const label = dayLabel(visit.time, now);
    if (label !== day) {
      day = label;
      seen.clear();
      rows.push({ kind: 'day', key: `day:${label}`, label });
    }
    if (seen.has(visit.url)) continue;
    if (items === limit) {
      // a heading with nothing under it says nothing
      if (rows[rows.length - 1]?.kind === 'day') rows.pop();
      return { rows, more: true };
    }
    seen.add(visit.url);
    items += 1;
    rows.push({
      kind: 'item',
      key: `visit:${visit.id}`,
      item: {
        key: `visit:${visit.id}`,
        url: visit.url,
        title: history.page(visit.url)?.title ?? '',
        time: visit.time,
        urlRanges: [],
        titleRanges: [],
      },
    });
  }
  return { rows, more: false };
}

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

/** A trash can, for what is deleted: a cross reads as closing something.
 *  A noun, so drawn here and not one of core's icons. */
function TrashGlyph({ size = 14 }: { size?: number }): ReactElement {
  const theme = useTheme() as unknown as { textMuted?: string };
  return (
    <canvas
      style={{ width: size, height: size }}
      onDraw={(ctx, info) => {
        // drawn on a 14-unit grid
        const u = info.width / 14;
        ctx.strokeStyle = theme.textMuted ?? '#7f8c8d';
        ctx.lineWidth = 1.2 * info.scale;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        const line = (...points: [number, number][]) => {
          ctx.beginPath();
          points.forEach(([x, y], i) =>
            i ? ctx.lineTo(x * u, y * u) : ctx.moveTo(x * u, y * u),
          );
          ctx.stroke();
        };
        line([2, 3.5], [12, 3.5]); // the lid
        line([5, 3.5], [5, 1.5], [9, 1.5], [9, 3.5]); // its handle
        line([3.5, 3.5], [4.3, 12.5], [9.7, 12.5], [10.5, 3.5]); // the can
        line([5.8, 6], [6, 10]);
        line([8.2, 6], [8, 10]);
      }}
    />
  );
}

function ItemRow({
  item,
  history,
  onOpen,
}: {
  item: Item;
  history: BrowsingHistory;
  onOpen: (url: string, background: boolean) => void;
}): ReactElement {
  return (
    <box
      role="link"
      aria-label={item.title || item.url}
      focusable
      onClick={(ev: X11MouseEvent<DrawnNode>) =>
        onOpen(item.url, ev.ctrlKey || ev.metaKey)
      }
      onMouseUp={(ev: X11MouseEvent<DrawnNode>) => {
        if (ev.button === 2) onOpen(item.url, true);
      }}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        height: 34,
        flexShrink: 0,
        paddingLeft: 10,
        paddingRight: 4,
        borderRadius: 6,
        cursor: 'pointer',
        ':hover': { backgroundColor: '$surfaceHover' },
      }}
    >
      <text
        style={{ fontSize: 12, color: '$textMuted', width: 66, flexShrink: 0 }}
      >
        {clock(item.time)}
      </text>
      <SiteIcon icon={history.iconFor(item.url)} />
      <text style={{ ...LINE, color: '$text', flexShrink: 1, maxWidth: '55%' }}>
        {marked(item.title || shownUrl(item.url), item.titleRanges)}
      </text>
      <text
        style={{ ...LINE, color: '$textMuted', flexGrow: 1, flexShrink: 1 }}
      >
        {marked(shownUrl(item.url), item.urlRanges)}
      </text>
      {/* the row around this goes to the page on a click, and a removal
          must not */}
      <box
        onClick={(ev) => ev.stopPropagation()}
        onMouseUp={(ev) => ev.stopPropagation()}
      >
        <Button
          variant="ghost"
          size="small"
          aria-label="Remove from history"
          onPress={() => history.remove(item.url)}
        >
          <TrashGlyph />
        </Button>
      </box>
    </box>
  );
}

export function HistoryView({
  history,
  onOpen,
}: {
  history: BrowsingHistory;
  /** Go to a page: here, or in a tab behind this one. */
  onOpen: (url: string, background: boolean) => void;
}): ReactElement {
  const [version, changed] = useReducer((n: number) => n + 1, 0);
  useEffect(() => history.subscribe(changed), [history]);
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(PAGE_OF);
  const [sure, setSure] = useState(false);
  const { rows, more } = useMemo(
    () => historyRows(history, query, limit),
    [history, query, limit, version],
  );
  return (
    <box
      style={{
        flexGrow: 1,
        flexShrink: 1,
        minHeight: 0,
        backgroundColor: '$background',
        alignItems: 'center',
      }}
    >
      <box
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
          width: '100%',
          maxWidth: 860,
          flexShrink: 0,
          padding: 24,
          paddingBottom: 12,
        }}
      >
        <text style={{ fontSize: 22, color: '$text', flexShrink: 0 }}>
          History
        </text>
        <textinput
          value={query}
          placeholder="Search history"
          onChange={(ev) => {
            setQuery(ev.value);
            setLimit(PAGE_OF);
          }}
          style={{
            flexGrow: 1,
            height: 30,
            marginLeft: 12,
            paddingLeft: 14,
            paddingRight: 14,
            borderRadius: 15,
            borderWidth: 1,
            borderColor: '$border',
            backgroundColor: '$surface',
            color: '$text',
            fontSize: 13,
          }}
        />
        <Button
          size="small"
          variant={sure ? 'solid' : 'ghost'}
          disabled={!rows.length}
          onPress={() => {
            if (sure) history.clear();
            setSure(!sure);
          }}
          onBlur={() => setSure(false)}
        >
          {sure ? 'Really clear it all?' : 'Clear all'}
        </Button>
      </box>
      <box
        style={{
          flexGrow: 1,
          flexShrink: 1,
          minHeight: 0,
          width: '100%',
          overflow: 'scroll',
          alignItems: 'center',
        }}
      >
        <box
          style={{
            width: '100%',
            maxWidth: 860,
            paddingLeft: 14,
            paddingRight: 14,
            paddingBottom: 24,
            flexShrink: 0,
          }}
        >
          {rows.length ? (
            rows.map((row) =>
              row.kind === 'day' ? (
                <text
                  key={row.key}
                  style={{
                    fontSize: 12,
                    fontWeight: 'bold',
                    color: '$textMuted',
                    marginTop: 14,
                    marginBottom: 4,
                    marginLeft: 10,
                    flexShrink: 0,
                  }}
                >
                  {row.label}
                </text>
              ) : (
                <ItemRow
                  key={row.key}
                  item={row.item}
                  history={history}
                  onOpen={onOpen}
                />
              ),
            )
          ) : (
            <text style={{ color: '$textMuted', fontSize: 13, marginLeft: 10 }}>
              {query.trim() ? 'Nothing matches.' : 'No pages visited yet.'}
            </text>
          )}
          {more ? (
            <box style={{ alignItems: 'flex-start', marginTop: 8 }}>
              <Button size="small" onPress={() => setLimit(limit + PAGE_OF)}>
                Show more
              </Button>
            </box>
          ) : null}
        </box>
      </box>
    </box>
  );
}
