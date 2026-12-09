# Node wrappers that cost what they are

`<Html scripts>` keeps every DOM node twice: the tree's node on the host and
a wrapper in the page's realm, linked by a number (`wrap` in
`src/html/scripts/dom.ts`, `idOf` in `src/html/scripts/host.ts`). A page that
walks nodes it has not touched makes a wrapper for each, and that was some
2.2 µs a node: jQuery's `cleanData`, walking the last render's elements with
`getElementsByTagName('*')`, was 39% of what Speedometer's TodoMVC-jQuery
spends in its steps. This is where the time went and what changes.

## Where it went

Measured with `node --cpu-prof` over a page that sets
`'<li><i></i><b></b><u></u></li>'.repeat(25000)` and then reads every
element of `getElementsByTagName('*')`, 100,000 new wrappers a round:

| part of making a wrapper                                           | µs a node |
| ------------------------------------------------------------------ | --------: |
| hiding its own fields: `Reflect.defineProperty` for each, 5 a node |      0.91 |
| asking the host what the node is (`info`, a bridge op)             |      0.50 |
| the rest of `wrap`: `Object.create`, `new EventTarget()`, the kind |      0.30 |
| the list itself: the host's walk, `idOf`, the string, `idList`     |     ~0.45 |

The first line is not the realm's. Plain Node, outside any `vm` context, does
the same at the same cost: 0.82 µs to give a fresh object five
non-enumerable properties with `defineProperty`, 0.99 µs to add them and
then hide them, 0.09 µs to add them plainly. `defineProperty` goes to V8's
runtime for each call and leaves the object in a slow shape. The realm, the
`lockStacks` wrapper around `Reflect.defineProperty`, `NativeMap` and the
host's id maps are each a few percent at most.

The second line is half the crossing (a bridge op round trip is some
0.18 µs, much of it the page-time accounting around each op) and half the
host's answer (its op dispatch, `_node`, the walk up for a namespace).

## What changes

**A wrapper's state is one record behind a private field.** `NodeSlot`
stamps `#state` onto the object `wrap` made, through a constructor that
returns what it is given, so no constructor of the node's class runs and no
property is defined: 0.03 µs, where the five hidden fields were 0.9. A
private field is no own key of any kind, so `Object.keys`, `Reflect.ownKeys`,
a spread and a proxy's traps see nothing, which is the invariant the hiding
loop kept (video.js's `Object.keys(el)`). `_id`, `_name`, `_ns`,
`_listeners` and `_handlers` are accessors on `Node.prototype` and
`Element.prototype` that read the record, so the facade's thousands of
`node._id` reads are unchanged. A document's and a form's or a select's
proxy is stamped too, since a private field does not reach through a proxy.
`_listeners` and `_handlers` are made the first time something asks, so a
node no listener touches has neither dictionary.

**A list answer says what each node it numbers for the first time is.**
The host's `_handOut` writes the ids as before and, after a `;`, the `info`
of each node `idOf` numbered in that answer (`id:length:info`); `idList`
makes their wrappers from it. A node numbered before (an event's target, a
mutation record's) is asked about as it always was. The lists a page walks
in bulk go through it: `childNodes`, `children`, `getElementsByTagName`,
`getElementsByTagNameNS`, `getElementsByClassName`, `querySelectorAll`.

Together: 2.2 µs a new wrapper to some 0.65, with a re-walk of wrappers that
exist unchanged at 0.2. Nothing crosses that did not before (strings of
numbers and names), and nothing of the host's is reachable from the record.
Speedometer 3.1's TodoMVC-jQuery, headless, ten iterations, interleaved ten
times on top of #3214 (which takes its per-click forced layout away): a
median score of 1.30 (1.24–1.37) before and 1.615 (1.53–1.77) after.

## Not done, and why

- **A worker thread, a binary or wasm encoding.** The bridge is a
  synchronous call into the same isolate; what costs is V8's slow path for
  `defineProperty` and a round trip a node, not the encoding. A second thread
  would add a copy and a wait to every op.
- **Fewer ids on the host.** `idOf` is a `WeakMap` and a `Map` entry,
  0.17 µs; a symbol-keyed property on domhandler's node would halve it, and is
  the next step if the list's own cost matters.
- **The per-op page-time accounting** (`ScriptEngine._bridge`'s clock reads)
  is a fifth of every op's crossing, wrapping or not; worth its own change.
- Under `tsx`, every closure the facade makes at run time goes through the
  `__name` helper, a `defineProperty`; a build with `tsc` has none, so
  profiles taken through `tsx` overstate closure-heavy paths.
