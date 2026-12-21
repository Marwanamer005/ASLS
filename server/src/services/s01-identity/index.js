// S1 Identity service – wiring (FR1 Manage Authentication, FR2 Manage Users).
// Provides: IIdentity (as the controller interfaces below)
// Requires: INotification (S6), IFleet (S9, to create the driver record)
import { every } from '../../core/scheduler.js';
import { Router } from 'express';
import { provide, require_ } from '../../core/container.js';
import { h, required, serviceMetrics } from '../../core/http.js';
import { requireAuth, requireRole, ipOf, ADMIN } from '../../core/auth.js';
import { IdentityDB } from './repository.js';
import { BCryptHasher } from './hashers.js';
import { SessionManager, AuditManager, UserManager, PasswordManager, AuthenticationManager } from './managers.js';
import { AuthenticationController, SessionController, AuditController, UserController, PasswordController } from './controllers.js';

export function initIdentity(app) {
  const db = new IdentityDB();
  const hasher = new BCryptHasher(10);
  const notifier = require_('INotification');
  const fleet = require_('IFleetDriverController');

  const sessionCtl = new SessionController(new SessionManager({ db }));
  const auditCtl = new AuditController(new AuditManager({ db }));
  const userCtl = new UserController(new UserManager({ db, audit: auditCtl, hasher, fleet }));
  const passwordCtl = new PasswordController(new PasswordManager({ db, notifier, hasher, audit: auditCtl }));
  const authCtl = new AuthenticationController(new AuthenticationManager({ session: sessionCtl, audit: auditCtl, db, hasher }));

  provide('ISessionController', sessionCtl);
  provide('IAuditController', auditCtl);
  provide('IUserAdminController', userCtl);
  provide('IPasswordResetController', passwordCtl);
  provide('IAuthenticationController', authCtl);

  const r = Router();
  r.use(serviceMetrics('S1 Identity'));

  // FR 1.1 / 1.2
  r.post('/auth/sign-in', h(async (req, res) => {
    res.json(await authCtl.signIn(req.body.email, req.body.password, ipOf(req)));
  }));
  r.post('/auth/sign-out', requireAuth, h(async (req, res) => {
    await authCtl.signOut(req.user, req.sessionId);
    res.json({ ok: true });
  }));
  r.get('/auth/me', requireAuth, h(async (req, res) => res.json({ user: req.user })));
  // FR 1.3
  r.post('/auth/forgot-password', h(async (req, res) => {
    required(req.body, ['email']);
    const base = req.headers.origin || `${req.protocol}://${req.get('host')}`;
    res.json(await passwordCtl.requestReset(req.body.email, base));
  }));
  r.post('/auth/reset-password', h(async (req, res) => {
    required(req.body, ['token', 'password']);
    res.json(await passwordCtl.resetPassword(req.body.token, req.body.password));
  }));

  // FR 2.1 / 2.2 – administrators only
  r.get('/users', requireAuth, requireRole(ADMIN), h(async (req, res) => {
    res.json((await userCtl.listUsers(req.query)).map((u) => u.toPublic()));
  }));
  r.post('/users', requireAuth, requireRole(ADMIN), h(async (req, res) => {
    required(req.body, ['name', 'email', 'role', 'password']);
    res.status(201).json((await userCtl.createUser(req.user, req.body, ipOf(req))).toPublic());
  }));
  r.patch('/users/:id', requireAuth, requireRole(ADMIN), h(async (req, res) => {
    res.json((await userCtl.editUser(req.user, Number(req.params.id), req.body, ipOf(req))).toPublic());
  }));
  r.post('/users/:id/deactivate', requireAuth, requireRole(ADMIN), h(async (req, res) => {
    res.json((await userCtl.deactivate(req.user, Number(req.params.id), ipOf(req))).toPublic());
  }));
  r.post('/users/:id/activate', requireAuth, requireRole(ADMIN), h(async (req, res) => {
    res.json((await userCtl.activate(req.user, Number(req.params.id), ipOf(req))).toPublic());
  }));
  // FR 2.4
  r.get('/audit', requireAuth, requireRole(ADMIN), h(async (req, res) => {
    res.json(await auditCtl.search(req.query));
  }));

  app.use('/api/identity', r);

  // FR 1.5: sweep idle sessions every minute
  every('identity.end_idle_sessions', 60_000, () => sessionCtl.session.endIdle());
}
