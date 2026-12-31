#!/usr/bin/env -S node --experimental-vm-modules --disable-warning=ExperimentalWarning
// The flags above are what a page's scripts need: without
// `--experimental-vm-modules` Node runs none of them.
import { readFileSync } from 'node:fs';
import { enableCompileCache } from 'node:module';

const HELP = `bradawl [options] [address or search]

  --temp-profile               a fresh profile, deleted on exit
  --disable-popup-blocking     let pages open windows unprompted
  --remote-debugging-port=<n>  Chrome DevTools Protocol on 127.0.0.1
  -h, --help
  -v, --version

Page scripts are off until you turn them on, in the Develop menu or with
BROWSER_SCRIPTS=1. See the README for other settings and optional features.`;

const args = process.argv.slice(2);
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
  await import('./lib/examples/browser/browser.js');
}
