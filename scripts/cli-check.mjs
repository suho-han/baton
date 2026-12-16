// Exercise the installed command from outside the checkout, with a disposable HOME and DB.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { selfIsolate } from './lib-test-home.mjs';

const home = selfIsolate(import.meta.url);
const { listenerConfig } = await import('../server/listener.js');
const baton = path.join(home, 'baton');
fs.symlinkSync(path.resolve('scripts/baton'), baton);
const peer = http.createServer((req, res) => res.end(JSON.stringify({ id: 'another installation' })));
peer.listen(0, '127.0.0.1');
await once(peer, 'listening');
const port = peer.address().port;
const env = { ...process.env, BATON_PORT: String(port) };
function run(args, code = 0, vars = env) {
  const result = spawnSync(baton, args, { cwd: home, env: vars, encoding: 'utf8', timeout: 15000 });
  if (result.error) throw result.error;
  const output = result.stdout + result.stderr;
  assert.equal(result.status, code, output);
  return output;
}
for (const arg of ['help', '-h', '--help']) assert.match(run([arg]), /Usage: baton.*status/s);
assert.match(run(['typo'], 2), /Usage/);
assert.match(run(['status', 'extra'], 2), /Usage/);
assert(!fs.existsSync('data'));

// Keep the event loop free to answer the CLI's probe.
const other = spawn(baton, ['status'], { cwd: home, env });
assert.equal((await once(other, 'exit'))[0], 1);
const collision = spawn(baton, ['start'], { cwd: home, env });
let message = '';
collision.stderr.on('data', (chunk) => { message += chunk; });
assert.equal((await once(collision, 'close'))[0], 1);
assert.match(message, /already used/);
peer.close();
await once(peer, 'close');
assert.match(run(['status'], 1), /not running/);

const foreground = spawn(process.execPath, ['--no-warnings', 'server/index.js'], { env, stdio: 'ignore' });
const exited = once(foreground, 'exit');
try {
  const url = `http://127.0.0.1:${port}/api/instance`;
  for (let i = 0; i < 100; i++) {
    if (await fetch(url).then((r) => r.ok, () => false)) break;
    await sleep(100);
  }
  assert.match(run(['stop'], 1), /outside this CLI/);
  assert(run(['status'], 0, process.env).includes(`http://localhost:${port}`));
} finally {
  foreground.kill();
  await exited;
}

// Stub the browser, but launch a real detached server and check it after the launcher exits.
const opened = path.join(home, 'opened');
for (const name of ['open', 'xdg-open', 'cmd.exe']) {
  fs.writeFileSync(path.join(home, name), '#!/bin/sh\necho "$@" >> "$HOME/opened"\n', { mode: 0o755 });
}
env.PATH = home + path.delimiter + env.PATH;
const base = `http://127.0.0.1:${port}`;
const boot = async () => (await (await fetch(base + '/api/state')).json()).boot;
try {
  assert(run(['start']).includes(`http://localhost:${port}`));
  const first = await boot();
  assert(first);
  assert.match(run(['start']), /is running/);
  assert.match(run(['status'], 0, process.env), /is running/);
  assert(!fs.existsSync(opened));
  run([]);
  for (let i = 0; i < 50 && !fs.existsSync(opened); i++) await sleep(20);
  assert(fs.readFileSync(opened, 'utf8').includes(`http://localhost:${port}`));
  assert.equal(await boot(), first);
  assert.match(run(['stop'], 0, process.env), /stopped/);
  await assert.rejects(fetch(base + '/api/instance'));
  assert.match(run(['status'], 1), /not running/);
  assert.match(run(['stop']), /not running/);
  // Simulate a crash leaving an unbound Unix socket, then use the installer
  // to start again. Dependencies are already present in the disposable copy.
  const dir = `data/cli-${listenerConfig(process.cwd()).id}`;
  const stale = spawnSync(process.execPath, ['-e',
    "require('node:net').createServer().listen(process.argv[1], () => process.exit(0))", `${dir}/control.sock`]);
  assert.equal(stale.status, 0);
  assert(fs.statSync(`${dir}/control.sock`).isSocket());
  fs.writeFileSync(path.join(home, 'npm'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const previous = fs.readFileSync(opened, 'utf8');
  const setup = spawnSync('bash', ['scripts/setup.sh', '--no-open'], { env, encoding: 'utf8', timeout: 15000 });
  assert.equal(setup.status, 0, setup.stdout + setup.stderr);
  assert.equal(fs.readFileSync(opened, 'utf8'), previous);
  assert.notEqual(await boot(), first);
  assert(fs.lstatSync(path.join(home, '.local/bin/baton')).isSymbolicLink());
} finally {
  run(['stop']);
}
console.log('✓ CLI help, port collision, foreground protection, background start/reopen/stop, stale socket and setup --no-open');
