// The editor element itself, driven through react-x11's harness: a real
// in-process X server, real key events, real focus. What is under test is
// the model and the wiring — value flow (controlled and not), editing
// commands, undo, selection — and the completion popup's lifecycle.
import { test, afterEach } from 'node:test';
import assert from 'node:assert';
import React from 'react';
import type { ReactElement } from 'react';

import {
  act,
  fireEvent,
  renderX11,
  cleanup,
  screen,
  userEvent,
  waitFor,
  XK_BACKSPACE,
  XK_DOWN,
  XK_END,
  XK_ESCAPE,
  XK_HOME,
  XK_LEFT,
  XK_RETURN,
  XK_RIGHT,
  XK_TAB,
  XK_UP,
} from 'react-x11/test';
import type { RenderX11Options } from 'react-x11/test';
import { screenRect } from 'react-x11';
import type { DrawnNode } from 'react-x11';
import { CARET_BLINK_MS } from 'react-x11/node';

import {
  CODE_EDITOR_ELEMENT,
  CodeEditor,
  javascript,
  keywordCompletionSource,
  lineModeLanguage,
  sql,
} from '../src/index.js';
import { blinkClock } from '../src/code-editor/node.js';
import type {
  CodeEditorEvent,
  CodeEditorHandle,
  CodeEditorNode,
  CodeEditorScrollEvent,
  CompletionSource,
  Language,
  Position,
  Selection,
  Token,
  Tokenizer,
} from '../src/index.js';
import { FRAME_MS, holdClock } from './held-clock.js';

const h = React.createElement;

afterEach(() => cleanup());

/** The retained editor node, straight off the queries. */
function editorNode(): CodeEditorNode {
  const node = screen.all((n: DrawnNode) => n.kind === 'codeeditor')[0];
  assert.ok(node, 'a <codeeditor> node is mounted');
  return node as unknown as CodeEditorNode;
}

/**
 * The completion popup's geometry: the one `<window>` in the tree that is not
 * the harness's own root. A `<popup>` is its own X window, so where it *is*
 * comes off the window (screen coordinates) and how big it is off the node's
 * layout — which is the size it measured itself to. Throws until it has an X
 * window, so it is meant to be called through `waitFor`.
 */
function completionPopup(): {
  x: number;
  y: number;
  width: number;
  height: number;
} {
  const windows = screen.all((n: DrawnNode) => n.kind === 'window');
  const popup = windows[1] as unknown as
    | { abs: DrawnNode['abs']; window: { x: number; y: number } | null }
    | undefined;
  assert.ok(popup, 'the completion popup is a window of its own');
  assert.ok(popup.window, 'the popup has reached the server');
  return {
    x: popup.window.x,
    y: popup.window.y,
    width: popup.abs.width,
    height: popup.abs.height,
  };
}

test('typing edits, onChange reports, value reads back', async () => {
  const values: string[] = [];
  await renderX11(
    h(CodeEditor, {
      defaultValue: '',
      language: sql(),
      onChange: (ev: CodeEditorEvent) => values.push(ev.value),
    }),
  );
  const node = editorNode();
  await userEvent.type(node as unknown as DrawnNode, 'select 1');
  assert.equal(node.value, 'select 1');
  assert.equal(values[values.length - 1], 'select 1');
});

test('Enter splits the line and copies the indentation', async () => {
  await renderX11(h(CodeEditor, { defaultValue: '  two spaces' }));
  const node = editorNode();
  await userEvent.click(node as unknown as DrawnNode);
  await userEvent.key(XK_END);
  await userEvent.key(XK_RETURN);
  assert.equal(node.value, '  two spaces\n  ');
  assert.deepEqual(node.selection.head, { line: 1, ch: 2 });
});

test('Tab indents to the next stop; Shift+Tab dedents the line', async () => {
  await renderX11(h(CodeEditor, { defaultValue: 'ab', tabSize: 4 }));
  const node = editorNode();
  await userEvent.click(node as unknown as DrawnNode);
  await userEvent.key(XK_END);
  await userEvent.key(XK_TAB);
  assert.equal(node.value, 'ab  ', 'two spaces reach the stop at 4');
});

test('Shift+Tab dedents by one unit', async () => {
  await renderX11(h(CodeEditor, { defaultValue: '      x', tabSize: 4 }));
  const node = editorNode();
  await userEvent.click(node as unknown as DrawnNode);
  await userEvent.key(XK_TAB, { modifiers: ['Shift'] });
  assert.equal(node.value, '  x');
  await userEvent.key(XK_TAB, { modifiers: ['Shift'] });
  assert.equal(node.value, 'x');
});

test('Escape then Tab leaves the editor', async () => {
  await renderX11(
    h(
      'box',
      { style: { flexDirection: 'column' } },
      h(CodeEditor, { key: 'a', defaultValue: 'first' }),
      h(CodeEditor, { key: 'b', defaultValue: 'second' }),
    ),
    { wrap: true },
  );
  const [first] = screen.all((n: DrawnNode) => n.kind === 'codeeditor');
  await userEvent.click(first);
  await userEvent.key(XK_HOME);
  // Tab is an edit while focused…
  await userEvent.key(XK_TAB);
  const firstNode = first as unknown as CodeEditorNode;
  assert.ok(firstNode.value.startsWith('    '), 'Tab indented');
  // …until Escape arms the way out
  await userEvent.key(XK_ESCAPE);
  await userEvent.tab();
  const second = screen.all(
    (n: DrawnNode) => n.kind === 'codeeditor',
  )[1] as unknown as CodeEditorNode;
  await userEvent.type(second as unknown as DrawnNode, 'x', {
    skipClick: true,
  });
  assert.equal(second.value, 'xsecond', 'focus moved to the second editor');
});

test('undo coalesces a typing run; redo replays it', async () => {
  await renderX11(h(CodeEditor, { defaultValue: 'base ' }));
  const node = editorNode();
  await userEvent.click(node as unknown as DrawnNode);
  await userEvent.key(XK_END);
  await userEvent.type(node as unknown as DrawnNode, 'word', {
    skipClick: true,
  });
  assert.equal(node.value, 'base word');
  await userEvent.key(0x7a /* z */, { modifiers: ['Control'] });
  assert.equal(node.value, 'base ', 'one undo takes the whole run back');
  await userEvent.key(0x7a, { modifiers: ['Control', 'Shift'] });
  assert.equal(node.value, 'base word', 'redo brings it back');
});

test('selection: shift+arrows, then typing replaces', async () => {
  await renderX11(h(CodeEditor, { defaultValue: 'abc' }));
  const node = editorNode();
  await userEvent.click(node as unknown as DrawnNode);
  await userEvent.key(XK_HOME);
  await userEvent.key(XK_RIGHT, { modifiers: ['Shift'] });
  await userEvent.key(XK_RIGHT, { modifiers: ['Shift'] });
  assert.equal(node.selectedText(), 'ab');
  await userEvent.type(node as unknown as DrawnNode, 'X', { skipClick: true });
  assert.equal(node.value, 'Xc');
});

test('vertical moves keep a goal column across a short line', async () => {
  await renderX11(
    h(CodeEditor, { defaultValue: 'a long first line\nx\nanother long line' }),
  );
  const node = editorNode();
  await userEvent.click(node as unknown as DrawnNode);
  // caret to the end of line 0 (17 columns) — Ctrl+Home first, because the
  // click above landed wherever the pointer was
  await userEvent.key(XK_HOME, { modifiers: ['Control'] });
  await userEvent.key(XK_END);
  await userEvent.key(XK_DOWN);
  assert.deepEqual(node.selection.head, { line: 1, ch: 1 }, 'clamped to x');
  await userEvent.key(XK_DOWN);
  assert.equal(node.selection.head.line, 2);
  assert.ok(
    node.selection.head.ch > 10,
    `goal column survives the short line (got ch ${node.selection.head.ch})`,
  );
});

test('controlled: parent accepts edits; parent silence reverts them', async () => {
  function Accepting(): React.ReactElement {
    const [value, setValue] = React.useState('a');
    return h(CodeEditor, {
      value,
      onChange: (ev: CodeEditorEvent) => setValue(ev.value),
    });
  }
  const first = await renderX11(h(Accepting));
  const node = editorNode();
  await userEvent.type(node as unknown as DrawnNode, 'b');
  assert.equal(node.value, 'ab');
  await first.unmount();

  const rejected: string[] = [];
  await renderX11(
    h(CodeEditor, {
      value: 'fixed',
      onChange: (ev: CodeEditorEvent) => rejected.push(ev.value),
    }),
  );
  const locked = screen.all(
    (n: DrawnNode) => n.kind === 'codeeditor',
  )[0] as unknown as CodeEditorNode;
  await userEvent.type(locked as unknown as DrawnNode, 'x');
  assert.equal(locked.value, 'fixed', 'a silent parent wins');
  assert.ok(rejected.length > 0, 'the edit was still reported');
});

test('controlled: an edit through the handle stands until a different value arrives', async () => {
  // The DOM's `input.value = x`: an app that edits through the handle reads
  // its edit straight back, and makes a second one on top of it, before the
  // parent has rendered — and a parent that renders the same old value
  // again (another piece of its state changed) takes nothing back. Before,
  // the stale prop was put back at the next read, so the first of two
  // edits made in one go was lost, and `value` read the prop.
  const changes: string[] = [];
  const onChange = (ev: CodeEditorEvent): void => {
    changes.push(ev.value);
  };
  const ref = React.createRef<CodeEditorHandle>();
  const editor = (value: string): ReactElement =>
    h(CodeEditor, { value, onChange, ref });
  const { rerender } = await renderX11(editor('hello world'));
  const handle = ref.current;
  assert.ok(handle, 'the ref is the handle');
  const node = editorNode();
  assert.strictEqual(handle, node as unknown as CodeEditorHandle);

  handle.replaceRange({ line: 0, ch: 6 }, { line: 0, ch: 11 }, 'there');
  assert.equal(handle.value, 'hello there', 'read back before any render');
  assert.deepEqual(changes, ['hello there'], 'and reported');
  handle.insertText('!');
  assert.equal(handle.value, 'hello there!', 'a second edit builds on it');
  assert.deepEqual(handle.lines, ['hello there!'], 'the model holds it');

  // a frame paints the model, and takes nothing back either
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 2 * FRAME_MS));
  });
  assert.equal(handle.value, 'hello there!', 'a paint keeps it');

  await rerender(editor('hello world'));
  assert.equal(handle.value, 'hello there!', 'the same old value again');
  assert.deepEqual(handle.lines, ['hello there!']);

  // the user's own edit, over a parent that ignores it, goes back to the
  // text the handle left — that is still a controlled editor
  await userEvent.type(node as unknown as DrawnNode, 'x');
  assert.ok(changes.length > 2, 'the typing was reported');
  assert.equal(handle.value, 'hello there!', 'a silent parent wins');
  assert.deepEqual(handle.lines, ['hello there!']);

  await rerender(editor('goodbye'));
  assert.equal(handle.value, 'goodbye', 'a different value applies');
  assert.deepEqual(handle.lines, ['goodbye']);

  // the setter, which reports nothing, stands the same way
  const reported = changes.length;
  handle.value = 'set by the app';
  assert.equal(handle.value, 'set by the app');
  await rerender(editor('goodbye'));
  assert.deepEqual(handle.lines, ['set by the app'], 'over the same value');
  assert.equal(changes.length, reported, 'the setter fires no onChange');
  await rerender(editor('and again'));
  assert.equal(handle.value, 'and again', 'until another arrives');
});

test('controlled: edits through the handle reach an accepting parent once each', async () => {
  // What an assistant applying a series of edits does: each `replaceRange`
  // reports the text with every edit so far in it, so the parent's state
  // ends on all of them, whenever React renders.
  function Accepting(props: {
    handle: React.RefObject<CodeEditorHandle | null>;
  }): ReactElement {
    const [value, setValue] = React.useState('one two three');
    return h(CodeEditor, {
      value,
      onChange: (ev: CodeEditorEvent) => setValue(ev.value),
      ref: props.handle,
    });
  }
  const ref = React.createRef<CodeEditorHandle>();
  await renderX11(h(Accepting, { handle: ref }));
  const handle = ref.current;
  assert.ok(handle);
  await act(async () => {
    handle.replaceRange({ line: 0, ch: 0 }, { line: 0, ch: 3 }, 'ONE');
    handle.replaceRange({ line: 0, ch: 8 }, { line: 0, ch: 13 }, 'THREE');
  });
  assert.equal(handle.value, 'ONE two THREE');
  assert.deepEqual(handle.lines, ['ONE two THREE']);
});

test('readOnly: navigation works, editing does not', async () => {
  await renderX11(h(CodeEditor, { defaultValue: 'stay', readOnly: true }));
  const node = editorNode();
  await userEvent.click(node as unknown as DrawnNode);
  await userEvent.key(XK_END);
  await userEvent.type(node as unknown as DrawnNode, 'nope', {
    skipClick: true,
  });
  await userEvent.key(XK_BACKSPACE);
  assert.equal(node.value, 'stay');
  assert.equal(node.selection.head.ch, 4, 'End still moved the caret');
});

test('Ctrl+/ toggles the line comment the language declares', async () => {
  await renderX11(h(CodeEditor, { defaultValue: 'select 1', language: sql() }));
  const node = editorNode();
  await userEvent.click(node as unknown as DrawnNode);
  await userEvent.key(0x2f /* / */, { modifiers: ['Control'] });
  assert.equal(node.value, '-- select 1');
  await userEvent.key(0x2f, { modifiers: ['Control'] });
  assert.equal(node.value, 'select 1');
});

test('completion: opens while typing, Enter accepts, popup closes', async () => {
  await renderX11(
    h(CodeEditor, {
      defaultValue: '',
      language: sql(),
      completionSources: [keywordCompletionSource()],
    }),
  );
  const node = editorNode();
  await userEvent.type(node as unknown as DrawnNode, 'sel');
  const option = await waitFor(() => screen.getByText('select'));
  assert.ok(option, 'the popup offers the keyword');
  await userEvent.key(XK_RETURN);
  assert.equal(node.value, 'select');
  // `ok(!node)`, not `equal(node, null)`: a still-open popup on a failed
  // attempt would be `util.inspect`ed, tree and all, just to build the
  // message (see tabs.test.ts, "takes its tabs back").
  await waitFor(() => {
    assert.ok(
      !screen.queryByText('select', { selector: 'text' }),
      'the popup is gone',
    );
  });
});

test('completion: arrows move the highlight, Escape dismisses', async () => {
  await renderX11(
    h(CodeEditor, {
      defaultValue: '',
      language: sql(),
      completionSources: [keywordCompletionSource()],
    }),
  );
  const node = editorNode();
  await userEvent.type(node as unknown as DrawnNode, 'se');
  await waitFor(() => screen.getByText('select'));
  const before = node.value;
  await userEvent.key(XK_DOWN);
  await userEvent.key(XK_UP);
  assert.equal(node.value, before, 'popup navigation does not move the caret');
  await userEvent.key(XK_ESCAPE);
  await waitFor(() => {
    assert.ok(
      !screen.queryByText('select', { selector: 'text' }),
      'the popup is gone',
    );
  });
  assert.equal(node.value, 'se');
});

