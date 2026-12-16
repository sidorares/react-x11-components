// <Markdown> — the parser is tested directly (it is exported API, and every
// subtle markdown bug lives there), the widget through the harness: mock
// backend for structure, the in-process X server for the parts that need
// real font metrics — layout, drag selection, clipboard.
import { test, afterEach } from 'node:test';
import assert from 'node:assert';
import { existsSync, readFileSync } from 'node:fs';
import React from 'react';

import { renderX11, cleanup, screen, fireEvent, act } from 'react-x11/test';
import type { RenderX11Options } from 'react-x11/test';
import { drawnKinds, registeredElements } from 'react-x11/host';
import { ThemeProvider } from 'react-x11';
import type { DrawnNode } from 'react-x11';

import { Markdown, RichTextNode, parseMarkdown } from '../src/index.js';
import { parseInline } from '../src/markdown/index.js';
import * as markdownEntry from '../src/markdown/index.js';
import type { BlockNode, InlineNode, TextRun } from '../src/index.js';
import { cocoaShapedLayout } from './cocoa-shaped.js';
import type { ShapedLayout } from './cocoa-shaped.js';

const h = React.createElement;

/** The names an `export { … }` or `export type { … }` of a module's source
 *  gives out, `a as b` as `b`. */
function exportedNames(source: string): Set<string> {
  const names = new Set<string>();
  for (const [, list] of source.matchAll(/export\s+(?:type\s+)?\{([^}]*)\}/g)) {
    for (const spec of list.split(',')) {
      const name = spec
        .replace(/\/\/.*$/gm, '')
        .trim()
        .replace(/^type\s+/, '')
        .split(/\s+as\s+/)
        .pop()
        ?.trim();
      if (name) names.add(name);
    }
  }
  for (const [, name] of source.matchAll(
    /export\s+(?:declare\s+)?(?:async\s+)?(?:function|const|let|class|interface|type)\s+(\w+)/g,
  )) {
    names.add(name);
  }
  return names;
}

test('every name the docs page imports from the subpath is one it exports', () => {
  // The page told readers to import `parseMarkdown` from
  // `@react-x11/components/markdown`, which exported it only as `parse`:
  // the barrel's name, on the subpath's import line, failed at load.
  const page = readFileSync(
    new URL('../docs/components/markdown.md', import.meta.url),
    'utf8',
  );
  const source = readFileSync(
    new URL('../src/markdown/index.ts', import.meta.url),
    'utf8',
  );
  const types = exportedNames(source);
  const imports = [
    ...page.matchAll(
      /import\s+(type\s+)?\{([^}]*)\}\s+from\s+'@react-x11\/components\/markdown'/g,
    ),
  ];
  assert.ok(imports.length >= 3, 'the page imports from the subpath');
  let values = 0;
  for (const [, typeOnly, list] of imports) {
    for (const spec of list.split(',')) {
      const raw = spec.trim();
      if (!raw) continue;
      const isType = Boolean(typeOnly) || raw.startsWith('type ');
      const name = raw.replace(/^type\s+/, '').split(/\s+as\s+/)[0];
      if (isType) {
        assert.ok(types.has(name), `the subpath exports the type ${name}`);
      } else {
        values++;
        assert.ok(
          name in markdownEntry,
          `the subpath exports ${name}, which the page imports`,
        );
      }
    }
  }
  assert.ok(values >= 3, 'value imports were checked');
  // one parser, under the barrel's name and the subpath's own
  assert.strictEqual(markdownEntry.parseMarkdown, markdownEntry.parse);
  assert.strictEqual(parseMarkdown, markdownEntry.parse);
});

/** `fireEvent` speaks the ref-facing `DrawnNode`; the queries hand back the
 *  retained node. Same widening as `calendar.test.ts`. */
function drawn(node: RichTextNode): DrawnNode {
  return node as unknown as DrawnNode;
}

/** The harness `app` is ntk's; its clipboard is real but untyped. */
function clipboardOf(r: { app: unknown }): {
  read(o: { selection: string }): Promise<string | null>;
} {
  return (
    r.app as {
      clipboard: { read(o: { selection: string }): Promise<string | null> };
    }
  ).clipboard;
}

afterEach(cleanup);

// Real font files, so metrics are machine-stable. Both families ship with
// macOS and the Linux paths cover the common distros; a box with neither
// skips the metric-dependent tests rather than failing them.
const FONT_CANDIDATES: Array<[string, string]> = [
  [
    '/System/Library/Fonts/Supplemental/Arial.ttf',
    '/System/Library/Fonts/Monaco.ttf',
  ],
  [
    '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf',
  ],
];
const found = FONT_CANDIDATES.find(
  ([sans, mono]) => existsSync(sans) && existsSync(mono),
);
const FONTS = found ? { 'sans-serif': found[0], monospace: found[1] } : null;

// --- inline helpers over the AST -------------------------------------------

function flat(nodes: InlineNode[]): string {
  return nodes
    .map((n) => {
      switch (n.type) {
        case 'text':
          return n.text;
        case 'code':
          return `code[${n.text}]`;
        case 'break':
          return '\\n';
        case 'link':
          return `${n.image ? 'img' : 'link'}[${flat(n.children)}](${String(n.href)})`;
        case 'component':
          return `<${n.name}>`;
        case 'expression':
          return `{${n.src}}`;
        default:
          return `${n.type}[${flat(n.children)}]`;
      }
    })
    .join('');
}

