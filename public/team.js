// The admin page's team launch. Wallet keys are made and kept in this tab only; the site is told their addresses, never
// their keys. The launch form below is the public one, with these wallets buying once the coin exists.
import { findWallet, connect, NO_WALLET } from './wallet.js';
import { step, loadKit, hooks } from './launcher.js';
import { $, el, short } from './ui.js';

const log = $('teamLog'), begin = (label) => step(label, log);
let kps = [], exported = false, token = '';

const api = async (method, body) => {
  const res = await fetch('/api/admin/team', { method, headers: { 'x-admin-token': token }, body: body && JSON.stringify(body) });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error);
  return data;
};
// The kit builds wallets with its own copy of the Solana library.
async function ready() {
  const kit = await loadKit(), info = await (await fetch('/api/launch/info')).json();
  window.LAUNCH_DEVNET_PROXY = info.devnetProxy;
  return { kit, info };
}
async function adminWallet() {
  const wallet = findWallet();
  if (!wallet) throw new Error(NO_WALLET);
  return { wallet, user: await connect(wallet) };
}
const buyEach = () => Number($('teamSol').value);
// On devnet the keys also survive a reload of this tab. Mainnet keys are only ever in memory and the saved file.
const KEEP = 'teamKeys';
const store = (where, name, value) => { try { value ? where.setItem(name, value) : where.removeItem(name); } catch (e) { /* storage blocked */ } };
async function keep() {
  const { info } = await ready();
  store(sessionStorage, KEEP, info.cluster === 'devnet' && kps.length ? JSON.stringify(kps.map((k) => Array.from(k.secretKey))) : '');
}
// Says, next to the launch button, what will happen.
function status(balances) {
  const funded = balances && balances.length && balances.every((b) => b.sol >= buyEach() + 0.01);
  $('teamState').textContent = !$('teamAuto').checked ? 'Team buys are off for this launch.'
    : funded ? `Ready: ${kps.length} wallet${kps.length > 1 ? 's' : ''} will buy by themselves as soon as the coin exists.`
    : kps.length ? 'Not ready: fund the team wallets (step 3).' : 'Not ready: make or load the team wallets, then fund them.';
}

function list(balances) {
  $('teamList').replaceChildren(...kps.map((k, i) => {
    const b = balances && balances[i];
    return el('li', k.publicKey.toBase58() + (b ? `: ${b.sol.toFixed(4)} SOL${b.tokens > 0n ? `, ${(Number(b.tokens) / 1e6).toLocaleString()} coins` : ''}` : ''));
  }));
}
async function refresh() {
  if (!kps.length) return status();
  const { kit, info } = await ready();
  const balances = await kit.teamBalances({ cluster: info.cluster, kps, mint: $('teamMint').value.trim() });
  list(balances);
  status(balances);
}
function act(button, work) {
  $(button).addEventListener('click', async () => {
    $(button).disabled = true;
    try { await work(); await refresh(); }
    catch (e) { begin(e && e.code === 4001 ? 'You declined the request.' : (e && e.message) || String(e))('err'); }
    finally { $(button).disabled = false; }
  });
}
async function needWallets() {
  if (!kps.length) throw new Error('Make or load the team wallets first.');
}