// --- where the completion popup lands --------------------------------------
//
// The component computes no geometry at all now: it hands the popup the caret
// in the editor's own coordinates and react-x11#280 does the rest. Both halves
// were inexpressible before — the caret is not the editor, and a list as wide
// as its labels has no size at the moment a rect would have had to be passed
// in — so what is under test is that the seam is actually carrying them.

test('completion: the popup opens at the caret, and follows it down a line', async () => {
  await renderX11(
    h(CodeEditor, {
      defaultValue: '',
      language: sql(),
      completionSources: [keywordCompletionSource()],
      rows: 8,
    }),
  );
  const node = editorNode();
  await userEvent.type(node as unknown as DrawnNode, 'sel');
  await waitFor(() => screen.getByText('select'));

  const editor = screenRect(node as unknown as DrawnNode);
  assert.ok(editor, 'the editor is laid out');
  const caret = node.caretRect();
  const first = await waitFor(completionPopup);
  assert.deepEqual(
    [first.x, first.y],
    [
      Math.round(editor.x + caret.x),
      Math.round(editor.y + caret.y + caret.height + 2),
    ],
    'at the caret with the default two-pixel gap, not under the editor',
  );
  assert.ok(
    first.y < editor.y + editor.height,
    'the caret is on the first line, so the list opens well inside the editor',
  );
  // the height is the rows it is showing, which is the popup measuring its
  // own content: nothing here ever computed one
  const rowHeight = Math.ceil(node.metrics().lineHeight) + 6;
  const rows = first.height - 2; // the 1px border, top and bottom
  assert.equal(rows % rowHeight, 0, `${rows} is whole rows of ${rowHeight}`);
  assert.ok(rows > 0 && rows <= rowHeight * 8, 'at most the visible window');

  // three lines down, and the list is three lines down with it — the whole
  // point of anchoring to a rect inside the node rather than to the node
  await userEvent.key(XK_ESCAPE);
  await waitFor(() => {
    assert.ok(
      !screen.queryByText('select', { selector: 'text' }),
      'the popup is gone',
    );
  });
  for (let i = 0; i < 3; i++) await userEvent.key(XK_RETURN);
  assert.equal(node.selection.head.line, 3, 'three lines further down');
  await userEvent.type(node as unknown as DrawnNode, 'sel', {
    skipClick: true,
  });
  await waitFor(() => screen.getByText('select'));
  const moved = await waitFor(completionPopup);
  const dropped = moved.y - first.y;
  const lines = node.metrics().lineHeight * 3;
  assert.ok(
    Math.abs(dropped - lines) <= 1,
    `the list dropped ${dropped}px for three lines of ${lines}px`,
  );
});

test('completion: the list is as wide as its labels, floored and capped', async () => {
  const only =
    (label: string): CompletionSource =>
    () => ({
      items: [{ label }],
    });
  const widthOf = async (label: string): Promise<number> => {
    await renderX11(
      h(CodeEditor, {
        defaultValue: '',
        completionSources: [only(label)],
        rows: 8,
      }),
    );
    const node = editorNode();
    await userEvent.type(node as unknown as DrawnNode, 'a');
    await waitFor(() => screen.getByText(label));
    const { width } = await waitFor(completionPopup);
    cleanup();
    return width;
  };

  // 180 and 480 are the component's own bounds; between them the width is
  // the label's, which used to be a loop over `node.measureText`. Every
  // label starts with the `a` that is typed, or the ranking drops it.
  assert.equal(await widthOf('acos'), 180, 'a short label sits on the floor');
  const middling = await widthOf('a_column_name_long_enough_to_pass_the_floor');
  assert.ok(
    middling > 180 && middling < 480,
    `a longer one is measured, not guessed (got ${middling})`,
  );
  assert.equal(
    await widthOf('a_column_name'.repeat(8)),
    480,
    'and one nothing could show in full stops at the cap',
  );
});

test('Enter: syntax-aware indentation, and opening a bracket pair', async () => {
  const { javascript } = await import('../src/index.js');
  await renderX11(
    h(CodeEditor, {
      defaultValue: 'function f() {}',
      language: javascript(),
      tabSize: 2,
    }),
  );
  const node = editorNode();
  await userEvent.click(node as unknown as DrawnNode);
  await userEvent.key(XK_END);
  // caret between { and }: Enter opens the pair, indented one unit
  await userEvent.key(0xff51 /* XK_LEFT */);
  await userEvent.key(XK_RETURN);
  assert.equal(node.value, 'function f() {\n  \n}');
  assert.deepEqual(node.selection.head, { line: 1, ch: 2 });
  // and a plain Enter after an opener indents without the closer dance
  await userEvent.type(node as unknown as DrawnNode, 'if (x) {', {
    skipClick: true,
  });
  await userEvent.key(XK_RETURN);
  assert.equal(node.selection.head.ch, 4, 'one level deeper than the if line');
});

test('Enter: shell indents after do', async () => {
  const { shell } = await import('../src/index.js');
  await renderX11(
    h(CodeEditor, {
      defaultValue: 'for f in x; do',
      language: shell(),
      tabSize: 2,
    }),
  );
  const node = editorNode();
  await userEvent.click(node as unknown as DrawnNode);
  await userEvent.key(XK_END);
  await userEvent.key(XK_RETURN);
  assert.equal(node.value, 'for f in x; do\n  ');
});

/** A language that hands back the tokenizer the editor is actually using, so
 * a test can ask it what it thinks each line looks like. */
function spyLanguage(base: Language): {
  language: Language;
  lineTokens(line: number): readonly Token[];
} {
  let tok: Tokenizer | null = null;
  return {
    language: {
      ...base,
      createTokenizer: (host) => (tok = base.createTokenizer(host)),
    },
    lineTokens: (line) => tok?.lineTokens(line) ?? [],
  };
}

test('Enter: the highlighting follows the text across the split', async () => {
  // Regression: an edit replaced the editor's line array instead of mutating
  // it, so the tokenizer — which holds that array by reference — kept
  // tokenizing the *pre-edit* text at the new line numbers. Splitting a line
  // painted the moved code with its neighbour's colours and left the token
  // runs of the old line behind on the new empty one.
  const spy = spyLanguage(sql());
  await renderX11(
    h(CodeEditor, { defaultValue: 'select 1\nfrom t', language: spy.language }),
  );
  const node = editorNode();
  await userEvent.click(node as unknown as DrawnNode);
  await userEvent.key(XK_DOWN);
  await userEvent.key(XK_HOME);
  await userEvent.key(XK_RETURN);
  assert.equal(node.value, 'select 1\n\nfrom t');

  assert.deepEqual(
    [...spy.lineTokens(1)],
    [],
    'the new empty line keeps none of the runs that were on it',
  );
  assert.deepEqual(
    [...spy.lineTokens(2)],
    [{ from: 0, to: 4, type: 'keyword' }],
    '`from` is still a keyword on the line it moved to',
  );
});

test('typing: the highlighting is current, not one keystroke behind', async () => {
  // The same stale-array bug on the same-line path: what was painted was the
  // text as of the previous edit.
  const spy = spyLanguage(sql());
  await renderX11(h(CodeEditor, { defaultValue: '', language: spy.language }));
  const node = editorNode();
  await userEvent.type(node as unknown as DrawnNode, 'where');
  assert.deepEqual(
    [...spy.lineTokens(0)],
    [{ from: 0, to: 5, type: 'keyword' }],
    'the keyword lights up on the character that completes it',
  );
});

test('size: rows decides the height, and changing it re-measures', async () => {
  // The editor sizes itself through `measureContent` (react-x11#265). Its
  // width answer is capped by what is offered and its height is `rows` text
  // lines, so an editor in an unstyled parent still arrives at a usable box.
  const { rerender } = await renderX11(
    h(CodeEditor, { defaultValue: 'x', rows: 2 }),
  );
  const short = editorNode().abs.height;
  await rerender(h(CodeEditor, { defaultValue: 'x', rows: 8 }));
  const tall = editorNode().abs.height;
  assert.ok(short > 0, `rows=2 measured a real height (got ${short})`);
  assert.ok(
    tall > short * 2,
    `rows=8 (${tall}) is far taller than rows=2 (${short})`,
  );
});

// --- the bare element ------------------------------------------------------
//
// The point of moving onto react-x11#266's default-action seam: a
// `<codeeditor>` written directly in JSX behaves, with no <CodeEditor>
// wrapper installing handlers for it.

test('bare element: edits and indents with Tab, with no wrapper', async () => {
  await renderX11(h(CODE_EDITOR_ELEMENT, { defaultValue: '' }));
  const node = editorNode();
  await userEvent.type(node as unknown as DrawnNode, 'ab');
  assert.equal(node.value, 'ab', 'the element edits itself');
  await userEvent.key(XK_TAB);
  assert.equal(node.value, 'ab  ', 'Tab indents rather than moving focus');
});

test('bare element: Escape arms one Tab out, the next indents again', async () => {
  await renderX11(h(CODE_EDITOR_ELEMENT, { defaultValue: 'a' }));
  const node = editorNode();
  await userEvent.click(node as unknown as DrawnNode);
  await userEvent.key(XK_END);

  await userEvent.key(XK_ESCAPE);
  await userEvent.key(XK_TAB);
  assert.equal(node.value, 'a', 'the armed Tab left the editor alone');

  await userEvent.click(node as unknown as DrawnNode);
  await userEvent.key(XK_END);
  await userEvent.key(XK_TAB);
  assert.equal(node.value, 'a   ', 'the one after that indents again');
});

test('an app handler vetoes the default action', async () => {
  const seen: string[] = [];
  await renderX11(
    h(CODE_EDITOR_ELEMENT, {
      defaultValue: '',
      onKeyDown: (ev: { key?: string; preventDefault(): void }) => {
        seen.push(ev.key ?? '');
        ev.preventDefault();
      },
    }),
  );
  const node = editorNode();
  await userEvent.type(node as unknown as DrawnNode, 'zz');
  assert.ok(seen.length > 0, 'the handler ran, so the keys did arrive');
  assert.equal(node.value, '', 'preventDefault stopped the editing');
});

test('bare element: a press places the caret and takes focus', async () => {
  await renderX11(h(CODE_EDITOR_ELEMENT, { defaultValue: 'abc\ndef' }));
  const node = editorNode();
  await userEvent.click(node as unknown as DrawnNode);
  assert.ok(node.focused, 'the press focused the element');
  // wherever the pointer landed, the caret is a real position in the text
  // and Home/End move from it — the press ran the editor's own behaviour
  await userEvent.key(XK_END);
  const { line } = node.selection.head;
  assert.equal(
    node.selection.head.ch,
    node.lines[line].length,
    'End went to the end of the clicked line',
  );
});

// --- the display scale -------------------------------------------------------
//
// react-x11 hands a registered element two units (its docs/scale.md): `abs`,
// `this.style`, the paint context and the layouts `app.fonts` shapes are
// device pixels, while a synthetic event's `x`/`y`, a style length and a
// `<popup anchor>`'s rect are logical ones. At 1x — every other test in this
// file — the two coincide, which is how an editor that handed `ev.x` to a hit
// test measured in glyph metrics passed all of it, and then put the caret at
// half the pointer's distance on a retina panel. These run at 2x, and check
// every number against the one honest reference a 2x render has — `abs`, and
// a `<text>` core shaped in the same face — never against another answer of
// the editor's, which could be wrong by the same factor twice over.

/** A 400×300 logical window on a 2x panel: 800×600 device pixels, and
 *  every `abs` in those. */
const AT_2X: RenderX11Options = {
  scale: 2,
  width: 400,
  height: 300,
  screen: { width: 1000, height: 800 },
};

/** Ten columns of the editor's face, as a `<text>` beside it: the honest
 *  ruler for what a column is on the panel. */
const RULER = '0123456789';

/** The editor beside the ruler, left-aligned so the editor keeps the width
 *  it measured rather than the window's. */
function editorWithRuler(
  props: Parameters<typeof CodeEditor>[0],
): ReactElement {
  return h(
    'box',
    { style: { flexDirection: 'column', alignItems: 'flex-start' } },
    h(CodeEditor, props),
    h('text', { style: { fontFamily: 'monospace', fontSize: 13 } }, RULER),
  );
}

/** A logical window point as the offset `fireEvent` and `userEvent` take:
 *  device pixels from the centre of the editor's device `abs`. */
function offsetTo(
  node: CodeEditorNode,
  x: number,
  y: number,
  scale: number,
): { dx: number; dy: number } {
  const { abs } = node as unknown as DrawnNode;
  return {
    dx: x * scale - (abs.x + abs.width / 2),
    dy: y * scale - (abs.y + abs.height / 2),
  };
}

/** The harness's window on the screen — what the editor's device `abs` is
 *  measured from, and the unit a popup window's position is in. */
function rootWindow(): { x: number; y: number } {
  const [root] = screen.all(
    (n: DrawnNode) => n.kind === 'window',
  ) as unknown as Array<{ window: { x: number; y: number } | null }>;
  assert.ok(root?.window, 'the root window has reached the server');
  return { x: root.window.x, y: root.window.y };
}

