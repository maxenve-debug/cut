/* ===========================================================
   CUT!  –  sections 2 + 3 : the archive

   SECTION 3  (search NEW titles on TMDB)
     - type a title  → matching tickets appear (3 at a time, arrows for more)
     - click a ticket → it flies into the box and joins the pile
   SECTION 2  (search what you've ALREADY watched)
     - type a title / year / "film" / "series" → matches from your archive
       appear as tickets, and the folders step aside until you clear the box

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

const IDLE_MSG = 'type a title and your tickets appear below';
const say = (msg, warn = false) => { addStatus.textContent = msg; addStatus.classList.toggle('warn', warn); };

/* small "CUT!" heading inside the box (copy of the home title) */
const homeTitle = $('.title img');
if (homeTitle) {
  const clone = homeTitle.cloneNode(true);
  clone.removeAttribute('alt');          // decorative inside the box
  $('#boxTitle').appendChild(clone);
}

/* the folders are placeholders until the filters exist: don't jump to the top of the page */
$$('.folder').forEach(f => f.addEventListener('click', e => e.preventDefault()));

/* ===========================================================
   THE ARCHIVE DATA  +  THE PILE  (canvas, unlimited entries, newest 60 drawn in full)
   Logical size is the frame opening; the bitmap is 3x.
   An entry:  { k: 'movie:123', t: title, y: year, m: 'movie'|'tv', d: 'YYYY-MM-DD', p: poster path }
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

function resetPile() {
  entries = []; have = new Set(); live = []; heights.fill(H);
  bctx.clearRect(0, 0, W, H); renderPile();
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
  entries.forEach((e, i) => pushLive(e, place(e, i), false));
  renderPile(); updateCount();
}

/* ===========================================================
   A ROW OF THREE TICKETS  (used by section 2 and section 3)
   opts.interactive  can the tickets be clicked?
   opts.describe(it) → { sub, when, saved, label }   what to print under / announce for a ticket
   opts.onPick(it, slot)                              click handler (interactive rows)
   =========================================================== */
function TicketRow(host, { interactive, describe, onPick }) {
  host.append(rowTpl.content.cloneNode(true));
  host.classList.toggle('static', !interactive);
  const prev = $('.prev', host), next = $('.next', host), pagesEl = $('.pages', host);
  const slots = [0, 1, 2].map(n => {
    const s = slotTpl.content.firstElementChild.cloneNode(true);
    s.style.setProperty('--i', n);
    s.disabled = !interactive;
    s.addEventListener('click', () => { if (onPick && s._item && !s.classList.contains('empty')) onPick(s._item, s); });
    host.append(s);
    return s;
  });
  let items = [], page = 0;
  const pageCount = () => Math.max(1, Math.ceil(items.length / CONFIG.perPage));

  function fill(slot, item) {
    const poster = $('.poster img', slot), ph = $('.ph', slot);
    const [b, i, when] = $$('.cap > *', slot);
    slot._item = item;
    poster.classList.remove('on'); poster.onload = poster.onerror = null; poster.removeAttribute('src');
    slot.classList.remove('saved', 'shake');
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
  }

  function swap(slot, item, delay) {
    const tk = $('.tk', slot), wasFilled = !slot.classList.contains('empty');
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
    set(list) { items = list; page = 0; render(); },                 // show a new list, from page 1
    clear(slot) { slot._tok = (slot._tok || 0) + 1; fill(slot, null); },   // empty one slot right now
    shake(slot) { slot.classList.remove('shake'); void slot.offsetWidth; slot.classList.add('shake'); },
  };
}

/* ===========================================================
   SECTION 3 : SEARCH NEW TITLES  (TMDB, or the little demo list when there is no key)
   =========================================================== */
const DEMO_TITLES = [
  ['#Alive', 2020, 'movie'], ['Eternal Sunshine of the Spotless Mind', 2004, 'movie'], ['Frozen', 2013, 'movie'],
  ['Spirited Away', 2001, 'movie'], ['Parasite', 2019, 'movie'], ['Your Name.', 2016, 'movie'], ['Coco', 2017, 'movie'],
  ['Inception', 2010, 'movie'], ['The Grand Budapest Hotel', 2014, 'movie'], ['Mad Max: Fury Road', 2015, 'movie'],
  ['Past Lives', 2023, 'movie'], ['Everything Everywhere All at Once', 2022, 'movie'], ['Frozen II', 2019, 'movie'],
  ['Breaking Bad', 2008, 'tv'], ['Stranger Things', 2016, 'tv'], ['Squid Game', 2021, 'tv'], ['Fleabag', 2016, 'tv'], ['Alice in Borderland', 2020, 'tv'],
].map(([t, y, m]) => ({ k: `demo:${hash(t)}`, t, y: String(y), m, poster: null }));

