#!/usr/bin/env -S node --experimental-vm-modules --disable-warning=ExperimentalWarning
// The flags above are what a page's scripts need: without
// `--experimental-vm-modules` Node runs none of them.
import { existsSync, readFileSync } from 'node:fs';
import { enableCompileCache } from 'node:module';
import { fileURLToPath } from 'node:url';

const HELP = `bradawl [options] [address or search]

  --temp-profile               a fresh profile, deleted on exit
  --disable-popup-blocking     let pages open windows unprompted
  --remote-debugging-port=<n>  Chrome DevTools Protocol on 127.0.0.1
  -h, --help
  -v, --version

Page scripts are off until you turn them on, in the Develop menu or with
BROWSER_SCRIPTS=1. See the README for other settings and optional features.`;

const args = process.argv.slice(2);
// `bunx` runs what the first line names, which is Node, and a page's scripts
// run faster on Bun. So where Bun started this, Bun takes the process over,
// and every tab's is Bun's too. An older Bun is left alone: 1.4 is the first
// the browser is run on. Windows has no `execve`, and stays on Node.
const { npm_config_user_agent: agent = '', npm_execpath: bun } = process.env;
const [, major, minor] = /^bun\/(\d+)\.(\d+)/.exec(agent) ?? [];
if (
  !process.versions.bun &&
  process.env.BRADAWL_RUNTIME !== 'node' &&
  (major > 1 || (major === '1' && minor >= 4)) &&
  process.execve &&
  bun &&
  existsSync(bun)
) {
  process.execve(bun, [bun, fileURLToPath(import.meta.url), ...args]);
}
if (Number(process.versions.node.split('.')[0]) < 24) {
  console.error(
    `bradawl needs Node 24 or later, and this is ${process.version}.`,
  );
  process.exit(1);
}
if (args.includes('-h') || args.includes('--help')) {
  console.log(HELP);
} else if (args.includes('-v') || args.includes('--version')) {
  const manifest = new URL('./package.json', import.meta.url);
  console.log(JSON.parse(readFileSync(manifest, 'utf8')).version);
} else {
  // Compiled code is kept between runs, by this process and, through the
  // environment, by each tab's.
  const { directory } = enableCompileCache();
  if (directory) process.env.NODE_COMPILE_CACHE ??= directory;
  // On macOS AppKit holds the main thread while a window is resized and a menu
  // is open, so react-x11 moves an app onto a worker. It does so by itself
  // only for an entry that imports it statically, which this one, reading its
  // options first, does not: asked for by name here, or the page is stretched
  // until the mouse is let go.
  const { REACT_X11_BACKEND: backend, REACT_X11_THREADED: threaded } =
    process.env;
  if (
    process.platform === 'darwin' &&
    threaded !== '0' &&
    (!backend || backend === 'cocoa')
  ) {
    // It throws only where there is no AppKit bridge to move the app with
    await import('react-x11/cocoa-main').catch(() => {});
  }
  await import('./lib/examples/browser/browser.js');
}
