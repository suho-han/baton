// scripts/baton changes to the installation root before invoking this file.
import { fork } from 'node:child_process';
import { requestBackground } from '../server/background.js';
import { identify, listenerConfig } from '../server/listener.js';
import { openBrowser } from '../server/platform.js';

const usage = `Usage: baton [command]

  baton            Start in the background and open the dashboard
  start            Start in the background without opening a browser
  stop             Stop the background server started by this CLI
  status           Show the dashboard URL (exit 1 if not running)
  help, -h, --help Show this help`;

async function start() {
  const child = fork('server/index.js', ['--background'], { detached: true, stdio: 'ignore' });
  let timer;
  try {
    // Wait for both the dashboard and its control socket, not just a successful spawn.
    return await new Promise((resolve, reject) => {
      timer = setTimeout(() => {
        child.kill();
        reject(new Error('Timed out starting Baton.'));
      }, 30000);
      child.once('error', reject);
      child.once('exit', () => reject(new Error('Baton failed to start. Run npm start for details.')));
      child.once('message', ({ port, error }) => {
        if (error) reject(new Error(error));
        else resolve(port);
      });
    });
  } finally {
    clearTimeout(timer);
    if (child.connected) child.disconnect();
    child.unref();
  }
}

async function main(args) {
  const [command = 'start'] = args;
  if (args.length === 1 && ['help', '-h', '--help'].includes(command)) {
    console.log(usage);
    return;
  }
  if (args.length > 1 || !['start', 'stop', 'status'].includes(command)) {
    console.error(usage);
    process.exitCode = 2;
    return;
  }
  const config = listenerConfig(process.cwd());
  let port = await requestBackground(config.id, command);
  if (command === 'stop' && port) {
    console.log('Baton stopped.');
    return;
  }
  if (!port && await identify(process.env.BATON_HOST || '127.0.0.1', config.port, config.id) === 'same') {
    if (command === 'stop') throw new Error('Baton is running outside this CLI. Stop it in its terminal or service manager.');
    port = config.port;
  }
  if (!port && command === 'start') port = await start();
  if (!port) {
    console.log('Baton is not running.');
    if (command === 'status') process.exitCode = 1;
    return;
  }
  const url = `http://localhost:${port}`;
  console.log(`Baton is running at ${url}`);
  if (!args.length) openBrowser(url);
}

main(process.argv.slice(2)).catch((error) => {
  console.error(`baton: ${error.message}`);
  process.exitCode = 1;
});
