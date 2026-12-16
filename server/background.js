// The launcher and its child run from the installation root. Relative paths keep
// Unix socket names short even when the checkout is deeply nested.
import fs from 'node:fs';
import net from 'node:net';
import { once } from 'node:events';
import { validPort } from './listener.js';

const directory = (id) => `data/cli-${id}`;
function socketPath(id) {
  const dir = directory(id);
  const stat = fs.lstatSync(dir, { throwIfNoEntry: false });
  if (stat && (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o077))) {
    throw new Error(`Expected a private directory at ${dir}`);
  }
  return `${dir}/control.sock`;
}

// Only CLI-launched servers own this socket. Never signal a PID from a file
// or expose shutdown through the dashboard's HTTP API.
export async function requestBackground(id, command) {
  const socket = net.createConnection(socketPath(id));
  socket.setTimeout(5000, () => socket.destroy(new Error('Baton did not respond.')));
  try {
    await once(socket, 'connect');
    socket.write(command === 'stop' ? 'Q' : '?');
    let reply = '';
    for await (const chunk of socket) reply += chunk;
    if (!validPort(reply)) throw new Error('Invalid response from background Baton.');
    return Number(reply);
  } catch (error) {
    if (['ENOENT', 'ECONNREFUSED'].includes(error.code)) return null;
    throw error;
  } finally {
    socket.destroy();
  }
}

export async function enableBackground(id, port, server) {
  fs.mkdirSync(directory(id), { mode: 0o700, recursive: true });
  const file = socketPath(id);
  // A crash can leave a socket behind. Only reclaim an unresponsive socket
  // after winning the HTTP bind, never an arbitrary file or live peer.
  if (fs.lstatSync(file, { throwIfNoEntry: false })?.isSocket() && !(await requestBackground(id, 'status'))) {
    fs.unlinkSync(file);
  }
  const control = net.createServer((socket) => {
    socket.on('error', () => socket.destroy());
    socket.setTimeout(5000, () => socket.destroy());
    socket.once('data', (data) => {
      if (data.toString() === '?') return socket.end(String(port));
      if (data.toString() !== 'Q') return socket.destroy();
      control.close();
      server.close();
      server.closeAllConnections(); // don't wait on dashboard SSE streams
      socket.once('close', () => process.exit(0)); // run the normal exit hooks
      socket.end(String(port));
    });
  });
  control.listen(file);
  await once(control, 'listening');
  process.once('exit', () => control.close());
}
