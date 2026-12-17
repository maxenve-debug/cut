/* ===========================================================
   CUT!  –  sections 2 + 3 : the archive

   SECTION 3  (search NEW titles on TMDB)
     - type a title  → matching tickets appear (3 at a time, arrows for more)
     - click a ticket → it flies into the box and joins the pile
   SECTION 2  (search + filter what you've ALREADY watched)
     - type a title / year / genre / director → matches from your archive appear as tickets
     - the folders (year, language, genre, format, director/creator) open a panel of options;
       picked options become chips under the search bar (OR inside one folder, AND across folders)
     - hover a ticket → red × removes it from the archive; "undo" (or Ctrl/Cmd+Z) puts it back

   The archive is saved in this browser (localStorage).

   SET UP (one time):
     1. make a free account at https://www.themoviedb.org and create an API key
        (Settings → API).  Paste the "API Read Access Token" OR the v3 "API Key"
        into CONFIG.tmdbKey below.
     2. Anyone can read a key that sits in a web page.  That is fine for a
        personal site; for a public one point CONFIG.proxy at a tiny serverless
        function that adds the key for you.
   Without a key the page runs in DEMO mode with a small built-in title list.
   =========================================================== */
(() => {
'use strict';

const CONFIG = {
  tmdbKey: 'e08c52a7693cc90203297655a90c6c8a',  // ← your TMDB key / read-access token
  proxy:   '',                                  // optional: e.g. '/api/tmdb' (your own proxy, no key needed here)
  imageBase: 'https://image.tmdb.org/t/p/w342', // poster size
  perPage: 3,                                   // tickets shown at once (matches the 3 slots)
  maxResults: 18,                               // 6 pages of 3 (section 3)
  live: 60,                                     // newest tickets kept as fully drawn slips
  storageKey: 'cut.archive.v1',
};

const $  = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const DEMO = !CONFIG.tmdbKey && !CONFIG.proxy;

/* ---------- little helpers ---------- */
const hash = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
const rng  = seed => () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const pad2 = n => String(n).padStart(2, '0');
const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };
const MONTHS = ['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'];
const niceDate = d => { const [y, m, dd] = d.split('-'); const mon = MONTHS[+m - 1] || ''; return `${+dd} ${mon.charAt(0)}${mon.slice(1).toLowerCase()} ${y}`; };
const norm = s => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
const kindOf = m => m === 'tv' ? 'series' : 'film';

/* ---------- elements ---------- */
const archiveEl = $('.archive'), finderEl = $('.finder');
const boxEl = $('.box'), pileEl = $('#pile'), countEl = $('#count');
const addForm = $('#addForm'), addInput = $('#q'), addStatus = $('#status');          // section 3 (TMDB)
const libForm = $('#libForm'), libInput = $('#libQ'), libStatus = $('#libStatus');    // section 2 (your archive)
const slotTpl = $('#slotTpl'), rowTpl = $('#rowTpl');
const barEl = $('#fbar'), panelChips = $('#panelChips'), panelTitle = $('#panelTitle'), panelNote = $('#panelNote');

const IDLE_MSG = 'type a title and your tickets appear below';
let sayTimer = 0;
function say(msg, warn = false, action = null) {            // action: { label, fn } → a link at the end ("undo")
  clearTimeout(sayTimer);
  addStatus.textContent = msg; addStatus.classList.toggle('warn', warn);
  if (action) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'link'; b.textContent = action.label;
    b.addEventListener('click', () => { b.remove(); action.fn(); });
    addStatus.append(b);
    sayTimer = setTimeout(() => b.remove(), 8000);
  }
}

/* small "CUT!" heading inside the box (copy of the home title) */
const homeTitle = $('.title img');
if (homeTitle) {
  const clone = homeTitle.cloneNode(true);
  clone.removeAttribute('alt');          // decorative inside the box
  $('#boxTitle').appendChild(clone);
}

/* ===========================================================
   THE ARCHIVE DATA  +  THE PILE  (canvas, unlimited entries, newest 60 drawn in full)
   Logical size is the frame opening; the bitmap is 3x.
   An entry:  { k: 'movie:123', t: title, y: year, m: 'movie'|'tv', d: 'YYYY-MM-DD', p: poster path,
                g: [genres], l: language code, r: [directors / creators], x: 1 once details are fetched }
   =========================================================== */
const W = 323, H = 487, S = 3;           // opening size, bitmap scale
const TW = 112, TH = 60;                 // a watched-slip
const LIMIT = 205;                       // the pile never grows above this line (keeps the title visible)
const CELL = 4;
const PAPER = ['#f6efe3', '#efe6d6', '#faf6ee', '#e9e3d8', '#f3ebdd', '#ece7de'];

pileEl.width = W * S; pileEl.height = H * S;
const ctx = pileEl.getContext('2d');
const baked = document.createElement('canvas'); baked.width = W * S; baked.height = H * S;
const bctx = baked.getContext('2d');
ctx.setTransform(S, 0, 0, S, 0, 0); bctx.setTransform(S, 0, 0, S, 0, 0);

let entries = [];                         // everything ever added (small records)
let have = new Set();                     // keys → no duplicates
let live = [];                            // newest slips: { e, pl, hidden }
let heights = new Float32Array(Math.ceil(W / CELL)).fill(H);

const inFlight = new Set();               // entries whose ticket is still flying (their slip isn't drawn yet)

function rebuildPile() {                  // the layout is deterministic, so a rebuild gives the same pile minus / plus one slip
  live = []; heights.fill(H); bctx.clearRect(0, 0, W, H);
  entries.forEach((e, i) => pushLive(e, place(e, i), inFlight.has(e)));
  renderPile();
}
function resetPile() { entries = []; have = new Set(); rebuildPile(); }

