// QRPad's coin pictures. A coin's picture is a QR code of its own link, drawn as a round coin with a small emblem in the
// middle. It is bundled into dist/art.mjs, which the server and the browser both load, so the same address always draws the
// same picture on either side and nothing is stored.
import QRCode from 'qrcode/lib/core/qrcode.js';

const hash = (s) => { let h = 2166136261; for (const ch of String(s)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };

export const THEMES = [
  { name: 'Gold', ink: '#14161c', paper: '#f7ecc9', gold: '#f2b84b', accent: '#b9771c', hi: '#ffe08a' },
  { name: 'Ice', ink: '#0f2a3a', paper: '#e9f4f8', gold: '#59d8ff', accent: '#2a7fa8', hi: '#b9ecff' },
  { name: 'Violet', ink: '#2a1240', paper: '#f3eafb', gold: '#c58bff', accent: '#7a3fc0', hi: '#e6ccff' },
  { name: 'Jade', ink: '#0d2b22', paper: '#e8f6ef', gold: '#4fd69c', accent: '#1f8a5f', hi: '#b6f2d6' },
  { name: 'Ember', ink: '#2e1210', paper: '#fbeae6', gold: '#ff7a5c', accent: '#c2412a', hi: '#ffc2b3' },
  { name: 'Mono', ink: '#111111', paper: '#f4f4f4', gold: '#9aa0aa', accent: '#4b515c', hi: '#d5d9e0' },
  // Newer ones go on the end, because a coin remembers its colors by number.
  { name: 'Neon', ink: '#0a1400', paper: '#f1ffd0', gold: '#c6ff00', accent: '#4f8f00', hi: '#f4ff9a' },
  { name: 'Sunset', ink: '#3b0d2f', paper: '#fff0e3', gold: '#ff7a45', accent: '#d6246e', hi: '#ffd27a' },
  { name: 'Sakura', ink: '#4a1230', paper: '#fff0f6', gold: '#ff8fc0', accent: '#c2306e', hi: '#ffd1e6' },
  { name: 'Aqua', ink: '#06323a', paper: '#e0fbff', gold: '#2de2d0', accent: '#0b7f9c', hi: '#b8fff5' },
  { name: 'Cyber', ink: '#16003f', paper: '#eceaff', gold: '#ff3df2', accent: '#3d5bff', hi: '#40f0ff' },
  { name: 'Chrome', ink: '#101214', paper: '#eef1f4', gold: '#b8c0cc', accent: '#5b6573', hi: '#ffffff' }
];
export const EMBLEMS = ['bolt', 'star', 'crown', 'diamond', 'moon', 'flame'];
const PLAIN = EMBLEMS.filter((e) => e !== 'crown');   // crowns are for the creator

const f = (n) => Math.round(n * 100) / 100;
// Each emblem is drawn in a box from -1 to 1 around (cx, cy), r = half its width.
function emblem(kind, cx, cy, r, fill, ink) {
  const pts = (list) => 'M' + list.map(([x, y]) => `${f(cx + x * r)} ${f(cy + y * r)}`).join('L') + 'Z';
  let d;
  if (kind === 'bolt') d = pts([[0.15, -0.65], [-0.4, 0.1], [-0.03, 0.1], [-0.15, 0.65], [0.42, -0.12], [0.05, -0.12]]);
  else if (kind === 'crown') d = pts([[-0.6, 0.4], [-0.6, -0.3], [-0.3, 0], [0, -0.5], [0.3, 0], [0.6, -0.3], [0.6, 0.4]]);
  else if (kind === 'diamond') d = pts([[0, -0.68], [0.55, -0.12], [0, 0.68], [-0.55, -0.12]]);
  else if (kind === 'moon') d = `M${f(cx + r * 0.2)} ${f(cy - r * 0.62)}A${f(r * 0.62)} ${f(r * 0.62)} 0 1 0 ${f(cx + r * 0.2)} ${f(cy + r * 0.62)}A${f(r * 0.46)} ${f(r * 0.46)} 0 1 1 ${f(cx + r * 0.2)} ${f(cy - r * 0.62)}Z`;
  else if (kind === 'flame') d = `M${f(cx)} ${f(cy - r * 0.7)}C${f(cx + r * 0.32)} ${f(cy - r * 0.32)} ${f(cx + r * 0.52)} ${f(cy)} ${f(cx + r * 0.42)} ${f(cy + r * 0.32)}C${f(cx + r * 0.36)} ${f(cy + r * 0.54)} ${f(cx + r * 0.2)} ${f(cy + r * 0.68)} ${f(cx)} ${f(cy + r * 0.68)}C${f(cx - r * 0.26)} ${f(cy + r * 0.68)} ${f(cx - r * 0.44)} ${f(cy + r * 0.5)} ${f(cx - r * 0.42)} ${f(cy + r * 0.22)}C${f(cx - r * 0.4)} ${f(cy - r * 0.02)} ${f(cx - r * 0.2)} ${f(cy - r * 0.1)} ${f(cx - r * 0.16)} ${f(cy - r * 0.38)}C${f(cx - r * 0.05)} ${f(cy - r * 0.27)} ${f(cx)} ${f(cy - r * 0.42)} ${f(cx)} ${f(cy - r * 0.7)}Z`;
  else d = pts(Array.from({ length: 10 }, (_, i) => { const a = -Math.PI / 2 + i * Math.PI / 5, k = i % 2 ? 0.28 : 0.68; return [Math.cos(a) * k, Math.sin(a) * k + 0.04]; }));
  return `<path d="${d}" fill="${fill}" stroke="${ink}" stroke-width="${f(r * 0.07)}" stroke-linejoin="round"/>`;
}

// The modules of a QR code. Level M can lose 15% and still scan, enough for a small emblem. Fewer modules means bigger ones, which is what makes a phone read it from a screen.
function matrix(text, level) {
  const q = QRCode.create(text, { errorCorrectionLevel: level });
  const n = q.modules.size, data = q.modules.data;
  return { n, at: (x, y) => x >= 0 && y >= 0 && x < n && y < n && !!data[y * n + x] };
}
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const theme = (t) => (typeof t === 'number' ? THEMES[t % THEMES.length] : t) || THEMES[0];
const defs = (t) => `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${t.hi}"/><stop offset=".6" stop-color="${t.gold}"/><stop offset="1" stop-color="${t.accent}"/></linearGradient></defs>`;

// What a launcher picks by default, from the coin's name and ticker.
export function defaults(name, symbol) {
  const h = hash(`${name}|${symbol}`);
  return { theme: h % THEMES.length, emblem: PLAIN[(h >>> 8) % PLAIN.length] };
}

// The launch picture: a large coin with rounded modules. The three corner marks stay square, because some scanners drop rounded ones. `url` is what the code opens.
export function coinSvg(url, opts = {}) {
  const t = theme(opts.theme), { n, at } = matrix(url, 'M');
  // The code stays well inside the paper disc, so its corners keep a quiet margin of a few modules all round.
  const cell = 610 / n, ox = 500 - (n * cell) / 2, clear = n * (opts.logo ? 0.2 : 0.17), mid = (n - 1) / 2;
  const inFinder = (x, y) => (x < 8 && y < 8) || (x >= n - 8 && y < 8) || (x < 8 && y >= n - 8);
  const inEmblem = (x, y) => Math.abs(x - mid) < clear / 2 + 0.5 && Math.abs(y - mid) < clear / 2 + 0.5;
  let mods = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    if (!at(x, y) || inFinder(x, y) || inEmblem(x, y)) continue;
    mods += `<rect x="${f(ox + x * cell + cell * .06)}" y="${f(ox + y * cell + cell * .06)}" width="${f(cell * .88)}" height="${f(cell * .88)}" rx="${f(cell * .3)}"/>`;
  }
  const finder = (fx, fy) => { const x = ox + fx * cell, y = ox + fy * cell;
    return `<rect x="${f(x + cell * .5)}" y="${f(y + cell * .5)}" width="${f(cell * 6)}" height="${f(cell * 6)}" fill="none" stroke="${t.ink}" stroke-width="${f(cell)}"/><rect x="${f(x + cell * 2)}" y="${f(y + cell * 2)}" width="${f(cell * 3)}" height="${f(cell * 3)}" fill="${t.ink}"/>`; };
  const er = clear * cell * (opts.logo ? 0.56 : 0.62);
  // Either a small emblem, or the launcher's own logo cut to a circle.
  const centre = opts.logo && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(opts.logo)
    ? `<circle cx="500" cy="500" r="${f(er)}" fill="${t.paper}"/><clipPath id="lc"><circle cx="500" cy="500" r="${f(er * .9)}"/></clipPath><image href="${opts.logo}" x="${f(500 - er * .9)}" y="${f(500 - er * .9)}" width="${f(er * 1.8)}" height="${f(er * 1.8)}" preserveAspectRatio="xMidYMid slice" clip-path="url(#lc)"/><circle cx="500" cy="500" r="${f(er * .9)}" fill="none" stroke="#14161c" stroke-width="${f(er * .07)}"/>`
    : `<circle cx="500" cy="500" r="${f(er)}" fill="${t.paper}"/><circle cx="500" cy="500" r="${f(er * .88)}" fill="url(#g)" stroke="#14161c" stroke-width="${f(er * .08)}"/>
${emblem(opts.emblem || 'bolt', 500, 500, er * 0.62, '#14161c', '#14161c')}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="1000" viewBox="0 0 1000 1000" role="img" aria-label="${esc(opts.label || 'QR code coin')}"><desc>${esc(url)}</desc>${defs(t)}
<circle cx="500" cy="500" r="497" fill="url(#g)"/><circle cx="500" cy="500" r="466" fill="#14161c"/><circle cx="500" cy="500" r="458" fill="${t.paper}"/>
<g fill="${t.ink}">${mods}</g>${finder(0, 0)}${finder(n - 7, 0)}${finder(0, n - 7)}
${centre}</svg>`;
}