function near(
  actual: number,
  expected: number,
  what: string,
  tolerance = 1,
): void {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${what}: ${actual}, expected about ${expected}`,
  );
}

test('at a display scale of 2 a press and a drag land on the characters under the pointer', async () => {
  // Twenty columns a line in a monospace face, behind a 12-logical-pixel
  // inset (padding 10, border 2). The targets are chosen from the 1x
  // editor's own metrics — a quarter of a column and half a line inside a
  // cell, clear of every boundary — and kept as logical window points. At 2x
  // the same points are twice as many device pixels from the window's origin
  // and must land on the same characters; on the previous node they landed
  // at half the distance, which is line 0 and a column or two in.
  const value = Array.from({ length: 6 }, () => '0123456789abcdefghij').join(
    '\n',
  );
  const props = {
    defaultValue: value,
    style: { padding: 10, borderWidth: 2 },
  };
  await renderX11(editorWithRuler(props), { width: 400, height: 300 });
  const origin = (editorNode() as unknown as DrawnNode).abs; // 1x: logical
  const { lineHeight, charWidth } = editorNode().metrics();
  const point = (column: number, line: number): { x: number; y: number } => ({
    x: origin.x + 12 + charWidth * (column + 0.25),
    y: origin.y + 12 + lineHeight * (line + 0.5),
  });
  const press = point(8, 2);
  const from = point(3, 1);
  const to = point(12, 3);

  const gestures = async (
    scale: number,
  ): Promise<{ pressed: Position; dragged: Selection }> => {
    const node = editorNode();
    const drawn = node as unknown as DrawnNode;
    await userEvent.click(drawn, offsetTo(node, press.x, press.y, scale));
    const pressed = { ...node.selection.head };
    await act(() => {
      fireEvent.mouseDown(drawn, offsetTo(node, from.x, from.y, scale));
      fireEvent.mouseMove(drawn, offsetTo(node, to.x, to.y, scale));
      fireEvent.mouseUp(drawn, offsetTo(node, to.x, to.y, scale));
    });
    return { pressed, dragged: node.selection };
  };

  const at1x = await gestures(1);
  assert.deepStrictEqual(
    at1x,
    {
      pressed: { line: 2, ch: 8 },
      dragged: { anchor: { line: 1, ch: 3 }, head: { line: 3, ch: 12 } },
    },
    'the targets, read at 1x',
  );

  await cleanup();
  await renderX11(editorWithRuler(props), AT_2X);
  const { abs } = editorNode() as unknown as DrawnNode;
  assert.deepStrictEqual(
    { x: abs.x, y: abs.y },
    { x: origin.x * 2, y: origin.y * 2 },
    'the editor sits at the same logical origin, so its device `abs` is at twice it',
  );
  assert.deepStrictEqual(
    await gestures(2),
    at1x,
    'the same logical points land on the same characters',
  );
});

test('at a display scale of 2 the handle answers in logical pixels', async () => {
  const value = Array.from({ length: 20 }, (_, i) => `line ${i}`).join('\n');
  await renderX11(
    editorWithRuler({
      defaultValue: value,
      rows: 4,
      style: { padding: 10, borderWidth: 2 },
    }),
    AT_2X,
  );
  const node = editorNode();
  const { abs } = node as unknown as DrawnNode;
  // `abs` is device: the 12-logical inset is 24 a side, and the four rows
  // are what is left. This and the ruler are what every answer is held to.
  const lineHeight = (abs.height - 48) / 2 / 4;
  const ruler = (screen.getByText(RULER) as unknown as DrawnNode).abs.width / 2;
  assert.strictEqual(
    abs.width,
    768,
    'the preferred 360 logical width plus the inset, in device pixels',
  );

  const m = node.metrics();
  near(m.lineHeight, lineHeight, 'metrics().lineHeight');
  near(m.charWidth * RULER.length, ruler, 'ten of metrics().charWidth');
  assert.strictEqual(m.size, 13, 'metrics().size is the size the app wrote');
  near(node.measureText(RULER), ruler, 'measureText() of the ruler');

  node.moveCaret({ line: 2, ch: 0 }, false);
  const caret = node.caretRect();
  near(caret.x, 12, 'caretRect().x, at the inset');
  near(caret.y, 12 + 2 * lineHeight, 'caretRect().y, two lines down');
  near(caret.height, lineHeight, 'caretRect().height');

  assert.ok(node.scrollBy(0, 3), 'twenty lines in four rows scroll');
  near(
    node.caretRect().y,
    12 + 2 * lineHeight - 3,
    'scrollBy(0, 3) moved the caret rect by three logical pixels',
  );
});

/** The editor's pixels, as the server holds them. */
async function editorPixels(
  ctx: unknown,
  node: CodeEditorNode,
): Promise<Uint8ClampedArray> {
  const { abs } = node as unknown as DrawnNode;
  const { data } = await (
    ctx as {
      getImageData(
        x: number,
        y: number,
        w: number,
        h: number,
      ): Promise<{ data: Uint8ClampedArray }>;
    }
  ).getImageData(abs.x, abs.y, abs.width, abs.height);
  return data;
}

/** Every damage rect the editor was painted through, until `stop()`. */
function recordPasses(node: CodeEditorNode): {
  passes: Array<{ x: number; y: number; width: number; height: number } | null>;
  stop(): void;
} {
  const passes: Array<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null> = [];
  const drawn = node as unknown as {
    paint(ctx: unknown): void;
    paintDamage(): {
      x: number;
      y: number;
      width: number;
      height: number;
    } | null;
  };
  const paint = drawn.paint;
  drawn.paint = function (this: typeof drawn, ctx: unknown) {
    passes.push(this.paintDamage());
    paint.call(this, ctx);
  };
  return {
    passes,
    stop: () => {
      drawn.paint = paint;
    },
  };
}

test('a scroll copies the lines it keeps, and paints what a full repaint would', async () => {
  // A scroll moves every pixel of the text, so the frame copies the band
  // that stays (core's `scrollContents`) and paints the strip the shift
  // exposed, with the thumbs' strips beside it. Held to the one honest
  // reference: the same editor repainted whole at the same offset, byte for
  // byte. And to the passes themselves, because a blit that quietly fell
  // back to repainting everything would pass the pixels. At 2x as well:
  // every rect on this path is in device pixels.
  const value = Array.from(
    { length: 300 },
    (_, i) =>
      `select col${i}, 'text ${i}' from t${i} where x > ${i}; -- ${'n'.repeat(i % 40)}`,
  ).join('\n');
  // and with a wide padding, which the thumbs sit outside of
  for (const [scale, padding] of [
    [1, undefined],
    [2, undefined],
    [1, 12],
    [2, 12],
  ] as const) {
    const { ctx, windowNode } = await renderX11(
      h(CodeEditor, {
        defaultValue: value,
        language: sql(),
        lineNumbers: true,
        style: { flexGrow: 1, ...(padding === undefined ? {} : { padding }) },
      }),
      {
        scale,
        width: 400,
        height: 480,
        screen: { width: 1000, height: 1200 },
      },
    );
    const node = editorNode();
    const { abs } = node as unknown as DrawnNode;
    const area = abs.width * abs.height;
    for (const dy of [48, 48, -48, 96, 17, -30]) {
      const what = `a scroll by ${dy} at ${scale}x, padding ${padding ?? 'default'}`;
      const record = recordPasses(node);
      await act(() => {
        assert.ok(node.scrollBy(0, dy), `${what} moved`);
      });
      record.stop();
      assert.ok(record.passes.length > 0, `${what} painted`);
      const painted = record.passes.reduce(
        (sum, d) => sum + (d ? d.width * d.height : area),
        0,
      );
      assert.ok(
        painted < area * 0.3,
        `${what} painted ${Math.round((100 * painted) / area)}% of the editor`,
      );
      const blitted = await editorPixels(ctx, node);
      await act(() => {
        (
          windowNode as unknown as { invalidate(all: boolean): void }
        ).invalidate(true);
      });
      const whole = await editorPixels(ctx, node);
      assert.ok(
        Buffer.from(blitted).equals(Buffer.from(whole)),
        `after ${what} the copy and a full repaint differ`,
      );
    }
    await cleanup();
  }
});

test('a selection across lines is one band, and a scroll copies it as drawn', async () => {
  // A line is as tall as its face says, which is a fraction of a pixel, and
  // a fill at a fractional edge is rounded by the backend: X11 cut each
  // band's top and its height separately, so every seventh or eighth
  // selected line left a row of background between it and the next. And the
  // cut moved with the scroll — a band at the top of the view is clipped
  // before it is cut — so a frame that copied the seam kept a row a full
  // repaint no longer had. Every line here starts with blanks, so the
  // column held is band and nothing else, top of the view to the bottom.
  const value = Array.from(
    { length: 120 },
    (_, i) => `    const v${i} = ${i};`,
  ).join('\n');
  for (const scale of [1, 2]) {
    const { ctx, windowNode } = await renderX11(
      h(CodeEditor, { defaultValue: value, style: { flexGrow: 1 } }),
      { scale, width: 400, height: 320, screen: { width: 1000, height: 800 } },
    );
    const node = editorNode();
    const { abs } = node as unknown as DrawnNode;
    // the caret at the start of the first line, where the text starts
    await act(() => {
      node.select({ line: 100, ch: 0 }, { line: 0, ch: 0 });
    });
    const x = Math.round((node.caretRect().x + 2) * scale);
    const inset = Math.ceil(14 * scale); // the default padding (1em) and border
    const column = async (): Promise<string[]> => {
      const data = await editorPixels(ctx, node);
      const rows: string[] = [];
      for (let y = inset; y < abs.height - inset; y++) {
        const at = (y * abs.width + x) * 4;
        rows.push(`${data[at]},${data[at + 1]},${data[at + 2]}`);
      }
      return rows;
    };
    const oneBand = (rows: string[], what: string): void => {
      const seams = rows.flatMap((px, y) => (px === rows[0] ? [] : [y]));
      assert.deepStrictEqual(seams, [], `${what}: rows that are not the band`);
    };
    oneBand(await column(), `at ${scale}x`);
    for (const dy of [17, 51, 31, 64, -45]) {
      const what = `after a scroll by ${dy} at ${scale}x`;
      await act(() => {
        assert.ok(node.scrollBy(0, dy), `${what}, moved`);
      });
      const blitted = await column();
      await act(() => {
        (
          windowNode as unknown as { invalidate(all: boolean): void }
        ).invalidate(true);
      });
      const whole = await column();
      assert.deepStrictEqual(
        blitted,
        whole,
        `${what} the copy and a full repaint differ`,
      );
      oneBand(whole, what);
    }
    await cleanup();
  }
});

test("a caret blink repaints the caret's row, not the editor", async (t) => {
  // The blink runs on a clock the test holds. On the wall clock a runner
  // slow enough to spend a blink between reading the blinked frame and
  // repainting the editor whole found the caret turned in between, and the
  // repaint drew the other phase. Held, the caret turns when a frame the
  // test takes reaches the blink, and at no other time.
  const clock = holdClock(t, blinkClock);
  const value = Array.from({ length: 40 }, (_, i) => `line ${i}`).join('\n');
  const { ctx, windowNode } = await renderX11(
    h(CodeEditor, { defaultValue: value, style: { flexGrow: 1 } }),
    { width: 400, height: 300 },
  );
  const node = editorNode();
  const { abs } = node as unknown as DrawnNode;
  node.focus();
  node.moveCaret({ line: 3, ch: 2 }, false);
  await act();
  const row = node.metrics().lineHeight;
  let shown = await editorPixels(ctx, node);
  for (const phase of ['off', 'on again']) {
    const record = recordPasses(node);
    // a blink's worth of frames, the last of which reaches the blink
    for (let i = 0; i < Math.ceil(CARET_BLINK_MS / FRAME_MS); i++) {
      assert.ok(await clock.frame(), 'the blink is waiting for its time');
    }
    record.stop();
    assert.ok(record.passes.length > 0, `the caret turning ${phase} painted`);
    for (const d of record.passes) {
      assert.ok(d, 'the blink is a bounded pass');
      assert.ok(
        d.height <= row + 2 && d.width < abs.width,
        `the blink repainted ${d.width}×${d.height} of a ${abs.width}×${abs.height} editor`,
      );
    }
    const blinked = await editorPixels(ctx, node);
    assert.ok(
      !Buffer.from(blinked).equals(Buffer.from(shown)),
      `the caret turned ${phase} on screen`,
    );
    await act(() => {
      (windowNode as unknown as { invalidate(all: boolean): void }).invalidate(
        true,
      );
    });
    assert.ok(
      Buffer.from(blinked).equals(Buffer.from(await editorPixels(ctx, node))),
      `the frame the caret turned ${phase} in is the frame a full repaint draws`,
    );
    shown = blinked;
  }
});

test('the caret holds still where the desktop asks for it, and blinks at the rate it says', async (t) => {
  // `<CodeEditor>` hands down `useDesktopSettings()`'s `caretBlink` and
  // `caretBlinkMs`, as core's `<textinput>` reads them; the bare element
  // takes them as props, which is how this says what a settings daemon
  // would. A still caret is an accessibility setting, not a taste.
  const clock = holdClock(t, blinkClock);
  const editor = (props: Record<string, unknown>) =>
    h('codeeditor', {
      defaultValue: 'one\ntwo',
      style: { width: 200, height: 80 },
      ...props,
    });
  const { rerender } = await renderX11(editor({ caretBlink: false }), {
    width: 240,
    height: 120,
  });
  // structural: the class keeps `_caretOn` private
  const node = editorNode() as unknown as {
    focus(): void;
    _caretOn: boolean;
  };
  node.focus();
  await act();
  assert.equal(clock.pending, false, 'no blink waits');
  for (let i = 0; i < 60; i++) await clock.frame();
  assert.equal(node._caretOn, true, 'drawn solid, a second on');

  // the desktop turns the blink back on, at a rate of its own
  await rerender(editor({ caretBlink: true, caretBlinkMs: 320 }));
  assert.ok(clock.pending, 'a blink waits');
  const armed = (
    blinkClock.arm as unknown as { mock: { calls: { arguments: unknown[] }[] } }
  ).mock.calls.map((c) => c.arguments[1]);
  assert.deepStrictEqual([...new Set(armed)], [320], 'at the desktop rate');
  for (let i = 0; i < Math.ceil(320 / FRAME_MS); i++) await clock.frame();
  assert.equal(node._caretOn, false, 'and it turns');

  // …and off again, mid-blink: shown, and nothing waits
  await rerender(editor({ caretBlink: false, caretBlinkMs: 320 }));
  assert.equal(node._caretOn, true);
  assert.equal(clock.pending, false);
});

test('an edit repaints the rows it changed, and paints what a full repaint would', async (t) => {
  // A keystroke used to claim the whole editor: forty lines, the gutter and
  // the thumbs for one character. It claims its rows now — the edited ones,
  // the caret's before and after, the selection's, the bracket pair's, and
  // the lines below whose tokens it moved — so every step is held to the
  // same editor repainted whole, byte for byte, at 1x and 2x, and the plain
  // ones to how much of the editor they painted. A brace pair spans three
  // lines, and one line is wider than the view, so there are two thumbs to
  // keep true as well.
  const special: Record<number, string> = {
    14: 'function g() {',
    15: '  return 1;',
    16: '}',
    20: `const wide = '${'w'.repeat(90)}';`,
    59: `const tail = '${'t'.repeat(100)}';`,
  };
  const value = Array.from(
    { length: 60 },
    (_, i) => special[i] ?? `const v${i} = f(${i}, [${i} + 1]); // note ${i}`,
  ).join('\n');
  // the blink is held and takes no step: a comparison it landed between
  // would see two carets
  holdClock(t, blinkClock);
  for (const scale of [1, 2]) {
    const { ctx, windowNode } = await renderX11(
      h(CodeEditor, {
        defaultValue: value,
        language: javascript(),
        lineNumbers: true,
        activeLine: true,
        // the font's own line, which the budgets below were measured at
        style: { flexGrow: 1, lineHeight: 1 },
      }),
      { scale, width: 400, height: 480, screen: { width: 1000, height: 1200 } },
    );
    const node = editorNode();
    const { abs } = node as unknown as DrawnNode;
    const area = abs.width * abs.height;
    node.focus();
    node.moveCaret({ line: 4, ch: 6 }, false);
    await act();
    const at = (line: number, ch: number): Position => ({ line, ch });
    // the wide line moves as lines are split and joined above it
    const wide = (): number =>
      node.value.split('\n').findIndex((l) => l.includes("wide = '"));
    // the last row wholly in view
    const view = node as unknown as {
      _scrollY: number;
      _lineH: number;
      _contentRect(): { height: number };
    };
    const lastRow = (): number =>
      Math.floor((view._scrollY + view._contentRect().height) / view._lineH) -
      1;
    const steps: Array<[string, () => void, number]> = [
      ['a character typed', () => node.insertText('x'), 0.1],
      ['and another', () => node.insertText('y'), 0.1],
      ['the caret down a line', () => node.moveCaret(at(5, 3), false), 0.15],
      // after `{`: its `}` two lines down is highlighted as well
      [
        'the caret beside a brace',
        () => node.moveCaret(at(14, 14), false),
        0.15,
      ],
      // and let go of, from a line that is neither the caret's nor its
      ['the caret off it', () => node.moveCaret(at(15, 2), false), 0.15],
      ['a character typed there', () => node.insertText('z'), 0.15],
      [
        'a selection over four lines',
        () => node.select(at(7, 2), at(10, 4)),
        0.3,
      ],
      ['the selection let go', () => node.moveCaret(at(10, 4), false), 0.3],
      // an opened comment re-colours every line after it
      ['a comment opened', () => node.insertText('/*'), 1],
      ['and closed', () => node.insertText('*/'), 1],
      ['a line split', () => node.insertText('\n'), 1],
      [
        'and joined again',
        () => node.replaceRange(at(10, 8), at(11, 0), ''),
        1,
      ],
      ['undone', () => node.undo(), 1],
      // the widest line grown: the horizontal thumb shrinks, and its strip
      // is the only thing past the row that has to be repainted
      [
        'the caret to the wide line',
        () => node.moveCaret(at(wide(), 0), false),
        0.15,
      ],
      ['the wide line grown', () => node.insertText('w'), 0.15],
      // two lines for two, the wider one not the caret's: the thumb is
      // sized by a line the paint has not laid out yet
      [
        'two lines replaced',
        () =>
          node.replaceRange(
            at(wide() + 2, 0),
            at(wide() + 3, 999),
            `${'q'.repeat(130)}\nshort`,
          ),
        0.15,
      ],
      ['a scroll', () => node.scrollBy(0, 200), 1],
      // a line added below the right thumb moves it, up where no row is
      // repainted
      [
        'the caret low in the view',
        () => node.moveCaret(at(33, 3), false),
        0.15,
      ],
      ['a line split there', () => node.insertText('\n'), 0.5],
      ['and undone', () => node.undo(), 0.5],
      // Revealing the caret a line or a character away is a blit of the
      // view, with the rows that changed repainted where they land: down a
      // line past the bottom, typing past the right edge (the text moves,
      // the gutter does not), a line added at the end of the text.
      [
        'the caret to the last row',
        () => node.moveCaret(at(lastRow(), 2), false),
        0.15,
      ],
      [
        'and down a line',
        () => node.moveCaret(at(lastRow() + 1, 2), false),
        0.3,
      ],
      ['a line split at the bottom', () => node.insertText('\n'), 0.3],
      [
        'the caret to the end of the wide line',
        () => node.moveCaret(at(wide(), 999), false),
        1,
      ],
      ['typed at the right edge', () => node.insertText('e'), 0.2],
      ['and again', () => node.insertText('e'), 0.2],
      // to a longer line two below: a little further across, and the
      // gutter's active number moves with the caret
      [
        'the caret to a longer line',
        () => node.moveCaret(at(wide() + 2, 115), false),
        0.3,
      ],
      ['a sideways scroll', () => node.scrollBy(-40, 0), 0.25],
      // the last row in view, where the horizontal thumb's strip is below
      // the row rather than beside it
      [
        'the caret to the end of the last line',
        () => node.moveCaret(at(1e6, 1e6), false),
        1,
      ],
      ['typed at its right edge', () => node.insertText('e'), 0.2],
      ['and once more', () => node.insertText('e'), 0.2],
      [
        'the caret to the end of the text',
        () => node.moveCaret(at(1e6, 0), false),
        1,
      ],
      ['a line added at the end', () => node.insertText('\n'), 0.3],
      ['and another', () => node.insertText('\n'), 0.3],
    ];
    for (const [what, step, most] of steps) {
      const label = `${what} at ${scale}x`;
      const record = recordPasses(node);
      await act(() => step());
      record.stop();
      const painted = record.passes.reduce(
        (sum, d) => sum + (d ? d.width * d.height : area),
        0,
      );
      assert.ok(
        painted <= area * most,
        `${label} painted ${Math.round((100 * painted) / area)}% of the editor`,
      );
      const drawn = await editorPixels(ctx, node);
      await act(() => {
        (
          windowNode as unknown as { invalidate(all: boolean): void }
        ).invalidate(true);
      });
      assert.ok(
        Buffer.from(drawn).equals(Buffer.from(await editorPixels(ctx, node))),
        `after ${label} the frame and a full repaint differ`,
      );
    }
    await cleanup();
  }
});