/* remove / restore (restoring puts the entry back at its old position, so the pile looks exactly as before) */
function removeEntry(k) {
  const idx = entries.findIndex(e => e.k === k);
  if (idx < 0) return null;
  const [e] = entries.splice(idx, 1);
  have.delete(k); inFlight.delete(e); save(); rebuildPile();
  return { e, idx };
}
function restoreEntry({ e, idx }) {
  if (have.has(e.k)) return;
  entries.splice(Math.min(idx, entries.length), 0, e);
  have.add(e.k); save(); rebuildPile();
}

/* where does slip #i land?  (deterministic, so a reload rebuilds the same pile) */
function place(e, i) {
  const r = rng(hash(e.k + '|' + i));
  const rot = (r() * 2 - 1) * 0.30;                                  // about ±17°
  const c = Math.abs(Math.cos(rot)), s = Math.abs(Math.sin(rot));
  const hw = (TW * c + TH * s) / 2, hh = (TW * s + TH * c) / 2;
  let best = null;
  for (let n = 0; n < 14; n++) {                                     // try a few spots, take the lowest
    const x = hw + 4 + r() * (W - 2 * hw - 8);
    const c0 = Math.max(0, Math.floor((x - hw) / CELL)), c1 = Math.min(heights.length - 1, Math.floor((x + hw) / CELL));
    let ytop = H; for (let k = c0; k <= c1; k++) ytop = Math.min(ytop, heights[k]);
    const score = ytop + r() * 10;
    if (!best || score > best.score) best = { x, ytop, score, c0, c1 };
  }
  const rise = 9 + r() * 12;
  const edge = Math.max(best.ytop - rise, LIMIT + r() * 30);         // top edge of the new slip
  const y = Math.min(edge + hh, H - hh - 2);                         // never through the floor
  for (let k = best.c0; k <= best.c1; k++) heights[k] = Math.min(heights[k], y - hh);
  return { x: best.x, y, rot, paper: Math.floor(r() * PAPER.length) };
}

function wrap(g, text, maxW, maxLines) {
  const words = text.trim().split(/\s+/), lines = []; let cur = '', i = 0;
  while (i < words.length) {
    const w = words[i], test = cur ? cur + ' ' + w : w;
    if (g.measureText(test).width <= maxW) { cur = test; i++; continue; }
    if (cur) { lines.push(cur); cur = ''; if (lines.length === maxLines) break; continue; }
    let n = w.length; while (n > 1 && g.measureText(w.slice(0, n)).width > maxW) n--;   // one very long word
    lines.push(w.slice(0, n)); words[i] = w.slice(n); if (!words[i]) i++;
    if (lines.length === maxLines) break;
  }
  if (cur && lines.length < maxLines) { lines.push(cur); cur = ''; }
  if ((i < words.length || cur) && lines.length) {
    let l = lines[lines.length - 1];
    while (l.length > 1 && g.measureText(l + '…').width > maxW) l = l.slice(0, -1);
    lines[lines.length - 1] = l + '…';
  }
  return lines;
}

/* one small slip: title, year, date-watched stub */
function drawSlip(g, e, paper, withText, ox, oy, rot) {
  const hw = TW / 2, hh = TH / 2, stubX = hw - 30;
  g.save(); g.translate(ox, oy); g.rotate(rot);
  g.shadowColor = 'rgba(0,0,0,.4)'; g.shadowBlur = 4; g.shadowOffsetY = 1.5;
  g.beginPath();
  g.roundRect(-hw, -hh, TW, TH, 3);
  g.moveTo(-hw + 5.5, 0); g.arc(-hw, 0, 5.5, 0, Math.PI * 2);        // side notches
  g.moveTo(hw + 5.5, 0);  g.arc(hw, 0, 5.5, 0, Math.PI * 2);
  g.fillStyle = PAPER[paper]; g.fill('evenodd');
  g.shadowColor = 'transparent';

  g.strokeStyle = 'rgba(60,50,40,.30)'; g.lineWidth = 1; g.setLineDash([2, 2.5]);   // tear line
  g.beginPath(); g.moveTo(stubX, -hh + 3); g.lineTo(stubX, hh - 3); g.stroke(); g.setLineDash([]);
  g.fillStyle = '#c9566f'; g.fillRect(-hw + 9, -hh + 7, 16, 2);       // little accent bar

  if (withText) {
    const [yy, mm, dd] = e.d.split('-');
    g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    g.fillStyle = '#2b2d36'; g.font = '600 9.5px Fredoka, "Trebuchet MS", sans-serif';
    wrap(g, e.t, stubX - 6 - (-hw + 9), 2).forEach((ln, n) => g.fillText(ln, -hw + 9, -hh + 21 + n * 11));
    g.fillStyle = '#6b6f7a'; g.font = '500 8px Fredoka, "Trebuchet MS", sans-serif';
    g.fillText(`${e.y || '—'} · ${e.m === 'tv' ? 'SERIES' : e.m === 'movie' ? 'FILM' : 'WATCHED'}`, -hw + 9, hh - 7);
    g.textAlign = 'center';
    const cx = (stubX + hw) / 2;
    g.fillStyle = '#c9566f'; g.font = '700 6px Fredoka, sans-serif'; g.fillText('WATCHED', cx, -hh + 11);
    g.fillStyle = '#2b2d36'; g.font = '700 9px Fredoka, sans-serif'; g.fillText(`${+dd} ${MONTHS[+mm - 1]}`, cx, 2);
    g.fillStyle = '#6b6f7a'; g.font = '500 8px Fredoka, sans-serif'; g.fillText(yy, cx, 12);
  } else {                                                           // buried slips: just faint print
    g.fillStyle = 'rgba(40,40,50,.16)';
    g.fillRect(-hw + 9, -hh + 16, 48, 3); g.fillRect(-hw + 9, -hh + 24, 34, 3); g.fillRect(-hw + 9, hh - 11, 22, 2.5);
    g.fillRect(stubX + 6, -3, 18, 3);
  }
  g.restore();
}

