// Monte Carlo price paths with geometric Brownian motion.
// A browser port of Cryptocurrency_Price_Prediction_Using_Geometric_Brownian_Motion.ipynb
{
'use strict';

const $ = id => document.getElementById(id);

// The notebook's original inputs: S0 = 21500, mu = 0, sigma = 0.00965817443 per day, 30 days, 100 paths.
const NOTEBOOK = { S0: 21500, mu: 0, sigma: 0.965817443, days: 30, paths: 100, method: 'euler', seed: 2023 };
const DEFAULTS_LIVE = { days: 30, paths: 1000 };
const MAX_DRAWN = 300;

const COINS = [
  { id: 'bitcoin',  name: 'Bitcoin',  cb: 'BTC-USD' },
  { id: 'ethereum', name: 'Ethereum', cb: 'ETH-USD' },
  { id: 'solana',   name: 'Solana',   cb: 'SOL-USD' },
  { id: 'ripple',   name: 'XRP',      cb: 'XRP-USD' },
  { id: 'cardano',  name: 'Cardano',  cb: 'ADA-USD' },
  { id: 'dogecoin', name: 'Dogecoin', cb: 'DOGE-USD' },
  { id: 'litecoin', name: 'Litecoin', cb: 'LTC-USD' },
];

const state = { coinName: 'Bitcoin', sim: null, params: null, reveal: 1, hoverDay: null };

/* ---------- maths ---------- */

// Small seeded generator so a seed always gives the same paths.
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Inverse of the standard normal CDF (Acklam's algorithm), the JS twin of scipy's norm.ppf.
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

function quantile(sorted, q) {
  const pos = (sorted.length - 1) * q, i = Math.floor(pos), f = pos - i;
  return i + 1 < sorted.length ? sorted[i] + f * (sorted[i + 1] - sorted[i]) : sorted[i];
}

function simulate(p) {
  const N = p.days, M = p.paths, W = N + 1, h = 1;
  const mu = p.mu / 100, sigma = p.sigma / 100;
  const drift = p.method === 'exact' ? (mu - sigma * sigma / 2) * h : mu * h;
  const vol = sigma * Math.sqrt(h);
  const rnd = mulberry32(p.seed);
  const S = new Float64Array(M * W);
  const u0 = new Float64Array(W), z0 = new Float64Array(W);

  for (let m = 0; m < M; m++) {
    const base = m * W;
    S[base] = p.S0;
    for (let i = 1; i < W; i++) {
      let u = rnd(); if (u <= 0) u = 1e-12;        // RAND()
      const z = normInv(u);                          // NORMINV(u, 0, 1)
      if (m === 0) { u0[i] = u; z0[i] = z; }
      const prev = S[base + i - 1];
      S[base + i] = p.method === 'exact'
        ? prev * Math.exp(drift + vol * z)
        : Math.max(0, prev * (1 + drift + vol * z)); // notebook: S + S*(mu*h + sigma*sqrt(h)*Z)
    }
  }

  const Q = [0.01, 0.05, 0.25, 0.5, 0.75, 0.95, 0.99];
  const bands = Q.map(() => new Float64Array(W));
  const col = new Float64Array(M);
  for (let t = 0; t < W; t++) {
    for (let m = 0; m < M; m++) col[m] = S[m * W + t];
    col.sort();
    Q.forEach((q, k) => { bands[k][t] = quantile(col, q); });
  }
  const finals = col.slice(); // col holds the last day, sorted
  let sum = 0; for (const v of finals) sum += v;
  const mean = sum / M;
  let ss = 0; for (const v of finals) ss += (v - mean) ** 2;
  const up = finals.filter(v => v > p.S0).length / M;

  const [p1, p5, p25, p50, p75, p95, p99] = bands;
  return { S, N, M, W, p1, p5, p25, p50, p75, p95, p99, finals, mean, sd: Math.sqrt(ss / Math.max(1, M - 1)), up, u0, z0, vol, drift };
}

function estimate(prices) {
  const r = [];
  for (let i = 1; i < prices.length; i++) if (prices[i] > 0 && prices[i - 1] > 0) r.push(Math.log(prices[i] / prices[i - 1]));
  if (r.length < 20) throw new Error('not enough price history');
  const mean = r.reduce((a, b) => a + b, 0) / r.length;
  const v = r.reduce((a, b) => a + (b - mean) ** 2, 0) / (r.length - 1);
  return { S0: prices[prices.length - 1], mu: (mean + v / 2) * 100, sigma: Math.sqrt(v) * 100, n: r.length };
}

/* ---------- formatting ---------- */

function money(v) {
  const a = Math.abs(v);
  const d = a >= 1000 ? 0 : a >= 1 ? 2 : a >= 0.01 ? 4 : 6;
  const s = a.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  return (v < 0 ? '−$' : '$') + s;
}
const compactFmt = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumSignificantDigits: 3 });
const compact = v => Math.abs(v) >= 1000 ? compactFmt.format(v) : money(v);
const pct = (v, d = 1) => (v * 100).toFixed(d) + '%';
const signedPct = v => (v >= 0 ? '+' : '−') + Math.abs(v * 100).toFixed(1) + '%';
const num = (v, d) => (v < 0 ? '−' : '') + Math.abs(v).toFixed(d);

