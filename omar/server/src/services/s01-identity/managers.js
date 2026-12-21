// S1 Identity – «manager» classes (green boxes). Each realizes its IX interface
// and holds only interfaces as attributes (dependency inversion).
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { SessionToken, UserAccount, ResetToken, LoginAttempt, AuditEntry } from './models.js';
import { HttpError, badRequest, notFound } from '../../core/http.js';

export const JWT_SECRET = process.env.JWT_SECRET || 'asls-dev-secret-change-me';
const MAX_FAILED = 5;          // FR 1.2
const LOCK_MINUTES = 15;       // FR 1.2
const RESET_MINUTES = 30;      // use case: link valid 30 min
export const ROLES = ['customer', 'driver', 'warehouse_manager', 'administrator'];

/** SessionManager implements ISession (FR 1.5 End Session). */
export class SessionManager {
  constructor({ db, timeoutMin = Number(process.env.SESSION_TIMEOUT_MIN || 15) }) {
    this.db = db;
    this.timeoutMin = timeoutMin;
  }
  async create(userId, role) {
    const row = await this.db.insertSession(crypto.randomUUID(), userId, role);
    const token = new SessionToken(row, this.timeoutMin);
    return { session: token, jwt: jwt.sign({ sid: token.id, uid: userId, role }, JWT_SECRET, { expiresIn: '12h' }) };
  }
  async end(sessionId) { await this.db.endSession(sessionId); }
  /** Returns the live SessionToken or null; touches lastActivity on success. */
  async check(sessionId) {
    const row = await this.db.findSession(sessionId);
    if (!row) return null;
    const token = new SessionToken(row, this.timeoutMin);
    if (token.isExpired()) { await this.db.endSession(sessionId); return null; }
    await this.db.touchSession(sessionId);
    return token;
  }
  endIdle(minutes = this.timeoutMin) { return this.db.endIdleSessions(minutes); }
}

/** AuditManager implements IAudit (FR 2.3 Record Audit, FR 2.4 Search Audit). */
export class AuditManager {
  constructor({ db }) { this.db = db; }
  async record(actor, action, result = 'success', { target, ip } = {}) {
    const row = await this.db.insertAudit({
      userId: actor?.id, userEmail: actor?.email, action, target, result, ip,
    });
    return new AuditEntry(row);
  }
  async search(filter) { return (await this.db.searchAudit(filter)).map((r) => new AuditEntry(r)); }
}

/** UserManager implements IUserAdmin (FR 2.1 Create User, FR 2.2 Edit User). */
export class UserManager {
  constructor({ db, audit, hasher, fleet }) {
    this.db = db; this.audit = audit; this.hasher = hasher; this.fleet = fleet;
  }
  async createUser(actor, { name, email, role, password, phone, warehouseId, licenseNo }, ip) {
    if (!ROLES.includes(role)) throw badRequest(`Role must be one of ${ROLES.join(', ')}`);
    if (!/^\S+@\S+\.\S+$/.test(email || '')) throw badRequest('Enter a valid email address');
    if (!password || password.length < 8) throw badRequest('Password must be at least 8 characters');
    if (await this.db.findByEmail(email)) throw new HttpError(409, 'An account with this email already exists');
    const row = await this.db.insertUser({
      name, email, role, phone, warehouseId, passwordHash: await this.hasher.hash(password),
    });
    if (role === 'driver') await this.fleet.registerDriver(row.id, licenseNo || `TX-${row.id}${Date.now() % 10000}`);
    await this.audit.record(actor, 'user.create', 'success', { target: `${email} (${role})`, ip });
    return new UserAccount(row);
  }
  async updateUser(actor, id, { name, phone, role, warehouseId }, ip) {
    const fields = {};
    if (name) fields.name = name;
    if (phone !== undefined) fields.phone = phone;
    if (warehouseId !== undefined) fields.warehouse_id = warehouseId || null;
    if (role) {
      if (!ROLES.includes(role)) throw badRequest('Unknown role');
      fields.role = role;
    }
    const row = await this.db.updateUser(id, fields);
    if (!row) throw notFound('User not found');
    if (role) await this.db.endUserSessions(id); // new role takes effect at next sign-in
    await this.audit.record(actor, role ? 'user.change_role' : 'user.edit', 'success', { target: row.email, ip });
    return new UserAccount(row);
  }
  async setActive(actor, id, active, ip) {
    if (actor.id === Number(id) && !active) throw badRequest('You cannot deactivate your own account');
    const row = await this.db.updateUser(id, { active, failed_count: 0, locked_until: null });
    if (!row) throw notFound('User not found');
    if (!active) await this.db.endUserSessions(id);
    await this.audit.record(actor, active ? 'user.activate' : 'user.deactivate', 'success', { target: row.email, ip });
    return new UserAccount(row);
  }
  async listUsers(filter) { return (await this.db.listUsers(filter)).map((r) => new UserAccount(r)); }
  async getUser(id) { const r = await this.db.findUser(id); return r ? new UserAccount(r) : null; }
}

