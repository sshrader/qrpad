// The wallet button at the top. Connecting only tells the page the public address: nothing is signed or spent.
import { findWallet, connect, NO_WALLET } from './wallet.js';
import { $, short } from './ui.js';

const button = $('connect');
let address = '';
const remember = (on) => { try { on ? localStorage.setItem('walletOn', '1') : localStorage.removeItem('walletOn'); } catch (e) { /* storage blocked */ } };
const remembered = () => { try { return !!localStorage.getItem('walletOn'); } catch (e) { return false; } };

function show(next) {
  address = next;
  button.textContent = next ? short(next) : 'Connect wallet';
  button.title = next ? 'Disconnect' : '';
  dispatchEvent(new CustomEvent('wallet', { detail: next }));
}

button.addEventListener('click', async () => {
  const wallet = findWallet();
  if (address) {
    remember(false);
    show('');
    try { await wallet?.disconnect?.(); } catch (e) { /* the page has forgotten it either way */ }
    return;
  }
  if (!wallet) return alert(NO_WALLET);
  try { show(await connect(wallet)); remember(true); }
  catch (e) { button.textContent = e && e.code === 4001 ? 'Declined' : 'Did not connect'; }
});

// Phantom can reconnect a site it already trusts without asking. Other wallets might pop up, so they wait for the button.
if (remembered() && window.phantom?.solana) {
  window.phantom.solana.connect({ onlyIfTrusted: true }).then((r) => show(String(r.publicKey))).catch(() => {});
}