test('a wheel notch scrolls the text as far as it scrolls a pane', async () => {
  // Core hands every scroller the wheel in logical pixels, 48 a notch, and
  // not in notches — which is how the editor read it, three lines to each,
  // until a notch scrolled a hundred and forty-four lines. Held to the
  // caret's rect rather than to the offset, at both scales, so that a notch
  // measured in device pixels would be caught as well.
  const value = Array.from({ length: 400 }, (_, i) => `line ${i}`).join('\n');
  for (const options of [{ width: 400, height: 300 }, AT_2X]) {
    const scale = options === AT_2X ? 2 : 1;
    await renderX11(h(CodeEditor, { defaultValue: value, rows: 8 }), options);
    const node = editorNode();
    const drawn = node as unknown as DrawnNode;
    const top = node.caretRect().y;
    await userEvent.wheel(drawn, { deltaY: 1 });
    near(node.caretRect().y, top - 48, `a notch at ${scale}x`);
    await userEvent.wheel(drawn, { deltaY: 0.25, smooth: true });
    near(node.caretRect().y, top - 60, `a quarter of a notch at ${scale}x`);
    await userEvent.wheel(drawn, { deltaY: -2 });
    near(node.caretRect().y, top, `back up, and no further, at ${scale}x`);
    await cleanup();
  }
});

test('the scroll position, scrollToLine and onScroll speak logical pixels at 1x and 2x', async () => {
  // What a preview kept beside the editor follows. Held to `abs` — the
  // device-pixel box the four rows are in — rather than to another answer
  // of the editor's, so a scroll position in device pixels is caught at 2x.
  const long = 'x'.repeat(300);
  const value = [
    long,
    ...Array.from({ length: 59 }, (_, i) => `l${i + 1}`),
  ].join('\n');
  for (const options of [{ width: 400, height: 300 }, AT_2X]) {
    const s = options === AT_2X ? 2 : 1;
    const at = `at ${s}x`;
    const events: CodeEditorScrollEvent[] = [];
    const ref = React.createRef<CodeEditorHandle>();
    await renderX11(
      h(CodeEditor, {
        defaultValue: value,
        rows: 4,
        ref,
        style: { padding: 10, borderWidth: 2 },
        onScroll: (ev: CodeEditorScrollEvent) => events.push(ev),
      }),
      options,
    );
    const handle = ref.current;
    assert.ok(handle);
    const drawn = editorNode() as unknown as DrawnNode;
    // The four rows are what is left inside the 12-logical inset, rounded
    // up to a device pixel; a line is a measured height, which the box
    // holds to within that pixel, and sixty of it is the document.
    const viewport = drawn.abs.height / s - 24;
    const lineHeight = editorNode().metrics().lineHeight;
    near(
      lineHeight,
      viewport / 4,
      `a line is a quarter of the box ${at}`,
      0.25 / s,
    );
    const topLine = (scrollTop: number): number =>
      Math.floor((scrollTop * s + 0.5) / (lineHeight * s));
    const whole = (logical: number, what: string): void =>
      assert.ok(
        Number.isInteger(logical * s),
        `${what} is whole device pixels ${at}: ${logical}`,
      );

    assert.strictEqual(handle.scrollTop, 0);
    assert.strictEqual(handle.scrollLeft, 0);
    assert.strictEqual(handle.firstVisibleLine, 0);
    assert.strictEqual(events.length, 0, `nothing reported unscrolled ${at}`);

    // scrollBy, in logical pixels
    assert.ok(handle.scrollBy(0, 30));
    assert.strictEqual(handle.scrollTop, 30, `scrollTop ${at}`);
    assert.strictEqual(events.length, 1, `scrollBy reported once ${at}`);
    let ev = events[0];
    assert.strictEqual(ev.type, 'scroll');
    assert.strictEqual(ev.scrollY, 30, `the event's scrollY ${at}`);
    assert.strictEqual(ev.scrollX, 0);
    assert.strictEqual(ev.target, handle);
    assert.strictEqual(ev.firstVisibleLine, topLine(30));
    assert.strictEqual(handle.firstVisibleLine, ev.firstVisibleLine);
    near(ev.viewportHeight, viewport, `the event's viewportHeight ${at}`);
    near(
      ev.contentHeight,
      60 * lineHeight,
      `the event's contentHeight, sixty lines ${at}`,
    );

    // the wheel: a notch is 48 logical pixels
    await userEvent.wheel(drawn, { deltaY: 1 });
    assert.strictEqual(handle.scrollTop, 78, `a notch ${at}`);
    assert.strictEqual(events.length, 2, `the wheel reported ${at}`);
    assert.strictEqual(events[1].scrollY, 78);

    // a line to the top, to the middle, and only as far as shows it
    assert.ok(handle.scrollToLine(10));
    assert.strictEqual(handle.firstVisibleLine, 10, `line 10 at the top ${at}`);
    near(handle.scrollTop, 10 * lineHeight, `scrollToLine(10) ${at}`, 1 / s);
    whole(handle.scrollTop, 'scrollToLine(10)');
    assert.strictEqual(events.length, 3);
    assert.strictEqual(events[2].firstVisibleLine, 10);
    assert.strictEqual(
      handle.scrollToLine(11, 'nearest'),
      false,
      `a line in view is not scrolled to ${at}`,
    );
    assert.strictEqual(events.length, 3, `nor reported ${at}`);
    assert.ok(handle.scrollToLine(30, 'nearest'));
    near(
      handle.scrollTop + viewport,
      31 * lineHeight,
      `line 30 just in view at the bottom ${at}`,
      1 / s,
    );
    assert.ok(handle.scrollToLine(30, 'center'));
    near(
      30 * lineHeight + lineHeight / 2 - handle.scrollTop,
      viewport / 2,
      `line 30 in the middle ${at}`,
      1 / s,
    );
    whole(handle.scrollTop, "scrollToLine(30, 'center')");
    assert.strictEqual(events.length, 5);

    // the caret revealed by a key is a move like any other
    handle.focus();
    await userEvent.key(XK_END, { modifiers: ['Control'] });
    assert.strictEqual(events.length, 6, `Ctrl+End reported ${at}`);
    near(
      handle.scrollTop + viewport,
      60 * lineHeight,
      `the last line at the bottom ${at}`,
      1 / s,
    );
    assert.strictEqual(handle.firstVisibleLine, topLine(handle.scrollTop));
    assert.ok(handle.firstVisibleLine >= 55, `the last lines in view ${at}`);
    assert.strictEqual(handle.scrollBy(0, 100), false, `no further ${at}`);
    assert.strictEqual(events.length, 6, `and nothing reported ${at}`);
    await userEvent.key(XK_HOME, { modifiers: ['Control'] });
    assert.strictEqual(handle.scrollTop, 0, `back to the top ${at}`);
    assert.strictEqual(events.length, 7);

    // across, on the long first line
    assert.ok(handle.scrollBy(40, 0));
    assert.strictEqual(handle.scrollLeft, 40, `scrollLeft ${at}`);
    assert.strictEqual(events[7].scrollX, 40);

    // less than a device pixel at a time adds up, on the device grid
    let calls = 0;
    while (!handle.scrollBy(0, 0.2)) calls++;
    assert.strictEqual(calls, s === 1 ? 2 : 1, `0.2 at a time ${at}`);
    assert.strictEqual(handle.scrollTop, 1 / s, `one device pixel ${at}`);
    assert.strictEqual(events.length, 9, `one report for the move ${at}`);
    await cleanup();
  }
});

test('at a display scale of 2 the completion popup opens at the caret', async () => {
  await renderX11(
    editorWithRuler({
      defaultValue: '',
      language: sql(),
      completionSources: [keywordCompletionSource()],
      rows: 8,
    }),
    AT_2X,
  );
  const node = editorNode();
  await userEvent.type(node as unknown as DrawnNode, 'sel');
  await waitFor(() => screen.getByText('select'));
  const first = await waitFor(completionPopup);

  // The editor's device position on the panel is the root window's plus its
  // `abs`; the caret is three columns past the default 14-logical inset
  // (padding 1em of 13, border 1), and the ruler says what a column is on
  // the panel.
  // A `caretRect()` handed over in device pixels put the list a caret's
  // distance to the right of the caret.
  const win = rootWindow();
  const { abs } = node as unknown as DrawnNode;
  const column =
    (screen.getByText(RULER) as unknown as DrawnNode).abs.width / RULER.length;
  near(
    first.x,
    win.x + abs.x + 28 + 3 * column,
    'the list opens at the caret, on the panel',
    2,
  );
  const lineHeight = (abs.height - 56) / 8; // device: eight rows inside the inset
  const lineBottom = win.y + abs.y + 28 + lineHeight;
  assert.ok(
    first.y >= lineBottom - 1 && first.y <= lineBottom + 6,
    `the list opens just under the first line, which ends at ${lineBottom}: ${first.y}`,
  );

  // three lines down, and the list is three device line heights down with it
  await userEvent.key(XK_ESCAPE);
  await waitFor(() => {
    assert.ok(
      !screen.queryByText('select', { selector: 'text' }),
      'the popup is gone',
    );
  });
  for (let i = 0; i < 3; i++) await userEvent.key(XK_RETURN);
  await userEvent.type(node as unknown as DrawnNode, 'sel', {
    skipClick: true,
  });
  await waitFor(() => screen.getByText('select'));
  const moved = await waitFor(completionPopup);
  near(moved.y - first.y, 3 * lineHeight, 'the list dropped three lines', 2);
});

// --- long lines --------------------------------------------------------------

/** What the node answers inside, device pixels from the text origin — the
 *  private surface the long-line pieces live behind. */
interface LineInternals {
  _caretX(pos: Position): number;
  _lineEntry(line: number): {
    layout: {
      width: number;
      caretXAt?(u16: number): number;
      indexAtUtf16?(x: number, y: number): number;
    } | null;
  };
}

test('a long line is laid out in pieces that agree with one layout', async () => {
  // A minified file is one line of a hundred thousand characters, and one
  // text layout of that was linear or worse in everything asked of it —
  // CoreText's caret lookup took seconds a call. The editor lays such a
  // line out in pieces; in a monospace face every column must still land
  // at column × advance, across the seams as well as inside the pieces.
  const line = 'let alpha = beta(gamma, { delta: 1 }); '.repeat(160); // 6,240
  await renderX11(h(CodeEditor, { defaultValue: `${line}\nshort` }), {
    width: 600,
    height: 200,
  });
  const node = editorNode();
  const inside = node as unknown as LineInternals;
  const layout = inside._lineEntry(0).layout;
  assert.ok(layout?.caretXAt, 'the long line is in pieces');
  const advance = inside._caretX({ line: 1, ch: 1 });
  assert.ok(advance > 0, 'a monospace advance to measure against');
  for (const ch of [
    0, 1, 255, 256, 257, 1000, 2047, 2048, 2049, 4000, 6239, 6240,
  ]) {
    const x = inside._caretX({ line: 0, ch });
    assert.ok(
      Math.abs(x - ch * advance) < 0.01 * Math.max(1, ch / 100),
      `column ${ch}: ${x}, not ${ch * advance}`,
    );
    if (ch < line.length) {
      // and a point a quarter of a column in is that column again
      assert.strictEqual(layout.indexAtUtf16!(x + advance / 4, 0), ch);
    }
  }
  // as wide as one layout of the line: its ink, the trailing space not
  // counted, as a layout never counts one
  assert.ok(
    Math.abs(layout.width - line.trimEnd().length * advance) < 1,
    `the pieces are as wide as the line: ${layout.width}`,
  );
});

