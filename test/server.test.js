'use strict';
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { Keypair } = require('@solana/web3.js');
test('admin adds coins, each has its own holders, and they survive a restart', async () => {
  const wallets = {}, mints = [1, 2].map(() => Keypair.generate().publicKey.toBase58());
  mints.forEach((m, i) => { wallets[m] = Array.from({ length: i + 2 }, () => Keypair.generate().publicKey); });
  const rpc = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      const { method, params } = JSON.parse(body);
      if (method === 'getAccountInfo') return res.end(JSON.stringify({ result: { value: wallets[params[0]] ? { owner: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', data: { parsed: { type: 'mint', info: { decimals: 6, supply: '100000000' } } } } : null } }));
      const mint = params[1].filters[0].memcmp.bytes;
      res.end(JSON.stringify({ result: wallets[mint].map((w) => { const d = Buffer.alloc(40); w.toBuffer().copy(d); d.writeBigUInt64LE(1000000n, 32); return { account: { data: [d.toString('base64'), 'base64'] } }; }) }));
    });
  });
  await new Promise((r) => rpc.listen(0, '127.0.0.1', r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bp-')), port = 3300 + Math.floor(Math.random() * 500), base = `http://127.0.0.1:${port}`;
  const env = { PATH: process.env.PATH, PORT: String(port), HOST: '127.0.0.1', DATA_DIR: dir, ADMIN_TOKEN: 'pw', MARKET: 'off', CLUSTER: 'mainnet', RPC_URL: `http://127.0.0.1:${rpc.address().port}` };
  const boot = async () => {
    const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env });
    await new Promise((resolve, reject) => { child.stdout.on('data', resolve); child.on('exit', reject); });
    return child;
  };
  const get = async (p) => (await fetch(base + p)).json();
  const admin = async (method, p, body, token = 'pw') => { const r = await fetch(base + p, { method, headers: { 'x-admin-token': token }, body: body && JSON.stringify(body) }); return { status: r.status, data: await r.json() }; };
  const settle = () => new Promise((r) => setTimeout(r, 500));
  let server = await boot();
  try {
    assert.deepStrictEqual((await get('/api/coins')).coins.map((c) => c.ca), ['demo']);
    assert.strictEqual((await admin('POST', '/api/admin/coins', { ca: mints[0] }, 'nope')).status, 401);
    assert.strictEqual((await admin('POST', '/api/admin/coins', { ca: Keypair.generate().publicKey.toBase58() })).status, 400);
    for (const [i, ca] of mints.entries()) assert.strictEqual((await admin('POST', '/api/admin/coins', { ca, name: 'Coin ' + i, symbol: 'C' + i })).status, 200);
    await settle();
    assert.deepStrictEqual((await get('/api/coins')).coins.map((c) => [c.name, c.holders, c.top.length]), [['Coin 0', 2, 2], ['Coin 1', 3, 3]]);
    // Only one coin is the founder at a time, and it stays so across a restart.
    await admin('POST', '/api/admin/founder/' + mints[0]);
    assert.deepStrictEqual((await admin('POST', '/api/admin/founder/' + mints[1])).data.coins.map((c) => c.founder), [false, true]);
    const before = (await get(`/api/coins/${mints[1]}`)).list.map((r) => r.since).sort();

    const closed = new Promise((r) => server.on('exit', r));
    server.kill('SIGTERM'); await closed;
    server = await boot();
    await settle();
    assert.deepStrictEqual((await get('/api/coins')).coins.map((c) => c.name), ['Coin 0', 'Coin 1']);
    assert.deepStrictEqual((await get(`/api/coins/${mints[1]}`)).list.map((r) => r.since).sort(), before);
    assert.deepStrictEqual((await get('/api/coins')).coins.map((c) => c.founder), [false, true]);
    assert.strictEqual((await admin('DELETE', '/api/admin/coins/' + mints[0])).data.coins.length, 1);
    assert.strictEqual((await fetch(`${base}/api/coins/${mints[0]}`)).status, 404);
  } finally { server.kill('SIGKILL'); rpc.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('team wallets are labelled, left out of the holder count, and kept across a restart', async () => {
  const mint = Keypair.generate().publicKey.toBase58(), owners = [1, 2, 3].map(() => Keypair.generate().publicKey);
  const rpc = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      const { method } = JSON.parse(body);
      if (method === 'getAccountInfo') return res.end(JSON.stringify({ result: { value: { owner: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', data: { parsed: { type: 'mint', info: { decimals: 0, supply: '100' } } } } } }));
      res.end(JSON.stringify({ result: owners.map((w, i) => { const d = Buffer.alloc(40); w.toBuffer().copy(d); d.writeBigUInt64LE(BigInt([10, 5, 3][i]), 32); return { account: { data: [d.toString('base64'), 'base64'] } }; }) }));
    });
  });
  await new Promise((r) => rpc.listen(0, '127.0.0.1', r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bp-')), port = 4400 + Math.floor(Math.random() * 400), base = `http://127.0.0.1:${port}`;
  const env = { PATH: process.env.PATH, PORT: String(port), HOST: '127.0.0.1', DATA_DIR: dir, ADMIN_TOKEN: 'pw', MARKET: 'off', DEVNET_RPC_URL: `http://127.0.0.1:${rpc.address().port}` };
  const boot = async (extra) => {
    const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...env, ...extra } });
    await new Promise((resolve, reject) => { child.stdout.on('data', resolve); child.on('exit', reject); });
    return child;
  };
  const stop = async (child) => { const closed = new Promise((r) => child.on('exit', r)); child.kill('SIGTERM'); await closed; };
  const get = async (p) => (await fetch(base + p)).json();
  const post = (p, body, token = 'pw') => fetch(base + p, { method: 'POST', headers: { 'x-admin-token': token }, body: JSON.stringify(body) });
  const team = [owners[1].toBase58()];
  let server = await boot();
  try {
    assert.strictEqual((await post('/api/admin/team', { wallets: team })).status, 403);   // off unless TEAM_BUY=on
    await stop(server);
    server = await boot({ TEAM_BUY: 'on' });
    assert.strictEqual((await post('/api/admin/team', { wallets: team }, 'nope')).status, 401);
    assert.strictEqual((await post('/api/admin/team', { wallets: [...team, ...team, ...team, ...team] })).status, 400);
    assert.strictEqual((await post('/api/admin/team', { wallets: team })).status, 200);
    assert.strictEqual((await post('/api/admin/coins', { ca: mint, name: 'C', symbol: 'C', creator: owners[0].toBase58() })).status, 200);
    const check = async () => {
      await new Promise((r) => setTimeout(r, 500));
      const page = await get('/api/coins/' + mint);
      assert.deepStrictEqual(page.list.map((h) => !!h.team), [false, true, false]);
      assert.deepStrictEqual([page.holders, page.teamWallets, page.teamPct], [2, 1, 15]);
    };
    await check();
    await stop(server);
    server = await boot();   // the labels stay even with team buys switched off again
    await check();
  } finally { server.kill('SIGKILL'); rpc.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});
