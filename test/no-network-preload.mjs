// Loaded with `node --import` before the CLI. Makes every way of reaching the network
// throw, and records any attempt, so the process exits with code 99 even if the code
// under test catches and hides the error.
import { register } from 'node:module';
import net from 'node:net';
import tls from 'node:tls';
import dns from 'node:dns';
import dgram from 'node:dgram';

const attempts = [];
function blocked(what) {
  attempts.push(what);
  process.stderr.write(`NETWORK BLOCKED: ${what}\n`);
  throw new Error(`NETWORK BLOCKED: ${what}`);
}

// 1. Module level: importing any networking module fails.
register(`data:text/javascript,${encodeURIComponent(`
const BLOCKED = new Set(['http','https','http2','net','tls','dns','dns/promises','dgram','undici','node:http','node:https','node:http2','node:net','node:tls','node:dns','node:dns/promises','node:dgram']);
export async function resolve(specifier, context, next) {
  if (BLOCKED.has(specifier)) {
    process.stderr.write('NETWORK BLOCKED: import ' + specifier + '\\n');
    process.exitCode = 99;
    throw new Error('NETWORK BLOCKED: import ' + specifier);
  }
  return next(specifier, context);
}`)}`);

// 2. Global fetch and friends.
for (const name of ['fetch', 'WebSocket', 'EventSource']) {
  globalThis[name] = function () { return blocked(name); };
}

// 3. Socket level, in case anything gets past 1 and 2 (built-ins included).
net.Socket.prototype.connect = function () { return blocked('net.Socket.connect'); };
net.connect = net.createConnection = function () { return blocked('net.connect'); };
tls.connect = function () { return blocked('tls.connect'); };
dgram.Socket.prototype.send = function () { return blocked('dgram.send'); };
dns.lookup = function () { return blocked('dns.lookup'); };
dns.resolve = function () { return blocked('dns.resolve'); };
dns.promises.lookup = async function () { return blocked('dns.promises.lookup'); };

process.on('exit', () => {
  if (attempts.length) process.exitCode = 99;
});
