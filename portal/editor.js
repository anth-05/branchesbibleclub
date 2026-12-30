/* Branches Bible Club — portal editor.

   The editor works directly on the website's own source files:
     src/site.html    one bilingual template (every text as <span lang="nl">…</span><span lang="en">…</span>)
     src/lessons.json the lessons
   It loads them, shows a live preview per language, lets you change everything, keeps an autosaved
   draft on this device and, on Publish, commits the changed files to GitHub. A GitHub Action then
   runs build.py, which writes index.html and nl/index.html exactly as before.

   Every element in the template gets a temporary data-tid="N" so a click in the preview can be
   traced back to the template. The ids are stripped before publishing. */
import { getSession, logout, updateSession, loadAuth, checkLogin, hashPassword, encryptToken, apiCall,
         GitHub, repoConfig, setRepoConfig, local, utf8ToB64, b64 } from './lib.js';

const session = getSession();
if (!session) location.replace('../');

/* ================= helpers ================= */
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const press = (group, btn) => group.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
const isTyping = () => { const a = document.activeElement; return a && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)); };
let tt; function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(tt); tt = setTimeout(() => t.classList.remove('on'), 2600); }

const LABELS = {
  nl: { '{{navlabel}}': 'Hoofdmenu', '{{brandlabel}}': 'Branches Bible Club, naar het begin', '{{langlabel}}': 'Taal', '{{vcardlabel}}': 'Kernvers', '{{totoplabel}}': 'Naar boven',
        '{{heroalt}}': 'Illustratie: vier vrouwen op een kleed met opengeslagen Bijbels, koffie, croissants en kaarsjes, met het logo van Branches Bible Club' },
  en: { '{{navlabel}}': 'Main menu', '{{brandlabel}}': 'Branches Bible Club, back to top', '{{langlabel}}': 'Language', '{{vcardlabel}}': 'Anchor verse', '{{totoplabel}}': 'Back to top',
        '{{heroalt}}': 'Illustration: four women on a rug with open Bibles, coffee, croissants and candles, with the Branches Bible Club logo' },
};
const NUMERALS = ['i', 'ii', 'iii', 'iv', 'v', 'vi'];
const SECTION_NAMES = { vers: 'Anchor verse', ranken: 'Why “Branches”', lessen: 'Lessons', over: 'About us', vragen: 'Questions', kom: 'Join us', privacy: 'Privacy' };
const COLOR_VARS = [['--bg', 'Background'], ['--paper', 'Cards & paper'], ['--oat', 'Warm accents'], ['--terra', 'Buttons & accents'], ['--walnut', 'Dark sections & text'], ['--gold', 'Highlights'], ['--leaf', 'Leaves']];
const PRESETS = [
  ['Sage morning', { '--bg': '#E4E9D6', '--paper': '#F8FAF2', '--oat': '#CFD9B4', '--terra': '#4E6B3A', '--walnut': '#26301F', '--gold': '#D9A441', '--leaf': '#5F8A3A' }],
  ['Rose evening', { '--bg': '#F3DCD6', '--paper': '#FDF4F1', '--oat': '#E9BFB3', '--terra': '#9C3B4E', '--walnut': '#3A2228', '--gold': '#E0A458', '--leaf': '#6E8B4E' }],
  ['Linen & navy', { '--bg': '#EDE7DC', '--paper': '#FBF8F2', '--oat': '#D9CDB7', '--terra': '#2F4A6B', '--walnut': '#1F2A38', '--gold': '#D8A548', '--leaf': '#5F8A3A' }],
];
const DEFAULT_FONTS = { head: 'Newsreader', body: 'Figtree', hand: 'Shantell Sans' };
const LOCAL_ASSETS = ['assets/branches-bible-club-vrouwen-bijbelstudie.webp', 'assets/branches-bible-club-vrouwen-bijbelstudie.jpg', 'assets/logo.png', 'assets/og-en.jpg', 'assets/og-nl.jpg'];
const ROOT_URL = new URL('../', import.meta.url).href;
const EDITABLE = 'h1,h2,h3,h4,p,li,a,button,img,blockquote,q,figcaption,dt,dd,summary,small,b,strong,label';
const BLOCK = 'section,header,footer,article,aside,figure,form,details,dl,ol,ul,div,hr';

/* ================= state ================= */
const S = {
  tpl: null, lessons: [], lang: 'en', theme: null, baseColors: {},
  base: { site: '', siteSer: '', siteSha: null, lessons: '[]', lessonsSha: null },
  source: 'github', pending: {}, changes: new Set(), hist: [], fut: [], lastLabel: '', lastT: 0,
  sel: null, editing: null, scrollY: 0, zoom: 1, choosing: false, lessonIdx: -1, lessonLang: 'en', media: [],
};
let gh = new GitHub(session.token, repoConfig());
const DRAFT_KEY = () => { const c = repoConfig(); return `bbc-draft:${c.owner}/${c.repo}@${c.branch}`; };

/* ================= template (de)serialisation ================= */
function parseTpl(html) {
  const d = new DOMParser().parseFromString(html, 'text/html');
  assignTids(d);
  return d;
}
let nextTid = 1;
function assignTids(d) {
  let max = 0;
  for (const el of d.querySelectorAll('[data-tid]')) max = Math.max(max, +el.getAttribute('data-tid'));
  nextTid = Math.max(nextTid, max + 1);
  for (const el of d.body.querySelectorAll('*')) if (!el.hasAttribute('data-tid')) el.setAttribute('data-tid', nextTid++);
}
function serialize(d, keepTids) {
  let h = '<!DOCTYPE html>\n' + d.documentElement.outerHTML + '\n';
  if (!keepTids) h = h.replace(/ data-tid="\d+"/g, '');
  // keep the hand-written style of src/site.html so GitHub diffs stay small
  return h.replace(/^(<!DOCTYPE html>\n<html[^>]*>)<head>/, '$1\n<head>')
    .replace(/ (crossorigin|novalidate|required|disabled|checked|hidden|open|async|defer|multiple|readonly|selected|playsinline|muted|autoplay|loop|controls)=""/g, ' $1')
    .replace(/\s*<\/body>\s*<\/html>\s*$/, '\n</body>\n</html>\n')
    .replace(/<(path|circle|rect|use|line|ellipse|polygon|polyline|stop)(\s[^<>]*)?><\/\1>/g, '<$1$2/>');
}
const T = (tid) => tid && S.tpl.querySelector(`[data-tid="${tid}"]`);
const P = (tid) => { const d = frameDoc(); return d && tid ? d.querySelector(`[data-tid="${tid}"]`) : null; };
const frameDoc = () => { try { return $('#site').contentDocument; } catch (_) { return null; } };

/* ================= lessons rendering (same output as build.py) ================= */
function renderLessons(lessons, lang) {
  return lessons.map((l) => {
    const keys = (l.keys || []).map((k, i) => `<li><i aria-hidden="true">${NUMERALS[i] || i + 1}</i><span><strong>${esc(k[lang]?.[0])}</strong> ${esc(k[lang]?.[1])}</span></li>`).join('');
    const asks = (l.ask?.[lang] || []).map((q) => `<p>${esc(q)}</p>`).join('');
    const summary = lang === 'nl' ? 'Om over na te denken &amp; gebed' : 'To reflect on &amp; pray';
    const pray = lang === 'nl' ? 'Gebed' : 'Prayer';
    return `<article class="entry" id="sessie-${esc(l.n)}" aria-labelledby="les-${esc(l.n)}"><p class="date"><b>${esc(l.n)}</b>${esc(l.date?.[lang])}</p><div>`
      + `<p class="label">${esc(l.ref?.[lang])}</p><h3 id="les-${esc(l.n)}">${esc(l.title?.[lang])}</h3><ol class="keys">${keys}</ol>`
      + `<details><summary>${summary}</summary><div class="in">${asks}<p class="pray"><span class="label">${pray}</span>${esc(l.pray?.[lang])}</p></div></details></div></article>`;
  }).join('\n');
}

/* ================= theme (stored in <style id="portal-theme" data-portal='{…}'>) ================= */
function readTheme() {
  const main = [...S.tpl.head.querySelectorAll('style')].find((s) => s.id !== 'portal-theme');
  S.baseColors = {};
  if (main) for (const [k] of COLOR_VARS) { const m = main.textContent.match(new RegExp(k.replace(/-/g, '\\-') + ':\\s*(#[0-9a-fA-F]{3,8})')); if (m) S.baseColors[k] = m[1]; }
  const el = S.tpl.getElementById('portal-theme');
  let t = {};
  try { t = el ? JSON.parse(el.getAttribute('data-portal') || '{}') : {}; } catch (_) {}
  S.theme = { colors: t.colors || {}, fonts: { ...DEFAULT_FONTS, ...(t.fonts || {}) }, scale: t.scale || 100 };
}
const PX_CSS = `.px-hidden{display:none!important}
@media(min-width:1025px){.px-hide-d{display:none!important}}
@media(min-width:601px) and (max-width:1024px){.px-hide-t{display:none!important}}
@media(max-width:600px){.px-hide-m{display:none!important}}
.px-narrow{max-width:760px}.px-narrow>*+*{margin-top:16px}
.px-split{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:48px;align-items:center}.px-split .stack{gap:16px}
.px-split img,.px-gallery img{display:block;width:100%;height:auto;border-radius:24px}
.px-verse{background:var(--walnut);color:var(--paper);text-align:center}
.px-verse blockquote{margin:0 auto;max-width:28ch;font:400 clamp(30px,4vw,48px)/1.2 Newsreader,Georgia,serif}
.px-verse .label{color:var(--gold);margin-top:18px}
.px-cards{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:18px;margin-top:28px}
.px-cards>div{background:var(--paper);border-radius:24px;padding:28px;display:flex;flex-direction:column;gap:10px}
.px-gallery{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px;margin-top:28px}.px-gallery img{aspect-ratio:1;object-fit:cover;border-radius:18px}
.px-faq{max-width:760px}.px-faq details{border-top:1px solid var(--line);padding:18px 0}.px-faq summary{cursor:pointer;font-weight:600;font-size:18px}.px-faq details p{margin-top:10px;color:var(--body)}
.px-cta{background:var(--terra);color:var(--terraInk);border-radius:32px;padding:clamp(32px,5vw,56px);display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:24px}
.px-cta p{color:var(--onTerra)}.px-cta .btn{background:var(--paper);color:var(--terraText);box-shadow:0 4px 0 rgba(0,0,0,.2)}
.px-btnrow{display:flex;justify-content:center}
@media(max-width:900px){.px-split,.px-cards,.px-gallery{grid-template-columns:minmax(0,1fr)}}`;
function themeCSS() {
  const { colors, fonts, scale } = S.theme, out = [];
  const vars = Object.entries(colors).map(([k, v]) => `${k}:${v}`);
  if (colors['--walnut']) vars.push(`--ink:${colors['--walnut']}`);
  if (colors['--terra']) vars.push(`--terraText:color-mix(in srgb,${colors['--terra']} 86%,#000)`);
  if (vars.length) out.push(`:root{${vars.join(';')}}`);
  const q = (f) => (/\s/.test(f) && !/^system/.test(f) ? `"${f}"` : f);
  if (fonts.head !== DEFAULT_FONTS.head) out.push(`h1,h2,h3,.serif,blockquote,.bub,.vcard q,.date b,.brand b{font-family:${q(fonts.head)},Georgia,serif!important}`);
  if (fonts.body !== DEFAULT_FONTS.body) out.push(`body,.lang a,.when i{font-family:${q(fonts.body)},system-ui,sans-serif!important}`);
  if (fonts.hand !== DEFAULT_FONTS.hand) out.push(`.note,.hand,.hi,.btn,.bub small,.day,.photo figcaption,.tag{font-family:${q(fonts.hand)},cursive!important}`);
  if (scale !== 100) out.push(`body{zoom:${scale / 100}}`);
  out.push(PX_CSS);
  return out.join('\n');
}
function writeTheme() {
  let el = S.tpl.getElementById('portal-theme');
  if (!el) {
    el = S.tpl.createElement('style'); el.id = 'portal-theme';
    const main = [...S.tpl.head.querySelectorAll('style')].pop();
    main ? main.after(el) : S.tpl.head.append(el);
    el.before(S.tpl.createTextNode('\n'));
  }
  const data = { colors: S.theme.colors };
  if (JSON.stringify(S.theme.fonts) !== JSON.stringify(DEFAULT_FONTS)) data.fonts = S.theme.fonts;
  if (S.theme.scale !== 100) data.scale = S.theme.scale;
  el.setAttribute('data-portal', JSON.stringify(data));
  el.textContent = '\n' + themeCSS() + '\n';
  const fd = frameDoc();
  if (fd && fd.head) {
    let p = fd.getElementById('portal-theme');
    if (!p) { p = fd.createElement('style'); p.id = 'portal-theme'; fd.head.append(p); }
    p.textContent = el.textContent;
  }
}

