commit d54f04cfed088ba984f4ddbc9aa3534d7bca76cf
Author: Andrey Sidorov <andrey.sidorov@gmail.com>
Date:   Tue Dec 22 13:52:28 2026 +1100

    fix(html): a selection reads as the text it draws, white space as drawn and nothing inert or unselectable, where it was its range's text

diff --git a/AGENTS.md b/AGENTS.md
index 9a2154e50..97273d9c5 100644
--- a/AGENTS.md
+++ b/AGENTS.md
@@ -5654,6 +5654,18 @@ on its other side.
 which side it rebalances**, or a half starts or ends in a space that
 collapses.
 
+**A selection reads as the text it draws, not as its range's text**
+(`Selection.toString()` through the `selectionText` op and
+`HtmlViewNode.selectionText`): `innerText`'s steps (`renderedText`) over
+what the range holds, a text node at either end sliced to its part, with
+white space as drawn, line breaks between blocks, and nothing inert or
+that `user-select: none` keeps out, as all three engines serialize it. The
+user's own selection and its copy are core's, and keep inert text in them
+(WPT's inert-node-is-not-highlighted holds that). **Anything new that
+serializes part of the document for a page bounds `renderedText` with its
+`part` and `skip` seams**, and a range's own `toString()` stays its raw
+text, as the DOM has it.
+
 **A selection is its document's, and a range in a shadow tree of that
 document is one of its ranges** (`Selection._doc`, `_holds`, `selectionOf`,
 `rangeHere`). The engines add a range an editing host in a shadow root is
diff --git a/src/html/index.ts b/src/html/index.ts
index 4440577df..96dcd6a2c 100644
--- a/src/html/index.ts
+++ b/src/html/index.ts
@@ -2261,6 +2261,8 @@ export function makeHtmlHandle(
     importedCss: (href) => nodeRef.current?.importedCss(href) ?? null,
     selectionPoints: () => nodeRef.current?.selectionPoints() ?? null,
     selectedText: () => nodeRef.current?.parent?.selectedText?.() ?? '',
+    selectionText: (sc, so, ec, eo) =>
+      nodeRef.current?.selectionText(sc, so, ec, eo) ?? null,
     selectPoints: (points) => nodeRef.current?.selectPoints(points),
     setCaret: (point) => nodeRef.current?.setCaret(point),
     movedPoint: (node, offset, granularity, back, within) =>
diff --git a/src/html/inner-text.ts b/src/html/inner-text.ts
index 8d981df9f..cf3dba600 100644
--- a/src/html/inner-text.ts
+++ b/src/html/inner-text.ts
@@ -22,6 +22,11 @@ export interface RenderedTextSeams {
   tree: BoxTree;
   /** The style the build gave an element, or null where it gave none. */
   styleOf(element: Element): ComputedStyle | null;
+  /** For a range's text (`Selection.toString()`): the part of a text node
+   *  the range holds, as DOM offsets — `true` for all of it, null for none
+   *  — and whether a text node is no part of what a selection takes. */
+  part?(node: Text): [number, number] | true | null;
+  skip?(node: Text): boolean;
 }
 
 /** An item of the list the steps make: a string, a required line break
@@ -280,6 +285,13 @@ export function renderedText(
       if (style && TABLE_PARTS.has(style.display) && !node.data.trim()) {
         return;
       }
+      let slice: [number, number] | null = null;
+      if (seams.part) {
+        if (seams.skip?.(node)) return;
+        const part = seams.part(node);
+        if (part === null) return;
+        if (part !== true) slice = part;
+      }
       const list = sources.get(node);
       if (list && !replacedAround(node)) {
         const collapses =
@@ -291,6 +303,12 @@ export function renderedText(
         for (const s of list) {
           text += tree.text.slice(s.start, Math.min(s.end, tree.text.length));
         }
+        // part of the node, as it is written, its white space collapsed
+        // where the drawn text's is
+        if (slice) {
+          text = node.data.slice(slice[0], slice[1]);
+          if (collapses) text = text.replace(/[ \t\n\r\f]+/g, ' ');
+        }
         // a space the line took back at its end leaves the node's range a
         // unit into what follows it (`TextSource`)
         if (
diff --git a/src/html/node.ts b/src/html/node.ts
index 6235c9705..a804b6d01 100644
--- a/src/html/node.ts
+++ b/src/html/node.ts
@@ -12661,6 +12661,56 @@ export class HtmlViewNode extends Node {
     });
   }
 
+  /** The text a range of the document holds as a selection serializes it
+   *  (`Selection.toString()`): `innerText`'s steps over what the range
+   *  holds, white space as drawn, and nothing inert or that `user-select:
+   *  none` keeps out, as all three engines read it. Null where the
+   *  document has no tree. */
+  selectionText(
+    sc: AnyNode,
+    so: number,
+    ec: AnyNode,
+    eo: number,
+  ): string | null {
+    this._settle();
+    const tree = this._tree;
+    const root = this._source.document;
+    const top = root.children.find(isElement) as Element | undefined;
+    if (!tree || !top) return null;
+    const inert = inertTest();
+    const styleOf = (el: Element) => tree.styles.get(el)?.style ?? null;
+    return renderedText(top, {
+      tree,
+      styleOf,
+      part: (node) => {
+        const len = node.data.length;
+        // ends before the node starts, or starts after it ends
+        if (comparePoints(ec, eo, node, 0) <= 0) return null;
+        if (comparePoints(sc, so, node, len) >= 0) return null;
+        const start = sc === node ? so : 0;
+        const end = ec === node ? eo : len;
+        return start === 0 && end === len ? true : [start, end];
+      },
+      skip: (node) => {
+        const parent = node.parent;
+        if (!parent || !isElement(parent)) return false;
+        if (inert(parent)) return true;
+        // `user-select: none` keeps out what is in it, up to an element
+        // that says otherwise (CSS UI 4, 6.1: `auto` is its parent's)
+        for (
+          let at: AnyNode | null = parent;
+          at && isElement(at);
+          at = at.parent
+        ) {
+          const select = styleOf(at)?.userSelect;
+          if (select === 'none') return true;
+          if (select && select !== 'auto') return false;
+        }
+        return false;
+      },
+    });
+  }
+
   /** What an assistive technology is told of an element — its computed
    *  role and its accessible name (`accessibility.ts`) — of the document
    *  as it is now, laid out first; null with no document. */
@@ -34748,3 +34798,21 @@ function originOfUrl(url: string | null): string {
     return 'null';
   }
 }
+
+/** DOM 5.2's position of one boundary point relative to another: -1
+ *  before, 0 equal, 1 after. domutils' bits say where the first node is
+ *  relative to the second: following it, or holding it. */
+function comparePoints(a: AnyNode, ao: number, b: AnyNode, bo: number): number {
+  if (a === b) return Math.sign(ao - bo);
+  const pos = compareDocumentPosition(a, b);
+  // a after b in tree order, inside it among them: the other way round
+  if (pos & 4) return -comparePoints(b, bo, a, ao);
+  // a holds b: where b's ancestor that is a's child stands
+  if (pos & 8) {
+    let child: AnyNode = b;
+    while (child.parent && child.parent !== a) child = child.parent;
+    const index = (a as Element).children.indexOf(child as never);
+    return index < ao ? 1 : -1;
+  }
+  return -1;
+}
diff --git a/src/html/scripts/dom.ts b/src/html/scripts/dom.ts
index bb6127006..747bafb9a 100644
--- a/src/html/scripts/dom.ts
+++ b/src/html/scripts/dom.ts
@@ -62215,6 +62215,20 @@ export function installDom(
           const { start, end } = fieldSelectionOf(field);
           return text.slice(start, end);
         }
+        // the document's own: what the range holds as the engines serialize
+        // a selection (innerText's steps over it, white space as drawn, and
+        // nothing inert or unselectable), which the view works out
+        const r = this._range;
+        if (r) {
+          const drawn = call(
+            'selectionText',
+            r.startContainer._id,
+            r.startOffset,
+            r.endContainer._id,
+            r.endOffset,
+          );
+          if (typeof drawn === 'string') return drawn;
+        }
       }
       return this._range ? this._range.toString() : '';
     }
