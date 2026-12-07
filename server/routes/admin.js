// Platform moderation. Admins are wallets listed in ADMIN_ADDRESSES, signed in like everyone else.
// Hide a scam (it disappears from lists and its page), mark a project verified, read the audit log.
import express from 'express';
import { isAddress } from 'viem';
import { ok, fail } from '../respond.js';
import { pageOf } from './projects.js';

export function adminRouter({ store, auth, isAdmin }) {
  const r = express.Router();
  r.use(auth.requireUser, (req, res, next) => {
    if (!isAdmin(req.user.address)) return fail(res, 403, 'not_admin', 'Admins only.');
    res.set('cache-control', 'no-store');
    next();
  });

  r.get('/projects', (req, res) => {
    const page = pageOf(req.query.page);
    const { total, items } = store.projects.list({ q: String(req.query.q || '').slice(0, 80), includeHidden: true, limit: 50, offset: (page - 1) * 50 });
    ok(res, items, { total, page, pageSize: 50 });
  });

  r.post('/projects/:address', express.json({ limit: '2kb' }), (req, res) => {
    const a = String(req.params.address);
    if (!isAddress(a, { strict: false })) return fail(res, 400, 'bad_address', 'Not a contract address.');
    const { hidden, verified } = req.body || {};
    if ((hidden != null && typeof hidden !== 'boolean') || (verified != null && typeof verified !== 'boolean') || (hidden == null && verified == null)) {
      return fail(res, 400, 'bad_request', 'Send hidden and/or verified as true or false.');
    }
    const before = store.projects.get(a);
    if (!before) return fail(res, 404, 'not_found', 'No Sealpad project at this address.');
    const p = store.projects.setFlags(a, { hidden, verified });
    store.audit.add({
      actor: req.user.address, action: 'admin.flags', target: p.address, ip: req.ip,
      detail: { hidden: [before.hidden, p.hidden], verified: [before.verified, p.verified] },
    });
    ok(res, p);
  });

  r.get('/log', (req, res) => {
    ok(res, store.audit.list({ limit: Number(req.query.limit) || 100, before: Number(req.query.before) || undefined }));
  });

  return r;
}