function types(blocks: BlockNode[]): string {
  return blocks.map((b) => b.type).join(',');
}

// --- the parser: complete documents ----------------------------------------

test('blocks: headings, setext, rule, quote, code', () => {
  const { blocks } = parseMarkdown(
    '# One\n\nTitle\n===\n\npara\n\n---\n\n> quoted\n\n```js\nlet x;\n```\n\n    indented\n',
    { partial: false },
  );
  assert.equal(types(blocks), 'heading,heading,paragraph,rule,quote,code,code');
  const [h1, setext] = blocks as Array<Extract<BlockNode, { type: 'heading' }>>;
  assert.equal(h1.depth, 1);
  assert.equal(setext.depth, 1);
  const fence = blocks[5] as Extract<BlockNode, { type: 'code' }>;
  assert.equal(fence.lang, 'js');
  assert.equal(fence.text, 'let x;');
  assert.equal(fence.closed, true);
  const indented = blocks[6] as Extract<BlockNode, { type: 'code' }>;
  assert.equal(indented.text, 'indented');
});

test('inline: emphasis, code, links, entities, escapes', () => {
  assert.equal(
    flat(
      parseInline('**b** *i* ~~s~~ `c` [t](u) <https://a.b> \\*lit\\*', false),
    ),
    'strong[b] em[i] del[s] code[c] link[t](u) link[https://a.b](https://a.b) *lit*',
  );
  assert.equal(flat(parseInline('a &amp; b', false)), 'a & b');
  assert.equal(
    flat(parseInline('snake_case 2*3*4', false)),
    'snake_case 2em[3]4',
  );
  assert.equal(flat(parseInline('**foo*bar***', false)), 'strong[fooem[bar]]');
  // single tilde is never strikethrough here, so ranges need no escaping
  assert.equal(flat(parseInline('20~25', false)), '20~25');
});

test('an unclosed construct in a *final* document stays literal', () => {
  assert.equal(flat(parseInline('a **b and `c', false)), 'a **b and `c');
});

test('images become links to their source, alt text as the face', () => {
  assert.equal(
    flat(parseInline('see ![the alt](http://x/p.png)', false)),
    'see img[the alt](http://x/p.png)',
  );
});

test('nested lists, task items, looseness, ordered start', () => {
  const { blocks } = parseMarkdown(
    '3. three\n4. four\n   - [x] done\n   - [ ] todo\n\nafter',
    { partial: false },
  );
  const list = blocks[0] as Extract<BlockNode, { type: 'list' }>;
  assert.equal(list.ordered, true);
  assert.equal(list.start, 3);
  assert.equal(list.items.length, 2);
  const sub = list.items[1].children[1] as Extract<BlockNode, { type: 'list' }>;
  assert.equal(sub.items[0].checked, true);
  assert.equal(sub.items[1].checked, false);
});

test('tables: alignment, escaped pipes, ragged rows', () => {
  const { blocks } = parseMarkdown(
    '| a | b |\n| :- | -: |\n| 1 \\| x | 2 |\n| only |\n',
    { partial: false },
  );
  const t = blocks[0] as Extract<BlockNode, { type: 'table' }>;
  assert.deepEqual(t.align, ['left', 'right']);
  assert.equal(flat(t.rows[0][0]), '1 | x');
  assert.equal(t.rows[1].length, 2); // padded to the header's width
  assert.equal(flat(t.rows[1][1]), '');
});

test('raws are index-aligned with blocks — the streaming cache contract', () => {
  const doc = parseMarkdown('# a\n\npara\n\n- x\n- y');
  assert.equal(doc.raws.length, doc.blocks.length);
  assert.equal(doc.raws[0], '# a');
  assert.equal(doc.raws[1], 'para');
});

// --- the parser: streaming (partial) documents -----------------------------

test('partial: unclosed emphasis and code close implicitly at the tail', () => {
  assert.equal(flat(parseInline('a **bold and', true)), 'a strong[bold and]');
  assert.equal(flat(parseInline('x ***wow', true)), 'x strong[em[wow]]');
  assert.equal(flat(parseInline('run `npm i', true)), 'run code[npm i]');
  assert.equal(flat(parseInline('gone ~~alrea', true)), 'gone del[alrea]');
});

test('partial: implicit closes stop at the tail block, not mid-document', () => {
  const { blocks } = parseMarkdown('one **two\n\nlast **word', {
    partial: true,
  });
  assert.equal(
    flat((blocks[0] as { children: InlineNode[] }).children),
    'one **two',
  );
  assert.equal(
    flat((blocks[1] as { children: InlineNode[] }).children),
    'last strong[word]',
  );
});

test('partial: half-arrived links keep their text, images vanish', () => {
  assert.equal(
    flat(parseInline('see [docs](https://exa', true)),
    'see link[docs](null)',
  );
  assert.equal(
    flat(parseInline('see [docs are', true)),
    'see link[docs are](null)',
  );
  assert.equal(flat(parseInline('pic ![alt](http://x', true)), 'pic ');
});

test('partial: a bare trailing opener is hidden, not shown raw', () => {
  assert.equal(flat(parseInline('text **', true)), 'text ');
  assert.equal(flat(parseInline('text `', true)), 'text ');
});

