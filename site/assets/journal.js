// Contents tracking, the lettering switch, and the pop-up windows.
{
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const html = document.documentElement, ROOT = new URL(html.dataset.root || './', location.href);
const el = (tag, props = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) k in n ? (n[k] = v) : n.setAttribute(k, v);
  n.append(...kids.filter(k => k != null));
  return n;
};

/* ---------- lettering ---------- */

const hand = $('#hand');
if (hand) {
  hand.value = html.dataset.hand;
  hand.onchange = () => { html.dataset.hand = hand.value; try { localStorage.hand = hand.value; } catch {} };
}
// Nobody writes in a perfectly straight line: nudge each word a little up or down.
function unsteady(root) {
  let seed = 7;
  for (const n of $$('.subtitle, .about, p, li, blockquote', root)) {
    if (n.closest('.sandbox, .wiki, .out')) continue;
    for (const t of [...n.childNodes].flatMap(c => c.nodeType === 3 ? [c] : c.nodeType === 1 && c.matches('a, strong, em, mark, u') ? [...c.childNodes].filter(x => x.nodeType === 3) : [])) {
      if (!t.data.trim()) continue;
      t.replaceWith(...t.data.split(/(\s+)/).filter(Boolean).map(w => /\s/.test(w[0]) ? w : el('span', { className: 'w' + (seed = seed * 16807 % 2147483647) % 6 }, w)));
    }
  }
}

/* ---------- calendar: built here from the list of entries ---------- */

const entries = JSON.parse($('#entries')?.textContent || '[]');
function calendar(table) {
  const own = table.dataset.date;
  let [year, month] = own.split('-').map(Number); month--;
  const two = n => String(n).padStart(2, '0');
  const turn = (step, label) => el('button', { type: 'button', 'aria-label': label, title: label, onclick: () => {
    const d = new Date(Date.UTC(year, month + step, 1));
    year = d.getUTCFullYear(); month = d.getUTCMonth();
    draw();
    table.querySelector(step < 0 ? '.back' : '.on').focus();
  }, className: step < 0 ? 'back' : 'on' }, step < 0 ? '‹' : '›');
  function draw() {
    const first = new Date(Date.UTC(year, month, 1)), days = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const name = first.toLocaleDateString('en-GB', { month: 'long', timeZone: 'UTC' });
    const cells = Array.from({ length: (first.getUTCDay() + 6) % 7 }, () => el('td'));
    for (let d = 1; d <= days; d++) {
      const iso = `${year}-${two(month + 1)}-${two(d)}`, hit = entries.find(e => e.date === iso);
      const what = hit ? el('a', { href: new URL(`posts/${hit.slug}.html`, ROOT).href, 'aria-label': `${d} ${name}: ${hit.title}` }, d) : String(d);
      cells.push(el('td', { className: iso === own ? 'ringed' : '' }, iso === own ? el('time', { dateTime: iso }, what) : what));
    }
    while (cells.length < 42) cells.push(el('td')); // always six weeks, so the page doesn't jump
    const rows = [];
    while (cells.length) rows.push(el('tr', {}, ...cells.splice(0, 7)));
    table.replaceChildren(
      el('caption', {}, turn(-1, 'Previous month'), el('span', { 'aria-live': 'polite' }, name.toLowerCase(), ' ', el('small', {}, year)), turn(1, 'Next month')),
      el('thead', {}, el('tr', {}, ...[...'MTWTFSS'].map(c => el('th', {}, c)))),
      el('tbody', {}, ...rows));
  }
  draw();
}
$$('.calendar').forEach(calendar);
$('.random')?.addEventListener('click', e => { e.currentTarget.href = new URL(`posts/${entries[Math.floor(Math.random() * entries.length)].slug}.html`, ROOT).href; });
unsteady(document);

/* ---------- contents: mark the section being read ---------- */

