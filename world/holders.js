'use strict';
// SIMULATED holders, for the demo coin shown while there are no real ones.
const crypto = require('crypto');

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const fakeAddress = () => Array.from({ length: 44 }, () => B58[crypto.randomInt(58)]).join('');
const DEMO_MINT = { decimals: 6, supply: 1_000_000_000_000000n };

function demoHolders(count, onHolders) {
  onHolders(Array.from({ length: count }, (_, i) => ({ w: fakeAddress(), units: BigInt(Math.ceil(40_000_000 / (i + 2))) * 1_000000n })), DEMO_MINT);
}

module.exports = { demoHolders, fakeAddress };
