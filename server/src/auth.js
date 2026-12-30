/* The portal login. The website publishes portal/auth.json (email + salted password hash);
   the API checks against that same file, so there is one password and nothing to keep in sync.
   Changing the password in the portal also ends every open session here. */
import { createHash, pbkdf2, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(pbkdf2);
const sha = (s) => createHash('sha256').update(s).digest('hex');
const DAYS = 30;

export function createAuthLoader(url, ttl = 60_000) {
  let cache = null, at = 0;
  return async () => {
    if (cache && Date.now() - at < ttl) return cache;
    try {
      const r = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(8000) });
      if (!r.ok) throw new Error('auth.json: HTTP ' + r.status);
      const a = await r.json();
      if (!a.email || !a.salt || !a.hash || !(a.iter >= 100000 && a.iter <= 2000000)) throw new Error('auth.json is incomplete');
      cache = a; at = Date.now();
    } catch (e) { if (!cache) throw e; }
    return cache;
  };
}

/** True when this GitHub token belongs to someone who may change the website's repository. */
export function createGitHubCheck(repo) {
  return async (token) => {
    const r = await fetch(`https://api.github.com/repos/${repo}`, { signal: AbortSignal.timeout(8000),
      headers: { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + token, 'User-Agent': 'branches-bible-club-api' } });
    if (r.status >= 500 || r.status === 429) throw new Error('GitHub: HTTP ' + r.status);
    return r.ok && (await r.json()).permissions?.push === true;
  };
}

export function createAuth(store, loadAuth, mayPublish = async () => false) {
  const open = async (a) => {
    const token = randomBytes(32).toString('hex');
    // only a hash is stored: a leaked database gives nobody access
    await store.addSession({ tokenHash: sha(token), login: sha(a.email + a.hash), expiresAt: new Date(Date.now() + DAYS * 864e5) });
    return token;
  };
  return {
    /** a session token, or null when email or password is wrong */
    async login(email, password) {
      const a = await loadAuth(), want = Buffer.from(a.hash, 'base64');
      const got = await derive(password, Buffer.from(a.salt, 'base64'), a.iter, 32, 'sha256');
      const ok = want.length === got.length && timingSafeEqual(want, got);
      if (!ok || email.trim().toLowerCase() !== String(a.email).toLowerCase()) return null;
      return open(a);
    },
    /** For someone already logged in to the portal: the publish key it unlocked proves who they are, so no second
        password is needed. The key is used for this one question to GitHub and never stored or logged. */
    async loginWithPublishKey(key) {
      return /^(github_pat|gh[pousr])_\w{20,240}$/.test(key) && await mayPublish(key) ? open(await loadAuth()) : null;
    },
    async check(token) {
      if (!/^[0-9a-f]{64}$/.test(token)) return false;
      const s = await store.findSession(sha(token)); if (!s) return false;
      const a = await loadAuth();
      return s.login === sha(a.email + a.hash);
    },
    async logout(token) { await store.removeSession(sha(token)); },
  };
}
