// Display helpers. Operations run on US Central Time (the Texas network in the demo data).
export const TZ = 'America/Chicago';

export const fmtTime = (d) => (d ? new Date(d).toLocaleTimeString('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' }) : '–');
export const fmtDate = (d) => (d ? new Date(String(d).length === 10 ? `${d}T12:00:00Z` : d).toLocaleDateString('en-US', { timeZone: TZ, month: 'short', day: 'numeric', year: 'numeric' }) : '–');
export const fmtDateTime = (d) => (d ? new Date(d).toLocaleString('en-US', { timeZone: TZ, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '–');
export const hm = (t) => (t ? String(t).slice(0, 5) : '–');
export const money = (n) => (n === null || n === undefined ? '–' : `$${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
export const num = (n, d = 0) => (n === null || n === undefined ? '–' : Number(n).toLocaleString('en-US', { maximumFractionDigits: d }));
export const pct = (n) => (n === null || n === undefined ? '–' : `${Number(n).toFixed(1)}%`);
export const ago = (d) => {
  const s = Math.round((Date.now() - new Date(d)) / 1000);
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return fmtDate(d);
};
export const todayLocal = () => new Date(Date.now() - 6 * 3_600_000).toISOString().slice(0, 10);
export const addDays = (d, n) => new Date(new Date(`${d}T12:00:00Z`).getTime() + n * 86_400_000).toISOString().slice(0, 10);
export const label = (s) => String(s || '').replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
export const initials = (name = '') => name.split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase();

export const ROLE_LABEL = { customer: 'Customer', driver: 'Driver', warehouse_manager: 'Warehouse manager', administrator: 'Administrator' };
export const ROLE_HOME = { customer: '/customer', driver: '/driver', warehouse_manager: '/warehouse', administrator: '/admin' };

const STATUS_COLOR = {
  confirmed: 'b-blue', picking: 'b-amber', packing: 'b-amber', ready: 'b-green', dispatched: 'b-blue', in_transit: 'b-blue',
  delivered: 'b-green', failed: 'b-red', cancelled: 'b-gray', pending: 'b-amber', approved: 'b-green', rejected: 'b-red',
  pending_approval: 'b-amber', in_progress: 'b-blue', completed: 'b-green', draft: 'b-gray', available: 'b-green', on_route: 'b-blue',
  maintenance: 'b-amber', retired: 'b-gray', off_duty: 'b-gray', requested: 'b-amber', received: 'b-green', open: 'b-amber', closed: 'b-gray',
  arrived: 'b-blue', in_stock: 'b-green', low: 'b-amber', out_of_stock: 'b-red', healthy: 'b-green', degraded: 'b-amber', down: 'b-red',
  on_schedule: 'b-green', at_risk: 'b-red', scheduled: 'b-gray', done: 'b-green', success: 'b-green', failure: 'b-red', denied: 'b-red', locked: 'b-red',
};
export const statusColor = (s) => STATUS_COLOR[s] || 'b-gray';
