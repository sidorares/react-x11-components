/** A site's handler of a scheme, as its page registered it. */
export interface HtmlProtocolHandler {
  /** The scheme, lower case and with no colon: `mailto`, `web+coffee`. */
  scheme: string;
  /** The site's URL for it, with `%s` where the URL handled goes. */
  url: string;
  /** The origin of the page that asked, which `url` is of. */
  origin: string;
}

/**
 * Who a page's `navigator.registerProtocolHandler()` is told to (HTML
 * 8.9.1.3), and who says where a URL of a scheme a site handles goes. Whether
 * a site handles a scheme is the user's to decide, so a host asks them as it
 * is told of a registration, and keeps the answer.
 */
export interface HtmlProtocolHandlers {
  /** A page asks to handle a scheme, under a title of its own, which says
   *  nothing of who it is: `origin` does. */
  register(handler: HtmlProtocolHandler & { title: string }): void;
  /** A page takes its handler back. */
  unregister?(handler: HtmlProtocolHandler): void;
  /** The handler the user chose for a scheme, as its `url`, or null. */
  handler(scheme: string): string | null;
}
