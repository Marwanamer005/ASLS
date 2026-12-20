// Background jobs that work both on a normal server and on Vercel.
//  • Normal server (npm start, Docker): every job runs on a timer.
//  • Vercel (serverless functions, no timers between requests): jobs are "lazy" –
//    each API request checks which jobs are due and runs them after the response
//    with waitUntil(), so the function stays alive until they finish.
import { waitUntil } from '@vercel/functions';

export const SERVERLESS = !!process.env.VERCEL;
const jobs = [];
let ticking = null;

/** every(name, ms, fn, { firstRunMs }) – run fn every ms (first run after firstRunMs). */
export function every(name, ms, fn, { firstRunMs = ms } = {}) {
  const job = { name, ms, fn, last: Date.now() - ms + firstRunMs };
  jobs.push(job);
  if (!SERVERLESS) {
    setTimeout(() => {
      run(job);
      if (Number.isFinite(ms)) setInterval(() => run(job), ms).unref();
    }, firstRunMs).unref();
  }
}

/** once(name, fn, delayMs) – run fn once after startup. */
export function once(name, fn, delayMs = 0) {
  every(name, Infinity, fn, { firstRunMs: delayMs });
}

async function run(job) {
  if (job.running) return;
  job.running = true;
  job.last = Date.now();
  try { await job.fn(); } catch (e) { console.error(`[job ${job.name}]`, e.message); } finally { job.running = false; }
}

/** Runs every job that is due (used on Vercel; harmless elsewhere). */
export function tick() {
  if (ticking) return ticking;
  const now = Date.now();
  const due = jobs.filter((j) => !j.running && (j.ms === Infinity ? !j.done : now - j.last >= j.ms));
  for (const j of due) if (j.ms === Infinity) j.done = true;
  ticking = Promise.all(due.map(run)).finally(() => { ticking = null; });
  return ticking;
}

/** Express middleware: on Vercel, run due jobs after the response is sent. */
export function lazyJobs(_req, _res, next) {
  if (SERVERLESS) waitUntil(tick());
  next();
}

/** Keeps a promise alive after the response on Vercel (no-op elsewhere). */
export function keepAlive(promise) {
  waitUntil(promise);
  return promise;
}
