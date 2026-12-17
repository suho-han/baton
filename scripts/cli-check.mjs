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
  assert(run(['status'], 0, process.env).includes(`http://localhost:${port}`));
} finally {
  foreground.kill();
  await exited;
}
console.log('✓ CLI help, invalid arguments, installation identity and saved port');
