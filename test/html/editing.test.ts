// The editing commands, `document.execCommand` and its queries, through a
// page's scripts (`src/html/scripts/editing.ts`): what each does to the tree
// and the selection, what it answers, what it tells, and what undoes it.
import { afterEach, test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import {
  act,
  cleanup,
  fireEvent,
  renderX11,
  screen,
  waitFor,
} from 'react-x11/test';
import {
  XK_BACKSPACE,
  XK_DELETE,
  XK_DOWN,
  XK_END,
  XK_HOME,
  XK_LEFT,
  XK_RETURN,
  XK_RIGHT,
  XK_UP,
} from 'react-x11/keysyms';
import { ThemeProvider } from 'react-x11';
import type { DrawnNode } from 'react-x11';

import { Html, useHtmlHandle } from '../../src/html/index.js';
import type { HtmlHandle } from '../../src/html/index.js';
import { preloadHtmlScripts, useScripts } from '../../src/html/scripts/hook.js';
import type {
  ScriptRunner,
  ScriptsOptions,
} from '../../src/html/scripts/runner.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { FONTS, pixelsIn } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

/** Skipped where this runtime runs no page's scripts (`SCRIPTS_CONTAINED`). */
const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

const PAGE = 'https://example.test/page.html';

/** What a condition is waited for, on a slow machine. */
const WAIT = { timeout: 20_000 };

async function settle(ms = 20) {
  for (let i = 0; i < 4; i += 1) {
    await act(() => new Promise((r) => setTimeout(r, ms / 4)));
  }
}

interface Page {
  /** Run a script in the page, and what it then wrote to `#out`, as JSON. */
  run(code: string): Promise<unknown>;
  /** Keys typed at what has the focus, each a letter, `Enter`,
   *  `Backspace`, `Delete`, an arrow, `Home` or `End`, after the modifiers
   *  it is a chord of:
   *  `Control+z`. */
  type(...keys: string[]): Promise<void>;
  logs: string[];
  result: Awaited<ReturnType<typeof renderX11>>;
}

/** The modifiers a chord in these tests is typed with. */
type Modifier = 'Control' | 'Shift' | 'Alt';

const KEYSYMS: Record<string, number> = {
  Enter: XK_RETURN,
  Backspace: XK_BACKSPACE,
  Delete: XK_DELETE,
  ArrowLeft: XK_LEFT,
  ArrowRight: XK_RIGHT,
  ArrowUp: XK_UP,
  ArrowDown: XK_DOWN,
  Home: XK_HOME,
  End: XK_END,
};

/** A page whose scripts run, `source` after a `#out` its scripts write
 *  JSON to, in a window keys can be typed in. */
async function open(source: string): Promise<Page> {
  const logs: string[] = [];
  let handle: HtmlHandle | null = null;
  let runner: (() => ScriptRunner | null) | null = null;
  const seams: ScriptsOptions = {
    userAgent: 'test',
    language: 'en-US',
    viewport: () => ({
      width: 400,
      height: 300,
      scrollX: 0,
      scrollY: 0,
      zoom: 1,
      dpr: 1,
      left: 0,
      top: 0,
    }),
    scrollTo: () => {},
    navigate: () => {},
    reload: () => {},
    go: () => {},
    log: (level, text) => void logs.push(`${level}: ${text}`),
    title: () => {},
    fetch: async () => {
      throw new Error('no network');
    },
    load: async () => null,
    onTimeout: () => {},
  };
  function Page() {
    const held = useHtmlHandle();
    handle = held;
    const scripts = useScripts(true, held, PAGE, seams);
    runner = () => scripts.runner?.() ?? null;
    return h(Html, {
      source: `<!doctype html><p id=out></p>${source}`,
      partial: false,
      ref: held.ref,
      baseUrl: PAGE,
      ...scripts,
    });
  }
  const result = await renderX11(
    h(
      ThemeProvider,
      { colorScheme: 'light' } as Record<string, unknown>,
      h('box', { style: { width: 400, flexDirection: 'column' } }, h(Page)),
    ),
    FONTS
      ? { width: 440, height: 400, fonts: FONTS }
      : { width: 440, height: 400 },
  );
  await settle();
  const read = (): unknown => {
    const out = findText(handle!.document as unknown as Node, 'out');
    if (!out) throw new Error(`nothing written: ${logs.join('\n')}`);
    return JSON.parse(out);
  };
  return {
    logs,
    result,
    async run(code) {
      if (code) {
        await act(async () => runner!()?.engine.exec(code, 'test', 0));
        await settle();
      }
      return read();
    },
    async type(...keys) {
      for (const typed of keys) {
        const parts = typed.length > 1 ? typed.split('+') : [typed];
        const key = parts.pop()!;
        const modifiers = parts as Modifier[];
        const sym = KEYSYMS[key];
        await act(async () =>
          sym === undefined
            ? fireEvent.char(key, { modifiers })
            : fireEvent.key(sym, { modifiers }),
        );
        await settle();
      }
    },
  };
}

interface Node {
  attribs?: Record<string, string>;
  children?: Node[];
  data?: string;
}
function textOf(node: Node): string {
  if (typeof node.data === 'string') return node.data;
  return (node.children ?? []).map(textOf).join('');
}
function findText(node: Node, id: string): string {
  if (node.attribs?.id === id) return textOf(node);
  for (const kid of node.children ?? []) {
    const found = findText(kid, id);
    if (found) return found;
  }
  return '';
}

/** A page with an editing host, `#e`, holding `html`, and two helpers for
 *  its scripts: `report(...)` writes what it is handed to `#out`, and
 *  `select(a, ao, b, bo)` selects from one point to another. */
function editor(html: string, attrs = 'contenteditable'): Promise<Page> {
  return open(
    `<div id=e ${attrs}>${html}</div><p>after</p><script>
      const e = document.getElementById('e');
      function report(...xs) { document.getElementById('out').textContent = JSON.stringify(xs); }
      function select(a, ao, b, bo) { getSelection().setBaseAndExtent(a, ao, b ?? a, bo ?? ao); }
      report();
    </script>`,
  );
}

test('queryCommandIndeterm is the name the standard and every engine give it, and says whether what is selected is mixed', async () => {
  const p = await editor('a<b>b</b>');
  assert.deepEqual(
    await p.run(`
      select(e, 0, e, 2);
      const all = [document.queryCommandIndeterm('bold'), document.queryCommandState('bold')];
      select(e.lastChild.firstChild, 0, e.lastChild.firstChild, 1);
      report(all, [document.queryCommandIndeterm('bold'), document.queryCommandState('bold')],
        'queryCommandIndeterminate' in document);`),
    [[true, false], [false, true], false],
  );
});

test('bold, italic, a link and a colour wrap what is selected as the editing specification has it, and the queries say so after', async () => {
  const p = await editor('foobarbaz');
  assert.deepEqual(
    await p.run(`
      select(e.firstChild, 3, e.firstChild, 6);
      const out = [document.execCommand('bold'), e.innerHTML, document.queryCommandState('bold')];
      document.execCommand('italic');
      out.push(e.innerHTML);
      document.execCommand('bold');
      out.push(e.innerHTML, document.queryCommandState('bold'), document.queryCommandState('italic'));
      document.execCommand('createLink', false, 'https://example.test/');
      out.push(e.innerHTML);
      document.execCommand('unlink');
      out.push(e.innerHTML);
      document.execCommand('styleWithCSS', false, 'true');
      document.execCommand('foreColor', false, '#ff0000');
      out.push(
        e.innerHTML.replace(/ style="[^"]*"/, ''),
        getComputedStyle(e.querySelector('span')).color,
        document.queryCommandValue('foreColor'),
      );
      report(...out);`),
    [
      true,
      'foo<b>bar</b>baz',
      true,
      // the new style outside what was there, as Firefox has it: Chromium
      // nests it inside, `foo<b><i>bar</i></b>baz`
      'foo<i><b>bar</b></i>baz',
      'foo<i>bar</i>baz',
      false,
      true,
      'foo<a href="https://example.test/"><i>bar</i></a>baz',
      'foo<i>bar</i>baz',
      'foo<span><i>bar</i></span>baz',
      'rgb(255, 0, 0)',
      'rgb(255, 0, 0)',
    ],
  );
});

test("lists, blocks, indentation and alignment are the editing specification's", async () => {
  const p = await editor('<p>one</p><p>two</p>');
  assert.deepEqual(
    await p.run(`
      select(e, 0, e, 2);
      const out = [];
      document.execCommand('insertUnorderedList');
      out.push(e.innerHTML, document.queryCommandState('insertUnorderedList'));
      document.execCommand('insertOrderedList');
      out.push(e.innerHTML);
      document.execCommand('insertOrderedList');
      out.push(e.innerHTML);
      select(e.firstChild.firstChild, 1);
      document.execCommand('formatBlock', false, '<h1>');
      out.push(e.innerHTML, document.queryCommandValue('formatBlock'));
      document.execCommand('indent');
      out.push(e.innerHTML);
      document.execCommand('outdent');
      document.execCommand('justifyCenter');
      out.push(e.innerHTML, document.queryCommandState('justifyCenter'));
      report(...out);`),
    [
      '<ul><li>one</li><li>two</li></ul>',
      true,
      '<ol><li>one</li><li>two</li></ol>',
      // out of a list, each item a line of the default container's
      '<div>one</div><div>two</div>',
      '<h1>one</h1><div>two</div>',
      'h1',
      '<blockquote><h1>one</h1></blockquote><div>two</div>',
      // the specification's: a div of the alignment around the block,
      // and the div after, which has no alignment, left as it is
      '<div style="text-align: center;"><h1>one</h1></div><div>two</div>',
      true,
    ],
  );
});

test('a font size is read in the legacy sizes of the document, whose medium is its own', async () => {
  // the palette's font size is the document's medium, which is no 16px, so a
  // table of a browser's pixels would read every size one too small
  const p = await editor('<font size=4>big</font><font size=+2>bigger</font>');
  assert.deepEqual(
    await p.run(`
      const [big, bigger] = e.children;
      select(big.firstChild, 1);
      const out = [document.queryCommandValue('fontSize')];
      select(bigger.firstChild, 1);
      out.push(document.queryCommandValue('fontSize'));
      select(e.firstChild.firstChild, 0, e.firstChild.firstChild, 3);
      document.execCommand('fontSize', false, '6');
      out.push(e.firstChild.outerHTML, document.queryCommandValue('fontSize'));
      report(...out);`),
    ['4', '5', '<font size="6">big</font>', '6'],
  );
});

test('a <font size> is a size keyword, a step up or down from 3 where it has a sign, as HTML parses a legacy font size', async () => {
  const p = await open(`<div id=m style="font-size: medium">
      <font size=1>a</font><font size=+1>b</font><font size=-1>c</font>
      <font size=7>d</font><font size=" 5x">e</font><font size=0>f</font>
      <span style="font-size: xxx-large">g</span></div>
    <script>
      const sizes = [...document.getElementById('m').children].map((el) => getComputedStyle(el).fontSize);
      const medium = parseFloat(getComputedStyle(document.getElementById('m')).fontSize);
      document.getElementById('out').textContent = JSON.stringify(sizes.map((s) => +(parseFloat(s) / medium).toFixed(4)));
    </script>`);
  assert.deepEqual(
    await p.run(''),
    // x-small, large, small, xxx-large, x-large, x-small, xxx-large
    [0.625, 1.125, 0.8125, 3, 1.5, 0.625, 3],
  );
});

test('a colour an attribute names is read as HTML reads a legacy colour value, which needs no #', async () => {
  // what the editing commands read back of a `<font color>` a page wrote
  const p = await open(`<div id=m>
      <font color=0000ff>a</font><font color=chucknorris>b</font>
      <font color=transparent>c</font><font color="#abc">d</font>
      <span bgcolor=ff0000>e</span><table bgcolor=00ff00><tr><td>f</table></div>
    <script>
      const m = document.getElementById('m');
      document.getElementById('out').textContent = JSON.stringify([
        ...[...m.querySelectorAll('font')].map((el) => getComputedStyle(el).color),
        getComputedStyle(m.querySelector('table')).backgroundColor,
        getComputedStyle(m).color,
      ]);
    </script>`);
  const colors = (await p.run('')) as string[];
  const inherited = colors.pop();
  if (colors[2] === inherited) colors[2] = 'inherited';
  assert.deepEqual(colors, [
    'rgb(0, 0, 255)',
    'rgb(192, 0, 0)',
    // no colour, so the text's own
    'inherited',
    'rgb(170, 187, 204)',
    'rgb(0, 255, 0)',
  ]);
});

test('innerHTML writes a no-break space as &nbsp; and every letter past ASCII as itself, as HTML serializes a fragment', async () => {
  const p = await open(`<div id=m title="日本 é ">a ö 日本語</div>
    <script>
      document.getElementById('out').textContent = JSON.stringify(document.getElementById('m').outerHTML);
    </script>`);
  assert.equal(
    await p.run(''),
    '<div id="m" title="日本 é&nbsp;">a&nbsp;ö 日本語</div>',
  );
});

test('an edit a command makes is told as an input alone, its inputType and its data as Chromium tells them', async () => {
  const p = await editor('abc');
  assert.deepEqual(
    await p.run(`
      const told = [];
      e.addEventListener('beforeinput', (ev) => told.push('before:' + ev.inputType));
      e.addEventListener('input', (ev) => told.push(ev.inputType + ':' + ev.data + ':' + ev.cancelable));
      select(e.firstChild, 0, e.firstChild, 3);
      document.execCommand('bold');
      document.execCommand('foreColor', false, '#FF0000');
      document.execCommand('fontName', false, 'monospace');
      document.execCommand('createLink', false, 'x.html');
      getSelection().collapseToEnd();
      document.execCommand('insertText', false, 'd');
      // a caret that makes nothing bold changes nothing, and tells nothing
      document.execCommand('bold');
      report(told);`),
    [
      [
        'formatBold:null:false',
        'formatFontColor:rgb(255, 0, 0):false',
        'formatFontName:monospace:false',
        'insertLink:x.html:false',
        'insertText:d:false',
      ],
    ],
  );
});

test('an execCommand made while another runs, from its input event, does nothing and answers false', async () => {
  // WPT's recursive-exec-command-calls, w3c/editing#200
  const p = await editor('');
  assert.deepEqual(
    await p.run(`
      e.focus();
      const answers = [];
      e.addEventListener('input', () => {
        answers.push(document.execCommand('insertText', false, 'b'));
      });
      document.execCommand('insertText', false, 'a');
      // and one after it is a command again
      const again = document.execCommand('insertText', false, 'c');
      report(e.textContent, answers, again);`),
    ['ac', [false, false], true],
  );
});

test('a bold or a colour the caret holds is carried over to what is typed next, by key or by command', async () => {
  const p = await editor('ab');
  await p.run(`
    e.focus();
    select(e.firstChild, 1);
    document.execCommand('bold');
    report(e.innerHTML, document.queryCommandState('bold'));`);
  await p.type('x');
  assert.deepEqual(
    await p.run(`
      const keyed = e.innerHTML;
      document.execCommand('foreColor', false, 'blue');
      document.execCommand('insertText', false, 'y');
      report(keyed, e.innerHTML);`),
    ['a<b>x</b>b', 'a<b>x<font color="#0000ff">y</font></b>b'],
  );
});

test('a selection reads no <br> outside it, and keeps a space it cuts in the middle of a line', async () => {
  // Selection.toString() is what a copy takes (WPT's clipboard-copy-
  // selection-line-break, copy-paste-in-styled-inline-editing-host and
  // plain-text-copy-paste-of-paragraph-ending-with-non-layed-out-content)
  const p = await editor('ABC DEF GHI<br><span id=s>second</span>');
  assert.deepEqual(
    await p.run(`
      const t = e.firstChild;
      select(t, 4, t, 8);
      const cut = getSelection().toString();
      getSelection().selectAllChildren(document.getElementById('s'));
      const after = getSelection().toString();
      select(e, 1, e, 2);
      const br = getSelection().toString();
      report(cut, after, br);`),
    ['DEF ', 'second', '\n'],
  );
});

test('a style attribute says text-decoration as the shorthand it was set to, and an underline command writes it so', async () => {
  // CSSOM 6.7.2; WPT's editing/run/underline and strikethrough
  const p = await editor('abc');
  assert.deepEqual(
    await p.run(`
      select(e.firstChild, 0, e.firstChild, 3);
      document.execCommand('styleWithCSS', false, 'true');
      document.execCommand('underline');
      const lined = e.innerHTML;
      select(e.firstChild.firstChild, 0, e.firstChild.firstChild, 3);
      document.execCommand('underline');
      const plain = e.innerHTML;
      const s = document.createElement('i'), said = [];
      const read = () => said.push(s.getAttribute('style'));
      s.style.textDecoration = 'overline dotted green'; read();
      said.push(s.style.textDecorationLine, s.style.textDecorationColor);
      s.style.textDecorationStyle = 'solid'; read();
      s.style.setProperty('text-decoration-line', 'underline', 'important'); read();
      s.style.cssText = ''; s.style.textBox = 'trim-both cap alphabetic'; read();
      report(lined, plain, said);`),
    [
      '<span style="text-decoration: underline;">abc</span>',
      'abc',
      [
        'text-decoration: overline dotted green;',
        'overline',
        'green',
        'text-decoration: overline green;',
        'text-decoration-line: underline !important; text-decoration-thickness: auto; text-decoration-style: solid; text-decoration-color: green;',
        'text-box: cap alphabetic;',
      ],
    ],
  );
});

test('an inline-flex box with nothing written in it breaks no line of a selection’s text', async () => {
  // WPT's plain-text-copy-paste-of-paragraph-ending-with-non-layed-out-content
  const p = await editor(
    '<span>test<div style="display: inline-flex"><button> </button></div>;</span>' +
      '<p>a<span style="display: inline-flex"><b>b</b></span>c</p>',
  );
  assert.deepEqual(
    await p.run(`
      getSelection().selectAllChildren(e.firstChild);
      const empty = getSelection().toString();
      getSelection().selectAllChildren(e.lastChild);
      report(empty, getSelection().toString());`),
    ['test;', 'a\nb\nc'],
  );
});

test('typed white space stays visible: a space where it would collapse is a no-break one, and goes back to a space once a letter follows it', async () => {
  const p = await editor('a');
  await p.run('e.focus(); select(e.firstChild, 1);');
  await p.type(' ');
  const one = await p.run('report(e.innerHTML)');
  await p.type(' ', 'b');
  assert.deepEqual(
    [one, await p.run('report(e.innerHTML)')],
    [['a&nbsp;'], ['a&nbsp; b']],
  );
});

test('a line a delete empties keeps a <br> where it stood between blocks, and an inline host emptied keeps none', async () => {
  // as Blink has it (WPT's insert-br-tag-on-text-node-removal-with-non-
  // editable-elements and br-tag-not-added-with-inline-root-editable-element)
  const p = await editor(
    '<div contenteditable=false>x</div>B<div contenteditable=false>y</div>',
  );
  assert.deepEqual(
    await p.run(`
      const t = e.childNodes[1];
      select(t, 1);
      document.execCommand('delete');
      const between = e.innerHTML;
      const host = document.createElement('span');
      host.setAttribute('contenteditable', '');
      host.textContent = 'D';
      document.body.append(host);
      select(host.firstChild, 1);
      document.execCommand('delete');
      report(between, host.innerHTML);`),
    [
      '<div contenteditable="false">x</div><br><div contenteditable="false">y</div>',
      '',
    ],
  );
});

test('Enter puts in a paragraph, Backspace at its start joins it to the one before, and Delete at an end the one after', async () => {
  const p = await editor('<p>abc</p>');
  await p.run('e.focus(); select(e.firstChild.firstChild, 1);');
  await p.type('Enter');
  const split = await p.run('report(e.innerHTML)');
  await p.type('Backspace');
  const joined = await p.run('report(e.innerHTML)');
  await p.run('select(e.firstChild.firstChild, 1); report()');
  await p.type('Enter');
  await p.run('select(e.firstChild.firstChild, 1); report()');
  await p.type('Delete');
  assert.deepEqual(
    [split, joined, await p.run('report(e.innerHTML)')],
    [['<p>a</p><p>bc</p>'], ['<p>abc</p>'], ['<p>abc</p>']],
  );
});

(FONTS && SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip)(
  'the arrow keys, Home and End move the caret of an editing host, onto an empty line and from block to block, and with Shift the selection',
  async () => {
    // a key moved nothing in one, and an empty line was no place at all
    const p = await editor(
      '<div>abc def</div><div id=b><br></div><div>gh<span contenteditable=false>no</span>i</div>',
    );
    await p.run(`function at() {
        const s = getSelection();
        const point = (n, o) => (n.nodeType === 3 ? n.data : n.id || n.localName) + ':' + o;
        const focus = point(s.focusNode, s.focusOffset);
        return s.isCollapsed ? focus : point(s.anchorNode, s.anchorOffset) + '-' + focus;
      }
      e.style.font = '16px/20px monospace';
      e.focus(); select(e.firstChild.firstChild, 6); report()`);
    const word =
      ((await p.run('report(navigator.platform)')) as string[])[0] ===
      'MacIntel'
        ? 'Alt'
        : 'Control';
    const seen: string[] = [];
    for (const key of [
      'ArrowRight',
      // from the end of a block to the next, whose one line is empty
      'ArrowRight',
      'ArrowRight',
      'ArrowLeft',
      'ArrowLeft',
      // a line down and on, keeping to where it was across
      'ArrowDown',
      'ArrowDown',
      'ArrowUp',
      'ArrowUp',
      `${word}+ArrowLeft`,
      `${word}+ArrowLeft`,
      'Shift+End',
      // the end the arrow points at, of what was selected
      'ArrowLeft',
      'Shift+ArrowRight',
      'End',
      'Home',
      'ArrowDown',
      'ArrowDown',
      'End',
      // past what is not editable, never into it
      'ArrowLeft',
      'ArrowLeft',
      'ArrowLeft',
    ]) {
      await p.type(key);
      seen.push(`${key} ${((await p.run('report(at())')) as string[])[0]}`);
    }
    assert.deepEqual(seen, [
      'ArrowRight abc def:7',
      'ArrowRight b:0',
      'ArrowRight gh:0',
      'ArrowLeft b:0',
      'ArrowLeft abc def:7',
      'ArrowDown b:0',
      'ArrowDown i:1',
      'ArrowUp b:0',
      'ArrowUp abc def:7',
      `${word}+ArrowLeft abc def:4`,
      `${word}+ArrowLeft abc def:0`,
      'Shift+End abc def:0-abc def:7',
      'ArrowLeft abc def:0',
      'Shift+ArrowRight abc def:0-abc def:1',
      'End abc def:7',
      'Home abc def:0',
      'ArrowDown b:0',
      'ArrowDown gh:0',
      'End i:1',
      'ArrowLeft i:0',
      'ArrowLeft div:1',
      'ArrowLeft gh:1',
    ]);
  },
);

test('undo puts an edit back and redo makes it again, keeping each node the node it was; typing is one step until something else is done', async () => {
  const p = await editor('<p id=p>foo</p>');
  assert.deepEqual(
    await p.run(`
      const held = document.getElementById('p');
      const out = [document.queryCommandSupported('undo'), document.queryCommandEnabled('undo')];
      const told = [];
      e.addEventListener('input', (ev) => told.push(ev.inputType));
      select(held.firstChild, 0, held.firstChild, 3);
      document.execCommand('bold');
      out.push(e.innerHTML, document.queryCommandEnabled('undo'));
      out.push(document.execCommand('undo'), e.innerHTML, e.firstChild === held, getSelection().toString());
      out.push(document.queryCommandEnabled('redo'), document.execCommand('redo'), e.innerHTML);
      out.push(document.execCommand('undo'), document.execCommand('undo'), e.innerHTML, told);
      e.focus();
      select(held.firstChild, 3);
      report(...out);`),
    [
      true,
      false,
      '<p id="p"><b>foo</b></p>',
      true,
      true,
      '<p id="p">foo</p>',
      true,
      'foo',
      true,
      true,
      '<p id="p"><b>foo</b></p>',
      true,
      // nothing left to undo
      false,
      '<p id="p">foo</p>',
      ['formatBold', 'historyUndo', 'historyRedo', 'historyUndo'],
    ],
  );
  await p.type('x', 'y', 'z', 'Enter', 'w');
  const typed = await p.run('report(e.innerHTML)');
  // the paragraph and what was typed after it, then the typing before it
  await p.type('Control+z', 'Control+z');
  const undone = await p.run('report(e.innerHTML)');
  await p.type('Control+z');
  const all = await p.run('report(e.innerHTML)');
  await p.type('Control+Shift+z');
  assert.deepEqual(
    [typed, undone, all, await p.run('report(e.innerHTML)')],
    [
      ['<p id="p">fooxyz</p><p>w</p>'],
      ['<p id="p">fooxyz</p>'],
      ['<p id="p">foo</p>'],
      ['<p id="p">fooxyz</p>'],
    ],
  );
});

test('insertHTML leaves the caret after what it put in, where the next edit goes', async () => {
  const p = await editor('foobar');
  assert.deepEqual(
    await p.run(`
      select(e.firstChild, 3);
      document.execCommand('insertHTML', false, 'ab<b>c</b>d');
      document.execCommand('insertText', false, 'X');
      report(e.innerHTML);`),
    ['fooab<b>c</b>dXbar'],
  );
});

test('insertHTML with elements in it splits the inline elements the caret is in and goes between them, and text alone goes inside', async () => {
  const p = await editor('<b>ac</b>');
  assert.deepEqual(
    await p.run(`
      select(e.firstChild.firstChild, 1);
      document.execCommand('insertHTML', false, '<i>b</i>');
      var html = e.innerHTML;
      var italic = document.queryCommandState('italic');
      var bold = document.queryCommandState('bold');
      select(e.lastChild.firstChild, 0);
      document.execCommand('insertHTML', false, 'xyz');
      report(html, italic, bold, e.innerHTML);`),
    ['<b>a</b><i>b</i><b>c</b>', true, false, '<b>a</b><i>b</i><b>xyzc</b>'],
  );
});

test('a focused editing host takes the caret, an empty one takes a rule, and one last in the document is edited as any', async () => {
  const p = await open(`<div id=e contenteditable></div>
    <script>
      const e = document.getElementById('e');
      e.focus();
      const out = [document.execCommand('insertText', false, 'abc'), e.innerHTML];
      e.innerHTML = '';
      document.execCommand('insertHorizontalRule');
      out.push(e.innerHTML);
      const last = document.createElement('div');
      last.contentEditable = 'true';
      last.innerHTML = '<div>abc</div>';
      document.documentElement.appendChild(last);
      last.focus();
      getSelection().collapse(last.firstChild.firstChild, 3);
      out.push(document.execCommand('delete'), last.innerHTML);
      document.getElementById('out').textContent = JSON.stringify(out);
    </script>`);
  assert.deepEqual(await p.run(''), [
    true,
    'abc',
    '<hr>',
    true,
    '<div>ab</div>',
  ]);
});

test('with nothing selected the queries answer and nothing is edited, and a plaintext-only host takes text and no formatting', async () => {
  const p = await editor(
    '<div>A</div><div>B</div>',
    'contenteditable=plaintext-only',
  );
  assert.deepEqual(
    await p.run(`
      getSelection().removeAllRanges();
      const none = [
        document.queryCommandState('bold'), document.queryCommandValue('foreColor'),
        document.queryCommandIndeterm('bold'), document.execCommand('bold'),
      ];
      select(e.firstChild.firstChild, 0, e.firstChild.firstChild, 1);
      const plain = [document.queryCommandEnabled('bold'), document.execCommand('bold'), e.innerHTML];
      select(e.firstChild.firstChild, 1);
      plain.push(document.execCommand('forwardDelete'), e.innerHTML);
      report(none, plain);`),
    [
      [false, '', false, false],
      [false, false, '<div>A</div><div>B</div>', true, '<div>AB</div>'],
    ],
  );
});

test("a plaintext-only host's insertParagraph and insertLineBreak commands are a rich host's, and Enter's line feed stays text", async () => {
  const p = await editor('<p>AB</p>', 'contenteditable=plaintext-only');
  assert.deepEqual(
    await p.run(`
      select(e.firstChild.firstChild, 1);
      document.execCommand('insertParagraph');
      const paragraph = e.innerHTML;
      e.innerHTML = 'AB';
      select(e.firstChild, 1);
      document.execCommand('insertLineBreak');
      report(paragraph, e.innerHTML);`),
    ['<p>A</p><p>B</p>', 'A<br>B'],
  );
});

test('Enter in a plaintext-only host breaks its line by the white space where it goes, and a line it ends is held by a <br>', async () => {
  // WPT's plaintext-only/insertLineBreak, as Chromium has it: a line feed
  // where the white space keeps one and a `<br>` where it does not, and the
  // padding break no part of the text
  const p = await editor('AB', 'contenteditable=plaintext-only');
  await p.run(`
    window.types = [];
    e.addEventListener('beforeinput', (ev) => types.push(ev.inputType));
    e.style.whiteSpace = 'normal';
    e.focus();
    select(e.firstChild, 1);
    report();`);
  await p.type('Enter');
  const normal = await p.run('report(e.innerHTML)');
  await p.run(`
    e.style.whiteSpace = 'pre-wrap';
    e.innerHTML = 'AB';
    select(e.firstChild, 2);
    report();`);
  await p.type('Enter');
  const kept = await p.run('report(e.innerHTML, types)');
  const command = await p.run(`
    e.innerHTML = '<ul><li>AB</li></ul>';
    select(e.firstChild.firstChild.firstChild, 2);
    document.execCommand('insertLineBreak');
    report(e.innerHTML);`);
  assert.deepEqual(
    [normal, kept, command],
    [
      ['A<br>B'],
      ['AB\n<br>', ['insertLineBreak', 'insertLineBreak']],
      ['<ul><li>AB\n<br></li></ul>'],
    ],
  );
});

test("a plaintext-only host's insertHTML inserts the markup's text, a line a paragraph or a <br>, and nothing a page does not draw", async () => {
  // WPT's plaintext-only/insertHTML, as Chromium and Gecko insert it
  const p = await editor('', 'contenteditable=plaintext-only');
  assert.deepEqual(
    await p.run(`
      const out = [];
      for (const markup of [
        '1st line\\n2nd  line',
        '<div>abc</div><div>def<br>ghi</div>',
        '<pre>a  b\\nc</pre>',
        '<script>x</' + 'script><style>y</style><noscript>z</noscript>',
      ]) {
        e.innerHTML = '';
        select(e, 0);
        document.execCommand('insertHTML', false, markup);
        out.push(e.innerHTML);
      }
      e.innerHTML = '<b>AB</b>';
      select(e.firstChild.firstChild, 1);
      document.execCommand('insertHTML', false, '<i>x</i>');
      out.push(e.innerHTML);
      e.innerHTML = 'ABC';
      select(e.firstChild, 1, e.firstChild, 2);
      document.execCommand('insertHTML', false, '');
      out.push(e.innerHTML);
      report(out);`),
    [
      [
        '1st line 2nd line',
        'abc<br>def<br>ghi',
        'a&nbsp; b<br>c',
        '',
        '<b>AxB</b>',
        'AC',
      ],
    ],
  );
});

test('a host that cannot hold a paragraph breaks its line, and white space that keeps line feeds is broken with one', async () => {
  const span = await open(`<span id=e contenteditable>ab</span><script>
      const e = document.getElementById('e');
      function report(...xs) { document.getElementById('out').textContent = JSON.stringify(xs); }
      report();
    </script>`);
  assert.deepEqual(
    await span.run(`
      getSelection().collapse(e.firstChild, 1);
      document.execCommand('insertParagraph');
      report(e.innerHTML);`),
    ['a<br>b'],
  );
  const pre = await editor('<div style="white-space: pre-wrap">ab</div>');
  assert.deepEqual(
    await pre.run(`
      select(e.firstChild.firstChild, 1);
      document.execCommand('insertLineBreak');
      const middle = e.innerHTML;
      select(e.firstChild.lastChild, e.firstChild.lastChild.length);
      document.execCommand('insertLineBreak');
      report(middle, e.innerHTML);`),
    [
      '<div style="white-space: pre-wrap">a\nb</div>',
      // the line a break at the block's end opens is held by a `<br>`
      '<div style="white-space: pre-wrap">a\nb\n<br></div>',
    ],
  );
});

test('what a select holds and a contenteditable=false island are taken whole, and text typed at a select goes after it', async () => {
  const p = await editor(
    '<p>abc</p><select><option>def</option></select><p>jkl</p>',
  );
  assert.deepEqual(
    await p.run(`
      const s = e.querySelector('select');
      select(s, 0, s, 1);
      document.execCommand('insertText', false, 'XY');
      const typed = e.innerHTML;
      select(e, 1, e, 2);
      document.execCommand('delete');
      report(typed, e.innerHTML);`),
    [
      '<p>abc</p><select><option>def</option></select>XY<p>jkl</p>',
      '<p>abc</p>XY<p>jkl</p>',
    ],
  );
  const island = await editor('a<span contenteditable=false>b</span>c');
  assert.deepEqual(
    await island.run(`
      const span = e.querySelector('span');
      select(e.firstChild, 0, e.lastChild, 1);
      document.execCommand('delete');
      report(span.isConnected, e.textContent);`),
    [false, ''],
  );
});

test('designMode turned on leaves a selection that is in an editing host where it is, in a frame as in the page', async () => {
  // WPT's selection-in-contentEditable-at-turning-designMode-on-off, down
  // since a frame's document was edited (#4657)
  const p = await open(`<p id=x contenteditable>ab</p><p id=y>cd</p>
    <iframe id=f srcdoc="<body contenteditable>abc</body>"></iframe><script>
      function report(...xs) { document.getElementById('out').textContent = JSON.stringify(xs); }
      report();
    </script>`);
  await waitFor(async () => {
    assert.deepEqual(
      await p.run(
        `report(document.getElementById('f').contentDocument.body.textContent)`,
      ),
      ['abc'],
    );
  }, WAIT);
  assert.deepEqual(
    await p.run(`
      const at = (doc) => {
        const s = doc.getSelection();
        return s.anchorNode.nodeName + ' ' + s.anchorOffset;
      };
      const turned = (doc, node, offset) => {
        doc.getSelection().collapse(node, offset);
        doc.designMode = 'on';
        const on = at(doc);
        doc.designMode = 'off';
        return on;
      };
      const inner = document.getElementById('f').contentDocument;
      report(
        turned(inner, inner.body, 1),
        turned(document, document.getElementById('x').firstChild, 1),
        turned(document, document.getElementById('y').firstChild, 1));`),
    ['BODY 1', '#text 1', '#document 0'],
  );
});

test('Shift and an arrow, Home or End tell selectstart as they start a selection in an editing host, and a page that cancels it keeps its caret', async () => {
  // Selection API 4.2 (WPT's onselectstart-on-key-in-contenteditable, down
  // since the keys move the caret, #4527)
  const p = await open(`<div id=x contenteditable>abc<br>def</div><script>
      function report(...xs) { document.getElementById('out').textContent = JSON.stringify(xs); }
      window.told = []; window.no = false;
      document.addEventListener('selectstart', (e) => {
        told.push(e.target.nodeName + ' ' + e.isTrusted + ' ' + getSelection().isCollapsed);
        if (no) e.preventDefault();
      });
      window.put = (n) => {
        told.length = 0;
        document.getElementById('x').focus();
        getSelection().collapse(document.getElementById('x').firstChild, n);
      };
      window.said = () => report(...told, getSelection().anchorOffset + '-' + getSelection().focusOffset);
      report();
    </script>`);
  const keyed = async (at: number, ...keys: string[]) => {
    await p.run(`put(${at}); report(0);`);
    for (const key of keys) await p.type(key);
    return p.run('said();');
  };
  const start = '#text true true';
  assert.deepEqual(await keyed(1, 'Shift+ArrowRight'), [start, '1-2']);
  assert.deepEqual(
    await keyed(1, 'Shift+ArrowLeft', 'Shift+End'),
    [start, '1-3'],
    'told once, for the selection it starts',
  );
  assert.deepEqual(await keyed(1, 'Shift+Home'), [start, '1-0']);
  assert.deepEqual(await keyed(0, 'Shift+ArrowLeft'), ['0-0'], 'none starts');
  assert.deepEqual(await keyed(1, 'ArrowRight'), ['2-2'], 'nor does a caret');
  await p.run('no = true; report(0);');
  assert.deepEqual(await keyed(1, 'Shift+ArrowRight'), [start, '1-1']);
  assert.deepEqual(await keyed(1, 'Shift+End'), [start, '1-1']);
});

test('designMode makes the document the editing host, and an empty paragraph deleted in it leaves the body', async () => {
  const p = await open(`<p id=x>ab</p><script>
      function report(...xs) { document.getElementById('out').textContent = JSON.stringify(xs); }
      report();
    </script>`);
  assert.deepEqual(
    await p.run(`
      const x = document.getElementById('x');
      const before = [document.designMode, x.isContentEditable];
      document.designMode = 'ON';
      const on = [document.designMode, x.isContentEditable];
      const out = document.getElementById('out');
      document.head.remove();
      const left = [];
      for (const command of ['delete', 'forwardDelete']) {
        for (const n of [...document.body.childNodes]) n.remove();
        const p = document.body.appendChild(document.createElement('p'));
        getSelection().collapse(p, 0);
        document.execCommand(command);
        left.push(document.documentElement.outerHTML);
      }
      document.designMode = 'off';
      document.body.append(out);
      report(before, on, left, document.designMode, x.isContentEditable);`),
    [
      ['off', false],
      ['on', true],
      ['<html><body></body></html>', '<html><body><p><br></p></body></html>'],
      'off',
      false,
    ],
  );
});

test('a letter typed at the edge of a link goes outside it, and one typed over what the link holds stays in it', async () => {
  const p = await editor('<p><a href="about:blank">abc</a></p>');
  assert.deepEqual(
    await p.run(`
      e.focus();
      const a = e.querySelector('a');
      select(a.firstChild, 3);
      report()`),
    [],
  );
  await p.type('X', 'Y');
  const atEnd = await p.run('report(e.innerHTML)');
  await p.run(`
    e.innerHTML = '<p><a href="about:blank">abc</a></p>';
    const t = e.querySelector('a').firstChild;
    select(t, 2, t, 3);
    report()`);
  await p.type('X', 'Y');
  const over = await p.run('report(e.innerHTML)');
  const scripted = await p.run(`
    e.innerHTML = '<p><a href="about:blank">abc</a></p>';
    select(e.querySelector('a').firstChild, 3);
    document.execCommand('insertText', false, 'Z');
    report(e.innerHTML)`);
  assert.deepEqual(
    [atEnd, over, scripted],
    [
      ['<p><a href="about:blank">abc</a>XY</p>'],
      ['<p><a href="about:blank">abXY</a></p>'],
      ['<p><a href="about:blank">abcZ</a></p>'],
    ],
  );
});

test('a focused host whose selection a page took away keeps none when it is focused again, and a key edits nothing', async () => {
  const p = await editor('<br>');
  await p.run(`
    window.told = [];
    addEventListener('beforeinput', (x) => told.push(x.inputType));
    e.focus();
    getSelection().removeAllRanges();
    e.focus();
    report()`);
  await p.type('a');
  assert.deepEqual(
    await p.run('report(getSelection().rangeCount, told, e.innerHTML)'),
    [0, [], '<br>'],
  );
});

test('a selectionchange handler that edits is told once a task, however many edits it makes, and the page goes on between two', async () => {
  // told for as long as it edits, as a browser tells it: after twelve it
  // edits no more
  const p = await editor('AAAA <tt></tt><textarea></textarea>');
  await p.run(`
    window.told = 0;
    window.deep = 0;
    window.order = [];
    select(e.firstChild, 0);
    document.onselectionchange = () => {
      order.push('told');
      if (deep++) order.push('nested');
      setTimeout(() => order.push('timer'));
      told += 1;
      if (told < 12) {
        document.execCommand('undo');
        document.execCommand('subscript');
        document.execCommand('delete');
      }
      deep -= 1;
    };
    document.execCommand('selectAll');
    report()`);
  const report = 'report(told, order, e.innerHTML.length < 200)';
  let seen: unknown[] = [];
  for (let i = 0; i < 100 && seen[0] !== 12; i += 1) {
    await settle(100);
    seen = (await p.run(report)) as unknown[];
  }
  const [told, order, small] = seen as [number, string[], boolean];
  assert.equal(told, 12);
  assert.ok(!order.includes('nested'), order.join(' '));
  // the first telling's timer runs among the tellings, not after them all
  assert.ok(
    order.indexOf('timer') < order.lastIndexOf('told'),
    order.join(' '),
  );
  assert.ok(small, 'what it undoes and makes again does not pile up');
});

test('an editing host in a shadow tree is edited as any is, by a command and by a key', async () => {
  // a range in a shadow tree of the document is in the document (WPT's
  // delete-in-inline-editing-host-under-shadow-root)
  const p = await editor('', 'data-plain');
  await p.run(`
    const root = e.attachShadow({ mode: 'open' });
    const host = document.createElement('span');
    host.setAttribute('contenteditable', '');
    host.textContent = 'abcd';
    root.appendChild(host);
    host.focus();
    getSelection().collapse(host.firstChild, 2);
    const done = document.execCommand('delete');
    report(done, host.textContent);`);
  assert.deepEqual(await p.run(''), [true, 'acd']);
  await p.type('Delete');
  assert.deepEqual(
    await p.run(
      'report(e.shadowRoot.firstChild.textContent, getSelection().anchorOffset)',
    ),
    ['ad', 1],
  );
});

test('the commands and the keys edit a document a frame shows, with a selection and steps to undo of its own', async () => {
  // what TinyMCE and its kin edit: a document written into a frame, with no
  // script in it, that the page runs the commands of
  const p = await open(
    `<div id=e contenteditable>page</div>
    <iframe id=f srcdoc="<body contenteditable><p>abc</p></body>"></iframe><script>
      const f = document.getElementById('f');
      function report(...xs) { document.getElementById('out').textContent = JSON.stringify(xs); }
      report();
    </script>`,
  );
  const html = `f.contentDocument.body.innerHTML`;
  await waitFor(async () => {
    assert.deepEqual(await p.run(`report(${html})`), ['<p>abc</p>']);
  }, WAIT);
  assert.deepEqual(
    await p.run(`
      const d = f.contentDocument, text = d.querySelector('p').firstChild;
      getSelection().collapse(document.getElementById('e').firstChild, 0);
      d.getSelection().setBaseAndExtent(text, 1, text, 2);
      const made = [d.execCommand('bold'), ${html}, d.queryCommandState('bold'), document.queryCommandState('bold')];
      const undone = [document.execCommand('undo'), d.execCommand('undo'), ${html}, d.queryCommandEnabled('redo')];
      report(made, undone, [d.execCommand('undo'), d.execCommand('redo'), ${html}]);`),
    [
      [true, '<p>a<b>b</b>c</p>', true, false],
      [false, true, '<p>abc</p>', true],
      [false, true, '<p>a<b>b</b>c</p>'],
    ],
  );
  // and what is typed there, at the selection it had before it was focused
  await p.run(`
    f.contentDocument.body.innerHTML = '<p>abc</p>';
    f.contentWindow.getSelection().collapse(f.contentDocument.querySelector('p').firstChild, 1);
    f.contentWindow.focus(); f.contentDocument.body.focus();`);
  await p.type('x', ' ', 'Enter');
  assert.deepEqual(
    await p.run(`report(${html}, document.getElementById('e').innerHTML)`),
    ['<p>ax&nbsp;</p><p>bc</p>', 'page'],
  );
  await p.type('Backspace', 'Control+z', 'Control+z', 'Control+z');
  assert.deepEqual(await p.run(`report(${html})`), ['<p>abc</p>']);
});

test('a press in an editing host a frame shows puts the caret where it lands, which the frame draws, and what is typed goes there', async () => {
  await renderX11(
    h(
      ThemeProvider,
      { colorScheme: 'light' } as Record<string, unknown>,
      h(
        'box',
        { style: { width: 400, flexDirection: 'column' } },
        h(Html, {
          source:
            '<!doctype html><p>page</p><iframe id="f" srcdoc="<p style=height:200px></p><div contenteditable>abcdef</div><p style=height:400px></p>"></iframe><script>f.onload = () => f.contentWindow.scrollTo(0, 180)</script>',
          partial: false,
          baseUrl: PAGE,
          scripts: {},
        }),
      ),
    ),
    FONTS
      ? { width: 440, height: 400, fonts: FONTS }
      : { width: 440, height: 400 },
  );
  // what the frame's own element answers: its document, its text's places in
  // the window's pixels, and where its caret was drawn
  type View = DrawnNode & {
    document?: Node;
    textCaretRect(i: number): { x: number; y: number; height: number } | null;
    _caretDrawn: { x: number } | null;
  };
  const found = () =>
    screen
      .all((n) => n.kind === 'htmlview')
      .map((n) => n as unknown as View)
      .find((v) => v.document && textOf(v.document).trim() === 'abcdef');
  // drawn, and scrolled to the host
  const top = () => found()?.textCaretRect(3)?.y ?? Infinity;
  await waitFor(() => assert.ok(top() <= 180, 'the frame is drawn'), WAIT);
  const view = found()!;
  const at = view.textCaretRect(3)!;
  const on = {
    dx: at.x - (view.abs.x + view.abs.width / 2),
    dy: at.y + at.height / 2 - (view.abs.y + view.abs.height / 2),
  };
  await act(async () => {
    fireEvent.mouseDown(view, on);
    fireEvent.mouseUp(view, on);
  });
  await waitFor(() => {
    const drawn = view._caretDrawn;
    assert.ok(drawn, 'the caret is drawn in the frame');
    if (FONTS) assert.ok(Math.abs(drawn.x - at.x) < 2, 'where the press was');
  }, WAIT);
  await act(async () => fireEvent.char('x'));
  await waitFor(() => {
    const text = textOf(view.document!).trim();
    assert.equal(FONTS ? text : text.length, FONTS ? 'abcxdef' : 7);
  }, WAIT);
});

test('a line the caret is in is not cut for its ellipsis, and is again once the caret leaves it', async (t) => {
  // what the user types past an ellipsis they could not see (CSS Overflow 3,
  // 5.1; WPT's css-overflow/text-overflow-ellipsis-editable-div-with-caret)
  if (!FONTS) return t.skip('no fonts');
  const page = (cut: string, first = '') =>
    open(
      '<style>body{margin:0}#out{display:none}div{font:20px/30px sans-serif;' +
        'width:100px;white-space:nowrap;overflow:hidden;outline:none;' +
        `caret-color:transparent;${cut}}</style>` +
        '<div contenteditable="true" id="a">This is a very long text</div>' +
        '<div contenteditable="true" id="b">And so is this one here</div>' +
        '<script>function caret(id) { var el = document.getElementById(id);' +
        '  el.focus(); getSelection().collapse(el.firstChild, 3); }' +
        `function done() { out.textContent = '0'; }${first}</script>`,
    );
  const lines = async ({ result }: Page) => {
    const drawn: string[] = [];
    for (const y of [0, 30]) {
      const px = await pixelsIn(result.ctx, {
        x: 0,
        y,
        width: 200,
        height: 30,
      });
      drawn.push(Buffer.from(px).toString('base64'));
    }
    return drawn;
  };
  // each state is waited for, and none is the one before it
  const limit = { timeout: 20_000 };
  const atRest = async (of: Page) => {
    let drawn: string[] = [];
    await waitFor(async () => {
      drawn = await lines(of);
      assert.ok(drawn[0] !== drawn[1], 'two lines of text are drawn');
    }, limit);
    return drawn;
  };
  const plain = await page('');
  const whole = await atRest(plain);
  plain.result.unmount();
  const cutPage = await page('text-overflow:ellipsis');
  const cut = await atRest(cutPage);
  assert.ok(cut[0] !== whole[0], 'an ellipsis is drawn at rest');
  const states = (of: Page, expected: string[], what: string) =>
    waitFor(async () => {
      const drawn = await lines(of);
      const read = drawn.map((line, i) =>
        line === whole[i] ? 'whole' : line === cut[i] ? 'cut' : 'neither',
      );
      assert.deepStrictEqual(read, expected, what);
    }, limit);
  await cutPage.run('caret("a"); done()');
  await states(cutPage, ['whole', 'cut'], 'the caret in the first line');
  await cutPage.run('caret("b"); done()');
  await states(cutPage, ['cut', 'whole'], 'and in the second');
  await cutPage.run('document.activeElement.blur(); done()');
  await states(cutPage, ['cut', 'cut'], 'and the focus gone');
  cutPage.result.unmount();
  // put there before the page was laid out, and in an editable body, which
  // nothing but the selection focuses
  for (const first of [
    'caret("a")',
    'document.body.contentEditable = "true"; caret("a")',
  ]) {
    const early = await page('text-overflow:ellipsis', first);
    await states(early, ['whole', 'cut'], first);
    early.result.unmount();
  }
});