test('an edit lays out the lines it changed, and moves the rest', async () => {
  // The line cache is keyed by line number. An edit used to drop every
  // entry from the edited line down — and, with no language, every entry
  // there was — so a key on the first line of a file laid out every line in
  // view again. Entries now follow their lines, and one whose text or
  // colours changed is caught when it is next asked for.
  const value = Array.from(
    { length: 60 },
    (_, i) => `select c${i} from t${i};`,
  ).join('\n');
  for (const language of [sql(), null]) {
    await renderX11(h(CodeEditor, { defaultValue: value, language }), {
      width: 400,
      height: 300,
    });
    const node = editorNode();
    node.select({ line: 0, ch: 0 }, { line: 0, ch: 0 });
    await act(() => {});
    const app = (
      node as unknown as {
        app: { fonts: { layout: (...a: unknown[]) => unknown } };
      }
    ).app;
    const inner = app.fonts.layout;
    const laidOut: string[] = [];
    app.fonts.layout = function (...a: unknown[]) {
      const spans = a[0] as string | Array<{ text: string }>;
      laidOut.push(
        typeof spans === 'string' ? spans : spans.map((sp) => sp.text).join(''),
      );
      return inner.apply(this, a);
    };
    const what = language ? 'with a language' : 'with none';
    try {
      for (let i = 0; i < 3; i++) {
        node.insertText('x');
        await act(() => {});
      }
      assert.deepStrictEqual(
        laidOut,
        [
          'xselect c0 from t0;',
          'xxselect c0 from t0;',
          'xxxselect c0 from t0;',
        ],
        `three keys on the first line, ${what}`,
      );
      laidOut.length = 0;
      node.insertText('\n');
      await act(() => {});
      assert.deepStrictEqual(
        laidOut.sort(),
        ['select c0 from t0;', 'xxx'],
        `a new line splits the first, and the ones below move, ${what}`,
      );
      laidOut.length = 0;
      node.scrollBy(0, 48);
      await act(() => {});
      assert.ok(
        laidOut.every((text) => /^select c\d+ from t\d+;$/.test(text)) &&
          laidOut.length <= 4,
        `a scroll after it lays out only the lines it brings in, ${what}: ${JSON.stringify(laidOut)}`,
      );
    } finally {
      app.fonts.layout = inner;
    }
    await cleanup();
  }
});

/** A language that counts the lines it tokenizes. */
function countingLanguage(): { language: Language; runs: () => number } {
  let runs = 0;
  const language = lineModeLanguage<{ n: number }>({
    name: 'counting',
    startState: () => ({ n: 0 }),
    runLine(text) {
      runs++;
      return [{ from: 0, to: text.length, type: 'keyword' }];
    },
  });
  return { language, runs: () => runs };
}

/** Until the tokenizer has walked to every line it answered from a guess
 *  (a line far past its frontier — here, one scrolled to in a fresh file):
 *  what a test counts after it is its own edit's tokenizing, not the walk's. */
async function walked(node: CodeEditorNode): Promise<void> {
  const tok = (node as unknown as { _tok: { guessedTo?: number } | null })._tok;
  const start = Date.now();
  while ((tok?.guessedTo ?? -1) >= 0) {
    assert.ok(Date.now() - start < 10_000, 'the tokenizer caught up');
    await new Promise((r) => setTimeout(r, 5));
  }
}

test('undo and redo apply the change they record, where it was made', async () => {
  // The history held a copy of the whole text per step, and undid by
  // resetting the editor to one: every line tokenized again from the first
  // and every line in view laid out again, for the change of one character
  // — and the caret put back where the change *before* it had left it,
  // which for the first change of a session was the top of the file.
  const { language, runs } = countingLanguage();
  const value = Array.from({ length: 3000 }, (_, i) => `line ${i}`).join('\n');
  await renderX11(h(CodeEditor, { defaultValue: value, language }), {
    width: 400,
    height: 300,
  });
  const node = editorNode();
  node.select({ line: 1500, ch: 4 }, { line: 1500, ch: 4 });
  await act(() => {});
  for (const ch of 'abc') node.insertText(ch, 'type');
  await act(() => {});
  assert.strictEqual(node.lines[1500], 'lineabc 1500');

  await walked(node);
  let before = runs();
  node.undo();
  await act(() => {});
  assert.strictEqual(node.lines[1500], 'line 1500', 'the run is one step');
  assert.deepStrictEqual(node.selection, {
    anchor: { line: 1500, ch: 4 },
    head: { line: 1500, ch: 4 },
  });
  assert.ok(runs() - before < 5, `undo tokenized ${runs() - before} lines`);
  assert.ok(!node.canUndo && node.canRedo);

  await walked(node);
  before = runs();
  node.redo();
  await act(() => {});
  assert.strictEqual(node.lines[1500], 'lineabc 1500');
  assert.deepStrictEqual(node.selection.head, { line: 1500, ch: 7 });
  assert.ok(runs() - before < 5, `redo tokenized ${runs() - before} lines`);
  assert.strictEqual(node.value.split('\n').length, 3000);
});

test('a replacement is the lines it changes, and one that changes none is no step', async () => {
  const { language, runs } = countingLanguage();
  const value = Array.from({ length: 3000 }, (_, i) => `line ${i}`).join('\n');
  await renderX11(h(CodeEditor, { defaultValue: value, language }), {
    width: 400,
    height: 300,
  });
  const node = editorNode();
  node.select({ line: 1500, ch: 0 }, { line: 1500, ch: 0 });
  await act(() => {});

  // select all, paste the same file: the text is as it was. (Selecting
  // all shows the end of the file, which is tokenizing of its own.)
  node.selectAll();
  await act(() => {});
  await walked(node);
  let before = runs();
  node.insertText(value);
  await act(() => {});
  assert.strictEqual(node.value, value);
  assert.ok(!node.canUndo, 'no change, no step');
  assert.ok(runs() - before < 5, `tokenized ${runs() - before} lines`);

  // …and one line of it different, the way a formatter hands a file back
  const edited = value.replace('line 2990\n', 'line 2990;\n');
  node.selectAll();
  await act(() => {});
  await walked(node);
  before = runs();
  node.insertText(edited);
  await act(() => {});
  assert.strictEqual(node.value, edited);
  assert.ok(runs() - before < 25, `tokenized ${runs() - before} lines`);
  node.undo();
  await act(() => {});
  assert.strictEqual(node.value, value, 'one undo takes it back');

  // a value set from outside that differs in one line is that line's edit
  await walked(node);
  before = runs();
  node.value = edited;
  await act(() => {});
  assert.strictEqual(node.lines[2990], 'line 2990;');
  assert.ok(runs() - before < 25, `tokenized ${runs() - before} lines`);
});

test('a paste of two hundred thousand lines, and its undo', async () => {
  // `splice(at, n, ...lines)` spreads its arguments onto the stack, and past
  // a hundred thousand or so that throws: a pasted log did.
  await renderX11(
    h(CodeEditor, { defaultValue: 'first\nlast', language: sql() }),
    { width: 400, height: 300 },
  );
  const node = editorNode();
  node.select({ line: 1, ch: 0 }, { line: 1, ch: 0 });
  const log = Array.from({ length: 200_000 }, (_, i) => `${i}`).join('\n');
  node.insertText(log + '\n');
  await act(() => {});
  assert.strictEqual(node.lines.length, 200_002);
  assert.strictEqual(node.lines[200_001], 'last');
  node.undo();
  await act(() => {});
  assert.deepStrictEqual([...node.lines], ['first', 'last']);
  node.redo();
  await act(() => {});
  assert.strictEqual(node.lines.length, 200_002);
});

test('scrolling a long file keeps a bounded number of laid-out lines', async () => {
  // Every line entry holds a text layout, native memory on every backend;
  // a file scrolled end to end used to keep one for each of its lines. A
  // viewport a step, so that every line of the file is laid out once.
  const value = Array.from({ length: 6000 }, (_, i) => `line ${i}`).join('\n');
  await renderX11(h(CodeEditor, { defaultValue: value }), {
    width: 400,
    height: 300,
  });
  const node = editorNode();
  const kept = (): number =>
    (node as unknown as { _lineCache: Map<number, unknown> })._lineCache.size;
  let most = 0;
  let steps = 0;
  while (node.scrollBy(0, 250)) {
    await act(() => {});
    most = Math.max(most, kept());
    steps++;
  }
  assert.ok(steps > 100, `${steps} steps to the end`);
  assert.ok(most > 0 && most <= 2048 + 64, `${most} lines kept`);
});

/** A long line's pieces, and how many of them are laid out. */
interface Pieces {
  chunks: ReadonlyArray<{ layout: unknown; x: number }>;
  width: number;
}
const laidOut = (layout: Pieces) =>
  layout.chunks.filter((c) => c.layout).length;

test('a long line is laid out as far as anything asks about it', async () => {
  // Opening a minified file shaped every piece of its one line before the
  // first paint: 1.4 s for a million characters, of which the view showed
  // one piece.
  const line = 'let alpha = beta(gamma, { delta: 1 }); '.repeat(2000); // 78,000
  await renderX11(h(CodeEditor, { defaultValue: line }), {
    width: 600,
    height: 200,
  });
  const node = editorNode();
  const inside = node as unknown as LineInternals;
  const layout = inside._lineEntry(0).layout as unknown as Pieces;
  assert.ok(layout.chunks.length > 30, `${layout.chunks.length} pieces`);
  assert.ok(
    laidOut(layout) <= 2,
    `${laidOut(layout)} of ${layout.chunks.length} pieces laid out for a view of its start`,
  );
  // in a monospace face the guess is the line's width, to the column the
  // trailing space adds
  const advance = inside._caretX({ line: 0, ch: 1 });
  assert.ok(
    Math.abs(layout.width - line.length * advance) < 1,
    `guessed ${layout.width}, not ${line.length * advance}`,
  );
  // the caret at the end lays the line out, and lands where one layout of
  // the whole line would put it
  const end = inside._caretX({ line: 0, ch: line.length });
  assert.strictEqual(laidOut(layout), layout.chunks.length);
  assert.ok(
    Math.abs(end - line.length * advance) < 0.01 * (line.length / 100),
    `the end at ${end}, not ${line.length * advance}`,
  );
});

test('a piece of a long line that ends on a space keeps it', async () => {
  // A piece is set where the caret stands at the end of the one before it.
  // Set at that one's width, which leaves out the space a layout ends on,
  // the next piece started a column early: the space vanished from the
  // screen, and every column after it was out by one more.
  const line = 'let alpha = beta(gamma, { delta: 1 }); '.repeat(2000);
  await renderX11(h(CodeEditor, { defaultValue: line }), {
    width: 600,
    height: 200,
  });
  const node = editorNode();
  const inside = node as unknown as LineInternals;
  const advance = inside._caretX({ line: 0, ch: 1 });
  type Seamed = { chunks: ReadonlyArray<{ u16: number; text: string }> };
  const pieces = () =>
    (inside._lineEntry(0).layout as unknown as Seamed).chunks;
  const after = pieces().filter(
    (piece, k) => k > 0 && pieces()[k - 1].text.endsWith(' '),
  );
  assert.ok(after.length > 2, `${after.length} pieces after one on a space`);
  for (const piece of after) {
    const x = inside._caretX({ line: 0, ch: piece.u16 });
    assert.ok(
      Math.abs(x - piece.u16 * advance) < 0.5,
      `column ${piece.u16} at ${x}, not ${piece.u16 * advance}`,
    );
  }
  // …and after an edit, which keeps the pieces before it as they were
  const end = { line: 0, ch: line.length };
  node.select(end, end);
  node.insertText('x');
  await act(() => {});
  const x = inside._caretX({ line: 0, ch: line.length + 1 });
  assert.ok(
    Math.abs(x - (line.length + 1) * advance) < 1,
    `the end at ${x}, not ${(line.length + 1) * advance}`,
  );
});

test('a guess short of a long line grows the scroll extent as it is laid out', async () => {
  // A proportional face: \`m\` is wider than the \`0\` a column is measured
  // by, so the guess falls short. Scrolled to where the guess ends, the
  // pieces there are laid out, and the extent follows what they measure.
  const line = 'm'.repeat(20_000);
  await renderX11(
    h(CodeEditor, {
      defaultValue: line,
      style: { fontFamily: 'sans-serif' },
    }),
    { width: 600, height: 200 },
  );
  const node = editorNode();
  const inside = node as unknown as LineInternals & {
    _maxScrollX(): number;
    _widest: number;
  };
  const layout = inside._lineEntry(0).layout as unknown as Pieces;
  const guessed = inside._maxScrollX();
  const laid = laidOut(layout);
  node.scrollBy(1e9, 0);
  await act(() => {});
  assert.ok(
    laidOut(layout) > laid,
    'scrolled right, the pieces in view are laid out',
  );
  const end = inside._caretX({ line: 0, ch: line.length });
  assert.ok(inside._maxScrollX() > guessed, 'and the extent grew');
  assert.ok(
    inside._widest >= end - 0.5,
    `the extent reaches the end of the line: ${inside._widest} for ${end}`,
  );
});

test('typing at the end of a long line shapes the piece it lands in, not the line', async () => {
  const line = 'let alpha = beta(gamma, { delta: 1 }); '.repeat(160);
  await renderX11(h(CodeEditor, { defaultValue: line }), {
    width: 600,
    height: 200,
  });
  const node = editorNode();
  const end = { line: 0, ch: line.length };
  node.select(end, end);
  await act(() => {});
  const app = (
    node as unknown as {
      app: { fonts: { layout: (...a: unknown[]) => unknown } };
    }
  ).app;
  const inner = app.fonts.layout;
  // characters shaped, not calls: one whole-line layout a keystroke is one
  // call, and is the cost this is about
  let shaped = 0;
  app.fonts.layout = function (...a: unknown[]) {
    const spans = a[0] as string | Array<{ text: string }>;
    shaped +=
      typeof spans === 'string'
        ? spans.length
        : spans.reduce((n, sp) => n + sp.text.length, 0);
    return inner.apply(this, a);
  };
  try {
    for (let i = 0; i < 5; i++) {
      node.insertText('x');
      await act(() => {});
    }
  } finally {
    app.fonts.layout = inner;
  }
  // the piece at the end, at most a couple of thousand characters, a key
  assert.ok(
    shaped < 5 * 2500,
    `${shaped} characters shaped for five keys on a line of ${line.length}`,
  );
  assert.strictEqual(node.value, `${line}xxxxx`);
});

test('an edit keeps the pieces before it as they were, and builds nothing for them', async () => {
  // Typing at the end of a line of a million characters built a key from
  // every piece's text and looked each one up, on every keystroke: most of
  // 34 ms a key. The pieces an edit left alone — the same text at the same
  // place, in the same colours — are now the old pieces themselves.
  const line = 'let alpha = beta(gamma, { delta: 1 }); '.repeat(160);
  await renderX11(h(CodeEditor, { defaultValue: line }), {
    width: 600,
    height: 200,
  });
  const node = editorNode();
  type Pieces = { chunks: ReadonlyArray<{ u16: number; text: string }> };
  const pieces = () =>
    (node as unknown as LineInternals)._lineEntry(0)
      .layout as unknown as Pieces;
  const before = pieces().chunks;
  assert.ok(before.length > 3, `${before.length} pieces`);
  const end = { line: 0, ch: line.length };
  node.select(end, end);
  node.insertText('x');
  await act(() => {});
  const after = pieces().chunks;
  // every piece but the last is the one it was, object for object
  for (let k = 0; k < before.length - 1; k++) {
    assert.strictEqual(after[k], before[k], `piece ${k} was rebuilt`);
  }
  assert.strictEqual(
    after.map((c) => c.text).join(''),
    `${line}x`,
    'and the pieces are the line',
  );
  // an edit in the middle keeps the pieces before it, not the ones after
  const mid = { line: 0, ch: before[2].u16 + 5 };
  node.select(mid, mid);
  node.insertText('y');
  await act(() => {});
  const again = pieces().chunks;
  assert.strictEqual(again[0], after[0]);
  assert.strictEqual(again[1], after[1]);
  assert.notStrictEqual(again[2], after[2], 'the piece it landed in is new');
  assert.strictEqual(
    again.map((c) => c.text).join(''),
    node.value,
    'and the pieces are still the line',
  );
});

