// The first wallet the browser offers. Each signs for itself; the site never sees a key.
export function findWallet() {
  const w = [window.phantom?.solana, window.solflare, window.backpack, window.solana];
  return w.find((p) => p && typeof p.signMessage === 'function') || null;
}
export const NO_WALLET = 'No Solana wallet found. Install Phantom or Solflare, or open this page inside the wallet app.';

export async function connect(wallet) {
  const connected = await wallet.connect();
  return String((connected && connected.publicKey) || wallet.publicKey);
}
export async function sign(wallet, message) {
  const signed = await wallet.signMessage(new TextEncoder().encode(message), 'utf8');
  return btoa(String.fromCharCode(...(signed.signature || signed)));
}
