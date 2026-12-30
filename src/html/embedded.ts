// What a host mounts over an embedded element (`renderEmbedded`): an
// `<iframe>`'s document, a `<canvas>`'s drawing, what an `<embed>` or an
// `<object>` holds that is no image. The document lays each out as a box of
// its size and draws nothing in it
// (`ReplacedKind` 'frame'); what shows there is the host's, mounted beside
// the document at the box's content rectangle as a video's player is
// (`videos.ts`), and held to the same rules (`media.ts`, `placementOf`).
//
// Two boxes a mount: the **port**, what it shows through — its rectangle,
// or what the boxes that clip it and the boxes fixed over it leave of it,
// faded as the document fades it — and the **frame**, the content box, its
// corners rounded where the document rounds them, which what the host
// returned fills. Where the element is drawn through a scale
// (`EmbeddedRect.zoom`), a third box inside the frame carries core's `scale`
// prop and is the element's size before it: what the host returned is laid
// out at that size and drawn at the scale, as a browser draws an
// `<iframe>`'s document inside a scaled slide, its text shaped at the size
// it is drawn at rather than stretched. All of it is in a box core keeps
// with what the element is drawn in, at the viewport for a box fixed there
// (`EmbeddedRect.atViewport`) and with a sticky box the viewport keeps
// (`EmbeddedRect.held`), as a widget is (`keptMount` in `widgets.ts`). The
// host's node is keyed by its element, so a mount that moves, is cut or
// fades is the same node in the same place in the tree: a new one would be
// a new document in an `<iframe>`, its scripts started again.
//
// What the document paints over the element goes on a `<canvas>` after the
// mount, as what it paints over a player does (`renderCovers`), and that
// canvas takes the press: it is the document's, and goes to whatever is there.
import React from 'react';
import type { ReactNode } from 'react';
import type { DrawnNode } from 'react-x11';
import type { Node } from 'react-x11/node';

import { markFrameViewport } from './frame-viewport.js';
import { hx } from './hx.js';
import { renderCovers } from './videos.js';
import { cutWindows, keptMount } from './widgets.js';
import type { Element } from './dom.js';
import type { EmbeddedRect } from './media.js';
import type { HtmlViewNode } from './node.js';

export interface Embedded {
  /** What the element reports to. */
  onEmbedded: (rects: EmbeddedRect[]) => void;
  /** The mounts, in the order the document has the elements. */
  render(): ReactNode[];
  /** Whether a node is in what the host mounted: a key typed in an
   *  `<iframe>`'s document is that document's, as a browser's is, and the
   *  embedding document hears nothing of it. */
  contains(node: DrawnNode | null): boolean;
  /** The element whose mount a node is in, or null. */
  elementOf(node: DrawnNode | null): Element | null;
  /** The document's view the host mounted over an element, where what it
   *  mounted is one: what a view transition that captures the element
   *  draws the frame's document from (`HtmlViewNode.paintPicture`). */
  viewOf(element: Element): HtmlViewNode | null;
}

/** What a host gives for an embedded element: the node to mount over it,
 *  or null to leave its box as the document draws it, empty. */
export type RenderEmbedded = (embedded: EmbeddedRect) => ReactNode | null;

/** The mounts over a document's embedded elements, kept as the rects the
 *  element reported. */