function renderPile() {
  ctx.clearRect(0, 0, W, H);
  ctx.drawImage(baked, 0, 0, W, H);
  for (const it of live) if (!it.hidden) drawSlip(ctx, it.e, it.pl.paper, true, it.pl.x, it.pl.y, it.pl.rot);
}

function pushLive(e, pl, hidden) {
  const it = { e, pl, hidden };
  live.push(it);
  if (live.length > CONFIG.live) {                                   // oldest slip is flattened into the static layer
    const o = live.shift(); drawSlip(bctx, o.e, o.pl.paper, false, o.pl.x, o.pl.y, o.pl.rot);
  }
  return it;
}

function updateCount() {
  const n = entries.length;
  countEl.textContent = n === 0 ? 'your box is empty' : `${n} ${n === 1 ? 'title' : 'titles'} watched`;
}

/* ---------- save / load ---------- */
function save() { try { localStorage.setItem(CONFIG.storageKey, JSON.stringify(entries)); } catch (_) {} }
function load() {
  try { const raw = JSON.parse(localStorage.getItem(CONFIG.storageKey) || '[]'); if (Array.isArray(raw)) entries = raw.filter(e => e && e.k && e.t && e.d); } catch (_) { entries = []; }
  have = new Set(entries.map(e => e.k));
  rebuildPile(); updateCount();
}

/* ===========================================================
   A ROW OF THREE TICKETS  (used by section 2 and section 3)
   opts.interactive  can the tickets be clicked?
   opts.describe(it) → { sub, when, saved, label }   what to print under / announce for a ticket
   opts.onPick(it, slot)                              click handler (interactive rows)
   =========================================================== */
function TicketRow(host, { interactive, removable = false, hideEmpty = false, describe, onPick, onRemove }) {
  host.append(rowTpl.content.cloneNode(true));
  host.classList.toggle('static', !interactive);
  host.classList.toggle('removable', removable);
  host.classList.toggle('hide-empty', hideEmpty);
  const prev = $('.prev', host), next = $('.next', host), pagesEl = $('.pages', host);
  const slots = [0, 1, 2].map(n => {
    const s = slotTpl.content.firstElementChild.cloneNode(true);
    const rm = $('.rm', s);
    s.style.setProperty('--i', n);
    s.setAttribute('role', interactive ? 'button' : 'group');
    s.tabIndex = -1;
    if (interactive) {
      s.addEventListener('click', () => { if (onPick && s._item && !s.classList.contains('empty')) onPick(s._item, s); });
      s.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target === s) { e.preventDefault(); s.click(); } });
    }
    if (removable) rm.addEventListener('click', e => { e.stopPropagation(); if (s._item && !s._busy) onRemove(s._item, s); });
    else rm.remove();
    host.append(s);
    return s;
  });
  let items = [], page = 0;
  const pageCount = () => Math.max(1, Math.ceil(items.length / CONFIG.perPage));

  function fill(slot, item) {
    const tk = $('.tk', slot), poster = $('.poster img', slot), ph = $('.ph', slot), rm = $('.rm', slot);
    const [b, i, when] = $$('.cap > *', slot);
    tk.getAnimations().forEach(a => a.cancel());
    slot._item = item; slot._busy = false;
    poster.classList.remove('on'); poster.onload = poster.onerror = null; poster.removeAttribute('src');
    slot.classList.remove('saved', 'shake');
    slot.tabIndex = interactive && item ? 0 : -1;
    if (rm) rm.tabIndex = item ? 0 : -1;
    if (!item) {
      slot.classList.add('empty'); slot.setAttribute('aria-label', 'Empty ticket slot');
      ph.textContent = b.textContent = i.textContent = when.textContent = '';
      return;
    }
    const d = describe(item);
    slot.classList.remove('empty');
    ph.textContent = item.t; ph.style.setProperty('--h', hash(item.t) % 360);
    const path = item.poster || item.p;
    if (path) {
      poster.onload = () => poster.classList.add('on');
      poster.onerror = () => poster.removeAttribute('src');
      poster.src = CONFIG.imageBase + path;
    }
    b.textContent = item.t; i.textContent = d.sub; when.textContent = d.when || '';
    slot.classList.toggle('saved', !!d.saved);
    slot.setAttribute('aria-label', d.label);
    if (rm) rm.setAttribute('aria-label', `Remove ${item.t} from your archive`);
  }

  function swap(slot, item, delay) {
    const tk = $('.tk', slot);
    const fading = tk.getAnimations().some(a => a.id === 'rm');                // a removed ticket is already fading out
    const wasFilled = !slot.classList.contains('empty') && !fading;
    const tok = slot._tok = (slot._tok || 0) + 1;
    setTimeout(async () => {
      if (tok !== slot._tok) return;
      if (wasFilled && !reduceMotion) {
        try { await tk.animate([{ transform: 'rotateY(0deg)' }, { transform: 'rotateY(88deg)' }], { duration: 140, easing: 'ease-in' }).finished; } catch (_) {}
        if (tok !== slot._tok) return;
      }
      fill(slot, item);
      if (item && !reduceMotion) tk.animate([{ transform: 'rotateY(-88deg) translateY(10px)' }, { transform: 'rotateY(0deg)' }], { duration: 280, easing: 'cubic-bezier(.2,.8,.3,1)' });
    }, delay);
  }

  function render() {
    slots.forEach((slot, n) => swap(slot, items[page * CONFIG.perPage + n] || null, n * 70));
    prev.disabled = page <= 0;
    next.disabled = page >= pageCount() - 1;
    pagesEl.textContent = pageCount() > 1 ? `${page + 1} / ${pageCount()}` : '';
  }
  prev.addEventListener('click', () => { if (page > 0) { page--; render(); } });
  next.addEventListener('click', () => { if (page < pageCount() - 1) { page++; render(); } });
  render();

  return {
    /* show a list. Unchanged lists are left alone (no flicker) unless force is set.
       keepPage: stay on the current page (used after removing a ticket). */
    set(list, { keepPage = false, force = false } = {}) {
      const same = list.length === items.length && list.every((it, i) => it === items[i]);
      items = list;
      if (same && !force && (keepPage || page === 0)) return;
      page = keepPage ? Math.min(page, pageCount() - 1) : 0;
      render();
    },
    redraw() { render(); },                                                    // re-fill the current page (brings picked tickets back)
    restamp() {                                                                // refresh "already in archive" stamps in place
      slots.forEach(s => { if (s._item) { const d = describe(s._item); s.classList.toggle('saved', !!d.saved); s.setAttribute('aria-label', d.label); } });
    },
    clear(slot) { slot._tok = (slot._tok || 0) + 1; fill(slot, null); },        // empty one slot right now
    shake(slot) { slot.classList.remove('shake'); void slot.offsetWidth; slot.classList.add('shake'); },
    tearOff(slot) {                                                            // fade a ticket away, resolves when it is gone
      slot._busy = true;
      if (reduceMotion) return Promise.resolve();
      const a = $('.tk', slot).animate(
        [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(-34px) rotate(7deg) scale(.92)' }],
        { duration: 300, easing: 'ease-in', fill: 'forwards', id: 'rm' });
      return a.finished.catch(() => {});
    },
  };
}

