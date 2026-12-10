// Stochastoshi page logic. The maths lives in engine.js; heavy runs go to worker.js.
{
'use strict';

const $ = id => document.getElementById(id);
const E = window.Engine;

/* ---------- constants ---------- */

// Example inputs, shown until live prices load and kept if they can't be loaded.
const EXAMPLE = { S0: 21500, mu: 0, sigma: 0.965817443, days: 30, paths: 1000, model: 'euler', seed: 2023 };
const MODEL_DEFAULTS = { nu: 4, lam: 0.02, muJ: -2, sJ: 6, alpha: 0.08, beta: 0.9 };
const MAX_DRAWN = 300;
const DAY = 864e5;

const COINS = [
  { id: 'bitcoin',  name: 'Bitcoin',  cb: 'BTC-USD' },
  { id: 'ethereum', name: 'Ethereum', cb: 'ETH-USD' },
  { id: 'solana',   name: 'Solana',   cb: 'SOL-USD' },
  { id: 'ripple',   name: 'XRP',      cb: 'XRP-USD' },
  { id: 'cardano',  name: 'Cardano',  cb: 'ADA-USD' },
  { id: 'dogecoin', name: 'Dogecoin', cb: 'DOGE-USD' },
  { id: 'litecoin', name: 'Litecoin', cb: 'LTC-USD' },
];
const MODELS = [
  ['euler', 'GBM, Euler step'],
  ['exact', 'GBM, exact log-normal step'],
  ['t', 'Fat tails (Student-t)'],
  ['jump', 'Jump diffusion (Merton)'],
  ['garch', 'Changing volatility (GARCH)'],
  ['boot', 'Historical bootstrap'],
];
const modelName = id => (MODELS.find(m => m[0] === id) || [id, id])[1];
const MODEL_INFO = {
  euler: 'The classic model: a steady trend plus random bell-curve noise, stepped forward one day at a time.',
  exact: 'The classic model solved exactly, so prices can never fall below zero.',
  t: 'Like GBM, but very big up and down days happen more often than a bell curve allows.',
  jump: 'GBM plus occasional sudden crashes or spikes.',
  garch: 'Calm and wild stretches come in runs: a big move today makes big moves tomorrow more likely.',
  boot: 'Each simulated day replays a random real day from the selected history, shifted to the drift below. It ignores the volatility input.',
};
const coinById = id => COINS.find(c => c.id === id) || COINS[0];

const state = {
  data: {},                // price history by coin id
  p: null, sim: null, cmp: null,
  reveal: 1, hover: null, view: null,
  cov: null, covKey: '', norm: null, normKey: '',
  coinB: null, targetAuto: true, lastRate: 1, fx: null, fxManual: false,
};

const F = {};
for (const id of ['coin', 'window', 'offset', 'model', 'compare', 'nu', 'lam', 'muJ', 'sJ', 'alpha', 'beta', 'g0',
  'S0', 'mu', 'sigma', 'days', 'paths', 'seed', 'currency', 'fx', 'targetIn', 'amount', 'coinB']) F[id] = $(id);

/* ---------- formatting (amounts are stored in USD and shown in the chosen currency) ---------- */

const rate = () => (curCode() === 'USD' ? 1 : parseFloat(F.fx.value));
// Currency formatting: the local symbol where it is unambiguous (€, ৳, ₹), otherwise a prefixed one (A$, CA$).
const fmtCache = {};
function curFmt(d, short) {
  const code = curCode(), key = `${code}|${d}|${short ? 1 : 0}`;
  if (fmtCache[key]) return fmtCache[key];
  const base = { style: 'currency', currency: code };
  let display = 'narrowSymbol';
  try {
    const narrow = new Intl.NumberFormat('en-US', { ...base, currencyDisplay: 'narrowSymbol' }).formatToParts(1).find(p => p.type === 'currency').value;
    if (narrow === '$' && code !== 'USD') display = 'symbol';
    fmtCache[key] = new Intl.NumberFormat('en-US', short
      ? { ...base, currencyDisplay: display, notation: 'compact', maximumSignificantDigits: 3 }
      : { ...base, currencyDisplay: display, minimumFractionDigits: d, maximumFractionDigits: d });
  } catch (err) {
    fmtCache[key] = { format: v => `${code} ${v.toLocaleString('en-US', { maximumFractionDigits: short ? 1 : d })}` };
  }
  return fmtCache[key];
}
// Amounts stay in US dollars until the chosen currency has a rate.
const curCode = () => (F.currency.value !== 'USD' && parseFloat(F.fx.value) > 0 ? F.currency.value : 'USD');
function money(usd) {
  const v = usd * rate(), a = Math.abs(v);
  const d = a >= 1000 ? 0 : a >= 1 ? 2 : a >= 0.01 ? 4 : 6;
  return (v < 0 ? '−' : '') + curFmt(d).format(a);
}
function compact(usd) {
  const v = usd * rate();
  return Math.abs(v) >= 1000 ? (v < 0 ? '−' : '') + curFmt(0, true).format(Math.abs(v)) : money(usd);
}
const signedMoney = usd => (usd >= 0 ? '+' : '−') + money(Math.abs(usd));
const pct = (v, d = 1) => (v * 100).toFixed(d) + '%';
const signedPct = (v, d = 1) => (v >= 0 ? '+' : '−') + Math.abs(v * 100).toFixed(d) + '%';
const num = (v, d) => (v < 0 ? '−' : '') + Math.abs(v).toFixed(d);
const shortDate = t => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const longDate = t => new Date(t).toLocaleDateString(undefined, { dateStyle: 'medium' });
function ordinal(n) { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); }

/* ---------- motion ---------- */

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const FULL = { path: 1, band: 1, actual: 1 };
Object.assign(state, { anim: FULL, histK: 1, covK: 1, coinK: 1, playDay: null, figs: {} });
const clamp01 = v => Math.max(0, Math.min(1, v));
const ease = k => 1 - (1 - k) ** 3;
const tweens = {};
// Calls frame(elapsed ms) every animation frame until ms have passed; the last call has elapsed >= ms.
function tween(key, ms, frame) {
  cancelAnimationFrame(tweens[key]);
  const t0 = performance.now();
  const step = now => { const t = now - t0; frame(t); if (t < ms) tweens[key] = requestAnimationFrame(step); };
  tweens[key] = requestAnimationFrame(step);
}
const stopTween = key => cancelAnimationFrame(tweens[key]);
// Counts a headline number from its previous value to the new one.
function countTo(el, key, to, fmt) {
  const from = state.figs[key]; state.figs[key] = to;
  if (from == null || !Number.isFinite(from) || from === to || reduceMotion.matches) { stopTween('n-' + key); el.textContent = fmt(to); return; }
  tween('n-' + key, 500, t => { el.textContent = fmt(from + (to - from) * ease(clamp01(t / 500))); });
}

/* ---------- background workers, with a same-thread fallback ---------- */

function runLocal(type, payload) { return type === 'cov' ? E.coverage(payload) : payload.map(p => (p ? E.simulate(p) : null)); }
function makeWorker() {
  const w = { worker: null, pending: new Map(), id: 0 };
  try {
    w.worker = new Worker('worker.js');
    w.worker.onmessage = e => {
      const h = w.pending.get(e.data.id); if (!h) return;
      w.pending.delete(e.data.id);
      e.data.ok ? h.res(e.data.out) : h.rej(new Error(e.data.error));
    };
    w.worker.onerror = ev => {
      if (ev.preventDefault) ev.preventDefault();
      w.worker = null;
      for (const [id, h] of w.pending) { w.pending.delete(id); try { h.res(runLocal(h.type, h.payload)); } catch (err) { h.rej(err); } }
    };
  } catch (err) { w.worker = null; }
  return w;
}
const workers = { sim: makeWorker(), cov: makeWorker() };
function job(type, payload) {
  const w = type === 'cov' ? workers.cov : workers.sim;
  if (!w.worker) return new Promise((res, rej) => setTimeout(() => { try { res(runLocal(type, payload)); } catch (err) { rej(err); } }, 0));
  const id = ++w.id;
  return new Promise((res, rej) => { w.pending.set(id, { res, rej, type, payload }); w.worker.postMessage({ id, type, payload }); });
}

/* ---------- colours from CSS (resolves light-dark()) ---------- */

const probe = document.createElement('span');
probe.style.display = 'none';
document.body.appendChild(probe);
function cssColor(name) { probe.style.color = `var(${name})`; return getComputedStyle(probe).color; }
function palette() {
  const o = {};
  for (const k of ['ink', 'grey', 'line', 'red', 'b90', 'b50', 'bg']) o[k] = cssColor('--' + k);
  return o;
}

function setupCanvas(cv) {
  const r = cv.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
  cv.width = Math.max(1, Math.round(r.width * dpr));
  cv.height = Math.max(1, Math.round(r.height * dpr));
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, r.width, r.height);
  ctx.font = `${r.width < 520 ? 12 : 13}px Archivo, Arial, sans-serif`;
  return { ctx, W: r.width, H: r.height, narrow: r.width < 520 };
}

