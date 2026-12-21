// The admin page's LaunchLab platform section.
import { findWallet, connect, NO_WALLET } from './wallet.js';

const $ = (id) => document.getElementById(id);
const token = () => { try { return sessionStorage.getItem('adminToken') || ''; } catch (e) { return ''; } };
const VARIABLE = { mainnet: 'PLATFORM_ID', devnet: 'DEVNET_PLATFORM_ID' };

function step(label) {
  const li = document.createElement('li');
  li.textContent = label;
  $('platLog').append(li);
  return (status, detail, href) => {
    li.className = status;
    li.textContent = label + (detail ? ': ' + detail : '');
    if (!href) return;
    const a = document.createElement('a');
    a.textContent = 'View'; a.href = href; a.target = '_blank'; a.rel = 'noopener';
    li.append(' ', a);
  };
}

const loadKit = () => window.LaunchKit ? Promise.resolve(window.LaunchKit) : new Promise((resolve, reject) => {
  const s = document.createElement('script');
  s.src = '/launch-kit.js';
  s.onload = () => resolve(window.LaunchKit);
  s.onerror = () => reject(new Error('The launcher code did not load. Reload the page.'));
  document.head.append(s);
});

async function settings() {
  const res = await fetch('/api/admin/platform', { headers: { 'x-admin-token': token() } });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error);
  return data;
}

async function withWallet(work) {
  const buttons = [$('platCreate'), $('platClaim')];
  $('platLog').replaceChildren();
  buttons.forEach((b) => { b.disabled = true; });
  try {
    const wallet = findWallet();
    if (!wallet) throw new Error(NO_WALLET);
    if (typeof wallet.signTransaction !== 'function') throw new Error('This wallet cannot sign here. Use Phantom or Solflare.');
    const cluster = $('platNet').value, all = await settings(), net = all.networks[cluster];
    if (!net.rpc && cluster === 'mainnet') throw new Error('Set RPC_URL on the server first.');
    // The admin password lets this page use the server's private RPC for either network.
    window.LAUNCH_DEVNET_PROXY = net.rpc;
    window.LAUNCH_RPC_HEADERS = { 'x-admin-token': token() };
    const user = await connect(wallet);
    step('Wallet')('ok', user.slice(0, 4) + '...' + user.slice(-4));
    await work({ kit: await loadKit(), wallet, user, cluster, net, all });
  } catch (e) {
    console.error(e);
    step('Stopped')('err', e && e.code === 4001 ? 'You declined the request.' : (e && e.message) || String(e));
  } finally { buttons.forEach((b) => { b.disabled = false; }); }
}

$('platCreate').addEventListener('click', () => withWallet(async ({ kit, wallet, user, cluster, net, all }) => {
  const feeBps = Math.round(Number($('platFee').value) * 100), creatorFeeBps = Math.round(Number($('platCreatorFee').value) * 100);
  const name = $('platName').value.trim() || all.site;
  if (!confirm(`Create the ${name} platform on ${cluster}?\n\nPlatform fee ${feeBps / 100}% to ${user}\nCreator fee ${creatorFeeBps / 100}%\nWebsite ${all.web}`)) return;
  const out = await kit.createPlatform({ cluster, programId: net.program, wallet, user, name, web: all.web, img: all.web + '/icon.png', feeBps, creatorFeeBps }, step);
  if (out.existing) step('Nothing sent')('warn', `this wallet already has a platform, named "${out.existing}" (${out.id}). For a separate one, switch to another wallet.`);
  else step('Done')('ok', `set ${VARIABLE[cluster]} in Railway to ${out.id}`);
}));

$('platClaim').addEventListener('click', () => withWallet(async ({ kit, wallet, user, cluster, net }) => {
  if (!net.platformId) throw new Error(`Set ${VARIABLE[cluster]} on the server first.`);
  const sol = await kit.claimPlatformFees({ cluster, programId: net.program, platformId: net.platformId, wallet, user }, step);
  step('Platform fees')('ok', sol ? `claimed ${sol.toFixed(6)} SOL` : 'nothing to claim yet');
}));

// What is set now.
export async function showPlatform() {
  try {
    const all = await settings();
    if (!$('platName').value) $('platName').value = all.site;
    $('platNow').textContent = Object.entries(all.networks).map(([c, n]) => `${VARIABLE[c]}: ${n.platformId || 'not set'}`).join('\n');
  } catch (e) { $('platNow').textContent = e.message; }
}
