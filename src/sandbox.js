// Code sandboxes. Everything runs in the reader's own browser, in a worker that
// can be stopped, so there is no server to pay for or protect.
import { EditorView, keymap, lineNumbers, highlightActiveLine, drawSelection } from '@codemirror/view';
import { EditorState } from '@codemirror/state';
import { history, historyKeymap, defaultKeymap, indentWithTab } from '@codemirror/commands';
import { syntaxHighlighting, HighlightStyle, bracketMatching, indentOnInput, indentUnit } from '@codemirror/language';
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { python } from '@codemirror/lang-python';
import { javascript } from '@codemirror/lang-javascript';
import { tags as t } from '@lezer/highlight';

const PY = document.currentScript?.dataset.python || document.querySelector('script[data-python]')?.dataset.python;
const NAMES = { python: 'Python', javascript: 'JavaScript' };
const LIMIT = { python: 10, javascript: 5 };

/* ---------- workers ---------- */

const JS_WORKER = `
const show = (v, d = 0) => {
  if (typeof v === 'string') return d ? JSON.stringify(v) : v;
  if (typeof v === 'function') return '[function ' + (v.name || 'anonymous') + ']';
  if (v instanceof Error) return String(v);
  if (typeof v === 'bigint') return v + 'n';
  if (v === null || typeof v !== 'object') return Object.is(v, -0) ? '-0' : String(v);
  if (d > 4) return '…';
  if (Array.isArray(v)) return '[' + v.map(x => show(x, d + 1)).join(', ') + ']';
  if (v instanceof Map) return 'Map {' + [...v].map(([k, x]) => show(k, d + 1) + ' => ' + show(x, d + 1)).join(', ') + '}';
  if (v instanceof Set) return 'Set {' + [...v].map(x => show(x, d + 1)).join(', ') + '}';
  return '{' + Object.entries(v).map(([k, x]) => k + ': ' + show(x, d + 1)).join(', ') + '}';
};
const oops = e => {
  const at = e && e.stack && String(e.stack).match(/entry\\.js:(\\d+)/);
  return (e instanceof Error ? e.name + ': ' + e.message : 'Thrown: ' + show(e)) + (at ? '  (line ' + at[1] + ')' : '');
};
let out = [];
for (const k of ['log', 'info', 'warn', 'error', 'debug']) console[k] = (...a) => { out.push(a.map(x => show(x)).join(' ')); };
const send = postMessage.bind(self);
onmessage = async ({ data: { code, fn, cases } }) => {
  send({ type: 'ready' });
  let v;
  const grab = fn ? '\\n;self.__f = typeof ' + fn + ' === "function" ? ' + fn + ' : null' : '';
  try { v = await (0, eval)(code + grab + '\\n//# sourceURL=entry.js'); }
  catch (e) { send({ type: 'end', out: out.join('\\n'), error: oops(e) }); return; }
  if (!cases) { send({ type: 'end', out: out.join('\\n'), value: v === undefined ? undefined : show(v, 1) }); return; }
  const f = self.__f;
  if (typeof f !== 'function') { send({ type: 'end', out: '', error: 'There is no function called ' + fn + '. Keep the name from the starting code.' }); return; }
  for (let i = 0; i < cases.length; i++) {
    out = [];
    const t = performance.now();
    try {
      const r = await f(...cases[i]);
      send({ type: 'case', i, ms: performance.now() - t, json: JSON.stringify(r === undefined ? null : r) ?? 'null', shown: show(r, 1), out: out.join('\\n') });
    } catch (e) { send({ type: 'case', i, ms: performance.now() - t, error: oops(e), out: out.join('\\n') }); }
  }
  send({ type: 'end', out: '' });
};`;

const PY_WORKER = `
const HARNESS = ${JSON.stringify(`
import json, io, sys, time, traceback, inspect
from contextlib import redirect_stdout, redirect_stderr
from pyodide.code import eval_code_async

def _oops(e):
    if isinstance(e, SyntaxError):
        return f"{type(e).__name__}: {e.msg}  (line {e.lineno})"
    tb = [f for f in traceback.extract_tb(e.__traceback__) if f.filename == "entry.py"]
    where = f"  (line {tb[-1].lineno})" if tb else ""
    return f"{type(e).__name__}: {e}{where}"

