/* ===========================================================
   CUT! · DETAIL PAGE  (opens when you click a ticket in section 2)
   · an overlay on the same page, address  #/title/movie:123  (back button + refresh work)
   · TMDB gives the defaults; every part can be replaced in "edit" mode:
       hero image · poster · rating · synopsis · background colour · your 9 screencaps
   · your choices live in localStorage ("cut.detail.v1"), your uploaded pictures in IndexedDB ("cut-media")
   Needs archive.js to run first (it exposes window.cutCore).
   =========================================================== */
(() => {
'use strict';
const core = window.cutCore;
if (!core) return;

const IMG = 'https://image.tmdb.org/t/p/';
const OVK = 'cut.detail.v1';
const HASH = '#/title/';
const DEFAULT_BG = '#3a5362';
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

const $ = (s, r = document) => r.querySelector(s);
function el(tag, cls, text) { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
function btn(cls, label, fn) { const b = el('button', cls, label); b.type = 'button'; if (fn) b.addEventListener('click', fn); return b; }
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const langNames = (() => { try { return new Intl.DisplayNames(['en'], { type: 'language' }); } catch (_) { return null; } })();

/* ---------- your edits ---------- */
let OV = {};
try { OV = JSON.parse(localStorage.getItem(OVK) || '{}') || {}; } catch (_) { OV = {}; }
const saveOv = () => { try { localStorage.setItem(OVK, JSON.stringify(OV)); } catch (_) {} };
const ovOf = k => OV[k] || (OV[k] = {});

/* ---------- uploaded pictures (IndexedDB) ---------- */
const idb = new Promise(res => {
  try { const r = indexedDB.open('cut-media', 1); r.onupgradeneeded = () => r.result.createObjectStore('img'); r.onsuccess = () => res(r.result); r.onerror = () => res(null); }
  catch (_) { res(null); }
});
async function idbDo(mode, fn) {
  const db = await idb; if (!db) throw new Error('storage unavailable');
  return new Promise((res, rej) => {
    const tx = db.transaction('img', mode), rq = fn(tx.objectStore('img'));
    tx.oncomplete = () => res(rq && rq.result); tx.onerror = tx.onabort = () => rej(tx.error);
  });
}
const urls = new Map();                                              // upload id → blob: url
async function loadUpload(id) {
  if (urls.has(id)) return;
  try { const blob = await idbDo('readonly', s => s.get(id)); if (blob) urls.set(id, URL.createObjectURL(blob)); } catch (_) {}
}
async function shrink(file) {                                        // keep uploads a sensible size (max 1920 px wide, jpeg)
  const bmp = await createImageBitmap(file);
  const w = Math.min(1920, bmp.width), h = Math.round(bmp.height * w / bmp.width);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  c.getContext('2d').drawImage(bmp, 0, 0, w, h);
  return new Promise(r => c.toBlob(r, 'image/jpeg', .88));
}
const isUp = id => typeof id === 'string' && id.startsWith('u:');
const src = (id, size) => !id ? '' : isUp(id) ? (urls.get(id) || '') : IMG + size + id;

/* ---------- title data from TMDB (cached for the session) ---------- */
const cache = new Map();
async function getData(e) {
  if (cache.has(e.k)) return cache.get(e.k);
  const d = { title: e.t, year: e.y, genres: e.g || [], lang: e.l || '', credit: e.r || [], kind: e.m, overview: '', vote: null,
              facts: '', logo: '', hero: '', poster: e.p || '', backdrops: [], posters: [], tmdb: false };
  const m = /^(movie|tv):(\d+)$/.exec(e.k);
  if (m && core.hasKey) {
    try {
      const r = await core.tmdb(`/${m[1]}/${m[2]}`, { append_to_response: m[1] === 'movie' ? 'images,credits' : 'images', include_image_language: 'en,null' });
      d.tmdb = true;
      d.title = r.title || r.name || e.t;
      d.overview = r.overview || '';
      d.vote = r.vote_count ? r.vote_average : null;
      d.genres = (r.genres || []).map(g => g.name);
      d.lang = r.original_language || d.lang;
      d.credit = [...new Set((m[1] === 'movie' ? (r.credits?.crew || []).filter(c => c.job === 'Director') : (r.created_by || [])).map(c => c.name))];
      if (m[1] === 'tv') { const n = r.number_of_episodes; d.facts = n ? `${n} Episode${n === 1 ? '' : 's'}` : ''; }
      else if (r.runtime) d.facts = `${Math.floor(r.runtime / 60) ? Math.floor(r.runtime / 60) + 'h ' : ''}${r.runtime % 60}m`;
      const by = (a, b) => (b.vote_average || 0) - (a.vote_average || 0);
      const logos = (r.images?.logos || []).slice().sort((a, b) => (b.iso_639_1 === 'en') - (a.iso_639_1 === 'en') || by(a, b));
      d.logo = logos[0]?.file_path || '';
      d.backdrops = (r.images?.backdrops || []).slice().sort((a, b) => (!!a.iso_639_1 - !!b.iso_639_1) || by(a, b)).slice(0, 60).map(i => i.file_path);
      d.posters = (r.images?.posters || []).slice().sort(by).slice(0, 40).map(i => i.file_path);
      d.hero = r.backdrop_path || d.backdrops[0] || '';
      d.poster = r.poster_path || d.poster;
      if (d.hero && !d.backdrops.includes(d.hero)) d.backdrops.unshift(d.hero);
      if (d.poster && !d.posters.includes(d.poster)) d.posters.unshift(d.poster);
    } catch (_) { return d; }                                        // offline / error: show what we have, don't cache
  }
  cache.set(e.k, d);
  return d;
}

/* ---------- background colour taken from the hero picture ---------- */
const autoBg = new Map();
function sampleColour(url) {
  return new Promise(res => {
    const im = new Image(); im.crossOrigin = 'anonymous';
    im.onload = () => {
      try {
        const c = document.createElement('canvas'); c.width = 24; c.height = 24;
        const g = c.getContext('2d'); g.drawImage(im, 0, 0, 24, 24);
        const px = g.getImageData(0, 14, 24, 10).data; let r = 0, gg = 0, b = 0, n = 0;
        for (let i = 0; i < px.length; i += 4) { r += px[i]; gg += px[i + 1]; b += px[i + 2]; n++; }
        res(tone(r / n, gg / n, b / n));
      } catch (_) { res(DEFAULT_BG); }
    };
    im.onerror = () => res(DEFAULT_BG);
    im.src = url;
  });
}
function tone(r, g, b) {                                              // keep the hue, make it calm and mid-dark
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, dl = mx - mn;
  let h = 0, s = 0;
  if (dl) {
    s = dl / (1 - Math.abs(2 * l - 1));
    h = mx === r ? ((g - b) / dl) % 6 : mx === g ? (b - r) / dl + 2 : (r - g) / dl + 4;
    h = (h * 60 + 360) % 360;
  }
  return hsl2hex(h, clamp(s, .12, .38), clamp(l, .2, .3));
}
function hsl2hex(h, s, l) {
  const a = s * Math.min(l, 1 - l), f = n => { const k = (n + h / 30) % 12; return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
  return '#' + [f(0), f(8), f(4)].map(x => Math.round(x * 255).toString(16).padStart(2, '0')).join('');
}

/* ===========================================================
   THE OVERLAY
   =========================================================== */
const root = el('div', 'detail'); root.hidden = true;
root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-label', 'Title details');
document.body.append(root);

let cur = null, editing = false, openedByUs = false, lastFocus = null, hideTimer = 0, pickerEl = null, lightEl = null;

const effective = () => {
  const o = ovOf(cur.e.k), d = cur.d;
  return {
    hero: o.hero ?? d.hero, poster: o.poster ?? d.poster,
    rating: o.rating ?? d.vote, synopsis: o.synopsis ?? d.overview,
    caps: o.caps ?? d.backdrops.filter(p => p !== (o.hero ?? d.hero)).slice(0, 9),
    bg: o.bg || autoBg.get(o.hero ?? d.hero) || DEFAULT_BG,
  };
};
const fmtRating = v => v == null || v === '' ? '–' : +v >= 10 ? '10' : (+v).toFixed(1);

async function show(e) {
  if (cur && cur.e.k === e.k && !root.hidden) return;
  clearTimeout(hideTimer);
  lastFocus = document.activeElement; editing = false;
  const d = await getData(e);
  if (keyFromHash() !== e.k) return;                                 // user already went elsewhere
  cur = { e, d };
  const o = ovOf(e.k);
  await Promise.all([...(o.up || []), o.hero, o.poster, ...(o.caps || [])].filter(isUp).map(loadUpload));
  root.hidden = false; root.scrollTop = 0;
  render();
  void root.offsetWidth; root.classList.add('open');
  $('.d-back', root)?.focus({ preventScroll: true });
}
function hide() {
  closeLight(); closePicker();
  root.classList.remove('open');
  clearTimeout(hideTimer);
  hideTimer = setTimeout(() => { root.hidden = true; root.replaceChildren(); cur = null; }, reduce ? 0 : 600);
  lastFocus?.focus?.({ preventScroll: true }); lastFocus = null;
}

function render() {
  if (!cur) return;
  const { e, d } = cur, ef = effective(), o = ovOf(e.k), keep = root.scrollTop;
  root.classList.toggle('editing', editing);
  root.style.setProperty('--bg', ef.bg);
  root.style.setProperty('--h', parseInt(e.k.replace(/\D/g, ''), 10) % 360 || 200);

  /* toolbar */
  const bar = el('div', 'd-bar');
  bar.append(btn('d-chip d-back', '‹ back', close));
  const right = el('div', 'd-bar-r');
  if (editing) {
    const lab = el('label', 'd-chip d-color'); lab.append('background ');
    const ci = el('input'); ci.type = 'color'; ci.value = ef.bg; ci.setAttribute('aria-label', 'Background colour');
    ci.addEventListener('input', () => { o.bg = ci.value; saveOv(); root.style.setProperty('--bg', o.bg); });
    lab.append(ci); right.append(lab);
    if (o.bg) right.append(btn('d-chip ghost', 'auto', () => { delete o.bg; saveOv(); render(); autoColour(); }));
  }
  right.append(btn('d-chip ' + (editing ? 'act' : ''), editing ? '✓ done' : '✎ edit', () => { editing = !editing; render(); }));
  bar.append(right);

  /* hero */
  const hero = el('div', 'd-hero');
  if (ef.hero) {
    const im = el('img'); im.alt = ''; im.src = src(ef.hero, 'w1280'); im.crossOrigin = 'anonymous';
    im.addEventListener('load', () => im.classList.add('on'));
    hero.append(im);
  }
  hero.append(el('div', 'd-fade'));
  if (editing) hero.append(editBtn('change hero image', () => openPicker('hero'), o.hero !== undefined && (() => { delete o.hero; saveOv(); render(); autoColour(); })));

  /* intro */
  const wrap = el('div', 'd-wrap');
  const intro = el('div', 'd-intro');
  let name;
  if (d.logo) {
    name = el('img', 'd-logo'); name.alt = d.title; name.src = IMG + 'w500' + d.logo;
    name.addEventListener('error', () => { const h = el('h1', 'd-name', d.title); name.replaceWith(h); });
  } else name = el('h1', 'd-name', d.title);
  const lang = d.lang && langNames ? (() => { try { return langNames.of(d.lang); } catch (_) { return d.lang; } })() : '';
  const facts = el('p', 'd-facts');
  [d.year, d.facts, lang && `Language: ${lang}`, !d.facts && !d.tmdb && (d.kind === 'tv' ? 'Series' : 'Film')].filter(Boolean)
    .forEach((t, i) => { if (i) facts.append(el('i', '', '·')); facts.append(el('span', '', t)); });

  const row = el('div', 'd-row');
  const pv = el('div', 'd-poster');
  if (ef.poster) { const pi = el('img'); pi.alt = `${d.title} poster`; pi.src = src(ef.poster, 'w342'); pv.append(pi); }
  else { pv.classList.add('none'); pv.append(el('span', '', d.title)); }
  if (editing) pv.append(editBtn('change poster', () => openPicker('poster'), o.poster !== undefined && (() => { delete o.poster; saveOv(); render(); })));

  const info = el('div', 'd-info');
  if (d.credit.length) {
    const c = el('p', 'd-credit');
    c.append(`${d.kind === 'tv' ? 'Creator' : 'Director'}${d.credit.length > 1 ? 's' : ''} `, el('b', '', d.credit.join(', ')));
    info.append(c);
  }
  if (editing) {
    const ta = el('textarea', 'd-edit-syn'); ta.value = ef.synopsis; ta.rows = 4; ta.placeholder = 'write your own synopsis…';
    const fit = () => { ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 'px'; };
    ta.addEventListener('input', () => { o.synopsis = ta.value; saveOv(); fit(); });
    info.append(ta);
    if (o.synopsis !== undefined) info.append(btn('d-mini', 'use the TMDB synopsis', () => { delete o.synopsis; saveOv(); render(); }));
    requestAnimationFrame(fit);
  } else info.append(el('p', 'd-syn', ef.synopsis || (d.tmdb ? '' : 'No synopsis yet — press edit to write your own.')));
  if (d.genres.length) { const g = el('div', 'd-genres'); d.genres.forEach(x => g.append(el('span', '', x))); info.append(g); }

  const ring = el('div', 'd-ring');
  if (editing) {
    const ri = el('input'); ri.type = 'number'; ri.min = 0; ri.max = 10; ri.step = .1; ri.value = ef.rating == null ? '' : (+ef.rating).toFixed(1);
    ri.setAttribute('aria-label', 'Your rating out of 10');
    ri.addEventListener('change', () => { if (ri.value === '') delete o.rating; else o.rating = Math.round(clamp(+ri.value, 0, 10) * 10) / 10; saveOv(); render(); });
    ring.append(ri);
    if (o.rating !== undefined) ring.append(btn('d-mini', 'use TMDB score', () => { delete o.rating; saveOv(); render(); }));
  } else { ring.append(el('b', '', fmtRating(ef.rating))); ring.title = o.rating !== undefined ? 'your rating' : 'TMDB audience score'; }
  row.append(pv, info, ring);
  intro.append(name, facts, row);

  /* gallery */
  const gal = el('section', 'd-gallery');
  const gh = el('div', 'd-gal-h'); gh.append(el('h2', '', 'GALLERY'));
  gh.insertAdjacentHTML('beforeend', '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M5 9l7 7 7-7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>');
  gal.append(gh);
  if (editing) {
    const ctl = el('div', 'd-gal-ctl');
    ctl.append(btn('d-chip act', `choose your 9 (${ef.caps.length}/9)`, () => openPicker('caps')));
    if (o.caps !== undefined) ctl.append(btn('d-chip ghost', 'reset to TMDB picks', () => { delete o.caps; saveOv(); render(); }));
    gal.append(ctl);
  }
  const grid = el('div', 'd-grid');
  ef.caps.slice(0, 9).forEach((id, i) => {
    const b = el('button', 'd-cap'); b.type = 'button'; b.setAttribute('aria-label', `Open screencap ${i + 1}`);
    const im = el('img'); im.alt = ''; im.loading = 'lazy'; im.src = src(id, 'w780'); im.addEventListener('load', () => im.classList.add('on'));
    b.append(im); b.addEventListener('click', () => openLight(ef.caps.slice(0, 9), i));
    grid.append(b);
  });
  if (!ef.caps.length) grid.append(el('p', 'd-empty', editing ? 'press “choose your 9” to pick your favourite screencaps' : d.tmdb ? 'no screencaps yet' : 'no screencaps yet — press edit to add some'));
  gal.append(grid);
  wrap.append(intro, gal);
  if (!core.demo) { const cr = el('p', 'd-credit-tmdb', 'Images and data from TMDB'); wrap.append(cr); }

  root.replaceChildren(bar, hero, wrap);
  root.scrollTop = keep;
  if (!o.bg && !autoBg.has(o.hero ?? d.hero)) autoColour();
}

function editBtn(label, fn, resetFn) {
  const w = el('div', 'd-ed'); w.append(btn('d-chip act', label, fn));
  if (resetFn) w.append(btn('d-chip ghost', 'reset', resetFn));
  return w;
}
async function autoColour() {                                        // colour from the hero picture → background
  if (!cur) return;
  const k = cur.e.k, o = ovOf(k), id = o.hero ?? cur.d.hero;
  if (!id) return;
  const c = autoBg.get(id) || await sampleColour(src(id, 'w300'));
  autoBg.set(id, c);
  if (cur && cur.e.k === k && !ovOf(k).bg) root.style.setProperty('--bg', c);
}

/* ---------- picker (hero · poster · your 9) ---------- */
function openPicker(kind) {
  closePicker();
  const { e, d } = cur, o = ovOf(e.k), ef = effective();
  const multi = kind === 'caps', max = multi ? 9 : 1;
  let sel = multi ? ef.caps.slice() : [kind === 'hero' ? ef.hero : ef.poster].filter(Boolean);
  const pool = () => [...(o.up || []), ...(kind === 'poster' ? d.posters : d.backdrops)];
  const title = { hero: 'choose the hero image', poster: 'choose the poster', caps: 'choose your 9 favourite screencaps' }[kind];

  const ov = pickerEl = el('div', 'd-pick'); ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-label', title);
  const panel = el('div', 'd-pick-in'), head = el('div', 'd-pick-h'), grid = el('div', 'd-pick-grid' + (kind === 'poster' ? ' tall' : ''));
  const count = el('span', 'd-pick-count');
  const finish = () => {
    if (multi) { o.caps = sel.slice(); }
    else if (kind === 'hero') { sel[0] ? o.hero = sel[0] : delete o.hero; }
    else { sel[0] ? o.poster = sel[0] : delete o.poster; }
    saveOv(); closePicker(); render(); if (kind === 'hero') autoColour();
  };
  const draw = () => {
    count.textContent = multi ? `${sel.length} / ${max}` : '';
    grid.replaceChildren(...pool().map(id => {
      const t = el('div', 'd-pick-t'), b = el('button', 'd-pick-b'); b.type = 'button';
      const i = sel.indexOf(id);
      b.classList.toggle('on', i >= 0); b.setAttribute('aria-pressed', i >= 0);
      const im = el('img'); im.alt = ''; im.loading = 'lazy'; im.src = src(id, 'w300'); b.append(im);
      if (i >= 0 && multi) b.append(el('span', 'n', i + 1));
      if (i >= 0 && !multi) b.append(el('span', 'n', '✓'));
      b.addEventListener('click', () => {
        if (!multi) { sel = [id]; finish(); return; }
        if (i >= 0) sel.splice(i, 1); else if (sel.length < max) sel.push(id); else { count.classList.remove('shake'); void count.offsetWidth; count.classList.add('shake'); return; }
        draw();
      });
      t.append(b);
      if (isUp(id)) t.append(btn('d-pick-x', '×', async () => {
        try { await idbDo('readwrite', s => s.delete(id)); } catch (_) {}
        urls.delete(id); o.up = (o.up || []).filter(x => x !== id); sel = sel.filter(x => x !== id);
        if (o.hero === id) delete o.hero; if (o.poster === id) delete o.poster; if (o.caps) o.caps = o.caps.filter(x => x !== id);
        saveOv(); draw();
      }));
      if (isUp(id)) t.lastChild.setAttribute('aria-label', 'Delete this upload');
      return t;
    }));
    if (!pool().length) grid.append(el('p', 'd-empty', 'nothing from TMDB for this title — upload your own'));
  };
  const file = el('input'); file.type = 'file'; file.accept = 'image/*'; file.multiple = multi; file.hidden = true;
  file.addEventListener('change', async () => {
    for (const f of [...file.files]) {
      try {
        const blob = await shrink(f), id = 'u:' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
        await idbDo('readwrite', s => s.put(blob, id));
        urls.set(id, URL.createObjectURL(blob)); (o.up || (o.up = [])).push(id);
        if (multi) { if (sel.length < max) sel.push(id); } else sel = [id];
      } catch (_) { count.textContent = 'could not save that picture here'; }
    }
    file.value = ''; saveOv();
    if (!multi && sel[0] && isUp(sel[0])) finish(); else draw();
  });
  head.append(el('h3', '', title), count);
  const foot = el('div', 'd-pick-f');
  foot.append(btn('d-chip', '⬆ upload your own', () => file.click()), file);
  if (multi) foot.append(btn('d-chip ghost', 'clear', () => { sel = []; draw(); }), btn('d-chip act', 'done', finish));
  foot.append(btn('d-chip ghost', 'cancel', () => { closePicker(); }));
  panel.append(head, grid, foot); ov.append(panel);
  ov.addEventListener('click', ev => { if (ev.target === ov) closePicker(); });
  root.append(ov); draw(); requestAnimationFrame(() => ov.classList.add('open'));
}
function closePicker() { if (pickerEl) { pickerEl.remove(); pickerEl = null; } }

/* ---------- lightbox ---------- */
function openLight(ids, i) {
  closeLight();
  const lb = lightEl = el('div', 'd-light'); lb.setAttribute('role', 'dialog'); lb.setAttribute('aria-label', 'Screencap');
  const im = el('img'); let n = i;
  const go = d => { n = (n + d + ids.length) % ids.length; im.src = src(ids[n], 'w1280'); };
  lb.append(im, btn('d-light-x', '×', closeLight), btn('d-light-n prev', '‹', e => { e.stopPropagation(); go(-1); }), btn('d-light-n next', '›', e => { e.stopPropagation(); go(1); }));
  lb.addEventListener('click', closeLight);
  lb._go = go; go(0);
  root.append(lb); requestAnimationFrame(() => lb.classList.add('open'));
}
function closeLight() { if (lightEl) { lightEl.remove(); lightEl = null; } }

/* ---------- opening / closing / address ---------- */
const keyFromHash = () => location.hash.startsWith(HASH) ? decodeURIComponent(location.hash.slice(HASH.length)) : null;
function sync() {
  const k = keyFromHash(), e = k && core.entries().find(x => x.k === k);
  if (e) show(e); else if (!root.hidden) hide();
}
function open(k) { openedByUs = true; location.hash = HASH + encodeURIComponent(k); }
function close() {
  if (openedByUs) { openedByUs = false; history.back(); }
  else { history.replaceState(null, '', location.pathname + location.search); hide(); }
}
addEventListener('hashchange', sync);
addEventListener('keydown', e => {
  if (root.hidden) return;
  if (e.key === 'Escape') { e.preventDefault(); if (lightEl) closeLight(); else if (pickerEl) closePicker(); else close(); }
  else if (lightEl && e.key === 'ArrowLeft') lightEl._go(-1);
  else if (lightEl && e.key === 'ArrowRight') lightEl._go(1);
});

window.cutDetail = { open, close };
sync();                                                              // the page was loaded with an address like #/title/movie:123
})();