function niceTicks(lo, hi, count) {
  const span = hi - lo; if (!(span > 0)) return [lo];
  const step0 = span / count, mag = 10 ** Math.floor(Math.log10(step0)), n = step0 / mag;
  const step = (n >= 5 ? 10 : n >= 2 ? 5 : n >= 1 ? 2 : 1) * mag;
  const out = []; for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(+v.toPrecision(12));
  return out;
}
const line = (ctx, pts) => { ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke(); };

/* ---------- data helpers ---------- */

const curData = () => state.data[F.coin.value] || null;
const offset = () => parseInt(F.offset.value, 10) || 0;
const endIndex = d => Math.max(1, d.prices.length - 1 - offset());
function estWindow(d) {
  const e = endIndex(d), w = parseInt(F.window.value, 10);
  return d.prices.slice(Math.max(0, e - w), e + 1);
}
const coinName = () => coinById(F.coin.value).name;

/* ---------- main chart ---------- */

const pathCv = $('pathCanvas'), tip = $('tip');
let geo = null;

function chartView() {
  const sim = state.sim, d = curData();
  if (!d) return { hist: null, actual: null, t0: null };
  const narrow = pathCv.getBoundingClientRect().width < 560;
  const e = endIndex(d), H = Math.min(e, narrow ? Math.max(10, Math.round(sim.N * 0.6)) : Math.max(sim.N, 60));
  return {
    hist: { x0: -H, prices: d.prices.slice(e - H, e + 1) },
    actual: offset() > 0 ? d.prices.slice(e, Math.min(d.prices.length, e + sim.N + 1)) : null,
    t0: d.ts[e],
  };
}

function drawPaths() {
  const sim = state.sim; if (!sim) return;
  const { ctx, W, H, narrow } = setupCanvas(pathCv);
  const c = palette(), v = chartView(), cmp = state.cmp, S0 = sim.S0;
  state.view = v;
  ctx.fillStyle = c.bg; ctx.fillRect(0, 0, W, H);

  const xmin = v.hist ? v.hist.x0 : 0, xmax = sim.N;
  let lo = S0, hi = S0;
  for (let t = 0; t < sim.W; t++) { lo = Math.min(lo, sim.p1[t]); hi = Math.max(hi, sim.p99[t]); }
  if (cmp) for (let t = 0; t < cmp.W; t++) { lo = Math.min(lo, cmp.p5[t]); hi = Math.max(hi, cmp.p95[t]); }
  for (const arr of [v.hist && v.hist.prices, v.actual]) if (arr) for (const x of arr) { lo = Math.min(lo, x); hi = Math.max(hi, x); }
  const pad = (hi - lo) * 0.06 || hi * 0.05 || 1; lo = Math.max(0, lo - pad); hi += pad;

  const yt = niceTicks(lo, hi, narrow ? 4 : 6);
  const L = Math.max(...yt.map(t => ctx.measureText(compact(t)).width)) + 14, R = 8, T = 8, Bm = 30;
  const pw = W - L - R, ph = H - T - Bm;
  const x = d => L + ((d - xmin) / (xmax - xmin)) * pw, y = val => T + ph - ((val - lo) / (hi - lo)) * ph;
  geo = { L, R, T, pw, ph, x, xmin, xmax, W, H };

  ctx.fillStyle = c.grey; ctx.strokeStyle = c.line; ctx.lineWidth = 1; ctx.textBaseline = 'middle'; ctx.textAlign = 'right';
  for (const t of yt) { const yy = Math.round(y(t)) + 0.5; line(ctx, [[L, yy], [W - R, yy]]); ctx.fillText(compact(t), L - 8, yy); }

  ctx.textBaseline = 'top';
  const xt = niceTicks(xmin, xmax, narrow ? 3 : 6).filter(Number.isInteger);
  if (!xt.includes(0)) xt.push(0);
  for (const d of xt.sort((a, b) => a - b)) {
    let label = v.t0 ? shortDate(v.t0 + d * DAY) : d === xmax ? `Day ${d}` : String(d);
    if (d === 0) label = offset() > 0 && v.t0 ? shortDate(v.t0) : 'Today';
    const xx = x(d);
    if (d !== 0 && Math.abs(xx - x(0)) < 46) continue;
    ctx.textAlign = xx < L + 30 ? 'left' : xx > W - 40 ? 'right' : 'center';
    ctx.fillStyle = d === 0 ? c.ink : c.grey;
    ctx.fillText(label, xx, T + ph + 9);
  }
  ctx.strokeStyle = c.ink; ctx.lineWidth = 2; line(ctx, [[L, T + ph + 1], [W - R, T + ph + 1]]);
  if (v.hist) { ctx.strokeStyle = c.line; ctx.lineWidth = 1; const x0 = Math.round(x(0)) + 0.5; line(ctx, [[x0, T], [x0, T + ph]]); }

  ctx.save();
  const an = state.anim, playing = state.playDay != null;
  const clipW = playing ? x(state.playDay) - x(0) : (x(xmax) - x(0)) * an.path;
  ctx.beginPath(); ctx.rect(x(0), T, clipW + 1, ph); ctx.clip();
  const band = (a, b, fill) => {
    ctx.beginPath();
    for (let t = 0; t < sim.W; t++) ctx.lineTo(x(t), y(a[t]));
    for (let t = sim.W - 1; t >= 0; t--) ctx.lineTo(x(t), y(b[t]));
    ctx.closePath(); ctx.fillStyle = fill; ctx.fill();
  };
  ctx.globalAlpha = an.band;
  band(sim.p5, sim.p95, c.b90);
  band(sim.p25, sim.p75, c.b50);
  ctx.globalAlpha = 1;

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
  const ys = Math.round(y(S0)) + 0.5; line(ctx, [[x(0), ys], [W - R, ys]]);
  if (cmp) {
    ctx.strokeStyle = c.red;
    ctx.lineWidth = 1.5; for (const arr of [cmp.p5, cmp.p95]) line(ctx, Array.from(arr, (val, t) => [x(t), y(val)]));
    ctx.lineWidth = 2.5; line(ctx, Array.from(cmp.p50, (val, t) => [x(t), y(val)]));
  }
  ctx.setLineDash([]);
  ctx.strokeStyle = c.red; ctx.lineWidth = 3; ctx.lineJoin = 'round';
  line(ctx, Array.from(sim.p50, (val, t) => [x(t), y(val)]));
  if (v.actual) {
    const n = playing ? Math.min(v.actual.length, state.playDay + 1) : Math.round(an.actual * (v.actual.length - 1)) + 1;
    if (n > 1) { ctx.strokeStyle = c.ink; ctx.lineWidth = 2.5; line(ctx, v.actual.slice(0, n).map((val, t) => [x(t), y(val)])); }
  }
  ctx.restore();

  if (v.hist) { ctx.strokeStyle = c.ink; ctx.lineWidth = 2; line(ctx, v.hist.prices.map((val, i) => [x(v.hist.x0 + i), y(val)])); }

  if (playing) {
    const xx = Math.round(x(state.playDay)) + 0.5, right = xx > W - 70;
    ctx.strokeStyle = c.red; ctx.lineWidth = 1.5; line(ctx, [[xx, T], [xx, T + ph]]);
    ctx.fillStyle = c.red; ctx.font = '700 13px Archivo, Arial, sans-serif'; ctx.textBaseline = 'top';
    ctx.textAlign = right ? 'right' : 'left'; ctx.fillText(`Day ${state.playDay}`, xx + (right ? -6 : 6), T + 2);
  }
  if (state.hover != null) {
    const d = state.hover, xx = Math.round(x(d)) + 0.5;
    ctx.strokeStyle = c.ink; ctx.lineWidth = 1; line(ctx, [[xx, T], [xx, T + ph]]);
    const val = d < 0 ? v.hist.prices[d - v.hist.x0] : sim.p50[d];
    ctx.fillStyle = d < 0 ? c.ink : c.red; ctx.beginPath(); ctx.arc(xx, y(val), 4.5, 0, 7); ctx.fill();
  }

  const items = [['med', 'Median'], ['b50', 'Middle 50%'], ['b90', 'Middle 90%'], ['now', 'Starting price']];
  if (v.hist) items.push(['real', 'Real price']);
  if (cmp) items.push(['cmp', `${modelName(cmp.model)}: median and 90% band`]);
  $('legend').innerHTML = items.map(([k, t]) => `<span><i class="sw ${k}"></i>${t}</span>`).join('') +
    `<span>${sim.M > drawn ? `Showing ${drawn} of ${sim.M.toLocaleString('en-US')} paths` : `Showing all ${sim.M} paths`}</span>`;
}

