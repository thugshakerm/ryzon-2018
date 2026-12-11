import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { openDb } from './db.js';

const config = loadConfig();
const server = createApp({ db: openDb(config.dbFile), config });
if (process.env.LOG_REQUESTS === '1') {
  server.prependListener('request', (req, res) => {
    const start = Date.now();
    res.on('finish', () => console.log(`${res.statusCode} ${req.method} ${req.headers.host}${req.url} ${Date.now() - start}ms ${req.headers['user-agent'] ?? ''}`));
  });
}
server.listen(config.port, config.host, () => {
  console.log(`2018 site on ${config.scheme}://www.${config.domain}${config.portSuffix} (listening on ${config.host}:${config.port})`);
});
