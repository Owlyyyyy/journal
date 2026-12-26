// The writing desk at localhost:4000/admin. Everything is saved into the same
// Markdown files the site is built from, a moment after you stop typing.
import { EditorView, keymap, drawSelection, placeholder } from '@codemirror/view';
import { EditorState, Annotation } from '@codemirror/state';
import { history, historyKeymap, defaultKeymap } from '@codemirror/commands';
import { syntaxHighlighting, HighlightStyle, LanguageDescription } from '@codemirror/language';
import { markdown, markdownKeymap } from '@codemirror/lang-markdown';
import { python } from '@codemirror/lang-python';
import { javascript } from '@codemirror/lang-javascript';
import { tags as t } from '@lezer/highlight';

const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids.filter(k => k != null)); return n; };
const call = async (name, body, type) => {
  const r = await fetch('/__admin/' + name, body === undefined ? {} : { method: 'POST', headers: { 'content-type': type || 'application/json' }, body: type ? body : JSON.stringify(body) });
  const s = await r.text();
  if (!r.ok) throw Object.assign(new Error(s), { status: r.status });
  return JSON.parse(s);
};
const HOME = 'home.md', TEXT = ['title', 'description', 'date', 'topic', 'imageCaption', 'imageAlt'];
let all = { entries: [], pictures: [], topics: [] };
let cur = null, view, dirty = false, timer = 0, saving = null, stuck = false;

/* ---------- the list ---------- */

const pretty = d => new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
function drawList() {
  const want = $('find').value.trim().toLowerCase();
  const item = (file, title, ...under) => {
    const b = el('button', { type: 'button', onclick: () => go(file) }, title, el('small', {}, ...under));
    if (cur?.file === file) b.setAttribute('aria-current', 'true');
    return el('li', {}, b);
  };
  const hits = all.entries.filter(e => `${e.title} ${e.topic}`.toLowerCase().includes(want));
  $('entries-list').replaceChildren(
    ...(want ? [] : [item(HOME, 'Front page', 'Name, introduction and picture')]),
    ...hits.map(e => item(e.file, e.title || e.file, e.draft ? el('b', {}, 'Draft') : pretty(e.date), e.topic ? `, ${e.topic}` : '')),
    ...(hits.length ? [] : [el('li', {}, el('small', { style: 'padding:8px 14px' }, 'Nothing matches.'))]));
  $('topics').replaceChildren(...all.topics.map(value => el('option', { value })));
}
async function refresh() { all = await call('list'); drawList(); }
$('find').oninput = drawList;

/* ---------- opening and saving ---------- */

const say = (s, bad) => { $('saved').textContent = s; $('saved').className = bad ? 'bad' : ''; };
const ours = Annotation.define(); // marks changes that didn't come from the keyboard
const touch = () => { dirty = true; say('Not saved yet'); clearTimeout(timer); timer = setTimeout(save, 900); };