/* ===========================================================
   A SCROLLING GRID OF TICKETS  (section 2: every match, no paging)
   =========================================================== */
function TicketGrid(host, { describe, onPick, onRemove }) {
  let items = [], fresh = 0;
  function make(item, n) {
    const s = slotTpl.content.firstElementChild.cloneNode(true), d = describe(item);
    s.classList.remove('empty', 'a-item');
    s.setAttribute('role', 'button'); s.tabIndex = 0; s.setAttribute('aria-label', d.label);
    s.style.setProperty('--n', Math.min(n, 14)); s._item = item;
    const ph = $('.ph', s), poster = $('.poster img', s), rm = $('.rm', s);
    const [b, i, when] = $$('.cap > *', s);
    ph.textContent = item.t; ph.style.setProperty('--h', hash(item.t) % 360);
    const path = item.poster || item.p;
    if (path) { poster.loading = 'lazy'; poster.onload = () => poster.classList.add('on'); poster.onerror = () => poster.removeAttribute('src'); poster.src = CONFIG.imageBase + path; }
    b.textContent = item.t; i.textContent = d.sub; when.textContent = d.when || '';
    rm.tabIndex = 0; rm.setAttribute('aria-label', `Remove ${item.t} from your archive`);
    s.addEventListener('click', () => { if (!s._busy && onPick) onPick(item, s); });
    s.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target === s) { e.preventDefault(); s.click(); } });
    rm.addEventListener('click', e => { e.stopPropagation(); if (!s._busy) onRemove(item, s); });
    return s;
  }
  return {
    set(list, { keepPage = false } = {}) {                              // keepPage = keep the scroll position
      if (list.length === items.length && list.every((it, i) => it === items[i])) return;
      items = list;
      const keep = host.scrollTop;
      if (!keepPage) { host.classList.add('fresh'); clearTimeout(fresh); fresh = setTimeout(() => host.classList.remove('fresh'), 900); }
      host.replaceChildren(...list.map(make));
      host.scrollTop = keepPage ? keep : 0;
    },
    top() { host.scrollTop = 0; },
    tearOff(slot) {
      slot._busy = true;
      if (reduceMotion) return Promise.resolve();
      return $('.tk', slot).animate(
        [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(-34px) rotate(7deg) scale(.92)' }],
        { duration: 300, easing: 'ease-in', fill: 'forwards' }).finished.catch(() => {});
    },
  };
}

/* ===========================================================
   SECTION 3 : SEARCH NEW TITLES  (TMDB, or the little demo list when there is no key)
   =========================================================== */
const DEMO_TITLES = [
  ['#Alive', 2020, 'movie', ['Horror', 'Thriller'], 'ko', ['Cho Il-hyung']],
  ['Eternal Sunshine of the Spotless Mind', 2004, 'movie', ['Drama', 'Romance', 'Science Fiction'], 'en', ['Michel Gondry']],
  ['Frozen', 2013, 'movie', ['Animation', 'Family', 'Adventure'], 'en', ['Chris Buck', 'Jennifer Lee']],
  ['Spirited Away', 2001, 'movie', ['Animation', 'Fantasy', 'Family'], 'ja', ['Hayao Miyazaki']],
  ['Parasite', 2019, 'movie', ['Comedy', 'Thriller', 'Drama'], 'ko', ['Bong Joon-ho']],
  ['Your Name.', 2016, 'movie', ['Animation', 'Romance', 'Drama'], 'ja', ['Makoto Shinkai']],
  ['Coco', 2017, 'movie', ['Animation', 'Family', 'Fantasy'], 'en', ['Lee Unkrich', 'Adrian Molina']],
  ['Inception', 2010, 'movie', ['Action', 'Science Fiction', 'Adventure'], 'en', ['Christopher Nolan']],
  ['The Grand Budapest Hotel', 2014, 'movie', ['Comedy', 'Drama'], 'en', ['Wes Anderson']],
  ['Mad Max: Fury Road', 2015, 'movie', ['Action', 'Adventure', 'Science Fiction'], 'en', ['George Miller']],
  ['Past Lives', 2023, 'movie', ['Drama', 'Romance'], 'en', ['Celine Song']],
  ['Everything Everywhere All at Once', 2022, 'movie', ['Action', 'Adventure', 'Science Fiction'], 'en', ['Daniel Kwan', 'Daniel Scheinert']],
  ['Frozen II', 2019, 'movie', ['Animation', 'Family', 'Adventure'], 'en', ['Chris Buck', 'Jennifer Lee']],
  ['Breaking Bad', 2008, 'tv', ['Drama', 'Crime'], 'en', ['Vince Gilligan']],
  ['Stranger Things', 2016, 'tv', ['Sci-Fi & Fantasy', 'Mystery'], 'en', ['The Duffer Brothers']],
  ['Squid Game', 2021, 'tv', ['Drama', 'Action & Adventure'], 'ko', ['Hwang Dong-hyuk']],
  ['Fleabag', 2016, 'tv', ['Comedy', 'Drama'], 'en', ['Phoebe Waller-Bridge']],
  ['Alice in Borderland', 2020, 'tv', ['Sci-Fi & Fantasy', 'Mystery'], 'ja', ['Shinsuke Sato']],
].map(([t, y, m, g, l, r]) => ({ k: `demo:${hash(t)}`, t, y: String(y), m, poster: null, g, l, r }));