/* ---------- colours from CSS (resolves light-dark()) ---------- */

const probe = document.createElement('span');
probe.style.display = 'none';
document.body.appendChild(probe);
function cssColor(name) { probe.style.color = `var(${name})`; return getComputedStyle(probe).color; }
function palette() {
  return { ink: cssColor('--ink'), grey: cssColor('--grey'), line: cssColor('--line'), red: cssColor('--red'), b90: cssColor('--b90'), b50: cssColor('--b50'), bg: cssColor('--bg') };
}

function setupCanvas(cv) {
  const r = cv.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
  cv.width = Math.max(1, Math.round(r.width * dpr));
  cv.height = Math.max(1, Math.round(r.height * dpr));
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, r.width, r.height);
  return { ctx, W: r.width, H: r.height };
}

function niceTicks(lo, hi, count) {
  const span = hi - lo; if (!(span > 0)) return [lo];
  const step0 = span / count, mag = 10 ** Math.floor(Math.log10(step0)), n = step0 / mag;
  const step = (n >= 5 ? 10 : n >= 2 ? 5 : n >= 1 ? 2 : 1) * mag;
  const out = []; for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(+v.toPrecision(12));
  return out;
}

/* ---------- main chart ---------- */

const pathCv = $('pathCanvas'), pathFig = $('pathFig'), tip = $('tip');
let geo = null;

