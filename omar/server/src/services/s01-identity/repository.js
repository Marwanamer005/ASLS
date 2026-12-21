// S1 Identity – IIdentityDB (Repository pattern). The only class in S1 that writes SQL.
import { db } from '../../core/db.js';

export class IdentityDB {
  findByEmail(email) {
    return db.one('SELECT * FROM users WHERE LOWER(email) = LOWER($1)', [email]);
  }
  findUser(id) {
    return db.one('SELECT * FROM users WHERE id = $1', [id]);
  }
  listUsers({ role, q, active } = {}) {
    const where = [], p = [];
    if (role) { p.push(role); where.push(`role = $${p.length}`); }
    if (active !== undefined && active !== '') { p.push(active === 'true' || active === true); where.push(`active = $${p.length}`); }
    if (q) { p.push(`%${q}%`); where.push(`(name LIKE $${p.length} OR email LIKE $${p.length})`); }
    return db.query(`SELECT * FROM users ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY role, name`, p);
  }
  async insertUser({ name, email, passwordHash, role, phone, warehouseId }) {
    const id = await db.insert(
      `INSERT INTO users (name, email, password_hash, role, phone, warehouse_id)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [name, email, passwordHash, role, phone || null, warehouseId || null]);
    return this.findUser(id);
  }
  async updateUser(id, fields) {
    const cols = Object.keys(fields);
    if (cols.length) {
      const sets = cols.map((c, i) => `${c} = $${i + 2}`).join(', ');
      await db.query(`UPDATE users SET ${sets} WHERE id = $1`, [id, ...cols.map((c) => fields[c])]);
    }
    return this.findUser(id);
  }
  recordAttempt(email, success, ip) {
    return db.query('INSERT INTO login_attempts (email, success, ip) VALUES ($1,$2,$3)', [email, success, ip || null]);
  }
  // sessions
  async insertSession(id, userId, role) {
    await db.query('INSERT INTO sessions (id, user_id, role) VALUES ($1,$2,$3)', [id, userId, role]);
    return this.findSession(id);
  }
  findSession(id) {
    return db.one('SELECT * FROM sessions WHERE id = $1', [id]);
  }
  touchSession(id) {
    return db.query('UPDATE sessions SET last_activity = NOW(3) WHERE id = $1', [id]);
  }
  endSession(id) {
    return db.query('UPDATE sessions SET ended_at = NOW(3) WHERE id = $1 AND ended_at IS NULL', [id]);
  }
  endUserSessions(userId) {
    return db.query('UPDATE sessions SET ended_at = NOW(3) WHERE user_id = $1 AND ended_at IS NULL', [userId]);
  }
  endIdleSessions(minutes) {
    return db.affected(
      `UPDATE sessions SET ended_at = NOW(3)
       WHERE ended_at IS NULL AND last_activity < NOW(3) - INTERVAL $1 MINUTE`, [Number(minutes)]);
  }
  // reset tokens
  insertResetToken(token, userId, expiresAt) {
    return db.query('INSERT INTO reset_tokens (token, user_id, expires_at) VALUES ($1,$2,$3)', [token, userId, expiresAt]);
  }
  findResetToken(token) {
    return db.one('SELECT * FROM reset_tokens WHERE token = $1', [token]);
  }
  useResetToken(token) {
    return db.query('UPDATE reset_tokens SET used = TRUE WHERE token = $1', [token]);
  }
  // audit
  async insertAudit({ userId, userEmail, action, target, result, ip }) {
    const id = await db.insert(
      `INSERT INTO audit_log (user_id, user_email, action, target, result, ip)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [userId || null, userEmail || null, action, target || null, result || 'success', ip || null]);
    return db.one('SELECT * FROM audit_log WHERE id = $1', [id]);
  }
  searchAudit({ user, action, from, to, limit = 200 }) {
    const where = [], p = [];
    if (user) { p.push(`%${user}%`); where.push(`user_email LIKE $${p.length}`); }
    if (action) { p.push(`%${action}%`); where.push(`action LIKE $${p.length}`); }
    if (from) { p.push(from); where.push(`created_at >= $${p.length}`); }
    if (to) { p.push(to); where.push(`created_at < DATE_ADD($${p.length}, INTERVAL 1 DAY)`); }
    p.push(Math.min(Number(limit) || 200, 1000));
    return db.query(
      `SELECT * FROM audit_log ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
       ORDER BY created_at DESC LIMIT $${p.length}`, p);
  }
}
