/* Stochastoshi simulation engine. Shared by the page (app.js) and the background worker (worker.js). */
(function (root) {
'use strict';

/* ---------- random numbers ---------- */

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Inverse standard normal CDF (Acklam). Same role as scipy.stats.norm.ppf in the notebook.
const A = [-3.969683028665376e+01, 2.209460984245205e+02, -2.759285104469687e+02, 1.383577518672690e+02, -3.066479806614716e+01, 2.506628277459239e+00];
const B = [-5.447609879822406e+01, 1.615858368580409e+02, -1.556989798598866e+02, 6.680131188771720e+01, -1.328068155288572e+01];
const C = [-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e+00, -2.549732539343734e+00, 4.374664141464968e+00, 2.938163982698783e+00];
const D = [7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e+00, 3.754408661907416e+00];
function normInv(p) {
  const lo = 0.02425, hi = 1 - lo;
  let q, r;
  if (p < lo) {
    q = Math.sqrt(-2 * Math.log(p));
    return (((((C[0]*q + C[1])*q + C[2])*q + C[3])*q + C[4])*q + C[5]) / ((((D[0]*q + D[1])*q + D[2])*q + D[3])*q + 1);
  }
  if (p <= hi) {
    q = p - 0.5; r = q * q;
    return (((((A[0]*r + A[1])*r + A[2])*r + A[3])*r + A[4])*r + A[5]) * q / (((((B[0]*r + B[1])*r + B[2])*r + B[3])*r + B[4])*r + 1);
  }
  q = Math.sqrt(-2 * Math.log(1 - p));
  return -(((((C[0]*q + C[1])*q + C[2])*q + C[3])*q + C[4])*q + C[5]) / ((((D[0]*q + D[1])*q + D[2])*q + D[3])*q + 1);
}
function uniform(rnd) { const u = rnd(); return u <= 0 ? 1e-12 : u; }
function normal(rnd) { return normInv(uniform(rnd)); }

// Gamma(k, 1) draw (Marsaglia and Tsang), used for Student-t shocks.
function gammaDraw(rnd, k) {
  if (k < 1) return gammaDraw(rnd, k + 1) * Math.pow(uniform(rnd), 1 / k);
  const d = k - 1 / 3, c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x, v;
    do { x = normal(rnd); v = 1 + c * x; } while (v <= 0);
    v = v * v * v;
    const u = uniform(rnd);
    if (u < 1 - 0.0331 * x * x * x * x) return d * v;
    if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
  }
}
function poisson(rnd, lam) {
  if (lam <= 0) return 0;
  const L = Math.exp(-lam); let k = 0, p = 1;
  do { k++; p *= rnd(); } while (p > L);
  return k - 1;
}
function lgamma(x) {
  const c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  if (x < 0.5) return Math.log(Math.PI / Math.abs(Math.sin(Math.PI * x))) - lgamma(1 - x);
  x -= 1;
  let a = c[0]; const t = x + 7.5;
  for (let i = 1; i < 9; i++) a += c[i] / (x + i);
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
}

/* ---------- statistics ---------- */

function quantile(sorted, q) {
  const n = sorted.length; if (!n) return NaN;
  const pos = (n - 1) * q, i = Math.floor(pos), f = pos - i;
  return i + 1 < n ? sorted[i] + f * (sorted[i + 1] - sorted[i]) : sorted[i];
}
function logReturns(prices) {
  const r = [];
  for (let i = 1; i < prices.length; i++) if (prices[i] > 0 && prices[i - 1] > 0) r.push(Math.log(prices[i] / prices[i - 1]));
  return r;
}
function moments(r) {
  const n = r.length;
  const mean = r.reduce((a, b) => a + b, 0) / n;
  let m2 = 0, m3 = 0, m4 = 0;
  for (const x of r) { const d = x - mean; m2 += d * d; m3 += d * d * d; m4 += d * d * d * d; }
  const v = m2 / n;
  return { n, mean, sd: Math.sqrt(m2 / Math.max(1, n - 1)), skew: (m3 / n) / Math.pow(v, 1.5), exkurt: (m4 / n) / (v * v) - 3 };
}

/* ---------- fitting each model to past returns ---------- */

// Student-t degrees of freedom by maximum likelihood over a grid, variance held at the sample variance.
function fitT(r, mean, sd) {
  let best = { nu: 30, ll: -Infinity };
  for (let nu = 2.2; nu <= 40.001; nu += nu < 6 ? 0.1 : 0.5) {
    const s = sd * Math.sqrt((nu - 2) / nu);
    const c = lgamma((nu + 1) / 2) - lgamma(nu / 2) - 0.5 * Math.log(nu * Math.PI) - Math.log(s);
    let ll = 0;
    for (const x of r) { const z = (x - mean) / s; ll += c - (nu + 1) / 2 * Math.log(1 + z * z / nu); }
    if (ll > best.ll) best = { nu, ll };
  }
  return +best.nu.toFixed(1);
}

// Merton jumps: days more than 3 robust standard deviations from the median count as jumps.
function fitJumps(r) {
  const sorted = [...r].sort((a, b) => a - b), med = quantile(sorted, 0.5);
  const dev = r.map(x => Math.abs(x - med)).sort((a, b) => a - b);
  const rsd = quantile(dev, 0.5) * 1.4826 || moments(r).sd;
  const jumps = r.filter(x => Math.abs(x - med) > 3 * rsd);
  if (jumps.length < 2) return { lam: 0.005, muJ: 0, sJ: 4 * rsd };
  const jm = moments(jumps);
  return { lam: jumps.length / r.length, muJ: jm.mean - med, sJ: jm.sd };
}

// GARCH(1,1) with variance targeting, fitted by maximum likelihood on a grid of alpha and beta.
function fitGarch(r) {
  const n = r.length, mean = r.reduce((a, b) => a + b, 0) / n;
  const e = r.map(x => x - mean);
  const v = e.reduce((a, b) => a + b * b, 0) / n;
  let best = { alpha: 0.08, beta: 0.9, ll: -Infinity, s2next: v };
  for (let a = 0.01; a <= 0.301; a += 0.01) {
    for (let b = 0.5; b <= 0.981; b += 0.02) {
      if (a + b >= 0.998) continue;
      const w = v * (1 - a - b);
      let s2 = v, ll = 0;
      for (let i = 0; i < n; i++) { ll -= 0.5 * (Math.log(s2) + e[i] * e[i] / s2); s2 = w + a * e[i] * e[i] + b * s2; }
      if (ll > best.ll) best = { alpha: +a.toFixed(2), beta: +b.toFixed(2), ll, s2next: s2 };
    }
  }
  return best;
}

// All inputs a simulation needs, estimated from a window of daily prices. Percent fields are in %.
function estimate(prices) {
  const r = logReturns(prices);
  if (r.length < 20) throw new Error('not enough price history');
  const m = moments(r);
  const j = fitJumps(r), g = fitGarch(r);
  return {
    S0: prices[prices.length - 1],
    mu: (m.mean + m.sd * m.sd / 2) * 100,
    sigma: m.sd * 100,
    nu: fitT(r, m.mean, m.sd),
    lam: +j.lam.toFixed(4), muJ: j.muJ * 100, sJ: j.sJ * 100,
    alpha: g.alpha, beta: g.beta, g0: Math.sqrt(g.s2next) * 100,
    r: Float64Array.from(r), moments: m,
  };
}

/* ---------- simulation ---------- */

const Q = [0.01, 0.05, 0.25, 0.5, 0.75, 0.95, 0.99];

// p: { S0, mu %, sigma %, days, paths, seed, model, nu, lam, muJ %, sJ %, alpha, beta, g0 %, boot }
// lite = true keeps only the end prices (used for the backtests).
function simulate(p, lite) {
  const N = p.days, M = p.paths, W = N + 1;
  const mu = p.mu / 100, sig = p.sigma / 100;
  const rnd = mulberry32(p.seed | 0);
  const boot = p.boot && p.boot.length > 10 ? p.boot : null;
  const model = p.model === 'boot' && !boot ? 'exact' : p.model;

  const nu = Math.max(2.05, p.nu || 5), tScale = Math.sqrt((nu - 2) / nu);
  const lam = Math.max(0, p.lam || 0), muJ = (p.muJ || 0) / 100, sJ = Math.max(0, (p.sJ || 0) / 100);
  const sigD = Math.sqrt(Math.max(sig * sig - lam * (sJ * sJ + muJ * muJ), sig * sig * 0.05));
  const kJ = Math.exp(muJ + sJ * sJ / 2) - 1;
  const ga = p.alpha ?? 0.08, gb = p.beta ?? 0.9;
  const omega = sig * sig * Math.max(1e-6, 1 - ga - gb), s2start = ((p.g0 || p.sigma) / 100) ** 2;
  let bMean = 0, bVar = 0;
  if (boot) { const m = moments(Array.from(boot)); bMean = m.mean; bVar = m.sd * m.sd; }

  const S = lite ? null : new Float64Array(M * W);
  const finals = new Float64Array(M), pmax = new Float64Array(M), pmin = new Float64Array(M), mdd = new Float64Array(M);
  const u0 = new Float64Array(W).fill(NaN), z0 = new Float64Array(W).fill(NaN);

  for (let m = 0; m < M; m++) {
    const base = m * W;
    let s = p.S0, hi = s, lo = s, peak = s, dd = 0, s2 = s2start;
    if (S) S[base] = s;
    for (let i = 1; i < W; i++) {
      let u = NaN, z, next;
      switch (model) {
        case 'euler':   // notebook: S + S*(mu*h + sigma*sqrt(h)*Z), h = 1 day
          u = uniform(rnd); z = normInv(u);
          next = Math.max(0, s * (1 + mu + sig * z)); break;
        case 't': {
          z = normal(rnd) / Math.sqrt(2 * gammaDraw(rnd, nu / 2) / nu) * tScale;
          next = s * Math.exp(mu - sig * sig / 2 + sig * z); break;
        }
        case 'jump': {
          u = uniform(rnd); z = normInv(u);
          const n = poisson(rnd, lam);
          const J = n > 0 ? n * muJ + sJ * Math.sqrt(n) * normal(rnd) : 0;
          next = s * Math.exp(mu - sigD * sigD / 2 - lam * kJ + sigD * z + J); break;
        }
        case 'garch': {
          u = uniform(rnd); z = normInv(u);
          const e = Math.sqrt(s2) * z;
          next = s * Math.exp(mu - s2 / 2 + e);
          s2 = omega + ga * e * e + gb * s2; break;
        }
        case 'boot': {
          const r = boot[Math.floor(rnd() * boot.length)];
          z = (r - bMean) / Math.sqrt(bVar || 1);
          next = s * Math.exp(r - bMean + mu - bVar / 2); break;
        }
        default:        // exact log-normal GBM
          u = uniform(rnd); z = normInv(u);
          next = s * Math.exp(mu - sig * sig / 2 + sig * z);
      }
      if (m === 0) { u0[i] = u; z0[i] = z; }
      s = next;
      if (S) S[base + i] = s;
      if (s > hi) hi = s;
      if (s < lo) lo = s;
      if (s > peak) peak = s; else if (peak > 0 && 1 - s / peak > dd) dd = 1 - s / peak;
    }
    finals[m] = s; pmax[m] = hi; pmin[m] = lo; mdd[m] = dd;
  }

  const sortedFinals = finals.slice().sort();
  let sum = 0; for (const v of finals) sum += v;
  const mean = sum / M;
  let ss = 0; for (const v of finals) ss += (v - mean) ** 2;
  let up = 0; for (const v of finals) if (v > p.S0) up++;
  const out = { model, S0: p.S0, N, M, W, finals: sortedFinals, mean, sd: Math.sqrt(ss / Math.max(1, M - 1)), up: up / M, pmax, pmin, mdd: mdd.sort(), u0, z0, S };
  if (lite) return out;

  const bands = Q.map(() => new Float64Array(W));
  const col = new Float64Array(M);
  for (let t = 0; t < W; t++) {
    for (let m = 0; m < M; m++) col[m] = S[m * W + t];
    col.sort();
    Q.forEach((q, k) => { bands[k][t] = quantile(col, q); });
  }
  [out.p1, out.p5, out.p25, out.p50, out.p75, out.p95, out.p99] = bands;
  return out;
}

/* ---------- rolling backtests ---------- */

// For start days spread over the history: fit on the window before, simulate N days, compare with what happened.
// o: { prices, ts, estWin, N, paths, stride, seed, models: [..] }
function coverage(o) {
  const { prices, ts, N, models } = o, len = prices.length;
  const room = len - 1 - N;
  const estWin = Math.min(o.estWin, room - 7 * 8);
  if (estWin < 30) return { ok: false, reason: room < 40 ? 'horizon' : 'history' };
  const stride = o.stride || Math.max(1, Math.ceil((room - estWin + 1) / 45));
  const tests = [];
  for (let e = room; e >= estWin; e -= stride) tests.unshift(e);
  const res = {};
  for (const model of models) {
    const rows = [];
    for (const e of tests) {
      const est = estimate(prices.slice(e - estWin, e + 1));
      const sim = simulate({ ...est, days: N, paths: o.paths, seed: (o.seed + e) | 0, model, boot: est.r }, true);
      const f = sim.finals, S0 = est.S0, actual = prices[e + N];
      let below = 0; for (const v of f) if (v < actual) below++;
      rows.push({
        t: ts[e], q5: quantile(f, 0.05) / S0 - 1, q25: quantile(f, 0.25) / S0 - 1, q50: quantile(f, 0.5) / S0 - 1,
        q75: quantile(f, 0.75) / S0 - 1, q95: quantile(f, 0.95) / S0 - 1, actual: actual / S0 - 1, pit: below / f.length,
      });
    }
    const in90 = rows.filter(r => r.actual >= r.q5 && r.actual <= r.q95).length / rows.length;
    const in50 = rows.filter(r => r.actual >= r.q25 && r.actual <= r.q75).length / rows.length;
    res[model] = { rows, in90, in50 };
  }
  return { ok: true, estWin, n: tests.length, res };
}

root.Engine = { mulberry32, normInv, quantile, logReturns, moments, estimate, simulate, coverage };
})(typeof self !== 'undefined' ? self : this);