/* ================= preview ================= */
const PREVIEW_CSS = `span[lang]:has(> a, > div, > p, > button){display:contents}
[data-bbc-hover]{outline:2px dashed #2F6FDB!important;outline-offset:2px}
[data-bbc-sel]{outline:2.5px solid #2F6FDB!important;outline-offset:2px}
[contenteditable=true]{outline:2.5px solid #EBA53A!important;outline-offset:3px;cursor:text}
.px-hidden[data-bbc-sel]{display:block!important;opacity:.35}
html{scroll-behavior:auto!important}`;
function previewHTML(forTab) {
  let h = serialize(S.tpl, !forTab);
  h = h.replace('{{lessons}}', renderLessons(S.lessons, S.lang));
  const today = new Date().toISOString().slice(0, 10);
  const map = { '{{lang}}': S.lang, '{{root}}': '', '{{url}}': ROOT_URL, '{{alt_url}}': ROOT_URL, '{{base}}': ROOT_URL, '{{updated}}': today, ...LABELS[S.lang] };
  for (const [k, v] of Object.entries(map)) h = h.split(k).join(esc(v));
  for (const [path, f] of Object.entries(S.pending)) h = h.split(path).join(f.url);
  const d = new DOMParser().parseFromString(h, 'text/html');
  for (const el of d.querySelectorAll('[lang]')) {
    if (el === d.documentElement) continue;
    const l = el.getAttribute('lang');
    if ((l === 'nl' || l === 'en') && l !== S.lang && !el.hasAttribute('hreflang')) el.remove();
  }
  d.querySelectorAll('template[data-lang]').forEach((t) => t.remove());
  const base = d.createElement('base'); base.href = ROOT_URL; d.head.prepend(base);
  if (!forTab) {
    const st = d.createElement('style'); st.textContent = PREVIEW_CSS + '\n' + PX_CSS; d.head.append(st);
    d.querySelectorAll('details').forEach((x) => x.setAttribute('open', '')); // so every answer can be clicked and edited
  }
  return '<!DOCTYPE html>\n' + d.documentElement.outerHTML;
}
function render() {
  const d = frameDoc();
  if (d && d.defaultView) S.scrollY = d.defaultView.scrollY;
  stopEditing(false);
  $('#site').srcdoc = previewHTML(false);
}
const renderSoon = debounce(render, 350);
$('#site').addEventListener('load', () => {
  const d = frameDoc(); if (!d || !d.body) return;
  d.defaultView.scrollTo({ top: S.scrollY, behavior: 'instant' });
  hookPreview(d);
  if (S.sel && P(S.sel)) P(S.sel).setAttribute('data-bbc-sel', ''); else if (S.sel && !T(S.sel)) deselect();
  if (S.sel) fillInspector();
});

function pickTarget(t) {
  if (!t || t.nodeType !== 1) t = t?.parentElement;
  if (!t) return null;
  const ls = t.closest('[lang]:not(html):not([hreflang])');
  let el = t.closest(EDITABLE);
  if (ls) { const p = ls.tagName === 'SPAN' ? ls.parentElement : ls; if (!el || el.contains(p)) el = p; }
  if (!el || !el.hasAttribute('data-tid')) el = (el || t).closest('[data-tid]');
  return el;
}
function hookPreview(d) {
  let hov = null;
  d.addEventListener('mouseover', (e) => {
    if (S.editing) return;
    const el = e.target.closest?.('article.entry') ? e.target.closest('article.entry') : pickTarget(e.target);
    if (hov && hov !== el) hov.removeAttribute('data-bbc-hover');
    hov = el; if (el && !el.hasAttribute('data-bbc-sel')) el.setAttribute('data-bbc-hover', '');
  });
  d.addEventListener('mouseleave', () => hov && hov.removeAttribute('data-bbc-hover'));
  d.addEventListener('click', (e) => {
    if (S.editing && S.editing.contains(e.target)) return;
    if (e.target.closest('a,button,summary,label,input,form')) e.preventDefault();
    const entry = e.target.closest('article.entry');
    if (entry) { e.preventDefault(); const i = S.lessons.findIndex((l) => 'sessie-' + l.n === entry.id); if (i >= 0) { openTab('lessons'); openLesson(i); } return; }
    const el = pickTarget(e.target);
    if (el) { e.preventDefault(); select(el.getAttribute('data-tid')); }
  }, true);
  d.addEventListener('dblclick', (e) => { const el = pickTarget(e.target); if (el && kindOf(T(el.getAttribute('data-tid'))) !== 'Picture') { select(el.getAttribute('data-tid')); startEditing(); } }, true);
  d.addEventListener('submit', (e) => e.preventDefault(), true);
  d.addEventListener('keydown', onKey);
}

/* ================= language targets (where the EN / NL text of an element lives) ================= */
const isLang = (el) => { const l = el.getAttribute('lang'); return (l === 'nl' || l === 'en') && !el.hasAttribute('hreflang'); };
const langKids = (el) => [...el.children].filter(isLang);
function langRoot(t) { let n = t; while (n && n !== S.tpl.body) { if (n.nodeType === 1 && isLang(n)) return n; n = n.parentElement; } return null; }
function twin(t, L) {
  const A = langRoot(t); if (!A) return null; if (A.getAttribute('lang') === L) return t;
  const sibs = (lang) => [...A.parentElement.children].filter((c) => c.tagName === A.tagName && c.getAttribute('lang') === lang);
  const A2 = sibs(L)[sibs(A.getAttribute('lang')).indexOf(A)]; if (!A2) return null;
  const path = []; for (let n = t; n !== A; n = n.parentElement) path.unshift([...n.parentElement.children].indexOf(n));
  let m = A2; for (const i of path) { m = m.children[i]; if (!m) return null; }
  return m.tagName === t.tagName ? m : null;
}
/** a FAQ question (or its heading) means the whole question + answer */
const itemOf = (t) => (t && t.closest('summary') ? t.closest('details') : t);
/** the element itself plus its other-language copy, if it has one */
const withTwin = (t) => { const o = twin(t, langRoot(t)?.getAttribute('lang') === 'en' ? 'nl' : 'en'); return o && o !== t ? [t, o] : [t]; };
const INLINE_ONLY = (el) => [...el.querySelectorAll('*')].every((c) => /^(EM|STRONG|B|I|BR|SPAN|U|SMALL|SVG|USE)$/i.test(c.tagName));
function textFor(t, L) {
  const root = langRoot(t);
  if (root) {
    if (root.getAttribute('lang') === L) return { el: t };
    const o = twin(t, L);
    return o ? { el: o } : { none: `Only shown on the ${root.getAttribute('lang') === 'en' ? 'English' : 'Dutch'} page.` };
  }
  const kids = langKids(t);
  if (kids.length) { const c = kids.find((k) => k.getAttribute('lang') === L); return c ? { el: c } : { create: true }; }
  if (!INLINE_ONLY(t)) return { none: 'This holds several items. Click one of them to edit its text.' };
  return { el: t, shared: true };
}
function ensureLangSpan(t, L) {
  const r = textFor(t, L);
  if (r.el && !r.shared) return r.el;
  if (r.none) return null;
  if (r.shared) {
    const old = t.innerHTML;
    t.innerHTML = `<span lang="nl">${old}</span><span lang="en">${old}</span>`;
    assignTids(S.tpl);
    render();
    return langKids(t).find((k) => k.getAttribute('lang') === L);
  }
  const span = S.tpl.createElement('span'); span.setAttribute('lang', L);
  L === 'nl' ? t.prepend(span) : t.append(span);
  assignTids(S.tpl);
  return span;
}
function cleanHTML(html) {
  const box = S.tpl.createElement('div'); box.innerHTML = html;
  box.querySelectorAll('[style]').forEach((e) => { if (!e.closest('svg')) e.removeAttribute('style'); });
  box.querySelectorAll('font,div,p').forEach((e) => { e.after(...e.childNodes); if (e.tagName !== 'FONT') e.after(S.tpl.createElement('br')); e.remove(); });
  box.querySelectorAll('[data-bbc-sel],[data-bbc-hover],[contenteditable]').forEach((e) => { e.removeAttribute('data-bbc-sel'); e.removeAttribute('data-bbc-hover'); e.removeAttribute('contenteditable'); });
  return box.innerHTML.replace(/(<br>)+$/, '');
}

/* ================= history, draft, status ================= */
function snapshot() { return { site: serialize(S.tpl, true), lessons: JSON.stringify(S.lessons), sel: S.sel }; }
function checkpoint(label) {
  const now = Date.now();
  if (label && label === S.lastLabel && now - S.lastT < 1500) { S.lastT = now; return; }
  S.hist.push(snapshot()); if (S.hist.length > 100) S.hist.shift();
  S.fut = []; S.lastLabel = label; S.lastT = now;
}
function changed(label) { if (label) S.changes.add(label); saveDraftSoon(); updateStatus(); syncHistoryButtons(); }
function restore(snap) {
  S.tpl = parseTpl(snap.site); S.lessons = JSON.parse(snap.lessons); S.sel = snap.sel;
  readTheme(); refreshPanels(); render(); saveDraftSoon(); updateStatus(); syncHistoryButtons();
}
function undo() { if (!S.hist.length) return; stopEditing(false); S.fut.push(snapshot()); restore(S.hist.pop()); S.lastLabel = ''; toast('Undone'); }
function redo() { if (!S.fut.length) return; stopEditing(false); S.hist.push(snapshot()); restore(S.fut.pop()); S.lastLabel = ''; toast('Redone'); }
function syncHistoryButtons() { $('#undo').disabled = !S.hist.length; $('#redo').disabled = !S.fut.length; }
function isDirty() {
  return serialize(S.tpl, false) !== S.base.siteSer || JSON.stringify(S.lessons) !== JSON.stringify(JSON.parse(S.base.lessons)) || Object.keys(S.pending).length > 0;
}
function setStatus(text, cls) { const s = $('#status'); s.className = 'status' + (cls ? ' ' + cls : ''); s.lastElementChild.textContent = text; }
function updateStatus() { isDirty() ? setStatus('Draft saved · not published', 'warn') : setStatus('Up to date with the website'); }
const saveDraftSoon = debounce(saveDraft, 500);
function saveDraft() {
  if (!S.tpl) return;
  if (!isDirty()) { local.del(DRAFT_KEY()); return; }
  const pending = {};
  for (const [p, f] of Object.entries(S.pending)) pending[p] = { b64: f.b64, w: f.w, h: f.h };
  const draft = { site: serialize(S.tpl, true), lessons: S.lessons, baseSha: S.base.siteSha, changes: [...S.changes], at: Date.now(), pending };
  if (!local.set(DRAFT_KEY(), draft)) { delete draft.pending; local.set(DRAFT_KEY(), draft); toast('Draft saved, but new photos are too big to keep after closing. Publish soon.'); }
}

