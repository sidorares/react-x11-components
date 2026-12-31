// Starts an installed `bradawl` and has it load a page served from here, to
// see that what was published runs: the launcher's flags, a tab's process,
// its scripts and a Worker's thread.
//
//   node scripts/browser-package-smoke.mjs <path to the bradawl command>
//
// Needs a display, as the browser does: `xvfb-run` in CI.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';

const command = process.argv[2];
if (!command) throw new Error('name the bradawl command to run');

const WANTED = 'bradawl: worker';
const routes = {
  '/': [
    'text/html',
    `<!doctype html><title>loaded, no script ran</title><script>
new Worker('/worker.js').onmessage = (event) => {
  document.title = 'bradawl: ' + event.data;
};
</script>`,
  ],
  '/worker.js': ['text/javascript', "postMessage('worker');"],
};
const server = createServer((request, response) => {
  const route = routes[request.url];
  response.writeHead(route ? 200 : 404, { 'content-type': route?.[0] ?? '' });
  response.end(route?.[1]);
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const url = `http://127.0.0.1:${server.address().port}/`;

// a group of its own, so that ending it ends the tabs' processes too
const child = spawn(command, ['--remote-debugging-port=0', url], {
  detached: true,
  stdio: ['ignore', 'inherit', 'pipe'],
  env: {
    ...process.env,
    BROWSER_PROFILE: 'temp',
    BROWSER_RESTORE: '0',
    BROWSER_SCRIPTS: '1',
    BROWSER_DEBUG: '1',
  },
});
let log = '';
let debuggingPort;
let exited;
child.stderr.on('data', (chunk) => {
  log += chunk;
  debuggingPort ??= /DevTools listening on ws:\/\/[^:]+:(\d+)/.exec(log)?.[1];
});
child.on('exit', (code, signal) => (exited = code ?? signal));

const deadline = Date.now() + 90_000;
let titles = [];
while (Date.now() < deadline && exited === undefined) {
  if (debuggingPort) {
    const list = `http://127.0.0.1:${debuggingPort}/json/list`;
    const tabs = await fetch(list).then((r) => r.json());
    titles = tabs.map((tab) => tab.title);
    if (titles.includes(WANTED)) break;
  }
  await new Promise((ok) => setTimeout(ok, 250));
}

if (exited === undefined) process.kill(-child.pid, 'SIGTERM');
server.close();
if (titles.includes(WANTED)) {
  console.log(`bradawl ran the page: "${WANTED}"`);
  process.exit(0);
}
console.error(log.slice(-4000));
console.error(
  exited === undefined
    ? `no tab came to "${WANTED}"; titles: ${JSON.stringify(titles)}`
    : `bradawl ended early: ${exited}`,
);
process.exit(1);