test('a jump far into a fresh file paints a guess, then the tokens the walk found', async () => {
  // The first jump to the end of a file tokenized every line above it
  // first. Now the lines in view run from a guess — here the top level,
  // wrong, since a block opened on line 0 never closes — and the tokenizer
  // walks there in the background and tells the editor, which repaints.
  let runs = 0;
  const language = lineModeLanguage<{ open: boolean }>({
    name: 'blocks',
    startState: () => ({ open: false }),
    runLine(text, state) {
      runs++;
      if (text === '<<') state.open = true;
      return text
        ? [
            {
              from: 0,
              to: text.length,
              type: state.open ? 'comment' : 'keyword',
            },
          ]
        : [];
    },
  });
  const value = Array.from({ length: 20_000 }, (_, i) =>
    i === 0 ? '<<' : `line ${i}`,
  ).join('\n');
  const { ctx, windowNode } = await renderX11(
    h(CodeEditor, {
      defaultValue: value,
      language,
      lineNumbers: true,
      style: { flexGrow: 1 },
    }),
    { width: 400, height: 300, screen: { width: 1000, height: 1000 } },
  );
  const node = editorNode();
  await act();
  // the walk held until the guess has been painted, so the frame shows it
  // whatever the timing
  const tok = (
    node as unknown as {
      _tok: { guessedTo: number; worker: unknown; work(): void };
    }
  )._tok;
  const work = tok.work;
  let held = true;
  tok.work = function (this: typeof tok) {
    if (!held) return work.call(this);
    this.worker = null;
  };
  runs = 0;
  node.moveCaret({ line: 19_999, ch: 0 }, false);
  assert.ok(runs < 300, `the jump ran ${runs} lines`);
  await act();
  assert.ok(tok.guessedTo >= 0, 'the lines in view are a guess');
  const guessed = await editorPixels(ctx, node);
  held = false;
  tok.work();
  const start = Date.now();
  while (tok.guessedTo >= 0) {
    assert.ok(Date.now() - start < 10_000, 'the walk finished');
    await new Promise((r) => setTimeout(r, 10));
  }
  await act();
  const walked = await editorPixels(ctx, node);
  assert.ok(
    !Buffer.from(guessed).equals(Buffer.from(walked)),
    'the guess was painted, and then corrected',
  );
  await act(() => {
    (windowNode as unknown as { invalidate(all: boolean): void }).invalidate(
      true,
    );
  });
  assert.ok(
    Buffer.from(walked).equals(Buffer.from(await editorPixels(ctx, node))),
    'the corrected frame is what a full repaint paints',
  );
  await cleanup();
});

test('a new font size repaints the editor, though its box does not move', async () => {
  // A fixed height keeps the box where it was, so core claims nothing for a
  // new `fontSize`: the rows stayed at the old size until something else
  // damaged them. Held to a full repaint, byte for byte.
  const at = (fontSize: number) =>
    h(CodeEditor, {
      defaultValue: 'select col1, col2\nfrom t\nwhere x > 1;',
      language: sql(),
      style: { width: 320, height: 120, fontSize },
    });
  const { ctx, windowNode, rerender } = await renderX11(at(13), {
    width: 400,
    height: 200,
  });
  const node = editorNode();
  const before = await editorPixels(ctx, node);
  await rerender(at(20));
  await act();
  const after = await editorPixels(ctx, node);
  assert.ok(
    !Buffer.from(before).equals(Buffer.from(after)),
    'the new size is painted',
  );
  await act(() => {
    (windowNode as unknown as { invalidate(all: boolean): void }).invalidate(
      true,
    );
  });
  assert.ok(
    Buffer.from(after).equals(Buffer.from(await editorPixels(ctx, node))),
    'what was painted is what a full repaint paints',
  );
  await cleanup();
});

test('lineHeight sets the rows apart, and the caret and clicks follow', async () => {
  // A multiple of the face's own line, as a <text>'s is: the rows grow and
  // every row-based answer grows with them.
  const at = (lineHeight: number) =>
    h(CodeEditor, {
      defaultValue: 'one\ntwo\nthree',
      style: { width: 300, height: 200, lineHeight },
    });
  const { rerender } = await renderX11(at(1), { width: 400, height: 300 });
  const own = editorNode().metrics().lineHeight;
  await rerender(at(1.5));
  await act();
  const node = editorNode();
  near(node.metrics().lineHeight, own * 1.5, 'a row is 1.5 lines', 0.01);
  await act(() => node.select({ line: 2, ch: 0 }, { line: 2, ch: 0 }));
  const third = node.caretRect();
  await act(() => node.select({ line: 0, ch: 0 }, { line: 0, ch: 0 }));
  near(
    third.y - node.caretRect().y,
    own * 3,
    'the third line is two taller rows down',
    0.5,
  );
  await cleanup();
});

test('a chord is never typed: Super+S, and on a Mac ⌘S, leave the text as it was', async () => {
  await renderX11(h(CodeEditor, { defaultValue: 'select 1', language: sql() }));
  const node = editorNode();
  const app = node.app as unknown as { primaryModifier?: string };
  await userEvent.click(node as unknown as DrawnNode);
  await userEvent.key(XK_END);
  await userEvent.key(0x73 /* s */, { modifiers: ['Super'] });
  await userEvent.key(0x73, { modifiers: ['Control'] });
  assert.equal(
    node.value,
    'select 1',
    'Super+S and Ctrl+S type nothing on X11',
  );
  const was = app.primaryModifier;
  app.primaryModifier = 'Super';
  try {
    await userEvent.key(0x73, { modifiers: ['Super'] });
    assert.equal(node.value, 'select 1', '⌘S types nothing on a Mac');
    await userEvent.key(0x6e /* n */, { modifiers: ['Super'] });
    await userEvent.key(0x32 /* 2 */, { modifiers: ['Super'] });
    assert.equal(
      node.value,
      'select 1',
      'nor does any other ⌘ chord the editor does not know',
    );
    // the chords the editor does know are ⌘ ones there
    await userEvent.type(node as unknown as DrawnNode, '0', {
      skipClick: true,
    });
    assert.equal(node.value, 'select 10');
    await userEvent.key(0x7a /* z */, { modifiers: ['Super'] });
    assert.equal(node.value, 'select 1', '⌘Z undoes');
    await userEvent.key(0x61 /* a */, { modifiers: ['Super'] });
    await userEvent.type(node as unknown as DrawnNode, 'x', {
      skipClick: true,
    });
    assert.equal(node.value, 'x', '⌘A selects all');
  } finally {
    app.primaryModifier = was;
  }
});

test('on a Mac ⌥ moves by words and ⌘ by lines', async () => {
  await renderX11(
    h(CodeEditor, { defaultValue: 'select one two\nfrom t', language: sql() }),
  );
  const node = editorNode();
  const app = node.app as unknown as { primaryModifier?: string };
  await userEvent.click(node as unknown as DrawnNode);
  const was = app.primaryModifier;
  app.primaryModifier = 'Super';
  try {
    await userEvent.key(XK_UP, { modifiers: ['Super'] }); // to the start
    await userEvent.key(XK_END);
    await userEvent.key(XK_LEFT, { modifiers: ['Alt'] });
    await userEvent.type(node as unknown as DrawnNode, 'q', {
      skipClick: true,
    });
    assert.equal(
      node.value.split('\n')[0],
      'select one qtwo',
      '⌥← goes back a word',
    );
    await userEvent.key(XK_LEFT, { modifiers: ['Super'] });
    await userEvent.type(node as unknown as DrawnNode, 'w', {
      skipClick: true,
    });
    assert.equal(
      node.value.split('\n')[0],
      'wselect one qtwo',
      '⌘← goes to the line’s start',
    );
    await userEvent.key(XK_DOWN, { modifiers: ['Super'] });
    await userEvent.type(node as unknown as DrawnNode, 'k', {
      skipClick: true,
    });
    assert.equal(node.value.split('\n')[1], 'from tk', '⌘↓ goes to the end');
  } finally {
    app.primaryModifier = was;
  }
});

// --- line wrapping -----------------------------------------------------------
//
// `lineWrapping` cuts a line wider than the text area into rows. What that
// changes is everything vertical — which row a position is drawn on, where
// a line starts, what a press lands on, how far a key moves — so each is
// held to what the rows are, at 1x and at 2x, and the scroll API to lines,
// which is what a preview beside the editor follows.

/** Forty four-letter words: a paragraph of an MDX file, one line of it. */
const PARAGRAPH = 'word '.repeat(40).trimEnd();

/** An inset of 12 logical pixels a side (padding 10, border 2). */
const INSET = { padding: 10, borderWidth: 2 };

/** The columns a line's rows start at, read off the caret's rect a column
 *  at a time: a new row is a caret further down the text — its rect plus
 *  the scroll, since placing the caret scrolls to it. */
function rowStarts(node: CodeEditorNode, line: number): number[] {
  const text = node.lines[line];
  const down = (ch: number): number => {
    node.select({ line, ch }, { line, ch });
    return node.caretRect().y + node.scrollTop;
  };
  const starts = [0];
  let y = down(0);
  for (let ch = 1; ch <= text.length; ch++) {
    const at = down(ch);
    if (at > y + 0.5) starts.push(ch);
    y = at;
  }
  return starts;
}

/** Whether anything is drawn in the gutter beside each of the view's first
 *  `rows` rows — a line number, or not. */
async function gutterInk(
  ctx: unknown,
  node: CodeEditorNode,
  rows: number,
): Promise<boolean[]> {
  const inside = node as unknown as {
    _contentRect(): { x: number; y: number };
    _gutterWidth(): number;
    _lineH: number;
  };
  const content = inside._contentRect();
  const width = inside._gutterWidth();
  const lineH = inside._lineH;
  const height = Math.ceil(rows * lineH);
  const { data } = await (
    ctx as {
      getImageData(
        x: number,
        y: number,
        w: number,
        h: number,
      ): Promise<{ data: Uint8ClampedArray }>;
    }
  ).getImageData(content.x, content.y, width, height);
  const ground = data.slice(0, 4).join(',');
  const ink: boolean[] = [];
  for (let row = 0; row < rows; row++) {
    let any = false;
    const top = Math.ceil(row * lineH) + 1;
    const bottom = Math.floor((row + 1) * lineH) - 1;
    for (let y = top; y < bottom && !any; y++) {
      for (let x = 0; x < width && !any; x++) {
        const i = (y * width + x) * 4;
        any = data.slice(i, i + 4).join(',') !== ground;
      }
    }
    ink.push(any);
  }
  return ink;
}

test('lineWrapping: a long line is rows broken between words, numbered on the first, and Up and Down walk them', async (t) => {
  holdClock(t, blinkClock);
  const value = ['top', PARAGRAPH, 'end'].join('\n');
  let reference: number[] | null = null;
  for (const scale of [1, 2]) {
    const at = `at ${scale}x`;
    const { ctx } = await renderX11(
      h(CodeEditor, {
        defaultValue: value,
        lineWrapping: true,
        lineNumbers: true,
        rows: 12,
        style: { width: 300, ...INSET },
      }),
      { scale, width: 400, height: 320, screen: { width: 1000, height: 800 } },
    );
    const node = editorNode();
    const { lineHeight } = node.metrics();
    const starts = rowStarts(node, 1);
    assert.ok(
      starts.length >= 3,
      `the paragraph is ${starts.length} rows ${at}`,
    );
    for (const start of starts) {
      assert.strictEqual(start % 5, 0, `a row starts a word: ${starts} ${at}`);
    }
    assert.ok(starts.length <= 10, `${starts.length} rows ${at}`);
    if (reference) {
      assert.deepStrictEqual(
        starts,
        reference,
        `the logical width breaks alike ${at}`,
      );
    }
    reference = starts;

    // the caret on each row: a row further down, at the text's left edge
    const top = node.caretRect;
    for (const [k, start] of starts.entries()) {
      node.select({ line: 1, ch: start }, { line: 1, ch: start });
      near(top.call(node).y, 12 + (1 + k) * lineHeight, `row ${k} ${at}`, 0.5);
    }

    // Down walks the rows of the line, keeping the column, then the next line
    await userEvent.click(node as unknown as DrawnNode);
    node.moveCaret({ line: 0, ch: 2 }, false);
    const x = node.caretRect().x;
    for (const [k, start] of starts.entries()) {
      await userEvent.key(XK_DOWN);
      assert.deepStrictEqual(
        node.selection.head,
        { line: 1, ch: start + 2 },
        `Down to row ${k} ${at}`,
      );
      near(node.caretRect().x, x, `the column kept on row ${k} ${at}`, 0.5);
    }
    await userEvent.key(XK_DOWN);
    assert.deepStrictEqual(
      node.selection.head,
      { line: 2, ch: 2 },
      `past it ${at}`,
    );
    for (let k = starts.length - 1; k >= 0; k--) {
      await userEvent.key(XK_UP);
      assert.deepStrictEqual(
        node.selection.head,
        { line: 1, ch: starts[k] + 2 },
        `Up to row ${k} ${at}`,
      );
    }
    await userEvent.key(XK_UP);
    assert.deepStrictEqual(
      node.selection.head,
      { line: 0, ch: 2 },
      `back ${at}`,
    );

    // a number beside each line's first row, and none beside the rest
    await act();
    assert.deepStrictEqual(
      await gutterInk(ctx, node, 2 + starts.length),
      [true, true, ...starts.slice(1).map(() => false), true],
      `the gutter ${at}`,
    );
    await cleanup();
  }
});