test('partial: ambiguous tail lines are held back', () => {
  // "---" could still become a rule, a setext underline, or plain text
  assert.equal(
    types(parseMarkdown('Title\n---', { partial: true }).blocks),
    'paragraph',
  );
  assert.equal(
    types(parseMarkdown('para\n\n---', { partial: true }).blocks),
    'paragraph',
  );
  assert.equal(
    types(parseMarkdown('text\n\n##', { partial: true }).blocks),
    'paragraph',
  );
  // …and commit once the document is final
  assert.equal(
    types(parseMarkdown('Title\n---', { partial: false }).blocks),
    'heading',
  );
  assert.equal(
    types(parseMarkdown('para\n\n---', { partial: false }).blocks),
    'paragraph,rule',
  );
});

test('partial: an open fence renders as an open code block', () => {
  const { blocks } = parseMarkdown('```python\nprint(1)', { partial: true });
  const code = blocks[0] as Extract<BlockNode, { type: 'code' }>;
  assert.equal(code.lang, 'python');
  assert.equal(code.closed, false);
  assert.equal(code.text, 'print(1)');
});

test('partial: tables appear as soon as they can be read', () => {
  // delimiter row still arriving: header-only table
  assert.equal(
    types(parseMarkdown('| a | b |\n| :-', { partial: true }).blocks),
    'table',
  );
  // header row itself still arriving: held, not flashed as literal pipes
  assert.equal(types(parseMarkdown('| a | b |', { partial: true }).blocks), '');
  // a ragged final row renders with the cells that exist
  const t = parseMarkdown('| a | b |\n| - | - |\n| 1 | 2', { partial: true })
    .blocks[0] as Extract<BlockNode, { type: 'table' }>;
  assert.equal(flat(t.rows[0][1]), '2');
});

// --- the element -----------------------------------------------------------

test('importing the component is what registers the element', () => {
  assert.ok(registeredElements().includes('richtext'));
  assert.ok(
    drawnKinds().includes('richtext'),
    'richtext must join the paint order',
  );
});

test('it mounts on the mock backend, where there are no font metrics', async () => {
  const md = '# T\n\npara with **bold**\n\n- a\n- b\n\n| x |\n| - |\n| 1 |';
  await renderX11(h(Markdown, { source: md, 'data-testname': 'md' }), {
    backend: 'mock',
  });
  const root = screen.all(
    (n) =>
      (n as { props?: Record<string, unknown> }).props?.['data-testname'] ===
      'md',
  );
  assert.equal(root.length, 1);
  const texts = screen.all((n) => n instanceof RichTextNode);
  assert.ok(texts.length >= 5, `expected blocks, got ${texts.length}`);
});

/** The face the run holding `text` was handed, across every block. */
function fontOf(text: string): { family?: string; size?: number } {
  const run = screen
    .all((n) => n instanceof RichTextNode)
    .flatMap((n) => (n as unknown as { props: { runs: TextRun[] } }).props.runs)
    .find((r) => r.text.includes(text));
  return { family: run?.family, size: run?.size };
}

// The theme names the app's two faces, `fontFamily` and `monoFamily`, and
// the document took its size from the theme but set its text in a literal
// 'sans-serif' and its code in a literal 'monospace' (#762).
const FONTS_SOURCE = 'hello `code` here\n\n```js\nx = 1\n```';

test('prose is set in the theme fontFamily, code in its monoFamily', async () => {
  await renderX11(
    h(
      ThemeProvider,
      { value: { fontFamily: 'Menlo', monoFamily: 'Courier', fontSize: 16 } },
      h(Markdown, { source: FONTS_SOURCE }),
    ),
    { backend: 'mock' },
  );
  // the sizes it already took from the theme: code is set at 0.9 of it
  assert.deepStrictEqual(fontOf('hello'), { family: 'Menlo', size: 16 });
  assert.deepStrictEqual(fontOf('code'), { family: 'Courier', size: 14 });
  assert.deepStrictEqual(fontOf('x'), { family: 'Courier', size: 14 });
});

test('fontFamily and monoFamily props still win over the theme', async () => {
  await renderX11(
    h(
      ThemeProvider,
      { value: { fontFamily: 'Menlo', monoFamily: 'Courier' } },
      h(Markdown, {
        source: FONTS_SOURCE,
        fontFamily: 'Prose',
        monoFamily: 'Mono',
      }),
    ),
    { backend: 'mock' },
  );
  assert.equal(fontOf('hello').family, 'Prose');
  assert.equal(fontOf('code').family, 'Mono');
  assert.equal(fontOf('x').family, 'Mono');
});

// --- with real metrics: layout, selection, clipboard -----------------------

const SOURCE = `# Hello

This is **bold** and a [link](https://x.dev) here.

- item one
- item two

\`\`\`js
const x = 1;
\`\`\`
`;

/** The blocks, in document order — which is the order the tree is walked
 *  in, and since react-x11#291 the order the selection reads them in too:
 *  there is no `order` prop to sort by any more. */
function mdNodes(): RichTextNode[] {
  return screen
    .all((n) => n instanceof RichTextNode)
    .map((n) => n as unknown as RichTextNode);
}

/** The `selectable` root — the surface the public selection methods are on. */
function surface(): DrawnNode {
  const [root] = screen.all(
    (n) =>
      (n as { props?: Record<string, unknown> }).props?.selectable === true,
  );
  assert.ok(root, 'the document root is a selection surface');
  return root as DrawnNode;
}