/* ================= loading ================= */
async function load() {
  const local_ = /^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)$/.test(location.hostname) || location.protocol === 'file:';
  let site, lessons, siteSha = null, lessonsSha = null;
  try {
    if (local_) throw new Error('local');
    const a = await gh.getText('src/site.html'), b = await gh.getText('src/lessons.json');
    site = a.text; siteSha = a.sha; lessons = b.text; lessonsSha = b.sha; S.source = 'github';
  } catch (e) {
    try {
      const [a, b] = await Promise.all([fetch(ROOT_URL + 'src/site.html', { cache: 'no-store' }), fetch(ROOT_URL + 'src/lessons.json', { cache: 'no-store' })]);
      if (!a.ok || !b.ok) throw new Error('missing');
      site = await a.text(); lessons = await b.text(); S.source = local_ ? 'local' : 'site';
    } catch (_) {
      $('#loaderMsg').textContent = 'Couldn’t load the website files. Open the portal through a web server (VS Code: Live Server) or check your connection.';
      $('.spin').hidden = true; return;
    }
  }
  S.base = { site, siteSer: serialize(parseTpl(site), false), siteSha, lessons, lessonsSha };
  S.tpl = parseTpl(site); S.lessons = JSON.parse(lessons);
  const draft = local.get(DRAFT_KEY());
  if (draft && draft.site) {
    S.tpl = parseTpl(draft.site); S.lessons = draft.lessons; S.changes = new Set(draft.changes || []);
    for (const [p, f] of Object.entries(draft.pending || {})) S.pending[p] = { ...f, url: URL.createObjectURL(new Blob([b64.to(f.b64)], { type: 'image/webp' })) };
    const stale = S.source === 'github' && draft.baseSha && draft.baseSha !== siteSha;
    showBanner(`${stale ? 'The website changed since your draft. ' : ''}Your unpublished changes from ${new Date(draft.at).toLocaleString()} are back.`, 'Discard draft', discardDraft);
  }
  if (S.source === 'local') showBanner('Editing the local copy of the website. Publishing still sends it to GitHub.', null, null, true);
  if (S.source === 'site') showBanner('Couldn’t reach GitHub, so this is the published copy. Publishing will still work once GitHub is reachable.', null, null, true);
  readTheme(); refreshPanels(); render(); updateStatus(); loadMedia();
  $('#loader').classList.add('off');
  loadRegistrations().then(() => regMsg()); // shows the number of new registrations on the tab
}
function showBanner(text, action, fn, append) {
  const b = $('#banner'); b.hidden = false;
  const p = document.createElement('div'); p.style.cssText = 'display:flex;gap:8px;align-items:center;flex-wrap:wrap;width:100%';
  p.innerHTML = `<span style="flex:1">${esc(text)}</span>`;
  if (action) { const btn = document.createElement('button'); btn.type = 'button'; btn.textContent = action; btn.onclick = fn; p.append(btn); }
  const x = document.createElement('button'); x.type = 'button'; x.textContent = '✕'; x.setAttribute('aria-label', 'Dismiss'); x.onclick = () => { p.remove(); if (!b.children.length) b.hidden = true; }; p.append(x);
  if (!append) b.innerHTML = '';
  b.append(p);
}
function discardDraft() {
  dialog('Discard your draft?', '<p>All unpublished changes on this device will be thrown away. This can’t be undone.</p>', [
    ['Keep it', 'ghost'], ['Discard', '', () => {
      local.del(DRAFT_KEY()); S.pending = {}; S.changes.clear(); S.hist = []; S.fut = [];
      S.tpl = parseTpl(S.base.site); S.lessons = JSON.parse(S.base.lessons); S.sel = null;
      readTheme(); deselect(); refreshPanels(); render(); updateStatus(); syncHistoryButtons(); $('#banner').hidden = true; toast('Draft discarded');
    }]]);
}

/* ================= panels ================= */
function openTab(name) {
  $$('.rail [role=tab]').forEach((x) => x.setAttribute('aria-selected', String(x.dataset.tab === name)));
  $$('.panel [role=tabpanel]').forEach((p) => (p.hidden = p.id !== 'p-' + name));
  $('#panel').classList.add('open');
  if (name === 'registrations') openRegistrations();
}
$$('.rail [role=tab]').forEach((b) => b.addEventListener('click', () => {
  const wasOn = b.getAttribute('aria-selected') === 'true' && $('#panel').classList.contains('open');
  openTab(b.dataset.tab); if (wasOn && matchMedia('(max-width:860px)').matches) $('#panel').classList.remove('open');
}));
$$('[data-goto]').forEach((b) => b.addEventListener('click', () => openTab(b.dataset.goto)));
function refreshPanels() { renderSections(); renderColors(); renderFonts(); renderLessonList(); fillSettings(); if (S.lessonIdx >= 0) S.lessonIdx < S.lessons.length ? renderLessonForm() : closeLesson(); }

