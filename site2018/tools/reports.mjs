import { DatabaseSync } from 'node:sqlite';
import { loadConfig } from '../src/config.js';
import { createReports } from '../src/reports.js';

const reports = createReports({ db: new DatabaseSync(loadConfig().dbFile), now: Date.now });
for (const r of reports.list(Number(process.argv[2]) || 50)) {
  console.log(`#${r.id} ${new Date(r.created_at).toISOString()} ${r.reporter ?? 'game server'} reported ${r.kind} ${r.target_id}: ${r.reason}\n${r.comment}\n`);
}