/** What one block has lit, as text. */
function litIn(node: RichTextNode): string {
  const range = node.selectionRange;
  if (!range) return '';
  return [...node.textContent()].slice(range.start, range.end).join('');
}

/**
 * Drag the pointer and let the motion land. ntk coalesces `mousemove` onto
 * its own frame clock, which `act()` does not run — the same wait core's
 * selection tests take.
 */
async function dragTo(node: DrawnNode, options: object = {}): Promise<void> {
  fireEvent.mouseMove(node, options);
  await new Promise((resolve) => setTimeout(resolve, 30));
  await act();
}

test(
  'blocks lay out with real heights and wrap to the given width',
  {
    skip: !FONTS,
  },
  async () => {
    await renderX11(
      h(
        'box',
        { style: { flexGrow: 1, padding: 10 } },
        h(Markdown, { source: SOURCE }),
      ),
      { fonts: FONTS!, width: 420, height: 400 },
    );
    const nodes = mdNodes();
    assert.equal(nodes.length, 5);
    const [heading, para, itemOne] = nodes;
    assert.ok(
      heading.abs.height > para.abs.height,
      'heading is bigger than body',
    );
    assert.ok(para.abs.height > 0);
    assert.equal(itemOne.textContent(), 'item one');
    assert.ok(itemOne.abs.x > para.abs.x, 'list items are indented');
  },
);

test('a tab in running text is laid out as a space', async () => {
  // each engine drew U+0009 as its font has it — a box in ntk's, CoreText's
  // own stops 28 points apart — where HTML reads it as a space; the same
  // length, so offsets hold
  await renderX11(
    h(Markdown, { source: 'name\tstatus `a\tb`\n\n| x\ty |\n| - |\n| 1 |' }),
    { backend: 'mock' },
  );
  const [para, cell] = mdNodes();
  assert.equal(para.textContent(), 'name status a b');
  assert.equal(cell.textContent(), 'x y');
});

test(
  'drag selects across blocks and mouse-up takes PRIMARY',
  {
    skip: !FONTS,
  },
  async () => {
    const r = await renderX11(
      h(
        'box',
        { style: { flexGrow: 1, padding: 10 } },
        h(Markdown, { source: SOURCE }),
      ),
      { fonts: FONTS!, width: 420, height: 400 },
    );
    const nodes = mdNodes();
    const para = nodes[1];
    const itemTwo = nodes[3];

    fireEvent.mouseDown(drawn(para), { dx: -para.abs.width / 2 + 1 });
    await dragTo(drawn(itemTwo));
    fireEvent.mouseUp(drawn(itemTwo), {});
    await act();

    assert.equal(litIn(para), 'This is bold and a link here.');
    assert.equal(litIn(itemTwo), 'item two');
    assert.equal(
      surface().selectedText(),
      'This is bold and a link here.\nitem one\nitem two',
      'the surface assembles what the blocks have lit',
    );

    const primary = await clipboardOf(r).read({ selection: 'PRIMARY' });
    // The separators come from the layout, not the markup: each block starts
    // below the last, so each is a new line. The list markers are
    // `selectable={false}` and are absent from both.
    assert.equal(primary, 'This is bold and a link here.\nitem one\nitem two');
  },
);

test(
  'Ctrl+A selects everything, Ctrl+C copies it',
  { skip: !FONTS },
  async () => {
    const r = await renderX11(
      h(
        'box',
        { style: { flexGrow: 1, padding: 10 } },
        h(Markdown, { source: 'first para\n\nsecond para' }),
      ),
      { fonts: FONTS!, width: 420, height: 300 },
    );
    const [first] = mdNodes();

    // focus lands on the markdown root via mousedown, like any focusable
    await act(async () => {
      fireEvent.mouseDown(drawn(first), {});
      fireEvent.mouseUp(drawn(first), {});
    });
    await act(async () => {
      fireEvent.key(0x61 /* a */, { modifiers: ['Control'] });
    });
    for (const n of mdNodes()) {
      assert.equal(
        litIn(n),
        n.textContent(),
        'Ctrl+A selects every block fully',
      );
    }

    await act(async () => {
      fireEvent.key(0x63 /* c */, { modifiers: ['Control'] });
    });
    const copied = await clipboardOf(r).read({ selection: 'CLIPBOARD' });
    // One paragraph per line: core assembles a copy from the boxes on screen,
    // where a paragraph is a row and the blank line between two of them is
    // a gap rather than text. (It used to be `\n\n`, from a separator this
    // renderer threaded through every block itself.)
    assert.equal(copied, 'first para\nsecond para');
  },
);

test(
  'double-click selects the word under the pointer',
  { skip: !FONTS },
  async () => {
    await renderX11(
      h(
        'box',
        { style: { flexGrow: 1, padding: 10 } },
        h(Markdown, { source: 'alpha beta gamma' }),
      ),
      { fonts: FONTS!, width: 420, height: 200 },
    );
    const [para] = mdNodes();
    await act(async () => {
      fireEvent.doubleClick(drawn(para), { dx: -para.abs.width / 2 + 4 });
    });
    assert.equal(litIn(para), 'alpha');
  },
);

