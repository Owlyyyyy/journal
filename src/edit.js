// Only loaded by "npm run dev". Move, resize and tilt pictures on the page;
// every change is written back into the entry's Markdown file.
{
const file = document.body.dataset.file, prose = document.querySelector('main .prose');
const make = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const MODES = { left: 'Left, text beside it', right: 'Right, text beside it', line: 'On its own line', free: 'Anywhere, over the page' };
const note = make('p', { className: 'ed-note' }, 'Click a picture to move it, or drop an image file on the page to add one.');
note.setAttribute('role', 'status');
document.body.append(note);
let quiet = 0, chosen = null;
// Inside the writing desk, the desk does the refreshing.
const desk = window.name === 'desk-preview' && parent !== window;
const tell = what => { if (desk) parent.postMessage({ desk: what }, location.origin); };
if (!desk) {
  const live = new EventSource('/__live'); let server;
  live.onmessage = () => { if (Date.now() > quiet) location.reload(); };
  live.addEventListener('hello', e => { if (server && server !== e.data) location.reload(); server = e.data; });
}

const post = async (url, body, type = 'application/json') => {
  quiet = Date.now() + 2500;
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': type }, body });
  const text = await r.text();
  if (!r.ok) throw new Error(text);
  return text;
};
const say = (s, bad) => { note.textContent = s; note.classList.toggle('bad', !!bad); };
const opts = f => f._o ??= JSON.parse(f.dataset.opts);
const shell = f => f.closest('.pin') || f;                             // what sits in the text
const isCover = f => f.dataset.pic === '0';
const loose = f => !isCover(f) && shell(f).parentElement === prose;     // can be moved between paragraphs
const blocks = f => [...prose.children].filter(n => n !== shell(f) && !n.matches('.footnotes, .index') && !n.matches('[data-pic="0"]') && !n.querySelector(':scope > [data-pic="0"]'));

function show(f) {
  const o = opts(f), s = f.style, px = v => typeof v === 'number' ? v + 'px' : v;
  for (const [k, v] of [['--w', o.w], ['--x', o.x], ['--y', o.y]]) v == null ? s.removeProperty(k) : s.setProperty(k, px(v));
  s.setProperty('--tilt', o.tilt + 'deg');
  for (const m in MODES) f.classList.toggle('at-' + m, m === o.mode);
  const wrap = f.closest('.pin');
  if (o.mode === 'free' && !wrap) { const p = make('span', { className: 'pin' }); f.replaceWith(p); p.append(f); }
  if (o.mode !== 'free' && wrap) wrap.replaceWith(f);
  tools();
}
async function save(f, before) {
  const o = opts(f);
  try {
    await post('/__picture', JSON.stringify({ file, n: +f.dataset.pic, opts: o, before, blocks: blocks(f).length }));
    say(`Saved in ${file}`);
    tell('moved');
    if (before != null) [...prose.querySelectorAll('[data-pic]:not([data-pic="0"])')].forEach((p, i) => { p.dataset.pic = i + 1; });
  } catch (e) { say(e.message, true); }
}

/* the frame around the chosen picture */
const bar = make('div', { className: 'ed-bar' }), size = make('button', { className: 'ed-size', title: 'Drag to resize' }), turn = make('button', { className: 'ed-turn', title: 'Drag to tilt' });
for (const [b, l] of [[size, 'Resize'], [turn, 'Tilt']]) { b.type = 'button'; b.setAttribute('aria-label', l); }
const pick = make('select', { title: 'Where it sits' }, ...Object.entries(MODES).map(([v, t]) => make('option', { value: v }, t)));
pick.setAttribute('aria-label', 'Where it sits');
const reset = make('button', { type: 'button' }, 'Reset');
bar.append(pick, reset);
const kit = make('div', { className: 'ed-kit', hidden: true }, bar, size, turn);
document.body.append(kit);
function tools() {
  kit.hidden = !chosen;
  if (!chosen) return;
  const r = chosen.getBoundingClientRect(), X = scrollX, Y = scrollY;
  pick.value = opts(chosen).mode;
  pick.hidden = !loose(chosen) && !isCover(chosen);
  bar.style.cssText = `left:${Math.max(8, r.left + X)}px;top:${Math.max(4, r.top + Y - 50)}px`;
  size.style.cssText = `left:${r.right + X - 15}px;top:${r.bottom + Y - 15}px`;
  turn.style.cssText = `left:${r.left + r.width / 2 + X - 15}px;top:${r.bottom + Y + 6}px`;
}
const choose = f => { chosen?.classList.remove('ed-on'); chosen = f; f?.classList.add('ed-on'); tools(); };
addEventListener('resize', tools);
addEventListener('load', tools);

const col = () => prose.getBoundingClientRect();
pick.onchange = () => {
  const o = opts(chosen);
  if (pick.value === 'free') {
    const r = chosen.getBoundingClientRect(), c = col();
    chosen._o = { ...o, mode: 'free', w: pc(chosen.offsetWidth), x: pc(r.left - c.left), y: 0 };
  } else chosen._o = { ...o, mode: pick.value, x: null, y: null };
  show(chosen); save(chosen);
};
reset.onclick = () => { chosen._o = { mode: isCover(chosen) ? 'right' : 'line', w: null, x: null, y: null, tilt: +(chosen.style.getPropertyValue('--own') || 2.4) }; show(chosen); save(chosen); };
const pc = px => (px / col().width * 100).toFixed(1).replace(/\.0$/, '') + '%';

const drag = (e, move, done) => {
  e.preventDefault();
  const t = e.currentTarget, x0 = e.clientX, y0 = e.clientY + scrollY; let moved = false;
  t.setPointerCapture(e.pointerId);
  const go = m => { const dx = m.clientX - x0, dy = m.clientY + scrollY - y0; if (moved || Math.hypot(dx, dy) > 3) { moved = true; move(dx, dy, m); tools(); } };
  const end = () => { t.removeEventListener('pointermove', go); t.removeEventListener('pointerup', end); t.removeEventListener('pointercancel', end); if (moved) done(); };
  t.addEventListener('pointermove', go); t.addEventListener('pointerup', end); t.addEventListener('pointercancel', end);
};
size.addEventListener('pointerdown', e => {
  const f = chosen, w = f.offsetWidth, unit = f.parentElement.closest('.photos') ? f.parentElement.clientWidth : col().width;
  drag(e, dx => { opts(f).w = Math.max(6, Math.min(130, (w + dx) / unit * 100)).toFixed(1).replace(/\.0$/, '') + '%'; show(f); }, () => save(f));
});
turn.addEventListener('pointerdown', e => {
  const f = chosen, r = f.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2, t0 = opts(f).tilt, a0 = Math.atan2(e.clientY - cy, e.clientX - cx);
  drag(e, (dx, dy, m) => {
    let t = t0 + (Math.atan2(m.clientY - cy, m.clientX - cx) - a0) * 180 / Math.PI;
    t = ((t + 180) % 360 + 360) % 360 - 180;
    if (Math.abs(t) < 1) t = t < 0 ? -1 : 1; // never quite straight
    opts(f).tilt = +t.toFixed(1); show(f);
  }, () => save(f));
});
document.querySelectorAll('main .prose [data-pic]').forEach(f => {
  f.addEventListener('dragstart', e => e.preventDefault());
  f.addEventListener('click', e => { e.preventDefault(); });
  f.addEventListener('pointerdown', e => {
    if (e.button) return;
    choose(f);
    const o = opts(f), c = col(), r0 = f.getBoundingClientRect(), left0 = r0.left, top0 = r0.top + scrollY;
    const at = { x: f.offsetLeft, y: f.offsetTop };
    drag(e, (dx, dy) => { f.style.translate = `${dx}px ${dy}px`; f._d = [dx, dy]; }, () => {
      const [dx, dy] = f._d;
      f.style.translate = '';
      if (o.mode === 'free') { o.x = pc(at.x + dx); o.y = Math.round(at.y + dy); show(f); save(f); return; }
      let before = null;
      if (o.mode !== 'line') { // dropped on the other side: let the text go round the other way
        const mid = (left0 + dx + r0.width / 2 - c.left) / c.width;
        if (mid < .42) o.mode = 'left'; else if (mid > .58) o.mode = 'right';
      }
      o.x = o.y = null;
      if (loose(f)) {
        const list = blocks(f), y = top0 + dy;
        let k = list.findIndex(b => b.getBoundingClientRect().top + scrollY > y - 14);
        if (k < 0) k = list.length;
        const now = list.findIndex(b => shell(f).compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING), was = now < 0 ? list.length : now;
        if (k !== was) { before = k; k < list.length ? list[k].before(shell(f)) : list.at(-1).after(shell(f)); }
      }
      show(f);
      const r = f.getBoundingClientRect(), nx = left0 + dx - r.left, ny = top0 + dy - r.top - scrollY;
      if (Math.abs(nx) > 6) o.x = Math.round(nx);
      if (Math.abs(ny) > 6) o.y = Math.round(ny);
      show(f); save(f, before);
    });
  });
});
document.addEventListener('pointerdown', e => { if (chosen && !e.target.closest('[data-pic], .ed-kit')) choose(null); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') choose(null); });

/* add a picture by dropping a file */
addEventListener('dragover', e => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); say('Drop it where you want it.'); } });
addEventListener('drop', async e => {
  const img = [...e.dataTransfer.files].find(f => /^image\/(png|jpeg|webp|gif)$/.test(f.type));
  if (!e.dataTransfer.files.length) return;
  e.preventDefault();
  if (!img) { say('Use a JPG, PNG, WebP or GIF.', true); return; }
  const list = blocks(document.body);
  let k = list.findIndex(b => { const r = b.getBoundingClientRect(); return r.top + r.height / 2 > e.clientY; });
  if (k < 0) k = list.length;
  try {
    const small = await window.shrinkPicture(img);
    await post(`/__upload?${new URLSearchParams({ file, name: img.name, before: k, blocks: list.length })}`, small, small.type);
    if (desk) tell('added'); else setTimeout(() => location.reload(), 700);
  } catch (err) { say(err.message, true); }
});
}
