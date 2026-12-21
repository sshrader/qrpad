const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const { createTicker } = require('../world/ticker');

test('the header numbers come from one shared lookup', async () => {
  let dexCalls = 0;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      res.setHeader('content-type', 'application/json');
      if (req.method === 'GET') {
        dexCalls++;
        return res.end(JSON.stringify({ pairs: [
          { baseToken: { address: 'So11111111111111111111111111111111111111112' }, priceUsd: '77', liquidity: { usd: 10 } },
          { baseToken: { address: 'So11111111111111111111111111111111111111112' }, priceUsd: '59.17', liquidity: { usd: 9000 } },
          { baseToken: { address: 'Other' }, priceUsd: '1', liquidity: { usd: 99999 } }] }));
      }
      const { method } = JSON.parse(body);
      const result = method === 'getSlot' ? 484051363 : [{ numTransactions: 3600, samplePeriodSecs: 60 }];
      res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const ticker = createTicker({ MARKET_API: base }, () => ({ url: base }));
  const [a, b] = await Promise.all([ticker(), ticker()]);
  assert.deepStrictEqual(a, { sol: 59.17, slot: 484051363, tps: 60 });
  assert.strictEqual(b, a);
  await ticker();
  assert.strictEqual(dexCalls, 1);
  server.close();
});
