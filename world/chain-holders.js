'use strict';
// Real holders: reads every token account of one mint and returns the wallets that hold it. Read-only: no keys, nothing is signed.
const { PublicKey } = require('@solana/web3.js');

const TOKEN_PROGRAMS = ['TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'];
const PUBLIC_DEVNET = 'https://api.devnet.solana.com';

// CLUSTER=mainnet means mainnet, anything else devnet. A coin can name its own network instead.
const defaultCluster = (env) => (env.CLUSTER === 'mainnet' ? 'mainnet' : 'devnet');
function rpcFor(env, cluster = defaultCluster(env)) {
  if (cluster === 'mainnet') {
    const url = (env.RPC_URL || '').trim();
    if (!url) throw new Error('Mainnet coins need RPC_URL');
    return { cluster: 'mainnet', url };
  }
  return { cluster: 'devnet', url: (env.DEVNET_RPC_URL || '').trim() || PUBLIC_DEVNET };
}

// Error messages never include the RPC address, because it usually carries a private key.
async function call(url, method, params) {
  let res, body;
  try {
    res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(30000) });
    body = await res.json();
  } catch (e) { throw new Error(`${method}: no usable answer from the RPC${res ? ` (HTTP ${res.status})` : ''}`); }
  if (body.error) throw new Error(`${method}: ${String(body.error.message).replace(/https?:\/\/\S+/g, '[url]').slice(0, 160)}`);
  return body.result;
}

// [owner, amount] for every token account of the mint.
async function tokenAccounts(url, mint, program) {
  try {
    const filters = [{ memcmp: { offset: 0, bytes: mint } }];
    if (program === TOKEN_PROGRAMS[0]) filters.push({ dataSize: 165 });
    const rows = await call(url, 'getProgramAccounts', [program, { commitment: 'confirmed', encoding: 'base64', dataSlice: { offset: 32, length: 40 }, filters }]);
    return rows.map((r) => {
      const data = Buffer.from(r.account.data[0], 'base64');
      return [new PublicKey(data.subarray(0, 32)).toBase58(), data.readBigUInt64LE(32)];
    });
  } catch (first) {
    // Some providers refuse the call above for popular coins but offer a paged one (Helius and others).
    const out = [];
    try {
      for (let page = 1; page <= 100; page++) {
        const r = await call(url, 'getTokenAccounts', { mint, limit: 1000, page });
        for (const a of r.token_accounts) out.push([a.owner, BigInt(a.amount)]);
        if (r.token_accounts.length < 1000) return out;
      }
    } catch (e) { throw first; }
    throw new Error('This coin has too many token accounts to read');
  }
}

// Adds up each wallet's accounts, drops small and excluded ones, and lists the biggest holders first.
// Addresses that are not on the curve belong to programs (the LaunchLab and Raydium pool vaults), not to people.
function rankHolders(accounts, { minUnits = 1n, exclude = new Set() } = {}) {
  const sums = new Map();
  for (const [owner, amount] of accounts) sums.set(owner, (sums.get(owner) || 0n) + amount);
  return Array.from(sums)
    .filter(([w, v]) => v >= minUnits && !exclude.has(w) && PublicKey.isOnCurve(new PublicKey(w).toBytes()))
    .sort((a, b) => (b[1] > a[1] ? 1 : b[1] < a[1] ? -1 : 0))
    .map(([w, units]) => ({ w, units }));
}

// Turns "1.5" tokens into base units without rounding trouble.
function toUnits(text, decimals) {
  const m = String(text || '').trim().match(/^(\d*)(?:\.(\d*))?$/);
  if (!m) throw new Error('MIN_HOLD must be a plain number');
  const units = BigInt((m[1] || '0') + (m[2] || '').padEnd(decimals, '0').slice(0, decimals));
  return units > 0n ? units : 1n;
}

async function readMint(url, mint, cluster) {
  const info = await call(url, 'getAccountInfo', [mint, { commitment: 'confirmed', encoding: 'jsonParsed' }]);
  if (!info.value) throw new Error(`That CA does not exist on ${cluster}. Check the address and the network.`);
  const parsed = info.value.data && info.value.data.parsed;
  if (!TOKEN_PROGRAMS.includes(info.value.owner) || !parsed || parsed.type !== 'mint') throw new Error('TOKEN_CA is not a token mint');
  const meta = (parsed.info.extensions || []).find((x) => x.extension === 'tokenMetadata');   // Token-2022 keeps the name on the mint
  return { program: info.value.owner, decimals: parsed.info.decimals, supply: BigInt(parsed.info.supply || 0), meta: meta ? meta.state : null };
}

const METADATA_PROGRAM = new PublicKey('metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s');

// A Metaplex metadata account: after 65 bytes come the name and the symbol, each as a length and padded text.
function parseMetadata(data) {
  let at = 65;
  const text = () => {
    const len = data.readUInt32LE(at);
    if (len > 200 || at + 4 + len > data.length) throw new Error('Unreadable metadata');
    const value = data.toString('utf8', at + 4, at + 4 + len).replace(/\0/g, '').trim();
    at += 4 + len;
    return value;
  };
  return { name: text(), symbol: text() };
}

// The coin's own name and ticker, or null when it has none that can be read.
async function readName(url, mint, cluster) {
  try {
    const info = await readMint(url, mint, cluster);
    if (info.meta) return { name: info.meta.name, symbol: info.meta.symbol };
    const [address] = PublicKey.findProgramAddressSync([Buffer.from('metadata'), METADATA_PROGRAM.toBuffer(), new PublicKey(mint).toBuffer()], METADATA_PROGRAM);
    const account = await call(url, 'getAccountInfo', [address.toBase58(), { commitment: 'confirmed', encoding: 'base64' }]);
    return account.value ? parseMetadata(Buffer.from(account.value.data[0], 'base64')) : null;
  } catch (e) { return null; }
}

// Polls the chain. A failed read keeps the last good list, so an RPC hiccup never removes anyone.
function chainHolders({ url, cluster, mint, minHold, exclude, everyMs }, onHolders, onStatus) {
  let info = null, timer = null, stopped = false, failed = false;
  async function read() {
    try {
      info = await readMint(url, mint, cluster);   // read each time: the supply can change
      const holders = rankHolders(await tokenAccounts(url, mint, info.program), { minUnits: toUnits(minHold, info.decimals), exclude });
      if (stopped) return;
      onHolders(holders, info);
      onStatus({ holders: holders.length, error: null });
      failed = false;
    } catch (e) { if (stopped) return; failed = true; onStatus({ error: e.message }); }
    const wait = typeof everyMs === 'function' ? everyMs() : everyMs;
    if (!stopped) timer = setTimeout(read, failed ? Math.min(wait, 10000) : wait);   // try again sooner after a failure
  }
  read();
  return () => { stopped = true; clearTimeout(timer); };
}

module.exports = { call, chainHolders, defaultCluster, rankHolders, readMint, readName, parseMetadata, rpcFor, toUnits };
