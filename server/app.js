// The HTTP app. Pure wiring: every dependency (store, chain, config) comes in, so tests run without a chain.
import express from 'express';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { createAuth } from './auth.js';
import { projectsRouter } from './routes/projects.js';
import { adminRouter } from './routes/admin.js';
import { tokenBucket, trustProxyValue } from './rate-limit.js';
import { ok, fail } from './respond.js';
import { NETWORKS } from '../shared/networks.js';
import { createMetaFetcher } from './nftmeta.js';

export function createApp({ store, chain, config, log = console.log }) {
  const app = express();
  app.disable('x-powered-by');
  app.set('etag', false);
  if (config.trustProxy != null) app.set('trust proxy', trustProxyValue(config.trustProxy));

  const verifyLimit = tokenBucket({ name: 'signin', rpm: 20, burst: 10 });
  const nonceLimit = tokenBucket({ name: 'nonce', rpm: 30, burst: 10 });
  const https = config.publicUrl.startsWith('https://');
  // The web app talks to this origin and to the chain RPC from the browser; images may be any https host.
  const csp = [
    "default-src 'self'", "base-uri 'self'", "object-src 'none'", "frame-ancestors 'none'", "form-action 'self'",
    "img-src 'self' https: data:", "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com", "font-src 'self' https://fonts.gstatic.com",
    `connect-src 'self' ${(config.connectSrc || []).join(' ')}`.trim(), "script-src 'self'",
  ].join('; ');

  app.use((req, res, next) => {
    res.set({
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'strict-origin-when-cross-origin',
      'x-frame-options': 'DENY',
      'permissions-policy': 'camera=(), microphone=(), geolocation=()',
      'content-security-policy': csp,
      ...(https ? { 'strict-transport-security': 'max-age=31536000; includeSubDomains' } : {}),
    });
    next();
  });

  const admins = new Set(config.adminAddresses.map((a) => a.toLowerCase()));
  const isAdmin = (address) => admins.has(String(address).toLowerCase());
  const auth = createAuth({ store, origin: config.publicUrl, chainIds: [config.chainId], secure: config.publicUrl.startsWith('https://') });
  app.locals.stop = () => auth.stop();

  const apiLimit = tokenBucket({ name: 'api', rpm: config.limits.apiRpm, burst: config.limits.apiBurst });

  app.use('/api', apiLimit, (req, res, next) => { res.set('cache-control', 'no-store'); next(); }, auth.session);

  // Writes only from the site itself: a cross-site form or fetch is refused before any handler runs.
  app.use('/api', (req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    const origin = req.headers.origin;
    if (origin && origin !== new URL(config.publicUrl).origin) return fail(res, 403, 'origin_rejected', 'Request from another site.');
    next();
  });

  app.get('/api/health', (req, res) => ok(res, { status: 'ok' }));
  app.get('/api/config', (req, res) => ok(res, {
    chainId: config.chainId,
    network: NETWORKS[config.chainId],
    contracts: config.deployments,
    admin: req.user ? isAdmin(req.user.address) : false,
  }));

  app.use('/api/auth', auth.router({ verifyLimit, nonceLimit }));
  const meta = createMetaFetcher({ store, chain, gateway: config.ipfsGateway || 'https://ipfs.io/ipfs/' });
  app.use('/api/projects', projectsRouter({ store, chain, auth, isAdmin, meta, cacheMs: config.cacheMs, cooldownMs: config.whitelistCooldownMs ?? 5000 }));
  app.use('/api/admin', adminRouter({ store, auth, isAdmin }));
  app.use('/api', (req, res) => fail(res, 404, 'not_found', 'No such API route.'));

  // Built web app (web/dist) when present: static files, then the SPA for every other path.
  const dist = config.distDir;
  if (dist && existsSync(path.join(dist, 'index.html'))) {
    app.use(express.static(dist, { index: false, maxAge: '1h' }));
    app.get('*', (req, res) => res.sendFile(path.join(dist, 'index.html')));
  }

  // Unexpected errors: logged with context here, a plain message for the visitor.
  app.use((err, req, res, next) => {
    if (err?.type === 'entity.too.large') return fail(res, 413, 'too_large', 'Upload is too large.');
    if (err?.type === 'entity.parse.failed') return fail(res, 400, 'bad_json', 'Request body is not valid JSON.');
    log(`error ${req.method} ${req.path}: ${err?.stack || err}`);
    if (res.headersSent) return next(err);
    fail(res, 500, 'server_error', 'Something went wrong. Try again.');
  });

  return app;
}
