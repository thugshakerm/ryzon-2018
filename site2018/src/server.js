import net from 'node:net';
import tls from 'node:tls';
import { createApp } from './app.js';
import { canConvert, NODE_NEEDED } from './assetcompat.js';
import { loadConfig } from './config.js';
import { openDb } from './db.js';

const config = loadConfig();
if (!canConvert) console.error(`Node ${process.versions.node} is too old: places and items made with a newer Studio will not load in games. Install Node ${NODE_NEEDED} or later (./setup.sh does it).`);
const server = createApp({ db: openDb(config.dbFile), config });
if (process.env.LOG_REQUESTS === '1') {
  server.prependListener('request', (req, res) => {
    const start = Date.now();
    res.on('finish', () => console.log(`${res.statusCode} ${req.method} ${req.headers.host}${req.url} ${Date.now() - start}ms ${req.headers['user-agent'] ?? ''}${process.env.LOG_COOKIES === '1' ? ' cookie=' + (req.headers.cookie ?? '-').slice(0, 40) : ''}`));
  });
}
const secure = tls.createServer({ SNICallback: (_name, done) => done(null, server.secureContext) });
secure.on('secureConnection', (socket) => server.emit('connection', socket));
secure.on('tlsClientError', (_e, socket) => socket.destroy());
const front = () => net.createServer({ pauseOnConnect: true }, (socket) => {
  socket.on('error', () => socket.destroy());
  socket.once('readable', () => {
    const head = socket.read(1);
    if (!head) return socket.destroy();
    socket.unshift(head);
    if (head[0] === 0x16) secure.emit('connection', socket);
    else server.emit('connection', socket);
  });
  socket.resume();
  socket.pause();
});
front().listen(config.port, config.host, () => {
  console.log(`2018 site on ${config.scheme}://www.${config.domain}${config.portSuffix} (listening on ${config.host}:${config.port})`);
});
if (config.tlsPort) front().listen(config.tlsPort, config.host, () => console.log(`also on ${config.host}:${config.tlsPort} for the game server`));