/* ---------- sections ---------- */
const topBlocks = () => {
  const main = S.tpl.querySelector('main');
  return [S.tpl.querySelector('body > header'), ...[...main.children].filter((c) => c.tagName !== 'SPAN' && c.tagName !== 'SCRIPT'), S.tpl.querySelector('body > footer')].filter(Boolean);
};
const firstText = (el) => { const h = el.querySelector('h1,h2,h3'); if (!h) return ''; const t = textFor(h, S.lang); return (t.el || h).textContent.trim().slice(0, 28); };
function sectionName(el) {
  if (el.getAttribute('data-px-name')) return el.getAttribute('data-px-name') + (firstText(el) ? ': ' + firstText(el) : '');
  if (el.tagName === 'HEADER') return 'Header & menu';
  if (el.tagName === 'FOOTER') return 'Footer';
  if (el.tagName === 'HR') return 'Divider';
  if (el.classList.contains('hero')) return 'Top of page';
  return SECTION_NAMES[el.id] || firstText(el) || 'Section';
}
function sectionOf(el) { const main = S.tpl.querySelector('main'); let n = el; while (n && n.parentElement && n.parentElement !== main && n.tagName !== 'HEADER' && n.tagName !== 'FOOTER') n = n.parentElement; return n && (n.parentElement === main || n.tagName === 'HEADER' || n.tagName === 'FOOTER') ? n : null; }
const TRASH = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg>';
const EYE = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
const EYE_OFF = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3l18 18M10.6 5.1A10.5 10.5 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.1 3.9M6.6 6.6C3.8 8.4 2 12 2 12s3.6 7 10 7a9.7 9.7 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>';
function renderSections() {
  const selSec = S.sel && T(S.sel) ? sectionOf(T(S.sel)) : null;
  $('#layers').innerHTML = topBlocks().map((el) => {
    const fixed = el.tagName === 'HEADER' || el.tagName === 'FOOTER', off = el.classList.contains('px-hidden'), tid = el.getAttribute('data-tid'), n = esc(sectionName(el));
    return `<li data-tid="${tid}" class="${off ? 'off' : ''} ${selSec === el ? 'on' : ''}" ${fixed ? '' : 'draggable="true"'}>
      <span class="grip" aria-hidden="true">${fixed ? '' : '<svg width="12" height="18" viewBox="0 0 12 18" fill="currentColor"><circle cx="3" cy="3" r="1.6"/><circle cx="9" cy="3" r="1.6"/><circle cx="3" cy="9" r="1.6"/><circle cx="9" cy="9" r="1.6"/><circle cx="3" cy="15" r="1.6"/><circle cx="9" cy="15" r="1.6"/></svg>'}</span>
      <span class="nm" role="button" tabindex="0">${n}</span>
      ${fixed ? '' : `<button class="icon-btn mv" type="button" data-mv="-1" aria-label="Move ${n} up">↑</button><button class="icon-btn mv" type="button" data-mv="1" aria-label="Move ${n} down">↓</button>`}
      ${fixed ? '' : `<button class="icon-btn" type="button" data-eye aria-label="${off ? 'Show' : 'Hide'} ${n}" aria-pressed="${off}">${off ? EYE_OFF : EYE}</button><button class="icon-btn del" type="button" data-del aria-label="Delete ${n}" title="Delete">${TRASH}</button>`}</li>`;
  }).join('');
  const seen = new Set(), hidden = [];
  for (const el of S.tpl.body.querySelectorAll('.px-hidden')) { if (topBlocks().includes(el) || seen.has(el)) continue; withTwin(el).forEach((x) => seen.add(x)); hidden.push(el); }
  $('#hiddenGroup').hidden = !hidden.length;
  const label = (el) => { if (el.tagName === 'DETAILS') { const q = (twin(el, S.lang) || el).querySelector('summary'); return 'Question: ' + (q?.textContent || '').trim(); } return kindOf(el) + ': ' + ((textFor(el, S.lang).el || el).textContent || el.getAttribute('alt') || '').trim(); };
  $('#hiddenList').innerHTML = hidden.map((el) => `<li data-tid="${el.getAttribute('data-tid')}"><span class="nm">${esc(label(el).slice(0, 40) || '…')}</span><button class="btn ghost small-btn" type="button" data-show>Show</button><button class="icon-btn del" type="button" data-del aria-label="Delete" title="Delete">${TRASH}</button></li>`).join('');
}
$('#layers').addEventListener('click', (e) => {
  const li = e.target.closest('li'); if (!li) return;
  const el = T(li.dataset.tid); if (!el) return;
  const mv = e.target.closest('[data-mv]');
  if (mv) { moveBlock(el, +mv.dataset.mv); return; }
  if (e.target.closest('[data-del]')) { deleteEl(el); return; }
  if (e.target.closest('[data-eye]')) {
    checkpoint(); const off = el.classList.toggle('px-hidden'); if (!el.classList.length) el.removeAttribute('class');
    const p = P(li.dataset.tid); if (p) p.classList.toggle('px-hidden', off);
    renderSections(); changed(`${off ? 'Hid' : 'Showed'} section “${sectionName(el)}”`); return;
  }
  select(li.dataset.tid, true);
});
$('#layers').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('.nm')) e.target.click(); });
$('#hiddenList').addEventListener('click', (e) => {
  const li = e.target.closest('li'); if (!li) return;
  if (e.target.closest('[data-del]')) { deleteEl(T(li.dataset.tid)); return; }
  if (!e.target.closest('[data-show]')) return;
  const el = T(li.dataset.tid); checkpoint(); for (const x of withTwin(el)) { x.classList.remove('px-hidden'); if (!x.classList.length) x.removeAttribute('class'); }
  render(); renderSections(); changed('Showed a hidden element');
});
let dragTid = null;
$('#layers').addEventListener('dragstart', (e) => { const li = e.target.closest('li[draggable]'); if (!li) return; dragTid = li.dataset.tid; e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', dragTid); } catch (_) {} });
$('#layers').addEventListener('dragover', (e) => { const li = e.target.closest('li[draggable]'); if (!li || !dragTid) return; e.preventDefault(); $$('#layers li').forEach((x) => x.classList.toggle('drop-above', x === li)); });
$('#layers').addEventListener('dragend', () => { dragTid = null; $$('#layers li').forEach((x) => x.classList.remove('drop-above')); });
$('#layers').addEventListener('drop', (e) => {
  e.preventDefault(); const li = e.target.closest('li[draggable]'); const from = T(dragTid), to = li && T(li.dataset.tid);
  $$('#layers li').forEach((x) => x.classList.remove('drop-above'));
  if (!from || !to || from === to) return;
  checkpoint(); to.before(from); render(); renderSections(); changed(`Moved section “${sectionName(from)}”`); dragTid = null;
});
function moveBlock(el, dir) {
  const sib = dir < 0 ? el.previousElementSibling : el.nextElementSibling;
  if (!sib || sib.tagName === 'SPAN' && sib.id === 'top' || sib.tagName === 'SCRIPT') { toast(dir < 0 ? 'Already at the top' : 'Already at the bottom'); return; }
  checkpoint(); dir < 0 ? sib.before(el) : sib.after(el);
  render(); renderSections(); changed(`Moved “${sectionName(el) || kindOf(el)}”`);
}

/* ---------- add sections ---------- */
const IMG = '{{root}}assets/branches-bible-club-vrouwen-bijbelstudie.webp';
const bi = (nl, en) => `<span lang="nl">${nl}</span><span lang="en">${en}</span>`;
const SNIPPETS = {
  text: ['Text block', `<section class="px-sec"><div class="wrap px-narrow"><p class="note">${bi('een nieuw stukje', 'a new note')}</p><h2>${bi('Nieuwe kop', 'New heading')}</h2><p class="lead">${bi('Schrijf hier je tekst. Dubbelklik om te typen.', 'Write your text here. Double-click to type.')}</p></div></section>`],
  split: ['Text + image', `<section class="px-sec"><div class="wrap px-split"><div class="stack"><p class="note">${bi('even voorstellen', 'say hello')}</p><h2>${bi('Kop naast een foto', 'A heading beside a photo')}</h2><p class="lead">${bi('Vertel hier meer. Klik op de foto om een andere te kiezen.', 'Tell more here. Click the photo to choose another one.')}</p></div><img src="${IMG}" alt="" loading="lazy" width="722" height="736"></div></section>`],
  verse: ['Bible verse', `<section class="px-sec px-verse"><div class="wrap"><blockquote>${bi('“Blijft in Mij, en Ik in u.”', '“Remain in me, and I in you.”')}</blockquote><p class="label">${bi('Johannes 15:4 · Statenvertaling', 'John 15:4 · World English Bible')}</p></div></section>`],
  cards: ['Three cards', `<section class="px-sec"><div class="wrap"><h2>${bi('Drie dingen', 'Three things')}</h2><div class="px-cards">${[1, 2, 3].map((i) => `<div><h3>${bi('Kaart ' + i, 'Card ' + i)}</h3><p>${bi('Een korte tekst over dit punt.', 'A short line about this point.')}</p></div>`).join('')}</div></div></section>`],
  gallery: ['Photo gallery', `<section class="px-sec"><div class="wrap"><h2>${bi('Foto’s', 'Photos')}</h2><div class="px-gallery">${[1, 2, 3].map(() => `<img src="${IMG}" alt="" loading="lazy" width="722" height="736">`).join('')}</div></div></section>`],
  faq: ['Questions', `<section class="px-sec"><div class="wrap px-faq"><h2>${bi('Vragen', 'Questions')}</h2>${[1, 2, 3].map((i) => `<details><summary>${bi('Vraag ' + i + '?', 'Question ' + i + '?')}</summary><p>${bi('Het antwoord.', 'The answer.')}</p></details>`).join('')}</div></section>`],
  cta: ['Call to action', `<section class="px-sec"><div class="wrap"><div class="px-cta"><div><h2>${bi('Schuif aan', 'Pull up a chair')}</h2><p>${bi('Er is altijd plek voor nog iemand.', 'There’s always room for one more.')}</p></div><a class="btn" href="#kom">${bi('Kom erbij', 'Join us')}</a></div></div></section>`],
  button: ['Button', `<section class="px-sec" style="padding-block:24px"><div class="wrap px-btnrow"><a class="btn" href="#kom">${bi('Kom erbij', 'Join us')}</a></div></section>`],
};
$$('[data-snip]').forEach((b) => b.addEventListener('click', () => addSection(b.dataset.snip)));
function addSection(kind, after) {
  const [name, html] = SNIPPETS[kind];
  const box = S.tpl.createElement('div'); box.innerHTML = html;
  const el = box.firstElementChild; el.setAttribute('data-px-name', name);
  const anchor = after || (S.sel && T(S.sel) && sectionOf(T(S.sel)));
  checkpoint();
  if (anchor && anchor.tagName !== 'FOOTER' && anchor.tagName !== 'HEADER') anchor.after(el);
  else if (anchor && anchor.tagName === 'HEADER') { const top = S.tpl.querySelector('main > #top'); top ? top.after(el) : S.tpl.querySelector('main').prepend(el); }
  else S.tpl.querySelector('main').append(el);
  el.before(S.tpl.createTextNode('\n '));
  assignTids(S.tpl);
  S.sel = el.getAttribute('data-tid');
  render(); renderSections(); changed(`Added a “${name}” section`);
  $('#site').addEventListener('load', () => { const p = P(el.getAttribute('data-tid')); if (p) p.scrollIntoView({ block: 'start' }); select(el.getAttribute('data-tid')); }, { once: true });
  toast(`${name} added. Click its text to edit it.`);
}
function updateAddWhere() {
  const sec = S.sel && T(S.sel) && sectionOf(T(S.sel));
  $('#addWhere').textContent = sec && sec.tagName !== 'FOOTER' ? `New sections go right below “${sectionName(sec)}”.` : 'New sections go at the end of the page. Select a section first to add it right below.';
}

/* ---------- colours ---------- */
function renderColors() {
  const c = { ...S.baseColors, ...S.theme.colors };
  $('#colors').innerHTML = COLOR_VARS.filter(([k]) => c[k]).map(([k, n]) => `<label class="color"><input type="color" value="${c[k]}" data-var="${k}" aria-label="${n}"><b>${n}</b><code>${c[k].toUpperCase()}</code></label>`).join('');
  const all = [['Oatmeal (original)', {}], ...PRESETS];
  const cur = JSON.stringify(S.theme.colors);
  $('#presets').innerHTML = all.map(([n, cols], i) => { const v = { ...S.baseColors, ...cols }; return `<button class="preset" type="button" data-p="${i}" aria-pressed="${JSON.stringify(cols) === cur}"><span class="sw">${['--bg', '--terra', '--walnut', '--gold'].map((k) => `<i style="background:${v[k]}"></i>`).join('')}</span>${n}</button>`; }).join('');
}
$('#colors').addEventListener('input', (e) => {
  const k = e.target.dataset.var; if (!k) return;
  checkpoint('color' + k);
  if (e.target.value.toLowerCase() === (S.baseColors[k] || '').toLowerCase()) delete S.theme.colors[k]; else S.theme.colors[k] = e.target.value;
  e.target.parentElement.querySelector('code').textContent = e.target.value.toUpperCase();
  writeTheme(); press($('#presets'), null); changed('Changed site colours');
});
$('#presets').addEventListener('click', (e) => {
  const b = e.target.closest('.preset'); if (!b) return;
  const all = [{}, ...PRESETS.map((p) => p[1])];
  checkpoint(); S.theme.colors = { ...all[+b.dataset.p] }; writeTheme(); renderColors(); changed('Changed colour palette');
});
$('#resetColors').addEventListener('click', () => { checkpoint(); S.theme.colors = {}; writeTheme(); renderColors(); changed('Reset colours'); });

/* ---------- fonts ---------- */
function renderFonts() {
  const f = S.theme.fonts;
  for (const [id, k, s] of [['f-head', 'head', 's-head'], ['f-body', 'body', 's-body'], ['f-hand', 'hand', 's-hand']]) { $('#' + id).value = f[k]; $('#' + s).style.fontFamily = `"${f[k]}"`; }
  $('#scale').value = S.theme.scale; $('#scaleOut').textContent = S.theme.scale + '%';
}
for (const [id, k] of [['f-head', 'head'], ['f-body', 'body'], ['f-hand', 'hand']]) $('#' + id).addEventListener('change', (e) => { checkpoint(); S.theme.fonts[k] = e.target.value; writeTheme(); renderFonts(); changed('Changed fonts'); });
$('#scale').addEventListener('input', (e) => { checkpoint('scale'); S.theme.scale = +e.target.value; $('#scaleOut').textContent = e.target.value + '%'; writeTheme(); changed('Changed overall size'); });
$('#resetFonts').addEventListener('click', () => { checkpoint(); S.theme.fonts = { ...DEFAULT_FONTS }; S.theme.scale = 100; writeTheme(); renderFonts(); changed('Reset fonts'); });

/* ---------- lessons ---------- */
function renderLessonList() {
  $('#lessons').innerHTML = S.lessons.length ? S.lessons.map((l, i) => `<div class="lesson"><span class="n">${esc(l.n)}</span><span style="flex:1;min-width:0"><b>${esc(l.title?.[S.lang] || '(no title)')}</b><small>${esc(l.ref?.[S.lang] || '')}${l.date?.[S.lang] ? ' · ' + esc(l.date[S.lang]) : ''}</small></span>
    <span class="acts"><button class="icon-btn" type="button" data-l="edit" data-i="${i}" aria-label="Edit lesson ${esc(l.n)}"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20l4-1 11-11-3-3L5 16z"/></svg></button>
    <button class="icon-btn" type="button" data-l="up" data-i="${i}" aria-label="Move up">↑</button><button class="icon-btn" type="button" data-l="down" data-i="${i}" aria-label="Move down">↓</button></span></div>`).join('')
    : '<div class="drop">No lessons yet. Add the first one after a Thursday.</div>';
}
$('#lessons').addEventListener('click', (e) => {
  const b = e.target.closest('[data-l]'); if (!b) return; const i = +b.dataset.i;
  if (b.dataset.l === 'edit') return openLesson(i);
  const j = b.dataset.l === 'up' ? i - 1 : i + 1; if (j < 0 || j >= S.lessons.length) return;
  checkpoint(); [S.lessons[i], S.lessons[j]] = [S.lessons[j], S.lessons[i]]; renderLessonList(); render(); changed('Reordered lessons');
});
$('#newLesson').addEventListener('click', () => {
  const max = Math.max(0, ...S.lessons.map((l) => parseInt(l.n, 10) || 0)), n = String(max + 1).padStart(2, '0');
  checkpoint();
  S.lessons.unshift({ n, date: { nl: 'Sessie ' + (max + 1), en: 'Session ' + (max + 1) }, ref: { nl: '', en: '' }, title: { nl: 'Nieuwe les', en: 'New lesson' },
    keys: [0, 1, 2].map(() => ({ nl: ['', ''], en: ['', ''] })), ask: { nl: [], en: [] }, pray: { nl: '', en: '' } });
  renderLessonList(); render(); openLesson(0); changed('Added lesson ' + n);
});
function openLesson(i) { S.lessonIdx = i; S.lessonLang = S.lang; $('#lessonList').hidden = true; $('#lessonEdit').hidden = false; renderLessonForm(); scrollToLesson(); }
function closeLesson() { S.lessonIdx = -1; $('#lessonList').hidden = false; $('#lessonEdit').hidden = true; renderLessonList(); }
$('#lessonBack').addEventListener('click', closeLesson);
function scrollToLesson() { const l = S.lessons[S.lessonIdx]; const el = l && frameDoc()?.getElementById('sessie-' + l.n); if (el) el.scrollIntoView({ block: 'center' }); }
function renderLessonForm() {
  const l = S.lessons[S.lessonIdx], L = S.lessonLang; if (!l) return;
  const v = (x) => esc(x ?? '');
  $('#lform').innerHTML = `
   <div class="seg" id="lLang"><button type="button" data-ll="en" aria-pressed="${L === 'en'}">English</button><button type="button" data-ll="nl" aria-pressed="${L === 'nl'}">Dutch</button></div>
   <label class="field">Number<input class="input" data-k="n" value="${v(l.n)}" inputmode="numeric"></label>
   <label class="field">Session label<input class="input" data-k="date" value="${v(l.date?.[L])}" placeholder="${L === 'nl' ? 'Sessie 2' : 'Session 2'}"></label>
   <label class="field">Bible passage<input class="input" data-k="ref" value="${v(l.ref?.[L])}" placeholder="${L === 'nl' ? 'Hooglied 1:5–8' : 'Song of Songs 1:5–8'}"></label>
   <label class="field">Title<input class="input" data-k="title" value="${v(l.title?.[L])}"></label>
   <div class="group"><span class="t">Key lessons</span>
    ${(l.keys || []).map((k, i) => `<div class="keyset"><div class="fieldhead"><span>${NUMERALS[i] || i + 1}</span><button class="icon-btn" type="button" data-delkey="${i}" aria-label="Remove key lesson ${i + 1}">✕</button></div>
      <input class="input" data-key="${i}" data-part="0" value="${v(k[L]?.[0])}" placeholder="Main point" aria-label="Key lesson ${i + 1} main point">
      <textarea class="input" data-key="${i}" data-part="1" rows="2" placeholder="One or two sentences" aria-label="Key lesson ${i + 1} explanation">${v(k[L]?.[1])}</textarea></div>`).join('')}
    ${(l.keys || []).length < 6 ? '<button class="btn ghost" type="button" id="addKey">+ Add key lesson</button>' : ''}</div>
   <label class="field">Questions to reflect on (one per line)<textarea class="input" data-k="ask" rows="4">${v((l.ask?.[L] || []).join('\n'))}</textarea></label>
   <label class="field">Prayer<textarea class="input" data-k="pray" rows="3">${v(l.pray?.[L])}</textarea></label>
   <button class="btn ghost danger" type="button" id="delLesson">Delete this lesson</button>`;
}
$('#lform').addEventListener('click', (e) => {
  const l = S.lessons[S.lessonIdx];
  const ll = e.target.closest('[data-ll]'); if (ll) { S.lessonLang = ll.dataset.ll; renderLessonForm(); return; }
  if (e.target.closest('#addKey')) { checkpoint(); l.keys.push({ nl: ['', ''], en: ['', ''] }); renderLessonForm(); render(); changed(`Edited lesson ${l.n}`); return; }
  const dk = e.target.closest('[data-delkey]'); if (dk) { checkpoint(); l.keys.splice(+dk.dataset.delkey, 1); renderLessonForm(); render(); changed(`Edited lesson ${l.n}`); return; }
  if (e.target.closest('#delLesson')) dialog('Delete this lesson?', `<p>“${esc(l.title?.[S.lang])}” will be removed from the website when you publish. You can undo this.</p>`, [['Keep', 'ghost'], ['Delete', '', () => { checkpoint(); S.lessons.splice(S.lessonIdx, 1); closeLesson(); render(); changed(`Deleted lesson ${l.n}`); }]]);
});
$('#lform').addEventListener('input', (e) => {
  const l = S.lessons[S.lessonIdx], L = S.lessonLang, t = e.target; if (!l) return;
  checkpoint('lesson' + S.lessonIdx + (t.dataset.k || 'key' + t.dataset.key + t.dataset.part) + L);
  if (t.dataset.k === 'n') l.n = t.value.trim();
  else if (t.dataset.k === 'ask') { l.ask = l.ask || { nl: [], en: [] }; l.ask[L] = t.value.split('\n').map((x) => x.trim()).filter(Boolean); }
  else if (t.dataset.k) { l[t.dataset.k] = l[t.dataset.k] || { nl: '', en: '' }; l[t.dataset.k][L] = t.value; }
  else if (t.dataset.key != null) { const k = l.keys[+t.dataset.key]; k[L] = k[L] || ['', '']; k[L][+t.dataset.part] = t.value; }
  if (L !== S.lang && !S._langHint) { S._langHint = true; toast(`Editing the ${L === 'nl' ? 'Dutch' : 'English'} text. Switch the preview to ${L.toUpperCase()} to see it.`); }
  renderSoon(); changed(`Edited lesson ${l.n}`);
});

/* ---------- media ---------- */
async function loadMedia() {
  let paths = [];
  if (S.source === 'github') {
    try { for (const dir of ['assets', 'assets/uploads']) paths.push(...(await gh.list(dir)).filter((f) => f.type === 'file').map((f) => f.path)); } catch (_) { paths = []; }
  }
  if (!paths.length) paths = LOCAL_ASSETS.slice();
  S.media = paths.filter((p) => /\.(jpe?g|png|webp|gif|svg)$/i.test(p) && !/icon-|maskable|apple-touch/.test(p));
  renderMedia();
}
function renderMedia() {
  const pend = Object.keys(S.pending);
  const all = [...pend, ...S.media.filter((p) => !pend.includes(p))];
  $('#media').innerHTML = all.map((p) => `<figure tabindex="0" role="button" data-path="${esc(p)}" class="${pend.includes(p) ? 'new' : ''}" aria-label="${esc(p.split('/').pop())}"><img src="${esc(S.pending[p]?.url || ROOT_URL + p)}" alt="" loading="lazy"><figcaption>${esc(p.split('/').pop())}</figcaption></figure>`).join('');
}
$('#media').addEventListener('click', (e) => { const f = e.target.closest('figure'); if (f) useImage(f.dataset.path); });
$('#media').addEventListener('keydown', (e) => { if (e.key === 'Enter') { const f = e.target.closest('figure'); if (f) useImage(f.dataset.path); } });
function useImage(path) {
  const t = T(S.sel);
  if (!t || t.tagName !== 'IMG') { toast('Select a picture on the page first, then tap a photo here.'); return; }
  const url = S.pending[path]?.url || ROOT_URL + path;
  const im = new Image();
  im.onload = () => {
    checkpoint();
    t.setAttribute('src', '{{root}}' + path);
    const pic = t.parentElement?.tagName === 'PICTURE' ? t.parentElement : null;
    if (pic) pic.querySelectorAll('source').forEach((s) => s.remove());
    t.setAttribute('width', im.naturalWidth); t.setAttribute('height', im.naturalHeight);
    const p = P(S.sel); if (p) { p.src = url; p.parentElement?.tagName === 'PICTURE' && p.parentElement.querySelectorAll('source').forEach((s) => s.remove()); }
    S.choosing = false; $('#chooseBar').hidden = true; fillInspector(); changed('Replaced a picture'); toast('Picture replaced');
  };
  im.onerror = () => toast('That picture couldn’t be loaded.');
  im.src = url;
}
$('#chooseCancel').addEventListener('click', () => { S.choosing = false; $('#chooseBar').hidden = true; });
$('#upload').addEventListener('change', (e) => { uploadFiles([...e.target.files]); e.target.value = ''; });
const drop = $('#drop');
['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.style.borderColor = 'var(--terra)'; }));
['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, () => (drop.style.borderColor = '')));
drop.addEventListener('drop', (e) => { e.preventDefault(); uploadFiles([...e.dataTransfer.files].filter((f) => f.type.startsWith('image/'))); });
async function uploadFiles(files) {
  for (const file of files) {
    try {
      const bmp = await createImageBitmap(file);
      const k = Math.min(1, 1800 / Math.max(bmp.width, bmp.height));
      const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      let blob = await new Promise((r) => c.toBlob(r, 'image/webp', 0.85)), ext = 'webp';
      if (!blob || blob.type !== 'image/webp') { blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.86)); ext = 'jpg'; }
      const slug = file.name.replace(/\.[^.]+$/, '').toLowerCase().normalize('NFKD').replace(/[^\w]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'photo';
      const path = `assets/uploads/${slug}-${Date.now().toString(36)}.${ext}`;
      S.pending[path] = { b64: b64.from(await blob.arrayBuffer()), url: URL.createObjectURL(blob), w: c.width, h: c.height };
      changed('Uploaded ' + path.split('/').pop());
      if (S.choosing || (T(S.sel)?.tagName === 'IMG' && files.length === 1)) useImage(path);
    } catch (_) { toast(`“${file.name}” isn’t a picture this browser can read.`); }
  }
  renderMedia();
}

/* ---------- settings ---------- */
const metaDesc = (L) => S.tpl.querySelector(`meta[name="description"][lang="${L}"]`);
const titleEl = (L) => S.tpl.querySelector(`title[lang="${L}"]`);
const formScript = () => [...S.tpl.querySelectorAll('script:not([type])')].find((s) => s.textContent.includes('FORM_ENDPOINT'));
function fillSettings() {
  for (const L of ['en', 'nl']) {
    const up = L === 'en' ? 'En' : 'Nl';
    $('#seoTitle' + up).value = titleEl(L)?.textContent || '';
    $('#seoDesc' + up).value = metaDesc(L)?.getAttribute('content') || '';
  }
  const m = formScript()?.textContent.match(/const FORM_ENDPOINT='([^']*)'/);
  $('#formUrl').value = m ? m[1] : '';
  const c = repoConfig();
  $('#cfgOwner').value = c.owner; $('#cfgRepo').value = c.repo; $('#cfgBranch').value = c.branch; $('#repoName').textContent = c.repo;
  $('#accEmail').value = session.email;
  const ok = !!getSession()?.token;
  $('#connState').className = 'conn ' + (ok ? 'ok' : 'no');
  $('#connState').textContent = ok ? `Connected · publishes to ${c.owner}/${c.repo} (${c.branch})` : 'Not connected: you can edit, but not publish yet.';
  $('#connForm').hidden = ok; $('#disconnect').hidden = !ok;
}
for (const L of ['en', 'nl']) {
  const up = L === 'en' ? 'En' : 'Nl';
  $('#seoTitle' + up).addEventListener('input', (e) => { const t = titleEl(L); if (!t) return; checkpoint('seoT' + L); t.textContent = e.target.value; changed('Changed the page title'); });
  $('#seoDesc' + up).addEventListener('input', (e) => { const m = metaDesc(L); if (!m) return; checkpoint('seoD' + L); m.setAttribute('content', e.target.value); changed('Changed the page description'); });
}
$('#formUrl').addEventListener('change', (e) => {
  const s = formScript(), v = e.target.value.trim();
  if (v && !/^https:\/\/[^\s'"<>]+$/.test(v)) { toast('Use a full https:// address.'); fillSettings(); return; }
  if (s) setFormEndpoint(v);
});
function setFormEndpoint(v) {
  const s = formScript(); if (!s) throw new Error('The sign-up form is missing from the page.');
  checkpoint(); s.textContent = s.textContent.replace(/const FORM_ENDPOINT='[^']*'/, `const FORM_ENDPOINT='${v}'`); changed('Changed the sign-up form address');
}
$('#cfgSave').addEventListener('click', () => {
  const c = { owner: $('#cfgOwner').value.trim(), repo: $('#cfgRepo').value.trim(), branch: $('#cfgBranch').value.trim() || 'main' };
  if (!c.owner || !c.repo) return toast('Fill in owner and repository.');
  setRepoConfig(c); location.reload();
});
async function saveAuth(mutator, msg) {
  const tok = getSession()?.token; if (!tok) throw new Error('Connect GitHub first.');
  const g = new GitHub(tok, repoConfig());
  const cur = await g.getText('portal/auth.json').then((r) => JSON.parse(r.text)).catch(async (e) => { if (e.status === 404) return loadAuth(); throw e; });
  const next = await mutator(cur);
  await g.commit([{ path: 'portal/auth.json', text: JSON.stringify(next, null, 2) + '\n' }], msg);
  return next;
}
$('#connect').addEventListener('click', async () => {
  const token = $('#ghToken').value.trim(), pw = $('#ghPw').value, out = $('#connMsg');
  out.className = 'msg'; out.textContent = 'Checking…';
  try {
    if (!token || !pw) throw new Error('Fill in the token and your password.');
    const auth = await loadAuth();
    if (!(await checkLogin(auth, session.email, pw))) throw new Error('That password isn’t right.');
    const g = new GitHub(token, repoConfig());
    const info = await g.repoInfo().catch((e) => { throw new Error(e.status === 401 ? 'GitHub doesn’t accept that token.' : 'This token can’t see the repository.'); });
    if (info.permissions && !info.permissions.push) throw new Error('This token can read but not write. Give it “Contents: Read and write”.');
    const lockedToken = await encryptToken(token, pw);
    const cur = await g.getText('portal/auth.json').then((r) => JSON.parse(r.text)).catch((e) => { if (e.status === 404) return auth; throw e; });
    await g.commit([{ path: 'portal/auth.json', text: JSON.stringify({ ...cur, token: lockedToken }, null, 2) + '\n' }], 'Portal: connect GitHub for publishing');
    updateSession({ token }); gh = new GitHub(token, repoConfig());
    $('#ghToken').value = ''; $('#ghPw').value = '';
    out.className = 'msg good'; out.textContent = 'Connected. You can publish now, also from other devices after logging in.';
    fillSettings();
  } catch (e) { out.className = 'msg bad'; out.textContent = e.message; }
});
$('#disconnect').addEventListener('click', () => dialog('Disconnect GitHub?', '<p>You can keep editing, but publishing stops working until you connect a token again. Also delete the token on GitHub if you no longer need it.</p>', [['Cancel', 'ghost'], ['Disconnect', '', async () => {
  try { await saveAuth((a) => ({ ...a, token: null }), 'Portal: disconnect GitHub'); } catch (e) { toast(e.message); }
  updateSession({ token: null }); gh = new GitHub(null, repoConfig()); fillSettings(); toast('Disconnected');
}]]));
$('#pwSave').addEventListener('click', async () => {
  const out = $('#pwMsg'), a = $('#pwOld').value, n = $('#pwNew').value, n2 = $('#pwNew2').value;
  out.className = 'msg'; out.textContent = 'Saving…';
  try {
    if (n.length < 12) throw new Error('Use at least 12 characters.');
    if (n !== n2) throw new Error('The new passwords don’t match.');
    const auth = await loadAuth();
    const res = await checkLogin(auth, session.email, a); if (!res) throw new Error('Your current password isn’t right.');
    const tok = getSession()?.token || res.token; if (!tok) throw new Error('Connect GitHub first, so the new password can be saved.');
    updateSession({ token: tok });
    await saveAuth(async (cur) => ({ ...cur, ...(await hashPassword(n)), token: await encryptToken(tok, n) }), 'Portal: change password');
    $('#pwOld').value = $('#pwNew').value = $('#pwNew2').value = '';
    out.className = 'msg good'; out.textContent = 'Saved. Use the new password next time (live in about a minute).';
  } catch (e) { out.className = 'msg bad'; out.textContent = e.message; }
});
$('#logout').addEventListener('click', () => {
  const reg = getSession()?.reg; if (reg) fetch(reg.url + '/api/logout', { method: 'POST', headers: { Authorization: 'Bearer ' + reg.token }, keepalive: true }).catch(() => {});
  saveDraft(); logout(); location.replace('../'); });
$('#avatar').addEventListener('click', () => openTab('settings'));
$('#avatar').textContent = (session.email || 'R')[0].toUpperCase();

/* ---------- registrations (everyone who used the sign-up form; stored in MongoDB by server/) ---------- */
const REG = { items: [], state: '', seen: local.get('bbc-reg-seen', ''), req: 0 };
const regMsg = (t = '', cls = '') => { const m = $('#regMsg'); m.className = 'msg ' + cls; m.textContent = t; };
function showReg(state) {
  REG.state = state;
  $('#regListView').hidden = $('#regRefresh').hidden = $('#regAgain').hidden = state !== 'list';
  $('#regUnlock').hidden = state !== 'locked'; $('#regSetup').hidden = state !== 'setup';
  regNotes();
}
function regNotes() {
  const conn = getSession()?.reg, notes = [];
  if (S.tpl && conn && REG.state === 'list' && !S.base.site.includes(`FORM_ENDPOINT='${conn.url}/api/registrations'`))
    notes.push('The form on the website isn’t switched on yet. Press <b>Publish</b> to start receiving registrations.');
  if (S.tpl && /\[(naam contactpersoon|e-mail|contact name|email)\]/.test(S.tpl.getElementById('privacy')?.textContent || ''))
    notes.push('The Privacy text still has blanks like <b>[contact name]</b> and <b>[email]</b>. Fill those in before you collect names.');
  $('#regNotes').hidden = !notes.length; $('#regNotes').innerHTML = notes.map((n) => `<p class="warnbox">${n}</p>`).join('');
}
async function openRegistrations() {
  regMsg();
  if (getSession()?.reg) { showReg('list'); await loadRegistrations(); markSeen(); return; }
  if (REG.state === 'setup') return regNotes();
  try { showReg((await loadAuth()).api ? 'locked' : 'setup'); } catch (_) { regMsg('Couldn’t load the portal settings. Check your connection.', 'bad'); }
}
async function loadRegistrations() {
  const conn = getSession()?.reg; if (!conn) return;
  const id = ++REG.req; regMsg('Loading registrations…');
  try {
    const { items } = await apiCall(conn.url, '/api/registrations', { token: conn.token, onWait: waking }); if (id !== REG.req) return;
    REG.items = items; regMsg(); renderRegistrations();
  } catch (e) {
    if (id !== REG.req) return;
    if (e.status === 401) { updateSession({ reg: null }); REG.items = []; renderRegistrations(); showReg('locked'); return regMsg(); }
    regMsg(e.message, 'bad');
  }
}
const waking = () => regMsg('The server is waking up. This can take a minute…');
function markSeen() {
  if ($('#p-registrations').hidden || !REG.items.length) return;
  local.set('bbc-reg-seen', REG.items[0].date); $('#regCount').hidden = true; // the “new” labels stay until the next visit
}
function regDate(iso) { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }); }
function renderRegistrations() {
  const n = REG.items.length, seen = local.get('bbc-reg-seen', ''), fresh = REG.items.filter((r) => r.date > seen).length;
  $('#regCount').hidden = !fresh; $('#regCount').textContent = fresh; $('#regCount').setAttribute('aria-label', fresh + ' new');
  $('#regTotal').textContent = n ? `${n} ${n === 1 ? 'person has' : 'people have'} registered. Newest first.` : 'No registrations yet. As soon as someone fills in “Join us” on the website, they show up here.';
  $('#regTools').hidden = !n;
  $('#regs').innerHTML = REG.items.map((r) => `<li><span class="who"><b>${esc(r.name)}${r.date > REG.seen ? '<span class="new">new</span>' : ''}</b><a href="mailto:${esc(encodeURIComponent(r.email).replace("%40", "@"))}">${esc(r.email)}</a><small>${esc(regDate(r.date))} · ${r.lang === 'nl' ? 'Dutch' : 'English'} page</small></span><button class="icon-btn del" type="button" data-reg="${esc(r.id)}" aria-label="Remove ${esc(r.name)}" title="Remove">${TRASH}</button></li>`).join('');
}
$('#regRefresh').addEventListener('click', async () => { await loadRegistrations(); markSeen(); });
$('#regAgain').addEventListener('click', () => { regMsg(); showReg('setup'); });
$('#regCopy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(REG.items.map((r) => r.email).join(', ')); toast('Copied. Paste them in BCC, so nobody sees the others.'); } catch (_) { toast('Copying didn’t work in this browser. Use Download list.'); }
});
$('#regCsv').addEventListener('click', () => {
  const cell = (v) => '"' + String(v ?? '').replace(/^[=+\-@]/, "'$&").replace(/"/g, '""') + '"';
  const csv = '\ufeff' + [['Name', 'Email', 'Registered', 'Language'], ...REG.items.map((r) => [r.name, r.email, regDate(r.date), r.lang])].map((x) => x.map(cell).join(',')).join('\r\n');
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = 'bbc-registrations.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
$('#regs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-reg]'), r = b && REG.items.find((x) => x.id === b.dataset.reg); if (!r) return;
  dialog('Remove this registration?', `<p>${esc(r.name)} (${esc(r.email)}) is deleted from the database. This can’t be undone.</p>`, [['Keep', 'ghost'], ['Remove', '', async () => {
    try { const c = getSession().reg; await apiCall(c.url, '/api/registrations/' + r.id, { method: 'DELETE', token: c.token }); REG.items = REG.items.filter((x) => x !== r); renderRegistrations(); toast('Removed'); } catch (x) { regMsg(x.message, 'bad'); }
  }]]);
});
const regLogin = async (url, password) => ({ url, token: (await apiCall(url, '/api/login', { method: 'POST', body: { email: session.email, password }, onWait: waking })).token });
/** one request at a time: the server can take a minute to wake up */
const regForm = (sel, fn) => $(sel).addEventListener('submit', async (e) => {
  e.preventDefault(); const b = $('button', e.target); if (b.disabled) return;
  b.disabled = true; regMsg('Checking…');
  try { await fn(); } catch (x) { regMsg(x.message, 'bad'); } finally { b.disabled = false; }
});
regForm('#regUnlock', async () => {
  const reg = await regLogin((await loadAuth()).api, $('#regUnlockPw').value);
  updateSession({ reg }); $('#regUnlockPw').value = ''; await openRegistrations();
});
regForm('#regConnect', async () => {
  const pw = $('#regPw').value; let url;
  try { url = new URL($('#regUrl').value.trim()); } catch (_) {}
  if (!url || (url.protocol !== 'https:' && !/^(localhost|127\.0\.0\.1)$/.test(url.hostname))) throw new Error('Paste the full server address. It starts with https://.');
  if (!pw) throw new Error('Type your portal password.');
  if (!getSession()?.token) throw new Error('Connect GitHub first, in Settings.');
  const reg = await regLogin(url.origin, pw);
  await saveAuth((a) => ({ ...a, api: reg.url }), 'Portal: connect registrations');
  updateSession({ reg }); setFormEndpoint(reg.url + '/api/registrations'); fillSettings();
  $('#regPw').value = $('#regUrl').value = ''; await openRegistrations();
});

/* ================= selection & inspector ================= */
function kindOf(t) {
  if (!t) return '';
  const p = t.parentElement;
  if (t.tagName === 'HEADER' || t.tagName === 'FOOTER' || (p && p.tagName === 'MAIN')) return 'Section';
  if (t.tagName === 'IMG' || t.tagName === 'PICTURE') return 'Picture';
  if (t.tagName === 'FIGURE') return 'Photo frame';
  if (t.matches('ul,ol,dl')) return 'List';
  if (t.tagName === 'FORM') return 'Form';
  if (/^H[1-4]$/.test(t.tagName)) return 'Heading';
  if (t.matches('a.btn,button')) return 'Button';
  if (t.tagName === 'A') return 'Link';
  if (t.matches(BLOCK) && !INLINE_ONLY(t)) return 'Box';
  return 'Text';
}
function select(tid, scroll) {
  stopEditing(true);
  const d = frameDoc();
  d?.querySelectorAll('[data-bbc-sel]').forEach((x) => x.removeAttribute('data-bbc-sel'));
  S.sel = tid; const p = P(tid);
  if (p) { p.setAttribute('data-bbc-sel', ''); p.removeAttribute('data-bbc-hover'); if (scroll) p.scrollIntoView({ block: 'start', behavior: 'smooth' }); }
  $('#noSel').hidden = true; $('#sel').hidden = false; $('#insp').classList.add('open');
  fillInspector(); renderSections(); updateAddWhere();
  if (matchMedia('(max-width:860px)').matches) $('#panel').classList.remove('open');
}
function deselect() {
  stopEditing(true); frameDoc()?.querySelectorAll('[data-bbc-sel]').forEach((x) => x.removeAttribute('data-bbc-sel'));
  S.sel = null; $('#noSel').hidden = false; $('#sel').hidden = true; $('#insp').classList.remove('open');
  $('#crumb').textContent = 'Click anything on the page to edit it. Double-click text to type on the page.';
  renderSections(); updateAddWhere();
}
function fillInspector() {
  const t = T(S.sel); if (!t) return deselect();
  const k = kindOf(t), p = P(S.sel);
  $('#kind').textContent = k;
  const sec = sectionOf(t);
  $('#selName').textContent = (sec ? sectionName(sec) : 'Page') + (sec === t ? '' : ' · ' + k.toLowerCase());
  // breadcrumb: up to 3 ancestors you can click to select the bigger container
  const chain = []; let n = t; while (n && n.hasAttribute?.('data-tid') && chain.length < 4) { chain.unshift(n); if (n === sec) break; n = n.parentElement; }
  $('#crumb').innerHTML = chain.map((c, i) => `${i ? '<span aria-hidden="true">›</span>' : ''}<button type="button" data-ctid="${c.getAttribute('data-tid')}">${esc(c === sec ? sectionName(c) : kindOf(c))}</button>`).join(' ');
  const text = k !== 'Picture' && k !== 'Section' && k !== 'Box';
  $('#cText').hidden = !text; $('#cImg').hidden = k !== 'Picture'; $('#cBox').hidden = text || k === 'Picture'; $('#cLink').hidden = t.tagName !== 'A';
  $('#sText').hidden = k === 'Picture'; $('#sImg').hidden = k !== 'Picture';
  $('#addBelow').hidden = !sec || sec.tagName === 'FOOTER';
  if (text) {
    const hints = [];
    for (const [L, f] of [['en', '#fEn'], ['nl', '#fNl']]) {
      const r = textFor(t, L), box = $(f);
      if (document.activeElement !== box) box.innerHTML = r.el ? r.el.innerHTML : '';
      box.contentEditable = r.none ? 'false' : 'true';
      if (r.none) hints.push(r.none); if (r.shared && L === 'en') hints.push('Same text on both pages. Type a Dutch version to make them different.');
    }
    $('#textHint').textContent = [...new Set(hints)].join(' ');
    $('#editOnPage').hidden = !textFor(t, S.lang).el;
  }
  if (t.tagName === 'A') { $('#href').value = t.getAttribute('href') || ''; $('#newTab').checked = t.getAttribute('target') === '_blank'; }
  if (k === 'Picture') {
    $('#imgThumb').src = p?.currentSrc || p?.src || '';
    const alt = t.getAttribute('alt') || '', tok = /\{\{/.test(alt);
    $('#alt').value = tok ? '' : alt; $('#alt').disabled = tok;
    $('#altHint').textContent = tok ? 'This description is set automatically in both languages.' : alt ? '' : 'Empty means the picture is decoration only.';
  }
  // style values from the preview
  const cs = p ? frameDoc().defaultView.getComputedStyle(p) : null;
  const fs = cs ? Math.round(parseFloat(cs.fontSize)) : 16; $('#size').value = fs; $('#sizeOut').textContent = fs + 'px';
  press($('#fontSeg'), $$('#fontSeg button').find((b) => b.dataset.ff && t.style.fontFamily && t.style.fontFamily.replace(/"/g, "'").startsWith(b.dataset.ff.split(',')[0])) || $('#fontSeg button'));
  press($('#alignSeg'), $$('#alignSeg button').find((b) => b.dataset.al === (t.style.textAlign || '')) || $('#alignSeg button'));
  for (const [id, prop] of [['mt', 'marginTop'], ['mb', 'marginBottom'], ['pd', 'paddingBlock']]) {
    const v = prop === 'paddingBlock' ? (t.style.paddingTop || t.style.paddingBlock) : cs?.[prop];
    const n = parseInt(v, 10); $('#' + id).value = isNaN(n) ? 0 : n; $('#' + id + 'Out').textContent = prop === 'paddingBlock' && !t.style.paddingBlock && !t.style.paddingTop ? 'auto' : (isNaN(n) ? 0 : n) + 'px';
  }
  const w = parseInt(t.style.width, 10); $('#imgW').value = isNaN(w) ? 100 : w; $('#imgWOut').textContent = (isNaN(w) ? 100 : w) + '%';
  const r = parseInt(t.style.borderRadius, 10); $('#imgR').value = isNaN(r) ? 0 : r; $('#imgROut').textContent = (isNaN(r) ? 'auto' : r + 'px');
  $$('[data-vis]').forEach((c) => (c.checked = !t.classList.contains('px-hide-' + c.dataset.vis)));
  $('#hideEl').textContent = itemOf(t).classList.contains('px-hidden') ? 'Show' : 'Hide';
  $('#moveUp').disabled = !t.previousElementSibling; $('#moveDown').disabled = !t.nextElementSibling;
  $('#delEl').disabled = $('#delEl2').disabled = t.tagName === 'HEADER' || t.tagName === 'FOOTER' || t.tagName === 'MAIN';
  $('#hideEl2').textContent = $('#hideEl').textContent;
}
$('#crumb').addEventListener('click', (e) => { const b = e.target.closest('[data-ctid]'); if (b) select(b.dataset.ctid, true); });
$$('[data-it]').forEach((b) => b.addEventListener('click', () => { press(b.parentElement, b); $$('[data-ip]').forEach((p) => (p.hidden = p.dataset.ip !== b.dataset.it)); }));
$('#closeInsp').addEventListener('click', () => $('#insp').classList.remove('open'));

/* --- text editing in the inspector --- */
function onRichInput(L, box) {
  const t = T(S.sel); if (!t) return;
  checkpoint('text' + S.sel + L);
  const r = textFor(t, L);
  const target = r.shared && L === 'en' ? t : ensureLangSpan(t, L); if (!target) return;
  const html = cleanHTML(box.innerHTML);
  target.innerHTML = html;
  if (L === S.lang || target === t) { const p = P(target.getAttribute('data-tid')); if (p && p !== S.editing) p.innerHTML = html; }
  const sec = sectionOf(t); changed(`Edited text in “${sec ? sectionName(sec) : 'the page'}”`);
}
for (const [L, f] of [['en', '#fEn'], ['nl', '#fNl']]) {
  const box = $(f);
  box.addEventListener('input', () => onRichInput(L, box));
  box.addEventListener('paste', (e) => { e.preventDefault(); document.execCommand('insertText', false, e.clipboardData.getData('text/plain')); });
  box.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); if (e.shiftKey) document.execCommand('insertLineBreak'); else box.blur(); } });
  box.addEventListener('blur', () => { if (box.isContentEditable) fillInspector(); });
}
$$('[data-fmt]').forEach((b) => { b.addEventListener('mousedown', (e) => e.preventDefault()); b.addEventListener('click', () => {
  const a = document.activeElement?.isContentEditable ? document.activeElement : S.editing && frameDoc()?.activeElement;
  if (S.editing) { frameDoc().execCommand(b.dataset.fmt); syncEditing(); } else if (a) { document.execCommand(b.dataset.fmt); a.dispatchEvent(new Event('input')); } else toast('Select some text first');
}); });

/* --- typing directly on the page --- */
function startEditing() {
  const t = T(S.sel); if (!t) return;
  const r = textFor(t, S.lang); if (!r.el) { toast(r.none || 'This text can’t be typed here.'); return; }
  const p = P(r.el.getAttribute('data-tid')); if (!p) return;
  checkpoint('inline' + S.sel);
  S.editing = p; p.contentEditable = 'true'; p.focus();
  const d = frameDoc(), sel = d.getSelection(), rg = d.createRange(); rg.selectNodeContents(p); rg.collapse(false); sel.removeAllRanges(); sel.addRange(rg);
  p.addEventListener('input', syncEditing);
  p.addEventListener('keydown', inlineKeys);
  p.addEventListener('paste', inlinePaste);
  p.addEventListener('blur', () => stopEditing(true), { once: true });
  $('#crumb').insertAdjacentHTML('beforeend', ' <span style="color:var(--gold);font-weight:600">· typing (Enter to finish)</span>');
}
function syncEditing() {
  const p = S.editing; if (!p) return; const t = T(p.getAttribute('data-tid')); if (!t) return;
  t.innerHTML = cleanHTML(p.innerHTML); const sec = sectionOf(t); changed(`Edited text in “${sec ? sectionName(sec) : 'the page'}”`);
  const box = S.lang === 'en' ? $('#fEn') : $('#fNl'); box.innerHTML = t.innerHTML;
}
function inlineKeys(e) { if (e.key === 'Enter' && !e.shiftKey || e.key === 'Escape') { e.preventDefault(); e.target.blur(); } }
function inlinePaste(e) { e.preventDefault(); frameDoc().execCommand('insertText', false, e.clipboardData.getData('text/plain')); }
function stopEditing(sync) {
  const p = S.editing; if (!p) return; S.editing = null;
  if (sync) syncEditing();
  p.removeAttribute('contenteditable'); p.removeEventListener('input', syncEditing); p.removeEventListener('keydown', inlineKeys); p.removeEventListener('paste', inlinePaste);
  if (sync && S.sel) fillInspector();
}
$('#editOnPage').addEventListener('click', () => { if (matchMedia('(max-width:1240px)').matches) $('#insp').classList.remove('open'); startEditing(); });

/* --- links & pictures --- */
$('#href').addEventListener('input', (e) => { const t = T(S.sel); if (!t) return; checkpoint('href' + S.sel); t.setAttribute('href', e.target.value.trim()); P(S.sel)?.setAttribute('href', e.target.value.trim()); changed('Changed a link'); });
$('#newTab').addEventListener('change', (e) => { const t = T(S.sel); if (!t) return; checkpoint(); if (e.target.checked) { t.setAttribute('target', '_blank'); t.setAttribute('rel', 'noopener'); } else { t.removeAttribute('target'); t.removeAttribute('rel'); } changed('Changed a link'); });
$('#alt').addEventListener('input', (e) => { const t = T(S.sel); if (!t) return; checkpoint('alt' + S.sel); t.setAttribute('alt', e.target.value); changed('Changed a picture description'); });
$('#replaceImg').addEventListener('click', () => { S.choosing = true; $('#chooseBar').hidden = false; openTab('media'); if (matchMedia('(max-width:1240px)').matches) $('#insp').classList.remove('open'); });

/* --- style --- */
function styleSel(label, fn) { const t = T(S.sel), p = P(S.sel); if (!t) return; checkpoint(label + S.sel); fn(t.style); if (p) fn(p.style); if (!t.getAttribute('style')) t.removeAttribute('style'); changed(label); }
$('#fontSeg').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; press($('#fontSeg'), b); styleSel('Changed a font', (s) => (s.fontFamily = b.dataset.ff)); });
$('#size').addEventListener('input', (e) => { $('#sizeOut').textContent = e.target.value + 'px'; styleSel('Changed text size', (s) => (s.fontSize = e.target.value + 'px')); });
$('#alignSeg').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; press($('#alignSeg'), b); styleSel('Changed alignment', (s) => (s.textAlign = b.dataset.al)); });
function swatchRow(el, label, prop) {
  const vars = ['var(--ink)', 'var(--body)', 'var(--terraText)', 'var(--terra)', 'var(--gold)', 'var(--leaf)', 'var(--paper)', 'var(--bg)', 'var(--walnut)'];
  el.innerHTML = `<button type="button" class="reset" data-c="" aria-label="Default" title="Default">↺</button>` + vars.map((v) => `<button type="button" style="background:${v.replace('--ink', '--walnut').replace('--terraText', '--terraDeep')}" data-c="${v}" aria-label="${v.slice(6, -1)}" title="${v.slice(6, -1)}"></button>`).join('') + `<input type="color" class="custom-color" aria-label="Custom colour" title="Custom colour">`;
  el.addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; styleSel(label, (s) => (s[prop] = b.dataset.c)); });
  el.querySelector('input').addEventListener('input', (e) => styleSel(label, (s) => (s[prop] = e.target.value)));
}
swatchRow($('#tColors'), 'Changed text colour', 'color');
swatchRow($('#bgColors'), 'Changed a background', 'background');
$('#imgW').addEventListener('input', (e) => { $('#imgWOut').textContent = e.target.value + '%'; styleSel('Changed picture size', (s) => { s.width = e.target.value + '%'; s.height = 'auto'; }); });
$('#imgR').addEventListener('input', (e) => { $('#imgROut').textContent = e.target.value + 'px'; styleSel('Changed picture corners', (s) => (s.borderRadius = e.target.value + 'px')); });
$('#clearStyle').addEventListener('click', () => { const t = T(S.sel); if (!t) return; checkpoint(); t.removeAttribute('style'); render(); changed('Reset a style'); toast('Style reset'); });