const toc = $('.toc'), shut = toc && matchMedia('(max-width: 1099px)').matches;
if (shut) $('details', toc).open = false;
if (toc && !$('.index')) {
  const links = $$('a', toc), heads = links.map(a => document.getElementById(decodeURIComponent(a.hash.slice(1))));
  let queued = false;
  const mark = () => {
    queued = false;
    let now = -1;
    heads.forEach((h, i) => { if (h.getBoundingClientRect().top < innerHeight * .3) now = i; });
    if (innerHeight + scrollY >= html.scrollHeight - 4 && scrollY > 0) now = links.length - 1;
    links.forEach((a, i) => i === now ? a.setAttribute('aria-current', 'true') : a.removeAttribute('aria-current'));
  };
  addEventListener('scroll', () => { if (!queued) { queued = true; requestAnimationFrame(mark); } }, { passive: true });
  mark();
}

/* ---------- pop-up windows ----------
   Rest on a link and a window opens. Leave it and it goes away, unless it was
   pinned, moved or resized. Links inside windows open windows of their own. */

const OPEN_AFTER = 350, CLOSE_AFTER = 450;
const open = new Set();        // every window on screen
let top = 100, busy = false;   // busy: a drag or resize is going on
let wait = null, waitingFor = null;
const layer = el('div', { className: 'windows' });
document.body.append(layer);
const closeAll = el('button', { type: 'button', className: 'close-all', hidden: true, onclick: () => [...open].forEach(close) }, 'Close all windows');
document.body.append(closeAll);
const dock = el('div', { className: 'dock', role: 'group', 'aria-label': 'Minimised windows' }); // windows put away at the bottom
document.body.append(dock);

// Scribbled in biro: each box is gone round twice, corners overshoot, and shading is a quick zigzag.
const BOX = '<path d="M3.2 5.6C8 4.700 15 5.200 21.600 4.600M20.700 3.500C20.200 9 21.100 14 20.500 20.400M21.500 19.300C15 19.900 9 19 2.500 19.800M3.700 20.900C4.300 15 3.200 10 3.900 3.700"/><path d="M4.600 4.300C10 5.700 16 4.300 20 5.500M4.500 6C3.700 11 4.800 15 4.100 19" stroke-width="1"/>';
const ICON = {
  pin: '<path d="M8.300 3.600C11 2.700 14 3.500 16.400 3M9.200 3.500C9.700 6 9 8.500 8.600 10.400M15.300 3.300C14.900 6 15.600 8 16.200 10.100M5.700 13.900C6.300 11.500 8 10.400 9 10.200C12 9.700 14 10.300 15.900 9.900C17.600 10.700 18.500 12 18.700 13.500M5 13.700C10 14.500 14 13.200 19.600 13.900M12.300 13.800C11.700 16.500 12.500 19 11.600 22"/><path class="fill" d="M10.300 5L14.300 4.600L10 7.200L14.600 6.900L9.900 9.400L15 9L8.300 12.300L16.500 11.400"/>',
  left: BOX + '<path d="M12.300 4.200C11.700 10 12.700 14 12 20.500"/><path class="fill" d="M5 8L9.500 5.500L4.800 11.300L11.300 6.600L4.900 14.600L11.500 9.700L5 17.700L11.700 12.900L7 18.900L11.600 16.300"/>',
  right: BOX + '<path d="M11.900 4.200C12.500 10 11.500 14 12.200 20.500"/><path class="fill" d="M12.900 8L16.500 5.600L12.800 11.300L19.700 6.500L12.900 14.600L19.900 9.600L13 17.700L19.800 12.800L14.700 18.900L19.900 16.100"/>',
  full: BOX + '<path d="M3 9.300C9 8.600 15 9.900 21.300 9"/><path class="fill" d="M5 8.300L7.700 5.600L8 8.500L11 5.500L11.500 8.600L14.300 5.700L14.900 8.700L17.500 5.500L18.300 8.500L20 6.200"/>',
  mini: BOX + '<path d="M6.300 15.600C10 14.700 14 16.200 18 15.100M17.200 16.700C13 17.600 10 16.400 6.900 17.300" stroke-width="1.800"/>',
  close: '<path d="M4.300 4.900C9 9 14 14.500 20.300 19.600M19.500 3.900C15 9.500 9.500 14 4.600 20.500" stroke-width="2.100"/><path d="M5.600 4.500C10 9.700 15 13.500 19.300 18.300M20.400 5.200C16 9 11 14.500 5.900 19.200" stroke-width="1.200"/>',
};
const button = (name, label, fn) => {
  const b = el('button', { type: 'button', title: label, 'aria-label': label });
  b.innerHTML = `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">${ICON[name]}</svg>`;
  b.onclick = fn;
  return b;
};
const small = () => innerWidth < 700;
const clamp = (v, a, b) => Math.max(a, Math.min(v, Math.max(a, b)));