async function tmdb(path, params = {}, signal) {
  const base = (CONFIG.proxy || 'https://api.themoviedb.org/3').replace(/\/$/, '');
  const url = new URL(base + path, location.href);
  url.search = new URLSearchParams({ language: 'en-US', ...params });
  const headers = { accept: 'application/json' };
  if (!CONFIG.proxy) {
    if (CONFIG.tmdbKey.length > 40) headers.Authorization = 'Bearer ' + CONFIG.tmdbKey;   // v4 read-access token
    else url.searchParams.set('api_key', CONFIG.tmdbKey);                                  // v3 key
  }
  const res = await fetch(url, { headers, signal });
  if (!res.ok) { const err = new Error('TMDB ' + res.status); err.status = res.status; throw err; }
  return res.json();
}

async function fetchResults(q, signal) {
  if (DEMO) {
    const n = q.toLowerCase();
    return DEMO_TITLES.filter(d => d.t.toLowerCase().includes(n)).slice(0, CONFIG.maxResults);
  }
  const data = await tmdb('/search/multi', { query: q, include_adult: 'false', page: '1' }, signal);
  return (data.results || [])
    .filter(r => (r.media_type === 'movie' || r.media_type === 'tv') && (r.title || r.name))
    .map(r => ({ k: `${r.media_type}:${r.id}`, t: r.title || r.name, y: (r.release_date || r.first_air_date || '').slice(0, 4), m: r.media_type, poster: r.poster_path, l: r.original_language || '' }))
    .sort((a, b) => !!b.poster - !!a.poster)                       // titles with posters first (stable)
    .slice(0, CONFIG.maxResults);
}

const newRow = TicketRow($('#newRow'), {
  interactive: true,
  describe: it => {
    const saved = have.has(it.k);
    return {
      sub: [it.y, kindOf(it.m)].filter(Boolean).join(' · '),
      saved,
      label: saved ? `${it.t} (${it.y}) is already in your archive` : `Add ${it.t} (${it.y}) to your archive`,
    };
  },
  onPick: (item, slot) => {
    if (have.has(item.k)) {                                          // same title twice → no second ticket
      newRow.shake(slot);
      say(`“${item.t}” is already in your archive ✓`, true);
      return;
    }
    commit(item, slot);
  },
});

let abortCtl = null, timer = null, lastQuery = '';

async function runSearch(q) {
  q = q.trim();
  clearTimeout(timer);
  if (abortCtl) abortCtl.abort();
  if (q.length < 2) { lastQuery = ''; newRow.set([], { force: true }); say(IDLE_MSG); return; }
  if (q === lastQuery) return;
  lastQuery = q;
  abortCtl = new AbortController();
  say('looking…');
  try {
    const found = await fetchResults(q, abortCtl.signal);
    if (q !== lastQuery) return;
    newRow.set(found, { force: true });
    say(found.length ? (DEMO ? 'demo mode: add your TMDB key in archive.js for the full database' : 'pick your ticket') : `nothing found for “${q}”`, !found.length);
  } catch (err) {
    if (err.name === 'AbortError') return;
    lastQuery = ''; newRow.set([], { force: true });
    say('couldn’t reach TMDB: check your key / connection', true);
  }
}

addInput.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => runSearch(addInput.value), 280); });
addForm.addEventListener('submit', e => { e.preventDefault(); lastQuery = ''; runSearch(addInput.value); });

/* ===========================================================
   CLICK → FLY INTO THE BOX
   =========================================================== */
function commit(item, slot) {
  const e = { k: item.k, t: item.t, y: item.y, m: item.m, d: today(), p: item.poster || '',
              g: item.g || [], l: item.l || '', r: item.r || [], x: item.g ? 1 : 0 };
  const i = entries.length, pl = place(e, i);
  entries.push(e); have.add(e.k); inFlight.add(e); save();
  pushLive(e, pl, true);

  const flight = reduceMotion ? null : fly($('.tk', slot), e, pl);   // clone the ticket first…
  newRow.clear(slot);                                                // …then the picked slot clears
  say(`added “${e.t}” ·`, false, { label: 'undo', fn: () => undoAdd(e) });
  onDataChanged();                                                   // section 2 now knows about it too
  enrichSoon([e]);

  const land = () => {
    inFlight.delete(e);
    const li = live.find(x => x.e === e);                            // (the pile may have been rebuilt meanwhile)
    if (li) { li.hidden = false; renderPile(); }
    boxEl.classList.remove('thud'); void boxEl.offsetWidth; boxEl.classList.add('thud');
  };
  if (flight) flight.finished.then(land, land); else land();
}

