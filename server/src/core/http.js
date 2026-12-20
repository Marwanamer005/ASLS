// HTTP helpers shared by every service.

export class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export const badRequest = (msg, details) => new HttpError(400, msg, details);
export const notFound = (msg = 'Not found') => new HttpError(404, msg);
export const forbidden = (msg = 'Access denied') => new HttpError(403, msg);
export const conflict = (msg, details) => new HttpError(409, msg, details);

// Wraps an async route handler so thrown errors reach the error middleware.
export const h = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

export function required(body, fields) {
  const missing = fields.filter((f) => body[f] === undefined || body[f] === null || body[f] === '');
  if (missing.length) throw badRequest(`Missing field(s): ${missing.join(', ')}`);
}

// Per-service request metrics, used by FR 4.5 Show Health.
export const metrics = new Map();
export function serviceMetrics(serviceName) {
  if (!metrics.has(serviceName)) {
    metrics.set(serviceName, { requests: 0, errors: 0, totalMs: 0, samples: [], startedAt: Date.now() });
  }
  return (req, res, next) => {
    const start = process.hrtime.bigint();
    res.on('finish', () => {
      const m = metrics.get(serviceName);
      const ms = Number(process.hrtime.bigint() - start) / 1e6;
      m.requests += 1;
      m.totalMs += ms;
      if (res.statusCode >= 500) m.errors += 1;
      m.samples.push(ms);
      if (m.samples.length > 200) m.samples.shift();
    });
    next();
  };
}

export function errorHandler(err, req, res, _next) {
  const status = err.status || 500;
  if (status >= 500) console.error(err);
  // MySQL constraint violations become 409/400 instead of 500.
  if (err.errno === 1062) return res.status(409).json({ error: 'Already exists', detail: err.sqlMessage });
  if ([3819, 1452, 1451, 1048, 1406, 1264, 1366, 1292].includes(err.errno)) return res.status(400).json({ error: 'Invalid data', detail: err.sqlMessage });
  res.status(status).json({ error: err.message || 'Server error', details: err.details });
}