async function go(file) {
  if (cur?.file === file) return;
  if (!await settle()) return;
  location.hash = encodeURIComponent(file);
}
// Finish any save. False means there is something the writer has to sort out first.
async function settle() {
  await save();
  if (!dirty) return true;
  say(stuck ? 'Choose which version to keep first.' : $('saved').textContent, true);
  return false;
}
async function open(file) {
  let d;
  try { d = await call('entry?file=' + encodeURIComponent(file)); }
  catch { if (file !== HOME) location.hash = HOME; return; }
  cur = { file, rev: d.rev, front: d.front };
  dirty = stuck = false; clearTimeout(timer);
  $('clash').hidden = true;
  document.querySelector('.write').classList.remove('idle');
  const home = file === HOME;
  $('fields').hidden = home; $('delete').hidden = home;
  $('home-fields').hidden = !home;
  home ? fillHome() : fillFields();
  view?.destroy();
  view = new EditorView({ parent: $('text'), state: EditorState.create({ doc: d.body, extensions: setup }) });
  say('All changes saved');
  drawList();
  preview();
  dispatchEvent(new Event('opened'));
}
function fillFields() {
  const f = cur.front;
  for (const k of TEXT) $('f-' + k).value = f[k] || '';
  $('f-notable').checked = f.notable === 'true';
  $('f-toc').checked = f.toc !== 'false';
  $(f.draft === 'true' ? 's-draft' : 's-live').checked = true;
  drawCover();
}
function drawCover() {
  const f = cur.front, name = (f.image || '').split('/').pop();
  $('cover-on').hidden = $('cover-words').hidden = !f.image;
  $('cover').textContent = f.image ? 'Change opening picture' : 'Choose opening picture';
  if (name) $('cover-img').src = '/img/' + encodeURIComponent(decodeURIComponent(name));
}
function readFields() {
  const f = { ...cur.front };
  for (const k of TEXT) f[k] = $('f-' + k).value.replace(/\s+/g, ' ').trim();
  f.notable = $('f-notable').checked ? 'true' : '';
  f.toc = $('f-toc').checked ? '' : 'false';
  f.draft = $('s-draft').checked ? 'true' : '';
  return f;
}
async function save(force) {
  clearTimeout(timer);
  if (saving) await saving;
  if (!cur || !dirty || (stuck && force !== true)) return;
  const home = cur.file === HOME, front = home ? readHome() : readFields();
  if (!front.title) { say('Give it a title and it will be saved.', true); return; }
  if (!home && !front.date) { say('Give it a date and it will be saved.', true); return; }
  const at = cur;
  dirty = false; say('Saving');
  saving = call('save', { file: at.file, rev: at.rev, front, body: view.state.doc.toString(), force: force === true }).then(r => {
    at.rev = r.rev; at.front = front; stuck = false; $('clash').hidden = true;
    if (!dirty) say(`Saved at ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`);
  }, e => {
    dirty = true;
    if (e.status === 409) { stuck = true; $('clash').hidden = false; say('Not saved', true); }
    else say(e.status ? e.message : 'Not saved. Is "npm start" still running?', true);
    if (!e.status) timer = setTimeout(save, 4000);
  });
  await saving; saving = null;
}
$('theirs').onclick = () => { const f = cur.file; dirty = false; open(f); };
$('mine').onclick = () => save(true);
$('fields').addEventListener('input', touch);

/* the front page's picture: the newest article's, one article's, one of its own, or none */
let which = 'newest';
function fillHome() {
  const f = cur.front, own = f.image && f.image !== 'none', from = all.entries.filter(e => e.image && !e.draft);
  which = f.image === 'none' ? 'none' : own ? 'own' : from.some(e => e.file === f.imageFrom + '.md') ? f.imageFrom + '.md' : 'newest';
  $('h-which').replaceChildren(...[['newest', 'From the newest article'], ...from.map(e => [e.file, `From “${e.title}”`]), ['own', 'One I choose'], ['none', 'No picture']]
    .map(([value, text]) => el('option', { value, selected: value === which }, text)));
  $('h-title').value = f.title || ''; $('h-about').value = f.about || '';
  $('h-imageCaption').value = f.imageCaption || ''; $('h-imageAlt').value = f.imageAlt || '';
  $('h-imageCaption').placeholder = own ? '' : 'Article title and date';
  $('h-own').hidden = !own; $('h-words').hidden = which === 'none'; $('h-alt-row').hidden = !own;
  if (own) $('h-img').src = '/img/' + encodeURIComponent(decodeURIComponent(f.image.split('/').pop()));
}
const readHome = () => ({ ...cur.front, ...Object.fromEntries(['title', 'about', 'imageCaption', 'imageAlt'].map(k => [k, $('h-' + k).value.replace(/\s+/g, ' ').trim()])) });
$('h-which').onchange = () => {
  const v = $('h-which').value;
  if (v === 'own') { $('h-which').value = which; pictures(true); return; } // nothing changes until one is picked
  cur.front = { ...readHome(), image: v === 'none' ? 'none' : '', imageFrom: v === 'none' || v === 'newest' ? '' : v.replace(/\.md$/, ''), imageCaption: '', imageAlt: '' };
  fillHome(); touch();
};
$('h-pick').onclick = () => pictures(true);
for (const k of ['h-title', 'h-about', 'h-imageCaption', 'h-imageAlt']) $(k).oninput = touch;
$('h-title').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); $('h-about').focus(); } };
$('f-title').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); $('f-description').focus(); } };
addEventListener('blur', () => save());
addEventListener('beforeunload', e => { if (dirty) { save(); e.preventDefault(); } });
addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(); } });
addEventListener('hashchange', async () => {
  const f = decodeURIComponent(location.hash.slice(1)) || HOME;
  if (f === cur?.file) return;
  if (await settle()) open(f); else setHash(cur.file);
});
const setHash = f => window.history.replaceState(null, '', '#' + encodeURIComponent(f));

