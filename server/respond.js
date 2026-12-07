// One response shape for the whole API: { ok: true, data, meta? } or { ok: false, error: { code, message, ...details } }.
export const ok = (res, data, meta) => res.json(meta ? { ok: true, data, meta } : { ok: true, data });

export const fail = (res, status, code, message, details = {}) =>
  res.status(status).json({ ok: false, error: { code, message, ...details } });