/* --- layout --- */
for (const [id, prop, label] of [['mt', 'marginTop', 'Changed spacing'], ['mb', 'marginBottom', 'Changed spacing'], ['pd', 'paddingBlock', 'Changed inner space']]) {
  $('#' + id).addEventListener('input', (e) => { $('#' + id + 'Out').textContent = e.target.value + 'px'; styleSel(label, (s) => (s[prop] = e.target.value + 'px')); });
}
$$('[data-vis]').forEach((c) => c.addEventListener('change', () => {
  const t = T(S.sel); if (!t) return; checkpoint();
  t.classList.toggle('px-hide-' + c.dataset.vis, !c.checked); if (!t.classList.length) t.removeAttribute('class');
  P(S.sel)?.classList.toggle('px-hide-' + c.dataset.vis, !c.checked);
  changed('Changed where something shows');
  if (![...$$('[data-vis]')].some((x) => x.checked)) toast('Hidden on every screen size now.');
}));
$('#moveUp').addEventListener('click', () => moveEl(-1));
$('#moveDown').addEventListener('click', () => moveEl(1));
function moveEl(dir) { const t = T(S.sel); if (!t) return; if (t.tagName === 'HEADER' || t.tagName === 'FOOTER') return toast('The header and footer stay in place.'); if (t.parentElement.tagName === 'MAIN') return moveBlock(t, dir); const sib = dir < 0 ? t.previousElementSibling : t.nextElementSibling; if (!sib) return; checkpoint(); dir < 0 ? sib.before(t) : sib.after(t); render(); fillInspector(); changed('Moved ' + kindOf(t).toLowerCase()); }
$('#dupEl').addEventListener('click', () => {
  const t = T(S.sel); if (!t || t.tagName === 'HEADER' || t.tagName === 'FOOTER') return;
  checkpoint(); const c = t.cloneNode(true);
  [c, ...c.querySelectorAll('*')].forEach((n) => { n.removeAttribute('data-tid'); n.removeAttribute('id'); n.removeAttribute('aria-labelledby'); });
  t.after(c); assignTids(S.tpl); S.sel = c.getAttribute('data-tid'); render(); renderSections(); changed('Duplicated ' + kindOf(t).toLowerCase()); toast('Duplicated');
});
$('#hideEl2').addEventListener('click', () => $('#hideEl').click());
$('#hideEl').addEventListener('click', () => {
  const t = itemOf(T(S.sel)); if (!t) return; checkpoint(); const off = !t.classList.contains('px-hidden');
  for (const x of withTwin(t)) { x.classList.toggle('px-hidden', off); if (!x.classList.length) x.removeAttribute('class'); P(x.getAttribute('data-tid'))?.classList.toggle('px-hidden', off); }
  renderSections(); fillInspector(); changed(off ? 'Hid ' + kindOf(t).toLowerCase() : 'Showed ' + kindOf(t).toLowerCase());
  if (off) toast('Hidden. Find it again under Sections → Hidden on the page.');
});
function deleteEl(t) {
  t = itemOf(t); if (!t) return; const k = t.tagName === 'DETAILS' ? 'Question' : kindOf(t);
  if (t.tagName === 'HEADER' || t.tagName === 'FOOTER' || t.tagName === 'MAIN') return toast('The header and footer can’t be deleted.');
  if (t.tagName === 'IMG' && t.parentElement.tagName === 'PICTURE') t = t.parentElement;
  const name = t.parentElement?.tagName === 'MAIN' ? `section “${sectionName(t)}”` : k.toLowerCase();
  dialog(`Delete this ${name}?`, `<p>It’s removed for good from both the English and the Dutch page when you publish. Until then, Undo brings it back.</p><p class="hint">Only want it out of sight for now? Use Hide instead.</p>`, [['Cancel', 'ghost'], ['Delete', '', () => {
    checkpoint(); for (const x of withTwin(t)) x.remove(); if (!T(S.sel)) deselect(); render(); renderSections(); changed('Deleted ' + name); toast('Deleted. Undo brings it back.');
  }]]);
}
$('#delEl').addEventListener('click', () => deleteEl(T(S.sel)));
$('#delEl2').addEventListener('click', () => deleteEl(T(S.sel)));
$('#addBelow').addEventListener('click', () => { openTab('add'); updateAddWhere(); });

