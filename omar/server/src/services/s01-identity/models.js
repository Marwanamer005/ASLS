// S1 Identity – «model» classes (orange boxes in the L3 after-SOLID diagram).
// Models hold attributes only, plus the small behaviour declared in their
// model interfaces (ISessionToken, IUserAccount, IResetToken, ILoginAttempt, IAuditEntry).

export class SessionToken {            // implements ISessionToken
  constructor(row, timeoutMin) {
    this.id = row.id;
    this.userId = row.user_id;
    this.role = row.role;
    this.createdAt = new Date(row.created_at);
    this.lastActivity = new Date(row.last_activity);
    this.endedAt = row.ended_at ? new Date(row.ended_at) : null;
    this.timeoutMin = timeoutMin;
  }
  getRole() { return this.role; }
  isExpired(now = new Date()) {
    return !!this.endedAt || now - this.lastActivity > this.timeoutMin * 60_000;
  }
}

export class UserAccount {             // implements IUserAccount
  constructor(row) {
    this.id = row.id;
    this.name = row.name;
    this.email = row.email;
    this.passwordHash = row.password_hash;
    this.role = row.role;
    this.phone = row.phone;
    this.active = row.active;
    this.failedCount = row.failed_count;
    this.lockedUntil = row.locked_until ? new Date(row.locked_until) : null;
    this.warehouseId = row.warehouse_id;
    this.createdAt = row.created_at;
  }
  getRole() { return this.role; }
  isActive() { return this.active; }
  isLocked(now = new Date()) { return !!this.lockedUntil && this.lockedUntil > now; }
  toPublic() {
    const { passwordHash, failedCount, ...rest } = this;
    return { ...rest, locked: this.isLocked() };
  }
}

export class ResetToken {              // implements IResetToken
  constructor(row) {
    this.token = row.token;
    this.userId = row.user_id;
    this.expiresAt = new Date(row.expires_at);
    this.used = row.used;
  }
  isValid(now = new Date()) { return !this.used && this.expiresAt > now; }
}

export class LoginAttempt {            // implements ILoginAttempt
  constructor({ email, success, failedCount = 0, lockedUntil = null }) {
    this.email = email;
    this.success = success;
    this.failedCount = failedCount;
    this.lockedUntil = lockedUntil;
  }
  isSuccess() { return this.success; }
  getFailedCount() { return this.failedCount; }
}

export class AuditEntry {              // implements IAuditEntry
  constructor(row) { Object.assign(this, row); }
  getAction() { return this.action; }
  getResult() { return this.result; }
}
