// One coin's page: its QR coin, large enough to scan from the screen.
import { marketCap } from './money.js';
import { $, el, ticker, link, copyButton } from './ui.js';

const ca = location.pathname.split('/')[2];
let data = null, last = '';

function head() {
  document.title = `${data.name} (${ticker(data.symbol)}) on ${data.site}`;
  document.querySelector('.brand span').textContent = data.site;
  $('badge').src = data.logo && data.image ? data.image : `/art/${ca}.svg`;   // a coin with its own logo shows the picture it launched with; the rest are drawn fresh
  const anim = $('anim');
  anim.hidden = !data.anim;
  if (data.anim) anim.src = data.anim;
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
  const save = el('button', 'Save QR image');
  save.type = 'button';
  save.addEventListener('click', () => {
    const img = $('badge'), c = document.createElement('canvas');
    c.width = c.height = 1024;
    c.getContext('2d').drawImage(img, 0, 0, 1024, 1024);
    const a = el('a');
    a.href = c.toDataURL('image/png');
    a.download = `${data.symbol.replace(/[^A-Za-z0-9]/g, '') || 'coin'}-qr.png`;
    a.click();
  });
  links.append(save);
  $('scanHint').textContent = data.targetUrl ? `Scanning opens ${new URL(data.targetUrl).hostname}.` : 'Scan it with your phone camera. Hold the phone a little way back from the screen.';
}

async function load() {
  let res;
  try { res = await fetch('/api/coins/' + ca); } catch (e) { return; }
  if (res.status === 404) { $('name').textContent = 'No such coin here'; return; }
  const next = await res.json(), now = JSON.stringify(next);
  if (now === last) return;
  last = now; data = next;
  head();
}

load();
setInterval(load, 20000);
