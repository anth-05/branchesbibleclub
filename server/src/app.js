import express from 'express';
import { rateLimit, ipKeyGenerator } from 'express-rate-limit';

const EMAIL = /^[^\s@,;<>"'()]+@[^\s@,;<>"'()]+\.[^\s@,;<>"'()]{2,}$/;
const text = (v) => (typeof v === 'string' ? v : '');

/** store: see db.js · auth: see auth.js · store is null while MONGODB_URI isn't set */
export function createApp({ store, auth, origins, limits = {} }) {
  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set({ 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', Vary: 'Origin' });
    const o = req.get('origin');
    if (o && origins.includes(o)) res.set({ 'Access-Control-Allow-Origin': o, 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'GET, POST, DELETE', 'Access-Control-Max-Age': '600' });
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    if (o && !origins.includes(o)) return res.status(403).json({ ok: false, error: 'origin' });
    next();
  });

  // Two limits: per visitor, and for everyone together, because the visitor's address header can be faked.
  const limit = (windowMs, max, keyGenerator) => rateLimit({ windowMs, limit: max, keyGenerator, legacyHeaders: false, validate: { xForwardedForHeader: false },
    handler: (req, res) => res.status(429).json({ ok: false, error: 'busy' }) });
  const visitor = (req) => ipKeyGenerator((req.get('x-forwarded-for') || '').split(',')[0].trim() || req.ip || '');
  const all = () => 'all';
  const L = { signup: 10, signupAll: 200, login: 10, loginAll: 60, ...limits };
  const signupLimit = [limit(3600e3, L.signup, visitor), limit(3600e3, L.signupAll, all)];
  const loginLimit = [limit(900e3, L.login, visitor), limit(900e3, L.loginAll, all)];

  /** Render checks this; it also wakes the server. It answers even when the database is down, and says so. */
  app.get('/health', async (req, res) => {
    let database = 'not set';
    if (store) database = await Promise.race([store.ping().then(() => 'ok', () => 'unreachable'),
      new Promise((r) => setTimeout(r, 2000, 'unreachable').unref())]); // answer before Render's health check gives up
    res.json({ ok: true, database, version: (process.env.RENDER_GIT_COMMIT || 'local').slice(0, 7) });
  });

  app.use('/api', (req, res, next) => (store ? next() : res.status(503).json({ ok: false, error: 'database' })));
  app.use('/api', express.json({ limit: '10kb' }), express.urlencoded({ extended: false, limit: '10kb' }));

  /* ---- public: the sign-up form ---- */
  app.post('/api/registrations', ...signupLimit, async (req, res) => {
    const b = req.body || {};
    if (b._gotcha) return res.json({ ok: true }); // spam bots fill the hidden field
    const name = text(b.name).replace(/[\u0000-\u001f\u007f]/g, ' ').trim(), email = text(b.email).trim().toLowerCase();
    if (!name || name.length > 80 || email.length > 120 || !EMAIL.test(email)) return res.status(400).json({ ok: false, error: 'invalid' });
    const result = await store.addRegistration({ name, email, lang: b.lang === 'nl' ? 'nl' : 'en' });
    if (result === 'full') return res.status(503).json({ ok: false, error: 'full' });
    res.json({ ok: true }); // the same answer for a known address, so nobody can test who is on the list
  });

  /* ---- portal ---- */
  app.post('/api/login', ...loginLimit, async (req, res) => {
    const email = text(req.body?.email), password = text(req.body?.password), key = text(req.body?.publishKey);
    const token = key ? await auth.loginWithPublishKey(key) : email && password && password.length <= 200 ? await auth.login(email, password) : null;
    token ? res.json({ ok: true, token }) : res.status(401).json({ ok: false, error: 'login' });
  });
  const portal = async (req, res, next) => {
    req.token = (req.get('authorization') || '').replace(/^Bearer /, '');
    if (!(await auth.check(req.token))) return res.status(401).json({ ok: false, error: 'login' });
    next();
  };
  app.get('/api/registrations', portal, async (req, res) => res.json({ ok: true, items: await store.listRegistrations() }));
  app.delete('/api/registrations/:id', portal, async (req, res) => res.json({ ok: true, removed: await store.removeRegistration(req.params.id) }));
  app.post('/api/logout', portal, async (req, res) => { await auth.logout(req.token); res.json({ ok: true }); });

  app.use((req, res) => res.status(404).json({ ok: false, error: 'not found' }));
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    const status = err.status >= 400 && err.status < 500 ? err.status : 503;
    if (status === 503) console.error(`${req.method} ${req.path}: ${err.name}: ${err.message}`); // never log names or email addresses
    res.status(status).json({ ok: false, error: status === 503 ? 'unavailable' : 'request' });
  });
  return app;
}
