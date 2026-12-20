// Database setup helpers (MySQL).
//   ensureDatabase() – on server start, create the schema and demo data if the database is empty.
//   resetDatabase()  – drop every table and rebuild (npm run db:reset).
import '../src/core/env.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool, db } from '../src/core/db.js';
import { seed } from './seed.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export async function resetDatabase() {
  const tables = await db.query(`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = DATABASE()`);
  const conn = await pool.getConnection();
  try {
    await conn.query('SET FOREIGN_KEY_CHECKS = 0');
    for (const { t } of tables) await conn.query(`DROP TABLE IF EXISTS \`${t}\``);
    await conn.query('SET FOREIGN_KEY_CHECKS = 1');
    await conn.query(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
  } finally {
    conn.release();
  }
  await seed();
}

export async function ensureDatabase() {
  const row = await db.one(`SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'users'`);
  if (!row.n) {
    console.log('[db] empty database – creating schema and demo data…');
    await resetDatabase();
    console.log('[db] ready');
  }
}

// CLI: node db/setup.js reset
if (process.argv[1] && process.argv[1].endsWith('setup.js')) {
  const cmd = process.argv[2] || 'ensure';
  (cmd === 'reset' ? resetDatabase() : ensureDatabase())
    .then(() => { console.log(`[db] ${cmd} done`); return pool.end(); })
    .catch((e) => { console.error(e); process.exit(1); });
}
