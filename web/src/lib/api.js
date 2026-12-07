// The Sealpad API: { ok, data, meta } or { ok: false, error: { code, message } }. Writes carry the CSRF token.
let csrf = null;
export const setCsrf = (v) => { csrf = v || null; };

export class ApiError extends Error {
  constructor(status, error) {
    super(error?.message || `Request failed (${status})`);
    this.status = status;
    this.code = error?.code || 'error';
    this.details = error || {};
  }
}

export async function api(path, { method = 'GET', body } = {}) {
  const headers = { accept: 'application/json' };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (method !== 'GET' && csrf) headers['x-csrf-token'] = csrf;
  let res;
  try {
    res = await fetch(`/api${path}`, { method, headers, credentials: 'same-origin', body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ApiError(0, { code: 'offline', message: 'Cannot reach Sealpad. Check your connection.' });
  }
  let json = null;
  try { json = await res.json(); } catch { /* not JSON */ }
  if (!json?.ok) throw new ApiError(res.status, json?.error);
  return json.meta ? { data: json.data, meta: json.meta } : json.data;
}