diff --git a/src/html/scripts/host.ts b/src/html/scripts/host.ts
index 4bb84ef0c..208e64ee6 100644
--- a/src/html/scripts/host.ts
+++ b/src/html/scripts/host.ts
@@ -1454,6 +1454,14 @@ export interface HandleInternals {
   /** The element the first text directive of the document's URL matched
    *  in (`HtmlViewNode.textFragmentElement`). */
   textFragmentElement?(): Element | null;
+  /** The text a range of the document holds as a selection serializes it
+   *  (`HtmlViewNode.selectionText`). */
+  selectionText?(
+    sc: AnyNode,
+    so: number,
+    ec: AnyNode,
+    eo: number,
+  ): string | null;
   /** What `:target` is where the URL's fragment names no element and a text
    *  directive matched (`HtmlViewNode.textTarget`). */
   textTarget?(): Element | null;
@@ -11937,6 +11945,24 @@ export class DomHost {
         return this._handle.selectedText?.() ?? null;
       },
     ],
+    // the text a range of this document holds as a selection serializes it
+    // (`Selection.toString()`): null where the view cannot say
+    [
+      'selectionText',
+      function (op, a, b, c, d) {
+        const sc = this._node(a);
+        const ec = this._node(c);
+        if (!sc || !ec || this._ownerOf(sc) !== this.document) return null;
+        return (
+          this._handle.selectionText?.(
+            sc,
+            Number(b) || 0,
+            ec,
+            Number(d) || 0,
+          ) ?? null
+        );
+      },
+    ],
     // the page's selection, drawn as the reader's is
     [
       'setDocumentSelection',
diff --git a/test/html/scripts.test.ts b/test/html/scripts.test.ts
index 9f077e97a..d5f9e61d2 100644
--- a/test/html/scripts.test.ts
+++ b/test/html/scripts.test.ts
@@ -17847,6 +17847,30 @@ test('text the user selects in a field is the page’s select event', async (t)
   );
 });
 
