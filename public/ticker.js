// The numbers in the header strip: SOL price, slot, speed, network, and this site's own totals.
const $ = (id) => document.getElementById(id);
let before = 0;
const num = (n, d = 0) => (n == null ? '-' : Number(n).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }));

async function tick() {
  let t;
  try { t = await (await fetch('/api/ticker')).json(); } catch (e) { return; }
  $('tSol').textContent = t.sol ? '$' + num(t.sol, 2) : '-';
  if (t.sol && before && t.sol !== before) { const el = $('tSol'); el.dataset.move = t.sol > before ? 'up' : 'down'; setTimeout(() => { el.dataset.move = ''; }, 1500); }
  if (t.sol) before = t.sol;
  $('tSlot').textContent = num(t.slot);
  $('tTps').textContent = t.tps == null ? '-' : num(t.tps, 1);
  $('tNet').textContent = t.cluster === 'mainnet' ? 'mainnet' : 'devnet';
  $('tNet').dataset.net = t.cluster;
  $('tCoins').textContent = num(t.coins);
  $('tScans').textContent = num(t.scans);
}
tick();
setInterval(tick, 15000);