/* "undo" right after adding the wrong ticket */
function undoAdd(e) {
  if (!removeEntry(e.k)) return;
  say(`removed “${e.t}” — pick again below`);
  newRow.redraw();                                                   // the ticket comes back into its slot
  onDataChanged();
}

/* big ticket → small slip, over the frame and down into the opening (all in screen pixels) */
function fly(tkEl, e, pl) {
  const tr = tkEl.getBoundingClientRect(), pr = pileEl.getBoundingClientRect(), br = boxEl.getBoundingClientRect();
  const k = pr.width / W;                                            // pile unit → screen px
  const a = { x: tr.left + tr.width / 2, y: tr.top + tr.height / 2 };         // start: centre of the ticket
  const land = { x: pr.left + pl.x * k, y: pr.top + pl.y * k };               // landing centre
  const hover = { x: land.x, y: br.top - 6 * k };

  const BW = tkEl.offsetWidth, BH = tkEl.offsetHeight;               // layout size (ignores the hover tilt)
  const MW = (TW + 12) * k, MH = (TH + 12) * k;
  const flyer = document.createElement('div');
  flyer.className = 'flyer'; flyer.style.width = BW + 'px'; flyer.style.height = BH + 'px';
  const big = tkEl.cloneNode(true); big.classList.add('fly-big'); big.style.transition = 'none'; big.style.opacity = '1';
  const mini = document.createElement('canvas'); mini.width = (TW + 12) * S; mini.height = (TH + 12) * S;
  mini.style.cssText = `position:absolute;left:50%;top:50%;width:${MW}px;height:${MH}px;margin:${-MH / 2}px 0 0 ${-MW / 2}px`;
  const mg = mini.getContext('2d'); mg.scale(S, S);
  const paint = () => { mg.clearRect(0, 0, TW + 12, TH + 12); drawSlip(mg, e, pl.paper, true, (TW + 12) / 2, (TH + 12) / 2, 0); };
  paint(); document.fonts && document.fonts.ready.then(paint);
  flyer.append(big, mini); archiveEl.appendChild(flyer);

  const at = (p, rot) => `translate(${p.x - BW / 2}px, ${p.y - BH / 2}px) rotate(${rot}rad)`;
  const dur = 1500;
  const anim = flyer.animate([
    { transform: at(a, 0),                                  offset: 0,   easing: 'cubic-bezier(.3,.7,.4,1)' },
    { transform: at({ x: a.x - 40, y: a.y - 130 }, -.12),    offset: .16, easing: 'ease-in-out' },
    { transform: at(hover, pl.rot * .3 - .18),              offset: .40, easing: 'cubic-bezier(.55,0,1,.7)' },
    { transform: at(land, pl.rot),                          offset: .70, easing: 'cubic-bezier(.2,.6,.4,1)' },
    { transform: at({ x: land.x, y: land.y - 9 * k }, pl.rot * 1.05), offset: .80, easing: 'ease-in' },
    { transform: at({ x: land.x, y: land.y + 1.5 * k }, pl.rot), offset: .90, easing: 'ease-out' },
    { transform: at(land, pl.rot),                          offset: 1 },
  ], { duration: dur, fill: 'forwards' });

  big.animate([
    { opacity: 1, transform: 'scale(1)' },
    { opacity: 1, transform: 'scale(.55)', offset: .2 },
    { opacity: 0, transform: 'scale(.3)',  offset: .38 },
    { opacity: 0, transform: 'scale(.3)' },
  ], { duration: dur, fill: 'both' });
  mini.animate([
    { opacity: 0, transform: 'scale(.35)' },
    { opacity: 0, transform: 'scale(.35)', offset: .16 },
    { opacity: 1, transform: 'scale(.92)', offset: .38 },
    { opacity: 1, transform: 'scale(1)',   offset: .70 },
    { opacity: 1, transform: 'scale(1)' },
  ], { duration: dur, fill: 'both' });

  anim.finished.then(() => flyer.remove(), () => flyer.remove());
  return anim;
}

/* ===========================================================
   TMDB DETAILS  (genre, language, director / creator) for the section-2 filters
   Fetched once per title in the background; old entries are filled in the same way.
   =========================================================== */
const enrichQueue = []; let pumping = false;
async function enrich(e) {
  if (e.x || DEMO) return;
  const m = /^(movie|tv):(\d+)$/.exec(e.k);
  if (!m) { e.x = 1; return; }
  try {
    const d = await tmdb(`/${m[1]}/${m[2]}`, m[1] === 'movie' ? { append_to_response: 'credits' } : {});
    e.g = (d.genres || []).map(g => g.name);
    e.l = d.original_language || e.l || '';
    e.r = [...new Set((m[1] === 'movie' ? (d.credits?.crew || []).filter(c => c.job === 'Director') : (d.created_by || [])).map(c => c.name))];
    if (!e.p && d.poster_path) e.p = d.poster_path;
    e.x = 1;
  } catch (err) {
    if (err.status === 404) e.x = 2; else return;                      // 404: gone from TMDB, stop asking · other errors: retry next visit
  }
  if (entries.includes(e)) { save(); onDataChanged(); }
}
function enrichSoon(list) {
  for (const e of list) if (!e.x && !enrichQueue.includes(e)) enrichQueue.push(e);
  pump();
}
async function pump() {
  if (pumping) return; pumping = true;
  while (enrichQueue.length) { await enrich(enrichQueue.shift()); await sleep(160); }
  pumping = false;
}

