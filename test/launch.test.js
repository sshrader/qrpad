'use strict';
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { Keypair, PublicKey } = require('@solana/web3.js');
const { poolFor, PROGRAMS } = require('../world/launchpad');

const ALPHA = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function b58(buf) {
  let n = BigInt('0x' + (buf.toString('hex') || '0')), out = '';
  while (n > 0n) { out = ALPHA[Number(n % 58n)] + out; n /= 58n; }
  for (const b of buf) { if (b) break; out = '1' + out; }
  return out;
}
const PNG = () => {   // only the header is checked
  const b = Buffer.alloc(64); b.writeUInt32BE(0x89504e47, 0); b.write('IHDR', 12); b.writeUInt32BE(128, 16); b.writeUInt32BE(128, 20);
  return 'data:image/png;base64,' + b.toString('base64');
};
const holderRow = (w) => { const d = Buffer.alloc(40); w.toBuffer().copy(d); d.writeBigUInt64LE(5_000000n, 32); return { account: { data: [d.toString('base64'), 'base64'] } }; };

test('a devnet launch is listed beside a mainnet coin, each read from its own network', async () => {
  const user = Keypair.generate(), mint = Keypair.generate().publicKey.toBase58(), main = Keypair.generate().publicKey.toBase58();
  let tx = null;
  const fakeRpc = (coins, holders) => http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      const { method, params } = JSON.parse(body);
      let result = null;
      if (method === 'getTransaction') result = tx;
      else if (method === 'getAccountInfo') result = { value: coins.includes(params[0]) ? { owner: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', data: { parsed: { type: 'mint', info: { decimals: 6, supply: '1000000000' } } } } : null };
      else if (method === 'getProgramAccounts') result = holders.map(holderRow);
      else if (method === 'getGenesisHash') result = 'devnet-genesis';
      res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result }));
    });
  });
  const mainnet = fakeRpc([main], [Keypair.generate().publicKey, Keypair.generate().publicKey]), devnet = fakeRpc([mint], [user.publicKey]);
  for (const s of [mainnet, devnet]) await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const url = (s) => `http://127.0.0.1:${s.address().port}`;

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bp-')), port = 3900 + Math.floor(Math.random() * 500), base = url({ address: () => ({ port }) });
  // The settings an existing mainnet site already has, plus a devnet RPC.
  const env = { PATH: process.env.PATH, PORT: String(port), HOST: '127.0.0.1', DATA_DIR: dir, ADMIN_TOKEN: 'pw', MARKET: 'off', CLUSTER: 'mainnet', RPC_URL: url(mainnet), DEVNET_RPC_URL: url(devnet), LAUNCH_RETRY_MS: '10' };
  fs.writeFileSync(path.join(dir, 'qrpad.json'), JSON.stringify({ coins: [{ ca: main, name: 'Old coin', symbol: 'OLD', minHold: '0', addedAt: 1 }], records: {} }));
  const boot = async () => {
    const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env });
    await new Promise((resolve, reject) => { child.stdout.on('data', resolve); child.on('exit', reject); });
    return child;
  };
  const get = async (p) => (await fetch(base + p)).json();
  const post = async (p, body, token, type = 'application/json') => {
    const r = await fetch(base + p, { method: 'POST', headers: { 'Content-Type': type, Authorization: 'Bearer ' + (token || '') }, body: JSON.stringify(body) });
    return { status: r.status, data: await r.json() };
  };
  const signIn = async (signer = user) => {
    const wallet = user.publicKey.toBase58();
    const { data } = await post('/api/launch/challenge', { wallet });
    const key = crypto.createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.from(signer.secretKey.slice(0, 32))]), format: 'der', type: 'pkcs8' });
    return post('/api/launch/session', { wallet, nonce: data.nonce, signature: crypto.sign(null, Buffer.from(data.message), key).toString('base64') });
  };
  let server = await boot();
  try {
    const info = await get('/api/launch/info');
    assert.strictEqual(info.cluster, 'devnet');   // CLUSTER=mainnet does not move the launcher to mainnet
    assert.strictEqual(info.open, true);

    assert.strictEqual((await signIn(Keypair.generate())).status, 401);
    const { token } = (await signIn()).data;
    const coin = { name: 'Test Coin', symbol: 'TEST', description: 'hi', image: PNG() };
    assert.strictEqual((await post('/api/launch/metadata', coin, 'wrong')).status, 401);
    assert.strictEqual((await post('/api/launch/metadata', coin, token, 'text/plain')).status, 415);
    assert.strictEqual((await post('/api/launch/metadata', { ...coin, image: 'data:image/png;base64,aGk=' }, token)).status, 400);
    assert.strictEqual((await post('/api/launch/metadata', { ...coin, website: 'javascript:alert(1)' }, token)).status, 400);
    const saved = (await post('/api/launch/metadata', coin, token)).data;
    assert.strictEqual((await get(new URL(saved.uri).pathname)).name, 'Test Coin');

    const listed = { mint, signature: b58(crypto.randomBytes(64)) };
    assert.strictEqual((await post('/api/launch/listed', listed, token)).status, 422);   // not on the chain
    const program = PROGRAMS.devnet, keys = [user.publicKey.toBase58(), mint, program, info.platformId, poolFor(mint, program)];
    const launchTx = (uri, signers = keys) => ({ meta: { err: null }, transaction: { message: { header: { numRequiredSignatures: 2 }, accountKeys: signers, instructions: [{ programIdIndex: 2, data: b58(Buffer.from('xx' + uri)), accounts: [] }] } } });
    tx = launchTx(saved.uri, [new PublicKey(Keypair.generate().publicKey).toBase58(), ...keys.slice(1)]);
    assert.strictEqual((await post('/api/launch/listed', listed, token)).status, 422);   // someone else's launch
    tx = launchTx('http://example.test/other.json');
    assert.strictEqual((await post('/api/launch/listed', listed, token)).status, 422);   // different details
    tx = launchTx(saved.uri);
    assert.deepStrictEqual((await post('/api/launch/listed', listed, token)).data, { ok: true, ca: mint });
    await new Promise((r) => setTimeout(r, 500));

    const check = async () => {
      const coins = (await get('/api/coins')).coins;
      assert.deepStrictEqual(coins.map((c) => [c.name, c.cluster, c.holders, c.launched]), [['Old coin', 'mainnet', 2, false], ['Test Coin', 'devnet', 1, true]]);
      assert.strictEqual((await get(`/api/coins/${mint}`)).cluster, 'devnet');
    };
    await check();
    const closed = new Promise((r) => server.on('exit', r));
    server.kill('SIGTERM'); await closed;
    server = await boot();
    await new Promise((r) => setTimeout(r, 500));
    await check();

    // Every holder is listed on the coin's page, and its QR coin can be linked to.
    const wallet = user.publicKey.toBase58();
    const page = await get('/api/coins/' + mint);
    assert.deepStrictEqual(page.list.map((h) => [h.w, h.rank]), [[wallet, 1]]);
    assert.strictEqual(page.creator, wallet);
    assert.deepStrictEqual((await get('/api/find/' + wallet)).coins, [{ ca: mint, name: 'Test Coin', symbol: 'TEST', rank: 1, creator: true }]);
    const art = await fetch(`${base}/art/${mint}/${wallet}.svg`);
    assert.strictEqual(art.headers.get('content-type'), 'image/svg+xml');
    assert.match(await art.text(), /^<svg /);
    for (const p of ['/', '/c/' + mint, '/admin', '/art.js', '/icon.png', '/font.woff2', '/launch-kit.js']) assert.strictEqual((await fetch(base + p)).status, 200, p);
    assert.strictEqual((await fetch(base + '/server.js')).status, 404);

    // The platform settings, and the RPC for the network the launcher is not on, are for the site owner alone.
    const platforms = await (await fetch(base + '/api/admin/platform', { headers: { 'x-admin-token': 'pw' } })).json();
    assert.deepStrictEqual(Object.keys(platforms.networks), ['mainnet', 'devnet']);
    assert.strictEqual((await fetch(base + '/api/admin/platform')).status, 401);
    const rpcCall = async (headers) => (await fetch(base + '/api/rpc/mainnet', { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getSlot' }) })).status;
    assert.strictEqual(await rpcCall({}), 404);
    assert.strictEqual(await rpcCall({ 'x-admin-token': 'wrong' }), 404);
    assert.strictEqual(await rpcCall({ 'x-admin-token': 'pw' }), 200);

    const removed = await fetch(`${base}/api/admin/coins/${mint}?erase=1`, { method: 'DELETE', headers: { 'x-admin-token': 'pw' } });
    assert.strictEqual(removed.status, 200);
    assert.strictEqual((await fetch(base + new URL(saved.uri).pathname)).status, 404);
  } finally { server.kill('SIGKILL'); mainnet.close(); devnet.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});
