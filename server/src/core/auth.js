// Role-based access control (FR 1.4 Restrict Access, NFR2).
// Every service mounts these on its routes. They call S1 through its
// controller interfaces (ISessionController, IUserAdminController, IAuditController).
import jwt from 'jsonwebtoken';
import { require_ } from './container.js';
import { HttpError } from './http.js';
import { JWT_SECRET } from '../services/s01-identity/managers.js';

const sessions = require_('ISessionController');
const users = require_('IUserAdminController');
const audit = require_('IAuditController');

export const ipOf = (req) => (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').toString().split(',')[0].trim();

export async function requireAuth(req, _res, next) {
  try {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) throw new HttpError(401, 'Please sign in');
    let payload;
    try { payload = jwt.verify(token, JWT_SECRET); } catch { throw new HttpError(401, 'Please sign in again'); }
    const session = await sessions.check(payload.sid);
    if (!session) throw new HttpError(401, 'Your session has ended (15 minutes without activity, or you signed out). Please sign in again.', { reason: 'session_expired' });
    const user = await users.getUser(payload.uid);
    if (!user || !user.isActive()) throw new HttpError(401, 'Account is not active');
    req.user = { id: user.id, email: user.email, name: user.name, role: user.role, warehouseId: user.warehouseId };
    req.sessionId = session.id;
    next();
  } catch (err) { next(err); }
}

export const requireRole = (...roles) => async (req, _res, next) => {
  if (roles.includes(req.user?.role)) return next();
  await audit.record(req.user, 'access.denied', 'denied', { target: `${req.method} ${req.originalUrl}`, ip: ipOf(req) }).catch(() => {});
  next(new HttpError(403, 'Access denied'));
};

export const ADMIN = 'administrator';
export const CUSTOMER = 'customer';
export const DRIVER = 'driver';
export const WAREHOUSE = 'warehouse_manager';
export const STAFF = [ADMIN, WAREHOUSE];