async function fetchResults(q, signal) {
  if (DEMO) {
    const n = q.toLowerCase();
    return DEMO_TITLES.filter(d => d.t.toLowerCase().includes(n)).slice(0, CONFIG.maxResults);
  }
  const base = (CONFIG.proxy || 'https://api.themoviedb.org/3').replace(/\/$/, '');
  const url = new URL(base + '/search/multi', location.href);
  url.search = new URLSearchParams({ query: q, include_adult: 'false', language: 'en-US', page: '1' });
  const headers = { accept: 'application/json' };
  if (!CONFIG.proxy) {
    if (CONFIG.tmdbKey.length > 40) headers.Authorization = 'Bearer ' + CONFIG.tmdbKey;   // v4 read-access token
    else url.searchParams.set('api_key', CONFIG.tmdbKey);                                  // v3 key
  }
  const res = await fetch(url, { headers, signal });
  if (!res.ok) throw new Error('TMDB ' + res.status);
  const data = await res.json();
  return (data.results || [])
    .filter(r => (r.media_type === 'movie' || r.media_type === 'tv') && (r.title || r.name))
    .map(r => ({ k: `${r.media_type}:${r.id}`, t: r.title || r.name, y: (r.release_date || r.first_air_date || '').slice(0, 4), m: r.media_type, poster: r.poster_path }))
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
  if (q.length < 2) { lastQuery = ''; newRow.set([]); say(IDLE_MSG); return; }
  if (q === lastQuery) return;
  lastQuery = q;
  abortCtl = new AbortController();
  say('looking…');
  try {
    const found = await fetchResults(q, abortCtl.signal);
    if (q !== lastQuery) return;
    newRow.set(found);
    say(found.length ? (DEMO ? 'demo mode: add your TMDB key in archive.js for the full database' : 'pick your ticket') : `nothing found for “${q}”`, !found.length);
  } catch (err) {
    if (err.name === 'AbortError') return;
    lastQuery = ''; newRow.set([]);
    say('couldn’t reach TMDB: check your key / connection', true);
  }
}

addInput.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => runSearch(addInput.value), 280); });
addForm.addEventListener('submit', e => { e.preventDefault(); lastQuery = ''; runSearch(addInput.value); });

/* ===========================================================
   CLICK → FLY INTO THE BOX
   =========================================================== */
function commit(item, slot) {
  const e = { k: item.k, t: item.t, y: item.y, m: item.m, d: today(), p: item.poster || '' };
  const i = entries.length, pl = place(e, i);
  entries.push(e); have.add(e.k); save();
  const it = pushLive(e, pl, true);

  const flight = reduceMotion ? null : fly($('.tk', slot), e, pl);   // clone the ticket first…
  newRow.clear(slot);                                                // …then the picked slot clears
  say(`added “${e.t}” to your archive`);
  libRefresh();                                                      // section 2 now knows about it too

  const land = () => {
    it.hidden = false; renderPile(); updateCount();
    boxEl.classList.remove('thud'); void boxEl.offsetWidth; boxEl.classList.add('thud');
  };
  if (flight) flight.finished.then(land, land); else land();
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
   SECTION 2 : SEARCH WHAT YOU'VE ALREADY WATCHED
   (looks only inside your archive: title, year, "film" or "series")
   =========================================================== */
const libRow = TicketRow($('#libRow'), {
  interactive: false,
  describe: e => ({
    sub: [e.y, kindOf(e.m)].filter(Boolean).join(' · '),
    when: `watched ${niceDate(e.d)}`,
    saved: false,
    label: `${e.t} (${e.y}), watched ${niceDate(e.d)}`,
  }),
});

function goToAdd() {                                                 // scroll down to section 3 and focus its search bar
  scrollTo({ top: document.documentElement.scrollHeight, behavior: 'smooth' });
  let tries = 0;
  const t = setInterval(() => {
    if (!archiveEl.inert) { clearInterval(t); addInput.focus({ preventScroll: true }); }
    else if (++tries > 40) clearInterval(t);
  }, 100);
}

function setLibStatus(text, withAdd = false) {
  libStatus.textContent = text;
  libStatus.classList.toggle('warn', withAdd);
  if (withAdd) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'link'; b.textContent = 'add a title ↓';
    b.addEventListener('click', goToAdd);
    libStatus.append(b);
  }
}

function libRefresh() {
  const raw = libInput.value.trim();
  finderEl.classList.toggle('searching', raw.length > 0);
  if (!raw) { setLibStatus(''); libRow.set([]); return; }
  const tokens = norm(raw).split(/\s+/);
  const found = entries
    .filter(e => { const hay = norm(`${e.t} ${e.y} ${e.m === 'tv' ? 'series tv show' : 'film movie'}`); return tokens.every(t => hay.includes(t)); })
    .reverse();                                                      // most recently watched first
  libRow.set(found);
  if (found.length) setLibStatus(`${found.length} of your ${entries.length} ${entries.length === 1 ? 'title' : 'titles'}`);
  else if (!entries.length) setLibStatus('your archive is empty — ', true);
  else setLibStatus(`nothing you’ve watched matches “${raw}” — `, true);
}

libInput.addEventListener('input', libRefresh);
libInput.addEventListener('keydown', e => { if (e.key === 'Escape') { libInput.value = ''; libRefresh(); } });
libForm.addEventListener('submit', e => { e.preventDefault(); libRefresh(); });

/* ---------- start ---------- */
load();
libRefresh();
if (document.fonts) document.fonts.ready.then(renderPile);
say(DEMO ? 'demo mode: try “frozen”, “parasite”, “squid”…' : IDLE_MSG);

window.cutArchive = {                                                // handy from the browser console
  entries: () => entries.slice(),
  clear: () => { resetPile(); save(); updateCount(); libRefresh(); },
};
})();
