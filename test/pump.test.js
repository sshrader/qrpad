'use strict';
// A pump.fun launch built with pump.fun's own SDK (no network), checked by the page's guard and then by the server.
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Keypair, PublicKey, SystemProgram, TransactionMessage } = require('@solana/web3.js');
const { NATIVE_MINT, TOKEN_PROGRAM_ID } = require('@solana/spl-token');
const { PUMP_SDK } = require('@pump-fun/pump-sdk');
const { createLaunchpad } = require('../world/launchpad');
const { pumpCap } = require('../world/market');

const ALPHA = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function b58(buf) {
  let n = BigInt('0x' + (Buffer.from(buf).toString('hex') || '0')), out = '';
  while (n > 0n) { out = ALPHA[Number(n % 58n)] + out; n /= 58n; }
  for (const b of buf) { if (b) break; out = '1' + out; }
  return out;
}
const PNG = () => { const b = Buffer.alloc(64); b.writeUInt32BE(0x89504e47, 0); b.write('IHDR', 12); b.writeUInt32BE(128, 16); b.writeUInt32BE(128, 20); return 'data:image/png;base64,' + b.toString('base64'); };

const user = Keypair.generate(), mint = Keypair.generate().publicKey, site = Keypair.generate().publicKey;
const me = user.publicKey;
const shares = (bps) => [{ address: me, shareBps: 10000 - bps }, { address: site, shareBps: bps }];
const create = (uri, creator = me) => PUMP_SDK.createV2Instruction({ mint, name: 'Block Party', symbol: 'BLOCK', uri, creator, user: me, mayhemMode: false });
const split = async (bps = 100) => [
  await PUMP_SDK.createFeeSharingConfig({ creator: me, mint, pool: null }),
  await PUMP_SDK.updateFeeSharesV2({ authority: me, mint, currentShareholders: [me], newShareholders: shares(bps), quoteMint: NATIVE_MINT, quoteTokenProgram: TOKEN_PROGRAM_ID, bondingCurveComplete: false }),
];
const message = (instructions) => new TransactionMessage({ payerKey: me, recentBlockhash: '11111111111111111111111111111111', instructions }).compileToV0Message();
// The same transaction as getTransaction reports it.
function asRpc(instructions) {
  const m = message(instructions);
  return { meta: { err: null }, transaction: { message: { header: m.header, accountKeys: m.staticAccountKeys.map(String), instructions: m.compiledInstructions.map((i) => ({ programIdIndex: i.programIdIndex, accounts: i.accountKeyIndexes, data: b58(i.data) })) } } };
}

test('the page signs only the launch it showed', async () => {
  const { inspectPump } = await import('../client/guard-pump.js');
  const uri = 'https://example.test/m.json';
  const want = { user: me, mint, name: 'Block Party', symbol: 'BLOCK', uri, lamports: 0, shareholders: shares(100).map((s) => ({ address: s.address.toBase58(), shareBps: s.shareBps })) };
  const run = (ixs) => { const m = message(ixs); inspectPump(m, m.getAccountKeys(), want); };
  run([await create(uri), ...await split()]);
  const bad = async (ixs, why) => assert.throws(() => run(ixs), why);
  await bad([await create(uri)], /expected steps/);
  await bad([await create(uri), ...await split(), SystemProgram.transfer({ fromPubkey: me, toPubkey: site, lamports: 1 })], /unknown instruction/);
  await bad([await create(uri), ...await split(500)], /fee split/);
  await bad([await create('https://example.test/other.json'), ...await split()], /coin details/);
  await bad([await create(uri, site), ...await split()], /creator/);
});

test('the server lists a pump.fun launch only with the fee share', async () => {
  const txs = new Map();
  const rpc = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => res.end(JSON.stringify({ result: txs.get(JSON.parse(body).params[0]) || null })));
  });
  await new Promise((r) => rpc.listen(0, '127.0.0.1', r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-')), listed = [];
  const env = { DEVNET_RPC_URL: `http://127.0.0.1:${rpc.address().port}`, LAUNCH_RETRY_MS: '1', PLATFORM_WALLET: site.toBase58() };
  const pad = createLaunchpad({ env, dataDir: dir, siteName: 'Test', room: () => true, listed: () => false, onListed: (c) => listed.push(c) });
  const crypto = require('crypto');
  const key = crypto.createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.from(user.secretKey.slice(0, 32))]), format: 'der', type: 'pkcs8' });
  const signIn = () => {
    const { nonce, message: text } = pad.challenge({ wallet: me.toBase58() }, 'ip');
    return pad.session({ nonce, wallet: me.toBase58(), signature: crypto.sign(null, Buffer.from(text), key).toString('base64') }).token;
  };
  try {
    assert.deepStrictEqual(pad.info().pump, { wallet: site.toBase58(), bps: 100 });
    const token = signIn();
    const { uri } = pad.metadata({ name: 'Block Party', symbol: 'BLOCK', image: PNG() }, token, 'ip', 'https://example.test');
    const sig = (name, ixs) => { const s = b58(crypto.randomBytes(64)); txs.set(s, asRpc(ixs)); return s; };
    const ask = (signature, splitSignature) => pad.launched({ mint: mint.toBase58(), signature, splitSignature }, token, 'ip');
    await assert.rejects(ask(sig('plain', [await create(uri)])), /fee share/);
    await assert.rejects(ask(sig('small', [await create(uri), ...await split(1)])), /fee share/);
    await assert.rejects(ask(sig('other', [await create('https://example.test/x.json'), ...await split()])), /different coin details/);
    await assert.rejects(ask(sig('notmine', [await create(uri, site), ...await split()])), /not the creator/);
    // The split sent as a second transaction counts too.
    await ask(sig('launch', [await create(uri)]), sig('split', await split()));
    assert.deepStrictEqual([listed[0].venue, listed[0].split, listed[0].creator], ['pump', true, me.toBase58()]);
  } finally { rpc.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a pump.fun market cap is read from its curve', () => {
  const b = Buffer.alloc(49);
  b.writeBigUInt64LE(1073000000000000n, 8); b.writeBigUInt64LE(30000000000n, 16); b.writeBigUInt64LE(1000000000000000n, 40);
  assert.ok(Math.abs(pumpCap(b) - 27.96) < 0.01);
  b[48] = 1;
  assert.strictEqual(pumpCap(b), null);
});
