# Finding a page again from a rough description

Ideas for the example browser. Nothing here is built.
What is built is the history itself (`examples/browser/history.ts`): URL,
title, visit times, typed count and icon, searched by title and address.

The goal: "that article about tiling window managers with the hand-drawn
diagrams, a few weeks ago" should lead to its URL.

## What we have that an extension would not

The renderer holds the document and knows what it draws, so the text of a
page can be taken as it was shown: no hidden menus, no scripts, no
re-fetching, and pages behind a login are as readable as any.

## Signals, cheapest first

| Signal                                                                   | Why it helps recall                                 | Cost                       |
| ------------------------------------------------------------------------ | --------------------------------------------------- | -------------------------- |
| The search query that led to the page                                    | It is the reader's own words for it                 | a column                   |
| The page it was reached from                                             | "the thing I opened from that HN thread"            | a column                   |
| `meta description`, `og:title`, `h1`–`h3`, the text of the link followed | Names the title leaves out                          | a few hundred bytes a page |
| Time on the page, scrolled or not, text copied                           | Separates what was read from what was bounced off   | counters                   |
| The visible text                                                         | "it mentioned epoll somewhere"                      | about 5–20 KB a page       |
| A thumbnail                                                              | Recognition is easier than recall: "the orange one" | about 10–30 KB a page      |

## Indexes

**Full text (SQLite FTS5).** Node's and Bun's SQLite both have it, with the
trigram tokenizer (checked on Node 26.13 and Bun 1.5).
One `unicode61` + `porter` table over title, headings and body, ranked by
`bm25()` with the title weighted above the body, `snippet()` for the matched
line in the list.
A trigram index over titles and URLs covers half-remembered names.
At 10,000 pages of 10 KB the text is about 100 MB and the index a fraction of
that, and a query is milliseconds.
It fails where the words remembered are not the words written: "car" for
"automobile".

**Embeddings.** Split a page into passages of a few hundred words, embed each
with a small local model (MiniLM-class, about 384 dimensions, tens of MB),
and keep int8 vectors: 10,000 pages × 10 passages × 384 bytes is under 40 MB,
which can be scanned whole with no vector database (`sqlite-vec` if it ever
cannot).
It finds paraphrases, and is poor at exact names, numbers and error strings.
It costs a model download, a runtime (ONNX or transformers.js, or an Ollama
the reader already runs) and CPU after every load, so it belongs on a worker,
at idle, and off by default.

**Hybrid.** Run both and merge the two rankings by reciprocal rank fusion
(`1 / (60 + rank)` summed), then nudge by frecency and dwell time.
This is the version likely to feel good; each half covers the other's misses.

**A language model at query time.** Rewrite "that rust thing about pinning,
last month" into search words, synonyms and a date range before searching.
A small local model, or an opt-in API call that sends the query only and
none of the history.

## Where it shows

- Address bar: after the title and address matches, a few "in page text"
  rows with the matched line under each.
- `about:history`: the same search with filters (`site:`, a date range) and a
  grid of thumbnails.

## What not to index

- Responses with `Cache-Control: no-store`, which is most banking and mail.
- Answers to a POST, `file:` and `localhost` pages unless asked for.
- Form fields' contents.
- Sites the reader switches off; a private window; anything removed from
  history, which must take its text and vectors with it.

The text stays in the profile on this machine. It is far more sensitive than a
list of URLs, so it wants its own switch, a size bound, and a "forget the last
hour".

## Order

1. Record the query that led to a page, the referrer and the description.
   Search them with what is there now.
2. FTS5 over the visible text, with snippets.
3. Keep a list of real "I could not find it" searches and the page wanted.
4. Add embeddings only if that list shows paraphrase misses, and measure the
   hybrid against it.
