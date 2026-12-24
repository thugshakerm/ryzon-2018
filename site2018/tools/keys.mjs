import { loadConfig } from '../src/config.js';
import { createJoinKeys } from '../src/joinkeys.js';

const { keysDir } = loadConfig();
createJoinKeys(keysDir);
console.log(keysDir);