test('lineWrapping: Home and End stop at the row’s ends, then the line’s, and so do ⌘← and ⌘→ on a Mac', async () => {
  const value = `  ${PARAGRAPH}`;
  await renderX11(
    h(CodeEditor, {
      defaultValue: value,
      lineWrapping: true,
      rows: 10,
      style: { width: 300, ...INSET },
    }),
    { width: 400, height: 300 },
  );
  const node = editorNode();
  const starts = rowStarts(node, 0);
  assert.ok(starts.length >= 3, `${starts.length} rows`);
  const rowY = (k: number): number => {
    node.select({ line: 0, ch: starts[k] }, { line: 0, ch: starts[k] });
    return node.caretRect().y;
  };
  const row1 = rowY(1);
  const row2 = rowY(2);
  await userEvent.click(node as unknown as DrawnNode);
  const inRow1 = { line: 0, ch: starts[1] + 3 };

  node.moveCaret(inRow1, false);
  await userEvent.key(XK_END);
  assert.deepStrictEqual(node.selection.head, { line: 0, ch: starts[2] });
  near(node.caretRect().y, row1, 'End stays on the row, at its end', 0.5);
  assert.ok(node.caretRect().x > 100, 'at the right of it');
  await userEvent.key(XK_END);
  assert.deepStrictEqual(
    node.selection.head,
    { line: 0, ch: value.length },
    'End again goes to the line’s end',
  );

  node.moveCaret(inRow1, false);
  await userEvent.key(XK_HOME);
  assert.deepStrictEqual(
    node.selection.head,
    { line: 0, ch: starts[1] },
    'the row’s start',
  );
  near(node.caretRect().y, row1, 'and on the row', 0.5);
  await userEvent.key(XK_HOME);
  assert.deepStrictEqual(
    node.selection.head,
    { line: 0, ch: 2 },
    'the indentation',
  );
  await userEvent.key(XK_HOME);
  assert.deepStrictEqual(
    node.selection.head,
    { line: 0, ch: 0 },
    'the line’s start',
  );

  // a caret End left at a row's end, Down: the next row, at the same x
  node.moveCaret(inRow1, false);
  await userEvent.key(XK_END);
  await userEvent.key(XK_DOWN);
  near(node.caretRect().y, row2, 'Down from a row’s end is the next row', 0.5);

  const app = node.app as unknown as { primaryModifier?: string };
  const was = app.primaryModifier;
  app.primaryModifier = 'Super';
  try {
    node.moveCaret(inRow1, false);
    await userEvent.key(XK_RIGHT, { modifiers: ['Super'] });
    assert.deepStrictEqual(
      node.selection.head,
      { line: 0, ch: starts[2] },
      '⌘→',
    );
    near(node.caretRect().y, row1, '⌘→ stays on the row', 0.5);
    await userEvent.key(XK_RIGHT, { modifiers: ['Super'] });
    assert.deepStrictEqual(
      node.selection.head,
      { line: 0, ch: value.length },
      '⌘→ again',
    );
    node.moveCaret(inRow1, false);
    await userEvent.key(XK_LEFT, { modifiers: ['Super'] });
    assert.deepStrictEqual(
      node.selection.head,
      { line: 0, ch: starts[1] },
      '⌘←',
    );
    await userEvent.key(XK_LEFT, { modifiers: ['Super'] });
    assert.deepStrictEqual(
      node.selection.head,
      { line: 0, ch: 0 },
      '⌘← again: the line’s start, with no stop at the indentation',
    );
    // ⌘⌫ deletes back to where ⌘← goes
    node.moveCaret(inRow1, false);
    await userEvent.key(XK_BACKSPACE, { modifiers: ['Super'] });
    assert.strictEqual(
      node.value,
      value.slice(0, starts[1]) + value.slice(starts[1] + 3),
      '⌘⌫ to the row’s start',
    );
  } finally {
    app.primaryModifier = was;
  }
});

test('lineWrapping: a press and a drag on wrapped rows land on the characters under the pointer, at 1x and 2x', async () => {
  // The targets are logical window points, chosen from the 1x editor's
  // metrics a quarter of a column and half a row inside a cell; the same
  // points at 2x land on the same characters, and the same logical width
  // breaks the same rows.
  const value = ['top', PARAGRAPH, 'end'].join('\n');
  const props = {
    defaultValue: value,
    lineWrapping: true,
    rows: 12,
    style: { width: 300, ...INSET },
  };
  let reference: unknown = null;
  for (const scale of [1, 2]) {
    await renderX11(h(CodeEditor, props), {
      scale,
      width: 400,
      height: 320,
      screen: { width: 1000, height: 800 },
    });
    const node = editorNode();
    const drawn = node as unknown as DrawnNode;
    const origin = { x: drawn.abs.x / scale, y: drawn.abs.y / scale };
    const { lineHeight, charWidth } = node.metrics();
    const starts = rowStarts(node, 1);
    const point = (row: number, column: number) => ({
      x: origin.x + 12 + charWidth * (column + 0.25),
      y: origin.y + 12 + lineHeight * (1 + row + 0.5),
    });
    const press = point(2, 7);
    await userEvent.click(drawn, offsetTo(node, press.x, press.y, scale));
    const pressed = { ...node.selection.head };
    assert.deepStrictEqual(
      pressed,
      { line: 1, ch: starts[2] + 7 },
      `at ${scale}x`,
    );
    // past the end of a row: its end, drawn on it
    const right = {
      x: origin.x + drawn.abs.width / scale - 14,
      y: point(1, 0).y,
    };
    await userEvent.click(drawn, offsetTo(node, right.x, right.y, scale));
    const past = { ...node.selection.head };
    assert.deepStrictEqual(past, { line: 1, ch: starts[2] }, `at ${scale}x`);
    near(
      node.caretRect().y,
      12 + 2 * lineHeight,
      `drawn on row 1 at ${scale}x`,
      0.5,
    );
    const from = point(0, 3);
    const to = point(3, 4);
    await act(() => {
      fireEvent.mouseDown(drawn, offsetTo(node, from.x, from.y, scale));
      fireEvent.mouseMove(drawn, offsetTo(node, to.x, to.y, scale));
      fireEvent.mouseUp(drawn, offsetTo(node, to.x, to.y, scale));
    });
    assert.deepStrictEqual(node.selection, {
      anchor: { line: 1, ch: starts[0] + 3 },
      head: { line: 1, ch: starts[3] + 4 },
    });
    const result = { starts, pressed, past, dragged: node.selection };
    if (reference) assert.deepStrictEqual(result, reference, `2x as 1x`);
    reference = result;
    await cleanup();
  }
});

test('lineWrapping: a resize breaks the rows again, and what was at the top stays there', async () => {
  // What is kept is the text at the top: the row the view showed first is
  // found again in the line broken at the new width, wider or narrower.
  const value = Array.from({ length: 80 }, (_, i) => `${i} ${PARAGRAPH}`).join(
    '\n',
  );
  const ref = React.createRef<CodeEditorHandle>();
  const editor = (width: number) =>
    h(CodeEditor, {
      defaultValue: value,
      lineWrapping: true,
      ref,
      style: { width, height: 300, ...INSET },
    });
  const { rerender } = await renderX11(editor(300), {
    width: 700,
    height: 400,
  });
  const node = editorNode();
  const handle = ref.current!;
  const starts = (line: number): number[] =>
    (
      node as unknown as { _wrapOf(line: number): { starts: number[] } }
    )._wrapOf(line).starts;
  // Which row of line 30 is the one at the top, as `firstVisibleLine` reads
  // a row: the one the view's top pixel row shows the middle of. Not the
  // caret's place to a pixel — the offsets are whole pixels, so a row
  // brought to the top and kept there through a resize is a fraction of a
  // pixel either way of it each time, and how far depends on the face.
  const topRow = (rows: number): number =>
    Math.floor((handle.lineAt(handle.scrollTop + 0.5) - 30) * rows);
  // the caret is on line 30, and placed before the view is moved: placing
  // it after would move the view to it
  node.select({ line: 30, ch: 0 }, { line: 30, ch: 0 });
  assert.ok(handle.scrollToLine(30));
  assert.strictEqual(handle.firstVisibleLine, 30);
  const narrow = starts(30);
  assert.strictEqual(topRow(narrow.length), 0, 'line 30 at the top');
  const atNarrow = node.caretRect().y;
  near(atNarrow, 12, 'its first row at the top of the view', 1);
  await rerender(editor(600));
  await act();
  assert.strictEqual(
    handle.firstVisibleLine,
    30,
    'wider: line 30 still at the top',
  );
  const wide = starts(30);
  assert.strictEqual(topRow(wide.length), 0, 'its first row');
  near(node.caretRect().y, atNarrow, 'where it was, to a pixel', 1.5);
  assert.ok(
    wide.length < narrow.length,
    `wider rows hold more: ${wide.length} rows, from ${narrow.length}`,
  );
  await rerender(editor(300));
  await act();
  assert.strictEqual(handle.firstVisibleLine, 30, 'and narrower again');
  assert.deepStrictEqual(starts(30), narrow, 'the rows it had');

  // a row inside a line at the top: the words it starts with stay there
  node.select({ line: 30, ch: narrow[3] }, { line: 30, ch: narrow[3] });
  assert.ok(
    handle.scrollBy(
      0,
      handle.lineTop(30 + 3 / narrow.length) - handle.scrollTop,
    ),
  );
  assert.strictEqual(topRow(narrow.length), 3, 'the fourth row at the top');
  const atFourth = node.caretRect().y;
  await rerender(editor(600));
  await act();
  assert.strictEqual(handle.firstVisibleLine, 30);
  // the last of the wider rows starting at or before the column
  const holding = wide.filter((start) => start <= narrow[3]).length - 1;
  assert.strictEqual(
    topRow(wide.length),
    holding,
    'the row it is on now, wider, at the top',
  );
  near(node.caretRect().y, atFourth, 'where it was, to a pixel', 1.5);
  // nothing to scroll across, however long a line
  assert.strictEqual(handle.scrollBy(100, 0), false);
  assert.strictEqual(handle.scrollLeft, 0);
});

test('lineWrapping: scrollToLine, firstVisibleLine and onScroll speak lines, at 1x and 2x', async () => {
  // A preview kept beside the editor reads the line at the top and brings a
  // line to the top: both in lines, however many rows a line is.
  // Line 10 is a few rows and leaves room under it in a view of ten, in any
  // monospace face from narrow to wide.
  const value = Array.from({ length: 60 }, (_, i) =>
    i === 20
      ? `${PARAGRAPH} ${PARAGRAPH} ${PARAGRAPH}`
      : i === 10
        ? `10 ${'word '.repeat(24).trimEnd()}`
        : i % 2
          ? `short ${i}`
          : `${i} ${PARAGRAPH}`,
  ).join('\n');
  for (const options of [{ width: 400, height: 300 }, AT_2X]) {
    const s = options === AT_2X ? 2 : 1;
    const at = `at ${s}x`;
    const events: CodeEditorScrollEvent[] = [];
    const ref = React.createRef<CodeEditorHandle>();
    await renderX11(
      h(CodeEditor, {
        defaultValue: value,
        lineWrapping: true,
        rows: 10,
        ref,
        style: { width: 300, ...INSET },
        onScroll: (ev: CodeEditorScrollEvent) => events.push(ev),
      }),
      options,
    );
    const handle = ref.current!;
    const node = editorNode();
    const { lineHeight } = node.metrics();
    // Every line this looks at broken into rows first, at the top of the
    // text, where finding one taller than it was counted moves nothing: a
    // line broken for the first time above the view moves the offset with
    // it, and a sum of rows taken across such a move would not be the
    // place the editor scrolled to.
    const counted = Array.from(
      { length: 25 },
      (_, line) =>
        (
          node as unknown as { _wrapOf(line: number): { starts: number[] } }
        )._wrapOf(line).starts.length,
    );
    const rowsOf = (line: number): number => counted[line];
    const above = (line: number): number =>
      counted.slice(0, line).reduce((a, b) => a + b, 0);
    assert.ok(
      rowsOf(10) > 1 && rowsOf(10) < 8,
      `line 10 is ${rowsOf(10)} rows, and the view ten ${at}`,
    );

    assert.ok(handle.scrollToLine(10));
    assert.strictEqual(handle.firstVisibleLine, 10, `line 10 at the top ${at}`);
    near(
      handle.scrollTop,
      above(10) * lineHeight,
      `scrollToLine(10) ${at}`,
      1 / s,
    );
    assert.strictEqual(events.at(-1)!.firstVisibleLine, 10, `reported ${at}`);
    node.select({ line: 10, ch: 0 }, { line: 10, ch: 0 });
    near(node.caretRect().y, 12, `its first row at the top ${at}`, 1 / s);

    // the line after it, below its rows, is in view
    assert.strictEqual(
      handle.scrollToLine(11, 'nearest'),
      false,
      `in view ${at}`,
    );

    // a row down is still line 10 at the top: its second row is
    assert.ok(handle.scrollBy(0, lineHeight));
    assert.strictEqual(handle.firstVisibleLine, 10, `a row into line 10 ${at}`);
    assert.strictEqual(events.at(-1)!.firstVisibleLine, 10);
    // the rest of its rows and half of line 11's one: the offsets are whole
    // pixels, so a scroll to a row's very edge lands a fraction either side
    assert.ok(handle.scrollBy(0, (rowsOf(10) - 0.5) * lineHeight));
    assert.strictEqual(
      handle.firstVisibleLine,
      11,
      `past its rows, line 11 ${at}`,
    );

    // only as far as shows it, and to the middle
    assert.ok(handle.scrollToLine(15, 'nearest'));
    near(
      handle.scrollTop + handle.viewportHeight,
      above(16) * lineHeight,
      `line 15's last row at the bottom ${at}`,
      1 / s + 0.01,
    );
    assert.ok(handle.scrollToLine(13, 'center'));
    near(
      above(13) * lineHeight + 0.5 * lineHeight - handle.scrollTop,
      handle.viewportHeight / 2,
      `the one-row line 13 in the middle ${at}`,
      1 / s + 0.01,
    );
    // a line taller than the view goes to the top, where it starts
    assert.ok(rowsOf(20) > 10, `line 20 is ${rowsOf(20)} rows ${at}`);
    assert.ok(handle.scrollToLine(20, 'center'));
    assert.strictEqual(
      handle.firstVisibleLine,
      20,
      `a tall line at the top ${at}`,
    );
    near(
      handle.scrollTop,
      above(20) * lineHeight,
      `its first row ${at}`,
      1 / s,
    );

    // the event's extent is the rows': scrolled to the end, the offset is
    // what it says is left
    handle.scrollBy(0, 1e7);
    const last = events.at(-1)!;
    near(
      last.scrollY,
      last.contentHeight - last.viewportHeight,
      `the end ${at}`,
      1 / s,
    );
    assert.ok(
      last.contentHeight > 60 * lineHeight,
      `more than a row a line ${at}`,
    );
    assert.strictEqual(
      last.contentWidth,
      last.viewportWidth,
      `nothing across ${at}`,
    );
    assert.ok(handle.firstVisibleLine > 50, `the last lines ${at}`);
    await cleanup();
  }
});

