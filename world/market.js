'use strict';
// Market caps. Mainnet coins are looked up on DexScreener, in dollars. A coin it does not list, including every devnet
// coin, is priced from its Raydium LaunchLab or pump.fun bonding curve while it is still on it, in SOL.
const { PublicKey } = require('@solana/web3.js');
const { call, rpcFor } = require('./chain-holders');
const { poolFor, curveFor, PUMP, PROGRAMS } = require('./launchpad');

const SOL = 'So11111111111111111111111111111111111111112';
const STALE_MS = 10 * 60000;

// The market cap in SOL of a pool still on its constant product curve, or null.
function curveCap(pool) {
  if (pool.status !== 0 || new PublicKey(pool.mintB).toBase58() !== SOL) return null;
  const left = Number(pool.virtualA) - Number(pool.realA), raised = Number(pool.virtualB) + Number(pool.realB);
  if (!(left > 0 && raised > 0)) return null;
  // lamports per smallest coin unit, times every coin there is
  return (raised / left) * (Number(pool.supply) / 1e9);
}

// The same for a pump.fun bonding curve account: virtual coin and SOL reserves, the coin supply, and whether it has left the curve.
function pumpCap(data) {
  if (data.length < 49 || data[48]) return null;
  const at = (i) => Number(data.readBigUInt64LE(i));
  const coins = at(8), sol = at(16), supply = at(40);
  return coins > 0 && sol > 0 ? (sol / coins) * (supply / 1e9) : null;
}

// The most liquid pair a token is the base of.
const best = (pairs, ca) => pairs.filter((p) => p && p.baseToken && p.baseToken.address === ca)
  .sort((a, b) => ((b.liquidity && b.liquidity.usd) || 0) - ((a.liquidity && a.liquidity.usd) || 0))[0];

// list() gives [{ ca, cluster }]. get(ca) gives { value, currency } or null.
function createMarket({ env, list, everyMs = 45000 }) {
  const caps = new Map(), api = env.MARKET_API || 'https://api.dexscreener.com';
  let solUsd = 0, timer = null, stopped = false;
  const set = (ca, value, currency) => caps.set(ca, { value: +value.toPrecision(6), currency, at: Date.now() });

  async function dex(addresses) {
    const r = await fetch(`${api}/tokens/v1/solana/${addresses.join(',')}`, { signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error('DexScreener replied ' + r.status);
    const data = await r.json();
    return Array.isArray(data) ? data : [];
  }

  async function fromPools(coins, cluster) {
    const { LaunchpadPool } = require('@raydium-io/raydium-sdk-v2');   // loaded only when a pool has to be read
    const { url } = rpcFor(env, cluster);
    for (let i = 0; i < coins.length; i += 100) {
      const part = coins.slice(i, i + 100);
      const res = await call(url, 'getMultipleAccounts', [part.map((c) => (c.venue === 'pump' ? curveFor(c.ca) : poolFor(c.ca, PROGRAMS[cluster]))), { encoding: 'base64' }]);
      part.forEach((c, n) => {
        const account = res && res.value && res.value[n];
        if (!account || account.owner !== (c.venue === 'pump' ? PUMP : PROGRAMS[cluster])) return;
        const data = Buffer.from(account.data[0], 'base64');
        const cap = c.venue === 'pump' ? pumpCap(data) : curveCap(LaunchpadPool.decode(data));
        if (cap === null) return;
        if (cluster === 'devnet') set(c.ca, cap, 'SOL');
        else if (solUsd) set(c.ca, cap * solUsd, 'USD');
      });
    }
  }

  async function refresh() {
    const coins = list(), mainnet = coins.filter((c) => c.cluster === 'mainnet'), unlisted = [];
    const quiet = (p) => p.catch((e) => { console.error('Market cap: ' + e.message.replace(/https?:\S+/g, '')); });
    if (mainnet.length) await quiet((async () => {
      const sol = best(await dex([SOL]), SOL);
      if (sol && Number(sol.priceUsd) > 0) solUsd = Number(sol.priceUsd);
    })());
    for (let i = 0; i < mainnet.length; i += 30) {
      const part = mainnet.slice(i, i + 30);
      await quiet((async () => {
        const pairs = await dex(part.map((c) => c.ca));
        for (const c of part) {
          const pair = best(pairs, c.ca), cap = pair && Number(pair.marketCap || pair.fdv);
          if (cap > 0) set(c.ca, cap, 'USD'); else unlisted.push(c);
        }
      })());
    }
    for (const [cluster, group] of [['mainnet', unlisted], ['devnet', coins.filter((c) => c.cluster === 'devnet')]]) {
      if (group.length) await quiet(fromPools(group, cluster));
    }
  }

  let running = false, again = false;
  async function tick() {
    if (running) { again = true; return; }
    running = true; clearTimeout(timer);
    await refresh().catch((e) => console.error('Market cap: ' + e.message));
    running = false;
    if (stopped) return;
    if (again) { again = false; timer = setTimeout(tick, 2000); } else timer = setTimeout(tick, everyMs);
    timer.unref();
  }

  return {
    start: () => { if (env.MARKET !== 'off') tick(); },
    soon: () => { if (env.MARKET !== 'off') tick(); },
    stop: () => { stopped = true; clearTimeout(timer); },
    get: (ca) => { const c = caps.get(ca); return c && Date.now() - c.at < STALE_MS ? { value: c.value, currency: c.currency } : null; }
  };
}

module.exports = { createMarket, curveCap, pumpCap };
