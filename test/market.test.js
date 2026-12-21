'use strict';
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const { Keypair, PublicKey } = require('@solana/web3.js');
const { LaunchpadPool } = require('@raydium-io/raydium-sdk-v2');
const { createMarket, curveCap } = require('../world/market');
const { PROGRAMS } = require('../world/launchpad');
const SOL = 'So11111111111111111111111111111111111111112';

// A pool as the program stores it: 1 billion coins of 6 decimals, 30 SOL of virtual reserve.
function pool() {
  const b = Buffer.alloc(LaunchpadPool.span), d = LaunchpadPool.decode(b), BN = d.supply.constructor;
  Object.assign(d, { status: 0, mintB: new PublicKey(SOL), supply: new BN('1000000000000000'), virtualA: new BN('1073000000000000'), virtualB: new BN('30000000000'), realA: new BN(0), realB: new BN(0) });
  LaunchpadPool.encode(d, b);
  return b;
}

test('mainnet caps come from DexScreener, others from the LaunchLab pool', async () => {
  const listed = Keypair.generate().publicKey.toBase58(), unlisted = Keypair.generate().publicKey.toBase58(), test_ = Keypair.generate().publicKey.toBase58();
  assert.ok(Math.abs(curveCap(LaunchpadPool.decode(pool())) - 27.96) < 0.01);
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      if (req.method === 'GET') {
        const pairs = [{ baseToken: { address: SOL }, priceUsd: '200', liquidity: { usd: 9 } },
          { baseToken: { address: listed }, marketCap: 5, liquidity: { usd: 1 } }, { baseToken: { address: listed }, marketCap: 45000, liquidity: { usd: 100 } }];
        return res.end(JSON.stringify(pairs));
      }
      const { params } = JSON.parse(body);
      const program = params[0].length && req.url === '/main' ? PROGRAMS.mainnet : PROGRAMS.devnet;
      res.end(JSON.stringify({ result: { value: params[0].map(() => ({ owner: program, data: [pool().toString('base64'), 'base64'] })) } }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}`;
  const market = createMarket({ env: { MARKET_API: url, RPC_URL: url + '/main', DEVNET_RPC_URL: url + '/dev' },
    list: () => [{ ca: listed, cluster: 'mainnet' }, { ca: unlisted, cluster: 'mainnet' }, { ca: test_, cluster: 'devnet' }] });
  try {
    market.start();
    for (let i = 0; i < 100 && !market.get(test_); i++) await new Promise((r) => setTimeout(r, 50));
    assert.deepStrictEqual(market.get(listed), { value: 45000, currency: 'USD' });
    assert.strictEqual(market.get(unlisted).currency, 'USD');
    assert.ok(Math.abs(market.get(unlisted).value - 27.96 * 200) < 2);
    assert.strictEqual(market.get(test_).currency, 'SOL');
  } finally { market.stop(); server.close(); }
});