test(
  'a click follows a link; a drag is a selection, not a click',
  {
    skip: !FONTS,
  },
  async () => {
    const seen: string[] = [];
    await renderX11(
      h(
        'box',
        { style: { flexGrow: 1, padding: 10 } },
        h(Markdown, {
          source: '[go somewhere](https://dest.example) trailing text',
          onLink: (href: string) => seen.push(href),
        }),
      ),
      { fonts: FONTS!, width: 420, height: 200 },
    );
    const [para] = mdNodes();
    const linkDx = -para.abs.width / 2 + 8; // inside "go somewhere"

    await act(async () => {
      fireEvent.mouseDown(drawn(para), { dx: linkDx });
      fireEvent.mouseUp(drawn(para), { dx: linkDx });
    });
    assert.deepEqual(seen, ['https://dest.example']);

    // drag off the link: selection, no navigation
    fireEvent.mouseDown(drawn(para), { dx: linkDx });
    await dragTo(drawn(para), { dx: linkDx + 120 });
    fireEvent.mouseUp(drawn(para), { dx: linkDx + 120 });
    await act();
    assert.deepEqual(
      seen,
      ['https://dest.example'],
      'the drag did not navigate',
    );
    assert.ok(litIn(para).length > 0, 'the drag selected instead');
  },
);

test(
  'streaming keeps settled blocks: same retained node, growing tail',
  {
    skip: !FONTS,
  },
  async () => {
    const r = await renderX11(
      h(
        'box',
        { style: { flexGrow: 1, padding: 10 } },
        h(Markdown, { source: 'stable paragraph\n\nstreaming **bo' }),
      ),
      { fonts: FONTS!, width: 420, height: 300 },
    );
    const before = mdNodes();
    assert.equal(
      before[1].textContent(),
      'streaming bo',
      'implicit close, markers hidden',
    );

    await r.rerender(
      h(
        'box',
        { style: { flexGrow: 1, padding: 10 } },
        h(Markdown, { source: 'stable paragraph\n\nstreaming **bold** done' }),
      ),
    );
    const after = mdNodes();
    assert.equal(after[1].textContent(), 'streaming bold done');
    assert.equal(
      after[0],
      before[0],
      'the settled block kept its retained node across the append',
    );
  },
);

/** A retained block's props, as the renderer last handed them over. */
function runsOf(node: RichTextNode): unknown {
  return (node as unknown as { props: { runs: unknown } }).props.runs;
}

test('a block inserted mid-document leaves every block after it alone', async () => {
  // Keyed by index, the paragraph inserted at 6 took paragraph 6's key and
  // every paragraph after it took the next one's: all of them were handed
  // new props, and laid out again.
  const paras = Array.from({ length: 12 }, (_, i) => `Paragraph ${i}.`);
  const md = (list: string[]) =>
    h(Markdown, { source: list.join('\n\n'), partial: false });
  const r = await renderX11(md(paras), { backend: 'mock' });
  const before = mdNodes();
  const runs = before.map(runsOf);
  assert.equal(before.length, 12);

  const inserted = [...paras.slice(0, 6), 'Inserted.', ...paras.slice(6)];
  await r.rerender(md(inserted));
  const after = mdNodes();
  assert.equal(after.length, 13);
  assert.equal(after[6].textContent(), 'Inserted.');
  for (let i = 0; i < 12; i += 1) {
    const now = after[i < 6 ? i : i + 1];
    assert.ok(now === before[i], `paragraph ${i} kept its node`);
    assert.ok(runsOf(now) === runs[i], `and paragraph ${i} kept its props`);
  }

  // an edit updates its block where it stands, rather than replacing it
  const edited = inserted.slice();
  edited[3] = 'Paragraph 3, edited.';
  await r.rerender(md(edited));
  const edit = mdNodes();
  assert.ok(edit[3] === after[3], 'the edited paragraph kept its node');
  assert.equal(edit[3].textContent(), 'Paragraph 3, edited.');

  // …and taking the inserted block out again moves nothing either
  await r.rerender(md(paras));
  const back = mdNodes();
  assert.equal(back.length, 12);
  for (let i = 7; i < 13; i += 1) {
    assert.ok(back[i - 1] === after[i], `paragraph ${i - 1} kept its node`);
  }
});

test('a heading pushed off the top gets the margin the first one goes without', async () => {
  const r = await renderX11(
    h(Markdown, { source: '# Title\n\nText.', partial: false }),
    { backend: 'mock' },
  );
  const marginOf = (n: RichTextNode) =>
    (n as unknown as { style: { marginTop?: number } }).style.marginTop ?? 0;
  assert.equal(marginOf(mdNodes()[0]), 0);
  await r.rerender(
    h(Markdown, { source: 'Intro.\n\n# Title\n\nText.', partial: false }),
  );
  const [, heading] = mdNodes();
  assert.equal(heading.textContent(), 'Title');
  assert.ok(marginOf(heading) > 0, 'no longer first, it has a top margin');
});

// --- the display scale -------------------------------------------------------
//
// react-x11 hands a registered element two units (its docs/scale.md): `abs`
// and the layout are device pixels, while a synthetic event's `x`/`y` and a
// `TextRun.size` are logical. At 1x — every other test here — the two
// coincide, which is how a `hrefAtPoint` that subtracted `abs` from `ev.x`
// followed every link and then followed none on a retina panel, where the
// runs were also shaped at half their size. This runs at 2x.

