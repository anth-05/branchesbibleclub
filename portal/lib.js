/* Branches Bible Club portal — shared helpers: config, login, session, GitHub API.

   How login works on a static site (GitHub Pages):
   - portal/auth.json holds the email, a salted PBKDF2 hash of the password and (once connected)
     the GitHub token, encrypted with a key derived from the same password. It is safe to be public
     only because the password is long and random.
   - Logging in checks the hash in the browser and decrypts the token. The token is what can
     actually change the website; without it the editor can't publish anything.
*/
export const DEFAULT_REPO = { owner: 'anth-05', repo: 'branchesbibleclub', branch: 'main' };
const ITER_MIN = 100000;
const enc = new TextEncoder(), dec = new TextDecoder();

/* ---------- small utils ---------- */
export const b64 = {
  from: (buf) => { const u = new Uint8Array(buf); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); },
  to: (str) => Uint8Array.from(atob(str.replace(/\s/g, '')), (c) => c.charCodeAt(0)),
};
export const utf8ToB64 = (s) => b64.from(enc.encode(s));
export const b64ToUtf8 = (s) => dec.decode(b64.to(s));
const store = {
  get(k) { try { return JSON.parse(sessionStorage.getItem(k) || localStorage.getItem(k)); } catch (_) { return null; } },
  set(k, v, keep) { try { (keep ? localStorage : sessionStorage).setItem(k, JSON.stringify(v)); } catch (_) {} },
  del(k) { try { sessionStorage.removeItem(k); localStorage.removeItem(k); } catch (_) {} },
};
export const local = {
  get(k, d = null) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (_) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (_) { return false; } },
  del(k) { try { localStorage.removeItem(k); } catch (_) {} },
};

/* ---------- repo settings (can be pointed at a test branch from Settings) ---------- */
export function repoConfig() { return { ...DEFAULT_REPO, ...(local.get('bbc-repo') || {}) }; }
export function setRepoConfig(c) { local.set('bbc-repo', c); }

/* ---------- crypto ---------- */
async function pbkdf2Bits(password, salt, iter) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  return crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, key, 256);
}
async function aesKey(password, salt, iter) {
  const bits = await pbkdf2Bits(password, salt, iter);
  return crypto.subtle.importKey('raw', bits, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
function sameBytes(a, b) { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i]; return d === 0; }

export async function hashPassword(password, iter = 310000) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await pbkdf2Bits(password, salt, iter);
  return { salt: b64.from(salt), iter, hash: b64.from(hash) };
}
export async function encryptToken(token, password, iter = 310000) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await aesKey(password, salt, iter);
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(token));
  return { salt: b64.from(salt), iv: b64.from(iv), iter, data: b64.from(data) };
}
async function decryptToken(t, password) {
  const key = await aesKey(password, b64.to(t.salt), t.iter);
  return dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64.to(t.iv) }, key, b64.to(t.data)));
}

/* ---------- auth.json ---------- */
export async function loadAuth() {
  const r = await fetch(new URL('auth.json?t=' + Date.now(), import.meta.url), { cache: 'no-store' });
  if (!r.ok) throw new Error('auth.json not found');
  return r.json();
}
/** Returns {email, token|null} on success, or null when email/password don't match. */
export async function checkLogin(auth, email, password) {
  if (!auth || (auth.iter || 0) < ITER_MIN) return null;
  const okEmail = email.trim().toLowerCase() === String(auth.email).toLowerCase();
  const bits = new Uint8Array(await pbkdf2Bits(password, b64.to(auth.salt), auth.iter));
  if (!sameBytes(bits, b64.to(auth.hash)) || !okEmail) return null;
  let token = null;
  if (auth.token) { try { token = await decryptToken(auth.token, password); } catch (_) { token = null; } }
  return { email: auth.email, token };
}

/* ---------- session ---------- */
const SKEY = 'bbc-session';
export function getSession() {
  const s = store.get(SKEY);
  if (!s || !s.email || (s.exp && Date.now() > s.exp)) return null;
  return s;
}
export function setSession({ email, token, reg }, keep) {
  store.del(SKEY);
  store.set(SKEY, { email, token: token || null, reg: reg || null, keep: !!keep, exp: Date.now() + (keep ? 30 : 1) * 864e5 }, keep);
}
export function updateSession(patch) { const s = getSession(); if (s) store.set(SKEY, { ...s, ...patch }, s.keep); }
export function logout() { store.del(SKEY); }

