// scripts/baton changes to the installation root before invoking this file.
import { identify, listenerConfig } from '../server/listener.js';

const usage = `Usage: baton [command]

  baton            Start in this terminal and open the dashboard
  status           Show the dashboard URL (exit 1 if not running)
  help, -h, --help Show this help`;

async function main(args) {
  const [command] = args;
  if (args.length === 1 && ['help', '-h', '--help'].includes(command)) {
    console.log(usage);
    return;
  }
  if (args.length !== 1 || command !== 'status') {
    console.error(usage);
    process.exitCode = 2;
    return;
  }
  const { port, id } = listenerConfig(process.cwd());
  if (await identify(process.env.BATON_HOST || '127.0.0.1', port, id) === 'same') {
    console.log(`Baton is running at http://localhost:${port}`);
  } else {
    console.log('Baton is not running.');
    process.exitCode = 1;
  }
}

main(process.argv.slice(2)).catch((error) => {
  console.error(`baton: ${error.message}`);
  process.exitCode = 1;
});