// The small version, one path of runs, used for holders: much lighter than the launch picture, and still a working code.
function tileSvg(url, opts = {}) {
  const t = theme(opts.theme), { n, at } = matrix(url, 'M');
  const k = 58 / n, o = 21, clear = n * 0.21, mid = (n - 1) / 2;
  const inEmblem = (x, y) => Math.abs(x - mid) < clear / 2 + 0.5 && Math.abs(y - mid) < clear / 2 + 0.5;
  let d = '';
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n;) {
      if (!at(x, y) || inEmblem(x, y)) { x++; continue; }
      let e = x; while (e < n && at(e, y) && !inEmblem(e, y)) e++;
      d += `M${x} ${y}h${e - x}v1h${x - e}z`; x = e;
    }
  }
  const er = clear * k * 0.62;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="0 0 100 100" role="img" aria-label="${esc(opts.label || 'QR code')}"><desc>${esc(url)}</desc>${defs(t)}
<circle cx="50" cy="50" r="49.6" fill="url(#g)"/><circle cx="50" cy="50" r="47" fill="#14161c"/><circle cx="50" cy="50" r="45.8" fill="${t.paper}"/>
<path transform="translate(${o} ${o}) scale(${f(k)})" d="${d}" fill="${t.ink}" shape-rendering="crispEdges"/>
<circle cx="50" cy="50" r="${f(er)}" fill="${t.paper}"/><circle cx="50" cy="50" r="${f(er * .88)}" fill="url(#g)" stroke="#14161c" stroke-width="${f(er * .08)}"/>
${emblem(opts.emblem || 'bolt', 50, 50, er * 0.62, '#14161c', '#14161c')}${opts.frame ? '<circle cx="50" cy="50" r="49" fill="none" stroke="#ffd25a" stroke-width="2.4"/>' : ''}</svg>`;
}

const origin = (opts) => (opts && opts.base) || (globalThis.location && globalThis.location.origin) || 'https://qrpad.xyz';
export const qrUrl = (base, coin) => `${String(base).replace(/\/+$/, '')}/q/${coin}`;

// A coin's QR and a holder's, by address alone. The coin's theme comes from its address, the holder's emblem from their wallet.
export function traits(coin, wallet = '', opts = {}) {
  const t = THEMES[hash('theme:' + coin) % THEMES.length];
  const emblemName = opts.crown ? 'crown' : PLAIN[hash(`emblem:${coin}:${wallet}`) % PLAIN.length];
  const base = origin(opts);
  return { theme: t, emblem: emblemName, url: wallet ? `${base}/c/${coin}?h=${wallet}` : qrUrl(base, coin) };
}
export function svg(coin, wallet = '', opts = {}) {
  const t = traits(coin, wallet, opts);
  return tileSvg(t.url, { theme: t.theme, emblem: t.emblem, frame: opts.frame && !!wallet, label: wallet ? 'Holder QR code' : 'Coin QR code' });
}
export const dataUrl = (coin, wallet, opts) => 'data:image/svg+xml,' + encodeURIComponent(svg(coin, wallet, opts));

async function raster(markup, side) {
  const img = new Image();
  img.src = 'data:image/svg+xml,' + encodeURIComponent(markup);
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = side;
  canvas.getContext('2d').drawImage(img, 0, 0, side, side);
  return canvas.toDataURL('image/png');
}
// PNG data URLs, for downloads and for a new coin's picture.
export const png = (coin, wallet, opts, side = 480) => raster(svg(coin, wallet, opts), side);
export const coinPng = (url, opts, side = 640) => raster(coinSvg(url, opts), side);
export const coinDataUrl = (url, opts) => 'data:image/svg+xml,' + encodeURIComponent(coinSvg(url, opts));
