// Turns posts/*.md into a plain static site in site/.
//   npm run build                    build once
//   npm run build -- --check-links   look at every outside link again
//   npm start                        open the writing desk, at localhost:4000/admin
//   npm run dev                      the same without opening a browser
//   npm run new "My title"           start a new post
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, execFile } from 'node:child_process';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { Marked } from 'marked';
import markedFootnote from 'marked-footnote';
import hljs from 'highlight.js';
import katex from 'katex';
import * as esbuild from 'esbuild';
import config from './site.config.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const at = (...p) => path.join(HERE, ...p);
const args = process.argv.slice(2), DEV = args.includes('--serve');
const OUT = at(DEV ? '.preview' : 'site'); // drafts and editing tools never reach site/
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const slugify = s => s.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '') || 'section';
const day = d => new Date(d + 'T00:00:00Z');
const fmt = (d, o) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...o }).format(d);
const LANGS = { python: 'python', py: 'python', javascript: 'javascript', js: 'javascript' };

/* ---------- pictures ----------
   ![Caption](photo.jpg){right 40% x=20 y=-30 tilt=5}
   Where: left, right (text goes round it), line (on its own), free (anywhere, over the page).
   Size:  40%, 300px, small, medium, large, full.   x, y: nudge right and down.   tilt: degrees. */