+test("the document's selection reads as the text it draws selected, with white space as drawn and nothing inert or unselectable", async () => {
+  // what all three engines serialize a selection as: WPT's inert/inert-
+  // with-modal-dialog-*, inert-node-is-unselectable and selection/toString-
+  // user-select-none read it, where it was the range's text, white space,
+  // inert text and all
+  const doc = await hosted(
+    '<p id="out"></p><div id="a">one\n   <span inert>two</span>\n   three</div>' +
+      '<div style="user-select: none">four</div><div>five</div>' +
+      '<script>' +
+      'var s = getSelection();' +
+      's.selectAllChildren(document.getElementById("a"));' +
+      'var r = [JSON.stringify(s.toString().trim())];' +
+      's.setBaseAndExtent(document.getElementById("a"), 0, document.body, document.body.childNodes.length);' +
+      'r.push(JSON.stringify(s.toString()));' +
+      'document.getElementById("out").textContent = r.join("|");' +
+      '</script>',
+  );
+  assert.strictEqual(
+    await settled(doc, 'out', (t) => t !== ''),
+    '"one three"|"one three\\nfive"',
+    doc.logs.join('\n'),
+  );
+});
+
 test('a focused field’s selected text is the document’s selection’s text, what its widget shows of an email typed with white space and all', async (t) => {
   // HTML 4.10.5.1.5 takes an email's white space off its ends in `value`,
   // and leaves what the user typed on screen, which `select()` selects all