/* ---------- registrations API (server/ in this repo; the address is `api` in auth.json) ---------- */
const API_DOWN = 'The registrations can’t be opened right now. Check your internet and try again in a few minutes. Still not working? Ask your website team.';
export class ApiError extends Error { constructor(message, status) { super(message); this.status = status; } }
/** Render's free servers sleep: without an answer this keeps trying for about a minute. onWait is called when it has to wait. */
export async function apiCall(base, path, { method = 'GET', token, body, onWait, tries = 8 } = {}) {
  if (!base) throw new ApiError(API_DOWN, 0); // `api` is missing in auth.json
  const headers = { Accept: 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  if (body) headers['Content-Type'] = 'application/json';
  for (let i = 0; i < tries; i++) {
    if (i) { onWait?.(); await new Promise((r) => setTimeout(r, 8000)); }
    let r, j;
    try { r = await fetch(base + path, { method, headers, body: body && JSON.stringify(body), cache: 'no-store' }); j = await r.json(); } catch (_) { continue; }
    if (r.ok && j.ok) return j;
    // the reason is for the developer; the person only needs to know what to do
    if (r.status !== 401 && r.status !== 429) console.error('Registrations API:', r.status, j.error);
    throw new ApiError(r.status === 401 ? 'That password isn’t right.' : r.status === 429 ? 'Too many tries. Wait 15 minutes and try again.'
      : API_DOWN, r.status);
  }
  throw new ApiError(API_DOWN, 0);
}
export const wakeApi = (base) => { if (base) fetch(base + '/health').catch(() => {}); };

/** Hands the password from the login page to the editor, in this tab only. takePassed() deletes it at once. */
const PASS = 'bbc-pass';
export const passOn = (password) => { try { sessionStorage.setItem(PASS, password); } catch (_) {} };
export function takePassed() { try { const p = sessionStorage.getItem(PASS); sessionStorage.removeItem(PASS); return p; } catch (_) { return null; } }

/* ---------- GitHub REST API ---------- */
export class GitHub {
  constructor(token, cfg = repoConfig()) { this.token = token; this.cfg = cfg; }
  get base() { return `https://api.github.com/repos/${this.cfg.owner}/${this.cfg.repo}`; }
  async req(path, opts = {}) {
    const headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(opts.headers || {}) };
    if (this.token) headers.Authorization = 'Bearer ' + this.token;
    const r = await fetch(path.startsWith('http') ? path : this.base + path, { ...opts, headers, cache: 'no-store' });
    if (!r.ok) {
      let msg = r.status + ' ' + r.statusText;
      try { const j = await r.json(); if (j.message) msg = j.message; } catch (_) {}
      const e = new Error(msg); e.status = r.status; throw e;
    }
    return r.status === 204 ? null : r.json();
  }
  async repoInfo() { return this.req(''); }
  /** {text, sha} of a text file on the configured branch */
  async getText(path) {
    const j = await this.req(`/contents/${path}?ref=${encodeURIComponent(this.cfg.branch)}`);
    return { text: b64ToUtf8(j.content), sha: j.sha };
  }
  async list(path) {
    try { return await this.req(`/contents/${path}?ref=${encodeURIComponent(this.cfg.branch)}`); }
    catch (e) { if (e.status === 404) return []; throw e; }
  }
  /** One commit with many files. files: [{path, text}|{path, base64}] */
  async commit(files, message) {
    const br = encodeURIComponent(this.cfg.branch);
    const ref = await this.req(`/git/ref/heads/${br}`);
    const head = await this.req(`/git/commits/${ref.object.sha}`);
    const tree = [];
    for (const f of files) {
      const blob = await this.req('/git/blobs', { method: 'POST', body: JSON.stringify(f.base64 != null ? { content: f.base64, encoding: 'base64' } : { content: f.text, encoding: 'utf-8' }) });
      tree.push({ path: f.path, mode: '100644', type: 'blob', sha: blob.sha });
    }
    const t = await this.req('/git/trees', { method: 'POST', body: JSON.stringify({ base_tree: head.tree.sha, tree }) });
    const c = await this.req('/git/commits', { method: 'POST', body: JSON.stringify({ message, tree: t.sha, parents: [head.sha] }) });
    await this.req(`/git/refs/heads/${br}`, { method: 'PATCH', body: JSON.stringify({ sha: c.sha }) });
    return c;
  }
}
