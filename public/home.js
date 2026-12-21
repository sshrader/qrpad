import { marketCap } from './money.js';
import { dataUrl } from './art.js';
import { $, el, ticker, short, sprite, link, copyButton, isAddress } from './ui.js';

function card(c) {
  const li = el('li', '', 'box card');
  const head = el('div', '', 'head'), title = el('div');
  head.append(sprite(c.image || `/art/${c.ca}.svg`, '', 'badge'), title);
  const sub = el('div', ticker(c.symbol), 'ticker');
  if (c.cluster === 'devnet') sub.append(' ', el('span', 'devnet', 'tag'));
  if (c.demo) sub.append(' ', el('span', 'practice', 'tag'));
  title.append(el('h3', c.name), sub);
  const stats = el('div', '', 'stats');
  const stat = (value, label) => { const d = el('div'); d.append(el('b', value), el('span', label)); return d; };
  stats.append(stat(c.holders === null ? '...' : c.holders.toLocaleString(), 'holders'));
  if (c.market) stats.append(stat(marketCap(c.market), 'market cap'));
  const row = el('div', '', 'faces');
  for (const w of c.top) row.append(sprite(dataUrl(c.ca, w, { crown: w === c.creator }), 'Holder ' + short(w)));
  li.append(head, stats, row);
  if (c.error && c.holders === null) li.append(el('p', 'Holders cannot be read right now.', 'hint'));
  const foot = el('div', '', 'foot');
  foot.append(link('See everyone', '/c/' + c.ca, 'button'));
  if (!c.demo) foot.append(copyButton(c.ca));
  li.append(foot);
  return li;
}

let last = '';
async function draw() {
  let data;
  try { data = await (await fetch('/api/coins')).json(); } catch (e) { return; }
  document.title = data.site;
  $('title').textContent = document.querySelector('.brand span').textContent = data.site;
  // The featured coin, chosen on the admin page, comes first; the rest by holders.
  const coins = data.coins.sort((a, b) => b.founder - a.founder || (b.holders || 0) - (a.holders || 0));
  const now = JSON.stringify(coins);
  if (now === last) return;
  last = now;
  $('coins').replaceChildren(...coins.map(card));
}

async function find(wallet) {
  const found = $('found');
  if (!isAddress(wallet)) { found.textContent = 'That does not look like a Solana wallet address.'; return; }
  let data;
  try { data = await (await fetch('/api/find/' + wallet)).json(); } catch (e) { found.textContent = 'Could not search. Try again.'; return; }
  if (!data.coins.length) { found.textContent = 'No QR coins yet for that wallet. Buy one of these coins and yours appears within a minute or so.'; return; }
  found.replaceChildren(...data.coins.map((c) => {
    const a = link('', `/c/${c.ca}#w=${wallet}`, 'mine');
    a.append(sprite(dataUrl(c.ca, wallet, { crown: c.creator }), ''), el('span', `${ticker(c.symbol)} ${c.creator ? 'creator' : '#' + c.rank}`));
    return a;
  }));
}
$('find').addEventListener('submit', (e) => { e.preventDefault(); find($('wallet').value.trim()); });
addEventListener('wallet', (e) => {
  if (!e.detail) { $('wallet').value = ''; $('found').replaceChildren(); return; }
  $('wallet').value = e.detail;
  find(e.detail);
});

// A strip of sample QR coins under the title.
for (let i = 0; i < 8; i++) $('parade').append(sprite(dataUrl('parade' + i * 3, 'w' + i, { crown: i === 0 }), ''));
draw();
setInterval(draw, 10000);
