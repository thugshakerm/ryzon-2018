import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { openDb } from './db.js';

const config = loadConfig();
const server = createApp({ db: openDb(config.dbFile), config });
server.listen(config.port, config.host, () => {
  console.log(`2018 site on ${config.scheme}://www.${config.domain}${config.portSuffix} (listening on ${config.host}:${config.port})`);
});
