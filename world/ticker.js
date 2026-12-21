// The numbers in the page header: SOL price, the chain's slot and speed. One lookup is shared by every visitor and kept for 15 seconds.
const { call } = require('./chain-holders');

const SOL = 'So11111111111111111111111111111111111111112';

function createTicker(env, rpc) {
  let cached = null, at = 0, pending = null;
  async function price() {
    const api = env.MARKET_API || 'https://api.dexscreener.com';
    const res = await fetch(`${api}/latest/dex/tokens/${SOL}`, { signal: AbortSignal.timeout(6000) });
    const pairs = ((await res.json()).pairs || []).filter((p) => p.baseToken && p.baseToken.address === SOL && Number(p.priceUsd) > 0);
    pairs.sort((a, b) => ((b.liquidity && b.liquidity.usd) || 0) - ((a.liquidity && a.liquidity.usd) || 0));
    return pairs[0] ? Number(pairs[0].priceUsd) : null;
  }
  async function chain() {
    const { url } = rpc();
    const [slot, samples] = await Promise.all([call(url, 'getSlot', [{ commitment: 'confirmed' }]), call(url, 'getRecentPerformanceSamples', [1])]);
    const s = samples && samples[0];
    return { slot, tps: s && s.samplePeriodSecs ? s.numTransactions / s.samplePeriodSecs : null };
  }
  async function fresh() {
    const [p, c] = await Promise.allSettled([price(), chain()]);
    const old = cached || {};
    return {
      sol: p.status === 'fulfilled' && p.value ? p.value : old.sol || null,
      slot: c.status === 'fulfilled' ? c.value.slot : old.slot || null,
      tps: c.status === 'fulfilled' ? c.value.tps : old.tps || null
    };
  }
  return async function ticker() {
    if (cached && Date.now() - at < 15000) return cached;
    pending = pending || fresh().then((v) => { cached = v; at = Date.now(); return v; }).finally(() => { pending = null; });
    return pending;
  };
}
module.exports = { createTicker };
