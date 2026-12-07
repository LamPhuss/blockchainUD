// Seeded randomness and the seal outline. Shared by the site (SVG seals, canvas Seat card) and the
// server (Seat card PNG for link previews), so both draw the exact same seal for the same seed.

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Irregular square outline for a seal, in a 0..100 box.
export function sealEdge(seed, inset = 3) {
  const r = rng(seed);
  const pts = [];
  const lo = inset, hi = 100 - inset;
  const side = (x0, y0, x1, y1) => {
    const n = 9;
    for (let i = 0; i < n; i++) {
      const t = i / n;
      const j = (r() - 0.5) * 1.6;
      const x = x0 + (x1 - x0) * t + (y0 === y1 ? 0 : j);
      const y = y0 + (y1 - y0) * t + (x0 === x1 ? 0 : j);
      pts.push([x, y]);
    }
  };
  side(lo, lo, hi, lo);
  side(hi, lo, hi, hi);
  side(hi, hi, lo, hi);
  side(lo, hi, lo, lo);
  // chip one corner, the way old seals wear
  const c = (r() * 4) | 0;
  const chip = 2 + r() * 3;
  const cornerIdx = c * 9;
  const p = pts[cornerIdx];
  p[0] += p[0] < 50 ? chip : -chip;
  p[1] += p[1] < 50 ? chip * 0.4 : -chip * 0.4;
  return 'M' + pts.map(([x, y]) => `${x.toFixed(2)} ${y.toFixed(2)}`).join(' L') + ' Z';
}