function raise(w) { w.el.style.zIndex = ++top; }
function count() { closeAll.hidden = [...open].filter(w => w.pinned).length < 2; }
function pin(w, yes = true) {
  w.pinned = yes;
  w.el.classList.toggle('pinned', yes);
  w.pinBtn.setAttribute('aria-pressed', yes);
  if (yes) { clearTimeout(w.timer); w.timer = null; }
  count();
}
function close(w) {
  clearTimeout(w.timer);
  w.link?.removeAttribute('data-open');
  w.el.remove();
  w.tab?.remove();
  open.delete(w);
  count();
}
// Put a window away at the bottom of the screen, and bring it back just as it was.
function minimise(w) {
  if (w.tab) return;
  pin(w);
  const name = el('button', { type: 'button', className: 'name', title: 'Open this window again', onclick: () => restore(w) }, w.title.textContent);
  w.tab = el('span', { className: 'tab' }, name, button('close', 'Close this window', () => close(w)));
  w.el.classList.add('away');
  dock.append(w.tab);
  name.focus({ preventScroll: true });
}
function restore(w) {
  if (!w.tab) return;
  w.tab.remove(); w.tab = null;
  w.el.classList.remove('away');
  raise(w);
  w.body.focus({ preventScroll: true });
}
// Keep one window and the ones it came from; let the other loose ones go.
function keep(w) {
  const chain = new Set();
  for (; w; w = w.parent) chain.add(w);
  for (const o of open) {
    if (chain.has(o)) { clearTimeout(o.timer); o.timer = null; }
    else if (!o.pinned && !o.timer) o.timer = setTimeout(() => close(o), CLOSE_AFTER);
  }
}

const box = w => ({ x: w.el.offsetLeft, y: w.el.offsetTop, w: w.el.offsetWidth, h: w.el.offsetHeight });
function setBox(w, b) { Object.assign(w.el.style, { left: b.x + 'px', top: b.y + 'px', width: b.w + 'px', height: b.h + 'px' }); }
function tile(w, how) {
  pin(w); raise(w);
  if (w.tiled === how) { w.tiled = null; setBox(w, w.before); return; }
  if (!w.tiled) w.before = box(w);
  w.tiled = how;
  const g = 10, W = innerWidth - g * 2, H = innerHeight - g * 2, half = (W - g) / 2;
  setBox(w, how === 'full' ? { x: g, y: g, w: W, h: H } : { x: how === 'left' ? g : g + half + g, y: g, w: half, h: H });
}

