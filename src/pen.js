// The red biro on the left page. Click it to pick it up, then write on the page.
// Marks are kept in this reader's own browser; nobody else sees them. Each one is
// tied to the words it was drawn on, so it follows them when the page is a
// different width or in other lettering.
{
const pen = document.querySelector('.pen'), sheet = document.querySelector('main.leaf');
if (pen && sheet) {
const html = document.documentElement, NS = 'http://www.w3.org/2000/svg';
const KEY = 'marks:' + (decodeURIComponent(location.pathname).match(/posts\/([^/]+)\.html$/)?.[1] || 'front');
const INKS = { red: '#c4121c', black: '#16161a' };
const svg = (tag, a = {}, ...kids) => { const n = document.createElementNS(NS, tag); for (const k in a) n.setAttribute(k, a[k]); n.append(...kids); return n; };
const make = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const layer = svg('svg', { class: 'marks', 'aria-hidden': 'true' });
sheet.append(layer);

let marks = [], before = [], ink = 'red', rub = false, writing = false;
try { marks = JSON.parse(localStorage.getItem(KEY)) || []; } catch {}
const keep = () => { try { marks.length ? localStorage.setItem(KEY, JSON.stringify(marks)) : localStorage.removeItem(KEY); return true; } catch { return false; } };
const remember = () => { before.push(marks.slice()); if (before.length > 60) before.shift(); };

/* ---------- tying a mark to the words under it ---------- */

const things = () => [...sheet.querySelectorAll('.w0,.w1,.w2,.w3,.w4,.w5,h1,h2,h3,figure,.calendar td,.calendar caption,.index a,.index time,pre,.sandbox,.equation,.turn a,mark,strong')]
  .filter(n => !n.closest('.sandbox') || n.matches('.sandbox'));
const words = n => n.textContent.replace(/\s+/g, ' ').trim().slice(0, 40);
const home = () => layer.getBoundingClientRect();
const place = (n, o) => { const r = n.getBoundingClientRect(); return { l: r.left - o.left, r: r.right - o.left, t: r.top - o.top, b: r.bottom - o.top, f: parseFloat(getComputedStyle(n).fontSize) }; };

function tie(line) { // line: [x, y, x, y, …] on the sheet
  const xs = line.filter((_, i) => !(i % 2)), ys = line.filter((_, i) => i % 2);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const tall = y1 - y0 > (x1 - x0) * 1.2, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const all = things(), o = home(), spots = all.map(n => place(n, o));
  // An underline belongs to the words above it, so look a little higher than the line itself.
  const lift = !tall && y1 - y0 < 16 ? 9 : 0;
  const near = (x, y) => {
    let best = -1, least = Infinity;
    spots.forEach((s, i) => {
      if (s.r - s.l < 1) return;
      const d = Math.hypot(Math.max(s.l - x, 0, x - s.r), Math.max(s.t - y, 0, y - s.b)) + Math.min((s.r - s.l) * (s.b - s.t), 1e6) * 1e-6;
      if (d < least) { least = d; best = i; }
    });
    return best;
  };
  const inset = Math.min(12, (x1 - x0) / 4), a = tall ? near(cx, y0 + 6) : near(x0 + inset, cy - lift), b = tall ? near(cx, y1 - 6) : near(x1 - inset, cy - lift);
  if (a < 0) return null;
  const A = spots[a], B = spots[b], name = i => ({ i, w: words(all[i]) }), whole = v => Math.round(v * 10) / 10;
  return { c: ink, a: name(a), b: name(b), f: A.f, tall, w: whole(B.r - A.l), h: whole(B.b - A.t), d: whole(B.t - A.t), p: line.map((v, i) => whole(v - (i % 2 ? A.t : A.l))) };
}
// The same words again, even if the article has been edited since.
function find(all, { i, w }) {
  if (all[i] && words(all[i]) === w) return all[i];
  for (let k = 1; k < all.length; k++) for (const j of [i - k, i + k]) if (all[j] && words(all[j]) === w) return all[j];
  return null;
}
function lay(m, all, o) {
  const a = find(all, m.a), b = find(all, m.b);
  if (!a) return null;
  const A = place(a, o), B = b && place(b, o), k = A.f / m.f || 1;
  let sx = k, sy = k;
  if (B && !m.tall && m.w > 20 && Math.abs(B.t - A.t - m.d * k) < A.f * .8) sx = Math.min(3, Math.max(.35, (B.r - A.l) / m.w));
  if (B && m.tall && m.h > 20 && B.b > A.t) sy = Math.min(4, Math.max(.25, (B.b - A.t) / m.h));
  return m.p.map((v, i) => i % 2 ? A.t + v * sy : A.l + v * sx);
}

/* ---------- ink ---------- */

const curve = l => {
  if (l.length < 6) return `M${l[0]} ${l[1]}L${l.at(-2) + .1} ${l.at(-1)}`;
  let d = `M${l[0].toFixed(1)} ${l[1].toFixed(1)}`;
  for (let i = 2; i < l.length - 2; i += 2) d += `Q${l[i].toFixed(1)} ${l[i + 1].toFixed(1)} ${((l[i] + l[i + 2]) / 2).toFixed(1)} ${((l[i + 1] + l[i + 3]) / 2).toFixed(1)}`;
  return d + `L${l.at(-2).toFixed(1)} ${l.at(-1).toFixed(1)}`;
};
const stroke = (l, colour) => { // a line, and the places where the ball skipped
  const d = curve(l);
  return svg('g', {}, svg('path', { d, stroke: INKS[colour] || INKS.red }), svg('path', { d, class: 'skip' }));
};
let drawn = [];
function draw() {
  const all = things(), o = home();
  drawn = marks.map(m => lay(m, all, o));
  layer.replaceChildren(...drawn.map((l, i) => l && stroke(l, marks[i].c)).filter(Boolean));
  buttons();
}

/* ---------- writing ---------- */

const at = e => { const o = home(); return [e.clientX - o.left, e.clientY - o.top]; };
let line = null, live = null, rubbed = false;
layer.addEventListener('pointerdown', e => {
  if (!writing || e.button || !e.isPrimary) return;
  e.preventDefault();
  document.activeElement?.blur?.();
  layer.setPointerCapture(e.pointerId);
  if (rub) { rubbed = false; line = []; erase(...at(e)); return; }
  line = at(e); live = stroke(line, ink); layer.append(live);
});
layer.addEventListener('pointermove', e => {
  if (!line) return;
  for (const q of e.getCoalescedEvents?.().length ? e.getCoalescedEvents() : [e]) {
    const [x, y] = at(q);
    if (rub) erase(x, y);
    else if (Math.hypot(x - line.at(-2), y - line.at(-1)) > 1.8) line.push(x, y);
  }
  if (live) { const n = stroke(line, ink); live.replaceWith(n); live = n; }
});
const lift = () => {
  if (!line) return;
  const l = line; line = null; live = null;
  if (rub) { if (rubbed) saved(); return; }
  const m = tie(l);
  if (m) { remember(); marks.push(m); saved(); }
  draw();
};
layer.addEventListener('pointerup', lift);
layer.addEventListener('pointercancel', () => { line = live = null; draw(); });
function erase(x, y) {
  const gone = new Set();
  drawn.forEach((l, i) => {
    for (let k = 0; l && k < l.length; k += 2) {
      const ax = l[k], ay = l[k + 1], bx = l[k + 2] ?? ax, by = l[k + 3] ?? ay, q = (bx - ax) ** 2 + (by - ay) ** 2;
      const t = q ? Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / q)) : 0;
      if (Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay)) < 10) { gone.add(i); break; }
    }
  });
  if (!gone.size) return;
  if (!rubbed) remember();
  rubbed = true;
  marks = marks.filter((_, i) => !gone.has(i));
  draw();
}
const saved = () => { note.textContent = keep() ? '' : 'This browser won’t keep your marks after you leave.'; };

