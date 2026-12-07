// What a creator may say about a project. Names and symbols come from the chain; this is the rest.
// Every field is optional; links must be https (images may also be ipfs://) so the site never renders
// javascript:, data: or http links from user input.
import { cleanText, cleanParagraphs } from './text.js';

const LIMITS = { description: 2000, url: 400 };
const clean = (v) => cleanText(v, 10_000);

function httpsUrl(v, { ipfs = false, hosts = null } = {}) {
  const s = clean(v);
  if (!s) return { value: null };
  if (s.length > LIMITS.url) return { error: 'link is too long' };
  if (ipfs && /^ipfs:\/\/[a-zA-Z0-9]{20,}(\/[\w.\-/]*)?$/.test(s)) return { value: s };
  let u;
  try { u = new URL(s); } catch { return { error: 'not a valid link' }; }
  if (u.protocol !== 'https:' || u.username || u.password) return { error: 'link must start with https://' };
  if (hosts && !hosts.includes(u.hostname.toLowerCase())) return { error: `link must be on ${hosts.join(' or ')}` };
  return { value: u.toString() };
}

const FIELDS = {
  description: (v) => {
    const s = cleanParagraphs(v, 10_000);
    return s.length > LIMITS.description ? { error: `at most ${LIMITS.description} characters` } : { value: s || null };
  },
  image: (v) => httpsUrl(v, { ipfs: true }),
  banner: (v) => httpsUrl(v, { ipfs: true }),
  website: (v) => httpsUrl(v),
  x: (v) => {
    const s = clean(v).replace(/^@/, '').replace(/^https:\/\/(x|twitter)\.com\//i, '').replace(/\/$/, '');
    if (!s) return { value: null };
    return /^[A-Za-z0-9_]{1,15}$/.test(s) ? { value: s } : { error: 'not an X handle' };
  },
  telegram: (v) => httpsUrl(v, { hosts: ['t.me'] }),
  discord: (v) => httpsUrl(v, { hosts: ['discord.gg', 'discord.com'] }),
};

/** Returns { meta } with only known fields, or { errors: { field: message } }. Unknown keys are ignored. */
export function cleanMeta(input) {
  const src = input && typeof input === 'object' ? input : {};
  const meta = {};
  const errors = {};
  for (const [k, check] of Object.entries(FIELDS)) {
    if (!(k in src)) continue;
    const r = check(src[k]);
    if (r.error) errors[k] = r.error;
    else if (r.value != null) meta[k] = r.value;
  }
  return Object.keys(errors).length ? { errors } : { meta };
}
