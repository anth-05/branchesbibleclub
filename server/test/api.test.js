/* Needs a throwaway MongoDB:  TEST_MONGODB_URI=mongodb://127.0.0.1:27017 npm test */
import test from 'node:test';
import assert from 'node:assert/strict';
import { pbkdf2Sync, randomBytes } from 'node:crypto';
import { createApp } from '../src/app.js';
import { createAuth } from '../src/auth.js';
import { createStore } from '../src/db.js';

const uri = process.env.TEST_MONGODB_URI, SITE = 'https://site.test';
const GOOD_KEY = 'github_pat_' + 'a'.repeat(40);
const makeAuth = (pw) => { const salt = randomBytes(16); return { email: 'rae@example.com', salt: salt.toString('base64'), iter: 100000, hash: pbkdf2Sync(pw, salt, 100000, 32, 'sha256').toString('base64') }; };

async function start(t, opts = {}) {
  const store = opts.store === undefined ? createStore(uri, 'bbc_test_' + randomBytes(4).toString('hex')) : opts.store;
  const state = { auth: makeAuth('right-password') };
  const app = createApp({ store, auth: store && createAuth(store, async () => state.auth, async (k) => k === GOOD_KEY), origins: [SITE], limits: opts.limits });
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  t.after(async () => { server.close(); await store?.close?.(); });
  const call = async (method, path, { body, form, token, origin = SITE } = {}) => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { method, headers: { ...(origin && { origin }), ...(token && { authorization: 'Bearer ' + token }), ...(body && { 'content-type': 'application/json' }) }, body: form ? new URLSearchParams(form) : body && JSON.stringify(body) });
    return { status: r.status, cors: r.headers.get('access-control-allow-origin'), ...(await r.json().catch(() => ({}))) };
  };
  const login = async (password = 'right-password') => call('POST', '/api/login', { body: { email: 'Rae@example.com', password } });
  return { call, login, state };
}

test('without a database the server runs and says so', async (t) => {
  const { call } = await start(t, { store: null });
  assert.equal((await call('GET', '/health')).database, 'not set');
  assert.equal((await call('POST', '/api/registrations', { form: { name: 'A', email: 'a@b.nl' } })).status, 503);
});

test('with MongoDB', { skip: !uri && 'set TEST_MONGODB_URI' }, async (t) => {
  await t.test('sign up, list, remove', async (t) => {
    const { call, login } = await start(t);
    assert.equal((await call('GET', '/health')).database, 'ok');
    const first = await call('POST', '/api/registrations', { form: { name: ' Anna É ', email: 'ANNA@example.com', lang: 'nl' } });
    assert.deepEqual([first.status, first.ok, first.cors], [200, true, SITE]);
    await call('POST', '/api/registrations', { form: { name: 'Bo', email: 'bo@example.com' } });
    assert.equal((await call('POST', '/api/registrations', { form: { name: 'Again', email: 'anna@example.com' } })).ok, true);
    const { token } = await login(), { items } = await call('GET', '/api/registrations', { token });
    assert.deepEqual(items.map((i) => [i.name, i.email, i.lang]), [['Bo', 'bo@example.com', 'en'], ['Anna É', 'anna@example.com', 'nl']]);
    assert.equal((await call('DELETE', '/api/registrations/' + items[0].id, { token })).removed, true);
    assert.equal((await call('DELETE', '/api/registrations/nonsense', { token })).removed, false);
    assert.equal((await call('GET', '/api/registrations', { token })).items.length, 1);
  });
  await t.test('bad input and bots are not stored', async (t) => {
    const { call, login } = await start(t);
    for (const body of [{}, { name: 'x', email: 'nope' }, { name: '', email: 'a@b.nl' }, { name: 'x'.repeat(81), email: 'a@b.nl' }, { name: { $gt: '' }, email: { $gt: '' } }])
      assert.equal((await call('POST', '/api/registrations', { body })).status, 400);
    assert.equal((await call('POST', '/api/registrations', { form: { name: 'bot', email: 'b@b.nl', _gotcha: 'x' } })).ok, true);
    assert.equal((await call('GET', '/api/registrations', { token: (await login()).token })).items.length, 0);
  });
  await t.test('the list is private', async (t) => {
    const { call, login, state } = await start(t);
    for (const token of [undefined, 'x', 'a'.repeat(64)]) {
      assert.equal((await call('GET', '/api/registrations', { token })).status, 401);
      assert.equal((await call('DELETE', '/api/registrations/' + 'a'.repeat(24), { token })).status, 401);
    }
    assert.equal((await login('wrong')).status, 401);
    assert.equal((await call('POST', '/api/login', { body: { email: { $ne: 1 }, password: { $ne: 1 } } })).status, 401);
    assert.equal((await call('POST', '/api/registrations', { origin: 'https://evil.test', form: { name: 'x', email: 'a@b.nl' } })).status, 403);
    for (const publishKey of ['github_pat_' + 'b'.repeat(40), 'x', { $ne: 1 }]) assert.equal((await call('POST', '/api/login', { body: { publishKey } })).status, 401);
    const viaKey = (await call('POST', '/api/login', { body: { publishKey: GOOD_KEY } })).token;
    assert.equal((await call('GET', '/api/registrations', { token: viaKey })).status, 200, 'logged in to the portal = no second password');
    const { token } = await login();
    await call('POST', '/api/logout', { token });
    assert.equal((await call('GET', '/api/registrations', { token })).status, 401);
    const second = (await login()).token; state.auth = makeAuth('new-password');
    assert.equal((await call('GET', '/api/registrations', { token: second })).status, 401, 'a new password ends old sessions');
  });
  await t.test('limits', async (t) => {
    const { call, login } = await start(t, { limits: { signup: 2, login: 2 } });
    const s = []; for (let i = 0; i < 3; i++) s.push((await call('POST', '/api/registrations', { form: { name: 'x', email: `a${i}@b.nl` } })).status);
    assert.deepEqual(s, [200, 200, 429]);
    await login('a'); await login('b'); assert.equal((await login()).status, 429);
  });
});

test('an unreachable database gives a clean error', async (t) => {
  const { call } = await start(t, { store: { ping: async () => { throw new Error('down'); }, addRegistration: async () => { throw new Error('down'); } } , });
  assert.equal((await call('GET', '/health')).database, 'unreachable');
  const r = await call('POST', '/api/registrations', { form: { name: 'x', email: 'a@b.nl' } });
  assert.deepEqual([r.status, r.ok, r.cors], [503, false, SITE]);
});
