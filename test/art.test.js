'use strict';
const test = require('node:test');
const assert = require('node:assert');

test('a coin and a holder always draw the same QR coin, and each is different', async () => {
  const { svg, coinSvg, traits, defaults, qrUrl, THEMES, EMBLEMS } = await import('../dist/art.mjs');
  const opts = { base: 'https://example.test' };
  assert.strictEqual(svg('coinA', 'wallet1', opts), svg('coinA', 'wallet1', opts));
  assert.notStrictEqual(svg('coinA', 'wallet1', opts), svg('coinA', 'wallet2', opts));
  assert.notStrictEqual(svg('coinA', 'wallet1', opts), svg('coinB', 'wallet1', opts));
  const seen = new Set();
  for (let i = 0; i < 300; i++) {
    const art = svg('coinA', 'w' + i, Object.assign({ crown: i % 7 === 0, frame: i % 5 === 0 }, opts));
    assert.doesNotMatch(art, /NaN|undefined/);
    seen.add(art);
  }
  assert.strictEqual(seen.size, 300);
  // every coin's holders share its colors; the creator wears the crown
  const themes = new Set(Array.from({ length: 50 }, (_, i) => traits('coinA', 'w' + i, opts).theme.name));
  assert.strictEqual(themes.size, 1);
  assert.strictEqual(traits('coinA', 'w', Object.assign({ crown: true }, opts)).emblem, 'crown');
  assert.ok(new Set(Array.from({ length: 40 }, (_, i) => traits('c' + i, '', opts).theme.name)).size > 1);
});

test('the picture holds the link it is meant to open, and a launch picture fits the 600 KB limit', async () => {
  const { coinSvg, svg, qrUrl, defaults, THEMES, EMBLEMS } = await import('../dist/art.mjs');
  const mint = 'So11111111111111111111111111111111111111112';
  const url = qrUrl('https://qrpad.example/', mint);
  assert.strictEqual(url, 'https://qrpad.example/q/' + mint);
  const big = coinSvg(url, { theme: 1, emblem: 'flame' });
  assert.match(big, new RegExp('<desc>' + url.replace(/[./]/g, '\\$&') + '</desc>'));
  assert.ok(big.length < 200000);
  assert.match(svg(mint, '', { base: 'https://qrpad.example' }), new RegExp('<desc>' + url.replace(/[./]/g, '\\$&')));
  assert.match(svg(mint, 'Wallet1111111111111111111111111111111111111', { base: 'https://qrpad.example' }), /\/c\/So1.*\?h=Wallet/);
  for (const e of EMBLEMS) for (let t = 0; t < THEMES.length; t++) assert.doesNotMatch(coinSvg(url, { theme: t, emblem: e }), /NaN|undefined/);
  const d = defaults('My Coin', 'MYC');
  assert.deepStrictEqual(d, defaults('My Coin', 'MYC'));
  assert.ok(EMBLEMS.includes(d.emblem) && d.theme >= 0 && d.theme < THEMES.length);
});

test('an own logo replaces the emblem, and only a png, jpeg or webp data address is drawn', async () => {
  const { coinSvg } = await import('../dist/art.mjs');
  const png = 'data:image/png;base64,iVBORw0KGgo=';
  const withLogo = coinSvg('https://qrpad.xyz/q/abc', { theme: 0, logo: png });
  assert.ok(withLogo.includes(`href="${png}"`));
  assert.ok(!coinSvg('https://qrpad.xyz/q/abc', { theme: 0, logo: 'https://evil.example/x.png' }).includes('<image'));
  assert.ok(!coinSvg('https://qrpad.xyz/q/abc', { theme: 0, logo: 'data:image/svg+xml;base64,AAAA' }).includes('<image'));
});