// Dragging the title bar moves; dragging an edge or corner resizes.
function grab(w, handle, dir) {
  handle.addEventListener('pointerdown', e => {
    if (e.button || (e.target.closest('button, a') && !dir)) return;
    if (small()) return;
    e.preventDefault();
    raise(w);
    const s = box(w), x0 = e.clientX, y0 = e.clientY;
    let moved = false;
    handle.setPointerCapture(e.pointerId);
    const move = m => {
      const dx = m.clientX - x0, dy = m.clientY - y0;
      if (!moved && Math.hypot(dx, dy) < 4) return;
      if (!moved) { moved = busy = true; html.classList.add('dragging'); pin(w); w.tiled = null; }
      const b = { ...s };
      if (!dir) { b.x = clamp(s.x + dx, 80 - s.w, innerWidth - 80); b.y = clamp(s.y + dy, 0, innerHeight - 40); }
      else {
        if (dir.includes('e')) b.w = Math.max(260, s.w + dx);
        if (dir.includes('s')) b.h = Math.max(160, s.h + dy);
        if (dir.includes('w')) { b.w = Math.max(260, s.w - dx); b.x = s.x + s.w - b.w; }
        if (dir.includes('n')) { b.h = Math.max(160, s.h - Math.max(dy, -s.y)); b.y = s.y + s.h - b.h; }
      }
      setBox(w, b);
    };
    const done = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', done);
      handle.removeEventListener('pointercancel', done);
      busy = false; html.classList.remove('dragging');
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', done);
    handle.addEventListener('pointercancel', done);
  });
}

function place(w, link, px) {
  const rects = [...link.getClientRects()], r = rects.find(q => px >= q.left - 2 && px <= q.right + 2) || rects[0] || link.getBoundingClientRect();
  const W = Math.min(580, innerWidth - 24), roomDown = innerHeight - r.bottom - 18, roomUp = r.top - 18;
  const H = Math.min(w.short ? 220 : 460, Math.max(roomDown, roomUp, 240));
  let x = clamp((px ?? r.left) - 60, 12, innerWidth - W - 12);
  let y = roomDown >= H || roomDown >= roomUp ? r.bottom + 6 : r.top - H - 6;
  setBox(w, { x, y: clamp(y, 8, innerHeight - H - 8), w: W, h: H });
}

function spawn(link, px, pinned) {
  const same = [...open].find(w => w.link === link);
  if (same) { restore(same); raise(same); keep(same); return; }
  const url = new URL(link.href), parent = [...open].find(w => w.el.contains(link)) || null;
  const w = { link, url, parent, pinned: false, timer: null, tiled: null };
  w.title = el('a', { href: url.href, target: '_blank', rel: 'noopener', title: 'Open in a new tab' }, (link.closest('.calendar') ? link.ariaLabel : link.textContent.trim()) || url.hostname);
  w.pinBtn = button('pin', 'Pin this window', () => pin(w, !w.pinned));
  const bar = el('div', { className: 'bar' }, w.title, w.pinBtn, ...['left', 'right', 'full'].map(h => {
    const b = button(h, { left: 'Fill the left half', right: 'Fill the right half', full: 'Fill the screen' }[h], () => tile(w, h));
    b.className = 'tile'; return b;
  }), button('mini', 'Minimise this window', () => minimise(w)), button('close', 'Close this window', () => close(w)));
  bar.addEventListener('dblclick', e => { if (!e.target.closest('button, a') && !small()) tile(w, 'full'); });
  w.body = el('div', { className: 'body', tabIndex: 0 }, el('p', { className: 'wait' }, 'Loading'));
  w.el = el('section', { className: 'window', role: 'dialog', 'aria-label': w.title.textContent }, bar, w.body, ...['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'].map(d => { const h = el('i', { className: 'grip ' + d }); grab(w, h, d); return h; }));
  grab(w, bar);
  w.el.addEventListener('pointerdown', () => raise(w), true);
  w.short = /^#?(footnote|cite_note)/.test(decodeURIComponent(url.hash.slice(1)));
  if (!small()) place(w, link, px);
  layer.append(w.el);
  open.add(w);
  link.setAttribute('data-open', '');
  raise(w);
  if (pinned) pin(w);
  keep(w);
  fill(w).catch(() => card(w, 'This page couldn’t be loaded here.'));
}

/* what goes in a window */