function hover(e) {
  const sim = state.sim, v = state.view; if (!sim || !geo || state.playDay != null) return;
  const r = pathCv.getBoundingClientRect(), mx = e.clientX - r.left;
  if (mx < geo.L - 4 || mx > geo.W - geo.R + 4) return unhover();
  const d = Math.max(geo.xmin, Math.min(geo.xmax, Math.round(geo.xmin + ((mx - geo.L) / geo.pw) * (geo.xmax - geo.xmin))));
  if (d !== state.hover) { state.hover = d; drawPaths(); }
  const when = v.t0 ? longDate(v.t0 + d * DAY) : d === 0 ? 'Today' : `Day ${d}`;
  let html = `<b>${when}</b>`;
  if (d < 0) html += `<br>Real price <b>${money(v.hist.prices[d - v.hist.x0])}</b>`;
  else {
    if (v.actual && d < v.actual.length) html += `<br>Real price <b>${money(v.actual[d])}</b>`;
    html += `<br>95th percentile ${money(sim.p95[d])}<br>Median <b>${money(sim.p50[d])}</b><br>5th percentile ${money(sim.p5[d])}`;
    if (state.cmp) html += `<br>${modelName(state.cmp.model)} median ${money(state.cmp.p50[d])}`;
  }
  tip.hidden = false; tip.innerHTML = html;
  const tw = tip.offsetWidth, px = geo.x(d);
  tip.style.left = (px + 14 + tw > geo.W ? Math.max(0, px - 14 - tw) : px + 14) + 'px';
  tip.style.top = Math.max(4, Math.min(geo.H - tip.offsetHeight - 4, e.clientY - r.top - tip.offsetHeight / 2)) + 'px';
}
function unhover() { tip.hidden = true; if (state.hover != null) { state.hover = null; drawPaths(); } }
pathCv.addEventListener('pointermove', hover);
pathCv.addEventListener('pointerleave', unhover);

/* ---------- end-price histogram ---------- */

const targetUSD = () => (parseFloat(F.targetIn.value) || 0) / rate();
const amountUSD = () => (parseFloat(F.amount.value) || 0) / rate();

// col: prices on one day while playing day by day; otherwise the end prices.
function drawHist(col) {
  const sim = state.sim; if (!sim) return;
  const { ctx, W, H, narrow } = setupCanvas($('histCanvas'));
  const c = palette(), S0 = sim.S0, f = sim.finals;
  let lo = E.quantile(f, 0.005), hi = E.quantile(f, 0.995);
  if (!(hi > lo)) { lo *= 0.95; hi = hi * 1.05 || 1; }
  const nb = narrow ? 24 : 40, bw = (hi - lo) / nb, counts = new Array(nb).fill(0);
  for (const val of col || f) counts[Math.max(0, Math.min(nb - 1, Math.floor((val - lo) / bw)))]++;
  const maxC = Math.max(...counts);
  const L = 4, R = 4, T = 6, Bm = 28, pw = W - L - R, ph = H - T - Bm;
  const x = val => L + ((val - lo) / (hi - lo)) * pw;
  for (let i = 0; i < nb; i++) {
    const v0 = lo + i * bw, h = (counts[i] / maxC) * ph * state.histK, above = v0 + bw / 2 > S0;
    ctx.fillStyle = above ? c.ink : c.grey; ctx.globalAlpha = above ? 1 : 0.45;
    ctx.fillRect(x(v0) + 1, T + ph - h, Math.max(1, pw / nb - 2), h);
  }
  ctx.globalAlpha = 1;
  ctx.strokeStyle = c.ink; ctx.lineWidth = 2; line(ctx, [[L, T + ph + 1], [W - R, T + ph + 1]]);
  const tg = targetUSD();
  if (tg > lo && tg < hi) { ctx.setLineDash([6, 5]); ctx.lineWidth = 1.5; line(ctx, [[x(tg), T], [x(tg), T + ph]]); ctx.setLineDash([]); }
  ctx.strokeStyle = c.red; ctx.lineWidth = 3; const xm = x(col ? sim.p50[state.playDay] : E.quantile(f, 0.5)); line(ctx, [[xm, T], [xm, T + ph]]);
  ctx.fillStyle = c.grey; ctx.textBaseline = 'top';
  for (const t of niceTicks(lo, hi, narrow ? 3 : 5)) {
    const xx = x(t);
    ctx.textAlign = xx < 30 ? 'left' : xx > W - 30 ? 'right' : 'center';
    ctx.fillText(compact(t), xx, T + ph + 9);
  }
}

/* ---------- numbers and tables ---------- */

function riskOf(sim) {
  const f = sim.finals, S0 = sim.S0, M = f.length, k = Math.max(1, Math.floor(M * 0.05));
  let tail = 0; for (let i = 0; i < k; i++) tail += f[i] / S0 - 1;
  return {
    var95: -(E.quantile(f, 0.05) / S0 - 1), es95: -(tail / k),
    mddMed: E.quantile(sim.mdd, 0.5), mdd95: E.quantile(sim.mdd, 0.95),
    share: test => { let n = 0; for (const v of f) if (test(v)) n++; return n / M; },
  };
}

// Fill a two- or three-column table; b is the comparison model's rows, if any.
function fillTable(tbody, thead, a, b, names) {
  if (thead) thead.innerHTML = b ? `<tr><th></th><th>${names[0]}</th><th>${names[1]}</th></tr>` : '';
  $(tbody).innerHTML = a.map(([label, val], i) => `<tr><td>${label}</td><td>${val}</td>${b ? `<td>${b[i][1]}</td>` : ''}</tr>`).join('');
}

function summaryRows(sim) {
  const f = sim.finals, S0 = sim.S0, N = sim.N, q = x => E.quantile(f, x), r = riskOf(sim), short = !!state.cmp;
  const rng = (a, b) => short ? `${compact(a)} – ${compact(b)}` : `${money(a)} – ${money(b)}`;
  return [
    ['Starting price', money(S0)],
    [`Mean price on day ${N}`, money(sim.mean)],
    [`Median price on day ${N}`, money(q(0.5))],
    ['Middle 50% of paths', rng(q(0.25), q(0.75))],
    ['Middle 90% of paths', rng(q(0.05), q(0.95))],
    ['Standard deviation', money(sim.sd)],
    ['Lowest and highest path', rng(f[0], f[f.length - 1])],
    ['Chance of ending above the start', pct(sim.up)],
    ['Chance of losing 10% or more', pct(r.share(v => v <= S0 * 0.9))],
    ['Chance of gaining 10% or more', pct(r.share(v => v >= S0 * 1.1))],
    ['Value at risk, 95%', `−${pct(r.var95)}`],
    ['Expected shortfall, 95%', `−${pct(r.es95)}`],
    ['Typical biggest drop on the way', `−${pct(r.mddMed)}`],
  ];
}

function targetRows(sim) {
  const tg = targetUSD(), S0 = sim.S0, N = sim.N;
  if (!(tg > 0)) return [['Enter a target price to see the odds', '—']];
  const upT = tg >= S0, M = sim.M;
  let touch = 0; for (let m = 0; m < M; m++) if (upT ? sim.pmax[m] >= tg : sim.pmin[m] <= tg) touch++;
  let end = 0; for (const v of sim.finals) if (upT ? v >= tg : v <= tg) end++;
  return [
    [`Target versus the start`, signedPct(tg / S0 - 1)],
    [`Chance of ${upT ? 'reaching' : 'falling to'} ${money(tg)} at any time in ${N} days`, pct(touch / M)],
    [`Chance of being ${upT ? 'at or above' : 'at or below'} it on day ${N}`, pct(end / M)],
  ];
}

function investRows(sim) {
  const A = amountUSD(), S0 = sim.S0, f = sim.finals, q = x => E.quantile(f, x), r = riskOf(sim), N = sim.N;
  if (!(A > 0)) return [['Enter an amount to see what it could become', '—']];
  return [
    [`Median value on day ${N}`, money(A * q(0.5) / S0)],
    ['Median profit or loss', signedMoney(A * (q(0.5) / S0 - 1))],
    ['Chance of losing money', pct(r.share(v => v < S0))],
    ['Value at risk, 95%', `−${money(A * r.var95)}`],
    ['Expected shortfall, 95%', `−${money(A * r.es95)}`],
    ['Gain in the best 5% of paths, at least', signedMoney(A * (q(0.95) / S0 - 1))],
    ['Typical biggest drop on the way', `−${money(A * r.mddMed)}`],
    ['Biggest drop, 1 path in 20', `−${money(A * r.mdd95)}`],
  ];
}