test(
  'at a display scale of 2 a link click lands, and the text is its logical size',
  { skip: !FONTS },
  async () => {
    const seen: string[] = [];
    const doc = (scale: number): Promise<unknown> =>
      renderX11(
        h(
          'box',
          { style: { flexGrow: 1, padding: 10 } },
          h(Markdown, {
            source: '[go somewhere](https://dest.example) trailing text',
            onLink: (href: string) => seen.push(href),
          }),
        ),
        // A pinned display scale (react-x11's docs/scale.md): the headless
        // server resolves to exactly 1 on its own.
        { fonts: FONTS!, width: 420, height: 200, scale } as RenderX11Options,
      );
    await doc(1);
    const [one] = mdNodes();
    const heightAt1x = one.abs.height;
    await cleanup();

    await doc(2);
    const [para] = mdNodes();
    assert.ok(
      para.abs.height >= heightAt1x * 1.8,
      `a 14-pixel run is shaped at 28 device pixels: ${para.abs.height} tall against ${heightAt1x} at 1x`,
    );

    // The link's second character, from core's caret rect — device pixels,
    // the selection seam's contract.
    const caret = para.textCaretRect(1);
    assert.ok(caret, 'the paragraph is laid out');
    const x = caret.x + 1;
    const y = caret.y + caret.height / 2;
    assert.strictEqual(
      para.hrefAtPoint(x / 2, y / 2),
      'https://dest.example',
      'hrefAtPoint takes the logical point a mouse event carries',
    );

    const node = drawn(para);
    const dx = x - (node.abs.x + node.abs.width / 2);
    const dy = y - (node.abs.y + node.abs.height / 2);
    await act(async () => {
      fireEvent.mouseDown(node, { dx, dy });
      fireEvent.mouseUp(node, { dx, dy });
    });
    assert.deepEqual(seen, ['https://dest.example']);
  },
);

test(
  'a paragraph whose runs came back without their spans still answers hrefAtPoint, and selects',
  { skip: !FONTS },
  async () => {
    // ntk hands every laid-out run back with the span it came from; the
    // Cocoa engine hands back geometry alone. The paragraph's cached layouts
    // are replaced by views in that shape, so this runs on the in-process X
    // server with no macOS anywhere.
    await renderX11(
      h(Markdown, {
        source: '[go somewhere](https://dest.example) trailing text',
        'data-testname': 'md',
      }),
      { fonts: FONTS!, width: 420, height: 200 },
    );
    const [para] = mdNodes();
    const caret = para.textCaretRect(1);
    assert.ok(caret, 'the paragraph is laid out');
    const x = caret.x + 1;
    const y = caret.y + caret.height / 2;
    assert.strictEqual(
      para.hrefAtPoint(x, y),
      'https://dest.example',
      "with ntk's runs the link is found",
    );

    const layouts = (para as unknown as { _layouts: Map<string, unknown> })
      ._layouts;
    for (const [key, layout] of layouts) {
      if (layout) layouts.set(key, cocoaShapedLayout(layout as ShapedLayout));
    }
    assert.strictEqual(
      para.hrefAtPoint(x, y),
      null,
      'without spans there is no href to find — and no throw',
    );
    assert.ok(
      para.textRangeRects(0, 3).length >= 1,
      "a selection band needs only a run's geometry",
    );
  },
);

// --- what a list and a table are made of -------------------------------------
//
// A long document is mostly lists and tables, and every box in one is laid out
// and absolutized again on each width change. So an item that is one
// paragraph is that paragraph beside its marker, the marker is its own text,
// and a cell is its text — with the same pixels as the boxes they replaced,
// which were checked against each other case by case when they went.

type Shaped = DrawnNode & {
  kind: string;
  children: Shaped[];
  props: Record<string, unknown>;
};

const kindsOf = (node: Shaped): string =>
  node.children.map((c) => c.kind).join(' ');

test('a list item of one paragraph is its marker and the paragraph', async () => {
  await renderX11(
    h(Markdown, {
      source: '- one\n- two\n\n7. seven\n\n   and a second paragraph\n8. eight',
      partial: false,
    }),
  );
  const rows = screen
    .all((n) => {
      const kids = (n as Shaped).children ?? [];
      return (n as Shaped).kind === 'box' && kids[0]?.kind === 'text';
    })
    .map((n) => n as Shaped);
  assert.deepStrictEqual(rows.map(kindsOf), [
    'text richtext',
    'text richtext',
    'text box', // two paragraphs: the column keeps the gap between them
    'text richtext',
  ]);
  for (const row of rows) {
    assert.strictEqual(
      row.children[0].props.selectable,
      false,
      'a marker is not text a reader selects',
    );
  }
});