act('teamMake', async () => {
  if (kps.length && !confirm('Replace these wallets? Return their funds first, or keep the keys file.')) return;
  const { kit } = await ready(), count = Number($('teamCount').value);
  kit.checkTeamAmounts(count, buyEach());
  kps = Array.from({ length: count }, () => kit.newWallet());
  exported = false; list(); await keep();
});
act('teamExport', async () => {
  await needWallets();
  const file = { note: 'Private keys. Anyone holding this file controls these wallets.', wallets: kps.map((k) => ({ address: k.publicKey.toBase58(), secretKey: Array.from(k.secretKey) })) };
  const a = el('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' }));
  a.download = 'qrpad-team-wallets.json';
  a.click();
  URL.revokeObjectURL(a.href);
  exported = true;
});
$('teamLoad').addEventListener('change', async () => {
  try {
    const { kit } = await ready(), data = JSON.parse(await $('teamLoad').files[0].text());
    if (!Array.isArray(data.wallets) || !data.wallets.length || data.wallets.length > 3) throw new Error('That is not a team keys file.');
    kps = data.wallets.map((w) => kit.walletFrom(w.secretKey));
    exported = true;
    await api('POST', { wallets: kps.map((k) => k.publicKey.toBase58()) });
    await keep(); await refresh();
  } catch (e) { kps = []; list(); begin(e.message)('err'); }
});
act('teamFund', async () => {
  await needWallets();
  if (!exported) throw new Error('Save the keys first. Without them, SOL in these wallets is lost if this tab closes.');
  if (!$('teamAgree').checked) throw new Error('Tick the box about team labels first.');
  const { kit, info } = await ready();
  kit.checkTeamAmounts(kps.length, buyEach());
  await api('POST', { wallets: kps.map((k) => k.publicKey.toBase58()) });   // labelled before any money moves
  const { wallet, user } = await adminWallet();
  log.replaceChildren();
  await kit.fundTeam({ cluster: info.cluster, wallet, user, kps, buyEach: buyEach() }, begin);
  store(localStorage, 'teamFunded', '1');
});

async function buy(mint, creator) {
  const { kit, info } = await ready();
  await kit.teamBuy({ cluster: info.cluster, programId: info.program, platformId: info.platformId, mint, creator, kps, buyEach: buyEach() }, begin);
}
async function giveBack(sell) {
  await needWallets();
  const mint = $('teamMint').value.trim(), { user } = await adminWallet(), { kit, info } = await ready();
  if (sell && !mint) throw new Error('Enter the coin address to sell.');
  if (!confirm(`${sell ? 'Sell every coin and send' : 'Send everything'} to ${short(user)}?`)) return;
  log.replaceChildren();
  await kit.teamReturn({ cluster: info.cluster, programId: info.program, platformId: info.platformId, mint, creator: user, kps, user, sell }, begin);
  store(localStorage, 'teamFunded', '');
}
act('teamBuyNow', async () => {
  await needWallets();
  const mint = $('teamMint').value.trim();
  if (!mint) throw new Error('Enter the coin address.');
  const { user } = await adminWallet();   // the coin's creator
  log.replaceChildren();
  await buy(mint, user);
});
act('teamRefresh', needWallets);
act('teamSell', () => giveBack(true));
act('teamSend', () => giveBack(false));

addEventListener('beforeunload', (e) => { if (kps.length) { e.preventDefault(); e.returnValue = ''; } });

export async function showTeam(password) {
  token = password;
  let enabled = false;
  try { ({ enabled } = await api('GET')); } catch (e) { return; }
  $('teamBox').hidden = !enabled;
  if (!enabled) return;
  const saved = (() => { try { return JSON.parse(sessionStorage.getItem(KEEP)); } catch (e) { return null; } })();
  if (saved && !kps.length) {
    const { kit } = await ready();
    kps = saved.map((key) => kit.walletFrom(key));
    exported = true;
  }
  $('teamAuto').addEventListener('change', () => refresh().catch(() => {}));
  await refresh().catch(() => status());
  // While the box is ticked a launch here never goes ahead without the buys ready.
  hooks.before = async () => {
    if (!$('teamAuto').checked) return;
    if (!kps.length) throw new Error('Nothing launched: the team wallets are not in this tab. Make or load them and fund them, or untick "Buy with the team wallets".');
    const { kit, info } = await ready();
    kit.checkTeamAmounts(kps.length, buyEach());
    const balances = await kit.teamBalances({ cluster: info.cluster, kps, mint: '' });
    status(balances);
    if (balances.some((b) => b.sol < buyEach() + 0.01)) throw new Error('Nothing launched: fund the team wallets first (step 3).');
    await api('POST', { wallets: kps.map((k) => k.publicKey.toBase58()) });
  };
  hooks.after = async (mint, creator) => {
    $('teamMint').value = mint;
    if (!$('teamAuto').checked || !kps.length) return;
    log.replaceChildren();
    try { await buy(mint, creator); await refresh(); }
    catch (e) { begin(e.message)('err'); }
    $('teamLog').scrollIntoView({ block: 'center' });
  };
}
