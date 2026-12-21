// Background: a field of QR-style modules that ripple like a wave, with finder squares drifting through.
const cv = document.getElementById('bg'), g = cv.getContext('2d');
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const S = 26, dots = [], finders = [];
let w = 0, h = 0, cols = 0, rows = 0, t = 0, mx = -999, my = -999;
function hash(x, y) { let n = Math.imul(x, 374761393) ^ Math.imul(y, 668265263); n = Math.imul(n ^ (n >>> 15), 2246822519); n = Math.imul(n ^ (n >>> 13), 3266489917); return ((n ^ (n >>> 16)) >>> 0) / 4294967295; }
function size() {
  const d = Math.min(devicePixelRatio || 1, 2);
  w = innerWidth; h = innerHeight; cv.width = w * d; cv.height = h * d; g.setTransform(d, 0, 0, d, 0, 0);
  cols = Math.ceil(w / S) + 1; rows = Math.ceil(h / S) + 1;
  finders.length = 0;
  for (let i = 0; i < 5; i++) finders.push({ x: hash(i, 1) * w, y: hash(i, 2) * h, vx: (hash(i, 3) - .5) * .25, vy: (hash(i, 4) - .5) * .25, s: 5 + (i % 3) });
}
function finder(f) {
  const m = 7 * 0 + f.s * 1.0, u = 7;
  g.save(); g.translate(f.x, f.y); g.rotate(t * .0002 * (f.s - 6)); g.globalAlpha = .10; g.fillStyle = '#fff';
  g.fillRect(-u * m / 2, -u * m / 2, u * m, u * m); g.fillStyle = '#09090a'; g.fillRect(-u * m / 2 + m, -u * m / 2 + m, 5 * m, 5 * m); g.fillStyle = '#d6ff3f'; g.fillRect(-1.5 * m, -1.5 * m, 3 * m, 3 * m);
  g.restore();
}
function frame(ts) {
  t = ts; g.clearRect(0, 0, w, h);
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    const r = hash(x, y); if (r < .5) continue;
    const px = x * S, py = y * S;
    const wave = Math.sin(x * .22 + y * .17 - t * .0009) * .5 + .5;
    const near = Math.max(0, 1 - Math.hypot(px - mx, py - my) / 180);
    const a = .03 + wave * wave * .13 * r + near * .8;
    g.fillStyle = near > .05 ? `rgba(214,255,63,${a})` : `rgba(255,255,255,${a})`;
    const s = 8 + wave * 5 + near * 6;
    g.beginPath(); g.roundRect(px + (S - s) / 2, py + (S - s) / 2, s, s, 3); g.fill();
  }
  for (const f of finders) { f.x += f.vx; f.y += f.vy; if (f.x < -80) f.x = w + 80; if (f.x > w + 80) f.x = -80; if (f.y < -80) f.y = h + 80; if (f.y > h + 80) f.y = -80; }
  if (!calm) requestAnimationFrame(frame);
}
addEventListener('resize', () => { size(); if (calm) frame(0); });
addEventListener('pointermove', (e) => { mx = e.clientX; my = e.clientY; }, { passive: true });
size(); requestAnimationFrame(frame);