const setTitle = (w, s) => { w.title.textContent = s; w.el.setAttribute('aria-label', s); if (w.tab) w.tab.firstChild.textContent = s; };
const put = (w, ...kids) => { w.body.replaceChildren(...kids.filter(k => k != null)); };
function card(w, why) {
  w.body.className = 'body';
  const d = w.link.dataset;
  put(w, el('div', { className: 'prose card' }, el('h2', {}, d.title || w.title.textContent), d.about ? el('p', {}, d.about) : null,
    el('p', { className: 'why' }, why), el('p', {}, el('a', { className: 'nopop', href: w.url.href, target: '_blank', rel: 'noopener' }, 'Open ' + (w.url.hostname || 'it') + ' in a new tab'))));
}
function frame(w, own) {
  const f = el('iframe', { title: w.title.textContent, referrerPolicy: 'strict-origin-when-cross-origin' });
  if (own) f.name = 'leaf'; else f.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-forms');
  f.src = w.url.href;
  w.body.className = 'body framed';
  // Browsers don't say when a site refuses to be framed, so unknown sites get a way out.
  put(w, f, own || w.link.dataset.frame === 'yes' ? null : el('p', { className: 'hint' }, 'Nothing here? Some sites don’t allow this. ', el('a', { className: 'nopop', href: w.url.href, target: '_blank', rel: 'noopener' }, 'Open it in a new tab')));
}
document.addEventListener('securitypolicyviolation', e => {
  if (!/frame|child/.test(e.effectiveDirective)) return;
  for (const w of open) if (w.body.matches('.framed') && !w.link.dataset.settled) card(w, 'Outside pages can’t be shown in this preview.');
});

const WIKI = /^([a-z][a-z-]*)\.(?:m\.)?wikipedia\.org$/;
async function fill(w) {
  const u = w.url, id = decodeURIComponent(u.hash.slice(1));
  const here = w.parent && w.parent.page === u.href.split('#')[0] ? w.parent.body : u.href.split('#')[0] === location.href.split('#')[0] ? document : null;
  if (id && here) { const s = excerpt(here, id); if (s) { put(w, s); return; } }
  const m = u.hostname.match(WIKI);
  if (m && u.pathname.startsWith('/wiki/') && !/^\/wiki\/(File|Special|Fichier|Datei):/.test(u.pathname)) return wikipedia(w, m[1], id);
  if (u.origin === ROOT.origin && u.href.startsWith(ROOT.href) && /(\.html|\/)$/.test(u.pathname)) return entry(w, id);
  if (w.link.dataset.frame === 'no') return card(w, 'This site doesn’t allow its pages to be shown inside others.');
  frame(w, false);
}

// A footnote, or one section of a page that is already open.
function excerpt(root, id) {
  const t = root === document ? document.getElementById(id) : root.querySelector('#' + CSS.escape(id));
  if (!t) return null;
  const box = el('div', { className: root === document ? 'prose' : t.closest('.wiki') ? 'prose wiki' : 'prose' });
  if (/^H[1-6]$/.test(t.tagName)) {
    for (let n = t; n && (n === t || !(/^H[1-6]$/.test(n.tagName) && n.tagName <= t.tagName)); n = n.nextElementSibling) box.append(n.cloneNode(true));
  } else box.append(...[...t.childNodes].map(n => n.cloneNode(true)));
  $$('[data-footnote-backref], .w-mw-cite-backlink', box).forEach(n => n.remove());
  $$('.sandbox', box).forEach(n => n.replaceWith(el('p', { className: 'why' }, 'The code sandbox is on the page itself.')));
  $$('[data-open]', box).forEach(n => n.removeAttribute('data-open'));
  $$('[id]', box).forEach(n => n.removeAttribute('id'));
  if (t.closest('.index')) { const list = el('div', { className: 'index' }); list.append(...box.childNodes); box.append(list); }
  return box;
}
function jump(w, id) {
  const t = id && w.body.querySelector('#' + CSS.escape(id));
  if (t) w.body.scrollTop = t.getBoundingClientRect().top - w.body.getBoundingClientRect().top - 8;
}