test('a table cell is its text, inset in its row as the padding was', async () => {
  for (const scale of [1, 2]) {
    await renderX11(
      h(Markdown, {
        source: '| a | b |\n| - | - |\n| left | right |',
        partial: false,
      }),
      { scale, ...(FONTS ? { fonts: FONTS } : null) },
    );
    const rows = screen
      .all((n) => {
        const kids = (n as Shaped).children ?? [];
        return (
          (n as Shaped).kind === 'box' &&
          kids.length === 2 &&
          kids.every((c) => c.kind === 'richtext')
        );
      })
      .map((n) => n as Shaped);
    assert.strictEqual(rows.length, 2, `the header and one row, at ${scale}x`);
    for (const row of rows) {
      const [first, second] = row.children.map((c) => c.abs);
      const left = first.x - row.abs.x;
      const between = second.x - (first.x + first.width);
      assert.ok(left > 0, `a cell is inset from its row's edge, at ${scale}x`);
      assert.strictEqual(
        between,
        left * 2,
        `two cells' texts are a padding apart from each side, at ${scale}x`,
      );
      // below the rule a divided row draws along its top
      const rule =
        (((row.props.style as Record<string, unknown>).borderTopWidth as
          number | undefined) ?? 0) * scale;
      assert.strictEqual(
        first.y - row.abs.y - rule,
        row.abs.y + row.abs.height - (first.y + first.height),
        `as far from the row's top as from its bottom, at ${scale}x`,
      );
    }
    await cleanup();
  }
});

test(
  'a copy of lists and a table leaves the markers out, and tabs the cells',
  { skip: !FONTS },
  async () => {
    const r = await renderX11(
      h(
        'box',
        { style: { flexGrow: 1, padding: 10 } },
        h(Markdown, {
          source:
            'Intro.\n\n- one\n- two, **bold**\n  - nested\n\n7. seven\n8. eight\n\n' +
            '| a | right |\n| - | -: |\n| c | 1 |\n| a wrapped cell | 22 |',
          partial: false,
        }),
      ),
      { fonts: FONTS!, width: 300, height: 400 },
    );
    const [intro] = mdNodes();
    await act(async () => {
      fireEvent.mouseDown(drawn(intro), {});
      fireEvent.mouseUp(drawn(intro), {});
    });
    await act(async () => {
      fireEvent.key(0x61 /* a */, { modifiers: ['Control'] });
    });
    await act(async () => {
      fireEvent.key(0x63 /* c */, { modifiers: ['Control'] });
    });
    assert.equal(
      await clipboardOf(r).read({ selection: 'CLIPBOARD' }),
      'Intro.\none\ntwo, bold\nnested\nseven\neight\na\tright\nc\t1\na wrapped cell\t22',
    );
  },
);

test('a code chip at the start of a line is claimed with the pad past the box', async () => {
  // A chip is padded two pixels past the run behind it, so at the start of
  // a line the pad lies outside the paragraph's box. Claimed by the box
  // alone, an edit left the old chip's pad behind as a column of chip one
  // pixel wide beside the paragraph, and drew the new chip without its own
  // (react-x11's `paintOverhang`).
  const scene = (source: string): ReturnType<typeof h> =>
    h('box', { style: { flexGrow: 1, padding: 10 } }, h(Markdown, { source }));
  const { ctx, rerender, windowNode } = await renderX11(
    scene('`inline code` at the start\n\nand `more code` later'),
    { backend: 'xserver', width: 320, height: 120 },
  );
  await act();
  const para = mdNodes()[0] as unknown as DrawnNode & {
    paintBounds(): { x: number };
  };
  assert.ok(
    para.paintBounds().x <= para.abs.x - 2,
    'the paragraph is claimed two pixels past its box',
  );
  const read = async (): Promise<Uint8ClampedArray> =>
    (
      await (
        ctx as unknown as {
          getImageData(
            x: number,
            y: number,
            w: number,
            h: number,
          ): Promise<{ data: Uint8ClampedArray }>;
        }
      ).getImageData(0, 0, 320, 120)
    ).data;
  for (const source of [
    'plain words at the start\n\nand `more code` later',
    '`code again` at the start\n\nand plain words later',
  ]) {
    await act(() => rerender(scene(source)));
    const frame = await read();
    await act(() => {
      (windowNode as unknown as { invalidate(all: boolean): void }).invalidate(
        true,
      );
    });
    const whole = await read();
    assert.ok(
      Buffer.from(frame).equals(Buffer.from(whole)),
      `after ${JSON.stringify(source)} the frame and a full repaint differ`,
    );
  }
});

test('inline code with spaces is one chip, with no darker band at a space (#763)', async () => {
  // The layout hands `npm run dev` back a run a word, and each run's chip
  // was padded two pixels past it, so under the translucent fill two
  // neighbours overlapped in a band four pixels wide, darker, at each
  // space. Down each column of the chip the lightest pixel is the chip's
  // own fill — no glyph covers a column top to bottom — and it is the same
  // fill across the chip.
  const { ctx } = await renderX11(
    h(
      'box',
      { style: { width: 320, padding: 10, backgroundColor: '#ffffff' } },
      h(Markdown, { source: 'run `npm run dev` now' }),
    ),
    { backend: 'xserver', width: 340, height: 60 },
  );
  await act();
  const [para] = mdNodes();
  type Run = {
    x: number;
    width: number;
    span?: { bg?: string };
    run?: {
      font: { metrics(size: number): { ascent: number; descent: number } };
      size: number;
    };
  };
  const layout = (
    para as unknown as {
      paintLayout(): { lines: { baseline: number; runs: Run[] }[] };
    }
  ).paintLayout();
  const [first] = layout.lines;
  const chipped = first.runs.filter((r) => r.span?.bg);
  assert.ok(chipped.length > 1, 'the code is laid out a run a word');
  const { ascent, descent } = chipped[0].run!.font.metrics(
    chipped[0].run!.size,
  );
  const { x, y } = para.abs;
  // inside the chip's edges, a pixel clear of each
  const left = Math.ceil(x + chipped[0].x - 2) + 1;
  const last = chipped[chipped.length - 1];
  const right = Math.floor(x + last.x + last.width + 2) - 1;
  const top = Math.ceil(y + first.baseline - ascent) + 1;
  const bottom = Math.floor(y + first.baseline + descent) - 1;
  const w = right - left;
  const rows = bottom - top;
  const data = (
    await (
      ctx as unknown as {
        getImageData(
          x: number,
          y: number,
          w: number,
          h: number,
        ): Promise<{ data: Uint8ClampedArray }>;
      }
    ).getImageData(left, top, w, rows)
  ).data;
  const fills = new Map<number, number[]>();
  for (let col = 0; col < w; col++) {
    let lightest = 0;
    for (let row = 0; row < rows; row++) {
      lightest = Math.max(lightest, data[(row * w + col) * 4]);
    }
    const at = fills.get(lightest) ?? [];
    at.push(left + col);
    fills.set(lightest, at);
  }
  assert.strictEqual(
    fills.size,
    1,
    `one chip fill across x ${left}–${right}: ${[...fills]
      .map(([red, xs]) => `red ${red} at ${xs.join(',')}`)
      .join('; ')}`,
  );
});