const SIZES = { small: '26%', medium: '45%', large: '72%', full: '100%' };
const PICTURE = /!\[((?:\\.|[^\]\\])*)\]\(\s*([^)\s"]+(?: +[^)\s"]+)*)\s*(?:"[^"]*"\s*)?\)(?:\{([^}\n]*)\})?/;
function pictureOptions(text, file, mode = 'line') {
  const o = { mode, w: null, x: null, y: null, tilt: null };
  for (const t of (text || '').trim().split(/\s+/).filter(Boolean)) {
    const m = t.match(/^(x|y|tilt|#)=?(-?[\d.]+)(px|%)?$/);
    if (/^(left|right|line|free)$/.test(t)) o.mode = t;
    else if (SIZES[t]) o.w = SIZES[t];
    else if (/^[\d.]+(px|%)?$/.test(t)) o.w = /\d$/.test(t) ? t + 'px' : t;
    else if (m && m[1] === '#') o.n = +m[2];
    else if (m && m[1] === 'tilt') o.tilt = +m[2];
    else if (m) o[m[1]] = m[3] === '%' ? m[2] + '%' : +m[2];
    else throw new Error(`${file}: "${t}" isn't a picture setting. Use left, right, line or free; a size like 40% or 300px; x=, y= or tilt=.`);
  }
  return o;
}
const writeOptions = o => [o.mode, o.w, o.x != null && `x=${o.x}`, o.y != null && `y=${o.y}`, o.tilt != null && `tilt=${o.tilt}`].filter(Boolean).join(' ');

// Pictures in the order they are written, skipping anything shown as code.
function findPictures(body) {
  const scan = new RegExp('^(`{3,}|~{3,})[\\s\\S]*?^\\1[ \\t]*$|(`+)[\\s\\S]*?\\2|' + PICTURE.source.replace(/\\1/g, ''), 'gm');
  return [...body.matchAll(scan)].filter(m => m[0][0] === '!').map(m => ({ start: m.index, end: m.index + m[0].length, raw: m[0] }));
}

// Always a little crooked, never straight. The angle comes from the file's name, so it stays put between builds.
function picture({ src, alt, caption, options: o, root, link, cls = '', tag = 'figure', edit }) {
  let h = 2166136261;
  for (const c of src + (o.n || 0)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  h = (h ^ (h >>> 13)) >>> 0;
  let name = 0;
  for (const c of src) name += c.charCodeAt(0);
  const own = +(((name + (o.n || 0)) & 1 ? 1 : -1) * // neighbours lean opposite ways
    (1.8 + (h >>> 1) % 100 / 100 * 2.2)).toFixed(2);
  let tilt = o.tilt ?? own;
  if (Math.abs(tilt) < 1) tilt = tilt < 0 ? -1 : 1;
  const len = v => typeof v === 'number' ? v + 'px' : v;
  const url = /[/:]/.test(src) ? (root === '' ? src.replace(/^\.\.\//, '') : src) : `${root}img/${encodeURIComponent(src)}`;
  const local = url.match(/^(?:\.\.\/)?(img\/.+)$/);
  if (local && !fs.existsSync(at('static', decodeURIComponent(local[1])))) console.log(`  There is no picture at static/${decodeURIComponent(local[1])}`);
  const style = [`--tilt:${tilt}deg`, `--off:${3 + (h >>> 9) % 15}%`, `--drop:${(h >>> 14) % 15 - 7}px`, o.w && `--w:${o.w}`, o.x != null && `--x:${len(o.x)}`, o.y != null && `--y:${len(o.y)}`, edit && `--own:${own}`].filter(Boolean).join(';');
  const img = `<img src="${esc(url)}" alt="${esc(alt || '')}">`, cap = tag === 'figure' ? 'figcaption' : 'span';
  const html = `<${tag} class="pasted at-${o.mode} ${cls}" style="${style}"${edit ? ` data-pic="${o.n || 0}" data-opts="${esc(JSON.stringify({ mode: o.mode, w: o.w, x: o.x, y: o.y, tilt }))}"` : ''}>${link ? `<a href="${link}">${img}</a>` : img}${caption ? `<${cap} class="caption">${esc(caption)}</${cap}>` : ''}</${tag}>`;
  return o.mode === 'free' ? `<span class="pin">${html}</span>` : html;
}

/* ---------- reading posts ---------- */

function frontMatter(src, file) {
  const m = src.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!m) throw new Error(`${file}: the post must start with a --- block holding title and date`);
  const data = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^(\w+):\s*(.*)$/);
    if (kv) data[kv[1]] = kv[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  if (!data.title || !/^\d{4}-\d\d-\d\d$/.test(data.date || '')) throw new Error(`${file}: needs a title, and a date like 2026-12-25`);
  return { data, body: src.slice(m[0].length) };
}

// ```challenge blocks: key: value lines, then "--- python", "--- javascript", "--- tests"
function challenge(text, file) {
  const parts = text.split(/^--- *(\w+) *$/m);
  const c = { kind: 'challenge', code: {}, tests: [] };
  for (const l of parts[0].split('\n')) {
    const kv = l.match(/^(\w+):\s*(.*)$/);
    if (kv) c[kv[1]] = kv[2];
  }
  for (let i = 1; i < parts.length; i += 2) {
    const body = parts[i + 1].replace(/^\n+|\s+$/g, '');
    if (parts[i] === 'tests') {
      for (const l of body.split('\n').filter(l => l.trim())) {
        const t = l.match(/^(hidden\s+)?(\[.*\])\s*=>\s*(.+)$/);
        try { c.tests.push({ hidden: !!t[1], args: JSON.parse(t[2]), want: JSON.parse(t[3]) }); }
        catch { throw new Error(`${file}: can't read this test: ${l}\nWrite it as [arguments] => expected, in JSON.`); }
      }
    } else if (LANGS[parts[i]]) c.code[LANGS[parts[i]]] = body;
  }
  if (!/^[A-Za-z_]\w*$/.test(c.function || '') || !c.tests.length || !Object.keys(c.code).length) throw new Error(`${file}: a challenge needs "function:", some starter code and a tests part`);
  return c;
}

// LaTeX between $...$ or $$...$$, turned into HTML here so readers download no maths script.
const maths = (tex, display, file) => {
  try { return katex.renderToString(tex, { displayMode: display, strict: 'ignore' }); }
  catch (e) { throw new Error(`${file}: can't read this equation: ${tex}\n${e.message}`); }
};

const sandboxHTML = d => `<div class="sandbox"><script type="application/json">${JSON.stringify(d).replace(/</g, '\\u003c')}</script><pre class="plain"><code>${esc(Object.values(d.code)[0])}</code></pre></div>\n`;

function render(body, file, links, { root = '../', dev = false, tokensOnly = false } = {}) {
  const toc = [], seen = {};
  let sandbox = 0, plain = false; // plain: writing a heading's text for the contents list
  const show = (t, tag) => { const o = pictureOptions(t.options, file); return picture({ src: t.src, alt: t.alt, caption: t.alt, options: o, root, tag, edit: dev }); };
  const md = new Marked({ gfm: true });
  md.use(markedFootnote());
  md.use({
    extensions: [{
      name: 'picture', level: 'inline',
      start: s => s.indexOf('!['),
      tokenizer(s) {
        const m = s.match(PICTURE);
        if (m && m.index === 0) return { type: 'picture', raw: m[0], alt: m[1].replace(/\\(.)/g, '$1'), src: m[2], options: m[3] };
      },
      renderer: t => show(t, 'span'),
    }, {
      name: 'mathblock', level: 'block',
      start: s => s.match(/^\$\$/m)?.index,
      tokenizer(s) {
        const m = s.match(/^\$\$\s*([\s\S]+?)\s*\$\$[ \t]*(?:\n|$)/);
        if (m) return { type: 'mathblock', raw: m[0], tex: m[1] };
      },
      renderer: t => `<div class="equation">${maths(t.tex, true, file)}</div>\n`,
    }, {
      // "$5 and $10" stays as money: no space just inside the signs, no digit straight after.
      name: 'math', level: 'inline',
      start: s => s.match(/\$(?=[^\s$])/)?.index,
      tokenizer(s) {
        const m = s.match(/^\$(?=[^\s$])((?:\\[\s\S]|[^\\$\n`])*?)(?<!\s)\$(?!\d)/);
        if (m) return { type: 'math', raw: m[0], tex: m[1] };
      },
      renderer: t => plain ? t.tex : maths(t.tex, false, file),
    }, {
      // ++words++ is underlined in red. The word before a ++ is looked at too, so C++ stays C++.
      name: 'red', level: 'inline',
      start: s => s.search(/[\p{L}\p{N}_]*\+\+/u),
      tokenizer(s) {
        const m = s.match(/^\+\+(?=[^\s+])(.*?[^\s+])\+\+(?![\p{L}\p{N}_+])/u);
        if (m) return { type: 'red', raw: m[0], tokens: this.lexer.inlineTokens(m[1]) };
        const name = s.match(/^[\p{L}\p{N}_]+\+\+/u);
        if (name) return { type: 'text', raw: name[0], text: name[0] };
      },
      renderer(t) { const s = this.parser.parseInline(t.tokens); return plain ? s : `<u>${s}</u>`; },
    }, {
      name: 'ring', level: 'inline',
      start: s => s.indexOf('=='),
      tokenizer(s) {
        const m = s.match(/^==(?=\S)(.+?)==/);
        if (m) return { type: 'ring', raw: m[0], tokens: this.lexer.inlineTokens(m[1]) };
      },
      renderer(t) { const s = this.parser.parseInline(t.tokens); return plain ? s : `<mark>${s}</mark>`; },
    }],
    renderer: {
      heading({ tokens, depth }) {
        const html = this.parser.parseInline(tokens);
        plain = true;
        const text = this.parser.parseInline(tokens, this.parser.textRenderer);
        plain = false;
        let id = slugify(text);
        if (seen[id]) id += '-' + ++seen[id]; else seen[id] = 1;
        if (depth === 2 || depth === 3) toc.push({ id, text, depth });
        return `<h${depth} id="${id}">${html}</h${depth}>\n`;
      },
      paragraph({ tokens }) {
        const rest = tokens.filter(t => t.type !== 'br' && !(t.type === 'text' && !t.text.trim()));
        if (rest.length && rest.every(t => t.type === 'picture')) {
          if (rest.length === 1) return show(rest[0], 'figure') + '\n';
          return `<div class="photos">${rest.map(t => show(t, 'figure')).join('')}</div>\n`; // side by side
        }
        return `<p>${this.parser.parseInline(tokens)}</p>\n`;
      },
      link({ href, tokens }) {
        const text = this.parser.parseInline(tokens);
        // Links to another post are written as other-post.md
        if (!/^[a-z]+:/i.test(href)) return `<a href="${esc(href.replace(/\.md(?=#|$)/, '.html'))}">${text}</a>`;
        const info = links[href];
        const extra = info ? ` data-frame="${info.frame ? 'yes' : 'no'}" data-title="${esc(info.title)}" data-about="${esc(info.about)}"` : '';
        return `<a href="${esc(href)}" rel="noopener"${extra}>${text}</a>`;
      },
      code({ text, lang }) {
        const [name, mode] = (lang || '').split(/\s+/);
        if (name === 'challenge') { sandbox++; return sandboxHTML({ ...challenge(text, file), id: `${file}:${sandbox}` }); }
        if (mode === 'run') {
          if (!LANGS[name]) throw new Error(`${file}: "${name} run" isn't supported. The sandbox runs python and javascript.`);
          sandbox++;
          return sandboxHTML({ kind: 'free', code: { [LANGS[name]]: text }, id: `${file}:${sandbox}` });
        }
        const html = hljs.getLanguage(name) ? hljs.highlight(text, { language: name }).value : esc(text);
        return `<pre class="plain"><code>${html}</code></pre>\n`;
      },
    },
  });
  if (tokensOnly) return md.lexer(body);
  // Number the pictures, so the editor knows which is which.
  let n = 0, out = '', from = 0;
  for (const p of findPictures(body)) {
    out += body.slice(from, p.start) + (p.raw.endsWith('}') ? p.raw.slice(0, -1) + ` #${++n}}` : p.raw + `{#${++n}}`);
    from = p.end;
  }
  return { html: md.parse(out + body.slice(from)), toc, sandbox };
}

/* ---------- outside links: can they be shown in a window? ---------- */

const CACHE = at('links.json');
async function checkLinks(urls) {
  let known = {};
  try { known = JSON.parse(fs.readFileSync(CACHE, 'utf8')); } catch {}
  const todo = urls.filter(u => !known[u] || args.includes('--check-links'));
  let failed = 0;
  await Promise.all(todo.map(async u => {
    try {
      const r = await fetch(u, { signal: AbortSignal.timeout(8000), headers: { 'user-agent': 'Mozilla/5.0 (journal-blog link check)' } });
      if (!r.ok) throw new Error(r.status);
      const csp = (r.headers.get('content-security-policy') || '').match(/frame-ancestors([^;]*)/i);
      const frame = !r.headers.get('x-frame-options') && (!csp || /(^|\s)(\*|https:)(\s|$)/.test(csp[1])) && r.url.startsWith('https:');
      const html = /html/.test(r.headers.get('content-type') || '') ? (await r.text()).slice(0, 3e5) : '';
      const text = s => (s || '').replace(/<[^>]*>/g, '').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&quot;/g, '"').replace(/&#x27;|&apos;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
      const meta = n => { const tag = html.match(new RegExp(`<meta[^>]+(?:name|property)=["']${n}["'][^>]*>`, 'i')); return tag && tag[0].match(/content=(["'])([\s\S]*?)\1/i)?.[2]; };
      known[u] = { frame, title: text(meta('og:title') || html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]).slice(0, 160), about: text(meta('og:description') || meta('description')).slice(0, 400) };
    } catch { failed++; }
  }));
  if (todo.length) fs.writeFileSync(CACHE, JSON.stringify(known, null, 2) + '\n');
  if (failed) console.log(`  ${failed} outside link(s) couldn't be checked; their windows will just try to load the page.`);
  return known;
}

/* ---------- pages ---------- */

// The month as it is before scripts run; journal.js then takes over and lets the reader turn it.
// A month drawn by hand, Monday first. `date` is ringed; other entries that month are links.
const calendar = (date, posts, root, cls = '') => {
  const d = day(date), first = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
  const n = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  const name = fmt(first, { month: 'long' }), cells = Array((first.getUTCDay() + 6) % 7).fill('<td></td>');
  for (let k = 1; k <= n; k++) {
    const iso = `${first.toISOString().slice(0, 8)}${String(k).padStart(2, '0')}`, hit = posts.find(p => p.date === iso);
    const label = hit ? `<a href="${root}posts/${hit.slug}.html" aria-label="${k} ${name}: ${esc(hit.title)}">${k}</a>` : k;
    cells.push(iso === date ? `<td class="ringed"><time datetime="${iso}">${label}</time></td>` : `<td>${label}</td>`);
  }
  while (cells.length % 7) cells.push('<td></td>');
  let rows = '';
  for (let k = 0; k < cells.length; k += 7) rows += `<tr>${cells.slice(k, k + 7).join('')}</tr>`;
  return `<table class="calendar ${cls}" data-date="${date}"><caption><span>${name.toLowerCase()}</span> <small>${first.getUTCFullYear()}</small></caption><thead><tr>${[...'MTWTFSS'].map(c => `<th>${c}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table>`;
};
// Roughens the edges of headlines, like ink on newsprint.
const INK = '<svg width="0" height="0" style="position:absolute" aria-hidden="true"><filter id="ink" x="-2%" y="-5%" width="104%" height="110%"><feTurbulence type="fractalNoise" baseFrequency=".06" numOctaves="2" seed="4"/><feDisplacementMap in="SourceGraphic" scale="4" xChannelSelector="R" yChannelSelector="G"/></filter></svg>';

/* ---------- what a page is allowed to do ----------
   Every page carries a list of what it may load and run. Anything else, such as a
   script smuggled in with pasted text, is refused by the browser. `file:` is there
   so the pages also work when opened from disk; it means nothing on the web. */
const HEAD_SCRIPT = `try{document.documentElement.dataset.hand=localStorage.hand||'rough'}catch{}if(window.name==='leaf')document.documentElement.classList.add('in-window')`;
const allowed = code => { // code: some article has a sandbox, which can open in a window on any page
  const python = code ? ' ' + new URL(config.pyodide).origin : '';
  return Object.entries({
    'default-src': `'none'`,
    'script-src': `'self' file: 'sha256-${crypto.createHash('sha256').update(HEAD_SCRIPT).digest('base64')}'${code ? ` 'unsafe-eval'${python}` : ''}`,
    'worker-src': code ? 'blob:' : `'none'`,
    'style-src': `'self' file: 'unsafe-inline'`,
    'font-src': `'self' file: data:`,
    'img-src': `'self' file: data: blob: https:`,
    'media-src': `'self' file: https:`,
    'connect-src': `'self' https://*.wikipedia.org${python}`,
    'frame-src': `'self' file: https: http:`,
    'object-src': `'none'`, 'base-uri': `'none'`, 'form-action': `'none'`,
  }).map(x => x.join(' ')).join('; ');
};
// Things only the web host can say. Netlify and Cloudflare Pages read this file; others ignore it.
const HOST_HEADERS = {
  'Content-Security-Policy': "frame-ancestors 'self'",
  'X-Frame-Options': 'SAMEORIGIN',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
};

/* ---------- pictures ---------- */

// Hidden data such as where a photo was taken is left out of the finished site.
// The picture itself isn't touched. The file in static/img stays as it was.
function withoutHidden(b) {
  if (b.length > 4 && b.readUInt16BE(0) === 0xffd8) return cleanJpeg(b);
  if (b.length > 8 && b.toString('latin1', 1, 4) === 'PNG') {
    const out = [b.subarray(0, 8)];
    for (let i = 8; i + 12 <= b.length;) {
      const end = i + 12 + b.readUInt32BE(i);
      if (end > b.length) return b;
      if (!/^(eXIf|tEXt|iTXt|zTXt|tIME)$/.test(b.toString('latin1', i + 4, i + 8))) out.push(b.subarray(i, end));
      i = end;
    }
    return Buffer.concat(out);
  }
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') {
    const out = [Buffer.from(b.subarray(0, 12))];
    for (let i = 12; i + 8 <= b.length;) {
      const size = b.readUInt32LE(i + 4), end = i + 8 + size + size % 2, name = b.toString('latin1', i, i + 4);
      if (i + 8 + size > b.length) return b;
      if (name !== 'EXIF' && name !== 'XMP ') {
        const part = Buffer.from(b.subarray(i, end));
        if (name === 'VP8X') part[8] &= ~0x0c;
        out.push(part);
      }
      i = end;
    }
    out[0].writeUInt32LE(out.reduce((n, p) => n + p.length, 0) - 8, 4);
    return Buffer.concat(out);
  }
  return b;
}
function cleanJpeg(b) {
  const out = [b.subarray(0, 2)];
  let i = 2, turn = 1;
  while (i + 4 <= b.length && b[i] === 0xff && b[i + 1] !== 0xda) {
    if (b[i + 1] === 0xff) { i++; continue; }
    const kind = b[i + 1], end = i + 2 + b.readUInt16BE(i + 2);
    if (end > b.length) return b;
    if (kind === 0xe1) { try { turn = turnOf(b.subarray(i + 4, end)) || turn; } catch {} }
    else if (kind !== 0xed && kind !== 0xfe) out.push(b.subarray(i, end));
    i = end;
  }
  if (turn !== 1) { // which way up is worth keeping
    const e = Buffer.from('ffe100224578696600004d4d002a00000008000101120003000000010001000000000000', 'hex');
    e[29] = turn; out.splice(1, 0, e);
  }
  // Phones hide a second picture, with its own data, after the end of the first.
  const last = b.indexOf(Buffer.from('ffd9ffd8', 'hex'), i);
  return Buffer.concat([...out, last < 0 ? b.subarray(i) : b.subarray(i, last + 2)]);
}
function turnOf(x) {
  if (x.toString('latin1', 0, 4) !== 'Exif') return 0;
  const t = x.subarray(6), le = t[0] === 0x49, u16 = o => le ? t.readUInt16LE(o) : t.readUInt16BE(o), at0 = le ? t.readUInt32LE(4) : t.readUInt32BE(4);
  for (let k = 0; k < u16(at0); k++) { const o = at0 + 2 + 12 * k; if (u16(o) === 0x112) { const v = u16(o + 8); return v >= 1 && v <= 8 ? v : 0; } }
  return 0;
}

const page = ({ title, about, root, left, right, sandbox, cls, posts, file }) => `<!DOCTYPE html>
<html lang="en" data-root="${root}" data-hand="rough">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${allowed(posts.some(p => p.sandbox))}">
<title>${esc(title)}</title>
<meta name="description" content="${esc(about || config.about)}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="icon" href="${root}img/icon.svg">
<link rel="stylesheet" href="${root}assets/katex.css">
<link rel="stylesheet" href="${root}assets/journal.css">
${config.url ? `<link rel="alternate" type="application/rss+xml" title="${esc(config.title)}" href="${root}rss.xml">\n` : ''}<script>${HEAD_SCRIPT}</script>
</head>
<body class="${cls}"${DEV ? ` data-file="${esc(file)}"` : ''} style="--mark:${[...title].reduce((a, c) => a * 31 + c.charCodeAt(0) >>> 0, 7) % 100}">
${INK}
<div class="binder">
<div class="leaf left">${left}</div>
<div class="rings" aria-hidden="true"></div>
<main class="leaf right">${right}</main>
</div>
<script type="application/json" id="entries">${JSON.stringify(posts.map(p => ({ date: p.date, title: p.title, slug: p.slug }))).replace(/</g, '\\u003c')}</script>
<script src="${root}assets/journal.js"></script>
<script src="${root}assets/pen.js"></script>
${sandbox ? `<script src="${root}assets/sandbox.js" data-python="${esc(config.pyodide)}"></script>` : ''}${DEV ? `<link rel="stylesheet" href="${root}assets/edit.css"><script src="${root}assets/shrink.js"></script><script src="${root}assets/edit.js"></script>` : ''}
</body>
</html>
`;

// The biro is drawn into the page itself so that light can run along it. Its picture is static/img/pen.svg.
const penHTML = () => {
  const art = fs.readFileSync(at('static/img/pen.svg'), 'utf8').replace(/<metadata[\s\S]*?<\/metadata>/g, '').replace(/^[\s\S]*?(?=<svg)/, '')
    .replace(/id="(\w+)"/g, 'id="pen-$1"').replace(/url\(#(\w+)\)/g, 'url(#pen-$1)')
    .replace('<defs>', '<defs><clipPath id="pen-shape"><path d="M3 18h12l28-7h460q8 4 8 11t-8 11H43l-28-7H3z"/></clipPath><linearGradient id="pen-light"><stop stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".95"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>')
    .replace(/<\/svg>\s*$/, '<g clip-path="url(#pen-shape)"><path class="glint" d="M-90 0h70l-24 42h-70z" fill="url(#pen-light)"/></g></svg>');
  return `<button class="pen" type="button" aria-label="Pen: write on the page" aria-pressed="false">${art}</button>`;
};
const handSwitch = `<label class="hand">Lettering <select id="hand"><option value="rough">Rough capitals</option><option value="scrawl">Quick scrawl</option><option value="marker">Felt pen</option><option value="neat">Neat</option><option value="typed">Typed</option></select></label>`;

function postPage(p, posts) {
  const i = posts.indexOf(p), newer = posts[i - 1], older = posts[i + 1];
  const showToc = p.toc !== 'false' && p.headings.length > 1;
  const left = `<a class="home" href="../index.html">${esc(config.title)}</a>
<div class="side">
${showToc ? `<nav class="toc" aria-label="Contents"><details open><summary>Contents</summary><ol>${p.headings.map(h => `<li class="d${h.depth}"><a href="#${h.id}">${esc(h.text)}</a></li>`).join('')}</ol></details></nav>` : ''}
${handSwitch}
${penHTML()}
</div>`;
  const right = `<header class="opening"><h1>${esc(p.title)}</h1>${calendar(p.date, posts, '../')}${p.description ? `<p class="subtitle">${esc(p.description)}</p>` : ''}</header>
<article class="prose">
${p.image ? picture({ src: p.image, alt: p.imageAlt, caption: p.imageCaption, options: pictureOptions(p.imageStyle, p.slug, 'right'), root: '../', cls: 'cover', edit: DEV }) : ''}
${p.html}</article>
<nav class="turn">${older ? `<a rel="prev" href="${older.slug}.html"><small>Turn back</small>${esc(older.title)}</a>` : '<span></span>'}${newer ? `<a rel="next" href="${newer.slug}.html"><small>Turn over</small>${esc(newer.title)}</a>` : ''}</nav>`;
  return page({ title: `${p.title}, ${config.title}`, about: p.description, root: '../', left, right, sandbox: p.sandbox, cls: 'entry', posts, file: p.slug + '.md' });
}

// The front page is the journal's index: home.md on top, then lists made from the entries.
//   topic: Name      files an entry under that heading
//   notable: true    also lists it under Notable
// home.md may open with a --- block, which the writing desk fills in.
//   title, about         the journal's name and the line under it, in place of those in site.config.mjs ("about: -" for no line)
// and its picture, which is the newest entry's unless it says
//   image: name.jpg      a picture of its own      image: none    no picture
//   imageFrom: croatoan  that entry's picture      imageStyle, imageCaption, imageAlt as in an entry
const HOME_HEAD = /^---\n(?:(?:title|about|image\w*):.*\n)*---(?:\n|$)/;
const given = { title: config.title, about: config.about };
function nameJournal() {
  const { title, about } = readHome().front;
  config.title = title || given.title;
  config.about = about === '-' ? '' : about || given.about;
}
function readHome() {
  const text = fs.existsSync(at('home.md')) ? fs.readFileSync(at('home.md'), 'utf8').replace(/\r\n/g, '\n') : '';
  const head = (text.match(HOME_HEAD) || [''])[0];
  return { front: homeFront(head), body: text.slice(head.length) };
}
const homeFront = head => Object.fromEntries([...head.matchAll(/^(title|about|image\w*):[ \t]*(.*)$/gm)].filter(m => m[2]).map(m => [m[1], m[2].replace(/^(['"])(.*)\1$/, '$2')]));
function homePicture(front, posts) {
  if (front.image === 'none') return '';
  const options = pictureOptions(front.imageStyle, 'home', 'right'), common = { options, root: '', cls: 'cover', edit: DEV };
  if (front.image) return picture({ ...common, src: front.image, alt: front.imageAlt, caption: front.imageCaption });
  const p = posts.find(p => p.image && p.slug === front.imageFrom) || posts.find(p => p.image);
  if (!p) return '';
  return picture({ ...common, src: p.image, alt: front.imageAlt || p.title, caption: front.imageCaption || `${p.title}, ${fmt(day(p.date), { day: 'numeric', month: 'long' })}`, link: `posts/${p.slug}.html` });
}
function homePage(posts, links) {
  const { front, body: src } = readHome();
  const made = render(src, 'home', links, { root: '', dev: DEV }), [intro, ...own] = made.html.split(/(?=<h2 )/);
  const d = posts.length ? posts[0].date : new Date().toISOString().slice(0, 10);
  const row = p => `<li class="row"><a href="posts/${p.slug}.html">${esc(p.title)}</a><i></i><time datetime="${p.date}">${fmt(day(p.date), p.date.slice(0, 4) === d.slice(0, 4) ? { day: 'numeric', month: 'short' } : { month: 'short', year: 'numeric' })}</time></li>`;
  const heads = [], list = (name, items) => {
    if (!items.length) return '';
    const id = slugify(name);
    heads.push({ id, text: name });
    return `<section><h2 id="${id}">${esc(name)}</h2><ul>${items.map(row).join('')}</ul></section>`;
  };
  const topics = [...new Set([...(config.topics || []), ...posts.map(p => p.topic || 'Loose pages')])];
  const index = [list('Newest', posts.slice(0, 5)), list('Notable', posts.filter(p => p.notable === 'true')),
    ...topics.map(t => list(t, posts.filter(p => (p.topic || 'Loose pages') === t))), ...own.map(h => `<section>${h}</section>`)].join('\n');
  heads.push(...made.toc.filter(h => h.depth === 2));
  const left = `<nav class="toc" aria-label="Index"><details open><summary>Index</summary><ol>${heads.map(h => `<li><a href="#${h.id}">${esc(h.text)}</a></li>`).join('')}</ol></details></nav>
${posts.length ? `<a class="random" href="posts/${posts[0].slug}.html">Open at a random page</a>` : ''}
${handSwitch}
${penHTML()}`;
  const right = `<header class="opening"><h1>${esc(config.title)}</h1>${calendar(d, posts, '')}${config.about ? `<p class="subtitle">${esc(config.about)}</p>` : ''}</header>
<div class="prose">
${homePicture(front, posts)}
${intro}
<div class="index">
${index || '<p>No entries yet. Run <code>npm run new "My first entry"</code> to start one.</p>'}
</div>
</div>`;
  return page({ title: config.title, root: '', left, right, cls: 'entry front', posts, file: 'home.md' });
}

const rss = posts => `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>${esc(config.title)}</title><link>${config.url}</link><description>${esc(config.about)}</description>
${posts.map(p => `<item><title>${esc(p.title)}</title><link>${config.url}/posts/${p.slug}.html</link><guid>${config.url}/posts/${p.slug}.html</guid><pubDate>${day(p.date).toUTCString()}</pubDate><description>${esc(p.description || '')}</description></item>`).join('\n')}
</channel></rss>`;

/* ---------- build ---------- */

// The Markdown library adds a line about reporting bugs to it, which is no help to a writer.
const plainly = e => e.message.replace(/\nPlease report this to [^\n]*/g, '');

async function build() {
  const t0 = Date.now();
  nameJournal();
  const raw = fs.readdirSync(at('posts')).filter(f => f.endsWith('.md')).map(f => ({ f, ...frontMatter(fs.readFileSync(at('posts', f), 'utf8'), f) }))
    .filter(p => DEV || p.data.draft !== 'true');
  const urls = new Set();
  const front = readHome().body;
  for (const body of [front, ...raw.map(p => p.body)]) for (const m of body.matchAll(/\]\((https?:\/\/(?:[^\s()]|\([^\s()]*\))+)\)/g)) if (!/\.wikipedia\.org\/wiki\//.test(m[1])) urls.add(m[1]);
  // While writing, use what is already known: half-typed addresses aren't worth a visit.
  const links = DEV ? JSON.parse(fs.existsSync(CACHE) ? fs.readFileSync(CACHE, 'utf8') : '{}') : await checkLinks([...urls]);
  const posts = raw.map(p => {
    const slug = p.f.replace(/\.md$/, ''), r = render(p.body, slug, links, { dev: DEV });
    return { ...p.data, slug, html: r.html, headings: r.toc, sandbox: r.sandbox };
  }).sort((a, b) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title));

  // The preview is written over in place, so a page is never missing while it is being looked at.
  if (!DEV) fs.rmSync(OUT, { recursive: true, force: true });
  else if (fs.existsSync(path.join(OUT, 'posts'))) for (const f of fs.readdirSync(path.join(OUT, 'posts'))) if (!posts.some(p => p.slug + '.html' === f)) fs.rmSync(path.join(OUT, 'posts', f));
  fs.mkdirSync(path.join(OUT, 'assets/fonts'), { recursive: true });
  fs.mkdirSync(path.join(OUT, 'posts'), { recursive: true });
  fs.cpSync(at('static'), OUT, { recursive: true });
  if (!DEV) {
    // Only pictures the finished site shows: one that is just in a draft, or was tried and dropped, stays at home.
    const seen = [fs.existsSync(at('home.md')) ? fs.readFileSync(at('home.md'), 'utf8') : '', ...raw.map(p => fs.readFileSync(at('posts', p.f), 'utf8')), fs.readFileSync(at('src/journal.css'), 'utf8')].join('\n').toLowerCase();
    const left = [];
    for (const f of fs.readdirSync(path.join(OUT, 'img'))) {
      const full = path.join(OUT, 'img', f);
      if (FURNITURE.has(f) || !/\.(png|jpe?g|webp|gif)$/i.test(f)) continue;
      if (![f, encodeURI(f), encodeURIComponent(f)].some(n => seen.includes(n.toLowerCase()))) { fs.rmSync(full); left.push(f); }
      else { const b = fs.readFileSync(full), c = withoutHidden(b); if (c.length !== b.length) fs.writeFileSync(full, c); }
    }
    if (left.length) console.log(`Left out, as no finished article uses them: ${left.join(', ')}`);
    fs.writeFileSync(path.join(OUT, '_headers'), '/*\n' + Object.entries(HOST_HEADERS).map(h => `  ${h.join(': ')}\n`).join(''));
  }
  // Browsers won't load mask pictures for a page opened from disk, so the paper's edges go inside the stylesheet.
  fs.writeFileSync(path.join(OUT, 'assets/journal.css'), fs.readFileSync(at('src/journal.css'), 'utf8')
    .replace(/url\(\.\.\/img\/(edge-\w+\.png)\)/g, (_, f) => `url(data:image/png;base64,${fs.readFileSync(at('src/paper', f), 'base64')})`));
  for (const f of ['journal.js', 'pen.js']) fs.copyFileSync(at('src', f), path.join(OUT, 'assets', f));
  for (const [f, w, s] of [['patrick-hand-sc', 400, 'normal'], ['walter-turncoat', 400, 'normal'], ['libre-caslon-condensed', 700, 'normal'], ['homemade-apple', 400, 'normal'], ['mynerve', 400, 'normal'], ['covered-by-your-grace', 400, 'normal'], ['reenie-beanie', 400, 'normal'], ['rock-salt', 400, 'normal'], ['jost', 400, 'normal'], ['courier-prime', 400, 'normal'], ['courier-prime', 700, 'normal']]) {
    const n = `${f}-latin-${w}-${s}.woff2`;
    fs.copyFileSync(at('node_modules/@fontsource', f, 'files', n), path.join(OUT, 'assets/fonts', n));
  }
  // Fonts kept in the project itself: put a .woff2 in src/fonts and name it at the top of journal.css.
  for (const f of fs.readdirSync(at('src/fonts'))) if (f.endsWith('.woff2')) fs.copyFileSync(at('src/fonts', f), path.join(OUT, 'assets/fonts', f));
  const kx = at('node_modules/katex/dist');
  fs.mkdirSync(path.join(OUT, 'assets/fonts/katex'), { recursive: true });
  for (const f of fs.readdirSync(path.join(kx, 'fonts'))) if (f.endsWith('.woff2')) fs.copyFileSync(path.join(kx, 'fonts', f), path.join(OUT, 'assets/fonts/katex', f));
  fs.writeFileSync(path.join(OUT, 'assets/katex.css'), fs.readFileSync(path.join(kx, 'katex.min.css'), 'utf8')
    .replace(/,url\([^)]*\.(?:woff|ttf)\) format\("[^"]*"\)/g, '').replaceAll('url(fonts/', 'url(fonts/katex/'));
  if (DEV) for (const f of ['edit.js', 'edit.css', 'admin.css', 'shrink.js']) fs.copyFileSync(at('src', f), path.join(OUT, 'assets', f));
  if (DEV) { fs.mkdirSync(path.join(OUT, 'admin'), { recursive: true }); fs.copyFileSync(at('src/admin.html'), path.join(OUT, 'admin/index.html')); }
  if (DEV) await esbuild.build({ entryPoints: [at('src/admin.js')], bundle: true, minify: true, format: 'iife', outfile: path.join(OUT, 'assets/admin.js'), logLevel: 'error' });
  await esbuild.build({ entryPoints: [at('src/sandbox.js')], bundle: true, minify: true, format: 'iife', outfile: path.join(OUT, 'assets/sandbox.js'), logLevel: 'error' });
  for (const p of posts) fs.writeFileSync(path.join(OUT, 'posts', p.slug + '.html'), postPage(p, posts));
  fs.writeFileSync(path.join(OUT, 'index.html'), homePage(posts, links));
  if (config.url) fs.writeFileSync(path.join(OUT, 'rss.xml'), rss(posts));
  if (!DEV) console.log(`Built ${posts.length} entries into site/ in ${Date.now() - t0} ms`);
}

/* ---------- the picture editor's side of things (npm run dev only) ---------- */

// Where each block of an entry starts, so a picture can be put between two of them.
function blockStarts(body, name) {
  const starts = [], hidden = new Set(['space', 'def', 'footnote', 'footnotes']);
  let pos = 0;
  for (const t of render(body, name, {}, { tokensOnly: true })) {
    if (!t.raw || t.type === 'footnotes') continue; // that one is made up by the footnote plugin
    const at = body.indexOf(t.raw, pos);
    if (at < 0 || body.slice(pos, at).trim()) return null; // only blank lines may be skipped
    pos = at;
    if (name === 'home.md' && t.type === 'heading' && t.depth === 2) return Object.assign(starts, { end: pos }); // the lists below belong to the index
    if (!hidden.has(t.type)) starts.push(pos);
    pos += t.raw.length;
  }
  return Object.assign(starts, { end: pos });
}
function insertBlock(body, text, before, expected, name) {
  const s = blockStarts(body, name);
  if (!s || s.length !== expected) throw new Error("The page is out of step with the file. Reload the page and try again.");
  const i = before < s.length ? s[before] : s.end;
  return body.slice(0, i).replace(/\n*$/, i ? '\n\n' : '') + text + '\n\n' + body.slice(i).replace(/^\n+/, '');
}
const FURNITURE = new Set(['leather.jpg', 'worn.webp', 'ring.webp', 'ghost.webp', 'corner-left.webp', 'corner-right.webp', 'grime-left.webp', 'grime-right.webp', 'grime-top.webp', 'grime-bottom.webp', 'pen.svg', 'icon.svg']);
const isPost = f => typeof f === 'string' && f.endsWith('.md') && fs.readdirSync(at('posts')).includes(f);
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
function fileFor(name) {
  if (name === 'home.md') return at('home.md');
  if (!isPost(name)) fail(404, 'No such article.');
  return at('posts', name);
}
// The --- block and the text under it, always with plain line endings.
function split(full, name) {
  const raw = fs.existsSync(full) ? fs.readFileSync(full, 'utf8') : '', text = raw.replace(/\r\n/g, '\n');
  const head = (text.match(name === 'home.md' ? HOME_HEAD : /^---\n[\s\S]*?\n---(?:\n|$)/) || [''])[0];
  return { head, body: text.slice(head.length), crlf: raw.includes('\r\n'), rev: crypto.createHash('sha1').update(raw).digest('hex') };
}
function store(full, text, crlf) {
  const tmp = full + '.tmp'; // written beside it, then swapped in, so a crash can't leave half an article
  fs.writeFileSync(tmp, crlf ? text.replace(/\n/g, '\r\n') : text);
  fs.renameSync(tmp, full);
}
function savePicture(name, type, data) {
  const ext = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif' }[type];
  if (!ext) throw new Error('Use a JPG, PNG, WebP or GIF.');
  const stem = slugify(path.parse(String(name)).name).slice(0, 60);
  let file = stem + ext;
  for (let i = 2; fs.existsSync(at('static/img', file)); i++) file = `${stem}-${i}${ext}`;
  fs.writeFileSync(at('static/img', file), data);
  return file;
}
const FIELDS = ['title', 'about', 'date', 'topic', 'notable', 'description', 'image', 'imageFrom', 'imageStyle', 'imageAlt', 'imageCaption', 'toc', 'draft'];
function setFront(head, front) {
  const lines = head ? head.replace(/^---\n/, '').replace(/\n?---\n?$/, '').split('\n') : [];
  for (const k of FIELDS) {
    if (!(k in front)) continue;
    let v = String(front[k] ?? '').replace(/\s+/g, ' ').trim();
    if (/^(['"]).*\1$/.test(v)) v = `"${v}"`; // reading strips one pair of quotes
    const i = lines.findIndex(l => l.startsWith(k + ':'));
    if (!v) { if (i >= 0) lines.splice(i, 1); }
    else if (i >= 0) lines[i] = `${k}: ${v}`;
    else lines.push(`${k}: ${v}`);
  }
  const kept = lines.filter(l => l.trim());
  return kept.length ? `---\n${kept.join('\n')}\n---\n` : '';
}
const newPost = (title, date, body = '') => {
  const file = slugify(title).slice(0, 80) + '.md';
  if (fs.existsSync(at('posts', file))) throw new Error('There is already an article with that name.');
  store(at('posts', file), setFront('', { title, date, draft: 'true' }) + '\n' + body);
  return file;
};

// What the writing desk asks for.
async function adminRequest(name, url, job, q, data) {
  if (name === 'list') {
    const entries = fs.readdirSync(at('posts')).filter(f => f.endsWith('.md')).map(f => {
      let d = {};
      try { d = frontMatter(fs.readFileSync(at('posts', f), 'utf8'), f).data; } catch {}
      return { file: f, title: d.title || f, date: d.date || '1970-01-01', topic: d.topic || '', draft: d.draft === 'true', image: d.image || '' };
    }).sort((a, b) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title));
    const pictures = fs.readdirSync(at('static/img')).filter(f => /\.(png|jpe?g|webp|gif)$/i.test(f) && !FURNITURE.has(f))
      .map(f => [f, fs.statSync(at('static/img', f)).mtimeMs]).sort((a, b) => b[1] - a[1]).map(x => x[0]);
    return { entries, pictures, topics: [...new Set([...(config.topics || []), ...entries.map(e => e.topic).filter(Boolean)])] };
  }
  if (name === 'entry') {
    const file = url.searchParams.get('file'), s = split(fileFor(file), file);
    let front = {};
    if (file === 'home.md') { front = homeFront(s.head); front.title ||= given.title; front.about = front.about === '-' ? '' : front.about || given.about; }
    else try { front = frontMatter(s.head, file).data; } catch {}
    return { front, body: s.body.replace(/^\n+/, ''), rev: s.rev };
  }
  if (name === 'save') {
    const full = fileFor(job.file), s = split(full, job.file), home = job.file === 'home.md';
    if (s.rev !== job.rev && !job.force) fail(409, 'This article was changed somewhere else.');
    if (!home && (!String(job.front.title || '').trim() || !/^\d{4}-\d\d-\d\d$/.test(job.front.date))) fail(400, 'It needs a title and a date.');
    const body = String(job.body).replace(/\r\n/g, '\n').replace(/\s*$/, '\n');
    let front = job.front;
    if (home) {
      front = Object.fromEntries(FIELDS.filter(k => k.startsWith('image')).map(k => [k, job.front?.[k] ?? '']));
      const title = String(job.front?.title ?? '').trim(), about = String(job.front?.about ?? '').trim();
      if (!title) fail(400, 'The journal needs a name.');
      front.title = title === given.title ? '' : title;
      front.about = about === given.about ? '' : about || '-';
    }
    const top = setFront(s.head, front);
    store(full, top ? top + '\n' + body : body, s.crlf);
    return { rev: split(full, job.file).rev };
  }
  if (name === 'new') return { file: newPost(String(job.title).replace(/\s+/g, ' ').trim(), /^\d{4}-\d\d-\d\d$/.test(job.date) ? job.date : new Date().toISOString().slice(0, 10)) };
  if (name === 'delete') { // moved aside, not destroyed
    if (!isPost(job.file)) fail(404, 'No such article.');
    fs.mkdirSync(at('trash'), { recursive: true });
    const kept = `${Date.now()}-${job.file}`;
    fs.renameSync(at('posts', job.file), at('trash', kept));
    return { kept };
  }
  if (name === 'restore') {
    if (!fs.existsSync(at('trash')) || !fs.readdirSync(at('trash')).includes(job.kept) || job.kept.replace(/^\d+-/, '') !== job.file) fail(404, 'It is no longer in the trash folder.');
    if (fs.existsSync(at('posts', job.file))) fail(400, 'There is already an article with that name.');
    fs.renameSync(at('trash', job.kept), at('posts', job.file));
    return {};
  }
  if (name === 'picture') return { name: savePicture(url.searchParams.get('name'), q.headers['content-type'], data) };
  if (name === 'build') {
    await new Promise((ok, no) => execFile(process.execPath, [fileURLToPath(import.meta.url)], { cwd: HERE }, (e, out, err) => e ? no(new Error(err.trim() || 'The build failed.')) : ok()));
    const { entries } = await adminRequest('list'), drafts = entries.filter(e => e.draft).length;
    return { live: entries.length - drafts, drafts, folder: at('site') };
  }
  fail(404, 'Unknown request.');
}

const OURS = /^(localhost|127\.0\.0\.1):4000$/;
async function editorRequest(q, r, listeners) {
  // Only this machine (checked before this) and only pages served from here.
  const host = q.headers.host || '';
  const url = new URL(q.url, 'http://' + host);
  if (url.pathname === '/__live') {
    r.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' }).write(`event: hello\ndata: ${process.pid}\n\n`); // open pages reload when this number changes
    listeners.add(r); q.on('close', () => listeners.delete(r));
    if (listeners.trouble) r.write(listeners.trouble);
    return;
  }
  const desk = url.pathname.match(/^\/__admin\/(\w+)$/)?.[1], json = o => r.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(o));
  if (q.method === 'GET' && (desk === 'list' || desk === 'entry')) return json(await adminRequest(desk, url));
  if (q.method !== 'POST' || q.headers.origin !== 'http://' + host) throw new Error('Not allowed.');
  const parts = []; let size = 0;
  for await (const c of q) { size += c.length; if (size > 4e7) throw new Error('That file is over 40 MB.'); parts.push(c); }
  const data = Buffer.concat(parts);
  if (desk) {
    const answer = await adminRequest(desk, url, desk === 'picture' ? null : JSON.parse(data), q, data);
    if (desk === 'new' || desk === 'restore') await listeners.rebuild(); // so its page is there to show
    else if (desk !== 'build') listeners.again();
    return json(answer);
  }
  const job = url.pathname === '/__upload' ? Object.fromEntries(url.searchParams) : JSON.parse(data);
  const full = job.file === 'home.md' ? at('home.md') : fs.readdirSync(at('posts')).includes(job.file) && job.file.endsWith('.md') ? at('posts', job.file) : null;
  if (!full) throw new Error('No such entry.');
  const raw = fs.readFileSync(full, 'utf8'), crlf = raw.includes('\r\n'), text = raw.replace(/\r\n/g, '\n');
  const head = split(full, job.file).head;
  let top = head, body = text.slice(head.length);
  if (url.pathname === '/__upload') {
    blockStarts(body, job.file)?.length === +job.blocks || fail(400, 'The page is out of step with the file. Reload the page and try again.');
    body = insertBlock(body, `![](${savePicture(job.name, q.headers['content-type'], data)}){line 45%}`, +job.before, +job.blocks, job.file);
  } else {
    const o = pictureOptions(writeOptions(job.opts), job.file), set = writeOptions(o); // checked on the way through
    if (job.n === 0) {
      top = setFront(top, { imageStyle: set });
    } else {
      const p = findPictures(body)[job.n - 1];
      if (!p) throw new Error('That picture is no longer in the file. Reload the page.');
      const now = p.raw.replace(/\{[^}\n]*\}$/, '') + `{${set}}`;
      if (job.before == null) body = body.slice(0, p.start) + now + body.slice(p.end);
      else {
        const without = body.slice(0, p.start).replace(/\n*$/, '\n\n') + body.slice(p.end).replace(/^\n+/, '');
        body = insertBlock(without.replace(/^\n+/, '\n'), now, job.before, job.blocks, job.file);
      }
    }
  }
  const next = top + body;
  store(full, next, crlf);
  listeners.again();
  r.writeHead(200).end('ok');
}

function serve() {
  const types = { html: 'text/html; charset=utf-8', css: 'text/css', js: 'text/javascript', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', woff2: 'font/woff2', xml: 'application/xml' };
  const listeners = new Set();
  const server = http.createServer(async (q, r) => {
    // Other websites open in the same browser may not show, read or reuse anything from here.
    for (const [k, v] of Object.entries(HOST_HEADERS)) r.setHeader(k, v);
    r.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    if (!OURS.test(q.headers.host || '')) { r.writeHead(403, { 'content-type': 'text/plain' }).end('Open the site at http://localhost:4000'); return; }
    if (q.url.startsWith('/__')) {
      try { return await editorRequest(q, r, listeners); }
      catch (e) { r.writeHead(e.status || 400, { 'content-type': 'text/plain; charset=utf-8' }).end(e.message); return; }
    }
    let f;
    try { f = path.join(OUT, decodeURIComponent(new URL(q.url, 'http://x').pathname)); } catch { r.writeHead(400).end(); return; }
    if (f.includes('\0')) { r.writeHead(400).end(); return; }
    if (f !== OUT && !f.startsWith(OUT + path.sep)) { r.writeHead(403).end(); return; }
    if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
    fs.readFile(f, (e, b) => e ? r.writeHead(404).end('Not found') : r.writeHead(200, { 'content-type': types[path.extname(f).slice(1)] || 'application/octet-stream', 'cache-control': 'no-store' }).end(b));
  });
  server.on('error', e => { console.error(e.code === 'EADDRINUSE' ? 'It is already running. Open http://localhost:4000/admin, or close the other window first.' : e.message); process.exit(1); });
  server.listen(4000, '127.0.0.1', () => {
    console.log('Writing desk: http://localhost:4000/admin\nYour site:    http://localhost:4000\nLeave this window open while you write. Ctrl+C stops it.');
    if (!args.includes('--open')) return;
    const u = 'http://localhost:4000/admin', [cmd, a] = { win32: ['cmd', ['/c', 'start', '', u]], darwin: ['open', [u]] }[process.platform] || ['xdg-open', [u]];
    spawn(cmd, a, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
  });
  let timer, busy = Promise.resolve();
  const rebuild = () => busy = busy.then(build).then(() => { listeners.trouble = ''; for (const l of listeners) l.write('data: built\n\n'); }).catch(e => {
    console.error(plainly(e));
    listeners.trouble = `event: trouble\ndata: ${JSON.stringify(plainly(e))}\n\n`;
    for (const l of listeners) l.write(listeners.trouble);
  });
  const again = () => { clearTimeout(timer); timer = setTimeout(rebuild, 150); };
  listeners.again = again; listeners.rebuild = rebuild;
  // One folder at a time: watching whole trees loses files that are replaced rather than rewritten.
  for (const d of ['posts', 'src', 'static', 'static/img']) fs.watch(at(d), again);
  let own;
  fs.watch(HERE, (_, f) => {
    if (f === 'home.md') again();
    // New code or settings: stop, and let the keeper below start afresh.
    if (f === 'build.mjs' || f === 'site.config.mjs') { clearTimeout(own); own = setTimeout(() => busy.then(() => process.exit(RESTART)), 700); }
  });
}

// While serving, a small keeper process stays put and starts the real one again after an update.
const RESTART = 75;
function keeper(first) {
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), ...args.filter(a => first || a !== '--open')], { stdio: 'inherit', env: { ...process.env, JOURNAL_KEPT: '1' } });
  const stop = () => child.kill();
  process.once('SIGTERM', stop); process.once('SIGINT', stop);
  child.on('exit', code => {
    process.off('SIGTERM', stop); process.off('SIGINT', stop);
    if (code !== RESTART) process.exit(code ?? 0);
    console.log('The project was updated. Starting again.');
    keeper(false);
  });
}

if (args[0] === '--new') {
  const title = args.slice(1).join(' ').trim();
  if (!title) { console.error('Give it a title: npm run new "My title"'); process.exit(1); }
  const n = new Date(), iso = `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
  try { console.log('Created posts/' + newPost(title, iso, 'Start writing here.\n')); } catch (e) { console.error(e.message); process.exit(1); }
} else if (DEV && !process.env.JOURNAL_KEPT) {
  keeper(true);
} else {
  try { await build(); } catch (e) { console.error(plainly(e)); if (!args.includes('--serve')) process.exit(1); }
  if (args.includes('--serve')) serve();
}