// Another entry in this journal.
async function entry(w, id) {
  if (location.protocol === 'file:') return frame(w, true);
  const page = w.url.href.split('#')[0], r = await fetch(page);
  if (!r.ok) throw 0;
  const doc = new DOMParser().parseFromString(await r.text(), 'text/html'), art = $('.prose', doc) || $('main', doc), h1 = $('h1', doc);
  if (!art) throw 0;
  for (const n of $$('[href],[src]', art)) for (const a of ['href', 'src']) if (n.hasAttribute(a)) n.setAttribute(a, new URL(n.getAttribute(a), page).href);
  const box = el('div', { className: 'prose' });
  if (h1) { box.append(el('h1', {}, h1.textContent)); setTitle(w, h1.textContent); }
  box.append(...[...art.childNodes].map(n => document.importNode(n, true)));
  unsteady(box);
  w.page = page;
  put(w, box);
  jump(w, id);
  if ($('.sandbox', box)) {
    const go = () => window.mountSandboxes(box);
    if (window.mountSandboxes) go();
    else {
      const src = $('script[data-python]', doc);
      document.head.append(el('script', { src: new URL('assets/sandbox.js', ROOT).href, 'data-python': src.dataset.python, onload: go }));
    }
  }
}

// Wikipedia, reset in this journal's own type.
const wikiCache = new Map();
async function wikipedia(w, lang, id) {
  const base = `https://${lang}.wikipedia.org`, name = decodeURIComponent(w.url.pathname.slice(6));
  const key = lang + ':' + name;
  if (!wikiCache.has(key)) {
    const q = new URLSearchParams({ action: 'parse', format: 'json', formatversion: '2', origin: '*', redirects: '1', disableeditsection: '1', disabletoc: '1', prop: 'text|displaytitle', page: name });
    const p = fetch(`${base}/w/api.php?${q}`).then(r => r.json()).then(j => { if (!j.parse) throw 0; return j.parse; });
    wikiCache.set(key, p);
    p.catch(() => wikiCache.delete(key));
  }
  let a;
  try { a = await wikiCache.get(key); } catch { return card(w, 'Wikipedia couldn’t be reached, or has no article by this name.'); }
  const doc = new DOMParser().parseFromString(a.text, 'text/html');
  const page = `${base}/wiki/${encodeURIComponent(a.title.replace(/ /g, '_'))}`;
  clean(doc.body, page);
  const box = el('div', { className: 'prose wiki', lang }, el('h1', {}, a.title));
  box.append(...[...doc.body.childNodes].map(n => document.importNode(n, true)));
  box.append(el('p', { className: 'why' }, 'From Wikipedia, under ', el('a', { className: 'nopop', href: 'https://creativecommons.org/licenses/by-sa/4.0/', target: '_blank', rel: 'noopener' }, 'CC BY-SA 4.0'), '. ', el('a', { className: 'nopop', href: page, target: '_blank', rel: 'noopener' }, 'Read it there')));
  w.page = w.url.href.split('#')[0];
  // Links back into this article should be found in this window.
  $$('a[href]', box).forEach(n => { if (n.href.startsWith(page + '#')) n.href = w.page + n.hash; });
  setTitle(w, a.title);
  put(w, box);
  jump(w, id);
}
const DROP = 'script,style,link,meta,noscript,iframe,object,embed,form,input,button,svg,math,audio,video,template,base,.mw-editsection,.navbox,.navbox-styles,.sistersitebox,.side-box,.ambox,.metadata,.noprint,.mw-empty-elt,.mwe-math-mathml-a11y,.toc,.shortdescription,.portalbox,.authority-control,.mw-kartographer-container,[style*="display:none"],[style*="display: none"]';
const ALLOW = new Set(['href', 'src', 'srcset', 'alt', 'width', 'height', 'colspan', 'rowspan', 'class', 'id', 'title', 'lang', 'dir', 'start', 'scope']);
function clean(root, page) {
  $$(DROP, root).forEach(n => n.remove());
  const abs = v => { try { const u = new URL(v, page); return /^https?:$/.test(u.protocol) ? u.href : null; } catch { return null; } };
  for (const n of $$('*', root)) {
    const math = n.matches('img[class*="mwe-math"]') && n.getAttribute('style');
    const mathOK = math && /^[\w\s.:;%-]*$/.test(math) && math;
    for (const { name, value } of [...n.attributes]) {
      if (!ALLOW.has(name)) { n.removeAttribute(name); continue; }
      if (name === 'href' || name === 'src') { const u = abs(value); u ? n.setAttribute(name, u) : n.removeAttribute(name); }
      if (name === 'srcset') { n.setAttribute(name, value.split(/,\s+/).map(s => { const [u, d] = s.trim().split(/\s+/); return (abs(u) || '') + (d ? ' ' + d : ''); }).join(', ')); }
      // Prefixed, so Wikipedia's class names can't collide with this site's.
      if (name === 'class') n.className = value.trim().split(/\s+/).map(c => 'w-' + c).join(' ');
    }
    if (mathOK) n.setAttribute('style', mathOK);
    if (n.tagName === 'A' && !n.hasAttribute('href')) n.replaceWith(...n.childNodes);
    else if (n.tagName === 'A' && /[?&]action=edit|redlink=1/.test(n.href)) n.replaceWith(...n.childNodes);
    if (n.tagName === 'TABLE' && !n.matches('.w-infobox')) { const s = root.ownerDocument.createElement('div'); s.className = 'scroll'; n.replaceWith(s); s.append(n); }
    if (n.tagName === 'IMG') n.setAttribute('loading', 'lazy');
  }
}

