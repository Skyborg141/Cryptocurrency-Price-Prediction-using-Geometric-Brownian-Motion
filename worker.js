/* Runs simulations off the main thread so the page stays responsive. */
importScripts('engine.js');

function collect(o, list, seen) {
  if (!o || typeof o !== 'object') return;
  if (ArrayBuffer.isView(o)) { if (!seen.has(o.buffer)) { seen.add(o.buffer); list.push(o.buffer); } return; }
  for (const k in o) collect(o[k], list, seen);
}

self.onmessage = e => {
  const { id, type, payload } = e.data;
  try {
    const out = type === 'cov'
      ? Engine.coverage(payload)
      : payload.map(p => (p ? Engine.simulate(p) : null));
    const list = [];
    collect(out, list, new Set());
    self.postMessage({ id, ok: true, out }, list);
  } catch (err) {
    self.postMessage({ id, ok: false, error: String((err && err.message) || err) });
  }
};
