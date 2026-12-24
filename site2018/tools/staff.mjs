import { loadConfig } from '../src/config.js';
import { openDb } from '../src/db.js';
import { createStaff, ROLES } from '../src/staff.js';

const [name, role] = process.argv.slice(2);
const db = openDb(loadConfig().dbFile);
const staff = createStaff({ db, now: Date.now });
if (!name) {
  for (const s of staff.list()) console.log(`${s.username}: ${ROLES[s.rank]}`);
} else {
  const user = db.prepare('SELECT id, username FROM users WHERE username = ?').get(name);
  const rank = role?.toLowerCase() === 'none' ? 0 : ROLES.findIndex((r) => r && r.toLowerCase() === role?.toLowerCase());
  const problem = !user ? 'There is no such user.' : rank < 0 ? 'Usage: node tools/staff.mjs <username> <Moderator|Administrator|Owner|none>' : staff.setRank(user.id, rank);
  if (problem) {
    console.error(problem);
    process.exit(1);
  }
  staff.log(0, 'Set role', user.username, ROLES[rank] || 'Not staff');
  console.log(`${user.username} is now ${ROLES[rank] || 'not staff'}`);
}