/* when to open and close */

const linkAt = t => {
  const a = t.closest?.('a[href]');
  return a && a.closest('.prose, .calendar') && !a.matches('.nopop') && /^(https?|file):$/.test(a.protocol) && !a.querySelector('img') ? a : null;
};
const cancel = () => { clearTimeout(wait); waitingFor = null; };
if (!html.classList.contains('in-window')) {
  document.addEventListener('pointerover', e => {
    if (e.pointerType !== 'mouse' || busy || e.buttons) return;
    const a = linkAt(e.target), inside = [...open].find(w => w.el.contains(e.target));
    const mine = a && [...open].find(w => w.link === a);
    keep(mine || inside);
    if (a === waitingFor) return;
    cancel();
    if (a && (!mine || mine.tab)) {
      waitingFor = a;
      let x = e.clientX;
      const track = m => { x = m.clientX; };
      a.addEventListener('pointermove', track);
      wait = setTimeout(() => { a.removeEventListener('pointermove', track); waitingFor = null; if (a.isConnected) spawn(a, x); }, OPEN_AFTER);
    }
  });
  html.addEventListener('pointerleave', () => { if (!busy) { cancel(); keep(null); } });
  // On a touch screen the first tap opens the window; its title goes to the page.
  let kind = 'mouse';
  document.addEventListener('pointerdown', e => { kind = e.pointerType; }, true);
  document.addEventListener('click', e => {
    const a = linkAt(e.target);
    if (kind === 'touch' && a && !e.ctrlKey && !e.metaKey) { e.preventDefault(); spawn(a, e.clientX, true); }
    else if (a) {
      cancel();
      const w = [...open].find(o => o.el.contains(a));
      if (w && !e.ctrlKey && !e.metaKey) { // inside a window, jump within it or open a tab, never lose the page
        const same = a.hash && a.href.split('#')[0] === w.page;
        e.preventDefault();
        if (same) jump(w, decodeURIComponent(a.hash.slice(1))); else window.open(a.href, '_blank', 'noopener');
      }
    }
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || !open.size || e.target.closest?.('.cm-editor')) return;
    const front = [...open].filter(w => !w.tab).sort((a, b) => b.el.style.zIndex - a.el.style.zIndex)[0];
    if (front) close(front);
  });
}
}