/* ===========================================================
   SECTION 2 : SEARCH + FILTER WHAT YOU'VE ALREADY WATCHED
   views:  home (folders) · panel (one folder's options) · results (tickets)
   =========================================================== */
const decadeOf = e => e.y ? String(Math.floor(+e.y / 10) * 10) : '';
const langNames = (() => { try { return new Intl.DisplayNames(['en'], { type: 'language' }); } catch (_) { return null; } })();
const FILTERS = {
  year:     { title: 'year',               short: 'year',     values: e => e.y ? [decadeOf(e)] : [],            text: v => `${v}s` },
  language: { title: 'language',           short: 'language', values: e => e.l ? [e.l] : [],                    text: v => { try { return langNames?.of(v) || v; } catch (_) { return v; } } },
  genre:    { title: 'genre',              short: 'genre',    values: e => e.g || [],                            text: v => v },
  format:   { title: 'format',             short: 'format',   values: e => [e.m === 'tv' ? 'series' : 'film'],   text: v => v },
  person:   { title: 'director / creator', short: 'by',       values: e => e.r || [],                            text: v => v },
};
const sel = Object.fromEntries(Object.keys(FILTERS).map(k => [k, new Set()]));
const activeCount = () => Object.values(sel).reduce((n, set) => n + set.size, 0);
const queryTokens = () => { const raw = libInput.value.trim(); return raw ? norm(raw).split(/\s+/) : []; };

let view = 'home', panelName = 'genre', lastN = 0;

function matches(e, tokens, except) {
  if (tokens.length) {
    const hay = norm(`${e.t} ${e.y} ${e.m === 'tv' ? 'series tv show' : 'film movie'} ${(e.g || []).join(' ')} ${(e.r || []).join(' ')}`);
    if (!tokens.every(t => hay.includes(t))) return false;
  }
  for (const [name, set] of Object.entries(sel)) {
    if (name === except || !set.size) continue;
    if (!FILTERS[name].values(e).some(v => set.has(v))) return false;
  }
  return true;
}

/* options of one folder, counted against everything else that is active (so a pick never leads to 0 tickets) */
function optionsFor(name) {
  const tokens = queryTokens(), f = FILTERS[name], counts = new Map();
  for (const e of entries) if (matches(e, tokens, name)) for (const v of new Set(f.values(e))) counts.set(v, (counts.get(v) || 0) + 1);
  for (const v of sel[name]) if (!counts.has(v)) counts.set(v, 0);        // picked options stay visible
  return [...counts].sort((a, b) => name === 'year' ? b[0] - a[0] : b[1] - a[1] || f.text(a[0]).localeCompare(f.text(b[0])));
}

function el(tag, cls, text) { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
function chipBtn(cls, label, fn, aria) {
  const b = el('button', 'chip ' + cls); b.type = 'button'; b.addEventListener('click', fn);
  if (aria) b.setAttribute('aria-label', aria);
  b.append(label); return b;
}

/* ---------- the panel ---------- */
function renderPanel() {
  const f = FILTERS[panelName], opts = optionsFor(panelName), keep = panelChips.scrollTop;
  panelTitle.textContent = f.title;
  panelChips.replaceChildren(...(opts.length ? opts.map(([v, n]) => {
    const on = sel[panelName].has(v);
    const b = chipBtn('opt' + (on ? ' on' : ''), f.text(v), () => toggle(panelName, v));
    b.setAttribute('aria-pressed', on); b.append(el('small', '', n));
    return b;
  }) : [el('span', 'empty-note', entries.length ? 'nothing to pick here with the current search / filters' : 'your archive is empty — add a title first')]));
  panelChips.scrollTop = keep;
  const missing = panelName === 'format' ? 0 : entries.filter(e => !f.values(e).length).length;
  const loading = !DEMO && entries.some(e => !e.x);
  panelNote.textContent = !missing ? '' : loading ? `fetching details for ${missing} title${missing === 1 ? '' : 's'}…`
    : `${missing} title${missing === 1 ? ' has' : 's have'} no ${panelName === 'person' ? 'director / creator' : f.short} info`;
}
function openPanel(name) { panelName = name; clearToast(); setView('panel'); libRefresh(true); panelChips.scrollTop = 0; $('.chip', panelChips)?.focus({ preventScroll: true }); }
function closePanel() { setView(libInput.value.trim() || activeCount() ? 'results' : 'home'); libRefresh(true); }
function toggle(name, v) { const set = sel[name]; set.has(v) ? set.delete(v) : set.add(v); libRefresh(); }

/* ---------- active-filter chips ---------- */
function renderBar() {
  const kids = [];
  for (const [name, set] of Object.entries(sel)) for (const v of set) {
    const t = `${FILTERS[name].short} · ${FILTERS[name].text(v)}`;
    const c = chipBtn('tag', t + ' ', () => { set.delete(v); settle(); }, `Remove filter ${t}`); c.append(el('b', '', '✕'));
    kids.push(c);
  }
  if (kids.length) {
    kids.push(chipBtn('ghost', 'clear all', clearFilters));
    if (view === 'results') kids.push(chipBtn('act', '+ filters', () => setView('home')));
    else if (lastN) kids.push(chipBtn('act', `show ${lastN} →`, () => setView('results')));
  }
  barEl.replaceChildren(...kids);
}
function renderBadges() {
  $$('.folder').forEach(f => { const n = sel[f.dataset.filter].size; if (n) f.dataset.count = n; else f.removeAttribute('data-count'); });
}
function clearFilters() { Object.values(sel).forEach(s => s.clear()); settle(); }
function settle() {                                                   // after removing a filter: go home if nothing is left to show
  if (view === 'results' && !libInput.value.trim() && !activeCount()) setView('home');
  libRefresh();
}

function setView(v) {
  view = v;
  finderEl.classList.remove('view-home', 'view-panel', 'view-results');
  finderEl.classList.add('view-' + v);
  libRow.top();
  renderBar(); renderStatus();
}

/* ---------- status line + undo toast ---------- */
let toast = null, toastTimer = 0;
function showToast(text, action) { toast = { text, action }; clearTimeout(toastTimer); toastTimer = setTimeout(clearToast, 8000); renderStatus(); }
function clearToast() { if (!toast) return; toast = null; clearTimeout(toastTimer); renderStatus(); }
function statusLink(label, fn) { const b = el('button', 'link', label); b.type = 'button'; b.addEventListener('click', fn); return b; }

function renderStatus() {
  libStatus.replaceChildren(); libStatus.classList.remove('warn');
  if (toast) { libStatus.append(toast.text); if (toast.action) libStatus.append(statusLink(toast.action.label, toast.action.fn)); return; }
  const raw = libInput.value.trim(), active = activeCount();
  if (!raw && !active) return;
  const n = lastN;
  if (n) { libStatus.append(view === 'panel' ? `${n} ${n === 1 ? 'title matches' : 'titles match'}` : `${n} of your ${entries.length} ${entries.length === 1 ? 'title' : 'titles'}`); return; }
  libStatus.classList.add('warn');
  if (!entries.length) libStatus.append('your archive is empty — ', statusLink('add a title ↓', goToAdd));
  else if (active) libStatus.append('nothing matches — ', statusLink('clear filters', clearFilters), ...(raw ? [' · ', statusLink('add a title ↓', goToAdd)] : []));
  else libStatus.append(`nothing you’ve watched matches “${raw}” — `, statusLink('add a title ↓', goToAdd));
}

/* ---------- the result tickets (with remove) ---------- */
const libRow = TicketGrid($('#libGrid'), {
  onPick: item => window.cutDetail && window.cutDetail.open(item.k),
  describe: e => ({
    sub: [e.y, kindOf(e.m)].filter(Boolean).join(' · '),
    when: `watched ${niceDate(e.d)}`,
    saved: false,
    label: `${e.t} (${e.y}), watched ${niceDate(e.d)}`,
  }),
  onRemove: async (item, slot) => {
    await libRow.tearOff(slot);
    const r = removeEntry(item.k);
    if (!r) return;
    undoStack.push(r);
    showToast(`removed “${r.e.t}” · `, { label: 'undo', fn: undoLast });
    onDataChanged(true);
  },
});

const undoStack = [];
function undoLast() {
  const r = undoStack.pop();
  if (!r) return;
  restoreEntry(r);
  showToast(`restored “${r.e.t}”` + (undoStack.length ? ' · ' : ''), undoStack.length ? { label: `undo ${undoStack.length} more`, fn: undoLast } : null);
  onDataChanged(true);
}
addEventListener('keydown', e => {                                     // Ctrl/Cmd+Z puts back the last removed title (not while typing)
  if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && undoStack.length && !/^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName)) {
    e.preventDefault(); undoLast();
  }
});