test('lineWrapping: a scroll, a key and an edit paint what a full repaint would, at 1x and 2x', async (t) => {
  // Every step held to the same editor repainted whole, byte for byte: a
  // scroll copies the rows it keeps, an edit that makes a line a row longer
  // or shorter moves everything under it, and a scroll up into lines broken
  // for the first time keeps the view still while they are.
  holdClock(t, blinkClock);
  const value = Array.from({ length: 120 }, (_, i) =>
    i % 3 === 0 ? `${i} ${PARAGRAPH}` : `line ${i}`,
  ).join('\n');
  for (const scale of [1, 2]) {
    const { ctx, windowNode } = await renderX11(
      h(CodeEditor, {
        defaultValue: value,
        lineWrapping: true,
        lineNumbers: true,
        activeLine: true,
        style: { flexGrow: 1 },
      }),
      { scale, width: 400, height: 480, screen: { width: 1000, height: 1200 } },
    );
    const node = editorNode();
    const { abs } = node as unknown as DrawnNode;
    const area = abs.width * abs.height;
    const handle = node as unknown as CodeEditorHandle;
    node.focus();
    node.moveCaret({ line: 3, ch: 30 }, false);
    await act();
    const steps: Array<[string, () => void, number]> = [
      ['a scroll down', () => node.scrollBy(0, 48), 0.3],
      ['and another', () => node.scrollBy(0, 96), 0.3],
      ['back up', () => node.scrollBy(0, -30), 0.3],
      [
        'the caret down a row',
        () => node.moveCaret({ line: 3, ch: 70 }, false),
        1,
      ],
      [
        'a word typed: the line a row longer',
        () => node.insertText('extra words here '),
        1,
      ],
      ['undone', () => node.undo(), 1],
      [
        'a selection over rows and lines',
        () => node.select({ line: 3, ch: 20 }, { line: 6, ch: 50 }),
        1,
      ],
      ['let go', () => node.moveCaret({ line: 6, ch: 50 }, false), 1],
      ['a jump far down', () => handle.scrollToLine(90), 1],
      [
        'a scroll up into lines broken for the first time',
        () => node.scrollBy(0, -60),
        1,
      ],
      ['and again', () => node.scrollBy(0, -200), 1],
      [
        'a line joined to the one before',
        () => {
          node.replaceRange({ line: 80, ch: 999 }, { line: 81, ch: 0 }, ' ');
        },
        1,
      ],
    ];
    for (const [what, step, most] of steps) {
      const label = `${what} at ${scale}x`;
      const record = recordPasses(node);
      await act(() => step());
      record.stop();
      const painted = record.passes.reduce(
        (sum, d) => sum + (d ? d.width * d.height : area),
        0,
      );
      assert.ok(
        painted <= area * most,
        `${label} painted ${Math.round((100 * painted) / area)}% of the editor`,
      );
      const drawn = await editorPixels(ctx, node);
      await act(() => {
        (
          windowNode as unknown as { invalidate(all: boolean): void }
        ).invalidate(true);
      });
      assert.ok(
        Buffer.from(drawn).equals(Buffer.from(await editorPixels(ctx, node))),
        `after ${label} the frame and a full repaint differ`,
      );
    }
    await cleanup();
  }
});

test('lineWrapping: fifty thousand lines open and jump laying out only what is shown, and the view holds still while what is above it is broken', async () => {
  // A line nobody has looked at is counted from its length. Every fourth is
  // a paragraph; and of every sixteen, three are ten words each wider than
  // half a row, which wrap a word a row — more rows than their length says
  // — and one is two letters with spaces between them that hang off the
  // first row — fewer. Which is what a scroll up onto them finds out. The
  // words are sized from the columns a row holds, which are the face's: a
  // word of twenty letters was one a row on a Mac and what its length said
  // on Linux.
  const ref = React.createRef<CodeEditorHandle>();
  await renderX11(
    h(CodeEditor, {
      defaultValue: '',
      lineWrapping: true,
      ref,
      style: { width: 300, height: 300, ...INSET },
    }),
    { width: 400, height: 400 },
  );
  const node = editorNode();
  const handle = ref.current!;
  const inside = node as unknown as {
    _rowsColumns: number;
    _lineCache: Map<number, { wrap: unknown }>;
    _rows: { rowsOf(line: number): number };
    _wrapOf(line: number): { starts: number[] };
  };
  const columns = inside._rowsColumns;
  assert.ok(columns > 10, `${columns} columns a row`);
  const word = 'x'.repeat(Math.floor(columns * 0.6));
  const long = Array.from({ length: 10 }, () => word).join(' ');
  const spaced = `a${' '.repeat(300)}b`;
  handle.value = Array.from({ length: 50_000 }, (_, i) =>
    i % 16 >= 12
      ? i % 16 === 14
        ? spaced
        : long
      : i % 4 === 0
        ? `${i} ${PARAGRAPH}`
        : `line ${i}`,
  ).join('\n');
  await act();
  const broken = (): number =>
    [...inside._lineCache.values()].filter((e) => e.wrap).length;
  assert.ok(broken() > 0 && broken() < 40, `${broken()} lines broken to open`);

  assert.ok(handle.scrollToLine(40_000));
  await act();
  assert.strictEqual(handle.firstVisibleLine, 40_000);
  assert.ok(broken() < 80, `${broken()} lines broken after the jump`);

  // The line above it is broken already where a sliver of it, under a
  // pixel, is in view — which is the face's to say — and is broken here
  // where it is not. The two above that nobody has seen: the spaced line,
  // counted more rows than it takes, and ten words, counted fewer.
  inside._wrapOf(39_999);
  const guessedSpaced = inside._rows.rowsOf(39_998);
  const guessedLong = inside._rows.rowsOf(39_997);
  assert.ok(guessedSpaced > 2, `the spaced line counted ${guessedSpaced} rows`);
  assert.ok(guessedLong < 10, `ten words counted ${guessedLong} rows`);
  node.select({ line: 40_000, ch: 0 }, { line: 40_000, ch: 0 });
  const before = node.caretRect().y;
  const { lineHeight } = node.metrics();

  // Up past line 39,999's ten rows, the spaced line's two and onto the last
  // of 39,997's. The spaced line found shorter than it was counted brings
  // the line above it into view as well, and that is broken before the
  // scroll stops too, or the line at the top moves under it.
  const rows = 10 + 2 + 1;
  assert.ok(handle.scrollBy(0, -rows * lineHeight));
  await act();
  assert.strictEqual(inside._wrapOf(39_999).starts.length, 10, 'a word a row');
  assert.strictEqual(
    inside._wrapOf(39_998).starts.length,
    2,
    'the spaces hang',
  );
  assert.strictEqual(inside._wrapOf(39_997).starts.length, 10);
  near(
    node.caretRect().y,
    before + rows * lineHeight,
    'the line at the top moved down as far as the scroll said, and no more',
    1.5,
  );
  assert.strictEqual(handle.firstVisibleLine, 39_997);
  assert.ok(broken() < 80, `${broken()} lines broken`);

  // to the end and back
  node.focus();
  await userEvent.key(XK_END, { modifiers: ['Control'] });
  assert.ok(
    handle.firstVisibleLine > 49_990,
    `${handle.firstVisibleLine} at the end`,
  );
  await userEvent.key(XK_HOME, { modifiers: ['Control'] });
  assert.strictEqual(handle.firstVisibleLine, 0);
  assert.ok(broken() < 160, `${broken()} lines broken in all`);
});

test('lineWrapping: a line in pieces is broken only as far as the view asks', async () => {
  // A minified file's one line, a hundred thousand characters a line: its
  // pieces are laid out as far as anything asks about them, and so are its
  // rows — the rest is counted from its length until the caret goes there.
  const line = 'let alpha = beta(gamma, { delta: 1 }); '.repeat(2000); // 78,000
  await renderX11(
    h(CodeEditor, {
      defaultValue: `${line}\nafter`,
      lineWrapping: true,
      style: { width: 600, height: 200 },
    }),
    { width: 700, height: 300 },
  );
  const node = editorNode();
  const inside = node as unknown as {
    _rowsColumns: number;
    _lineEntry(line: number): {
      layout: unknown;
      wrap: { starts: number[]; done: boolean } | null;
    };
  };
  const layout = inside._lineEntry(0).layout as unknown as Pieces;
  const wrap = inside._lineEntry(0).wrap!;
  assert.ok(
    laidOut(layout) <= 3,
    `${laidOut(layout)} of ${layout.chunks.length} pieces laid out to show the line's start`,
  );
  assert.ok(
    !wrap.done && wrap.starts.length < 40,
    `${wrap.starts.length} rows broken`,
  );
  node.focus();
  await userEvent.key(XK_END, { modifiers: ['Control'] });
  assert.deepStrictEqual(node.selection.head, { line: 1, ch: 5 });
  const done = inside._lineEntry(0).wrap!;
  assert.ok(done.done, 'past it, the line is broken to its end');
  assert.strictEqual(laidOut(layout), layout.chunks.length);
  // its rows are the line: no more than a row's columns each, and the
  // space each ends on
  const rows = done.starts.length;
  const most = Math.floor(inside._rowsColumns) + 1;
  assert.ok(rows >= line.length / most, `${rows} rows of ${most} at most`);
  await userEvent.key(XK_UP);
  assert.strictEqual(node.selection.head.line, 0, 'Up is the line’s last row');
  assert.ok(node.selection.head.ch > line.length - 200);
});

test('lineWrapping turned on and off keeps the line at the top there', async () => {
  const value = Array.from({ length: 100 }, (_, i) => `${i} ${PARAGRAPH}`).join(
    '\n',
  );
  const ref = React.createRef<CodeEditorHandle>();
  const editor = (lineWrapping: boolean) =>
    h(CodeEditor, {
      defaultValue: value,
      lineWrapping,
      ref,
      style: { width: 300, height: 300, ...INSET },
    });
  const { rerender } = await renderX11(editor(false), {
    width: 400,
    height: 400,
  });
  const handle = ref.current!;
  assert.ok(handle.scrollToLine(40));
  assert.ok(handle.scrollBy(60, 0), 'unwrapped, the line scrolls across');
  await rerender(editor(true));
  await act();
  assert.strictEqual(handle.firstVisibleLine, 40, 'wrapped');
  assert.strictEqual(handle.scrollLeft, 0, 'and nothing across');
  await rerender(editor(false));
  await act();
  assert.strictEqual(handle.firstVisibleLine, 40, 'unwrapped again');
});

test('lineTop, lineAt, scrollHeight and viewportHeight speak the pixels scrollTop does, wrapped and not, at 1x and 2x', async () => {
  // What a preview scrolled along with the editor maps through: a line's
  // place in the text, in logical pixels, from the top of its first row.
  // Held to the caret's rect, which is placed by the rows the paint draws,
  // and to `abs` for the viewport — not to another answer of the same
  // arithmetic.
  const value = ['top', PARAGRAPH, 'mid', PARAGRAPH, 'end'].join('\n');
  for (const lineWrapping of [false, true]) {
    for (const options of [{ width: 400, height: 300 }, AT_2X]) {
      const s = options === AT_2X ? 2 : 1;
      const at = `${lineWrapping ? 'wrapped' : 'unwrapped'} at ${s}x`;
      const ref = React.createRef<CodeEditorHandle>();
      await renderX11(
        h(CodeEditor, {
          defaultValue: value,
          lineWrapping,
          rows: 4,
          ref,
          style: { width: 300, ...INSET },
        }),
        options,
      );
      const handle = ref.current!;
      const node = editorNode();
      const drawn = node as unknown as DrawnNode;
      const { lineHeight } = node.metrics();
      assert.strictEqual(
        handle.viewportHeight,
        drawn.abs.height / s - 24,
        `the viewport is the box inside the inset ${at}`,
      );
      // the paragraph's rows, read off the caret; one where lines do not wrap
      const starts = rowStarts(node, 1);
      const rows = starts.length;
      assert.ok(lineWrapping ? rows > 2 : rows === 1, `${rows} rows ${at}`);
      // where the caret's row is down the text: its rect plus the scroll
      const caretY = (line: number, ch: number): number => {
        node.select({ line, ch }, { line, ch });
        return node.caretRect().y + handle.scrollTop - 12;
      };
      for (let line = 0; line < 5; line++) {
        near(handle.lineTop(line), caretY(line, 0), `line ${line} ${at}`, 0.01);
      }
      for (let k = 0; k < rows; k++) {
        near(
          handle.lineTop(1 + k / rows),
          caretY(1, starts[k]),
          `row ${k} of the paragraph ${at}`,
          0.01,
        );
      }
      near(
        handle.lineTop(2) - handle.lineTop(1),
        rows * lineHeight,
        `the paragraph is all its rows ${at}`,
        0.01,
      );
      near(
        handle.scrollHeight,
        (3 + 2 * rows) * lineHeight,
        `the text is every row ${at}`,
        0.01,
      );
      assert.strictEqual(
        handle.lineTop(5),
        handle.scrollHeight,
        `the end ${at}`,
      );
      assert.strictEqual(handle.lineTop(-3), 0, `clamped above ${at}`);
      assert.strictEqual(handle.lineTop(99), handle.scrollHeight);

      // the inverse, fractions and all
      for (const x of [0, 0.5, 1, 1.25, 1 + 2 / rows, 2.5, 3.75, 4.9, 5]) {
        near(
          handle.lineAt(handle.lineTop(x)),
          x,
          `lineAt(lineTop(${x})) ${at}`,
          1e-9,
        );
      }
      assert.strictEqual(handle.lineAt(-5), 0);
      assert.strictEqual(handle.lineAt(1e9), 5);

      // and the scroll in the same pixels: the line at the top, and the end
      handle.scrollBy(0, 1.5 * lineHeight);
      assert.strictEqual(
        Math.floor(handle.lineAt(handle.scrollTop + 0.5 / s)),
        handle.firstVisibleLine,
        `lineAt(scrollTop) is the line at the top ${at}`,
      );
      handle.scrollBy(0, 1e6);
      near(
        handle.scrollTop,
        handle.scrollHeight - handle.viewportHeight,
        `scrolled to the end ${at}`,
        1 / s,
      );
      await cleanup();
    }
  }
});

test("the scroll thumbs are at the padding's edge, the padding between them and the text", async () => {
  // Where CSS puts a scroll bar: between the border and the padding. Drawn
  // at the content box's edge, the thumb had the whole padding on its far
  // side, a padding's width in from the editor's edge, and next to the text.
  const value = Array.from(
    { length: 200 },
    (_, i) => `select ${i} from t; -- ${'x'.repeat(i % 150)}`,
  ).join('\n');
  for (const scale of [1, 2]) {
    const { ctx } = await renderX11(
      h(CodeEditor, {
        defaultValue: value,
        language: sql(),
        style: { flexGrow: 1, padding: 12, backgroundColor: '#ffffff' },
      }),
      { scale, width: 300, height: 300 },
    );
    const node = editorNode();
    const { abs } = node as unknown as DrawnNode;
    const data = await editorPixels(ctx, node);
    // inside the editor's own border, its default frame
    const border = Number(
      (node as unknown as { style: { borderWidth?: number } }).style
        .borderWidth ?? 0,
    );
    const inked = (x: number, y: number) => {
      const i = (y * abs.width + x) * 4;
      return data[i]! < 250 || data[i + 1]! < 250 || data[i + 2]! < 250;
    };
    // the vertical thumb's columns, read across the middle of its track
    const pad = 12 * scale;
    const columns: number[] = [];
    for (let x = abs.width - pad - 2 * scale; x < abs.width - border; x++) {
      let n = 0;
      for (let y = pad; y < pad + 24 * scale; y++) if (inked(x, y)) n++;
      if (n >= 20 * scale) columns.push(x);
    }
    assert.deepEqual(
      columns,
      Array.from(
        { length: 3 * scale },
        (_, i) => abs.width - border - 4 * scale + i,
      ),
      `at ${scale}x the thumb is drawn in the padding, 4px in from its edge`,
    );
    // and the horizontal one in the bottom padding
    const rows: number[] = [];
    for (let y = abs.height - pad - 2 * scale; y < abs.height - border; y++) {
      let n = 0;
      for (let x = pad; x < pad + 24 * scale; x++) if (inked(x, y)) n++;
      if (n >= 20 * scale) rows.push(y);
    }
    assert.deepEqual(
      rows,
      Array.from(
        { length: 3 * scale },
        (_, i) => abs.height - border - 4 * scale + i,
      ),
      `at ${scale}x the horizontal thumb is in the bottom padding`,
    );
    await cleanup();
  }
});