/* ================= top bar ================= */
$$('[data-dev]').forEach((b) => b.addEventListener('click', () => { press(b.parentElement, b); $('#device').className = 'device ' + b.dataset.dev; applyZoom(); }));
$$('[data-lang]').forEach((b) => b.addEventListener('click', () => { if (S.lang === b.dataset.lang) return; press(b.parentElement, b); S.lang = b.dataset.lang; render(); renderSections(); renderLessonList(); }));
const ZOOMS = [0.5, 0.67, 0.8, 1, 1.25];
function applyZoom() {
  const f = $('#site'), z = S.zoom;
  f.style.width = 100 / z + '%'; f.style.height = 100 / z + '%'; f.style.transform = z === 1 ? '' : `scale(${z})`; f.style.transformOrigin = '0 0';
  $('#zoomVal').textContent = Math.round(z * 100) + '%';
}
$('#zoomIn').addEventListener('click', () => { S.zoom = ZOOMS[Math.min(ZOOMS.length - 1, ZOOMS.indexOf(S.zoom) + 1)]; applyZoom(); });
$('#zoomOut').addEventListener('click', () => { S.zoom = ZOOMS[Math.max(0, ZOOMS.indexOf(S.zoom) - 1)]; applyZoom(); });
$('#undo').addEventListener('click', undo);
$('#redo').addEventListener('click', redo);
$('#preview').addEventListener('click', () => {
  const w = window.open(URL.createObjectURL(new Blob([previewHTML(true)], { type: 'text/html' })), '_blank');
  if (!w) toast('Allow pop-ups to open the preview.');
});
function onKey(e) {
  const mod = e.metaKey || e.ctrlKey;
  if (mod && e.key.toLowerCase() === 'z' && !isTyping() && !S.editing) { e.preventDefault(); e.shiftKey ? redo() : undo(); }
  else if (mod && e.key.toLowerCase() === 'y' && !isTyping() && !S.editing) { e.preventDefault(); redo(); }
  else if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); saveDraft(); toast('Draft saved on this device'); }
  else if (e.key === 'Escape' && !S.editing) { if ($('#scrim').classList.contains('on')) closeDialog(); else if (S.sel) deselect(); }
}
addEventListener('keydown', onKey);
addEventListener('beforeunload', (e) => { saveDraft(); if (isDirty() && Object.keys(S.pending).length) { e.preventDefault(); e.returnValue = ''; } });

