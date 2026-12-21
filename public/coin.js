// One coin's page: every holder's QR coin, and yours.
import { marketCap } from './money.js';
import { dataUrl, png, traits } from './art.js';
import { $, el, ticker, short, sprite, link, copyButton, isAddress } from './ui.js';

const ca = location.pathname.split('/')[2];
const PAGE = 120;
let data = null, wanted = '', shown = PAGE, last = '';

const optsFor = (w, rank) => ({ crown: w === data.creator, frame: rank >= 1 && rank <= 10 });
const holds = (n) => n.toLocaleString('en-US', { maximumFractionDigits: n >= 100 ? 0 : 4 });

function tile(h) {
  const li = el('li', '', h.w === wanted ? 'you' : ''), b = el('button');
  b.type = 'button';
  b.title = `${h.w}\n${holds(h.bal)} ${ticker(data.symbol)}`;
  b.append(sprite(dataUrl(ca, h.w, optsFor(h.w, h.rank)), ''), el('span', `#${h.rank} ${short(h.w)}`), el('small', `${h.pct}%`));
  if (h.team) b.append(el('small', 'Team', 'tag'));
  b.addEventListener('click', () => { pick(h.w); $('you').scrollIntoView({ behavior: 'smooth', block: 'nearest' }); });
  li.append(b);
  return li;
}

// The big card: a holder's QR coin, or what a wallet would get if it bought.
function showYou() {
  const box = $('youCard');
  box.replaceChildren();
  if (!wanted) return;
  const h = data.list.find((x) => x.w === wanted) || (data.creatorHolds && data.creatorHolds.w === wanted ? data.creatorHolds : null);
  const creator = wanted === data.creator, opts = optsFor(wanted, h ? h.rank : 0), t = traits(ca, wanted, opts);
  const text = el('div');
  text.append(el('h3', creator ? 'The creator\'s QR coin' : 'QR coin'), el('code', wanted));
  if (h && h.team) text.append(el('p', 'A team wallet: the people behind this site bought with it.', 'net'));
  text.append(el('p', h ? `#${h.rank} holder with ${holds(h.bal)} ${ticker(data.symbol)} (${h.pct}%), held since ${new Date(h.since).toLocaleDateString()}.`
    : creator ? 'Created this coin and holds none of it right now.' : 'Not holding this coin. This is the QR coin it gets if it buys.'));
  text.append(el('p', `Scan it to open this coin with this wallet's address attached. Colors: ${t.theme.name}. Middle: ${t.emblem}.`, 'hint'));
  const save = el('button', 'Save my PNG');
  save.type = 'button';
  save.addEventListener('click', async () => {
    const a = el('a');
    a.href = await png(ca, wanted, opts, 960);
    a.download = `${data.symbol.replace(/[^A-Za-z0-9]/g, '') || 'coin'}-${wanted.slice(0, 6)}.png`;
    a.click();
  });
  text.append(save);
  box.append(sprite(dataUrl(ca, wanted, opts), 'QR coin', 'big'), text);
}

function grid() {
  $('holders').replaceChildren(...data.list.slice(0, shown).map(tile));
  $('more').hidden = data.list.length <= shown;
  $('none').hidden = data.list.length > 0;
  $('none').textContent = data.holders === null ? (data.error ? 'Holders cannot be read right now.' : 'Reading holders...') : 'Nobody holds this coin yet.';
}

function pick(wallet) {
  wanted = wallet;
  $('wallet').value = wallet;
  history.replaceState(null, '', '#w=' + wallet);
  showYou();
  grid();
}

function head() {
  document.title = `${data.name} (${ticker(data.symbol)}) on ${data.site}`;
  document.querySelector('.brand span').textContent = data.site;
  $('badge').src = data.image || `/art/${ca}.svg`;
  $('name').textContent = data.name;
  const sub = $('sub');
  sub.replaceChildren(ticker(data.symbol), ' ');
  if (data.cluster === 'devnet') sub.append(el('span', 'devnet', 'tag'));
  if (data.demo) sub.append(el('span', 'practice coin, made-up holders', 'tag'));
  $('about').textContent = data.description;
  $('facts').textContent = [data.holders === null ? '' : `${data.holders.toLocaleString()} holders`, data.market ? `${marketCap(data.market)} market cap` : '', data.demo ? '' : `${(data.scans || 0).toLocaleString()} QR scans`, data.targetUrl ? `QR opens ${new URL(data.targetUrl).hostname}` : ''].filter(Boolean).join('  |  ');
  $('team').hidden = !data.teamPct;
  $('team').textContent = `Creator${data.teamWallets ? ` and ${data.teamWallets} team wallet${data.teamWallets > 1 ? 's' : ''}` : ''}: ${data.teamPct}% of the supply`;
  const links = $('links');
  links.replaceChildren();
  if (data.demo) return;
  if (data.cluster === 'mainnet') links.append(data.venue === 'pump' ? link('Buy on pump.fun', 'https://pump.fun/coin/' + ca, 'button') : link('Buy on Raydium', 'https://raydium.io/launchpad/token/?mint=' + ca, 'button'), link('GMGN', 'https://gmgn.ai/sol/token/' + ca, 'button'));
  links.append(link('The QR link', '/q/' + ca, 'button'));
  links.append(copyButton(ca));
}

async function load() {
  let res;
  try { res = await fetch('/api/coins/' + ca); } catch (e) { return; }
  if (res.status === 404) { $('name').textContent = 'No such coin here'; return; }
  const next = await res.json(), now = JSON.stringify(next);
  if (now === last) return;
  last = now; data = next;
  head(); showYou(); grid();
}

$('find').addEventListener('submit', (e) => {
  e.preventDefault();
  const w = $('wallet').value.trim();
  if (data && isAddress(w)) pick(w);
  else $('youCard').textContent = 'That does not look like a Solana wallet address.';
});
$('more').addEventListener('click', () => { shown += PAGE; grid(); });
addEventListener('wallet', (e) => {
  if (!e.detail) return;
  if (data) pick(e.detail); else { wanted = e.detail; $('wallet').value = e.detail; }   // the coin may still be loading
});

const fromHash = new URLSearchParams(location.hash.slice(1)).get('w') || new URLSearchParams(location.search).get('h') || '';
if (isAddress(fromHash)) { wanted = fromHash; $('wallet').value = fromHash; }
load();
setInterval(load, 20000);
