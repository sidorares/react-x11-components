// The example browser's history: what the address bar offers for what is
// typed, and what is kept of where the browser has been.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { urlFromInput } from '../examples/browser/address.js';
import { historyRows } from '../examples/browser/history-page.js';
import {
  searchPages,
  segments,
  shownUrl,
} from '../examples/browser/history-match.js';
import type { HistoryPage } from '../examples/browser/history-match.js';
import { BrowsingHistory } from '../examples/browser/history.js';
import { suggestionsFor } from '../examples/browser/suggestions.js';

const NOW = Date.UTC(2026, 11, 28, 12);
const DAY = 24 * 60 * 60 * 1000;

const page = (
  url: string,
  title: string,
  visits = 1,
  ago = 0,
): HistoryPage => ({
  url,
  title,
  visits,
  typed: 0,
  lastVisit: NOW - ago * DAY,
});

const PAGES = [
  page('https://github.com/', 'GitHub', 5),
  page('https://github.com/sidorares/react-x11', 'react-x11', 2),
  page('https://news.ycombinator.com/', 'Hacker News', 20),
  page('https://example.com/blog/git-tricks', 'Ten tricks', 1),
];

const urls = (query: string) =>
  searchPages(PAGES, query, 10, NOW).map((m) => m.url);

test('every word has to be in the title or the address', () => {
  assert.deepEqual(urls('hacker news'), ['news.ycombinator.com']);
  assert.deepEqual(urls('git x11'), ['github.com/sidorares/react-x11']);
  assert.deepEqual(urls('hacker nothing'), []);
  assert.deepEqual(urls('  '), []);
});

test('the start of a host outranks a word deep in a path', () => {
  assert.deepEqual(urls('git'), [
    'github.com',
    'github.com/sidorares/react-x11',
    'example.com/blog/git-tricks',
  ]);
  assert.equal(searchPages(PAGES, 'git', 1, NOW)[0].prefix, true);
  // as typed with its scheme and www
  assert.equal(urls('https://www.github.com')[0], 'github.com');
});

test('a page visited lately outranks one visited long ago', () => {
  const pages = [
    page('https://a.example/notes', 'Notes', 3, 200),
    page('https://b.example/notes', 'Notes', 3, 1),
  ];
  assert.equal(searchPages(pages, 'notes', 2, NOW)[0].url, 'b.example/notes');
});

test('what matched is marked, in the address as it is shown', () => {
  const [match] = searchPages(PAGES, 'hack ycomb', 1, NOW);
  assert.deepEqual(
    segments(match.url, match.urlRanges).filter((s) => s.hit),
    [{ text: 'ycomb', hit: true }],
  );
  assert.deepEqual(match.titleRanges, [[0, 4]]);
  assert.equal(
    shownUrl('https://www.example.com/caf%C3%A9%20x'),
    'example.com/café%20x',
  );
});

test('Enter goes to the page the text starts, else does what it says', () => {
  const history = new BrowsingHistory(null, () => NOW);
  history.visit('https://github.com/');
  const tabs = [{ id: 't2', url: 'https://react.dev/', title: 'React' }];
  const completed = suggestionsFor('git', history, tabs, urlFromInput);
  assert.equal(completed.rows[completed.first].kind, 'page');
  const search = suggestionsFor('react hooks', history, tabs, urlFromInput);
  assert.equal(search.first, 0);
  assert.equal(search.rows.length, 1);
  assert.equal(search.rows[0].kind === 'input' && search.rows[0].search, true);
  const open = suggestionsFor('react', history, tabs, urlFromInput);
  assert.deepEqual(
    open.rows.map((r) => r.kind),
    ['input', 'tab'],
  );
});

test('history is kept across runs, and forgotten when asked', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'history-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const history = await BrowsingHistory.open(dir);
  history.visit('https://example.com/', true);
  history.visit('https://example.com/');
  history.visit('about:home');
  history.title('https://example.com/', 'Example');
  history.icon('https://example.com/', {
    kind: 'svg',
    key: 'k',
    source: '<svg/>',
  });
  history.close();

  const again = await BrowsingHistory.open(dir);
  assert.deepEqual(
    [again.page('https://example.com/')?.visits, again.page('about:home')],
    [2, null],
  );
  assert.equal(again.page('https://example.com/')?.typed, 1);
  assert.equal(again.search('exam', 5)[0].page.title, 'Example');
  assert.equal(again.iconFor('https://example.com/other')?.kind, 'svg');
  again.remove('https://example.com/');
  again.close();

  const last = await BrowsingHistory.open(dir);
  assert.deepEqual([...last.visits()], []);
  assert.equal(last.iconFor('https://example.com/'), null);
  last.close();
});

test('the history page lists a page once a day, newest first', () => {
  let now = NOW - 2 * DAY;
  const history = new BrowsingHistory(null, () => now);
  history.visit('https://old.example/');
  now = NOW;
  history.visit('https://a.example/');
  history.visit('https://b.example/');
  history.visit('https://a.example/');
  const shown = (limit: number) =>
    historyRows(history, '', limit, NOW).rows.map((r) =>
      r.kind === 'day' ? r.label.split(',')[0] : r.item.url,
    );
  assert.deepEqual(shown(10).slice(0, 3), [
    'Today',
    'https://a.example/',
    'https://b.example/',
  ]);
  assert.equal(shown(10).at(-1), 'https://old.example/');
  assert.equal(historyRows(history, '', 2, NOW).more, true);
  assert.deepEqual(shown(2), [
    'Today',
    'https://a.example/',
    'https://b.example/',
  ]);
});
