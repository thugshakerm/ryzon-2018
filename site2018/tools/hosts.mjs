import { loadConfig } from '../src/config.js';
import { hostNames } from '../src/hostnames.js';

const PER_LINE = 8;
const address = process.argv[2] ?? '127.0.0.1';
const { domain, cdnDomain } = loadConfig();
const names = hostNames(domain, cdnDomain);
for (let i = 0; i < names.length; i += PER_LINE) console.log(`${address} ${names.slice(i, i + PER_LINE).join(' ')}`);