/** PasswordManager implements IPasswordReset (FR 1.3 Reset Password). */
export class PasswordManager {
  constructor({ db, notifier, hasher, audit }) {
    this.db = db; this.notifier = notifier; this.hasher = hasher; this.audit = audit;
  }
  async requestReset(email, baseUrl) {
    const row = await this.db.findByEmail(email);
    // Same answer whether or not the account exists, so emails can't be probed.
    if (!row || !row.active) return { sent: true };
    const token = crypto.randomBytes(24).toString('hex');
    await this.db.insertResetToken(token, row.id, new Date(Date.now() + RESET_MINUTES * 60_000));
    const link = `${baseUrl || ''}/reset-password?token=${token}`;
    await this.notifier.notify(row.id, 'password.reset', 'Reset your ASLS password',
      `Use this link within ${RESET_MINUTES} minutes: ${link}`, { channels: ['email'], link });
    await this.audit.record({ id: row.id, email: row.email }, 'password.reset_requested');
    // Demo mode: no real mail provider, so the link is also returned to the page.
    return { sent: true, demoLink: process.env.NODE_ENV === 'production' && !process.env.DEMO_MODE ? undefined : link };
  }
  async resetPassword(token, newPassword) {
    const row = await this.db.findResetToken(token);
    const reset = row && new ResetToken(row);
    if (!reset || !reset.isValid()) throw badRequest('This reset link is invalid or has expired');
    if (!newPassword || newPassword.length < 8) throw badRequest('Password must be at least 8 characters');
    await this.db.updateUser(reset.userId, {
      password_hash: await this.hasher.hash(newPassword), failed_count: 0, locked_until: null,
    });
    await this.db.useResetToken(token);
    await this.db.endUserSessions(reset.userId);
    const user = await this.db.findUser(reset.userId);
    await this.audit.record(user, 'password.reset');
    return { ok: true };
  }
}

/** AuthenticationManager implements IAuthentication (FR 1.1 Sign In, FR 1.2 Lock Account). */
export class AuthenticationManager {
  constructor({ session, audit, db, hasher }) {
    this.session = session; this.audit = audit; this.db = db; this.hasher = hasher;
  }
  async isLocked(email) {
    const row = await this.db.findByEmail(email);
    return !!row && new UserAccount(row).isLocked();
  }
  async signIn(email, password, ip) {
    const row = await this.db.findByEmail(email || '');
    // Step 2: account exists, active and not locked
    if (!row || !row.active) {
      await this.db.recordAttempt(email || '', false, ip);
      await this.audit.record({ email }, 'auth.sign_in', 'failure', { ip, target: 'unknown or inactive account' });
      throw new HttpError(401, 'Email or password is incorrect');
    }
    const user = new UserAccount(row);
    if (user.isLocked()) {
      const mins = Math.ceil((user.lockedUntil - Date.now()) / 60_000);
      await this.audit.record(user, 'auth.sign_in', 'locked', { ip });
      throw new HttpError(423, `Account locked. Try again in ${mins} minute${mins === 1 ? '' : 's'}.`, { minutesLeft: mins });
    }
    // Step 3: compare with stored hash
    const ok = await this.hasher.matches(password || '', user.passwordHash);
    if (!ok) {
      const failed = user.failedCount + 1;
      const lockedUntil = failed >= MAX_FAILED ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null;
      await this.db.updateUser(user.id, { failed_count: lockedUntil ? 0 : failed, locked_until: lockedUntil });
      await this.db.recordAttempt(email, false, ip);
      const attempt = new LoginAttempt({ email, success: false, failedCount: failed, lockedUntil });
      await this.audit.record(user, 'auth.sign_in', lockedUntil ? 'locked' : 'failure', { ip });
      if (lockedUntil) throw new HttpError(423, `Too many failed attempts. Account locked for ${LOCK_MINUTES} minutes.`, { minutesLeft: LOCK_MINUTES });
      throw new HttpError(401, 'Email or password is incorrect', { attemptsLeft: MAX_FAILED - attempt.getFailedCount() });
    }
    // Step 4: create session limited to the role
    await this.db.updateUser(user.id, { failed_count: 0, locked_until: null });
    await this.db.recordAttempt(email, true, ip);
    const { jwt: token, session } = await this.session.create(user.id, user.role);
    await this.audit.record(user, 'auth.sign_in', 'success', { ip });
    return { token, sessionId: session.id, user: user.toPublic(), timeoutMin: session.timeoutMin };
  }
  async signOut(actor, sessionId) {
    await this.session.end(sessionId);
    await this.audit.record(actor, 'auth.sign_out');
  }
}
