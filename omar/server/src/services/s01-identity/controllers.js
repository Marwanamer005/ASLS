// S1 Identity – «controller» classes (blue boxes). Each realizes its
// IXController interface and reaches its manager only through IX.

export class AuthenticationController {   // implements IAuthenticationController
  constructor(auth) { this.auth = auth; }           // auth: IAuthentication
  signIn(email, password, ip) { return this.auth.signIn(email, password, ip); }
  signOut(actor, sessionId) { return this.auth.signOut(actor, sessionId); }
}

export class SessionController {           // implements ISessionController
  constructor(session) { this.session = session; }  // session: ISession
  create(userId, role) { return this.session.create(userId, role); }
  end(sessionId) { return this.session.end(sessionId); }
  check(sessionId) { return this.session.check(sessionId); }
}

export class AuditController {             // implements IAuditController
  constructor(audit) { this.audit = audit; }        // audit: IAudit
  record(actor, action, result, extra) { return this.audit.record(actor, action, result, extra); }
  search(filter) { return this.audit.search(filter); }
}

export class UserController {              // implements IUserAdminController
  constructor(users) { this.users = users; }        // users: IUserAdmin
  createUser(actor, data, ip) { return this.users.createUser(actor, data, ip); }
  changeRole(actor, id, role, ip) { return this.users.updateUser(actor, id, { role }, ip); }
  editUser(actor, id, data, ip) { return this.users.updateUser(actor, id, data, ip); }
  deactivate(actor, id, ip) { return this.users.setActive(actor, id, false, ip); }
  activate(actor, id, ip) { return this.users.setActive(actor, id, true, ip); }
  listUsers(filter) { return this.users.listUsers(filter); }
  getUser(id) { return this.users.getUser(id); }
}

export class PasswordController {          // implements IPasswordResetController
  constructor(reset) { this.reset = reset; }        // reset: IPasswordReset
  requestReset(email, baseUrl) { return this.reset.requestReset(email, baseUrl); }
  resetPassword(token, newPassword) { return this.reset.resetPassword(token, newPassword); }
}