function renderNumbers(fresh) {
  const sim = state.sim, p = state.p, N = sim.N, v = chartView();
  const med = E.quantile(sim.finals, 0.5);
  $('title').textContent = offset() > 0 && v.t0 ? `${coinName()} from ${longDate(v.t0)}, ${N} days` : `${coinName()} in ${N} day${N === 1 ? '' : 's'}`;
  countTo($('kMedian'), 'med', med, money);
  $('kMedianCap').textContent = `Median price on day ${N}, ${signedPct(med / sim.S0 - 1)} from the start`;
  $('kRange').textContent = `${compact(E.quantile(sim.finals, 0.05))} – ${compact(E.quantile(sim.finals, 0.95))}`;
  countTo($('kUp'), 'up', sim.up, v => pct(v));
  $('annVol').textContent = `≈ ${(p.sigma * Math.sqrt(365)).toFixed(1)}% a year`;
  $('lamHint').textContent = `About ${Math.round((parseFloat(F.lam.value) || 0) * 365)} jumps a year`;
  const ab = (parseFloat(F.alpha.value) || 0) + (parseFloat(F.beta.value) || 0);
  $('halfLife').textContent = ab > 0 && ab < 1 ? `A shock fades by half in about ${Math.max(1, Math.round(Math.log(0.5) / Math.log(ab)))} days` : '';

  const bt = $('btNote');
  if (v.actual) {
    if (v.actual.length > N) {
      const af = v.actual[N];
      let below = 0; for (const x of sim.finals) if (x < af) below++;
      const rank = Math.max(1, Math.min(99, Math.round(below / sim.M * 100)));
      const inside = af >= sim.p5[N] && af <= sim.p95[N];
      bt.innerHTML = `Started ${longDate(v.t0)} at ${money(sim.S0)}. After ${N} days the real price was <b>${money(af)}</b> (${signedPct(af / sim.S0 - 1)}), the ${ordinal(rank)} percentile of the simulated paths, <b>${inside ? 'inside' : 'outside'}</b> the 90% band.`;
    } else {
      bt.textContent = `Started ${longDate(v.t0)}. ${v.actual.length - 1} of the ${N} days have happened so far; the real price is drawn in black.`;
    }
    bt.hidden = false;
    if (fresh && !reduceMotion.matches) { bt.classList.add('pending'); setTimeout(() => bt.classList.remove('pending'), 1650); }
  } else bt.hidden = true;

  const names = [modelName(sim.model), state.cmp && modelName(state.cmp.model)];
  fillTable('sumBody', $('sumHead'), summaryRows(sim), state.cmp && summaryRows(state.cmp), names);
  renderTargetTables();
}

function renderTargetTables() {
  const sim = state.sim; if (!sim) return;
  if (state.targetAuto) {
    const t = sim.S0 * 1.2 * rate();
    F.targetIn.value = String(+t.toPrecision(t >= 100 ? 3 : 4));
  }
  $('targetLbl').textContent = `Target price, ${curCode()}`;
  $('amountLbl').textContent = `Amount invested, ${curCode()}`;
  const names = [modelName(sim.model), state.cmp && modelName(state.cmp.model)];
  fillTable('targetBody', null, targetRows(sim), state.cmp && targetRows(state.cmp), names);
  fillTable('investBody', null, investRows(sim), state.cmp && investRows(state.cmp), names);
}

function renderSteps() {
  const sim = state.sim, S = sim.S, v = chartView(), out = [];
  for (let i = 0; i <= sim.N; i++) {
    const date = v.t0 ? shortDate(v.t0 + i * DAY) : '—';
    if (i === 0) { out.push(`<tr><td>0</td><td>${date}</td><td>—</td><td>—</td><td>—</td><td>${money(S[0])}</td></tr>`); continue; }
    const ch = S[i] - S[i - 1];
    out.push(`<tr><td>${i}</td><td>${date}</td><td>${Number.isNaN(sim.u0[i]) ? '—' : sim.u0[i].toFixed(6)}</td><td>${num(sim.z0[i], 4)}</td><td class="${ch < 0 ? 'dn' : ''}">${signedMoney(ch)}</td><td>${money(S[i])}</td></tr>`);
  }
  $('stepBody').innerHTML = out.join('');
}

/* ---------- track record (rolling backtests) ---------- */

let covTimer = 0, covSeq = 0;
function scheduleCoverage() { clearTimeout(covTimer); covTimer = setTimeout(runCoverage, 350); }

async function runCoverage() {
  const d = curData(), p = state.p;
  if (!d || !p) { state.cov = null; state.covKey = ''; $('scores').innerHTML = '<p class="empty">Load live prices to test the model on past data.</p>'; drawCov(); return; }
  const cm = F.compare.value, models = [p.model];
  if (cm !== 'none' && cm !== p.model) models.push(cm);
  const key = [d.coin, d.prices.length, d.ts[d.ts.length - 1], F.window.value, p.days, models.join(','), p.seed].join('|');
  if (key === state.covKey) return;
  state.covKey = key;
  const seq = ++covSeq;
  $('scores').innerHTML = '<p class="empty">Running backtests…</p>';
  try {
    const out = await job('cov', { prices: d.prices, ts: d.ts, estWin: Math.min(parseInt(F.window.value, 10), 120), N: p.days, paths: 400, seed: p.seed, models });
    if (seq !== covSeq) return;
    state.cov = out.ok ? { ...out, models } : null;
    if (!out.ok) {
      const maxN = Math.max(1, d.prices.length - 1 - 86);
      $('scores').innerHTML = `<p class="empty">${out.reason === 'horizon'
        ? `A ${p.days}-day horizon leaves too little history to test. With ${d.prices.length} days of prices, try ${maxN} days ahead or fewer.`
        : 'Not enough price history to run backtests.'}</p>`;
    } else renderScores();
    if (out.ok && !reduceMotion.matches) tween('cov', 1100, t => { state.covK = clamp01(t / 1000); drawCov(); });
    else { state.covK = 1; drawCov(); }
  } catch (err) {
    if (seq === covSeq) $('scores').innerHTML = `<p class="empty">Backtests failed: ${err.message}</p>`;
  }
}

function renderScores() {
  const cov = state.cov, main = cov.res[cov.models[0]], rows = main.rows;
  const block = (r, name, big) => `
    <div class="num"><div class="${big ? 'mid' : 'mid'}${r.in90 < 0.8 ? ' bad' : ''}">${pct(r.in90, 0)}</div><div class="cap">${name}: real outcomes inside the 90% band, target 90%</div></div>
    <div class="num"><div class="mid">${pct(r.in50, 0)}</div><div class="cap">${name}: inside the middle 50%, target 50%</div></div>`;
  let html = block(main, modelName(cov.models[0]), true);
  if (cov.models[1]) html += block(cov.res[cov.models[1]], modelName(cov.models[1]), false);
  html += `<p class="cap">${cov.n} backtests from ${longDate(rows[0].t)} to ${longDate(rows[rows.length - 1].t)}, each fitted on the ${cov.estWin} days before it and run for ${state.p.days} days. The chart shows ${modelName(cov.models[0])}.</p>`;
  $('scores').innerHTML = html;
}

function drawCov() {
  const { ctx, W, H, narrow } = setupCanvas($('covCanvas'));
  const cov = state.cov; if (!cov) return;
  const c = palette(), rows = cov.res[cov.models[0]].rows;
  let lo = 0, hi = 0;
  for (const r of rows) { lo = Math.min(lo, r.q5, r.actual); hi = Math.max(hi, r.q95, r.actual); }
  const pad = (hi - lo) * 0.06; lo -= pad; hi += pad;
  const yt = niceTicks(lo, hi, narrow ? 4 : 6);
  const L = Math.max(...yt.map(t => ctx.measureText(signedPct(t, 0)).width)) + 14, R = 10, T = 8, Bm = 30, pw = W - L - R, ph = H - T - Bm;
  const t0 = rows[0].t, t1 = rows[rows.length - 1].t, span = Math.max(1, t1 - t0);
  const x = t => L + 6 + ((t - t0) / span) * (pw - 12), y = v => T + ph - ((v - lo) / (hi - lo)) * ph;
  ctx.fillStyle = c.grey; ctx.strokeStyle = c.line; ctx.lineWidth = 1; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
  for (const t of yt) { const yy = Math.round(y(t)) + 0.5; line(ctx, [[L, yy], [W - R, yy]]); ctx.fillText(signedPct(t, 0), L - 8, yy); }
  ctx.strokeStyle = c.ink; ctx.setLineDash([5, 4]); line(ctx, [[L, y(0)], [W - R, y(0)]]); ctx.setLineDash([]);
  const bw = Math.max(2, Math.min(14, (pw / rows.length) * 0.6));
  for (const r of rows.slice(0, Math.ceil(state.covK * rows.length))) {
    const xx = x(r.t);
    ctx.fillStyle = c.b90; ctx.fillRect(xx - bw / 2, y(r.q95), bw, y(r.q5) - y(r.q95));
    ctx.fillStyle = c.b50; ctx.fillRect(xx - bw / 2, y(r.q75), bw, y(r.q25) - y(r.q75));
    const out = r.actual < r.q5 || r.actual > r.q95;
    ctx.fillStyle = out ? c.red : c.ink; ctx.beginPath(); ctx.arc(xx, y(r.actual), out ? 4 : 3.2, 0, 7); ctx.fill();
  }
  ctx.fillStyle = c.grey; ctx.textBaseline = 'top';
  const n = narrow ? 3 : 5;
  for (let i = 0; i < n; i++) {
    const t = t0 + (span * i) / (n - 1), xx = x(t);
    ctx.textAlign = i === 0 ? 'left' : i === n - 1 ? 'right' : 'center';
    ctx.fillText(shortDate(t), xx, T + ph + 9);
  }
  ctx.strokeStyle = c.ink; ctx.lineWidth = 2; line(ctx, [[L, T + ph + 1], [W - R, T + ph + 1]]);
}

/* ---------- are returns normal? ---------- */

