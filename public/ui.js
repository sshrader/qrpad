// Small helpers the pages share.
export const $ = (id) => document.getElementById(id);
export const el = (tag, text, cls) => { const e = document.createElement(tag); e.textContent = text ?? ''; if (cls) e.className = cls; return e; };
export const ticker = (s) => '$' + String(s).replace(/^\$/, '');
export const short = (a) => a.slice(0, 4) + '...' + a.slice(-4);
export const isAddress = (a) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a);
export function sprite(src, alt, cls = 'sprite') {
  const img = el('img', '', cls);
  img.src = src; img.alt = alt || ''; img.loading = 'lazy';
  return img;
}
export function link(text, href, cls) {
  const a = el('a', text, cls);
  a.href = href;
  if (/^https:/.test(href)) { a.target = '_blank'; a.rel = 'noopener'; }
  return a;
}
export function copyButton(value, label = 'Copy CA') {
  const b = el('button', label);
  b.type = 'button';
  b.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(value); b.textContent = 'Copied'; } catch (e) { b.textContent = 'Copy failed'; }
    setTimeout(() => { b.textContent = label; }, 1500);
  });
  return b;
}