/* something about the archive changed (added / removed / details arrived) */
function onDataChanged(keepPage = true) {
  updateCount();
  for (const [name, set] of Object.entries(sel)) {                    // drop picks that no longer exist anywhere
    const exists = new Set(entries.flatMap(e => FILTERS[name].values(e)));
    for (const v of [...set]) if (!exists.has(v)) set.delete(v);
  }
  newRow.restamp();
  libRefresh(keepPage);
}

function libRefresh(keepPage = false) {
  const tokens = queryTokens();
  const found = entries.filter(e => matches(e, tokens)).reverse();     // most recently watched first
  lastN = found.length;
  finderEl.classList.toggle('has-filters', activeCount() > 0);
  libRow.set(found, { keepPage });
  renderBadges(); renderBar(); renderStatus();
  if (view === 'panel') renderPanel();
}

function goToAdd() {                                                  // scroll down to section 3 and focus its search bar
  scrollTo({ top: document.documentElement.scrollHeight, behavior: 'smooth' });
  let tries = 0;
  const t = setInterval(() => {
    if (!archiveEl.inert) { clearInterval(t); addInput.focus({ preventScroll: true }); }
    else if (++tries > 40) clearInterval(t);
  }, 100);
}

/* ---------- wiring ---------- */
$$('.folder').forEach(f => f.addEventListener('click', e => { e.preventDefault(); openPanel(f.dataset.filter); }));
$('#panelBack').addEventListener('click', closePanel);
libInput.addEventListener('input', () => {
  clearToast();
  if (libInput.value.trim()) setView('results');
  else if (view === 'panel') closePanel();
  else if (view === 'results' && !activeCount()) setView('home');
  libRefresh();
});
libInput.addEventListener('keydown', e => { if (e.key === 'Escape') { libInput.value = ''; libInput.dispatchEvent(new Event('input')); } });
addEventListener('keydown', e => { if (e.key === 'Escape' && view === 'panel' && !finderEl.inert) closePanel(); });
libForm.addEventListener('submit', e => { e.preventDefault(); if (libInput.value.trim()) setView('results'); libRefresh(); });

/* ---------- start ---------- */
load();
libRefresh();
enrichSoon(entries);                                                   // fill in genre / language / director for older entries
if (document.fonts) document.fonts.ready.then(renderPile);
say(DEMO ? 'demo mode: try “frozen”, “parasite”, “squid”…' : IDLE_MSG);

window.cutCore = { tmdb, entries: () => entries, hasKey: !DEMO, demo: DEMO };   // for detail.js
window.cutArchive = {                                                // handy from the browser console
  entries: () => entries.slice(),
  clear: () => { resetPile(); save(); updateCount(); libRefresh(); },
};
})();
