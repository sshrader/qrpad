'use strict';
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const { Keypair, PublicKey } = require('@solana/web3.js');
const { chainHolders, rankHolders, rpcFor, toUnits } = require('../world/chain-holders');

const wallet = () => Keypair.generate().publicKey.toBase58();
const TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const vault = PublicKey.findProgramAddressSync([Buffer.from('vault')], new PublicKey(TOKEN))[0].toBase58();

// A stand-in RPC that answers the way Solana does.
async function fakeRpc(handler) {
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => { const { method, params } = JSON.parse(body); res.end(JSON.stringify(handler(method, params))); });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}/?api-key=SECRET`, close: () => server.close() };
}
const account = (owner, amount) => {
  const data = Buffer.alloc(40);
  new PublicKey(owner).toBuffer().copy(data);
  data.writeBigUInt64LE(BigInt(amount), 32);
  return { account: { data: [data.toString('base64'), 'base64'] } };
};
const mintInfo = { result: { value: { owner: TOKEN, data: { parsed: { type: 'mint', info: { decimals: 6 } } } } } };
const once = (opts) => new Promise((resolve) => {
  let list = null;
  const stop = chainHolders(Object.assign({ cluster: 'mainnet', mint: wallet(), minHold: '0', exclude: new Set(), everyMs: 60000, limit: 100 }, opts),
    (l) => { list = l; }, (status) => { setImmediate(() => stop()); resolve({ list, status }); });
});

test('holders are added up, ranked, and pool vaults and dust are left out', () => {
  const a = wallet(), b = wallet(), dust = wallet(), empty = wallet(), banned = wallet();
  const list = rankHolders([[a, 50n], [b, 70n], [a, 40n], [dust, 5n], [empty, 0n], [vault, 999n], [banned, 500n]], { minUnits: 10n, exclude: new Set([banned]) });
  assert.deepStrictEqual(list, [{ w: a, units: 90n }, { w: b, units: 70n }]);
});

test('minimum holding uses the coin decimals', () => {
  assert.strictEqual(toUnits('1.5', 6), 1500000n);
  assert.strictEqual(toUnits('0', 6), 1n);
  assert.throws(() => toUnits('lots', 6));
});

test('CLUSTER picks the endpoint like TechPad does', () => {
  assert.strictEqual(rpcFor({ CLUSTER: 'mainnet', RPC_URL: 'https://x' }).url, 'https://x');
  assert.strictEqual(rpcFor({ RPC_URL: 'https://x' }).cluster, 'devnet');
  assert.throws(() => rpcFor({ CLUSTER: 'mainnet' }));
});

test('reads holders from the RPC', async () => {
  const a = wallet(), b = wallet();
  const rpc = await fakeRpc((method) => (method === 'getAccountInfo' ? mintInfo : { result: [account(a, 5_000000), account(vault, 9_000000), account(b, 7_000000)] }));
  const { list, status } = await once({ url: rpc.url });
  rpc.close();
  assert.deepStrictEqual(list.map((h) => h.w), [b, a]);
  assert.strictEqual(status.holders, 2);
});

test('falls back to the paged call when the first is refused', async () => {
  const a = wallet();
  const rpc = await fakeRpc((method) => (method === 'getAccountInfo' ? mintInfo : method === 'getProgramAccounts' ? { error: { message: 'too many accounts' } } : { result: { token_accounts: [{ owner: a, amount: 12 }] } }));
  const { list } = await once({ url: rpc.url });
  rpc.close();
  assert.deepStrictEqual(list.map((h) => h.w), [a]);
});

test('a failed read removes nobody and never shows the RPC key', async () => {
  const rpc = await fakeRpc((method) => (method === 'getAccountInfo' ? mintInfo : { error: { message: 'denied for http://x/?api-key=SECRET' } }));
  const { list, status } = await once({ url: rpc.url });
  rpc.close();
  assert.strictEqual(list, null);
  assert.match(status.error, /getProgramAccounts/);
  assert.doesNotMatch(status.error, /SECRET/);
});

test('reads a coin name and ticker from its metadata', () => {
  const { parseMetadata } = require('../world/chain-holders');
  const text = (s, size) => { const b = Buffer.alloc(4 + size); b.writeUInt32LE(size); b.write(s, 4); return b; };
  const data = Buffer.concat([Buffer.alloc(65), text('Doge Kingdom', 32), text('DKING', 10), Buffer.alloc(50)]);
  assert.deepStrictEqual(parseMetadata(data), { name: 'Doge Kingdom', symbol: 'DKING' });
  assert.throws(() => parseMetadata(Buffer.alloc(80, 255)));
});
