// A creator's waiting trade fees. Reading them needs only the wallet's address; claiming asks the wallet to approve.
import { findWallet, connect, NO_WALLET } from './wallet.js';
import { step, loadKit } from './launcher.js';

const $ = (id) => document.getElementById(id);
const el = (tag, text) => { const e = document.createElement(tag); e.textContent = text ?? ''; return e; };
const log = $('feeLog'), rows = $('feeRows'), check = $('feeCheck');
const begin = (label) => step(label, log);
const fail = (e) => begin(e && e.code === 4001 ? 'You declined the request.' : (e && e.message) || String(e))('err');

function row(label, button, amount, claim) {
  const li = el('li'), b = el('button', button);
  b.type = 'button'; b.className = 'gold'; b.disabled = !(amount > 0);
  b.addEventListener('click', async () => {
    b.disabled = true; log.replaceChildren();
    try { await claim(); await show(); }
    catch (e) { b.disabled = false; if (!log.querySelector('li.err')) fail(e); }
  });
  li.append(el('span', label), b);
  rows.append(li);
}

async function show() {
  const wallet = findWallet();
  if (!wallet) throw new Error(NO_WALLET);
  const user = await connect(wallet);
  const [info, data] = await Promise.all(['/api/launch/info', '/api/coins'].map(async (u) => (await fetch(u)).json()));
  const kit = await loadKit();
  window.LAUNCH_DEVNET_PROXY = info.devnetProxy;
  const base = { cluster: info.cluster, wallet, user };
  // Which wallet these figures are for: switching accounts in a wallet does not always switch the page.
  rows.replaceChildren(el('li', `Wallet ${user.slice(0, 4)}...${user.slice(-4)}`));
  // A reading that fails shows as unknown rather than as zero.
  const read = async (p) => { try { return await p; } catch (e) { console.error(e); return null; } };
  const amount = (n) => (n === null ? 'could not be read, try again' : n.toFixed(6) + ' SOL');

  const lab = await read(kit.creatorFees(info.cluster, info.program, user));
  row(`Raydium LaunchLab, all your coins: ${amount(lab)}`, 'Claim', lab, () => kit.claimCreatorFees({ ...base, programId: info.program }, begin));
  const direct = await read(kit.pumpCreatorFees(info.cluster, user));
  row(`pump.fun, your own creator vault: ${amount(direct)}`, 'Claim', direct, () => kit.claimPumpCreatorFees(base, begin));
  // Split coins pay both sides at once, so the site's wallet sees them too.
  const site = info.pump && info.pump.wallet === user;
  for (const c of data.coins.filter((c) => c.venue === 'pump' && c.split && c.cluster === info.cluster && (c.creator === user || site))) {
    const n = await read(kit.pumpCoinFees(info.cluster, c.ca));
    row(`$${c.symbol.replace(/^\$/, '')} on pump.fun, before the split: ${amount(n)}`, 'Pay out', n, () => kit.payOutPumpFees({ ...base, mint: c.ca }, begin));
  }
}

check.addEventListener('click', async () => {
  check.disabled = true; log.replaceChildren(); rows.replaceChildren(el('li', 'Reading your fees...'));
  try { await show(); }
  catch (e) { rows.replaceChildren(); fail(e); }
  finally { check.disabled = false; }
});
