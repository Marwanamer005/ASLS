// Database connection (MySQL 8). Every service repository (IIdentityDB,
// IShipmentDB, IRouteDB, IInventoryDB, ...) uses this pool.
//
// Queries in the services are written with numbered placeholders ($1, $2, …),
// which can be reused in one statement. sql() turns them into MySQL "?"
// placeholders and orders the values to match. All times are stored in UTC.
import './env.js';
import mysql from 'mysql2/promise';

// Aiven's Service URI ends with "?ssl-mode=REQUIRED"; that MySQL-CLI option is not a
// driver option, so the query string is dropped and TLS is configured below instead.
const url = (process.env.DATABASE_URL || 'mysql://asls:asls@localhost:3306/asls').trim().split('?')[0];
// Hosted MySQL (Aiven, TiDB Cloud, AWS RDS…) needs TLS.
const needsSsl = process.env.DB_SSL === 'true' || /aivencloud|tidbcloud|psdb\.cloud|rds\.amazonaws|clever-cloud|railway/.test(url);
// Optional: the provider's CA certificate (Aiven → Overview → "CA certificate"), pasted as
// DB_CA_CERT, makes the driver verify the server certificate.
const ca = process.env.DB_CA_CERT ? process.env.DB_CA_CERT.replace(/\\n/g, '\n') : undefined;
// MySQL 8's default login (caching_sha2_password) needs the server key on a non-TLS
// connection. Allow that only for a database on this machine or the Docker network.
const host = (() => { try { return new URL(url).hostname; } catch { return ''; } })();
const isLocal = ['localhost', '127.0.0.1', '::1', 'db', 'mysql'].includes(host);

export const pool = mysql.createPool({
  uri: url,
  ssl: needsSsl || ca ? (ca ? { ca, rejectUnauthorized: true } : { rejectUnauthorized: process.env.DB_SSL_STRICT === 'true', minVersion: 'TLSv1.2' }) : undefined,
  allowPublicKeyRetrieval: !needsSsl && isLocal,
  connectionLimit: 10,
  waitForConnections: true,
  timezone: 'Z',                 // JS Date ↔ DATETIME in UTC
  dateStrings: ['DATE'],         // DATE columns stay 'YYYY-MM-DD'
  decimalNumbers: true,          // DECIMAL → number
  multipleStatements: true,      // schema.sql runs as one script
  typeCast(field, next) {        // BOOLEAN (TINYINT(1)) → true / false
    if (field.type === 'TINY' && field.length === 1) {
      const v = field.string();
      return v === null ? null : v === '1';
    }
    return next();
  },
});
pool.pool.on('connection', (conn) => conn.query("SET time_zone = '+00:00'"));

/** Converts $n placeholders to ? and builds the matching value list. */
export function sql(text, params = []) {
  const values = [];
  const out = text.replace(/\$(\d+)/g, (_m, n) => {
    let v = params[Number(n) - 1];
    if (v !== null && typeof v === 'object' && !(v instanceof Date) && !Array.isArray(v) && !Buffer.isBuffer(v)) v = JSON.stringify(v);
    values.push(v === undefined ? null : v);
    return '?';
  });
  return [out, values];
}

function helpers(runner) {
  const run = async (text, params) => {
    const [rows] = await runner.query(...sql(text, params));
    return rows;
  };
  return {
    /** SELECT → rows; INSERT/UPDATE/DELETE → result header (insertId, affectedRows). */
    query: run,
    one: async (text, params) => {
      const rows = await run(text, params);
      return Array.isArray(rows) ? rows[0] || null : null;
    },
    /** Runs an INSERT and returns the new AUTO_INCREMENT id. */
    insert: async (text, params) => (await run(text, params)).insertId,
    /** Runs an UPDATE/DELETE and returns the number of rows it changed. */
    affected: async (text, params) => (await run(text, params)).affectedRows,
  };
}

const base = helpers(pool);
export const query = base.query;
export const one = base.one;

// Runs fn inside a transaction; fn receives a client with the same helpers.
export async function tx(fn) {
  const conn = await pool.getConnection();
  const c = helpers(conn);
  try {
    await conn.beginTransaction();
    const result = await fn(c);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

export const db = { ...base, tx };
