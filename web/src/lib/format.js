import { formatUnits } from 'viem';

/** wei (bigint | decimal string) → "1.25", at most `digits` decimals, trailing zeros dropped. */
export function fmtUnits(v, decimals = 18, digits = 4) {
  if (v == null || v === '') return '—';
  const s = formatUnits(BigInt(v), decimals);
  const [i, f = ''] = s.split('.');
  const frac = f.slice(0, digits).replace(/0+$/, '');
  const int = BigInt(i).toLocaleString('en-US');
  return frac ? `${int}.${frac}` : int;
}
export const fmtBnb = (v, digits = 4) => fmtUnits(v, 18, digits);

export const shortAddr = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : '');
export const pct = (bps) => `${(Number(bps) / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}%`;

export function fmtDate(unixSec) {
  if (!unixSec || Number(unixSec) === 0) return '—';
  return new Date(Number(unixSec) * 1000).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
}

/** "3d 4h", "12m 5s"; null when the moment has passed. */
export function untilText(unixSec, now = Date.now()) {
  const ms = Number(unixSec) * 1000 - now;
  if (!(ms > 0)) return null;
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  return `${m}m ${s % 60}s`;
}

/** <input type="datetime-local"> value ↔ unix seconds, in the visitor's time zone. */
export const toLocalInput = (unixSec) => {
  const d = new Date(Number(unixSec) * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};
export const fromLocalInput = (v) => (v ? Math.floor(new Date(v).getTime() / 1000) : 0);

export const explorerLink = (network, kind, value) => (network?.explorer ? `${network.explorer}/${kind}/${value}` : null);