/** A line of code longer than any viewport these tests give it. */
const LONG_LINE =
  'const answer = someFunctionWithAVeryLongName(argumentNumberOne, ' +
  'argumentNumberTwo, argumentNumberThree);';

/** The one box that scrolls — the code's viewport. */
function viewportBox(): {
  scrollTo(to: { x: number; y: number }): void;
  scrollX: number;
} {
  const [box] = screen.all(
    (n) =>
      (n as unknown as { kind: string }).kind === 'box' &&
      (n as unknown as { style?: { overflow?: string } }).style?.overflow ===
        'scroll',
  );
  assert.ok(box, 'a viewport');
  return box as unknown as {
    scrollTo(to: { x: number; y: number }): void;
    scrollX: number;
  };
}

test('a fence’s long line scrolls inside the fence, and draws nothing past it', async () => {
  // Stretched to the fence, the code's box held none of a long line past
  // it, so core heard that nothing in the fence reached outside and left
  // it unclipped: the rest of the line was drawn across whatever stood
  // beside the document, and nothing could scroll to it.
  const { ctx } = await renderX11(
    h(
      'box',
      { style: { width: 240, padding: 10, backgroundColor: '#ffffff' } },
      h(Markdown, { source: '```js\n' + LONG_LINE + '\n```\n' }),
    ),
    { backend: 'xserver', width: 400, height: 120 },
  );
  await act();
  const beside = (
    await (
      ctx as unknown as {
        getImageData(
          x: number,
          y: number,
          w: number,
          h: number,
        ): Promise<{ data: Uint8ClampedArray }>;
      }
    ).getImageData(262, 0, 138, 120)
  ).data;
  let inked = 0;
  for (let i = 0; i < beside.length; i += 4) if (beside[i] < 200) inked++;
  assert.strictEqual(inked, 0, 'nothing drawn beside the document');
  const viewport = viewportBox();
  await act(() => viewport.scrollTo({ x: 200, y: 0 }));
  assert.strictEqual(viewport.scrollX, 200);
});

/** A GFM table of `count` body rows. */
function tableSource(count: number, wide = ''): string {
  const rows = Array.from(
    { length: count },
    (_, i) => `| ${i} | item-${i % 7} |`,
  );
  if (wide) rows.push(`| x | ${wide} |`);
  return `| # | name |\n|---|---|\n${rows.join('\n')}\n`;
}

function textNodes(): RichTextNode[] {
  return screen
    .all((n) => n instanceof RichTextNode)
    .map((n) => n as unknown as RichTextNode);
}

function runsIn(node: RichTextNode): unknown {
  return (node.props as unknown as { runs: unknown }).runs;
}

test('a table that streams keeps the rows it had', async () => {
  // A table is one block, whose source changes with every row a stream
  // adds: it was measured cell by cell and rebuilt row by row for each,
  // laying every row out again. The rows it had keep their elements.
  const r = await renderX11(
    h(Markdown, { source: tableSource(30), partial: true }),
    {
      backend: 'mock',
    },
  );
  const before = textNodes().map(runsIn);
  await act(() =>
    r.rerender(
      h(Markdown, {
        source: `${tableSource(30)}| 30 | item-2 |\n`,
        partial: true,
      }),
    ),
  );
  const after = textNodes().map(runsIn);
  assert.equal(after.length, before.length + 2, 'one row of two cells more');
  for (let i = 0; i < before.length; i++) {
    assert.strictEqual(after[i], before[i], `cell ${i} was not rebuilt`);
  }
});

test('a row that widens a column lays every row out at the new width', async () => {
  const r = await renderX11(h(Markdown, { source: tableSource(3) }), {
    backend: 'mock',
  });
  const width = () =>
    (textNodes()[3]!.props as unknown as { style: { width: number } }).style
      .width;
  const narrow = width();
  await act(() =>
    r.rerender(
      h(Markdown, {
        source: tableSource(3, 'a much wider cell than the rest'),
      }),
    ),
  );
  assert.ok(width() > narrow, `${narrow} → ${width()}`);
});