/* ================= dialog ================= */
let dlgReturn = null;
function dialog(title, body, buttons) {
  dlgReturn = document.activeElement;
  $('#dlgH').textContent = title; $('#dlgBody').innerHTML = body; $('#dlgBtns').innerHTML = '';
  buttons.forEach(([label, cls, fn], i) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'btn ' + (cls || ''); b.textContent = label; b.onclick = async () => { if (fn) { b.disabled = true; const keep = await fn(); b.disabled = false; if (keep === true) return; } closeDialog(); }; $('#dlgBtns').append(b); if (i === buttons.length - 1) setTimeout(() => b.focus(), 30); });
  $('#scrim').classList.add('on');
}
function closeDialog() { $('#scrim').classList.remove('on'); dlgReturn?.focus?.(); }
$('#scrim').addEventListener('click', (e) => { if (e.target === $('#scrim')) closeDialog(); });

/* ================= publish ================= */
$('#publish').addEventListener('click', () => {
  stopEditing(true);
  if (!isDirty()) return dialog('Nothing to publish', '<p>The website already matches what you see here.</p>', [['OK', '']]);
  const tok = getSession()?.token;
  if (!tok) return dialog('Connect GitHub first', '<p>To publish, the portal needs a GitHub access token. You add it once in Settings; after that it works on every device you log in on.</p>', [['Not now', 'ghost'], ['Open Settings', '', () => openTab('settings')]]);
  const list = [...S.changes].slice(-12).map((c) => `<li>${esc(c)}</li>`).join('') || '<li>Changes to the page</li>';
  const c = repoConfig();
  dialog('Publish your changes?', `<p>Your edits go live for everyone on the English and Dutch site, usually within 2 minutes.</p><ul>${list}</ul>${S.source !== 'github' ? '<p class="hint">You’re editing a local copy. Publishing replaces the files on GitHub with this version.</p>' : ''}<p class="hint">Publishes to ${esc(c.owner)}/${esc(c.repo)} · ${esc(c.branch)}</p>`,
    [['Not yet', 'ghost'], ['Publish now', '', () => publish(false)]]);
});
async function publish(force) {
  const tok = getSession()?.token, g = new GitHub(tok, repoConfig());
  setStatus('Publishing…', 'warn'); $('#publish').disabled = true;
  try {
    if (S.base.siteSha && !force) {
      const cur = await g.getText('src/site.html');
      if (cur.sha !== S.base.siteSha) {
        $('#publish').disabled = false; updateStatus();
        dialog('The website changed meanwhile', '<p>Someone published other changes since you opened the editor. Publishing now replaces them with your version.</p>', [['Cancel', 'ghost'], ['Publish anyway', '', () => publish(true)]]);
        return true;
      }
    }
    if (S.tpl.getElementById('portal-theme') || S.tpl.body.querySelector('[class*="px-"],[data-px-name]')) writeTheme();
    const site = serialize(S.tpl, false), lessons = JSON.stringify(S.lessons, null, 2) + '\n';
    const files = [];
    if (site !== S.base.siteSer) files.push({ path: 'src/site.html', text: site });
    if (JSON.stringify(S.lessons) !== JSON.stringify(JSON.parse(S.base.lessons))) files.push({ path: 'src/lessons.json', text: lessons });
    for (const [path, f] of Object.entries(S.pending)) files.push({ path, base64: f.b64 });
    const summary = [...S.changes].slice(0, 3).join('; ') || 'website update';
    await g.commit(files, `Portal: ${summary.slice(0, 68)}\n\n${[...S.changes].map((x) => '- ' + x).join('\n')}\n\nPublished by ${session.email} from the portal.`);
    const a = await g.getText('src/site.html').catch(() => ({ text: site, sha: null })), b = await g.getText('src/lessons.json').catch(() => ({ text: lessons, sha: null }));
    S.base = { site: a.text, siteSer: serialize(parseTpl(a.text), false), siteSha: a.sha, lessons: b.text, lessonsSha: b.sha };
    S.media = [...Object.keys(S.pending), ...S.media]; S.pending = {}; S.changes.clear(); local.del(DRAFT_KEY());
    updateStatus(); renderMedia(); regNotes(); $('#banner').hidden = true;
    dialog('Published ✦', '<p>Your changes are saved. The website updates itself in a few minutes.</p>', [['Done', '']]);
  } catch (e) {
    setStatus('Publishing failed', 'err');
    dialog('Publishing didn’t work', `<p>${esc(e.status === 401 ? 'GitHub no longer accepts the token. Connect a new one in Settings.' : e.status === 403 || e.status === 404 ? 'The token isn’t allowed to write to this repository. Check its permissions.' : e.message)}</p><p class="hint">Your changes are still saved here as a draft.</p>`, [['OK', '']]);
  } finally { $('#publish').disabled = false; }
  return true;
}

/* ================= go ================= */
window.__bbcEditor = { S, serialize, parseTpl }; // handy in the browser console while developing
syncHistoryButtons();
load();