function renderNormal() {
  const d = curData();
  if (!d) {
    state.norm = null; state.normKey = '';
    $('normBody').innerHTML = '<tr><td class="empty">Load live prices to see the coin’s real returns.</td></tr>';
    drawNormal(); return;
  }
  const key = [d.coin, d.prices.length, d.ts[d.ts.length - 1], F.window.value, offset()].join('|');
  if (key === state.normKey) return;
  state.normKey = key;
  const prices = estWindow(d), r = E.logReturns(prices), m = E.moments(r), est = E.estimate(prices);
  const sorted = Float64Array.from(r).sort();
  const beyond = r.filter(x => Math.abs(x - m.mean) > 3 * m.sd).length;
  const jb = m.n / 6 * (m.skew ** 2 + m.exkurt ** 2 / 4), pval = Math.exp(-jb / 2);
  state.norm = { r: sorted, m };
  const rows = [
    ['Daily returns used', `${m.n}, ${longDate(d.ts[endIndex(d) - m.n])} to ${longDate(d.ts[endIndex(d)])}`],
    ['Average daily return', signedPct(m.mean, 3)],
    ['Daily volatility', pct(m.sd, 2)],
    ['Skew (normal: 0)', num(m.skew, 2)],
    ['Excess kurtosis (normal: 0)', num(m.exkurt, 2)],
    ['Days beyond 3σ', `${beyond}, normal expects ${(m.n * 0.0027).toFixed(1)}`],
    ['Biggest one-day fall', signedPct(Math.exp(sorted[0]) - 1)],
    ['Biggest one-day rise', signedPct(Math.exp(sorted[sorted.length - 1]) - 1)],
    ['Fitted tail thickness ν', est.nu.toFixed(1)],
    ['Jarque–Bera test', pval < 0.001 ? 'Normal ruled out (p < 0.001)' : pval < 0.05 ? `Normal ruled out (p = ${pval.toFixed(3)})` : `Can’t rule out normal (p = ${pval.toFixed(2)})`],
  ];
  $('normBody').innerHTML = rows.map(([a, b]) => `<tr><td>${a}</td><td>${b}</td></tr>`).join('');
  drawNormal();
}

function drawNormal() {
  const h = setupCanvas($('retCanvas')), q = setupCanvas($('qqCanvas'));
  const n = state.norm; if (!n) return;
  const c = palette(), r = n.r, m = n.m;

  { // histogram with normal density
    const { ctx, W, H, narrow } = h;
    const lo = r[0], hi = r[r.length - 1], nb = narrow ? 24 : 36, bw = (hi - lo) / nb, counts = new Array(nb).fill(0);
    for (const x of r) counts[Math.min(nb - 1, Math.floor((x - lo) / bw))]++;
    const dens = counts.map(k => k / (r.length * bw));
    const pdf = x => Math.exp(-0.5 * ((x - m.mean) / m.sd) ** 2) / (m.sd * Math.sqrt(2 * Math.PI));
    const top = Math.max(...dens, pdf(m.mean)) * 1.05;
    const L = 4, R = 4, T = 6, Bm = 28, pw = W - L - R, ph = H - T - Bm;
    const x = v => L + ((v - lo) / (hi - lo)) * pw, y = v => T + ph - (v / top) * ph;
    ctx.fillStyle = c.ink; ctx.globalAlpha = 0.75;
    dens.forEach((v, i) => ctx.fillRect(x(lo + i * bw) + 1, y(v), Math.max(1, pw / nb - 2), T + ph - y(v)));
    ctx.globalAlpha = 1;
    ctx.strokeStyle = c.red; ctx.lineWidth = 2.5;
    const pts = []; for (let i = 0; i <= 120; i++) { const v = lo + (hi - lo) * i / 120; pts.push([x(v), y(pdf(v))]); }
    line(ctx, pts);
    ctx.strokeStyle = c.ink; ctx.lineWidth = 2; line(ctx, [[L, T + ph + 1], [W - R, T + ph + 1]]);
    ctx.fillStyle = c.grey; ctx.textBaseline = 'top';
    for (const t of niceTicks(lo, hi, narrow ? 3 : 4)) { const xx = x(t); ctx.textAlign = xx < 24 ? 'left' : xx > W - 24 ? 'right' : 'center'; ctx.fillText(signedPct(t, 0), xx, T + ph + 9); }
    ctx.textAlign = 'right'; ctx.fillStyle = c.red; ctx.textBaseline = 'top'; ctx.fillText('Normal curve', W - R, T);
  }
  { // Q-Q plot
    const { ctx, W, H, narrow } = q;
    const k = r.length, th = Array.from({ length: k }, (_, i) => m.mean + m.sd * E.normInv((i + 0.5) / k));
    const lo = Math.min(r[0], th[0]), hi = Math.max(r[k - 1], th[k - 1]);
    const yt = niceTicks(lo, hi, narrow ? 4 : 5);
    const L = Math.max(...yt.map(t => ctx.measureText(signedPct(t, 0)).width)) + 12, R = 8, T = 8, Bm = 30, pw = W - L - R, ph = H - T - Bm;
    const x = v => L + ((v - lo) / (hi - lo)) * pw, y = v => T + ph - ((v - lo) / (hi - lo)) * ph;
    ctx.fillStyle = c.grey; ctx.strokeStyle = c.line; ctx.lineWidth = 1; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    for (const t of yt) { const yy = Math.round(y(t)) + 0.5; line(ctx, [[L, yy], [W - R, yy]]); ctx.fillText(signedPct(t, 0), L - 6, yy); }
    ctx.textBaseline = 'top';
    for (const t of yt) { const xx = x(t); ctx.textAlign = xx > W - 24 ? 'right' : 'center'; ctx.fillText(signedPct(t, 0), xx, T + ph + 9); }
    ctx.strokeStyle = c.red; ctx.lineWidth = 2; line(ctx, [[x(lo), y(lo)], [x(hi), y(hi)]]);
    ctx.fillStyle = c.ink;
    for (let i = 0; i < k; i++) { ctx.beginPath(); ctx.arc(x(th[i]), y(r[i]), 2.4, 0, 7); ctx.fill(); }
    ctx.strokeStyle = c.ink; ctx.lineWidth = 2; line(ctx, [[L, T + ph + 1], [W - R, T + ph + 1]]);
    ctx.fillStyle = c.grey; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    ctx.fillText('Real returns ↑   Normal ↔', L + 6, T + 2);
  }
}

/* ---------- compare coins ---------- */

let coinSeq = 0;
async function runCoinCompare(fromButton) {
  const a = coinById(F.coin.value), b = coinById(F.coinB.value), errEl = $('coinErr');
  errEl.hidden = true;
  if (a.id === b.id) { errEl.textContent = `Pick a coin other than ${a.name} to compare.`; errEl.hidden = false; return; }
  const base = state.p; if (!base) return;
  const seq = ++coinSeq, btn = $('coinBtn');
  if (fromButton) btn.disabled = true;
  try {
    const [da, db] = await Promise.all([getData(a), getData(b)]);
    const w = parseInt(F.window.value, 10);
    const mk = d => { const est = E.estimate(d.prices.slice(-w - 1)); return { ...est, days: base.days, paths: Math.min(base.paths, 2000), seed: base.seed, model: base.model, boot: est.r }; };
    const out = await job('sim', [mk(da), mk(db)]);
    if (seq !== coinSeq) return;
    state.coinB = { a, b, sa: out[0], sb: out[1] };
    $('coinOut').hidden = false;
    renderCoinTable();
    if (fromButton && !reduceMotion.matches) tween('coin', 800, t => { state.coinK = ease(clamp01(t / 800)); drawCoin(); });
    else { state.coinK = 1; drawCoin(); }
  } catch (err) {
    errEl.textContent = `Couldn’t compare: ${err.name === 'AbortError' ? 'the price request timed out' : err.message}. Try again in a minute.`;
    errEl.hidden = false;
  } finally { btn.disabled = false; }
}

function renderCoinTable() {
  const cb = state.coinB; if (!cb) return;
  const row = (coin, s) => {
    const f = s.finals, q = x => E.quantile(f, x) / s.S0 - 1, r = riskOf(s);
    const vol = E.moments(Array.from(state.data[coin.id].prices.slice(-parseInt(F.window.value, 10) - 1)).map((v, i, a) => (i ? Math.log(v / a[i - 1]) : 0)).slice(1)).sd;
    return `<tr><td>${coin.name}</td><td>${money(s.S0)}</td><td>${signedPct(q(0.5))}</td><td>${signedPct(q(0.05), 0)} to ${signedPct(q(0.95), 0)}</td><td>${pct(s.up)}</td><td>${pct(vol, 2)}</td><td>−${pct(r.var95)}</td></tr>`;
  };
  $('coinTable').innerHTML = `<thead><tr><th>Coin</th><th>Price now</th><th>Median change</th><th>Middle 90%</th><th>Chance up</th><th>Daily volatility</th><th>Value at risk, 95%</th></tr></thead><tbody>${row(cb.a, cb.sa)}${row(cb.b, cb.sb)}</tbody>`;
  $('coinLegend').innerHTML = `<span><i class="sw real"></i>${cb.a.name} median</span><span><i class="sw b90"></i>${cb.a.name} middle 90%</span><span><i class="sw med"></i>${cb.b.name} median</span><span><i class="sw cmp"></i>${cb.b.name} middle 90%</span>`;
}