function drawPaths() {
  const sim = state.sim; if (!sim) return;
  const { ctx, W, H } = setupCanvas(pathCv);
  const c = palette(), narrow = W < 520;
  ctx.font = `${narrow ? 12 : 13}px Archivo, Arial, sans-serif`;

  let lo = Infinity, hi = -Infinity;
  for (let t = 0; t < sim.W; t++) { lo = Math.min(lo, sim.p1[t]); hi = Math.max(hi, sim.p99[t]); }
  lo = Math.min(lo, state.params.S0); hi = Math.max(hi, state.params.S0);
  const pad = (hi - lo) * 0.06 || hi * 0.05 || 1; lo = Math.max(0, lo - pad); hi += pad;

  const yt = niceTicks(lo, hi, narrow ? 4 : 6);
  const L = Math.max(...yt.map(v => ctx.measureText(compact(v)).width)) + 14, R = 8, T = 8, Bm = 30;
  const pw = W - L - R, ph = H - T - Bm;
  const x = d => L + (d / sim.N) * pw, y = v => T + ph - ((v - lo) / (hi - lo)) * ph;
  geo = { L, R, T, Bm, pw, ph, x, y, W, H };

  // grid + y labels
  ctx.fillStyle = c.grey; ctx.strokeStyle = c.line; ctx.lineWidth = 1; ctx.textBaseline = 'middle'; ctx.textAlign = 'right';
  for (const v of yt) { const yy = Math.round(y(v)) + 0.5; ctx.beginPath(); ctx.moveTo(L, yy); ctx.lineTo(W - R, yy); ctx.stroke(); ctx.fillText(compact(v), L - 8, yy); }
  // x labels
  ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  const xt = niceTicks(0, sim.N, narrow ? 3 : 6).filter(d => Number.isInteger(d));
  for (const d of xt) {
    const label = d === 0 ? 'Today' : d === xt[xt.length - 1] ? `Day ${d}` : String(d);
    ctx.textAlign = d === 0 ? 'left' : d === xt[xt.length - 1] && x(d) > W - 40 ? 'right' : 'center';
    ctx.fillText(label, x(d), T + ph + 9);
  }
  ctx.strokeStyle = c.ink; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(L, T + ph + 1); ctx.lineTo(W - R, T + ph + 1); ctx.stroke();

  ctx.save();
  ctx.beginPath(); ctx.rect(L, T, pw * state.reveal + 1, ph); ctx.clip();

  const band = (a, b, fill) => {
    ctx.beginPath();
    for (let t = 0; t < sim.W; t++) ctx.lineTo(x(t), y(a[t]));
    for (let t = sim.W - 1; t >= 0; t--) ctx.lineTo(x(t), y(b[t]));
    ctx.closePath(); ctx.fillStyle = fill; ctx.fill();
  };
  band(sim.p5, sim.p95, c.b90);
  band(sim.p25, sim.p75, c.b50);

  const drawn = Math.min(sim.M, MAX_DRAWN);
  ctx.strokeStyle = c.ink; ctx.lineWidth = 1; ctx.globalAlpha = Math.max(0.07, Math.min(0.35, 16 / drawn));
  for (let k = 0; k < drawn; k++) {
    const base = Math.floor(k * sim.M / drawn) * sim.W;
    ctx.beginPath();
    for (let t = 0; t < sim.W; t++) ctx.lineTo(x(t), y(sim.S[base + t]));
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  ctx.setLineDash([6, 5]); ctx.strokeStyle = c.ink; ctx.lineWidth = 1.5;
  const y0 = Math.round(y(state.params.S0)) + 0.5;
  ctx.beginPath(); ctx.moveTo(L, y0); ctx.lineTo(W - R, y0); ctx.stroke(); ctx.setLineDash([]);

  ctx.strokeStyle = c.red; ctx.lineWidth = 3; ctx.lineJoin = 'round';
  ctx.beginPath(); for (let t = 0; t < sim.W; t++) ctx.lineTo(x(t), y(sim.p50[t])); ctx.stroke();
  ctx.restore();

  if (state.hoverDay != null) {
    const xx = Math.round(x(state.hoverDay)) + 0.5;
    ctx.strokeStyle = c.ink; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(xx, T); ctx.lineTo(xx, T + ph); ctx.stroke();
    ctx.fillStyle = c.red; ctx.beginPath(); ctx.arc(xx, y(sim.p50[state.hoverDay]), 4.5, 0, 7); ctx.fill();
  }

  $('drawnNote').textContent = sim.M > drawn ? `Showing ${drawn} of ${sim.M.toLocaleString('en-US')} paths` : `Showing all ${sim.M} paths`;
}

function hover(e) {
  const sim = state.sim; if (!sim || !geo) return;
  const r = pathCv.getBoundingClientRect(), mx = e.clientX - r.left;
  if (mx < geo.L - 4 || mx > geo.W - geo.R + 4) return unhover();
  const d = Math.max(0, Math.min(sim.N, Math.round(((mx - geo.L) / geo.pw) * sim.N)));
  if (d !== state.hoverDay) { state.hoverDay = d; drawPaths(); }
  tip.hidden = false;
  tip.innerHTML = `<b>${d === 0 ? 'Today' : 'Day ' + d}</b><br>95th percentile ${money(sim.p95[d])}<br>Median <b>${money(sim.p50[d])}</b><br>5th percentile ${money(sim.p5[d])}`;
  const tw = tip.offsetWidth, px = geo.x(d);
  tip.style.left = (px + 14 + tw > geo.W ? px - 14 - tw : px + 14) + 'px';
  tip.style.top = Math.max(4, Math.min(geo.H - tip.offsetHeight - 4, e.clientY - r.top - tip.offsetHeight / 2)) + 'px';
}
function unhover() { tip.hidden = true; if (state.hoverDay != null) { state.hoverDay = null; drawPaths(); } }
pathCv.addEventListener('pointermove', hover);
pathCv.addEventListener('pointerleave', unhover);

/* ---------- histogram ---------- */

const histCv = $('histCanvas');
function drawHist() {
  const sim = state.sim; if (!sim) return;
  const { ctx, W, H } = setupCanvas(histCv);
  const c = palette(), narrow = W < 520, S0 = state.params.S0;
  ctx.font = `${narrow ? 12 : 13}px Archivo, Arial, sans-serif`;
  const f = sim.finals;
  let lo = quantile(f, 0.005), hi = quantile(f, 0.995);
  if (!(hi > lo)) { lo = lo * 0.95; hi = hi * 1.05 || 1; }
  const nb = narrow ? 24 : 40, bw = (hi - lo) / nb, counts = new Array(nb).fill(0);
  for (const v of f) counts[Math.max(0, Math.min(nb - 1, Math.floor((v - lo) / bw)))]++;
  const maxC = Math.max(...counts);
  const L = 4, R = 4, T = 6, Bm = 28, pw = W - L - R, ph = H - T - Bm;
  const x = v => L + ((v - lo) / (hi - lo)) * pw;

  for (let i = 0; i < nb; i++) {
    const v0 = lo + i * bw, h = (counts[i] / maxC) * ph;
    ctx.fillStyle = v0 + bw / 2 > S0 ? c.ink : c.grey;
    ctx.globalAlpha = v0 + bw / 2 > S0 ? 1 : 0.45;
    ctx.fillRect(x(v0) + 1, T + ph - h, Math.max(1, pw / nb - 2), h);
  }
  ctx.globalAlpha = 1;
  ctx.strokeStyle = c.ink; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(L, T + ph + 1); ctx.lineTo(W - R, T + ph + 1); ctx.stroke();
  const med = quantile(f, 0.5);
  ctx.strokeStyle = c.red; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(x(med), T); ctx.lineTo(x(med), T + ph); ctx.stroke();

  ctx.fillStyle = c.grey; ctx.textBaseline = 'top';
  const ticks = niceTicks(lo, hi, narrow ? 3 : 5);
  for (const v of ticks) {
    const xx = x(v);
    ctx.textAlign = xx < 30 ? 'left' : xx > W - 30 ? 'right' : 'center';
    ctx.fillText(compact(v), xx, T + ph + 9);
  }
}

/* ---------- tables and figures ---------- */

function renderNumbers() {
  const sim = state.sim, p = state.params, N = sim.N;
  const med = quantile(sim.finals, 0.5);
  $('title').textContent = `${state.coinName} in ${N} day${N === 1 ? '' : 's'}`;
  $('kMedian').textContent = money(med);
  $('kMedianCap').textContent = `Median price on day ${N}, ${signedPct(med / p.S0 - 1)} from today`;
  $('kRange').textContent = `${compact(quantile(sim.finals, 0.05))} – ${compact(quantile(sim.finals, 0.95))}`;
  $('kUp').textContent = pct(sim.up);
  $('annVol').textContent = `≈ ${(p.sigma * Math.sqrt(365)).toFixed(1)}% a year`;

  const f = sim.finals, share = test => f.filter(test).length / f.length;
  const rows = [
    ['Starting price', money(p.S0)],
    [`Mean price on day ${N}`, money(sim.mean)],
    [`Median price on day ${N}`, money(med)],
    ['Middle 50% of paths', `${money(quantile(f, 0.25))} – ${money(quantile(f, 0.75))}`],
    ['Middle 90% of paths', `${money(quantile(f, 0.05))} – ${money(quantile(f, 0.95))}`],
    ['Standard deviation', money(sim.sd)],
    ['Lowest and highest path', `${money(f[0])} – ${money(f[f.length - 1])}`],
    ['Chance of ending above today', pct(sim.up)],
    ['Chance of losing 10% or more', pct(share(v => v <= p.S0 * 0.9))],
    ['Chance of gaining 10% or more', pct(share(v => v >= p.S0 * 1.1))],
  ];
  $('sumBody').innerHTML = rows.map(([a, b]) => `<tr><td>${a}</td><td>${b}</td></tr>`).join('');

  const S = sim.S, out = [];
  for (let i = 0; i <= N; i++) {
    if (i === 0) { out.push(`<tr><td>0</td><td>—</td><td>—</td><td>—</td><td>${money(S[0])}</td></tr>`); continue; }
    const shock = sim.vol * sim.z0[i], ch = S[i] - S[i - 1];
    out.push(`<tr><td>${i}</td><td>${sim.u0[i].toFixed(6)}</td><td>${num(shock, 6)}</td><td class="${ch < 0 ? 'dn' : ''}">${ch < 0 ? '−' : '+'}${money(Math.abs(ch))}</td><td>${money(S[i])}</td></tr>`);
  }
  $('stepBody').innerHTML = out.join('');
}

function drawAll() { drawPaths(); drawHist(); }

/* ---------- inputs ---------- */

const F = { S0: $('S0'), mu: $('mu'), sigma: $('sigma'), days: $('days'), paths: $('paths'), method: $('method'), seed: $('seed') };

function setInputs(p) {
  const s0 = p.S0 >= 1000 ? p.S0.toFixed(2) : p.S0 >= 1 ? p.S0.toFixed(4) : p.S0.toPrecision(6);
  F.S0.value = String(+s0);
  F.mu.value = String(+p.mu.toFixed(4));
  F.sigma.value = String(+p.sigma.toFixed(6));
  F.days.value = p.days; F.paths.value = p.paths; F.method.value = p.method; F.seed.value = p.seed;
}

function readInputs() {
  const p = {
    S0: parseFloat(F.S0.value), mu: parseFloat(F.mu.value), sigma: parseFloat(F.sigma.value),
    days: parseInt(F.days.value, 10), paths: parseInt(F.paths.value, 10), method: F.method.value, seed: parseInt(F.seed.value, 10),
  };
  const errs = [];
  if (!(p.S0 > 0)) errs.push('Starting price must be above zero.');
  if (!Number.isFinite(p.mu) || p.mu < -10 || p.mu > 10) errs.push('Daily drift must be between −10% and 10%.');
  if (!Number.isFinite(p.sigma) || p.sigma < 0 || p.sigma > 30) errs.push('Daily volatility must be between 0% and 30%.');
  if (!(p.days >= 1 && p.days <= 365)) errs.push('Days ahead must be a whole number from 1 to 365.');
  if (!(p.paths >= 10 && p.paths <= 5000)) errs.push('Number of paths must be from 10 to 5,000.');
  if (!Number.isInteger(p.seed)) errs.push('Random seed must be a whole number.');
  $('formErr').hidden = !errs.length;
  $('formErr').textContent = errs.join(' ');
  return errs.length ? null : p;
}

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
let animId = 0;
function run(animate) {
  const p = readInputs(); if (!p) return;
  state.params = p;
  state.sim = simulate(p);
  renderNumbers();
  cancelAnimationFrame(animId);
  if (!animate || reduceMotion.matches) { state.reveal = 1; drawAll(); return; }
  drawHist();
  const t0 = performance.now();
  const step = now => {
    const k = Math.min(1, (now - t0) / 900);
    state.reveal = 1 - (1 - k) ** 3;
    drawPaths();
    if (k < 1) animId = requestAnimationFrame(step);
  };
  animId = requestAnimationFrame(step);
}

let debounce = 0;
for (const el of Object.values(F)) el.addEventListener('input', () => { clearTimeout(debounce); debounce = setTimeout(() => run(false), 220); });
$('form').addEventListener('submit', e => { e.preventDefault(); run(true); });
$('rerun').addEventListener('click', () => { F.seed.value = 1 + Math.floor(Math.random() * 999999); run(true); });

/* ---------- live prices ---------- */

const status = $('status');
function say(msg, bad) { status.textContent = msg; status.classList.toggle('bad', !!bad); }

async function getJSON(url) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 9000);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.json();
  } finally { clearTimeout(t); }
}

