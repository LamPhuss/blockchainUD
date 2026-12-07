// Progress as a brushstroke: the track is a dry stroke, the fill a wet one clipped to the share reached.
import { useId, useMemo } from 'react';
import { rng } from '../../../shared/ink-core.js';

function brushStroke(seed, w, h) {
  const r = rng(seed);
  const n = Math.max(24, Math.round(w / 14));
  const top = [], bot = [];
  const mid = h / 2, ph = r() * 6, maxT = h * 0.78;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const env = Math.pow(Math.sin(Math.PI * Math.min(1, t * 0.92 + 0.06)), 0.5) * (1 - t * 0.35);
    const th = maxT * env * (0.88 + r() * 0.24) + 0.6;
    const y = mid + Math.sin(t * 2.4 + ph) * h * 0.09;
    top.push([t * w, y - th / 2 + (r() - 0.5) * 0.8]);
    bot.push([t * w, y + th / 2 + (r() - 0.5) * 1.6]);
  }
  const f = (p) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`;
  return 'M' + top.map(f).join(' L') + ' L' + bot.reverse().map(f).join(' L') + ' Z';
}

/** value / max fills the bar (capped at 100%); marks: [{ at: 0..1, label }]. */
export function InkBar({ value, max, marks = [], seed = 7 }) {
  const uid = useId().replace(/:/g, '');
  const d = useMemo(() => brushStroke(seed, 1000, 34), [seed]);
  const share = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
  return (
    <div className="ink" role="img" aria-label={`${Math.round(share * 100)}% filled`}>
      <svg viewBox="0 0 1000 34" preserveAspectRatio="none" aria-hidden="true">
        <defs><clipPath id={`c${uid}`}><rect x="0" y="0" width={share * 1000} height="34" /></clipPath></defs>
        <path d={d} className="ink__track" />
        <path d={d} className="ink__fill" clipPath={`url(#c${uid})`} />
      </svg>
      {marks.map((m) => (
        <i key={m.label} className="ink__mark" style={{ left: `${Math.min(100, m.at * 100)}%` }}><span>{m.label}</span></i>
      ))}
    </div>
  );
}