export function useEmbedded(
  renderEmbedded: RenderEmbedded | undefined,
  view: { readonly current: HtmlViewNode | null },
): Embedded {
  const [rects, setRects] = React.useState<EmbeddedRect[]>([]);
  const ids = React.useRef(new WeakMap<Element, number>()).current;
  const next = React.useRef(0);
  const idOf = (el: Element): number => {
    let id = ids.get(el);
    if (id === undefined) ids.set(el, (id = ++next.current));
    return id;
  };
  const onEmbedded = React.useCallback((reported: EmbeddedRect[]) => {
    setRects(reported);
  }, []);
  const ports = React.useRef(new Map<DrawnNode, string>()).current;
  const refs = React.useRef(
    new Map<string, (node: DrawnNode | null) => void>(),
  ).current;
  /** A port's ref, the same function for the same mount, so core is not
   *  told it went and came back at every render. */
  const refOf = (id: string) => {
    let ref = refs.get(id);
    if (!ref) {
      let held: DrawnNode | null = null;
      ref = (node: DrawnNode | null) => {
        if (held) ports.delete(held);
        held = node;
        if (node) ports.set(node, id);
      };
      refs.set(id, ref);
    }
    return ref;
  };
  /** One function for the life of the component: it is a prop of the
   *  element, which a new one would repaint whole at every render. */
  const viewOf = React.useCallback((element: Element): HtmlViewNode | null => {
    const id = ids.get(element);
    if (id === undefined) return null;
    for (const [port, of] of ports) {
      if (of !== `${id}`) continue;
      // the first document's view in what the host mounted, depth first
      const stack: Node[] = [port as unknown as Node];
      while (stack.length) {
        const at = stack.pop()!;
        if (isView(at)) return at;
        for (let i = at.children.length - 1; i >= 0; i--) {
          stack.push(at.children[i]!);
        }
      }
    }
    return null;
  }, []);
  return {
    onEmbedded,
    contains: (node) => {
      for (let at = node; at; at = at.parent as DrawnNode | null) {
        if (ports.has(at)) return true;
      }
      return false;
    },
    elementOf: (node) => {
      if (!ports.size) return null;
      for (let at = node; at; at = at.parent as DrawnNode | null) {
        const id = ports.get(at);
        if (id !== undefined) {
          return (
            rects.find((r) => `${idOf(r.element)}` === id)?.element ?? null
          );
        }
      }
      return null;
    },
    viewOf,
    render: () => {
      if (!renderEmbedded) return [];
      const out: ReactNode[] = [];
      for (const rect of rects) {
        const content = renderEmbedded(rect);
        if (content === null || content === undefined) continue;
        const id = `${idOf(rect.element)}`;
        const over = renderCovers(rect, id, view, true);
        out.push(mount(rect, id, content, refOf(id), over));
      }
      return out;
    },
  };
}

/** Whether a node is a document's view: told by what only one has, since
 *  this module imports the view's type alone. */
function isView(node: Node): node is HtmlViewNode {
  return typeof (node as Partial<HtmlViewNode>).paintPicture === 'function';
}

function mount(
  rect: EmbeddedRect,
  id: string,
  content: ReactNode,
  ref: (node: DrawnNode | null) => void,
  /** What the document paints over it again (`renderCovers`). */
  over: ReactNode,
): ReactNode {
  const { x: left, y: top, width, height } = rect;
  // where boxes fixed or held can cut it, the mount cuts itself
  // (`cutWindows`), and goes where the document laid it out
  const cuts = rect.cuts;
  const port = cuts?.port ?? rect.clip ?? { x: left, y: top, width, height };
  const hidden = cuts ? cuts.hidden : rect.hidden;
  // a frame a view transition holds shows nothing, and is still pressed
  const opacity = hidden || rect.veiled ? 0 : rect.opacity;
  const zoom = rect.zoom ?? 1;
  const node = hx(
    'box',
    {
      key: `embedded:${id}`,
      ref,
      selectable: false,
      style: {
        position: 'absolute',
        left: port.x,
        top: port.y,
        width: port.width,
        height: port.height,
        ...((rect.clip || cuts) && { overflow: 'hidden' }),
        ...(rect.clipRadius && { borderRadius: rect.clipRadius }),
        ...(opacity !== undefined && { opacity }),
        // a mount nothing of shows takes no input either
        pointerEvents: hidden || rect.passedOver ? 'none' : 'box-none',
      },
    },
    cutWindows(
      rect.element,
      !!cuts,
      0,
      { width: port.width, height: port.height },
      hx(
        'box',
        {
          selectable: false,
          style: {
            position: 'absolute',
            left: left - port.x,
            top: top - port.y,
            width,
            height,
            // a frame's document is cut to the frame, its viewport, whatever
            // it draws past it (CSS 2.1, 11.1.1): a box a frame's page
            // translates out of it was drawn over the page around it
            overflow: 'hidden',
            ...(rect.radius && { borderRadius: rect.radius }),
            // what takes the pointer is what the host mounted: a canvas's
            // picture lets it through to the element in the document, which
            // the page hears of
            pointerEvents: 'box-none',
          },
        },
        // always there, so a mount whose scale comes or goes is the same
        // node, and an `<iframe>`'s document is not started again
        hx(
          'box',
          {
            selectable: false,
            scale: zoom,
            // the frame's viewport, which a `vh` in its document is of
            ref: markFrameViewport,
            // sized in the unit it establishes, so it fills the frame
            style: {
              width: width / zoom,
              height: height / zoom,
              pointerEvents: 'box-none',
            },
          },
          content,
        ),
      ),
    ),
  );
  return keptMount(rect, `embedded-kept:${id}`, node, over);
}