function drawCoin() {
  const cb = state.coinB; if (!cb || $('coinOut').hidden) return;
  const { ctx, W, H, narrow } = setupCanvas($('coinCanvas'));
  const c = palette(), A = cb.sa, Bs = cb.sb, N = A.N;
  const rel = (s, arr) => Array.from(arr, v => v / s.S0 - 1);
  let lo = 0, hi = 0;
  for (const s of [A, Bs]) for (let t = 0; t < s.W; t++) { lo = Math.min(lo, s.p5[t] / s.S0 - 1); hi = Math.max(hi, s.p95[t] / s.S0 - 1); }
  const pad = (hi - lo) * 0.06; lo -= pad; hi += pad;
  const yt = niceTicks(lo, hi, narrow ? 4 : 6);
  const L = Math.max(...yt.map(t => ctx.measureText(signedPct(t, 0)).width)) + 12, R = 8, T = 8, Bm = 30, pw = W - L - R, ph = H - T - Bm;
  const x = d => L + (d / N) * pw, y = v => T + ph - ((v - lo) / (hi - lo)) * ph;
  ctx.fillStyle = c.grey; ctx.strokeStyle = c.line; ctx.lineWidth = 1; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
  for (const t of yt) { const yy = Math.round(y(t)) + 0.5; line(ctx, [[L, yy], [W - R, yy]]); ctx.fillText(signedPct(t, 0), L - 6, yy); }
  ctx.save(); ctx.beginPath(); ctx.rect(L, 0, pw * state.coinK + 1, H); ctx.clip();
  ctx.beginPath();
  for (let t = 0; t < A.W; t++) ctx.lineTo(x(t), y(A.p5[t] / A.S0 - 1));
  for (let t = A.W - 1; t >= 0; t--) ctx.lineTo(x(t), y(A.p95[t] / A.S0 - 1));
  ctx.closePath(); ctx.fillStyle = c.b90; ctx.fill();
  ctx.strokeStyle = c.ink; ctx.lineWidth = 2.5; line(ctx, rel(A, A.p50).map((v, t) => [x(t), y(v)]));
  ctx.strokeStyle = c.red; ctx.setLineDash([6, 5]); ctx.lineWidth = 1.5;
  for (const arr of [Bs.p5, Bs.p95]) line(ctx, rel(Bs, arr).map((v, t) => [x(t), y(v)]));
  ctx.setLineDash([]); ctx.lineWidth = 2.5; line(ctx, rel(Bs, Bs.p50).map((v, t) => [x(t), y(v)]));
  ctx.restore();
  ctx.strokeStyle = c.ink; ctx.lineWidth = 2; line(ctx, [[L, T + ph + 1], [W - R, T + ph + 1]]);
  ctx.fillStyle = c.grey; ctx.textBaseline = 'top';
  for (const d of niceTicks(0, N, narrow ? 3 : 5).filter(Number.isInteger)) {
    const xx = x(d); ctx.textAlign = d === 0 ? 'left' : xx > W - 40 ? 'right' : 'center';
    ctx.fillText(d === 0 ? 'Today' : d === N ? `Day ${d}` : String(d), xx, T + ph + 9);
  }
}

function drawAll() { drawPaths(); drawHist(); drawCov(); drawNormal(); drawCoin(); }

/* ---------- inputs ---------- */

const fixed = (v, d) => String(+(+v).toFixed(d));
function setInputs(p) {
  if (p.S0 != null) F.S0.value = String(+(p.S0 >= 1000 ? p.S0.toFixed(2) : p.S0 >= 1 ? p.S0.toFixed(4) : p.S0.toPrecision(6)));
  if (p.mu != null) F.mu.value = fixed(p.mu, 4);
  if (p.sigma != null) F.sigma.value = fixed(p.sigma, 6);
  if (p.nu != null) F.nu.value = fixed(p.nu, 1);
  if (p.lam != null) F.lam.value = fixed(p.lam, 4);
  if (p.muJ != null) F.muJ.value = fixed(p.muJ, 3);
  if (p.sJ != null) F.sJ.value = fixed(p.sJ, 3);
  if (p.alpha != null) F.alpha.value = fixed(p.alpha, 2);
  if (p.beta != null) F.beta.value = fixed(p.beta, 2);
  if (p.g0 != null) F.g0.value = fixed(p.g0, 4);
  for (const k of ['days', 'paths', 'seed', 'model']) if (p[k] != null) F[k].value = p[k];
}

function updateModelFields() {
  const m = F.model.value, cm = F.compare.value;
  $('modelHint').innerHTML = `<b>${modelName(m)}:</b> ${MODEL_INFO[m]}` +
    (cm !== 'none' && cm !== m ? `<span>Compared with ${modelName(cm)}: ${MODEL_INFO[cm]}</span>` : '');
  const used = new Set([F.model.value, F.compare.value]);
  document.querySelectorAll('[data-for]').forEach(el => { el.hidden = !used.has(el.dataset.for); });
  const hasData = !!curData();
  for (const sel of [F.model, F.compare]) { const o = sel.querySelector('option[value=boot]'); if (o) o.disabled = !hasData; }
}

function readInputs() {
  const n = id => parseFloat(F[id].value);
  const p = {
    S0: n('S0'), mu: n('mu'), sigma: n('sigma'), days: parseInt(F.days.value, 10), paths: parseInt(F.paths.value, 10),
    seed: parseInt(F.seed.value, 10), model: F.model.value,
    nu: n('nu'), lam: n('lam'), muJ: n('muJ'), sJ: n('sJ'), alpha: n('alpha'), beta: n('beta'), g0: n('g0'),
  };
  const used = new Set([p.model, F.compare.value]), errs = [];
  if (!(p.S0 > 0)) errs.push('Starting price must be above zero.');
  if (!Number.isFinite(p.mu) || p.mu < -10 || p.mu > 10) errs.push('Daily drift must be between −10% and 10%.');
  if (!Number.isFinite(p.sigma) || p.sigma < 0 || p.sigma > 30) errs.push('Daily volatility must be between 0% and 30%.');
  if (!(p.days >= 1 && p.days <= 365)) errs.push('Days ahead must be a whole number from 1 to 365.');
  if (!(p.paths >= 10 && p.paths <= 5000)) errs.push('Number of paths must be from 10 to 5,000.');
  if (!Number.isInteger(p.seed)) errs.push('Random seed must be a whole number.');
  if (used.has('t') && !(p.nu > 2 && p.nu <= 100)) errs.push('Tail thickness ν must be above 2 and at most 100.');
  if (used.has('jump') && (!(p.lam >= 0 && p.lam <= 1) || !Number.isFinite(p.muJ) || !(p.sJ >= 0 && p.sJ <= 50))) errs.push('Jumps per day must be 0 to 1, and jump spread 0% to 50%.');
  if (used.has('garch') && (!(p.alpha >= 0) || !(p.beta >= 0) || !(p.alpha + p.beta < 1) || !(p.g0 > 0 && p.g0 <= 30))) errs.push('GARCH needs α and β of at least 0 with α + β below 1, and a current volatility from 0% to 30%.');
  const d = curData();
  if (used.has('boot') && !d) errs.push('Historical bootstrap needs live prices. Load them first or pick another model.');
  if (d) p.boot = Float64Array.from(E.logReturns(estWindow(d)));
  $('formErr').hidden = !errs.length;
  $('formErr').textContent = errs.join(' ');
  return errs.length ? null : p;
}

let runSeq = 0;
async function run(animate) {
  updateModelFields();
  const p = readInputs(); if (!p) return;
  const seq = ++runSeq;
  const cm = F.compare.value, cp = cm !== 'none' && cm !== p.model ? { ...p, model: cm } : null;
  let out;
  try { out = await job('sim', [p, cp]); }
  catch (err) { $('formErr').textContent = `The simulation failed: ${err.message}`; $('formErr').hidden = false; return; }
  if (seq !== runSeq) return;
  state.p = p; state.sim = out[0]; state.cmp = out[1];
  stopPlay(true);
  renderNumbers(animate); renderSteps(); renderNormal(); drawNormal();
  if (!animate || reduceMotion.matches) { stopTween('run'); state.anim = FULL; state.histK = 1; drawPaths(); drawHist(); }
  else tween('run', 1700, t => {
    // Paths sweep forward, then the bands fade in, then the real price (in a backtest) draws over them.
    state.anim = { path: ease(clamp01(t / 900)), band: ease(clamp01((t - 450) / 600)), actual: ease(clamp01((t - 950) / 700)) };
    state.histK = ease(clamp01((t - 200) / 700));
    drawPaths(); drawHist();
  });
  syncURL();
  scheduleCoverage();
  if (state.coinB) runCoinCompare(false);
}

let debounce = 0;
const later = (fn, ms = 220) => { clearTimeout(debounce); debounce = setTimeout(fn, ms); };
for (const id of ['S0', 'mu', 'sigma', 'days', 'paths', 'seed', 'nu', 'lam', 'muJ', 'sJ', 'alpha', 'beta', 'g0'])
  F[id].addEventListener('input', () => later(() => run(false)));
