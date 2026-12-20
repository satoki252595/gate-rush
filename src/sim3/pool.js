// Gate Rush v3 - worker-thread pool. runCells(cells) plays every (stage, bot spec, overrides, seed range) cell in
// parallel and returns per-cell arrays of compact results. Results do not depend on the worker count: every game
// is a pure function of (stage, spec, overrides, attempt index).
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import os from 'node:os';
import { play } from './run.js';
import { factory } from './registry.js';
import { brain } from './brain.js';
import { schedAct } from './scripts.js';
import { atkFactory } from './attack.js';

const compact = (r) => ({
  win: r.win, reason: r.reason, time: r.time, stars: r.stars, noSeize: r.starConds.noSeize, inPar: r.starConds.inPar,
  A: r.A, peakA: r.peakA, redLeft: r.redLeft, minF: r.minF, overrunT: r.overrunT, first: r.first, plugOpen: r.plugOpen, plugBlast: r.plugBlast,
  goldShare: r.goldShare, glows: r.glows, margin: r.margin, frontBelowShare: r.frontBelowShare, frontAt30: r.frontAt30, frontAt60: r.frontAt60, frontEnd: r.frontEnd, frontTrace: r.frontTrace, redStart: r.redStart, gateShare: r.gateShare, kField: r.kField, kStream: r.kStream, kFever: r.kFever, kStomp: r.kStomp,
  sorties: r.sorties, seized: r.seized, pops: r.pops, popT: r.popT, popAim: r.popAim, gateIn: r.gateIn, gateOut: r.gateOut,
  shots: r.shots, plinks: r.plinks, bounced: r.bounced, hash: r.hash, bot: r.bot,
});

export function playJob(job) {
  const f = factory(job.spec);
  const out = [];
  for (let k = job.k0; k < job.k1; k++) out.push(compact(play(job.st, f, k, job.over || {})));
  return out;
}

// many fixed scripts on one seed range: returns [script][seed] = time if won, -time if lost
export function scanJob(job) {
  const out = [];
  for (const P of job.scripts) {
    const row = [];
    const f = P.atk ? atkFactory(P.atk) : P.sched ? () => { const mem = {}; return { name: 'sched', act: (s) => schedAct(s, mem, P.sched) }; } : () => brain(P, 'script');
    for (let k = job.k0; k < job.k1; k++) { const r = play(job.st, f, k, job.over || {}); row.push(r.win ? r.time : -r.time); }
    out.push(row);
  }
  return out;
}

if (!isMainThread) {
  parentPort.on('message', (job) => {
    try { parentPort.postMessage({ id: job.id, res: job.scan ? scanJob(job) : playJob(job) }); } catch (e) { parentPort.postMessage({ id: job.id, err: String(e && e.stack || e) }); }
  });
}

// scripts x seeds on one stage, in parallel: returns [script][seed] (time if won, -time if lost)
export function runScan(st, scripts, seeds, over = {}, k0 = 0, per = 40) {
  const W = getWorkers();
  const jobs = [];
  for (let i = 0; i < scripts.length; i += per) jobs.push({ id: jobs.length, scan: true, st, scripts: scripts.slice(i, i + per), k0, k1: k0 + seeds, over });
  const parts = new Array(jobs.length);
  return new Promise((resolve, reject) => {
    let next = 0, done = 0;
    const feed = (w) => {
      if (next >= jobs.length) return;
      const j = jobs[next++];
      w.once('message', (m) => {
        if (m.err) return reject(new Error(m.err));
        parts[m.id] = m.res; done++;
        if (done === jobs.length) resolve(parts.flat()); else feed(w);
      });
      w.postMessage(j);
    };
    for (const w of W) feed(w);
  });
}

let workers = null;
function getWorkers() {
  if (!workers) {
    const n = Math.max(1, Math.min(Number(process.env.SIM3_WORKERS) || 4, 16));
    workers = Array.from({ length: n }, () => new Worker(new URL(import.meta.url)));
  }
  return workers;
}
export function closePool() { if (workers) { for (const w of workers) w.terminate(); workers = null; } }

// cells: [{ st, spec, over, seeds, k0 = 0, chunk }] -> Promise<[results[] per cell]>
export function runCells(cells, chunkDefault = 25) {
  const W = getWorkers();
  const jobs = [];
  cells.forEach((c, ci) => {
    const k0 = c.k0 || 0, k1 = k0 + c.seeds, ch = c.chunk || (c.spec.kind === 'planner' || c.spec.kind === 'human' ? 5 : chunkDefault);
    for (let k = k0; k < k1; k += ch) jobs.push({ id: jobs.length, ci, st: c.st, spec: c.spec, over: c.over, k0: k, k1: Math.min(k1, k + ch) });
  });
  const res = cells.map(() => []);
  const parts = new Array(jobs.length);
  return new Promise((resolve, reject) => {
    let next = 0, done = 0;
    if (!jobs.length) return resolve(res);
    const feed = (w) => {
      if (next >= jobs.length) return;
      const j = jobs[next++];
      w.once('message', (m) => {
        if (m.err) return reject(new Error(m.err));
        parts[m.id] = m.res; done++;
        if (done === jobs.length) {
          jobs.forEach((jj, i) => res[jj.ci].push(...parts[i]));
          resolve(res);
        } else feed(w);
      });
      w.postMessage(j);
    };
    for (const w of W) feed(w);
  });
}