/* ---------- the slip of paper with the choices ---------- */

const swatch = c => { const s = svg('svg', { viewBox: '0 0 34 16', width: 34, height: 16, 'aria-hidden': 'true' }); s.append(svg('path', { d: 'M2 9C6 3 8 14 12 8S18 3 21 9S27 12 32 6', stroke: INKS[c] })); return s; };
const button = (label, run, ...kids) => make('button', { type: 'button', onclick: run }, ...kids, label);
const inks = Object.keys(INKS).map(c => button(c[0].toUpperCase() + c.slice(1), () => { ink = c; rub = false; buttons(); }, swatch(c)));
const rubBtn = button('Rub out', () => { rub = !rub; buttons(); });
const undo = button('Undo', back), wipe = button('Wipe the page', () => { remember(); marks = []; saved(); draw(); });
const note = make('span', { className: 'pen-note' });
note.setAttribute('role', 'status');
const slip = make('div', { className: 'pen-slip', hidden: true }, ...inks, rubBtn, undo, wipe, button('Put the pen down', () => hold(false)), note);
slip.setAttribute('role', 'toolbar'); slip.setAttribute('aria-label', 'Pen');
document.body.append(slip);
function back() { if (before.length) { marks = before.pop(); saved(); draw(); } }
function buttons() {
  inks.forEach((b, i) => b.setAttribute('aria-pressed', !rub && ink === Object.keys(INKS)[i]));
  rubBtn.setAttribute('aria-pressed', rub);
  undo.disabled = !before.length; wipe.disabled = !marks.length; rubBtn.disabled = !marks.length && !rub;
  layer.dataset.ink = rub ? 'rub' : ink;
}
function hold(yes) {
  writing = yes; rub = false;
  if (yes) getSelection()?.removeAllRanges();
  html.classList.toggle('writing', yes);
  pen.setAttribute('aria-pressed', yes);
  pen.title = yes ? 'Put the pen down' : 'Pick up the pen and write on the page';
  slip.hidden = !yes;
  buttons();
}
pen.onclick = () => hold(!writing);
addEventListener('keydown', e => {
  if (!writing || e.target.closest?.('.cm-editor, input, textarea')) return;
  if (e.key === 'Escape' && !document.querySelector('.window')) { hold(false); pen.focus({ preventScroll: true }); }
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') { e.preventDefault(); back(); }
});

/* ---------- keeping up with the page ---------- */

let queued = 0;
const again = () => { if (!line && !queued) queued = requestAnimationFrame(() => { queued = 0; draw(); }); };
new ResizeObserver(again).observe(sheet);
new MutationObserver(again).observe(html, { attributeFilter: ['data-hand'] });
document.fonts?.ready.then(again);
document.fonts?.addEventListener?.('loadingdone', again);
hold(false);
draw();
}
}