F.model.addEventListener('change', () => { updateModelFields(); run(true); });
F.compare.addEventListener('change', () => run(true));
$('form').addEventListener('submit', e => { e.preventDefault(); run(true); });
$('rerun').addEventListener('click', () => { F.seed.value = 1 + Math.floor(Math.random() * 999999); run(true); });

F.targetIn.addEventListener('input', () => { state.targetAuto = !F.targetIn.value; renderTargetTables(); drawHist(); syncURL(); });
F.amount.addEventListener('input', () => { renderTargetTables(); syncURL(); });

function rerender() {
  if (!state.sim) return;
  state.figs = {};
  renderNumbers(); renderSteps(); drawPaths(); drawHist(); renderCoinTable(); drawCoin(); syncURL();
}
F.currency.addEventListener('change', () => {
  const r0 = state.lastRate;
  applyRate();
  const r1 = rate();
  if (!state.targetAuto && F.targetIn.value) F.targetIn.value = String(+(parseFloat(F.targetIn.value) * r1 / r0).toPrecision(4));
  if (F.amount.value) F.amount.value = String(+(parseFloat(F.amount.value) * r1 / r0).toFixed(2));
  state.lastRate = r1;
  rerender();
});
F.fx.addEventListener('input', () => later(() => {
  if (F.currency.value === 'USD' || !(parseFloat(F.fx.value) > 0)) return;
  state.fxManual = true;
  const r0 = state.lastRate, r1 = rate();
  if (F.amount.value) F.amount.value = String(+(parseFloat(F.amount.value) * r1 / r0).toFixed(2));
  if (!state.targetAuto && F.targetIn.value) F.targetIn.value = String(+(parseFloat(F.targetIn.value) * r1 / r0).toPrecision(4));
  state.lastRate = r1; $('fxNote').textContent = 'Your own rate. Pick the currency again to go back to today’s rate.'; rerender();
}));

/* ---------- live prices ---------- */

const statusEl = $('status');
function say(msg, bad) { statusEl.textContent = msg; statusEl.classList.toggle('bad', !!bad); }

async function getJSON(url) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 9000);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.json();
  } finally { clearTimeout(t); }
}

// One year of daily prices per coin, kept for the session.
async function getData(coin, force) {
  if (!force && state.data[coin.id]) return state.data[coin.id];
  let d;
  try {
    const j = await getJSON(`https://api.coingecko.com/api/v3/coins/${coin.id}/market_chart?vs_currency=usd&days=365&interval=daily`);
    const pts = (j.prices || []).filter(p => Number.isFinite(p[1]) && p[1] > 0);
    if (pts.length < 40) throw new Error('empty response');
    d = { coin: coin.id, prices: pts.map(p => p[1]), ts: pts.map(p => p[0]), src: 'CoinGecko' };
  } catch (e1) {
    const end = new Date(), start = new Date(end.getTime() - 299 * DAY);
    const rows = await getJSON(`https://api.exchange.coinbase.com/products/${coin.cb}/candles?granularity=86400&start=${start.toISOString()}&end=${end.toISOString()}`);
    if (!Array.isArray(rows) || rows.length < 40) throw new Error('no data from CoinGecko or Coinbase');
    rows.sort((a, b) => a[0] - b[0]);
    d = { coin: coin.id, prices: rows.map(r => r[4]), ts: rows.map(r => r[0] * 1000), src: 'Coinbase' };
  }
  state.data[coin.id] = d;
  return d;
}

function setupOffset() {
  const d = curData();
  F.offset.disabled = !d;
  if (!d) { F.offset.max = 0; F.offset.value = 0; }
  else F.offset.max = Math.max(0, d.prices.length - 1 - 30);
  offsetLabel();
}
function offsetLabel() {
  const d = curData(), o = offset();
  $('offsetLabel').textContent = !d ? 'Load live prices to start from a past date' : o === 0 ? 'Today, using the latest price'
    : `${longDate(d.ts[endIndex(d)])}, ${o} days ago. The real price that followed is drawn on the chart.`;
}

function applyEstimate() {
  const d = curData(); if (!d) return;
  const est = E.estimate(estWindow(d));
  setInputs(est);
}

const loadBtn = $('loadBtn');
async function loadLive(opts = {}) {
  const coin = coinById(F.coin.value);
  loadBtn.disabled = true;
  say(`Loading ${coin.name} prices…`);
  try {
    const d = await getData(coin, opts.force);
    setupOffset();
    if (opts.offset != null) { F.offset.value = Math.min(opts.offset, +F.offset.max); offsetLabel(); }
    if (!opts.keepInputs) applyEstimate();
    const last = d.prices.length - 1;
    say(`${coin.name} at ${money(d.prices[last])} from ${d.src}, ${new Date(d.ts[last]).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}. Inputs are estimated from the selected history.`);
    run(true);
  } catch (err) {
    say(`Couldn’t load live prices for ${coin.name} (${err.name === 'AbortError' ? 'the request timed out' : err.message}). The chart shows example values instead, which you can edit. Try again in a minute.`, true);
    if (!state.sim) run(false);
  } finally { loadBtn.disabled = false; }
}

F.coin.addEventListener('change', () => { F.offset.value = 0; state.targetAuto = true; loadLive(); });
F.window.addEventListener('change', () => { if (curData()) { applyEstimate(); run(true); } else run(false); });
F.offset.addEventListener('input', () => { offsetLabel(); later(() => { applyEstimate(); run(false); }, 150); });
loadBtn.addEventListener('click', () => loadLive({ force: true }));
$('coinBtn').addEventListener('click', () => runCoinCompare(true));


/* ---------- play day by day ---------- */

const playBtn = $('playBtn');
function stopPlay(silent) {
  if (state.playDay == null) return;
  stopTween('play'); state.playDay = null;
  playBtn.textContent = 'Play day by day';
  if (!silent && state.sim) { state.figs = {}; renderNumbers(false); drawPaths(); drawHist(); }
}
function showDay(d) {
  const sim = state.sim, col = new Float64Array(sim.M);
  let up = 0;
  for (let m = 0; m < sim.M; m++) { col[m] = sim.S[m * sim.W + d]; if (col[m] > sim.S0) up++; }
  $('kMedian').textContent = money(sim.p50[d]);
  $('kMedianCap').textContent = `Median price on day ${d}, ${signedPct(sim.p50[d] / sim.S0 - 1)} from the start`;
  $('kRange').textContent = `${compact(sim.p5[d])} – ${compact(sim.p95[d])}`;
  $('kUp').textContent = pct(up / sim.M);
  return col;
}
playBtn.addEventListener('click', () => {
  if (!state.sim) return;
  if (state.playDay != null) { stopPlay(); return; }
  stopTween('run'); stopTween('n-med'); stopTween('n-up');
  unhover();
  state.anim = FULL; state.histK = 1; state.playDay = 0;
  playBtn.textContent = 'Stop';
  const N = state.sim.N, ms = Math.min(8000, Math.max(3000, N * 120));
  let last = -1;
  tween('play', ms + 800, t => {
    if (state.playDay == null) return;
    const d = Math.min(N, Math.floor((t / ms) * N));
    if (d !== last) { last = d; state.playDay = d; const col = showDay(d); drawPaths(); drawHist(col); }
    if (t >= ms + 800) stopPlay();
  });
});

/* ---------- world currencies and exchange rates ---------- */

const POPULAR = ['USD', 'EUR', 'GBP', 'BDT', 'INR', 'PKR', 'JPY', 'CNY', 'KRW', 'AUD', 'CAD', 'CHF', 'SGD', 'MYR', 'AED', 'SAR'];
const currencyNames = (() => { try { return new Intl.DisplayNames(['en'], { type: 'currency' }); } catch (err) { return null; } })();
const curName = c => { try { return currencyNames ? currencyNames.of(c) : c; } catch (err) { return c; } };
function validCodes() { try { return new Set(Intl.supportedValuesOf('currency')); } catch (err) { return null; } }

function fillCurrencies(codes) {
  const keep = F.currency.value;
  const all = [...new Set(['USD', ...codes])].filter(c => /^[A-Z]{3}$/.test(c));
  const pop = POPULAR.filter(c => all.includes(c));
  const rest = all.filter(c => !pop.includes(c)).sort((a, b) => curName(a).localeCompare(curName(b)));
  const opt = c => `<option value="${c}">${curName(c)} (${c})</option>`;
  F.currency.innerHTML = `<optgroup label="Common">${pop.map(opt).join('')}</optgroup><optgroup label="All currencies, A to Z">${rest.map(opt).join('')}</optgroup>`;
  F.currency.value = all.includes(keep) ? keep : 'USD';
}

async function fawazRates(url) {
  const j = await getJSON(url), usd = j && j.usd;
  if (!usd) throw new Error('no rates');
  const valid = validCodes(), rates = { USD: 1 };
  for (const [k, v] of Object.entries(usd)) {
    const c = k.toUpperCase();
    if (v > 0 && /^[A-Z]{3}$/.test(c) && (!valid || valid.has(c))) rates[c] = v;
  }
  return { rates, time: Date.parse(j.date), src: 'the fawazahmed0 currency API', url: 'https://github.com/fawazahmed0/exchange-api' };
}

