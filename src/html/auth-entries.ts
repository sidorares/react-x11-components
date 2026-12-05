// What a Basic authentication that got past a 401 left (Fetch 4.5, an
// "authentication entry"): the `Authorization` it sent, by the origin and
// the directory of the URL it was asked for, which a later request under
// that directory sends from the start where it has no credentials of its
// own. User agent wide — a page's XMLHttpRequest and the images its
// document asks for share them — and for the process's life, as a browser
// keeps one for its session; never written anywhere.

declare const URL: new (url: string) => {
  origin: string;
  pathname: string;
  username: string;
  password: string;
  href: string;
};
declare const TextEncoder: new () => { encode(text: string): Uint8Array };
declare const btoa: (data: string) => string;

const AUTH_ENTRIES = new Map<string, string>();

/** The directory an authentication entry is kept under: a URL up to its
 *  last `/`, with no query. */
const authDirectory = (url: string): string => {
  try {
    const parsed = new URL(url);
    return parsed.origin + parsed.pathname.replace(/[^/]*$/, '');
  } catch {
    return '';
  }
};

/** The `Authorization` an authentication entry keeps for where `url` is,
 *  the one of the longest directory that holds it; null where none does. */
export const authEntryFor = (url: string): string | null => {
  const at = authDirectory(url);
  if (!at) return null;
  let found: string | null = null;
  let longest = -1;
  for (const [directory, value] of AUTH_ENTRIES) {
    if (at.startsWith(directory) && directory.length > longest) {
      found = value;
      longest = directory.length;
    }
  }
  return found;
};

/** Keeps `authorization` for where `url` is, which a request got past a 401
 *  with. */
export const keepAuthEntry = (url: string, authorization: string): void => {
  const directory = authDirectory(url);
  if (directory) AUTH_ENTRIES.set(directory, authorization);
};

/** A user name and password as an `Authorization` value (Fetch, "HTTP-
 *  network-or-cache fetch": Basic, the name, `:` and the password, as UTF-8
 *  in base64). */
export const basicAuthorization = (userinfo: {
  username: string;
  password: string;
}): string => {
  const bytes = new TextEncoder().encode(
    `${userinfo.username}:${userinfo.password}`,
  );
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `Basic ${btoa(binary)}`;
};

/** A URL's user name and password, percent-decoded as a browser sends
 *  them, and the URL with neither (Fetch 2.2.5, the use-URL-credentials
 *  flag: no transport takes a URL that has them); null where it has none. */
export const urlCredentials = (
  url: string,
): { url: string; username: string; password: string } | null => {
  let parsed: InstanceType<typeof URL>;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (!parsed.username && !parsed.password) return null;
  const decoded = (text: string) => {
    try {
      return decodeURIComponent(text);
    } catch {
      return text;
    }
  };
  const username = decoded(parsed.username);
  const password = decoded(parsed.password);
  parsed.username = '';
  parsed.password = '';
  return { url: parsed.href, username, password };
};