def _plain(v):
    if isinstance(v, (set, frozenset)):
        return sorted(v, key=repr)
    return repr(v)

async def _go(code, fn, cases, send):
    ns = {"__name__": "__main__"}
    buf = io.StringIO()
    with redirect_stdout(buf), redirect_stderr(buf):
        try:
            v = await eval_code_async(code, ns, filename="entry.py")
        except BaseException as e:
            send(json.dumps({"type": "end", "out": buf.getvalue(), "error": _oops(e)})); return
    if cases is None:
        send(json.dumps({"type": "end", "out": buf.getvalue(), "value": None if v is None else repr(v)})); return
    f = ns.get(fn)
    if not callable(f):
        send(json.dumps({"type": "end", "out": "", "error": f"There is no function called {fn}. Keep the name from the starting code."})); return
    for i, args in enumerate(json.loads(cases)):
        buf = io.StringIO(); t = time.perf_counter(); m = {"type": "case", "i": i}
        with redirect_stdout(buf), redirect_stderr(buf):
            try:
                r = f(*args)
                if inspect.isawaitable(r): r = await r
                m.update(json=json.dumps(r, default=_plain), shown=repr(r))
            except BaseException as e:
                m["error"] = _oops(e)
        m.update(ms=(time.perf_counter() - t) * 1000, out=buf.getvalue())
        send(json.dumps(m))
    send(json.dumps({"type": "end", "out": ""}))
_go
`)};
const boot = (async () => {
  const { loadPyodide } = await import(BASE + 'pyodide.mjs');
  const py = await loadPyodide({ indexURL: BASE });
  return { py, go: await py.runPythonAsync(HARNESS) };
})();
boot.catch(() => postMessage({ type: 'nopython' }));
onmessage = async ({ data: { code, fn, cases } }) => {
  let k; try { k = await boot; } catch { postMessage({ type: 'nopython' }); return; }
  try { await k.py.loadPackagesFromImports(code, { messageCallback() {}, errorCallback() {} }); } catch {}
  postMessage({ type: 'ready' });
  await k.go(code, fn, cases ? JSON.stringify(cases) : undefined, s => postMessage(JSON.parse(s)));
};`;

const make = lang => {
  const src = lang === 'python' ? `const BASE=${JSON.stringify(PY)};${PY_WORKER}` : JS_WORKER;
  return new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })), lang === 'python' ? { type: 'module' } : {});
};
let warmPython = null; // Python takes a few seconds to start, so one is kept and reused.

function run(lang, job, on) {
  let w = lang === 'python' && warmPython, timer, over = false;
  if (w) warmPython = null; else w = make(lang);
  const finish = (keep, msg) => {
    if (over) return;
    over = true; clearTimeout(timer);
    if (keep && lang === 'python') { if (warmPython) w.terminate(); else warmPython = w; } else w.terminate();
    on(msg);
  };
  w.onmessage = ({ data: m }) => {
    if (over) return;
    if (m.type === 'ready') timer = setTimeout(() => finish(false, { type: 'end', out: '', error: `Stopped after ${LIMIT[lang]} seconds. Is there a loop that never ends?` }), LIMIT[lang] * 1000);
    if (m.type === 'nopython') finish(false, { type: 'end', out: '', error: "Python couldn't be loaded. Check your connection and run it again." });
    else if (m.type === 'end') finish(true, m);
    else on(m);
  };
  w.onerror = e => finish(false, { type: 'end', out: '', error: e.message || "The code couldn't be started." });
  w.postMessage(job);
  return () => finish(false, { type: 'end', out: '', error: 'Stopped.' });
}

/* ---------- comparing answers ---------- */

const same = (a, b) => {
  if (typeof a === 'number' && typeof b === 'number') return a === b || Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const k = Object.keys(a);
  return k.length === Object.keys(b).length && k.every(x => x in b && same(a[x], b[x]));
};

/* ---------- editor ---------- */