// The file changed under us, because a picture was moved in the preview.
async function reread() {
  const f = cur.file, d = await call('entry?file=' + encodeURIComponent(f));
  if (cur.file !== f || dirty || saving) return; // the next save will notice
  cur.rev = d.rev; cur.front = d.front;
  const a = view.state.doc.toString(), b = d.body;
  let i = 0, j = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
  if (a !== b) view.dispatch({ changes: { from: i, to: a.length - j, insert: b.slice(i, b.length - j) }, annotations: ours.of(true) });
  f === HOME ? fillHome() : fillFields();
}

/* ---------- the text ---------- */

const looks = HighlightStyle.define([
  { tag: [t.heading1, t.heading2, t.heading3], fontWeight: '700', fontSize: '1.15em' },
  { tag: t.strong, fontWeight: '700' }, { tag: t.emphasis, textDecoration: 'underline' },
  { tag: [t.link, t.url], color: '#1b3f94' }, { tag: [t.processingInstruction, t.meta], color: '#8a5a1c' },
  { tag: [t.monospace, t.string], color: '#1b3f94' }, { tag: t.keyword, fontWeight: '700' }, { tag: t.comment, color: '#5d5d5d' }, { tag: t.quote, color: '#4c4636' },
]);
const lang = (name, alias, support) => LanguageDescription.of({ name, alias, support });
const pasted = list => [...(list || [])].filter(f => /^image\//.test(f.type));
const setup = [
  history(), drawSelection(), EditorView.lineWrapping, placeholder('Write here.'), syntaxHighlighting(looks),
  keymap.of([{ key: 'Mod-b', run: () => (wrap('**'), true) }, { key: 'Mod-i', run: () => (wrap('*'), true) }, { key: 'Mod-u', run: () => (wrap('++'), true), preventDefault: true }, { key: 'Mod-k', run: () => (link(), true) }, ...markdownKeymap, ...defaultKeymap, ...historyKeymap]),
  markdown({ codeLanguages: [lang('python', ['py'], python()), lang('javascript', ['js'], javascript())] }),
  EditorView.contentAttributes.of({ 'aria-label': 'Article text', spellcheck: 'true', autocorrect: 'on', autocapitalize: 'sentences' }),
  EditorView.updateListener.of(u => { if (u.docChanged && !u.transactions.some(x => x.annotation(ours))) touch(); }),
  EditorView.domEventHandlers({
    paste(e) { const f = pasted(e.clipboardData?.files); if (!f.length) return false; e.preventDefault(); addFiles(f); return true; },
    drop(e, v) {
      const f = pasted(e.dataTransfer?.files); if (!f.length) return false;
      e.preventDefault(); const pos = v.posAtCoords({ x: e.clientX, y: e.clientY }); if (pos != null) v.dispatch({ selection: { anchor: pos } });
      addFiles(f); return true;
    },
  }),
];
const sel = () => view.state.selection.main, slice = (a, b) => view.state.sliceDoc(a, b);
function put(from, to, insert, a = insert.length, b = a) { view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + a, head: from + b }, scrollIntoView: true, userEvent: 'input' }); view.focus(); }
function wrap(m, hint = 'text') {
  const { from, to } = sel(), n = m.length, s = slice(from, to);
  if (from >= n && slice(from - n, from) === m && slice(to, to + n) === m) return put(from - n, to + n, s, 0, s.length);
  put(from, to, m + (s || hint) + m, n, n + (s || hint).length);
}
function lines(mark) {
  const { from, to } = sel(), a = view.state.doc.lineAt(from), b = view.state.doc.lineAt(to), old = slice(a.from, b.to).split('\n');
  const off = old.every(l => l.startsWith(mark)), bare = l => l.replace(/^(#{1,6} |> |- )/, '');
  const s = old.map(l => off ? l.slice(mark.length) : mark + bare(l)).join('\n');
  put(a.from, b.to, s);
}
function link() {
  const { from, to } = sel(), s = slice(from, to);
  if (/^https?:\/\/\S+$/.test(s)) return put(from, to, `[text](${s})`, 1, 5);
  const w = s || 'text'; put(from, to, `[${w}](https://)`, w.length + 3, w.length + 11);
}
// If the cursor is inside a code block or an equation, the end of it; otherwise the cursor.
function clear(pos) {
  let mark = null;
  for (let n = 1; n <= view.state.doc.lines; n++) {
    const l = view.state.doc.line(n), m = l.text.match(/^(`{3,}|~{3,}|\$\$)/)?.[1];
    if (!mark && l.from > pos) return pos;
    if (!m) continue;
    if (!mark) { if (!(m === '$$' && /\$\$\s*$/.test(l.text.slice(2)))) mark = m; }
    else if (m === mark) { mark = null; if (l.to >= pos) return l.to; }
  }
  return pos;
}
// A block of its own, with a blank line on each side.
function block(s, find) {
  const l = view.state.doc.lineAt(clear(sel().to)), end = l.text.trim() ? l.to : l.from, before = slice(0, end), after = slice(end, view.state.doc.length);
  const lead = !before || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n', tail = after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n';
  const i = find ? s.indexOf(find) : s.length;
  put(end, end, lead + s + tail, lead.length + i, lead.length + i + (find ? find.length : 0));
}
function footnote() {
  const doc = view.state.doc.toString(); let n = 1;
  while (doc.includes(`[^${n}]`)) n++;
  const { to } = sel(), ref = `[^${n}]`, gap = /\n\[\^\d+\]:.*\n*$/.test(doc) ? '\n' : '\n\n', tail = doc.match(/\n*$/)[0].length;
  const at = doc.length - tail, note = `${gap}${ref}: Your note`;
  if (to > at) return;
  view.dispatch({ changes: [{ from: to, insert: ref }, { from: at, to: doc.length, insert: note + '\n' }], selection: { anchor: at + ref.length + note.length - 9, head: at + ref.length + note.length }, scrollIntoView: true, userEvent: 'input' });
  view.focus();
}
const tool = (title, run, ...inside) => el('button', { type: 'button', title, onmousedown: e => e.preventDefault(), onclick: run }, ...inside);
// "Underline", then a stroke of each ink to choose from.
function underline(label) {
  const ink = (colour, title, mark) => {
    const b = tool(title, () => wrap(mark));
    b.className = 'ink-' + colour; b.setAttribute('aria-label', `Underline in ${colour}`);
    b.innerHTML = '<svg viewBox="0 0 34 14" width="34" height="14" aria-hidden="true"><path d="M2 5C11 2.500 21 5.500 32 3.500C23 6.500 12 7 5 10C14 8.500 22 9 30 11"/></svg>';
    return b;
  };
  const g = el('span', { className: 'underline' }, label, ink('black', 'Underline in black (Ctrl+I)', '*'), ink('red', 'Underline in red (Ctrl+U)', '++'));
  g.setAttribute('role', 'group'); g.setAttribute('aria-label', label);
  return g;
}
const PROBLEM = '```challenge\ntitle: Name of the problem\nfunction: solve\n--- python\ndef solve(n):\n    # your code here\n    return n\n--- javascript\nfunction solve(n) {\n  // your code here\n  return n;\n}\n--- tests\n[2] => 4\n[5] => 10\nhidden [0] => 0\n```';
for (const [label, title, run] of [
  ['Bold', 'Ctrl+B', () => wrap('**')], ['Underline', '', null], ['Heading', 'Shows in the contents list', () => lines('## ')], ['Small heading', 'A step below a heading', () => lines('### ')],
  ['Link', 'Ctrl+K', link], ['List', '', () => lines('- ')], ['Quote', 'A typed slip', () => lines('> ')], ['Red ring', 'Circle something in red', () => wrap('==')], ['Footnote', '', footnote],
  ['Picture', 'You can also paste or drop one into the text', () => pictures(false)], ['Equation', 'LaTeX', () => block('$$\nx^2 + y^2 = z^2\n$$', 'x^2 + y^2 = z^2')],
  ['Code to run', 'Python, or change the first line to javascript run', () => block('```python run\nprint("Hello")\n```', 'print("Hello")')], ['Problem', 'A coding problem with tests', () => block(PROBLEM, 'Name of the problem')],
]) $('tools').append(run ? tool(title, run, label) : underline(label));

/* ---------- pictures ---------- */

async function upload(file) {
  if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) throw new Error('Use a JPG, PNG, WebP or GIF.');
  const f = await window.shrinkPicture(file);
  const { name } = await call('picture?name=' + encodeURIComponent(f.name || 'picture'), f, f.type);
  if (!all.pictures.includes(name)) all.pictures.unshift(name);
  return name;
}
async function addFiles(files) {
  try { for (const f of files) { say('Adding the picture'); block(`![](${await upload(f)}){right medium}`); } }
  catch (e) { say(e.message, true); }
}
let chosen = null, forCover = false;
function shelf() {
  $('shelf').replaceChildren(...all.pictures.map(name => {
    const b = el('button', { type: 'button', title: name, onclick: () => { chosen = name; shelf(); } }, el('img', { src: '/img/' + encodeURIComponent(name), alt: name, loading: 'lazy' }));
    b.setAttribute('aria-pressed', name === chosen);
    return b;
  }));
  if (!all.pictures.length) $('shelf').append('No pictures yet.');
  $('pic-go').disabled = !chosen;
}
function pictures(cover) {
  forCover = cover; chosen = null;
  $('pic-head').textContent = cover ? (cur.file === HOME ? 'Front page picture' : 'Opening picture') : 'Add a picture';
  $('pic-how').hidden = cover; $('pic-err').textContent = ''; $('pic-cap').value = '';
  shelf(); $('d-pic').showModal();
}
$('pic-up').onclick = () => $('pic-file').click();
$('pic-file').onchange = async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  $('pic-err').textContent = '';
  try { chosen = await upload(f); shelf(); } catch (x) { $('pic-err').textContent = x.message; }
};
$('pic-go').onclick = e => {
  e.preventDefault();
  if (!chosen) return;
  $('d-pic').close();
  if (forCover && cur.file === HOME) {
    if (which !== 'own') $('h-imageCaption').value = $('h-imageAlt').value = '';
    cur.front = { ...readHome(), image: chosen, imageFrom: '' }; fillHome(); touch();
  } else if (forCover) { cur.front.image = chosen; drawCover(); touch(); }
  else block(`![${$('pic-cap').value.trim().replace(/([\[\]\\])/g, '\\$1')}](${chosen}){${$('pic-place').value} ${$('pic-size').value}}`);
};
$('cover').onclick = () => pictures(true);
$('cover-off').onclick = () => { cur.front.image = cur.front.imageStyle = ''; $('f-imageAlt').value = $('f-imageCaption').value = ''; drawCover(); touch(); };

/* ---------- new, delete, build ---------- */

document.querySelectorAll('[data-close]').forEach(b => { b.onclick = () => b.closest('dialog').close(); });
$('new').onclick = () => { $('new-title').value = $('new-err').textContent = ''; $('d-new').showModal(); };
$('new-go').onclick = async e => {
  e.preventDefault();
  const title = $('new-title').value.trim();
  if (!title) { $('new-err').textContent = 'Give it a title. You can change it later.'; return; }
  if (!await settle()) { $('d-new').close(); return; }
  try {
    const n = new Date(), date = [n.getFullYear(), n.getMonth() + 1, n.getDate()].map(x => String(x).padStart(2, '0')).join('-');
    const { file } = await call('new', { title, date });
    $('d-new').close();
    await refresh();
    location.hash = encodeURIComponent(file);
    addEventListener('opened', () => view.focus(), { once: true });
  } catch (x) { $('new-err').textContent = x.message; }
};
let toastTimer;
function toast(text, label, fn) {
  const t = $('toast');
  t.replaceChildren(text, el('button', { type: 'button', onclick: async () => { t.hidden = true; await fn(); } }, label));
  t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 12000);
}
$('delete').onclick = async () => {
  await save();
  const { file, front } = cur;
  try {
    const { kept } = await call('delete', { file });
    dirty = stuck = false; cur = null;
    await refresh();
    location.hash = encodeURIComponent(all.entries[0]?.file || HOME);
    toast(`Deleted “${front.title}”`, 'Undo', async () => { await call('restore', { kept, file }); await refresh(); await go(file); });
  } catch (e) { say(e.message, true); }
};
$('build').onclick = async () => {
  if (!await settle()) return;
  const b = $('build'), n = $('build-note');
  b.disabled = true; n.className = ''; n.textContent = 'Building';
  try {
    const r = await call('build', {});
    n.textContent = `Ready: ${r.live} article${r.live === 1 ? '' : 's'}${r.drafts ? `, ${r.drafts} draft${r.drafts === 1 ? '' : 's'} left out` : ''}. Upload what is inside ${r.folder} to your web host.`;
  } catch (e) { n.className = 'err'; n.textContent = e.message; }
  b.disabled = false;
};

/* ---------- sharing out the room ----------
   Drag either edge of the writing page. Widths are remembered in this browser. */

{
  const desk = document.body, LEAST = { list: 150, write: 340, look: 260 }, STRIPS = 36;
  const parts = { list: { bar: $('pull-list'), box: document.querySelector('.list'), way: 1 }, look: { bar: $('pull-look'), box: document.querySelector('.look'), way: -1 } };
  let want = {};
  try { want = JSON.parse(localStorage.deskWidths) || {}; } catch {}
  const keep = () => { try { localStorage.deskWidths = JSON.stringify(want); } catch {} };
  const width = k => parts[k].box.getBoundingClientRect().width;
  const room = () => { const s = getComputedStyle(desk); return desk.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight) - STRIPS; };
  const most = k => Math.max(LEAST[k], room() - LEAST.write - width(k === 'list' ? 'look' : 'list'));
  const set = (k, w) => { want[k] = Math.round(Math.min(most(k), Math.max(LEAST[k], w))); desk.style.setProperty('--' + k, want[k] + 'px'); say(); };
  const say = () => { for (const k in parts) { const b = parts[k].bar; b.ariaValueMin = LEAST[k]; b.ariaValueMax = Math.round(most(k)); b.ariaValueNow = Math.round(width(k)); } };
  // A smaller window gets narrower pages, but the chosen widths come back with the room.
  const settle = () => {
    let list = Number(want.list) || 0, look = Number(want.look) || 0;
    const has = room(), l = Math.max(LEAST.list, Math.min(list || 236, has - LEAST.write - LEAST.look));
    list ? desk.style.setProperty('--list', l + 'px') : desk.style.removeProperty('--list');
    look ? desk.style.setProperty('--look', Math.max(LEAST.look, Math.min(look, has - LEAST.write - l)) + 'px') : desk.style.removeProperty('--look');
    say();
  };
  for (const [k, { bar, way }] of Object.entries(parts)) {
    bar.addEventListener('pointerdown', e => {
      if (e.button) return;
      e.preventDefault(); bar.focus({ focusVisible: false }); bar.setPointerCapture(e.pointerId);
      const from = e.clientX, was = width(k);
      desk.classList.add('pulling'); bar.classList.add('held');
      const go = m => set(k, was + (m.clientX - from) * way);
      bar.addEventListener('pointermove', go);
      bar.addEventListener('lostpointercapture', () => { bar.removeEventListener('pointermove', go); desk.classList.remove('pulling'); bar.classList.remove('held'); keep(); }, { once: true });
    });
    bar.addEventListener('dblclick', () => { delete want[k]; settle(); keep(); });
    bar.addEventListener('keydown', e => {
      const d = { ArrowLeft: -24, ArrowRight: 24 }[e.key];
      if (d) { e.preventDefault(); set(k, width(k) + d * way); keep(); }
    });
  }
  addEventListener('resize', settle);
  settle();
}

/* ---------- preview ----------
   Two frames take turns: the new page loads out of sight, then replaces the old one. */

const stage = $('stage'), frames = [0, 1].map(() => el('iframe', { name: 'desk-preview', title: 'Preview' }));
stage.append(...frames);
let top = 0, turn = 0, skip = false, shownFor = null;
const address = f => f === HOME ? '/' : `/posts/${encodeURIComponent(f.replace(/\.md$/, ''))}.html`;
function fit() {
  const w = +document.querySelector('[name=size]:checked').value, k = Math.min(1, stage.clientWidth / w);
  for (const f of frames) Object.assign(f.style, { width: w + 'px', height: stage.clientHeight / k + 'px', transform: `scale(${k})`, left: Math.max(0, (stage.clientWidth - w * k) / 2) + 'px' });
}
new ResizeObserver(fit).observe(stage);
document.querySelectorAll('[name=size]').forEach(r => { r.onchange = fit; });
function preview() {
  if (!cur) return;
  const mine = ++turn, file = cur.file, back = frames[1 - top], front = frames[top];
  $('open').href = address(file);
  back.onload = () => {
    if (mine !== turn) return;
    if (shownFor === file) back.contentWindow.scrollTo({ top: front.contentWindow.scrollY, behavior: 'instant' });
    front.classList.remove('on'); back.classList.add('on');
    top = 1 - top; shownFor = file;
  };
  back.contentWindow.location.replace(`${address(file)}?${mine}`); // keeps the Back button for articles
}
addEventListener('message', async e => {
  if (e.origin !== location.origin || !e.data?.desk) return;
  if (e.data.desk === 'moved') skip = true; // the frame already shows it
  await reread();
});
for (const f of ['fields', 'home-fields']) $(f).addEventListener('submit', e => e.preventDefault());
const live = new EventSource('/__live');
live.onmessage = () => { $('trouble').hidden = true; refresh(); if (skip) skip = false; else preview(); };
let server;
live.addEventListener('hello', async e => { // the project was updated and started again
  const fresh = server && server !== e.data;
  server = e.data;
  if (fresh && await settle()) location.reload();
});
live.addEventListener('trouble', e => { $('trouble').textContent = JSON.parse(e.data); $('trouble').hidden = false; });

document.querySelector('.write').classList.add('idle');
fit();
start();
async function start() {
  await refresh();
  const f = decodeURIComponent(location.hash.slice(1)) || all.entries[0]?.file || HOME;
  setHash(f);
  open(f);
}