async function fetchPrices(coin, days) {
  try {
    const j = await getJSON(`https://api.coingecko.com/api/v3/coins/${coin.id}/market_chart?vs_currency=usd&days=${days}&interval=daily`);
    const pts = (j.prices || []).filter(p => Number.isFinite(p[1]));
    if (pts.length < 20) throw new Error('empty response');
    return { prices: pts.map(p => p[1]), asOf: pts[pts.length - 1][0], src: 'CoinGecko', days };
  } catch (e1) {
    const n = Math.min(days, 300), end = new Date(), start = new Date(end.getTime() - n * 864e5);
    const rows = await getJSON(`https://api.exchange.coinbase.com/products/${coin.cb}/candles?granularity=86400&start=${start.toISOString()}&end=${end.toISOString()}`);
    if (!Array.isArray(rows) || rows.length < 20) throw new Error('no data from CoinGecko or Coinbase');
    rows.sort((a, b) => a[0] - b[0]);
    return { prices: rows.map(r => r[4]), asOf: rows[rows.length - 1][0] * 1000, src: 'Coinbase', days: n };
  }
}

const loadBtn = $('loadBtn');
async function loadLive() {
  const coin = COINS.find(c => c.id === $('coin').value) || COINS[0];
  const days = parseInt($('window').value, 10);
  loadBtn.disabled = true;
  say(`Loading ${coin.name} prices…`);
  try {
    const data = await fetchPrices(coin, days);
    const est = estimate(data.prices);
    const cur = readInputs() || NOTEBOOK;
    state.coinName = coin.name;
    setInputs({ S0: est.S0, mu: est.mu, sigma: est.sigma, days: cur.days === NOTEBOOK.days ? DEFAULTS_LIVE.days : cur.days, paths: cur.paths === NOTEBOOK.paths ? DEFAULTS_LIVE.paths : cur.paths, method: cur.method, seed: cur.seed });
    const when = new Date(data.asOf).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
    say(`${coin.name} at ${money(est.S0)} from ${data.src}, ${when}. Drift and volatility estimated from the last ${data.days} days of closing prices.`);
    run(true);
  } catch (err) {
    say(`Couldn’t load live prices for ${coin.name} (${err.name === 'AbortError' ? 'the request timed out' : err.message}). The chart uses the values below, which you can still edit.`, true);
  } finally { loadBtn.disabled = false; }
}