// Daily reference rates for every currency, from ExchangeRate-API with two open-source mirrors as fallbacks.
async function loadRates() {
  const sources = [
    async () => {
      const j = await getJSON('https://open.er-api.com/v6/latest/USD');
      if (j.result !== 'success' || !j.rates) throw new Error('no rates');
      return { rates: j.rates, time: j.time_last_update_unix * 1000, src: 'ExchangeRate-API', url: 'https://www.exchangerate-api.com' };
    },
    () => fawazRates('https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.min.json'),
    () => fawazRates('https://latest.currency-api.pages.dev/v1/currencies/usd.min.json'),
  ];
  for (const src of sources) {
    try {
      state.fx = await src();
      fillCurrencies(Object.keys(state.fx.rates));
      $('curNote').textContent = `${Object.keys(state.fx.rates).length} currencies, rates updated daily`;
      return;
    } catch (err) { /* try the next source */ }
  }
  const valid = validCodes();
  fillCurrencies(valid ? [...valid] : POPULAR);
  $('curNote').textContent = 'Couldn’t load exchange rates. You can pick a currency and type its rate.';
}

function applyRate() {
  const code = F.currency.value, note = $('fxNote');
  state.fxManual = false;
  $('fxLbl').textContent = code === 'USD' ? 'Exchange rate' : `${curName(code)} per US dollar`;
  if (code === 'USD') { F.fx.value = '1'; F.fx.disabled = true; note.textContent = 'Prices are in US dollars'; return; }
  F.fx.disabled = false;
  const r = state.fx && state.fx.rates[code];
  if (r > 0) {
    F.fx.value = String(+r.toPrecision(6));
    note.innerHTML = `Rates by <a href="${state.fx.url}" rel="noopener" target="_blank">${state.fx.src}</a>, updated ${longDate(state.fx.time)}`;
  } else {
    F.fx.value = '';
    note.textContent = `No live rate for ${code}. Type how many ${code} one US dollar buys; until then amounts stay in US dollars.`;
  }
}

/* ---------- shareable links ---------- */

const LINK = { c: 'coin', w: 'window', m: 'model', k: 'compare', s0: 'S0', mu: 'mu', sg: 'sigma', d: 'days', n: 'paths', sd: 'seed',
  nu: 'nu', l: 'lam', mj: 'muJ', sj: 'sJ', a: 'alpha', b: 'beta', g0: 'g0', cur: 'currency', amt: 'amount', cb: 'coinB' };
function linkQuery() {
  const q = new URLSearchParams();
  for (const [k, id] of Object.entries(LINK)) if (F[id].value !== '') q.set(k, F[id].value);
  if (offset() > 0) q.set('o', offset());
  if (state.fxManual) q.set('fx', F.fx.value);
  if (!state.targetAuto && F.targetIn.value) q.set('t', F.targetIn.value);
  return q.toString();
}
function syncURL() {
  if (!/^https?:/.test(location.protocol)) return;
  try { history.replaceState(null, '', `${location.pathname}?${linkQuery()}`); } catch (err) { /* ignore */ }
}
$('linkBtn').addEventListener('click', async () => {
  syncURL();
  const url = /^https?:/.test(location.protocol) ? location.href : `${location.href.split('?')[0]}?${linkQuery()}`;
  try { await navigator.clipboard.writeText(url); say('Link copied. Anyone who opens it gets this exact simulation.'); $('linkBox').hidden = true; }
  catch (err) { $('linkOut').value = url; $('linkBox').hidden = false; $('linkOut').select(); }
});

/* ---------- downloads ---------- */

function download(blob, name) {
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
const fileBase = () => `stochastoshi-${coinName().toLowerCase()}-${state.sim.model}-${state.sim.N}d`;

$('csvBtn').addEventListener('click', () => {
  const sim = state.sim; if (!sim) return;
  const lines = [['day', ...Array.from({ length: sim.M }, (_, m) => `path_${m + 1}`)].join(',')];
  for (let t = 0; t < sim.W; t++) {
    const row = [t];
    for (let m = 0; m < sim.M; m++) row.push(+sim.S[m * sim.W + t].toPrecision(10));
    lines.push(row.join(','));
  }
  download(new Blob([lines.join('\n')], { type: 'text/csv' }), `${fileBase()}-${sim.M}paths.csv`);
});

$('pngBtn').addEventListener('click', () => {
  if (!state.sim) return;
  stopPlay(); stopTween('run'); state.hover = null; tip.hidden = true; state.anim = FULL; drawPaths();
  const cv = pathCv, dpr = cv.width / cv.getBoundingClientRect().width, c = palette();
  const head = Math.round(78 * dpr), foot = Math.round(40 * dpr);
  const out = document.createElement('canvas');
  out.width = cv.width; out.height = cv.height + head + foot;
  const g = out.getContext('2d');
  g.fillStyle = c.bg; g.fillRect(0, 0, out.width, out.height);
  g.fillStyle = c.ink; g.font = `800 ${24 * dpr}px Archivo, Arial, sans-serif`; g.fillText($('title').textContent, 16 * dpr, 34 * dpr);
  g.fillStyle = c.grey; g.font = `${14 * dpr}px Archivo, Arial, sans-serif`;
  g.fillText(`${modelName(state.sim.model)}, ${state.sim.M.toLocaleString('en-US')} paths, seed ${state.p.seed}. Median ${money(E.quantile(state.sim.finals, 0.5))}.`, 16 * dpr, 60 * dpr);
  g.drawImage(cv, 0, head);
  g.fillText('Red: median. Shaded: middle 50% and 90% of paths. Dashed: starting price. Made with Stochastoshi.', 16 * dpr, head + cv.height + 26 * dpr);
  out.toBlob(b => b && download(b, `${fileBase()}.png`), 'image/png');
});

/* ---------- appearance: light or dark ---------- */

// Follows the device until the visitor picks the other look; picking the device's own look again goes back to following it.
const THEME_KEY = 'stochastoshi-theme';
const modeBtn = $('modeBtn'), darkMQ = window.matchMedia('(prefers-color-scheme: dark)');
const shownTheme = () => document.documentElement.getAttribute('data-theme') || (darkMQ.matches ? 'dark' : 'light');
function paintMode() {
  const dark = shownTheme() === 'dark', label = dark ? 'Switch to light mode' : 'Switch to dark mode';
  modeBtn.querySelector('.sun').style.display = dark ? 'block' : 'none';
  modeBtn.querySelector('.moon').style.display = dark ? 'none' : 'block';
  modeBtn.setAttribute('aria-label', label); modeBtn.title = label;
}
modeBtn.addEventListener('click', () => {
  const next = shownTheme() === 'dark' ? 'light' : 'dark', device = darkMQ.matches ? 'dark' : 'light';
  if (next === device) document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', next);
  try { next === device ? localStorage.removeItem(THEME_KEY) : localStorage.setItem(THEME_KEY, next); } catch (err) { /* storage unavailable */ }
  modeBtn.classList.add('ready');
  paintMode();
});
darkMQ.addEventListener('change', paintMode);
paintMode();

/* ---------- redraw on resize and theme change ---------- */

const ro = new ResizeObserver(() => drawAll());
for (const id of ['pathFig', 'histFig', 'covFig', 'retFig', 'qqFig', 'coinFig']) ro.observe($(id));
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', drawAll);
const themeObs = new MutationObserver(drawAll);
themeObs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class'] });

/* ---------- start ---------- */

F.coin.innerHTML = COINS.map(c => `<option value="${c.id}">${c.name}</option>`).join('');
F.coinB.innerHTML = COINS.map(c => `<option value="${c.id}">${c.name}</option>`).join('');
F.coinB.value = 'ethereum';
F.model.innerHTML = MODELS.map(([id, name]) => `<option value="${id}">${name}</option>`).join('');
F.compare.innerHTML = '<option value="none">Nothing</option>' + MODELS.map(([id, name]) => `<option value="${id}">${name}</option>`).join('');
setInputs({ ...EXAMPLE, ...MODEL_DEFAULTS, g0: EXAMPLE.sigma });
setupOffset();

const q = new URLSearchParams(location.search);
if (q.has('s0')) {
  for (const [k, id] of Object.entries(LINK)) {
    const v = q.get(k);
    if (v == null) continue;
    if (F[id].tagName === 'SELECT' && ![...F[id].options].some(o => o.value === v)) continue;
    F[id].value = v;
  }
  if (q.has('t')) { F.targetIn.value = q.get('t'); state.targetAuto = false; }
  run(false);
  loadLive({ keepInputs: true, offset: parseInt(q.get('o'), 10) || 0 });
} else {
  run(false);
  loadLive();
}

// Currencies load alongside the prices; a shared link's currency and rate are applied once the list is in.
loadRates().then(() => {
  const want = q.get('cur');
  if (want && [...F.currency.options].some(o => o.value === want)) F.currency.value = want;
  applyRate();
  if (q.has('fx') && F.currency.value !== 'USD' && parseFloat(q.get('fx')) > 0) {
    F.fx.value = q.get('fx'); state.fxManual = true; $('fxNote').textContent = 'Rate from the shared link';
  }
  state.lastRate = rate();
  rerender();
});
}