const pens = HighlightStyle.define([
  { tag: [t.keyword, t.controlKeyword, t.definitionKeyword, t.operatorKeyword, t.moduleKeyword], fontWeight: '700' },
  { tag: [t.string, t.special(t.string)], color: '#1b3f94' },
  { tag: [t.number, t.bool, t.null], color: '#b3161f' },
  { tag: t.comment, color: '#6a6a6a', fontStyle: 'italic' },
]);
const GRAMMAR = { python: () => [python(), indentUnit.of('    ')], javascript: () => [javascript(), indentUnit.of('  ')] };

const el = (tag, props = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) k in n ? (n[k] = v) : n.setAttribute(k, v);
  n.append(...kids.filter(x => x != null));
  return n;
};
const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} } };

let count = 0;
function mount(box) {
  if (box.dataset.ready) return;
  box.dataset.ready = '1';
  const d = JSON.parse(box.querySelector('script').textContent);
  const n = ++count, isTest = d.kind === 'challenge';
  const langs = Object.keys(d.code);
  let lang = langs.includes(store.get('lang')) ? store.get('lang') : langs[0];
  const key = () => `code:${d.id}:${lang}`;
  let stop = null, view;

  const runBtn = el('button', { type: 'button', className: 'go' }, 'Run');
  const allBtn = isTest ? el('button', { type: 'button', className: 'submit' }, 'Submit') : null;
  const reset = el('button', { type: 'button', className: 'quiet' }, 'Start over');
  const pick = langs.length > 1
    ? el('select', { id: `lang-${n}`, 'aria-label': 'Language' }, ...langs.map(l => el('option', { value: l, selected: l === lang }, NAMES[l])))
    : el('span', { className: 'lang' }, NAMES[lang]);
  const editor = el('div', { className: 'editor' });
  const out = el('div', { className: 'out', 'aria-live': 'polite' });
  const tests = isTest ? el('div', { className: 'cases' }) : null;

  const open = () => {
    view?.destroy();
    const k = key(); // fixed now, so a language switch can't save over the other one
    view = new EditorView({
      parent: editor,
      state: EditorState.create({
        doc: store.get(k) ?? d.code[lang],
        extensions: [
          lineNumbers(), history(), drawSelection(), indentOnInput(), bracketMatching(), closeBrackets(), highlightActiveLine(),
          keymap.of([{ key: 'Mod-Enter', run: () => { go(false); return true; } }, ...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap, indentWithTab]),
          GRAMMAR[lang](), syntaxHighlighting(pens),
          EditorView.contentAttributes.of({ 'aria-label': `${NAMES[lang]} code` }),
          EditorView.updateListener.of(u => { if (u.docChanged) { const s = u.state.doc.toString(); store.set(k, s === d.code[lang] ? null : s); } }),
        ],
      }),
    });
  };

  /* test cases: one tab each, plus one the reader fills in */
  const shown = isTest ? d.tests.filter(x => !x.hidden) : [];
  let active = 0, results = [], own;
  const lit = a => a.map(x => JSON.stringify(x)).join(', ');
  const row = (k, v, cls) => el('div', { className: 'row ' + (cls || '') }, el('dt', {}, k), el('dd', {}, v));
  function drawCases() {
    const tabs = el('div', { className: 'tabs', role: 'tablist', 'aria-label': 'Test cases' });
    [...shown, 'own'].forEach((c, i) => {
      const r = results[i], b = el('button', { type: 'button', role: 'tab', className: r ? (r.ok === undefined ? '' : r.ok ? 'pass' : 'fail') : '', ariaSelected: String(i === active) }, c === 'own' ? 'Your own' : `Case ${i + 1}`);
      b.setAttribute('aria-selected', i === active);
      b.onclick = () => { active = i; drawCases(); tests.querySelectorAll('[role=tab]')[i].focus(); };
      tabs.append(b);
    });
    const c = shown[active], r = results[active], list = el('dl', { role: 'tabpanel' });
    if (c) list.append(row('Input', lit(c.args)), row('Expected', JSON.stringify(c.want)));
    else {
      own ??= el('input', { id: `own-${n}`, type: 'text', value: lit(shown[0]?.args ?? []), spellcheck: false, 'aria-label': 'Your own input, arguments separated by commas' });
      own.oninput = () => { results[shown.length] = null; };
      own.onkeydown = e => { if (e.key === 'Enter') go(false); };
      list.append(row('Input', own));
    }
    if (r) {
      list.append(r.error ? row('Error', r.error, 'bad') : row('Got', r.json, r.ok === false ? 'bad' : ''));
      if (r.out) list.append(row('Printed', r.out));
    }
    tests.replaceChildren(tabs, list);
  }

  const verdict = (text, cls) => out.append(el('p', { className: 'verdict ' + cls }, text));

  function go(all) {
    if (stop) return;
    const code = view.state.doc.toString();
    let set = null;
    if (isTest) {
      set = all ? d.tests.map(x => ({ ...x, slot: shown.indexOf(x) })) : shown.map((x, i) => ({ ...x, slot: i }));
      if (!all && active === shown.length) {
        try { set = [{ args: JSON.parse(`[${own.value}]`), slot: active, open: true }]; }
        catch { out.replaceChildren(); verdict('That input isn’t valid. Write arguments the way JSON does, with double quotes around text.', 'bad'); return; }
      }
      results = [];
      drawCases();
    }
    out.replaceChildren(el('p', { className: 'wait' }, lang === 'python' && !warmPython ? 'Starting Python. The first run takes a few seconds.' : 'Running'));
    runBtn.textContent = 'Stop';
    if (allBtn) allBtn.disabled = true;
    const got = [];
    stop = run(lang, { code, fn: d.function, cases: set?.map(x => x.args) ?? null }, m => {
      if (m.type === 'case') {
        const c = set[m.i];
        const r = { ...m, ok: c.open ? undefined : !m.error && same(JSON.parse(m.json), c.want) };
        got.push(r);
        if (c.slot >= 0) results[c.slot] = r;
        return;
      }
      stop = null;
      runBtn.textContent = 'Run';
      if (allBtn) allBtn.disabled = false;
      out.replaceChildren();
      if (m.out) out.append(el('pre', {}, m.out));
      if (m.value != null) out.append(el('pre', { className: 'value' }, m.value));
      if (m.error) { verdict(m.error, 'bad'); if (isTest) drawCases(); return; }
      if (!isTest) { if (!m.out && m.value == null) verdict('It ran, and printed nothing.', ''); return; }
      if (!set[0].open) {
        const bad = got.findIndex(r => !r.ok), passed = got.filter(r => r.ok).length;
        if (bad < 0) {
          const ms = got.reduce((s, r) => s + r.ms, 0);
          verdict(all ? `Accepted. All ${got.length} cases pass in ${ms < 1 ? 'under 1' : Math.round(ms)} ms.` : `Your code passes these ${got.length} cases. Submit runs the hidden ones too.`, 'good');
        } else {
          const c = set[bad], r = got[bad];
          verdict(`${passed} of ${got.length} cases pass.`, 'bad');
          if (c.slot >= 0) active = c.slot;
          else out.append(el('dl', {}, row('Input', lit(c.args)), row('Expected', JSON.stringify(c.want)), r.error ? row('Error', r.error, 'bad') : row('Got', r.json, 'bad')));
        }
      }
      drawCases();
    });
  }

  runBtn.onclick = () => stop ? stop() : go(false);
  if (allBtn) allBtn.onclick = () => go(true);
  reset.onclick = () => {
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: d.code[lang] } }); // undo brings it back
    results = []; out.replaceChildren(); if (isTest) drawCases();
  };
  if (pick.tagName === 'SELECT') pick.onchange = () => { stop?.(); lang = pick.value; store.set('lang', lang); results = []; out.replaceChildren(); open(); drawCases(); };

  box.replaceChildren(
    el('div', { className: 'bar' }, isTest ? el('strong', {}, d.title || 'Problem') : null, pick, reset, runBtn, allBtn),
    editor, ...(tests ? [tests] : []), out,
  );
  if (isTest) drawCases();
  open();
}

window.mountSandboxes = root => root.querySelectorAll('.sandbox').forEach(mount);
window.mountSandboxes(document);