function useNotebook() {
  $('coin').value = 'bitcoin'; state.coinName = 'Bitcoin';
  setInputs(NOTEBOOK);
  say('Using the notebook’s original inputs: Bitcoin from $21,500, zero drift, 0.9658% daily volatility, 100 paths over 30 days.');
  run(true);
}

$('coin').innerHTML = COINS.map(c => `<option value="${c.id}">${c.name}</option>`).join('');
$('coin').addEventListener('change', loadLive);
$('window').addEventListener('change', loadLive);
loadBtn.addEventListener('click', loadLive);
$('nbBtn').addEventListener('click', useNotebook);

/* ---------- CSV export ---------- */

$('csvBtn').addEventListener('click', () => {
  const sim = state.sim; if (!sim) return;
  const head = ['day', ...Array.from({ length: sim.M }, (_, m) => `path_${m + 1}`)].join(',');
  const lines = [head];
  for (let t = 0; t < sim.W; t++) {
    const row = [t];
    for (let m = 0; m < sim.M; m++) row.push(+sim.S[m * sim.W + t].toPrecision(10));
    lines.push(row.join(','));
  }
  const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' }));
  const a = document.createElement('a');
  a.href = url; a.download = `stochastoshi-${state.coinName.toLowerCase()}-${sim.N}d-${sim.M}paths.csv`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
});

/* ---------- redraw on resize and theme change ---------- */

const ro = new ResizeObserver(() => drawAll());
ro.observe(pathFig); ro.observe($('histFig'));
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', drawAll);
const themeObs = new MutationObserver(drawAll);
themeObs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class'] });

/* ---------- start ---------- */

setInputs(NOTEBOOK);
run(false);
loadLive();
}
